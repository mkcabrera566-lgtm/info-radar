# 工单 T004：新增 GitHub 热门项目（`github_trending`）采集器与前端支持

## 1. 目标
新增 `github_trending` 信息源类型，通过 GitHub 官方 Search API 抓取近期高星飙升的开源项目，并在前后端完整打通（模型、采集器、注册表、前端弹窗与图标、单元测试）。

## 2. 允许修改/新建的文件范围
- `docs/ARCHITECTURE.md`（仅在 `SourceType` 枚举中补充 `github_trending`）
- `backend/app/models.py`
- `backend/app/db.py`（仅当建表 SQL 或校验逻辑限制了 `type` 枚举时补充 `github_trending`）
- `backend/app/collectors/github_trending.py`（新建）
- `backend/app/collectors/registry.py`
- `backend/tests/test_collectors.py`
- `frontend/src/api/client.ts`
- `frontend/src/App.tsx`

## 3. 禁止修改的文件
- 不得修改其他无关模块与已通过的 CSS 布局风格。

## 4. 技术规格与验收标准
- [ ] **后端模型与注册**：
  - `SourceType` 扩展为 `Literal["rss", "github_releases", "hackernews", "github_trending"]`。
  - `registry.py` 注册 `"github_trending": GitHubTrendingCollector`。
- [ ] **`backend/app/collectors/github_trending.py`**：
  - 使用 `httpx.AsyncClient(timeout=15.0)` 调用 `https://api.github.com/search/repositories`，带 `Accept: application/vnd.github+json` 与 `User-Agent`。
  - `config` 支持可选参数：`days`（默认 7，范围 1~90）、`language`（默认 `""`）、`limit`（默认 15，范围 1~50）、`min_stars`（默认 50）。
  - 查询语句：`created:>{utc_today - days} stars:>={min_stars}`，若 `language` 非空则追加 ` language:{language}`；参数 `sort=stars&order=desc&per_page={limit}`。
  - 返回 `CollectedItem`：
    - `title`：`f"{full_name} (★ {stargazers_count:,})"`
    - `url`：`html_url`
    - `raw_content`：拼接仓库 `description`、语言与 `topics`（如 `f"{desc} | Lang: {lang} | Topics: ..."`）
    - `published_at`：`created_at` 或 `pushed_at`
    - `fingerprint`：`make_fingerprint("github_trending", html_url, str(repo_id))`
- [ ] **前端支持**：
  - `frontend/src/api/client.ts` 的 `SourceType` 增加 `'github_trending'`。
  - `frontend/src/App.tsx`：为 `github_trending` 提供专属图标（如 `TrendingUp`）与标签 `GitHub 热门项目`；在 `SourceModal` 中增加该类型选项及对应配置表单（`days`、`language`、`limit`）。
- [ ] **单元测试**：在 `backend/tests/test_collectors.py` 中使用 Mock 数据测试 `GitHubTrendingCollector`（含默认参数、按语言筛选、HTTP 错误传播）。

## 5. 验收命令
```powershell
cd backend
uv run ruff check app tests
uv run pytest -v
cd ../frontend
npm run build
```
