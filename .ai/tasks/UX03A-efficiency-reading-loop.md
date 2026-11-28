# 工单：UX03A - 效率阅读闭环（Ctrl+K 全局命令面板 + 批量一键已读 + 快捷键速查 + 窄屏精读抽屉）

## 1. 目标
补齐 Info Radar 的高频效率阅读闭环：
1. 后端新增 `POST /api/items/mark-read` 批量标记已读接口（支持按当前视图筛选条件或指定 `item_ids` 幂等清零）。
2. 前端新增 **`Ctrl+K` / `Cmd+K` 全局命令面板**、**FeedList 一键全部已读**、**`?` 快捷键速查弹窗**，以及 **`< lg` 窄屏/半屏抽屉式精读面板**，全组件严格适配已有的浅色/深色主题。

## 2. 允许修改/新建的文件范围
- `backend/app/db.py`
- `backend/app/api/routes.py`
- `backend/tests/test_mark_read.py`（新建）
- `frontend/src/api/client.ts`
- `frontend/src/App.tsx`
- `frontend/src/components/FeedList.tsx`
- `frontend/src/components/ReaderPane.tsx`
- `frontend/src/components/CommandPalette.tsx`（新建）
- `frontend/src/components/ShortcutsModal.tsx`（新建）

## 3. 禁止修改的文件
- 不得修改上述范围外的无关模块与 `docs/ARCHITECTURE.md`（契约已由统筹方更新）。

## 4. 技术规格与验收标准

### 4.1 后端 `POST /api/items/mark-read`
- [ ] 请求体 `MarkReadRequest` 字段全部可选：
  - `item_ids: list[int] | None = Field(default=None, max_length=200)`（每项 > 0）
  - `source_id: int | None = None`
  - `category: str | None = None`
  - `topic_id: int | None = Field(default=None, gt=0)`
  - `tag: str | None = None`
  - `min_score: int = Field(default=0, ge=0, le=10)`
  - `since: AwareDatetime | None = None`
  - `q: str | None = None`
- [ ] 在 `RadarRepository` 中新增 `mark_items_read(...) -> int`：
  - 若提供 `item_ids`（非空），在短事务内更新 `id IN (...) AND is_read = 0` 为 `is_read = 1`，返回实际更新行数 `rowcount`；若 `item_ids == []` 直接返回 `0`。
  - 若未提供 `item_ids`，复用现有查询过滤逻辑（`topic_id` 不存在时抛出 `LookupError("专题不存在")` 并由路由返回 `404`），找出符合当前筛选条件且 `noise_mode="active"`、`is_read=False` 的条目 ID（注意当有 `topic_id` 时要尊重专题过滤规则），批量更新 `is_read = 1` 并返回实际更新行数。
  - 返回 `{"updated": count}`，重复调用幂等返回 `{"updated": 0}`。
- [ ] `backend/tests/test_mark_read.py`（全离线）覆盖：
  - 按 `item_ids` 批量已读及幂等性；
  - 按 `source_id` / `category` / `tag` / `min_score` / `since` 精准范围已读；
  - 按 `topic_id` 过滤已读，且不存在的 `topic_id` 返回 `404`；
  - 不误标已隐藏（`is_dismissed=1`）或命中屏蔽词（`is_muted=1`）的条目。

### 4.2 前端 `client.ts`
- [ ] 导出 `MarkReadRequest` 类型与 `api.markItemsRead(body: MarkReadRequest = {}) => request<{ updated: number }>('/items/mark-read', { method: 'POST', body: JSON.stringify(body) })`。

### 4.3 前端全局命令面板 `CommandPalette.tsx`
- [ ] 全局监听 `Ctrl+K` / `Cmd+K`（`event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey)`）打开/关闭命令面板（在输入框内按下也应能唤起），并在顶部搜索框右侧显示轻量的 `Ctrl K` 徽标按钮供鼠标点击打开。
- [ ] 面板支持：
  - 自动聚焦搜索输入框，按中文/英文关键词实时模糊过滤命令；
  - 键盘 `ArrowDown` / `ArrowUp` 移动高亮，`Enter` 执行选中项，`Esc` 关闭；
  - 分组展示：
    1. **视图导航**：今日简报、全部动态、今日精选、未读、已收藏；
    2. **快捷动作**：立即抓取最新信号、精选订阅源包、过滤规则、新建研究专题、添加信息源、切换浅色/深色/跟随系统主题、专注阅读模式（有选中条目时）、快捷键速查；
    3. **研究专题**（动态列出 `topics`）；
    4. **领域分类**（动态列出 `sources` 去重后的 `category`）；
    5. **信息源**（动态列出 `sources`）。
  - 完整适配浅色与深色模式（`dark:*`）。

### 4.4 前端批量一键已读（`FeedList.tsx` + `App.tsx`）
- [ ] 在 `FeedList.tsx` 头部操作区增加「全部已读」按钮（带 `CheckCheck` 图标，仅当当前视图非空且存在未读或处于 `unread` 视图时可点，执行中显示 loading 态）。
- [ ] 当 `total > 30` 时弹出 `window.confirm` 二次确认（如“将当前筛选范围下的全部未读动态标为已读？”），避免误操作；`<= 30` 直接执行。
- [ ] 成功后更新本地列表、`digest` 计数并弹出 toast（如 `已将 N 条动态标为已读` 或 `当前范围已无未读动态`）。

### 4.5 前端快捷键速查弹窗 `ShortcutsModal.tsx`
- [ ] 按 `?`（`event.key === '?'` 且焦点不在输入框、无其他弹窗打开时）或从命令面板 / 顶栏快捷图标打开。
- [ ] 按「全局导航」与「精读操作」分组展示所有快捷键，支持 `Esc` 关闭，完整适配浅色/深色模式。

### 4.6 窄屏精读抽屉（`< lg` 视口）
- [ ] 当视口 `< lg` 时，点击 `FeedList` 或 `DailyBriefingView` 中的任意条目，以全屏/侧滑抽屉形式展示 `ReaderPane`（不再因为 `hidden lg:flex` 完全无法阅读）；
- [ ] 抽屉顶部栏在 `< lg` 时显示「← 返回列表」按钮（`lg:hidden`），点击或按 `Esc` 关闭抽屉回到列表。

## 5. 验收命令
```powershell
cd backend; uv run pytest -v tests/test_mark_read.py; if ($LASTEXITCODE -eq 0) { uv run pytest -q }; if ($LASTEXITCODE -eq 0) { uv run ruff check app tests }
cd frontend; npm run build
```
