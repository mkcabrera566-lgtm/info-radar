# 工单 T002：AI 评分摘要服务、定时调度与 FastAPI 接口

> 前置条件：请确保 `T001` 已合并到当前分支。

## 1. 目标
基于 `T001` 提供的 `RadarRepository` 与采集器，实现信息处理管线（AI 打分摘要 + 规则降级）、单进程定时调度器，以及 `docs/ARCHITECTURE.md` 第 2 节定义的全部 REST API。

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
- 禁止修改 `docs/ARCHITECTURE.md`、`frontend/`、`backend/pyproject.toml` 以及 `backend/app/collectors/`。

## 4. 技术规格与验收标准
严格对照 `docs/ARCHITECTURE.md` 第 2 节与第 3 节：
- [ ] `services/scorer.py`：
  - 提供 `async def score_and_summarize(title: str, raw_content: str, keywords: list[str]) -> ScoreResult(score: int, summary: str, tags: list[str])`。
  - 当 `LLM_API_KEY` 非空时，通过 `httpx` 调用 `{LLM_BASE_URL}/chat/completions`（超时 20s），解析 JSON 格式结果；失败自动回退到规则引擎。
  - 当 `LLM_API_KEY` 为空或调用失败时，使用本地关键词规则打分（匹配 `INTEREST_KEYWORDS` 输出 4~10 分，生成非空摘要字符串或 `""`，提取命中标签）。
- [ ] `services/pipeline.py`：
  - 提供 `async def run_fetch(repo: RadarRepository, source_id: int | None = None) -> FetchRunResult`。
  - **非阻塞防重入**：使用模块级 `asyncio.Lock`；若 `lock.locked()` 为真，**立即返回** `status="already_running"`，不得排队阻塞。
  - **事务与超时隔离**：所有网络抓取与 LLM 评分都在数据库事务外完成；单源抓取超时 30s、整批任务总超时 90s（`asyncio.wait_for`）；LLM 评分并发度用 `asyncio.Semaphore(3)` 限制。
  - 单个信息源失败或超时时，通过 `repo.update_source_fetch_status()` 记录 `last_error`，继续处理其他源，不中断整批任务。
- [ ] `services/scheduler.py`：使用 `AsyncIOScheduler`（`max_instances=1`）按 `FETCH_INTERVAL_MINUTES` 定期触发 `run_fetch()`，在 FastAPI `lifespan` 中启停（单 worker 运行）。
- [ ] `api/routes.py` & `main.py`：
  - 配置 CORS 允许 `http://localhost:5173`。
  - 完整实现：`GET /api/health`、`GET/POST/PATCH/DELETE /api/sources`、`GET/PATCH /api/items`（含 `since` 参数）、`POST /api/fetch/run`、`GET /api/digest/today`（按本机系统时区自然日计算 `date` 与 `since_utc`）。
- [ ] `tests/test_api.py`：使用 FastAPI `TestClient` + 临时 SQLite 文件 + Mock 采集器，测试全部端点、可空字段输出、`since` 过滤、单源错误隔离、重复触发返回 `already_running` 以及日报接口。

## 5. 验收命令
```powershell
cd backend
uv run ruff check app tests
uv run pytest -v
```
