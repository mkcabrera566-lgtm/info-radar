# 工单 T001：数据库层与多源采集插件框架

## 1. 目标
实现 SQLite 存储层（含 WAL 模式、Schema 初始化、CRUD 与默认种子源）以及可扩展的多源采集框架（支持 `rss`、`github_releases`、`hackernews` 三类源与去重指纹生成）。

## 2. 允许修改/新建的文件范围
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
严格对照 `docs/ARCHITECTURE.md`：
- [ ] `config.py`：使用 `pydantic-settings` 读取 `.env`（支持 `DATABASE_PATH`、`LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL`、`FETCH_INTERVAL_MINUTES`、`INTEREST_KEYWORDS`）。
- [ ] `db.py`：
  - 自动创建数据库父目录；每次连接开启 `PRAGMA journal_mode=WAL;`、`PRAGMA foreign_keys=ON;`、`PRAGMA busy_timeout=5000;`。
  - 提供 `init_db()` 建表（`sources` 与 `items`），若 `sources` 表为空，自动写入 3 条默认启用种子源（Hacker News Top、Python/AI 热门 RSS 示例、一个知名开源项目的 GitHub Releases 如 `fastapi/fastapi`）。
  - 提供清晰的 Repository/函数方法：信息源 CRUD、批量写入条目（按 `fingerprint` 使用 `INSERT OR IGNORE` 返回新增条数）、条件查询条目（支持 `source_id` / `min_score` / `is_read` / `is_starred` / `q` / `limit` / `offset`）与状态更新。
- [ ] `collectors/base.py`：定义 `CollectedItem` Pydantic 模型、`BaseCollector` 抽象类（`async def fetch(self, config: dict) -> list[CollectedItem]`）以及规范化 URL / `make_fingerprint()` 去重函数（去掉 `utm_*` 追踪参数与尾部斜杠后 SHA-256）。
- [ ] 实现 3 个采集器（使用 `httpx.AsyncClient`，统一设置 `timeout=15.0` 和合理 `User-Agent`）：
  - `rss.py`：用 `httpx` 拉取 XML 再交由 `feedparser.parse` 解析。
  - `github_releases.py`：调用 GitHub API `https://api.github.com/repos/{repo}/releases?per_page=10`。
  - `hackernews.py`：调用 HN Firebase API 拉取 `topstories` 前 N 条（并发请求用 `asyncio.Semaphore(5)` 限流）。
- [ ] `collectors/registry.py`：提供 `get_collector(source_type: str) -> BaseCollector`。
- [ ] `tests/test_collectors.py`：覆盖数据库建表/去重插入/筛选查询、URL 指纹去重、以及 3 个采集器的解析逻辑（全部使用 Mock 数据，严禁发真实外网请求）。

## 5. 验收命令
```powershell
cd backend
uv sync --extra dev
uv run ruff check app tests
uv run pytest tests/test_collectors.py -v
```
