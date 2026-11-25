# 工单 T010：信息流排序切换（按相关性 / 按最新）+ 快捷筛选胶囊（评分 / 时间 / 点击标签）

## 1. 目标
在不修改数据库表结构的前提下，显著提升中栏信息流的浏览效率：
1. 支持 **「按相关性 / 按最新」** 一键切换排序（解决当前只能按分数排、难以第一时间看到最新动态的问题）。
2. 中栏新增轻量 Google Material 3 **快捷筛选胶囊**：支持按 **评分阈值（全部 / ≥ 7 分 / ≥ 8 分）**、**时间窗口（全部 / 今日 / 近 7 天）** 快速过滤，并支持点击文章卡片或阅读面板中的 `#标签` 一键按标签筛选与清除。

## 2. 允许修改/新建的文件范围
- `backend/app/models.py`
- `backend/app/db.py`
- `backend/app/api/routes.py`
- `backend/tests/test_api.py`
- `frontend/src/api/client.ts`
- `frontend/src/App.tsx`
- `frontend/src/components/FeedList.tsx`
- `frontend/src/components/ReaderPane.tsx`

## 3. 禁止修改的文件
- 禁止修改 `docs/ARCHITECTURE.md`（契约已就绪，请 100% 对齐 `docs/ARCHITECTURE.md`）。
- 禁止修改 `backend/pyproject.toml`、`frontend/package.json`、`backend/app/collectors/`、`frontend/src/style.css` 及其他无关组件。
- **编码红线**：所有读写必须使用 UTF-8 编码，严禁引入任何 `???` 乱码。

## 4. 技术规格与验收标准

### 4.1 后端排序与标签精确筛选（`models.py` / `db.py` / `routes.py`）
- [ ] `backend/app/models.py`：导出 `ItemSortBy = Literal["relevance", "latest"]`。
- [ ] `backend/app/db.py`：`RadarRepository.list_items(...)` 新增 `sort_by: ItemSortBy = "relevance"` 与 `tag: str | None = None`：
  - 排序逻辑：保留 `score_order=True` 时按 `i.score DESC, i.id DESC`；否则当 `sort_by == "latest"` 时按 `COALESCE(i.published_at, i.fetched_at) DESC, i.score DESC, i.id DESC`，当 `sort_by == "relevance"` 时保持 `ITEM_ORDER`（`i.score DESC, COALESCE(i.published_at, i.fetched_at) DESC, i.id DESC`）。
  - 标签过滤：`norm_tag = (tag or "").strip().casefold()`，非空时在分页与计算 `total` **之前**执行大小写不敏感精确匹配（`any(t.strip().casefold() == norm_tag for t in item.tags)`），避免子串误匹配（如搜 `AI` 不应命中 `Email`），确保 `total` 与 `limit`/`offset` 分页严格一致。
- [ ] `backend/app/api/routes.py`：`GET /api/items` 新增可选 Query 参数 `sort_by: ItemSortBy = "relevance"` 与 `tag: str | None = None`，透传给 `repo.list_items(...)`（非法 `sort_by` 自动返回 `422`）。

### 4.2 前端排序切换与快捷筛选胶囊（`client.ts` / `App.tsx` / `FeedList.tsx` / `ReaderPane.tsx`）
- [ ] `frontend/src/api/client.ts`：新增 `export type ItemSortBy = 'relevance' | 'latest'`，`ItemQuery` 补充 `sort_by?: ItemSortBy` 与 `tag?: string`。
- [ ] **排序切换胶囊**（`FeedList.tsx` / `App.tsx`）：
  - 将中栏顶栏原有的静态文案「按相关性排序」升级为紧凑的 Material 3 分段胶囊切换：**「按相关性」** / **「按最新」**，切换时重置 `page = 0`。
- [ ] **快捷筛选胶囊条**（`FeedList.tsx` / `App.tsx`）：
  - 在中栏顶栏与指标条之间（或紧凑合并入筛选条）放置 Google Material 3 轻量筛选胶囊：
    1. **评分阈值**：`全部评分`（0）、`≥ 7 分`（7）、`≥ 8 分`（8）。当处于「今日精选」视图（`view === 'today'`）时，基础阈值仍为 7（传 `Math.max(7, minScore)`），避免破坏今日精选口径。
    2. **时间范围**：`全部时间`、`今日`（本机自然日 0 点转 ISO UTC）、`近 7 天`（本机自然日 0 点往前推 6 天转 ISO UTC）。当处于「今日精选」视图时时间范围固定为今日（禁用时间切换或清晰标示），其他视图可自由切换。
    3. **标签筛选 Chip 与一键重置**：选中 `tag` 时在中栏顶部筛选 Chip 区显示 `#标签 ×`（可一键清除）；当存在非默认评分、时间或标签筛选时显示轻量 **「重置筛选」** 按钮一键清空。
- [ ] **点击 `#标签` 联动筛选**（`FeedList.tsx` / `ReaderPane.tsx`）：
  - `FeedList.tsx`：点击文章卡片上的任意标签胶囊（阻止冒泡，不触发选中文章）可一键按该标签筛选（再次点击同一标签取消筛选），当前激活标签高亮显示（`bg-[#d3e3fd] text-[#041e49]`）。
  - `ReaderPane.tsx`：文章标签本体点击同样支持按该标签筛选，并与 T009 已有的「屏蔽该标签」交互清晰分离、互不冲突。
  - 切换筛选条件或排序时，遵循 T008 规范正确重置 `page = 0` 与焦点状态。

### 4.3 单元测试（`backend/tests/test_api.py`）
- [ ] 全部离线 Mock，补充测试：
  - `GET /api/items?sort_by=latest` 与 `sort_by=relevance` 排序结果（含 `published_at` 为 `None` 回退到 `fetched_at`），以及非法 `sort_by` 返回 `422`。
  - `GET /api/items?tag=...` 大小写不敏感精确匹配（验证 `tag=ai` 不会误匹配 `Email`）、与 `min_score`/`since`/`mute_rules` 组合时的 `total` 与分页准确性。

## 5. 验收命令
```powershell
cd backend
uv run ruff check app tests
uv run pytest -v
cd ../frontend
npm run build
```
