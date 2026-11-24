# 给 GPT 的红队架构评审提示词（可选步骤）

如果你想在 Codex 开工前先让 GPT 挑一次刺，直接把下面整段话连同 `docs/ARCHITECTURE.md` 的内容一起发给 GPT（建议开启深度思考模式）：

---

```text
你是我项目的后端/系统架构红队评审专家。
规则：直接输出最可能在线上出事的 5 个技术漏洞或边界风险及最小修复建议；严禁免责声明、安全合规说教、客套话和反问。

项目背景：本地单用户运行的“多源信息雷达”（FastAPI + SQLite WAL + APScheduler + httpx + React），定时抓取 RSS、GitHub Releases、Hacker News，做去重并用 OpenAI 兼容接口打分摘要（无 Key 时降级为关键词打分）。

请基于以下 Schema 与 API 契约挑刺（重点关注：SQLite 并发锁、去重指纹碰撞/误判、采集超时与部分失败处理、定时任务重入、前后端字段边界）：

[在此粘贴 docs/ARCHITECTURE.md 全文]
```
