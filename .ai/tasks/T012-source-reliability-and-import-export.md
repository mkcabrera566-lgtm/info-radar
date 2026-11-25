# 工单 T012：信息源编辑、单源重试、健康度与 OPML/JSON 导入导出

## 1. 目标
补齐信息源日常运维与订阅迁移闭环，让用户能够一眼识别源的健康状态、在线修改配置、对单源独立重试恢复，并安全迁入/迁出订阅列表：
1. **源健康度与失败退避**：区分「最近尝试时间」与「最近成功时间」，记录连续失败次数、指数退避截止时间与最近出新时间；自动批量抓取跳过退避期内的异常源，单源手动重试绕过退避立即恢复。
2. **订阅迁移入口**：RSS 走标准 OPML 2.0（支持分类往返），GitHub / HN / 全量源走原生 JSON 导入导出，均保证幂等去重不重复创建。
3. **前端闭环**：`SourceModal` 支持添加/编辑双模式；`SourceSidebar` 展示健康状态与单源重试/编辑入口，并提供轻量导入导出交互。

## 2. 允许修改/新建的文件范围
- `backend/app/models.py`
- `backend/app/db.py`
- `backend/app/services/pipeline.py`
- `backend/app/services/source_io.py`（新建：OPML 2.0 与 JSON 导入导出解析/序列化纯逻辑）
- `backend/app/api/routes.py`
- `backend/tests/test_api.py`
- `backend/tests/test_pipeline.py`
- `backend/tests/test_source_io.py`（新建：OPML/JSON 导入导出离线单元测试）
- `frontend/src/api/client.ts`
- `frontend/src/App.tsx`
- `frontend/src/components/SourceSidebar.tsx`
- `frontend/src/components/SourceModal.tsx`
- `frontend/src/components/SourceImportExportModal.tsx`（新建：导入导出弹窗）

## 3. 禁止修改的文件
- 禁止修改 `docs/ARCHITECTURE.md`（契约已更新就绪，请 100% 对齐 `docs/ARCHITECTURE.md`）。
- 禁止修改 `backend/pyproject.toml`、`frontend/package.json`、`frontend/src/style.css` 及其他无关组件（如 `FeedList.tsx`、`ReaderPane.tsx`、`CopilotPanel.tsx`、`FilterDrawer.tsx`）。
- **编码红线**：所有读写必须使用 UTF-8 编码，严禁引入任何 `???` 乱码。

## 4. 技术规格与验收标准

### 4.1 信息源健康度字段与增量迁移（`models.py` / `db.py`）
- [ ] `models.py`：
  - 导出 `SourceHealthStatus = Literal["healthy", "error", "stale", "disabled", "never_fetched"]` 与 `ImportSourcesResult(BaseModel)`（`imported: int`, `skipped: int`, `errors: list[str] = Field(default_factory=list)`）。
  - `SourceOut` 新增字段（均严格匹配 `docs/ARCHITECTURE.md`）：
    - `last_success_at: str | None = None`
    - `consecutive_failures: int = 0`
    - `next_retry_at: str | None = None`
    - `last_new_items_at: str | None = None`
    - `health_status: SourceHealthStatus = "healthy"`
- [ ] `db.py`：
  - 在 `init_db()` 中幂等为 `sources` 表新增列：
    - `last_success_at TEXT`
    - `consecutive_failures INTEGER NOT NULL DEFAULT 0`
    - `next_retry_at TEXT`
    - `last_new_items_at TEXT`
  - 历史数据幂等回填：
    - 若 `last_success_at IS NULL AND last_fetched_at IS NOT NULL AND last_error IS NULL`，回填 `last_success_at = last_fetched_at`。
    - 若 `last_error IS NOT NULL AND consecutive_failures = 0`，回填 `consecutive_failures = 1`。
  - `_source(row)` 计算派生字段 `health_status`：
    1. `not enabled` → `"disabled"`
    2. `consecutive_failures > 0 or bool(last_error)` → `"error"`
    3. `last_fetched_at is None` → `"never_fetched"`
    4. `stale` 判定：当 `last_new_items_at` 非空且距当前 UTC 超过 14 天，或 `last_new_items_at` 为空且 `last_success_at` 非空且 `created_at` 距当前 UTC 超过 14 天 → `"stale"`
    5. 其余 → `"healthy"`
  - `update_source_fetch_status(self, source_id: int, fetched_at: str, error: str | None = None, *, new_items_count: int = 0) -> None`：
    - **成功（`error is None`）**：更新 `last_fetched_at = fetched_at`、`last_success_at = fetched_at`、`last_error = None`、`consecutive_failures = 0`、`next_retry_at = None`；若 `new_items_count > 0` 同时更新 `last_new_items_at = fetched_at`。
    - **失败（`error is not None`）**：更新 `last_fetched_at = fetched_at`、`last_error = error`、`consecutive_failures = consecutive_failures + 1`、**不修改 `last_success_at`**；按新连续失败次数计算指数退避 `next_retry_at = fetched_at + min(360, 15 * 2**(failures - 1)) 分钟`（15m → 30m → 60m → 120m → 240m → 360m 封顶）。

### 4.2 采集退避与单源手动重试（`pipeline.py` / `routes.py`）
- [ ] `pipeline.py`：
  - `run_fetch(repo, source_id=None)`：
    - 当 `source_id is None`（批量抓取）时：跳过 `next_retry_at` 非空且晚于当前 UTC 时间的源（不计入 `sources_processed` 也不报错）。
    - 当 `source_id is not None`（单源重试）时：**无视 `next_retry_at` 退避窗口**立即执行抓取（仅当源启用时）。
    - 源抓取成功时记录该源本次实际新增条数 `source_new_items`，并传给 `repo.update_source_fetch_status(source.id, fetched_at, new_items_count=source_new_items)`。
- [ ] `routes.py`：
  - `POST /api/fetch/run`：若传入 `source_id`，目标源不存在返回 `404`；若目标源存在但已停用（`enabled is False`），返回 `400`（可读中文提示“该信息源已停用，请先启用后再抓取”）。

### 4.3 OPML 2.0 与原生 JSON 导入导出（`backend/app/services/source_io.py` / `routes.py`）
- [ ] 新建 `backend/app/services/source_io.py`（使用 Python 标准库 `xml.etree.ElementTree`，不新增第三方依赖）：
  - `export_opml(sources: list[SourceOut]) -> str`：仅导出 `type == "rss"` 的源，按 `category` 分组为 `<outline text="分类" title="分类">`，子节点含 `type="rss"`、`text`、`title`、`xmlUrl`，输出带 UTF-8 声明的合法 OPML 2.0 XML。
  - `parse_opml(opml_text: str) -> tuple[list[dict], list[str]]`：解析 OPML XML（支持嵌套分类文件夹与根级扁平 `<outline>`），忽略无 `xmlUrl` 的容器节点；校验 `xmlUrl` 必须为 `http://` 或 `https://`，非法记录进 `errors`；名称缺失时回退为 `xmlUrl` 域名或完整 URL；无父分类归入 `"未分类"`。XML 解析失败抛出 `ValueError("OPML 格式无效，请检查 XML 内容")`。
  - `export_sources_json(sources: list[SourceOut]) -> dict`：返回 `{"version": 1, "exported_at": <UTC ISO>, "sources": [{"name", "type", "category", "config", "enabled"}, ...]}`。
  - `source_dedup_key(source_type: SourceType, config: dict) -> str`：用于导入幂等去重：
    - `rss`：`f"rss:{canonicalize_url(str(config.get('url', '')))}"`
    - `github_releases`：`f"github_releases:{str(config.get('repo', '')).strip().lower()}"`
    - `github_trending`：`f"github_trending:{int(config.get('days', 7))}:{str(config.get('language', '')).strip().lower()}:{int(config.get('limit', 15))}"`
    - `hackernews`：`f"hackernews:{int(config.get('limit', 30))}"`
- [ ] `routes.py` 新增 4 个端点（注意静态路径 `/sources/export/*`、`/sources/import/*` 放在 `/sources/{source_id}` 之前，避免路由冲突）：
  - `GET /api/sources/export/opml` → 返回 `Response(content=xml, media_type="application/xml; charset=utf-8", headers={"Content-Disposition": 'attachment; filename="info-radar-rss.opml"'})`
  - `POST /api/sources/import/opml` → 请求体 `{"opml": string}`，XML 非法返回 `422`；与现有源按 `source_dedup_key` 及同批去重，逐条创建新 RSS 源并返回 `ImportSourcesResult`。
  - `GET /api/sources/export/json` → 返回原生 JSON 导出对象。
  - `POST /api/sources/import/json` → 请求体 `{"sources": list[SourceImportItem]}`，逐项校验（`rss` 需合法 `http(s)` url、`github_releases` 需 `owner/repo`），按 `source_dedup_key` 幂等去重创建，返回 `ImportSourcesResult`。

### 4.4 前端编辑、单源重试、健康度与导入导出（`client.ts` / `App.tsx` / `SourceSidebar.tsx` / `SourceModal.tsx` / `SourceImportExportModal.tsx`）
- [ ] `client.ts`：
  - 新增 `SourceHealthStatus` 与 `ImportSourcesResult`；`Source` 补充 `last_success_at`、`consecutive_failures`、`next_retry_at`、`last_new_items_at`、`health_status`。
  - 新增 API 方法：`exportOpml()`（返回 XML 文本）、`importOpml(opml: string)`、`exportSourcesJson()`、`importSourcesJson(sources: SourceCreate[])`。
- [ ] `SourceModal.tsx`：
  - 支持可选 `source?: Source | null` 参数与 `onSaved: () => void`（或兼容原 `onCreated`）：
    - 当传入 `source` 时进入 **「编辑信息源」** 模式：预填名称、分类、对应 `type` 的配置项与启用状态；类型下拉框设为 `disabled`（不可修改类型）；提交调用 `api.updateSource(source.id, { name, category, config, enabled })`。
    - 未传 `source` 时保持原有「添加信息源」行为。
- [ ] `SourceSidebar.tsx`：
  - 状态指示点与副标题清晰区分 5 种 `health_status`：
    - `healthy`：绿点 + `relativeTime(source.last_success_at ?? source.last_fetched_at)`
    - `error`：红点 + `失败 ${source.consecutive_failures} 次`（悬停 `title` 显示 `source.last_error` 与上次成功时间）
    - `stale`：琥珀点 + `长期无更新`
    - `never_fetched`：浅灰蓝点 + `尚未抓取`
    - `disabled`：灰点 + `已停用`
  - 悬停操作区新增两个轻量图标按钮（保持紧凑不挤占名称）：
    1. **「立即抓取/重试」**（RefreshCw 图标）：调用 `api.runFetch(source.id)`（停用源禁用），抓取中显示旋转，完成后弹出清晰 toast（如 `「源名」抓取完成，新增 N 条` 或具体错误）。
    2. **「编辑」**（Pencil 图标）：打开编辑态 `SourceModal`。
  - 在「信息源」标题栏右侧新增轻量 **「导入/导出」** 按钮，打开 `SourceImportExportModal`。
- [ ] `SourceImportExportModal.tsx`（Material 3 `<dialog>` 风格，与 `SourceModal` 一致）：
  - **导出区**：一键下载 OPML（仅 RSS，`.opml`）与一键下载 JSON（全部信息源，`.json`）。
  - **导入区**：支持选择本地 `.opml` / `.xml` / `.json` 文件（自动按扩展名或内容识别，也可粘贴文本），调用对应导入接口，展示「新增 X 个、跳过重复 Y 个」及错误明细，并在有新增时回调刷新源列表。

### 4.5 离线单元测试（全部 Mock，零外网）
- [ ] `backend/tests/test_source_io.py`：
  - OPML 导出/导入中文分类往返、扁平与嵌套 `<outline>` 解析、非法 URL 记入 `errors`、坏 XML 返回错误。
  - JSON 导出/导入全部 4 类源往返与幂等去重（重复导入第二遍 `imported == 0`、`skipped == N`）。
- [ ] `backend/tests/test_pipeline.py` & `backend/tests/test_api.py`：
  - 历史数据库无新列时幂等迁移与回填（`last_success_at`、`consecutive_failures`）。
  - 源抓取失败不覆盖 `last_success_at`、递增 `consecutive_failures`、设置 `next_retry_at` 且 `health_status == "error"`。
  - 批量抓取自动跳过处于 `next_retry_at` 退避期内的源；单源重试（`source_id`）绕过退避并成功后重置 `consecutive_failures = 0`、`next_retry_at = None`、`health_status == "healthy"`。
  - 对停用源调用单源 `POST /api/fetch/run` 返回 `400`。
  - 4 个导入导出 HTTP 端点（`GET/POST` OPML 与 JSON）接口测试。

## 5. 验收命令
```powershell
cd backend
uv run ruff check app tests
uv run pytest -v
cd ../frontend
npm run build
```
