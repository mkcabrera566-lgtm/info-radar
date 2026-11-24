# 工单 T002：AI 评分摘要服务、定时调度与 FastAPI 接口

> 前置条件：请确保 `T001` 已合并到当前分支。

## 1. 目标
实现信息处理管线（调用 OpenAI 兼容接口进行 1~10 分相关性打分与中文摘要，无 Key 时自动降级为本地关键词规则打分）、APScheduler 定时调度器，以及 `docs/ARCHITECTURE.md` 定义的全部 REST API。

## 2. 允许修改/新建的文件范围
- `backend/app/services/__init__.py`
- `backend/app/services/scorer.py`
- `backend/app/services/pipeline.py`
- `backend/app/services/scheduler.py`
- `backend/app/api/__init__.py`
- `backend/app/api/routes.py`
- `backend/app/main.py`
- `backend/tests/test_api.py`

## 3. 禁止修改的文件
- 禁止修改 `docs/ARCHITECTURE.md`、`frontend/` 以及 `backend/app/collectors/`。

## 4. 技术规格与验收标准
严格对照 `docs/ARCHITECTURE.md` 第 2 节 REST API 契约：
- [ ] `services/scorer.py`：
  - 提供 `async def score_and_summarize(title: str, raw_content: str, keywords: list[str]) -> ScoreResult(score: int, summary: str, tags: list[str])`。
  - 当 `LLM_API_KEY` 非空时，通过 `httpx` 调用 `{LLM_BASE_URL}/chat/completions` 请求 JSON 格式输出（超时 20s，失败自动回退到规则引擎，不得导致整批抓取崩溃）。
  - 当 `LLM_API_KEY` 为空或调用失败时，使用本地关键词规则打分（匹配 `INTEREST_KEYWORDS` 计算 4~10 分，截取清理后的首句作为摘要，提取命中标签）。
- [ ] `services/pipeline.py`：
  - 提供 `async def run_fetch(source_id: int | None = None) -> FetchRunResult`。
  - 使用模块级 `asyncio.Lock` 防止定时任务与手动点击触发并发重入。
  - 单个信息源抓取失败时，记录 `last_error` 到 `sources` 表，继续抓取其他源，不得中断整个批次。
- [ ] `services/scheduler.py`：使用 `AsyncIOScheduler` 按 `FETCH_INTERVAL_MINUTES` 定期触发 `run_fetch()`，在 FastAPI `lifespan` 中启停。
- [ ] `api/routes.py` & `main.py`：
  - 配置 CORS 允许 `http://localhost:5173`。
  - 完整实现：`GET /api/health`、`GET/POST/PATCH/DELETE /api/sources`、`GET/PATCH /api/items`、`POST /api/fetch/run`、`GET /api/digest/today`。
- [ ] `tests/test_api.py`：使用 FastAPI `TestClient` + 临时 SQLite 文件 + Mock 采集器，测试所有 API 端点的正常路径、过滤排序、错误隔离和日报接口。

## 5. 验收命令
```powershell
cd backend
uv run ruff check app tests
uv run pytest -v
```
