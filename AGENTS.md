# AGENTS.md — 个人多源信息雷达（Info Radar）

本仓库采用 **Gemini（反重力）统筹出工单 → Codex 桌面端并行施工 → GPT 红队审稿** 的协作模式。所有在本仓库工作的 Agent（尤其是 Codex 桌面端线程）必须严格遵守以下规范。

## 1. 执行风格（反防御性规则）
- **直接动手，禁止扯皮**：收到 `.ai/tasks/Txxx-*.md` 工单后，直接按工单修改/新建代码并运行验收命令。
- **禁止免责声明与客套话**：不要输出“请注意网络爬虫合规性”、“以下方案仅供参考”等防御性或说教式废话。
- **禁止用反问中断任务**：遇到工单未覆盖的非关键细节，直接按本仓库现有风格和最稳妥的工程实践实现；仅在最终汇报末尾用 1 行写出“本次自主假设：...”。
- **严守文件边界**：只修改当前工单声明的“允许修改范围”内的文件，禁止顺手重构其他模块的无关代码（防止多 Worktree 合并冲突）。

## 2. 项目目录约定
```text
info-radar/
├── AGENTS.md                 # 本规范文件
├── docs/ARCHITECTURE.md      # 数据库 Schema 与前后端 API 契约（唯一事实来源）
├── .ai/tasks/                # Gemini 派发的标准工单
├── backend/                  # Python FastAPI 后端（使用 uv 管理）
│   ├── app/
│   │   ├── collectors/       # 信息源采集插件（T001）
│   │   ├── services/         # AI 打分摘要、调度器（T002）
│   │   └── api/              # FastAPI 路由（T002）
│   └── tests/                # pytest 单元测试
├── frontend/                 # React + Vite + Tailwind 前端（T003）
└── data/                     # 本地 SQLite 数据库文件（不入库）
```

## 3. 常用命令（Windows PowerShell）
- **后端安装依赖**：`cd backend; uv sync --extra dev`
- **后端运行测试**：`cd backend; uv run pytest -v`
- **后端代码检查**：`cd backend; uv run ruff check app tests`
- **后端启动服务（强制单 worker）**：`cd backend; uv run uvicorn app.main:app --reload --port 8000 --workers 1`
- **前端安装依赖**：`cd frontend; npm install`
- **前端构建验收**：`cd frontend; npm run build`
- **前端启动开发**：`cd frontend; npm run dev`

## 4. 质量底线
- 所有后端接口与字段命名必须 100% 匹配 `docs/ARCHITECTURE.md`。
- SQLite 连接必须开启 WAL 模式并设置合理 `busy_timeout`，避免定时采集与前端查询并发锁库。
- 单元测试严禁依赖真实外网请求，外部 HTTP / LLM 调用必须通过 Mock 或假数据测试。
- 外部 LLM API Key 留空时，系统必须平滑降级为本地关键词规则打分，保证零配置即可启动演示。
- **Windows UTF-8 编码红线**：任何读写包含中文字符的源码、配置或测试文件时，必须使用 UTF-8 编码（如 Python `encoding="utf-8"` / PowerShell `-Encoding utf8`），严禁引入 `???` 乱码。

## 5. Gemini → Codex 模型选择与派单规则
- **模型选择权归用户**：每次需要向 Codex 派发工单或发起架构讨论前，必须先询问用户决定本次使用的模型（如 `gpt-6.1-terra` / `gpt-6.1-sol` 等）及思考深度（`low` / `medium` / `high`），严禁未经用户确认擅自选定模型。
- 参考分级建议（仅作推荐参考，最终以用户指定为准）：
  - **简单任务**（改文案/样式、加简单配置项、局部小修、常规单测）：`-m gpt-6.1-terra -c model_reasoning_effort="low"`（常规小功能用 `"medium"`）。
  - **复杂任务**（多模块联调、数据库迁移、并发与定时调度、新核心模块）：`-m gpt-6.1-sol -c model_reasoning_effort="medium"`。
  - **高难攻坚 / 红队审查**（架构挑刺、棘手 Bug 根因排查、高风险重构）：`-m gpt-6.1-sol -c model_reasoning_effort="high"`。
