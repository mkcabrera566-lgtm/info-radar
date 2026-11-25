# 工单 T008：P0 工程止血（先去重再调 AI、解读失败不污染缓存）+ 未读焦点防跳动 + 前端模块化拆分

## 1. 目标
彻底解决红队审查发现的两项 P0 工程隐性债，并同步优化阅读体验与前端可维护性：
1. **P0-1 先去重再调 LLM + 小批落库**：`pipeline.py` 采集后先按指纹去重（批内去重 + 数据库查重），仅对新增条目调用 `score_and_summarize()`，按小批次（每批 5 条）及时落库，并限制并发抓取源数，彻底杜绝重复刷新重复烧 Token 与批次超时丢失已完成打分的问题。
2. **P0-2 区分分析结果与失败状态**：`analyze_item()` 在未配置 API Key 或 LLM 调用失败时抛出 `AnalysisError`，路由返回 `503` 及可读中文 `detail`，严禁将报错提示文案写入 `items.deep_analysis` 污染持久化缓存。
3. **未读视图阅读焦点防跳动**：在「未读」视图点击文章自动标为已读后，右侧阅读面板保持锁定当前正在阅读的文章，不再因列表刷新而意外跳切到下一篇。
4. **前端模块化拆分**：将约 1600 行的 `frontend/src/App.tsx` 拆分为清晰的 `frontend/src/components/` 子组件模块，保持 100% 既有功能、样式与快捷键无回归。

## 2. 允许修改/新建的文件范围
- `backend/app/db.py`
- `backend/app/services/pipeline.py`
- `backend/app/services/scorer.py`
- `backend/app/api/routes.py`
- `backend/tests/test_api.py`
- `backend/tests/test_collectors.py`
- `frontend/src/App.tsx`
- `frontend/src/components/shared.tsx`（新建）
- `frontend/src/components/SourceSidebar.tsx`（新建）
- `frontend/src/components/FeedList.tsx`（新建）
- `frontend/src/components/ReaderPane.tsx`（新建）
- `frontend/src/components/CopilotPanel.tsx`（新建）
- `frontend/src/components/SourceModal.tsx`（新建）

## 3. 禁止修改的文件
- 禁止修改 `docs/ARCHITECTURE.md`（契约已更新对齐）。
- 禁止修改 `backend/pyproject.toml`、`frontend/package.json`、`backend/app/collectors/`、`frontend/src/style.css` 与 `frontend/src/api/client.ts`。
- **编码红线**：所有读写必须使用 UTF-8 编码，严禁引入任何 `???` 乱码。

## 4. 技术规格与验收标准

### 4.1 后端 P0-1：先去重再调 AI + 小批落库 + 源级并发限流（`db.py` / `pipeline.py`）
- [ ] `backend/app/db.py` 的 `RadarRepository` 新增只读方法：
  - `get_existing_fingerprints(self, source_id: int, fingerprints: list[str]) -> set[str]`：空列表直接返回 `set()`；非空时按每批最多 500 个指纹分片执行 `SELECT fingerprint FROM items WHERE source_id=? AND fingerprint IN (...)`，使用短生命周期只读连接，返回已存在的指纹集合。
- [ ] `backend/app/services/pipeline.py` 改造 `run_fetch()`：
  - 新增 `SOURCE_CONCURRENCY = 5` 与 `SCORE_CHUNK_SIZE = 5`（使用 `source_slots = asyncio.Semaphore(SOURCE_CONCURRENCY)` 限制同时抓取的信息源并发度，保持 `scoring_slots = asyncio.Semaphore(3)` 限制 LLM 打分并发度）。
  - 在 `process(source)` 抓取到 `items` 后：
    1. 先在内存中按 `item.fingerprint` 批内去重（保留首次出现）。
    2. 调用 `repo.get_existing_fingerprints(source.id, ...)` 过滤出真正尚未入库的 `fresh_items`；若 `fresh_items` 为空，跳过所有 `score_and_summarize()` 调用，直接更新 `update_source_fetch_status(source.id, fetched_at)`。
    3. 对 `fresh_items` 按 `SCORE_CHUNK_SIZE`（5 条）分批处理：每批内部通过 `asyncio.TaskGroup()` 并发调用 `prepare()`，每批完成后立即执行一次短事务 `repo.insert_items(prepared_chunk)` 并累加 `result.new_items`（确保即使后续批次触发 `BATCH_TIMEOUT`，前面已完成的批次也已安全落库，且打分期间绝不持有 SQLite 写锁）。

### 4.2 后端 P0-2：深度解读失败不污染缓存（`scorer.py` / `routes.py`）
- [ ] `backend/app/services/scorer.py`：
  - 定义 `class AnalysisError(RuntimeError): pass`。
  - `analyze_item(title: str, raw_content: str, url: str) -> str`：
    - 当 `settings.llm_api_key.strip()` 为空时，抛出 `AnalysisError("尚未配置大模型 API Key，请在 .env 中设置 LLM_API_KEY 后使用 AI 深度解读。")`。
    - 当 HTTP 请求错误、超时、响应结构异常或返回空内容时，记录 `logger.warning`，抛出 `AnalysisError("模型暂时繁忙或调用超时，AI 深度解读生成失败，请稍后重试。")`。
    - 成功时返回 `content.strip()`（保持返回 `str` 签名不变）。
- [ ] `backend/app/api/routes.py` 的 `POST /api/items/{item_id}/analyze`：
  - 兼容历史脏缓存清理：若 `item.deep_analysis` 以 `"尚未配置大模型 API Key"` 或 `"模型暂时繁忙或调用超时"` 开头，视为无效缓存，允许直接重新生成。
  - 捕获 `AnalysisError as error` 并抛出 `HTTPException(status_code=503, detail=str(error))`，绝不调用 `repo.update_item_analysis()` 写入错误提示。

### 4.3 前端未读阅读焦点锁定与组件模块化拆分（`frontend/src/`）
- [ ] **未读视图焦点不跳动**：
  - 在 `App.tsx` 中维护独立的 `activeItem: Item | null` 状态（而非仅靠 `items.find(...) ?? items[0]` 推导）：
    - 当用户点击条目或通过 `j`/`k`/Copilot 引用选中某条目时，同步更新 `selectedItemId` 与 `activeItem`。
    - 当列表 `items` 刷新包含 `selectedItemId` 时，用最新数据同步更新 `activeItem`；若当前处于 `view === 'unread'` 且该文章因刚刚被自动标为已读而从 `items` 中移出，**继续保留 `activeItem` 在右侧面板供用户安心读完**（包括继续使用收藏、深度解读、抓全文、Copilot 伴读，且所有更新同步写回 `activeItem`），直到用户主动切换其他文章、视图或筛选条件。
    - 当用户切换 `view`、`category`、`sourceId` 或搜索词导致新列表加载时，自然重置为新列表首条或空态。
- [ ] **前端模块化拆分**：
  - 将原 `App.tsx` 合理拆分为：
    - `frontend/src/components/shared.tsx`：共享类型/辅助函数与图标组件（`SourceTypeIcon`、`sourceTypeLabel`、`scoreBadgeStyle`、`getErrorMessage`、`VIEWS`、`View` 等）。
    - `frontend/src/components/SourceSidebar.tsx`：左侧导航栏、领域分组列表与源启停/删除操作。
    - `frontend/src/components/FeedList.tsx`：中栏顶部筛选 Chip、刷新中文摘要、指标条、文章卡片列表与分页栏。
    - `frontend/src/components/ReaderPane.tsx`：右侧面板双模式顶栏、精读工具栏、AI 摘要/深度解读、正文全文卡片与沉浸阅读展开态。
    - `frontend/src/components/CopilotPanel.tsx`：AI Copilot 双范围问答、快捷提问胶囊、引用跳转与输入栏。
    - `frontend/src/components/SourceModal.tsx`：添加信息源弹窗。
  - `frontend/src/App.tsx` 负责状态编排、数据加载、快捷键（完整保留 `j`/`k`/`s`/`o`/`c`/`f`）与 Toast，结构清晰易维护；视觉风格与所有交互 100% 保持原样无退化。

### 4.4 单元测试（`backend/tests/test_api.py` / `backend/tests/test_collectors.py`）
- [ ] 全部离线 Mock，严禁真实外网请求，新增验证：
  - `test_collectors.py`：测试 `get_existing_fingerprints()` 空列表、命中/未命中及超过 500 个指纹的分片查询。
  - `test_api.py`：
    - **重复采集不再调用 LLM**：同一源连续运行两次 `run_fetch`，以及单次抓取结果含重复指纹时，断言 `score_and_summarize` 仅对新指纹调用一次。
    - **小批落库容错**：抓取多条（如 7 条）且第 2 批触发超时/异常时，断言第 1 批（5 条）已安全落库不丢失。
    - **解读失败不污染缓存**：未配置 `LLM_API_KEY` 或 LLM 超时时，`POST /api/items/{id}/analyze` 返回 `503` 且 `repo.get_item(id).deep_analysis == ""`；随后恢复正常返回 200 并写入真实缓存；历史污染文案开头能自动穿透重新生成。

## 5. 验收命令
```powershell
cd backend
uv run ruff check app tests
uv run pytest -v
cd ../frontend
npm run build
```
