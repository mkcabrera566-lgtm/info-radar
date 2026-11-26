# 工单 T013：查询、检索与请求性能底座（SQL 真分页 + 中文 FTS5 + 异步解耦 + 前端局部刷新）

## 1. 目标
根治当前在数据量增长到 1 万~10 万条时会最先暴露的 5 个核心瓶颈，为后续 T014（专题与反馈）、T015（只读 MCP）与 T016（专题增量简报）打牢底座：
1. **SQL 真分页与轻量列表/详情分离**：消除 `list_items()` 全表拉取与 `SELECT i.*` 大字段内存放大；新增 `GET /api/items/{id}` 详情接口与 `has_full_content`/`has_deep_analysis` 轻量标记。
2. **统一可见性物化与标签索引**：将 `is_muted`、`muted_by_json` 与 `item_tags` 下推到 SQLite 索引层，确保分页、总数、折叠与过滤 100% 在数据库层完成。
3. **中文兼容 FTS5 检索与修复 Copilot 前 60 条截断**：建立 `items_fts`（含中文 2-gram 分词列），彻底解除 `search_context_items()` 的前 60 条硬截断，并默认过滤隐藏/屏蔽内容。
4. **异步路由解耦**：将 `async def` 路由与 `pipeline.py` 中的同步 `RadarRepository` 调用通过 `asyncio.to_thread` 移出事件循环。
5. **前端按资源局部刷新与详情按需加载**：拆分 `App.tsx` 全局 `revision`，标记已读/收藏不再触发 4 路全量请求；选中文章按需加载正文/解读详情；Copilot 点击跨页引用直接站内精读。

## 2. 允许修改/新建的文件范围
- `backend/app/models.py`
- `backend/app/db.py`
- `backend/app/services/pipeline.py`
- `backend/app/api/routes.py`
- `backend/tests/test_api.py`
- `backend/tests/test_search_and_perf.py`（新建：真分页、中文 FTS5、全库召回、并发不阻塞及批量性能基线测试）
- `frontend/src/api/client.ts`
- `frontend/src/App.tsx`
- `frontend/src/components/ReaderPane.tsx`

## 3. 禁止修改的文件
- 禁止修改 `docs/ARCHITECTURE.md`（契约已更新就绪，请 100% 对齐 `docs/ARCHITECTURE.md`）。
- 禁止修改 `backend/pyproject.toml`、`frontend/package.json`、`frontend/src/style.css` 及其他无关组件。
- **编码红线**：所有读写必须使用 UTF-8 编码，严禁引入任何 `???` 乱码。

## 4. 技术规格与验收标准

### 4.1 模型与轻量列表/详情接口（`models.py` / `routes.py`）
- [ ] `models.py`：
  - `ItemOut` 新增 `has_full_content: bool = False`、`has_deep_analysis: bool = False`。
- [ ] `routes.py`：
  - 新增 `GET /api/items/{item_id}` → 返回完整 `ItemOut`（含 `full_content`、`deep_analysis`、`has_full_content`、`has_deep_analysis`；不存在返回 `404`）。
  - `GET /api/items` 新增可选 Query 参数 `include_content: bool = False` 并透传给 `repo.list_items(...)`。
  - `POST /api/items/resummarize` 调用 `repo.list_items(..., include_content=True)` 以获取 `raw_content`。
  - 所有 `async def` 路由（`copilot_chat`、`extract`、`resummarize`、`analyze`、`fetch_run`）与 `pipeline.py` 中的同步 `repo.*` 调用统一使用 `await asyncio.to_thread(...)`，严禁在协程事件循环中直接阻塞执行同步 SQLite I/O。

### 4.2 数据库索引、物化可见性与 SQL 真分页（`db.py`）
- [ ] 在 `init_db()` 中幂等完成：
  1. `items` 新增列：`is_muted INTEGER NOT NULL DEFAULT 0`、`muted_by_json TEXT NOT NULL DEFAULT '[]'`。
  2. 新增索引：
     - `idx_items_source_id ON items(source_id)`
     - `idx_items_relevance ON items(score DESC, COALESCE(published_at, fetched_at) DESC, id DESC)`
     - `idx_items_latest ON items(COALESCE(published_at, fetched_at) DESC, score DESC, id DESC)`
  3. 新增标签关联表：
     ```sql
     CREATE TABLE IF NOT EXISTS item_tags (
         item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
         norm_tag TEXT NOT NULL,
         PRIMARY KEY (item_id, norm_tag)
     )
     ```
     及索引 `CREATE INDEX IF NOT EXISTS idx_item_tags_norm ON item_tags(norm_tag, item_id)`。
  4. 幂等回填历史数据的 `item_tags`、`is_muted`/`muted_by_json` 与 `items_fts`。
- [ ] 同步维护物化状态：
  - `insert_items()` 与 `update_item_scoring()` 写入/更新时同步更新 `is_muted`、`muted_by_json`、`item_tags` 与 `items_fts`。
  - `update_item_full_content()` 更新时同步更新 `items_fts`。
  - `create_mute_rule()` 与 `delete_mute_rule()` 在同一写事务内重算受影响的 `items.is_muted` 与 `items.muted_by_json`（保持 100% 与 `match_mute_rules()` 规则一致）。
  - `delete_source()` 删除源前（或通过触发器/同一事务）同步清理被级联删除条目对应的 `items_fts` 记录，避免残留孤立 FTS 索引行。
- [ ] **SQL 真分页实现（`list_items`）**：
  - 区分轻量查询列 `ITEM_LIST_SELECT`（不选 `raw_content`/`full_content`/`deep_analysis`，而是返回 `'' AS raw_content, '' AS full_content, '' AS deep_analysis, (length(trim(i.full_content)) > 0) AS has_full_content, (length(trim(i.deep_analysis)) > 0) AS has_deep_analysis`）与完整查询列 `ITEM_FULL_SELECT`（用于 `include_content=True` 与 `get_item`）。
  - 所有过滤条件（`min_score`、`source_id`、`category`、`is_read`、`is_starred`、`since`、`noise_mode` 对应的 `is_dismissed`/`is_muted`、`tag` 对应的 `EXISTS (SELECT 1 FROM item_tags ...)`、`q` 对应的 FTS5 或 `LIKE`）**全部在 SQL `WHERE` 子句中完成**。
  - **非折叠模式**：使用 SQL `COUNT(*)` 计算 `total`，使用 SQL `LIMIT ? OFFSET ?` 只读取当前页数据。
  - **跨源折叠模式**（`dedup=True` 且 `source_id is None` 且 `noise_mode == "active"` 且 `is_starred is not True`）：
    - 使用 SQLite CTE + 窗口函数 `ROW_NUMBER() OVER (PARTITION BY CASE WHEN i.canonical_url != '' THEN i.canonical_url ELSE CAST(i.id AS TEXT) END ORDER BY ...)` 与 `COUNT(*) OVER (PARTITION BY ...)` 在 SQL 层直接筛选 `rn = 1` 代表行，并做 SQL `COUNT(*)` 与 `LIMIT ? OFFSET ?` 分页！
    - 仅针对当前页命中的 `duplicate_count > 1` 的代表行 `canonical_url` 列表，执行一次批量查询填充 `related_sources`（遵守相同过滤与排序条件），严禁全表 `fetchall()`。

### 4.3 中文兼容 FTS5 与修复 Copilot 全库证据召回（`db.py`）
- [ ] 创建 FTS5 虚拟表：
  ```sql
  CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(
      item_id UNINDEXED,
      title,
      summary,
      tags_text,
      content_text,
      cjk_bigrams,
      tokenize='unicode61'
  )
  ```
- [ ] 实现纯函数 `build_cjk_bigrams(text: str) -> str`：提取连续汉字串并切分所有相邻 2-gram（长度 1 的单字也保留），以空格拼接；查询构造器对英文/数字词与中文 2-gram 构造安全的 FTS5 `MATCH` 表达式（彻底转义引号与特殊符号，防 FTS 语法错误）。
- [ ] `search_context_items(question, category, source_id, limit)`：
  - **彻底取消 `LIMIT 60` 前置截断**。
  - 默认遵守统一可见性策略：`i.is_dismissed = 0 AND i.is_muted = 0`（被隐藏或屏蔽的条目不得泄露进 Copilot 综合回答）。
  - 当 `question` 提取出有效检索词时，直接通过 `items_fts` 在全库（限定 `category`/`source_id`）召回候选（如取前 60 个 FTS 命中项再结合 BM25 + `score` 轻量重排），确保**第 61 条乃至全库任意位置的低分高相关证据都能被准确召回**；若 FTS 无命中再按必要回退 `LIKE` 或高分兜底。

### 4.4 前端按资源局部刷新与详情按需加载（`client.ts` / `App.tsx` / `ReaderPane.tsx`）
- [ ] `client.ts`：
  - `Item` 接口补充 `has_full_content: boolean; has_deep_analysis: boolean`。
  - 新增 `getItem: (id: number) => request<Item>(`/items/${id}`)`。
- [ ] `App.tsx`：
  - 拆分原全局 `revision` 为独立刷新信号：`itemsRevision`、`sourcesRevision`、`digestRevision`、`rulesRevision`（保留 `refreshAll` 供抓取完成等全局操作使用）。
  - 标记已读/收藏时：局部 `patchItem`，不触发 `sources` 与 `muteRules` 刷新（仅在 `view === 'unread'`/`'starred'` 或 `is_dismissed` 时按需更新列表/统计）。
  - **详情按需拉取与缓存**：选中条目时若该条目 `has_full_content && !full_content` 或 `has_deep_analysis && !deep_analysis`，自动调 `api.getItem(item.id)` 拉取完整正文/解读并合并到当前阅读状态（使用局部缓存/竞态保护，避免闪烁与重复请求）。
- [ ] `ReaderPane.tsx`：
  - Copilot 引用点击 `onReference(reference)`：若目标条目不在当前 `items` 页中，优先调用 `api.getItem(reference.id)` 载入到精读面板（并切回 `reader` 模式），仅在 `404`/失败时回退打开外链。

### 4.5 离线单元测试与性能验证（`backend/tests/test_search_and_perf.py` & `test_api.py`）
- [ ] 全部离线测试，覆盖：
  1. `GET /api/items` 默认轻量（`full_content == ""`、`deep_analysis == ""`、`has_full_content`/`has_deep_analysis` 准确），`GET /api/items/{id}` 返回完整正文与解读（不存在返回 `404`）。
  2. SQL 真分页与折叠分页一致性：验证 `EXPLAIN QUERY PLAN` 命中索引，且多页切片、总数、跨源折叠 `duplicate_count` / `related_sources`、`tag`、`noise_mode` 全部准确。
  3. 中文短词（2 字中文如“芯片”、“开源”）与中英混合 FTS5 召回测试，以及特殊符号查询不报 500。
  4. **解除前 60 条截断测试**：插入 80 条高分无关文章 + 1 条低分但精准匹配问题的第 81 条文章，`search_context_items` / `POST /api/copilot/chat` 必须成功召回第 81 条；同时验证被隐藏/屏蔽的文章不会进入 Copilot 综合回答（同步更新原 `test_api.py` 中固化旧截断行为的断言，如有）。
  5. 删除信息源级联删除后，`items_fts` 与 `item_tags` 无孤立残留行。
  6. 批量基准验证（如 2,000~5,000 条本地 SQLite 样本，控制单测耗时在 3 秒内）：首页真分页查询与中文 FTS 检索延迟均远低于阈值。

## 5. 验收命令
```powershell
cd backend
uv run ruff check app tests
uv run pytest -v
cd ../frontend
npm run build
```
