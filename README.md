# Info Radar — 个人多源信息雷达

本地优先的个人多源信息聚合与 AI 过滤看板（FastAPI + SQLite + React）。

## 协作开发流（反重力 + Codex 桌面端 + GPT）
1. **规划与出工单**：在反重力（Gemini）中拆解需求并写入 `.ai/tasks/Txxx-*.md`。
2. **红队审架构（可选）**：参考 `docs/GPT_REVIEW_PROMPT.md` 让 GPT 挑刺。
3. **并行施工**：在 Codex 桌面端打开本仓库，按工单多线程实现（自动遵守 `AGENTS.md`）。
4. **联调验收**：回到反重力中合并分支、跑测试并预览前端效果。

## 快速启动
```powershell
# 1. 启动后端
cd backend
uv sync --extra dev
uv run uvicorn app.main:app --reload --port 8000

# 2. 启动前端（新终端）
cd frontend
npm install
npm run dev
```
