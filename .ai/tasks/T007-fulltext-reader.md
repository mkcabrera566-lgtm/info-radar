# 工单 T007：正文深度抓取 + 沉浸式全文阅读（并赋能 AI 深度解读与 Copilot）

## 1. 目标
为 Info Radar 补齐**网页正文深度抽取、持久化缓存与沉浸式全文阅读**能力，并自动赋能已有的「AI 深度解读」与「AI Copilot」：
1. 后端新增零三方重依赖的纯 Python 网页正文提取服务，支持 `POST /api/items/{id}/extract` 按需抓取并缓存清洗后的正文至 SQLite `items.full_content`。
2. 「AI 深度解读（`/api/items/{id}/analyze`）」与「AI Copilot 单篇伴读（`/api/copilot/chat`）」优先使用完整正文（未缓存时自动尽最大努力拉取一次并缓存，拉取失败不阻塞 AI 功能）。
3. 前端右侧阅读面板以 Google Material 3 风格提供**全文精读卡片、字数/阅读时长估算、抓取/重新抓取操作、沉浸阅读展开态**，以及 Copilot 中的「已载入全文」上下文标识。

## 2. 允许修改/新建的文件范围
- `backend/app/models.py`
- `backend/app/db.py`
- `backend/app/services/extractor.py`（新建）
- `backend/app/services/copilot.py`
- `backend/app/api/routes.py`
- `backend/tests/test_api.py`
- `backend/tests/test_collectors.py`
- `frontend/src/api/client.ts`
- `frontend/src/App.tsx`

## 3. 禁止修改的文件
- 禁止修改 `docs/ARCHITECTURE.md`（契约已就绪，请 100% 对齐 `docs/ARCHITECTURE.md`）。
- 禁止修改 `backend/pyproject.toml`、`frontend/package.json`、`backend/app/collectors/` 与 `frontend/src/style.css`（保持零新增三方依赖，适配 Windows Python 3.14）。
- **编码红线**：所有读写必须使用 UTF-8 编码，严禁引入任何 `???` 乱码。

## 4. 技术规格与验收标准

### 4.1 数据库幂等迁移与模型（`models.py` / `db.py`）
- [ ] `backend/app/models.py`：`ItemOut` 新增 `full_content: str = ""`（对外暴露，与 `deep_analysis` 保持一致）。
- [ ] `backend/app/db.py`：
  - `init_db()` 幂等迁移新增 `("items", "full_content", "TEXT NOT NULL DEFAULT ''")`，确保旧库升级无损。
  - `RadarRepository` 新增 `update_item_full_content(self, item_id: int, full_content: str) -> ItemOut | None`（使用现有 `_update_item` 短事务模式）。
  - `search_context_items()` 匹配关键词时同时纳入 `item.full_content[:500]`。

### 4.2 纯 Python 网页正文抓取与清洗服务（`backend/app/services/extractor.py`）
- [ ] 新建 `backend/app/services/extractor.py`，定义清晰异常类：
  - `InvalidUrlError(ValueError)`：用于 URL 协议非法（非 `http`/`https`）、缺少 host 或命中 SSRF 拦截（`localhost`、`*.local`、环回/私网/链路本地/保留 IP，如 `127.0.0.1`、`::1`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16` 等）。
  - `ExtractionError(RuntimeError)`：用于网络超时/HTTP 错误、非文本响应类型（仅允许 `text/html`、`application/xhtml+xml`、`text/plain`）、响应体超限或提取后无有效正文。
- [ ] 实现纯函数 `extract_readable_text(html: str, *, max_chars: int = 20000) -> str`（仅使用 Python 标准库 `html.parser` / `html` / `re`）：
  - 彻底忽略噪声标签子树：`script`、`style`、`noscript`、`svg`、`iframe`、`nav`、`footer`、`header`、`aside`、`form`、`button`、`dialog`、`template`。
  - 优先提取语义主内容容器（`<article>`、`<main>`、`role="main"` 或 class/id 包含 `article` / `post-content` / `entry-content` / `markdown-body` / `prose`）中的文本；若主容器文本过短（`< 200` 字）则平滑回退至全文有效正文块。
  - 保留良好阅读段落结构：标题、段落、列表项（前缀 `• `）、引用块（前缀 `> `）、代码块分段换行，合并多余空行，规范空白字符，最终截断至 `max_chars`。
- [ ] 实现异步抓取函数 `async def extract_article_content(url: str, *, max_bytes: int = 2_000_000, max_chars: int = 20000) -> str`：
  - 抓取前校验 URL 合法性与 SSRF 防护（并在存在重定向时对最终目标 URL 同样执行安全校验，防止重定向绕过 SSRF）。
  - 使用 `httpx.AsyncClient(timeout=15.0, follow_redirects=True, max_redirects=5)` 流式读取响应体，超过 `max_bytes` 时安全截断并停止继续读取。
  - 若为 `text/plain` 直接清洗空白并截断返回；若为 HTML 则调用 `extract_readable_text()`；提取结果为空（或不足 20 字符）时抛 `ExtractionError("未能从目标页面提取出有效正文")`。
  - 严禁在该模块访问 SQLite。

### 4.3 路由与 AI 联动（`api/routes.py` / `services/copilot.py`）
- [ ] `POST /api/items/{item_id}/extract`（`response_model=ItemOut`）：
  - 请求体可选 `ExtractRequest(force: bool = False)`。
  - 条目不存在返回 `404`；若 `item.full_content.strip()` 非空且 `not force`，直接返回缓存后的 `item`。
  - 在事务外调用 `extract_article_content(item.url)`：捕获 `InvalidUrlError` 返回 `422`（带中文 `detail`），捕获 `ExtractionError` 返回 `502`（带中文 `detail`）；成功后通过短事务 `repo.update_item_full_content(item_id, text)` 写库并返回更新后的 `ItemOut`。
- [ ] 赋能 `POST /api/items/{item_id}/analyze`：
  - 当 `item.full_content.strip()` 为空时，先在事务外尽最大努力调用 `extract_article_content(item.url)`（捕获 `InvalidUrlError`/`ExtractionError` 静默忽略，绝不阻塞解读）；若成功则先短事务写回 `full_content` 并更新本地 `item`。
  - 调用 `analyze_item(item.title, item.full_content.strip() or item.raw_content, item.url)`。
- [ ] 赋能 `POST /api/copilot/chat` 与 `services/copilot.py`：
  - `scope == "item"` 且 `item.full_content.strip()` 为空时，同样先在事务外尽最大努力尝试抓取并缓存 `full_content`（失败静默回退 `raw_content`，不阻塞问答）。
  - `copilot.py` 构造上下文时：优先取 `item.full_content.strip() or item.raw_content`（`scope == "item"` 上限提升至 `8000` 字，`scope == "feed"` 取前 `500` 字；本地降级模式 `fallback` 也优先展示 `summary` 或 `full_content[:360]` / `raw_content[:360]`）。

### 4.4 前端全文精读与 Material 3 交互（`frontend/src/api/client.ts` / `frontend/src/App.tsx`）
- [ ] `frontend/src/api/client.ts`：
  - `Item` 类型新增 `full_content: string`。
  - `api` 新增 `extractItem: (id: number, force = false) => request<Item>(`/items/${id}/extract`, { method: 'POST', body: JSON.stringify({ force }) })`。
  - 优化 `request()` 错误处理：若响应为非 2xx 且 JSON 中包含字符串 `detail`，优先抛出该 `detail` 文本，使后端中文提示直接展示在 Toast 中。
- [ ] `frontend/src/App.tsx`：
  - 在右侧面板「精读视图」中新增 Google Material 3 风格 **「正文全文」阅读卡片**（位于 AI 深度解读与原文链接卡片之间）：
    - 未抓取全文时：展示简洁引导文案与 **「抓取全文」** 主色调胶囊按钮（带 loading 态）。
    - 已抓取全文时：展示字数与预计阅读时间徽标（如 `约 X 分钟 · N 字`）、**「重新抓取」** 轻量按钮、**「收起 / 展开全文」** 或 **「沉浸阅读」** 宽屏阅读弹窗/展开切换，正文使用舒适行距（`leading-[1.85]`）与清晰分段排版（`whitespace-pre-line`）。
  - 在「AI Copilot」单篇伴读模式的当前文章提示条旁，当 `item.full_content.trim()` 非空时显示轻量绿/蓝胶囊徽标 **「已载入全文」**；未载入时可提供轻量「抓取全文」小按钮一键补全上下文。
  - 支持键盘快捷键 `f`（焦点不在输入框且弹窗未打开时）触发当前选中文章的「抓取全文」（若已抓取则切换/展开全文阅读），保留原有 `j`/`k`/`s`/`o`/`c` 快捷键。

### 4.5 单元测试（`backend/tests/test_api.py` / `backend/tests/test_collectors.py`）
- [ ] 全部离线 Mock，严禁真实外网请求，覆盖：
  - `test_collectors.py`：验证旧库升级自动幂等添加 `items.full_content` 列，以及 `update_item_full_content()` 读写正常。
  - `test_api.py`：
    - `extract_readable_text()` 剥离 `script/style/nav/footer` 并优先提取 `<article>`/`<main>` 正文。
    - `POST /api/items/{id}/extract`：正常抓取与缓存命中、`force=true` 强制刷新、条目不存在返回 404、非 `http(s)` 与 SSRF 本地/私网地址返回 422、非文本类型/HTTP 错误/空正文返回 502 且不污染缓存。
    - `POST /api/items/{id}/analyze` 与 `POST /api/copilot/chat`（`scope="item"`）：验证自动尝试抓取全文并喂给 AI，且当网页抓取失败时仍平滑回退到 `raw_content` 正常完成解读/问答。

## 5. 验收命令
```powershell
cd backend
uv run ruff check app tests
uv run pytest -v
cd ../frontend
npm run build
```
