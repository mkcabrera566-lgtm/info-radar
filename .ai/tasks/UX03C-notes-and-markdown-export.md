# 工单：UX03C - 知识沉淀闭环（条目个人批注笔记 + 收藏/专题一键导出 Markdown 研报）

## 1. 目标
打通 Info Radar 从「阅读情报」到「沉淀个人知识」的闭环：
1. 后端扩展条目个人批注笔记（`items.user_note` / `items.note_updated_at` / `has_note`）并支持通过 `PATCH /api/items/{id}` 保存与清空（同步纳入 FTS5 检索）；同时新增 `POST /api/export/markdown` 一键生成结构化中文 Markdown 研报（支持已收藏 / 研究专题 / 今日精选 / 全部批注笔记四种导出范围）。
2. 前端在 `ReaderPane` 中新增个人批注编辑与保存卡片，在 `FeedList` 中展示「已批注」微标，并新增 `ExportReportModal` 研报导出弹窗（支持范围切换、内容选项、实时预览、一键复制与 `.md` 文件下载），全面适配浅/深色主题。

## 2. 允许修改/新建的文件范围
- `backend/app/models.py`
- `backend/app/db.py`
- `backend/app/services/exporter.py`（新建）
- `backend/app/api/routes.py`
- `backend/tests/test_notes_and_export.py`（新建）
- `frontend/src/api/client.ts`
- `frontend/src/App.tsx`
- `frontend/src/components/ReaderPane.tsx`
- `frontend/src/components/FeedList.tsx`
- `frontend/src/components/ExportReportModal.tsx`（新建）

## 3. 禁止修改的文件
- 不得修改上述范围外的无关模块与 `docs/ARCHITECTURE.md`（契约已由统筹方更新）。

## 4. 技术规格与验收标准

### 4.1 数据库与模型（`models.py`, `db.py`）
- [ ] `items` 表在 `init_db` 中幂等迁移新增 `user_note TEXT NOT NULL DEFAULT ''` 与 `note_updated_at TEXT`。
- [ ] `ItemOut` 新增字段：`user_note: str = ""`、`note_updated_at: str | None = None`、`has_note: bool = False`。
- [ ] `ITEM_COLUMNS` 选出 `i.note_updated_at, (length(trim(i.user_note)) > 0) AS has_note`；`ITEM_LIST_SELECT` 返回 `'' AS user_note`（轻量列表），`ITEM_FULL_SELECT` 返回 `i.user_note`（完整详情）。
- [ ] `RadarRepository.update_item_flags` 支持可选参数 `user_note: str | None = None`：
  - 若提供 `user_note`，先 `.strip()`；若结果非空，写入 `user_note` 并将 `note_updated_at` 设为当前 UTC；若为空串，写入 `""` 并将 `note_updated_at` 置为 `None`。
  - 当 `user_note` 变更时，同步刷新 `items_fts`（将 `user_note` 拼接进 `content_text` 与 `cjk_bigrams`），保证通过 `/api/items?q=...` 可检索到个人批注内容。
- [ ] `RadarRepository` 新增辅助查询或复用 `list_items` 支持按 `has_note_only: bool = False` 筛选有个人批注的条目（按 `note_updated_at DESC, id DESC` 排序，用于 `scope="notes"` 导出）。

### 4.2 Markdown 研报导出服务与接口（`services/exporter.py`, `routes.py`）
- [ ] `PATCH /api/items/{id}` 的 `ItemPatch` 新增 `user_note: str | None = Field(default=None, max_length=4000)`。
- [ ] 新增 `POST /api/export/markdown`：
  - 请求体 `MarkdownExportRequest`：`scope: Literal["starred", "topic", "today", "notes"]`、`topic_id: int | None = Field(default=None, gt=0)`、`title: str | None = Field(default=None, max_length=120)`、`include_ai_summary: bool = True`、`include_deep_analysis: bool = False`、`include_notes: bool = True`、`limit: int = Field(default=30, ge=1, le=100)`。
  - `scope == "topic"` 且 `topic_id is None` 返回 `422`；`topic_id` 不存在返回 `404`。
  - 导出 Markdown 内容格式清晰（适配 Obsidian / Notion / 飞书）：
    - 一级标题（自定义或按范围自动生成，如 `# 个人收藏情报研报（YYYY-MM-DD）` / `# 专题研报：<专题名>` / `# 今日情报精选研报（YYYY-MM-DD）` / `# 个人阅读批注合集（YYYY-MM-DD）`）；
    - 元信息摘要（生成日期、条目数、覆盖领域、高频标签；专题模式附专题研究问题与关注关键词）；
    - 逐条输出：`### N. [标题](url)`、来源/领域/评分/时间、标签、个人批注（`> **个人批注**：...`）、AI 摘要、AI 深度精读（均受对应开关控制；无条目时给出优雅空态提示）。
  - 返回 `{"filename": str, "title": str, "item_count": int, "content": str}`。
- [ ] `backend/tests/test_notes_and_export.py`（全离线）覆盖：
  - 保存、更新、清空个人批注笔记，`has_note` 与 `note_updated_at` 状态正确，且 FTS 中文/英文搜索能搜到批注内容；
  - 列表轻量模式不回传大段 `user_note` 但 `has_note=True`，详情接口返回完整 `user_note`；
  - 4 种导出范围（`starred` / `topic` / `today` / `notes`）及 `include_ai_summary` / `include_deep_analysis` / `include_notes` 开关行为；
  - `scope="topic"` 缺 `topic_id` 返回 `422`，不存在的 `topic_id` 返回 `404`，超长 `user_note`（>4000）返回 `422`。

### 4.3 前端知识沉淀闭环（`client.ts`, `App.tsx`, `ReaderPane.tsx`, `FeedList.tsx`, `ExportReportModal.tsx`）
- [ ] `client.ts`：
  - `Item` 新增 `user_note: string; note_updated_at: string | null; has_note: boolean`；
  - `api.updateItem` 支持 `user_note?: string`；
  - 新增 `MarkdownExportScope`、`MarkdownExportRequest`、`MarkdownExportResponse` 及 `api.exportMarkdown(body: MarkdownExportRequest)`。
- [ ] `ReaderPane.tsx`：
  - 新增「个人批注」卡片（支持编辑、保存、`Ctrl+Enter` / `Cmd+Enter` 快捷保存、清空，显示最近保存时间；切换条目时若 `has_note && !user_note` 会由 `App.tsx` 自动拉取详情补全）；
  - 保持紧凑清爽，完美适配浅/深色主题与专注阅读模式。
- [ ] `FeedList.tsx`：
  - 条目卡片元信息中当 `item.has_note` 为真时展示小巧的「已批注」微标；
  - 头部操作区新增「导出研报」按钮（`FileDown` 图标），点击打开 `ExportReportModal` 并自动预选当前语境对应的导出范围。
- [ ] `ExportReportModal.tsx`（新建）：
  - 支持选择范围（已收藏 / 指定研究专题 / 今日精选 / 全部批注笔记）、自定义标题、勾选「包含 AI 摘要」「包含 AI 深度精读」「包含个人批注」、条数上限；
  - 点击「生成研报」或自动加载预览，支持在「渲染预览」与「Markdown 原文」间切换，提供「一键复制」与「下载 .md」按钮；
  - 完整支持焦点管理、`Esc` 关闭与浅/深色主题。
- [ ] `App.tsx`：
  - `detailCache` 与 `onItemUpdated` / `handleUpdateItem` 正确同步 `user_note`、`note_updated_at`、`has_note`；当选中条目 `has_note && !user_note` 时自动触发 `api.getItem` 补全详情；
  - 在 `CommandPalette` 的快捷动作中新增「导出 Markdown 研报」命令；打开 `ExportReportModal` 时暂停单键快捷键。

## 5. 验收命令
```powershell
cd backend; uv run pytest -v tests/test_notes_and_export.py; if ($LASTEXITCODE -eq 0) { uv run pytest -q }; if ($LASTEXITCODE -eq 0) { uv run ruff check app tests }
cd frontend; npm run build
```
