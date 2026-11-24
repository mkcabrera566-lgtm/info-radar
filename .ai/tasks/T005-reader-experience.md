# 工单 T005：升级阅读体验、领域分组与 AI 深度解读

## 1. 目标
升级 Info Radar 的核心阅读体验：
1. 信息源支持**领域分组（`category`）**，并支持按领域一键筛选整组动态。
2. 右侧阅读面板新增 **「AI 深度解读」**（后端持久化缓存 `deep_analysis`，避免重复调用大模型）。
3. 新增 **批量刷新中文摘要**接口，可将历史高分条目重新用 LLM 生成中文摘要与标签。
4. 前端增加 `J`/`K` 上下切文章、`S` 收藏、`O` 打开原文快捷键。

## 2. 允许修改/新建的文件范围
- `docs/ARCHITECTURE.md`（同步补充 `category`、`deep_analysis` 及 2 个新接口契约）
- `backend/app/models.py`
- `backend/app/db.py`
- `backend/app/services/scorer.py`
- `backend/app/api/routes.py`
- `backend/tests/test_collectors.py`
- `backend/tests/test_api.py`
- `frontend/src/api/client.ts`
- `frontend/src/App.tsx`

## 3. 禁止修改的文件
- 禁止修改 `backend/pyproject.toml`、`frontend/package.json` 及 `backend/app/collectors/`。

## 4. 技术规格与验收标准

### 4.1 数据库安全迁移与模型（`db.py` / `models.py`）
- [ ] `sources` 表新增 `category TEXT NOT NULL DEFAULT '未分类'`；`items` 表新增 `deep_analysis TEXT NOT NULL DEFAULT ''`。
- [ ] `init_db()` 必须对**已有旧数据库**执行幂等迁移（检查 `PRAGMA table_info(...)`，缺列时执行 `ALTER TABLE ... ADD COLUMN ...`），确保不丢失任何现有数据。
- [ ] `SourceOut` 新增 `category: str = "未分类"`；`ItemOut` 新增 `source_category: str = "未分类"` 与 `deep_analysis: str = ""`。
- [ ] `RadarRepository`：
  - `create_source` / `update_source` 支持 `category` 参数。
  - `list_items` 新增 `category: str | None = None` 过滤条件（匹配 `s.category = ?`）。
  - 新增 `get_item(item_id: int) -> ItemOut | None`、`update_item_analysis(item_id: int, deep_analysis: str) -> ItemOut | None`、`update_item_scoring(item_id: int, score: int, summary: str, tags: list[str]) -> ItemOut | None`。

### 4.2 AI 深度解读与批量重摘（`services/scorer.py` / `api/routes.py`）
- [ ] `scorer.py` 新增 `async def analyze_item(title: str, raw_content: str, url: str) -> str`：
  - 调用配置的 OpenAI 兼容接口（超时 25s），要求输出清晰的中文结构化精读（包含「核心结论」「关键要点」「为什么值得关注」三部分，纯文本/简洁分段即可）。
  - 若 `LLM_API_KEY` 为空或调用失败，返回明确的降级中文说明（不抛 500）。
- [ ] `POST /api/items/{id}/analyze`：
  - 可选请求体 `{"force"?: boolean}`（默认 `false`）。
  - 条目不存在返回 404；若已有非空 `deep_analysis` 且 `force` 为 `false`，直接返回缓存后的 `ItemOut`；否则在事务外调用 `analyze_item()`，写回数据库并返回更新后的 `ItemOut`。
- [ ] `POST /api/items/resummarize`：
  - 可选请求体 `{"limit"?: int, "min_score"?: int, "category"?: str}`（默认 `limit=15` 最大 `50`，`min_score=7`）。
  - 按 `score DESC, id DESC` 取出目标条目，在事务外以 `asyncio.Semaphore(3)` 并发调用 `score_and_summarize()` 并逐条短事务更新；返回 `{"updated": int, "failed": int}`。
- [ ] `GET /api/items` 新增 `category?: str` Query 参数；`POST /api/sources` 与 `PATCH /api/sources/{id}` 支持 `category`。

### 4.3 前端 Google Material 3 三栏阅读器升级（`frontend/src/`）
- [ ] `client.ts` 更新类型（`Source.category`、`Item.source_category`、`Item.deep_analysis`、`ItemQuery.category`）并新增 `api.analyzeItem(id, force?)` 与 `api.resummarize(payload?)`。
- [ ] **左侧信息源按 `category` 分组**：
  - 将信息源按 `category` 分组显示，分组标题可点击以一键筛选整组领域（调用 `category` 查询参数），并显示该组源数量；中栏顶部同步展示当前领域筛选 Chip 及清除按钮。
  - `SourceModal` 新增「所属领域」字段（提供 `政治经济`、`AI 论文/博客`、`GitHub 热门`、`未分类` 快捷选项或自由输入）。
- [ ] **右侧面板「AI 深度解读」**：
  - 增加 **「AI 深度解读」** 按钮（带 loading 状态）；当 `selectedItem.deep_analysis` 非空时展示美观的 Google Material 3 结构化精读卡片，并提供「重新解读」按钮（传 `force: true`）。
- [ ] **批量刷中文摘要按钮**：在中栏顶部操作区增加轻量按钮「刷新中文摘要」，点击调用 `api.resummarize({ limit: 15, min_score: 7, category })` 并弹 Toast 显示更新条数后刷新列表。
- [ ] **快捷键**：支持 `j` 下一条、`k` 上一条、`s` 收藏/取消收藏当前条目、`o` 新标签打开当前条目原文（当焦点在 `input`/`textarea`/`select` 或弹窗打开时自动忽略）。

### 4.4 单元测试
- [ ] 在 `test_collectors.py` 和 `test_api.py` 补充测试：旧库自动加列迁移、按 `category` 过滤、`POST /api/items/{id}/analyze`（含缓存命中与 `force=true`）、`POST /api/items/resummarize`（全部 Mock，无真实外网请求）。

## 5. 验收命令
```powershell
cd backend
uv run ruff check app tests
uv run pytest -v
cd ../frontend
npm run build
```
