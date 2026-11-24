# 工单 T003：信息雷达前端看板（React + Vite + Tailwind）

> 本工单与后端完全解耦，可直接与 `T001` 并行开发。

## 1. 目标
按照 `docs/ARCHITECTURE.md` 第 2 节的 REST API 契约（含严格可空性规则），构建现代、简洁、高信息密度的“个人多源信息雷达”Web 看板界面。

## 2. 允许修改/新建的文件范围
- `frontend/package.json`、`frontend/package-lock.json`（如需补充必要前端依赖或脚本）
- `frontend/index.html`
- `frontend/vite.config.ts`
- `frontend/tsconfig.json`
- `frontend/tsconfig.app.json`
- `frontend/tsconfig.node.json`
- `frontend/src/**`

## 3. 禁止修改的文件
- 禁止修改 `backend/`、`docs/ARCHITECTURE.md` 以及根目录配置文件。

## 4. 技术规格与验收标准
- [ ] **API 封装与严格类型（`frontend/src/api/client.ts`）**：
  - 基础地址默认 `http://localhost:8000/api`（支持 `VITE_API_BASE_URL` 覆盖）。
  - 严格按 `docs/ARCHITECTURE.md` 定义 `Source`、`Item`、`DigestToday`、`FetchRunResult`，**正确声明所有 `| null` 可空字段**（如 `published_at: string | null`、`last_fetched_at: string | null`、`last_error: string | null`）。
  - 相对时间格式化函数必须安全处理 `null`（条目展示 `published_at ?? fetched_at`；源未抓取时显示“尚未抓取”），摘要为空串 `""` 时优雅隐藏摘要块，严禁因空值报错白屏。
- [ ] **核心界面布局**：
  - **顶部栏**：标题“Info Radar”、搜索框（300ms 防抖）、“立即抓取”按钮（loading 态 + Toast 提示；收到 `status === "already_running"` 时提示“抓取任务正在后台运行”）。
  - **左侧边栏**：
    - 视图切换：全部动态 / 今日精选（传 `min_score=7` + 来自 `digest.since_utc` 的 `since` 参数）/ 未读 / 已收藏。
    - 信息源列表（启用状态、最近抓取时间、有 `last_error` 时展示错误红点及悬浮提示）+ “+ 添加信息源”弹窗（支持 `rss` / `github_releases` / `hackernews` 动态表单，支持启停与删除）。
  - **主内容区**：
    - 顶部“今日雷达概览卡片”（展示 `digest.date`、`total_today`、`high_score_count`）。
    - 条目列表卡片：左侧分数徽章（8~10 翠绿/琥珀高亮，5~7 中性，1~4 弱化）、标题（新标签打开原文并自动调用接口标为已读）、摘要、来源名 + 标签 + 相对时间、右侧“收藏星标 / 标已读”快捷按钮。
- [ ] **空状态与容错**：后端未启动或请求失败时展示友好提示与重试按钮。

## 5. 验收命令
```powershell
cd frontend
npm install
npm run build
```
（要求 `tsc -b && vite build` 零报错通过）
