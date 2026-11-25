# 工单 T011：跨源同链接归一化折叠与安全写时复用

## 1. 目标
在不拆表、保留 `UNIQUE(source_id, fingerprint)` 源内去重语义的前提下，解决多源（HN / RSS / GitHub 等）采集同一链接导致的**信息流重复刷屏**与**重复 LLM 评分开销**：
1. **版本化 URL 归一化**：新增 `canonical_url` 与 `canonical_url_version`，保留原始 `url` 与历史 `fingerprint` 不变，对存量数据幂等回填。
2. **安全写时复用（Copy-on-Ingest）与同批并发合并**：采集评分前按完整缓存键（归一化链接及版本 + 标题/内容哈希 + 兴趣关键词哈希 + 模型/提示词版本 + 模式）复用已有评分/摘要/标签；同批并发命中同一缓存键仅调用 1 次 AI；异常降级结果不得冒充 LLM 缓存。
3. **跨源同链接折叠投影**：在列表与今日精选中按非空 `canonical_url` 可逆折叠，返回 `duplicate_count` 与 `related_sources`，支持前端一键切换折叠开关并展开查看全部来源。

## 2. 允许修改/新建的文件范围
- `backend/app/collectors/base.py`
- `backend/app/models.py`
- `backend/app/db.py`
- `backend/app/services/scorer.py`
- `backend/app/services/pipeline.py`
- `backend/app/api/routes.py`
- `backend/tests/test_api.py`
- `backend/tests/test_pipeline.py`（若不存在可新建，或补充至现有采集/流水线测试文件）
- `frontend/src/api/client.ts`
- `frontend/src/App.tsx`
- `frontend/src/components/FeedList.tsx`
- `frontend/src/components/ReaderPane.tsx`

## 3. 禁止修改的文件
- 禁止修改 `docs/ARCHITECTURE.md`（契约已更新就绪，请 100% 对齐 `docs/ARCHITECTURE.md`）。
- 禁止修改 `backend/pyproject.toml`、`frontend/package.json`、`frontend/src/style.css` 及其他无关组件。
- 禁止修改 `make_fingerprint()` 的历史计算逻辑，禁止修改或覆盖存量 `items.url` 与 `items.fingerprint`。
- **编码红线**：所有读写必须使用 UTF-8 编码，严禁引入任何 `???` 乱码。

## 4. 技术规格与验收标准

### 4.1 版本化 URL 归一化（`backend/app/collectors/base.py`）
- [ ] 导出常量 `CANONICAL_URL_VERSION = 1` 与纯函数 `canonicalize_url(url: str) -> str`。
- [ ] 仅对 `http` / `https` URL 执行归一化，其余（或空串）返回 `url.strip()`：
  - `scheme` 与 `hostname` 转小写（保留 `userinfo` 大小写），去除默认端口（`http:80`、`https:443`）。
  - 去除 `#fragment`。
  - `path`：去除非根路径末尾多余斜杠（如 `/posts/1/` → `/posts/1`；空路径统一为 `/`）。
  - `query`：**仅移除明确的追踪参数**（`utm_*`、`fbclid`、`gclid`、`mc_cid`、`mc_eid`、`spm`、`ref_src`、`ref_url`、`igshid`、`si`），**严禁移除 `ref`、`id`、`v`、`page`、`tab` 等业务参数**；剩余参数按 `(key, value)` 稳定排序后重新编码拼接。
- [ ] 保持 `make_fingerprint()` 现有行为不变。

### 4.2 数据库增量迁移与历史回填（`backend/app/db.py` / `backend/app/models.py`）
- [ ] `models.py`：
  - 导出 `ScoreMode = Literal["llm", "rule"]` 与 `RelatedSource(BaseModel)`（字段严格匹配 `docs/ARCHITECTURE.md`）。
  - `ItemCreate` 新增 `canonical_url: str = ""`、`canonical_url_version: int = 1`、`score_cache_key: str = ""`、`score_mode: ScoreMode = "rule"`。
  - `ItemOut` 新增 `canonical_url: str = ""`、`duplicate_count: int = 1`、`related_sources: list[RelatedSource] = Field(default_factory=list)`。
- [ ] `db.py`：
  - 保留 `UNIQUE(source_id, fingerprint)` 不变。
  - 在 `init_db()` 中幂等新增列：
    - `canonical_url TEXT NOT NULL DEFAULT ''`
    - `canonical_url_version INTEGER NOT NULL DEFAULT 1`
    - `score_cache_key TEXT NOT NULL DEFAULT ''`
    - `score_mode TEXT NOT NULL DEFAULT 'rule'`
  - 创建索引 `idx_items_canonical_url ON items(canonical_url)` 与 `idx_items_score_cache_key ON items(score_cache_key)`。
  - 在 `init_db()` 内执行幂等历史回填：仅对 `canonical_url = ''` 或 `canonical_url_version < CANONICAL_URL_VERSION` 的存量行计算并写回 `canonical_url` 与 `canonical_url_version`（不修改 `url` 与 `fingerprint`）。
  - `insert_items()`：若 `item.canonical_url` 为空则自动调用 `canonicalize_url(item.url)` 填充，同时写入 `canonical_url_version`、`score_cache_key`、`score_mode`。
  - 新增 `find_cached_scoring(self, score_cache_key: str, score_mode: ScoreMode) -> dict | None`：仅当 `score_cache_key` 非空且匹配 `score_cache_key = ? AND score_mode = ?` 时，返回最新一条记录的 `{"score": int, "summary": str, "tags": list[str], "score_mode": str}`。
  - `update_item_scoring(...)` 支持可选更新 `score_cache_key` 与 `score_mode`。

### 4.3 安全写时复用与同批并发合并（`backend/app/services/scorer.py` / `backend/app/services/pipeline.py`）
- [ ] `scorer.py`：
  - 导出 `SCORE_PROMPT_VERSION = "v1"`。
  - `ScoreResult` 新增 `mode: ScoreMode = "rule"`（LLM 正常返回设 `"llm"`，无 Key 或异常降级设 `"rule"`）。
  - 导出 `build_score_cache_key(canonical_url: str, title: str, raw_content: str, keywords: list[str], *, model: str, expected_mode: ScoreMode) -> str`：
    - 构造包含 `canonical_url`、`CANONICAL_URL_VERSION`、`title.strip()` 与 `raw_content.strip()` 的哈希、归一化去重排序后的 `keywords` 哈希、`model`（rule 模式下固定为 `"rule"`）、`SCORE_PROMPT_VERSION`、`expected_mode` 的确定性 SHA-256。
- [ ] `pipeline.py`：
  - 对每条待入库新条目，先计算 `canonical_url = canonicalize_url(item.url)`、`expected_mode = "llm" if settings.llm_api_key.strip() else "rule"`、`cache_key = build_score_cache_key(...)`。
  - **复用优先级**：
    1. 若同一次 `run_fetch` 内已有相同 `cache_key` 的在途任务（`inflight_scores`），直接 `await` 复用该任务结果（同批并发多源同链接只调 1 次 AI）。
    2. 否则先查 `repo.find_cached_scoring(cache_key, expected_mode)`，命中则直接构造 `ScoreResult`（**绝不复制** `is_read`、`is_starred`、`is_dismissed`、`full_content`、`deep_analysis`）。
    3. 未命中时才进入 `scoring_slots` 调用 `score_and_summarize(...)`。
  - 落库时写入 `score_cache_key=cache_key` 与 `score_mode=score.mode`（若原本期望 `"llm"` 但因上游报错降级为 `"rule"`，落库的 `score_mode` 为 `"rule"`，因此后续 LLM 正常时不会误复用该降级结果）。
- [ ] `routes.py` 的 `POST /api/items/resummarize`：更新评分时同步写入最新的 `score_cache_key` 与 `score_mode`。

### 4.4 跨源同链接折叠投影（`backend/app/db.py` / `backend/app/api/routes.py`）
- [ ] `db.py` 的 `list_items(...)` 新增 `dedup: bool = True`：
  - **折叠生效条件**：`dedup is True` **且** `source_id is None` **且** `noise_mode == "active"` **且** `is_starred is not True`。
  - **折叠逻辑**：在完成噪声过滤（`is_dismissed` / `muted_by`）与 `tag` 过滤之后、执行分页切片之前，按 `item.canonical_url`（非空时）保序分组：
    - 每组保留第一条（即当前 `sort_by` 排序下最优的代表条目），设置 `duplicate_count = len(group)`，`related_sources = [RelatedSource(...), ...]`（其余条目的来源信息，保留组内顺序）。
    - `canonical_url` 为空的条目不参与折叠（`duplicate_count = 1`, `related_sources = []`）。
    - `total` 为折叠后的条数，`offset`/`limit` 作用于折叠后的列表。
  - 当不满足折叠条件时（如 `dedup=False`、按单源查看、查看收藏/隐藏/屏蔽），不折叠，每条保持 `duplicate_count=1`、`related_sources=[]`。
  - **删除语义验证**：因为保留源内独立行，删除其中一个信息源后，其余同链接来源自动成为新的代表条目继续可见，不丢数据。
- [ ] `db.py` 的 `get_today_digest(...)`：同步对过滤后的今日条目按非空 `canonical_url` 折叠，使 `total_today`、`high_score_count` 与 `top_items` 均不因跨源同链接而重复计数。
- [ ] `routes.py` 的 `GET /api/items`：新增可选 Query 参数 `dedup: bool = True` 并透传给 `repo.list_items(...)`。

### 4.5 前端展示与交互（`client.ts` / `App.tsx` / `FeedList.tsx` / `ReaderPane.tsx`）
- [ ] `client.ts`：新增 `RelatedSource` 接口，`Item` 补充 `canonical_url`、`duplicate_count`、`related_sources`，`ItemQuery` 补充 `dedup?: boolean`。
- [ ] `App.tsx` & `FeedList.tsx`：
  - 新增 `dedup` 状态（默认 `true`），传入 `api.items({ ..., dedup })` 并纳入 `listScopeRef` 与 `useEffect` 依赖；切换时重置 `page = 0`。
  - 在快捷筛选胶囊条新增轻量的 **「同链接折叠」** 切换胶囊（`aria-pressed={dedup}`），当处于单源筛选或收藏视图时清晰禁用/提示或保持直观交互。
  - 文章卡片底部来源区：当 `item.duplicate_count > 1` 时，展示 Material 3 风格胶囊徽标（如 `同链接 · {item.duplicate_count} 源`），点击徽标（阻止冒泡）可在卡片下方就地展开/收起其他来源列表（展示来源名、领域、相对时间与原文链接）。
- [ ] `ReaderPane.tsx`：
  - 当 `selectedItem.related_sources.length > 0` 时，在精读面板中展示 **「同时被以下来源收录（N）」** 紧凑卡片，列出其余来源名、类型标签、相对时间与原文跳转链接。

### 4.6 离线单元测试（`backend/tests/test_api.py` 及流水线测试）
- [ ] 全部离线 Mock，不发起真实网络请求，覆盖以下用例：
  1. `canonicalize_url` 单元测试：大小写、默认端口、尾斜杠、fragment、追踪参数移除（`utm_*`/`fbclid`），**反例测试**：保留 `?ref=main`、`?id=42` 等业务参数，且参数顺序不同归一化一致。
  2. 历史库迁移幂等测试：旧库无 `canonical_url` 列时执行两次 `init_db()`，成功回填 `canonical_url` 且原 `url` 与 `fingerprint` 不变。
  3. 跨源同链接折叠与边界测试：
     - 两源收录同一文章（带不同 `utm_*` 与尾斜杠），`GET /api/items`（默认 `dedup=true`）折叠为 1 条，`total=1`，`duplicate_count=2`，`related_sources` 包含另一源；
     - `dedup=false` 返回 2 条；
     - 按单源 `source_id` 查询不折叠；按领域 `category` 查询仅折叠该领域内条目；收藏视图 `is_starred=true` 不折叠；
     - 删除代表条目所属源后，另一源条目依然存在并正常展示；
     - `GET /api/digest/today` 不重复计入同链接条目。
  4. 安全写时复用与同批并发合并测试：
     - 两个源同批抓到完全相同内容与归一化链接：Mock LLM 仅被调用 **1 次**，两条均写入相同 `score/summary/tags`；
     - 同链接但 `raw_content` 不同（如 HN 空正文 vs RSS 完整正文）：缓存键不同，不误复用，各自独立评分；
     - 兴趣关键词变更后缓存失效；
     - 历史记录因 LLM 报错降级为 `score_mode='rule'` 时，后续 LLM 正常调用不得复用该降级记录。

## 5. 验收命令
```powershell
cd backend
uv run ruff check app tests
uv run pytest -v
cd ../frontend
npm run build
```
