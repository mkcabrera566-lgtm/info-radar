# 工单 T003：信息雷达前端看板（React + Vite + Tailwind）

> 本工单与后端完全解耦，可直接与 `T001` 并行开发。

## 1. 目标
按照 `docs/ARCHITECTURE.md` 的 REST API 契约，构建一个现代、简洁、高信息密度的“个人多源信息雷达”Web 看板界面。

## 2. 允许修改/新建的文件范围
- `frontend/index.html`
- `frontend/vite.config.ts`
- `frontend/tsconfig.json`
- `frontend/tsconfig.app.json`
- `frontend/tsconfig.node.json`
- `frontend/src/**`

## 3. 禁止修改的文件
- 禁止修改 `backend/`、`docs/ARCHITECTURE.md` 以及根目录配置文件。

## 4. 技术规格与验收标准
- [ ] **API 封装（`frontend/src/api/client.ts`）**：
  - 基础地址默认 `http://localhost:8000/api`（支持 `VITE_API_BASE_URL` 环境变量覆盖）。
  - 完整定义 TypeScript 类型（`Source`, `Item`, `DigestToday`, `FetchRunResult`），字段名严格匹配 `docs/ARCHITECTURE.md`。
- [ ] **核心界面布局**：
  - **顶部栏**：项目标题“Info Radar”、搜索框（按标题/摘要防抖搜索）、“立即抓取”按钮（带 loading 状态及结果 Toast 提示）。
  - **左侧边栏**：
    - 快捷视图切换：全部动态 / 今日精选（score >= 7）/ 未读 / 已收藏。
    - 信息源列表（显示启用状态、最近抓取时间或错误红点）+ “+ 添加信息源”弹窗（支持选择 `rss` / `github_releases` / `hackernews` 并动态切换对应表单字段，支持启停与删除）。
  - **主内容区**：
    - 顶部“今日雷达概览卡片”（展示今日抓取总数、高分条目数，来自 `/api/digest/today`）。
    - 条目列表卡片：左侧高亮分数徽章（8~10 分绿色/琥珀高亮，5~7 分中性，1~4 分弱化）、标题（点击新标签页打开原文并自动标为已读）、中文摘要、来源标签 + 兴趣标签 + 相对时间、右侧“收藏星标 / 标已读”快捷按钮。
- [ ] **空状态与错误提示**：后端未启动或暂无数据时给出清晰引导，不能白屏崩溃。
- [ ] **视觉风格**：深色或高质感极简浅色（推荐干净的 Slate 极简风，排版紧凑清晰、层次分明）。

## 5. 验收命令
```powershell
cd frontend
npm install
npm run build
```
