# Info Radar 架构与接口契约（MVP v0.1）

本文档是后端（T001/T002）与前端（T003）并行开发的**唯一接口契约**。任何模块不得擅自更改字段名或路径。

## 1. 数据库 Schema（SQLite）

数据库路径默认 `../data/radar.db`（由 `DATABASE_PATH` 环境变量控制）。初始化时启用 `PRAGMA journal_mode=WAL;` 与 `PRAGMA busy_timeout=5000;`。

### 表 1：`sources`（信息源）
| 字段 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `name` | TEXT | NOT NULL，展示名称（如 "Hacker News"） |
| `type` | TEXT | NOT NULL，枚举：`rss` \| `github_releases` \| `hackernews` |
| `config_json` | TEXT | NOT NULL，JSON 字符串（如 `{"url": "..."}` 或 `{"repo": "owner/repo"}` 或 `{"feed": "top", "limit": 20}`） |
| `enabled` | INTEGER | NOT NULL DEFAULT 1（1=启用，0=停用） |
| `last_fetched_at` | TEXT | ISO-8601 UTC 时间字符串，可为空 |
| `last_error` | TEXT | 最近一次抓取错误信息，可为空 |
| `created_at` | TEXT | NOT NULL，ISO-8601 UTC |

### 表 2：`items`（采集条目）
| 字段 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `source_id` | INTEGER | NOT NULL，外键关联 `sources(id)` ON DELETE CASCADE |
| `fingerprint` | TEXT | NOT NULL UNIQUE（去重指纹：规范化 URL 或 `source_type:external_id` 的 SHA-256） |
| `title` | TEXT | NOT NULL |
| `url` | TEXT | NOT NULL |
| `raw_content` | TEXT | 原始正文/摘要片段，可为空 |
| `summary` | TEXT | AI 生成或规则提取的一句话中文摘要 |
| `score` | INTEGER | NOT NULL DEFAULT 5（1~10 相关性评分） |
| `tags_json` | TEXT | NOT NULL DEFAULT `'[]'`（JSON 字符串数组，如 `["AI", "开源"]`） |
| `published_at` | TEXT | ISO-8601 UTC 发布时间 |
| `fetched_at` | TEXT | NOT NULL，ISO-8601 UTC 抓取时间 |
| `is_read` | INTEGER | NOT NULL DEFAULT 0 |
| `is_starred` | INTEGER | NOT NULL DEFAULT 0 |

---

## 2. REST API 契约（Base URL: `http://localhost:8000/api`）

后端必须配置 CORS，允许 `http://localhost:5173` 访问。

### 2.1 健康检查
- `GET /api/health`
- 返回：`{"status": "ok", "version": "0.1.0"}`

### 2.2 信息源管理
- `GET /api/sources`
  - 返回：`Source[]`
- `POST /api/sources`
  - 请求体：`{"name": string, "type": "rss" | "github_releases" | "hackernews", "config": object, "enabled"?: boolean}`
  - 返回：`201 Created`，返回新建的 `Source`
- `PATCH /api/sources/{id}`
  - 请求体：`{"name"?: string, "config"?: object, "enabled"?: boolean}`
  - 返回：更新后的 `Source`
- `DELETE /api/sources/{id}`
  - 返回：`{"deleted": true}`

`Source` 对象格式：
```json
{
  "id": 1,
  "name": "Hacker News Top",
  "type": "hackernews",
  "config": { "feed": "top", "limit": 20 },
  "enabled": true,
  "last_fetched_at": "2026-11-24T08:00:00Z",
  "last_error": null,
  "created_at": "2026-11-24T07:00:00Z"
}
```

### 2.3 条目查询与状态更新
- `GET /api/items`
  - Query 参数：
    - `source_id?: number`
    - `min_score?: number`（默认 0）
    - `is_read?: boolean`
    - `is_starred?: boolean`
    - `q?: string`（按标题/摘要模糊搜索）
    - `limit?: number`（默认 50，最大 200）
    - `offset?: number`（默认 0）
  - 排序规则：按 `score DESC, published_at DESC, id DESC`
  - 返回：`{"items": Item[], "total": number}`
- `PATCH /api/items/{id}`
  - 请求体：`{"is_read"?: boolean, "is_starred"?: boolean}`
  - 返回：更新后的 `Item`

`Item` 对象格式：
```json
{
  "id": 101,
  "source_id": 1,
  "source_name": "Hacker News Top",
  "source_type": "hackernews",
  "title": "Example Title",
  "url": "https://example.com/post",
  "summary": "一句话中文摘要",
  "score": 9,
  "tags": ["AI", "Agent"],
  "published_at": "2026-11-24T07:30:00Z",
  "fetched_at": "2026-11-24T08:00:00Z",
  "is_read": false,
  "is_starred": false
}
```

### 2.4 触发采集与日报摘要
- `POST /api/fetch/run`
  - 请求体（可选）：`{"source_id"?: number}`（不传则抓取所有启用源）
  - 返回：`{"sources_processed": number, "new_items": number, "errors": [{"source_id": number, "error": string}]}`
- `GET /api/digest/today`
  - 返回今日高分精选摘要：`{"date": "YYYY-MM-DD", "total_today": number, "high_score_count": number, "top_items": Item[]}`
