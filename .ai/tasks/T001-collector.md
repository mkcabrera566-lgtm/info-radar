# 工单 T001：数据库层与多源采集插件框架

## 1. 目标
实现 SQLite 存储层（`RadarRepository`、WAL 短事务与锁冲突重试、默认种子源）以及可扩展的多源采集框架（支持 `rss`、`github_releases`、`hackernews` 三类源与规范化指纹去重）。

## 2. 允许修改/新建的文件范围
- `backend/pyproject.toml`、`backend/uv.lock`（如需微调或锁定后端依赖）
- `backend/app/__init__.py`
- `backend/app/config.py`
- `backend/app/db.py`
- `backend/app/models.py`
- `backend/app/collectors/__init__.py`
- `backend/app/collectors/base.py`
- `backend/app/collectors/rss.py`
- `backend/app/collectors/github_releases.py`
- `backend/app/collectors/hackernews.py`
- `backend/app/collectors/registry.py`
- `backend/tests/test_collectors.py`

## 3. 禁止修改的文件
- 禁止修改 `docs/ARCHITECTURE.md`、`frontend/` 以及 `backend/app/api/`、`backend/app/services/`。

## 4. 技术规格与验收标准
严格对照 `docs/ARCHITECTURE.md` 第 1 节与第 3 节内部契约：
- [ ] `config.py`：使用 `pydantic-settings` 读取 `.env`（支持 `DATABASE_PATH`、`LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL`、`FETCH_INTERVAL_MINUTES`、`INTEREST_KEYWORDS`）。
- [ ] `models.py`：严格导出第 3.1 节规定的 `SourceType`、`CollectedItem`、`ItemCreate`、`SourceOut`、`ItemOut`。
- [ ] `db.py`：
  - 严格实现第 3.2 节规定的 `RadarRepository` 全部方法签名。
  - `items` 表使用联合唯一约束 `UNIQUE(source_id, fingerprint)`；`config_json` / `tags_json` 编解码全部封装在 `db.py` 内部。
  - 写操作使用短事务，对 `sqlite3.OperationalError`（`locked`）做最多 3 次退避重试。
  - `init_db(seed_defaults=True)` 在 `sources` 表为空时自动写入 3 条默认启用源（Hacker News Top、一条优质技术 RSS、以及 `fastapi/fastapi` 的 GitHub Releases）。
- [ ] `collectors/base.py`：
  - 定义 `BaseCollector`（`async def fetch(self, config: dict) -> list[CollectedItem]`）。
  - 实现 `make_fingerprint(source_type: str, url: str | None, external_id: str | None = None) -> str`：优先对 URL 做规范化（转小写 scheme/host、去掉 fragment `#...` 及 `utm_*` / `fbclid` / `ref` 追踪参数，**保留路径本身与尾斜杠语义**）后取 SHA-256；无 URL 时使用 `f"{source_type}:{external_id}"` 取 SHA-256。
- [ ] 实现 3 个采集器（使用 `httpx.AsyncClient(timeout=15.0)` 与合理 `User-Agent`）：
  - `rss.py`：用 `httpx` 拉取 XML 再交由 `feedparser.parse` 解析。
  - `github_releases.py`：调用 `https://api.github.com/repos/{repo}/releases?per_page=10`（`external_id` 使用 `f"{repo}:{release_id}"`）。
  - `hackernews.py`：拉取 HN Firebase `topstories` 前 N 条，使用 `asyncio.Semaphore(5)` 限流并发拉取详情。
- [ ] `collectors/registry.py`：提供 `get_collector(source_type: str) -> BaseCollector`。
- [ ] `tests/test_collectors.py`：覆盖 `RadarRepository` 全部契约方法（含 `UNIQUE(source_id, fingerprint)` 跨源不冲突、`since` 过滤、`get_today_digest`）、指纹规范化、以及 3 个采集器解析逻辑（全部 Mock，严禁真实外网请求）。

## 5. 验收命令
```powershell
cd backend
uv sync --extra dev
uv run ruff check app tests
uv run pytest tests/test_collectors.py -v
```
