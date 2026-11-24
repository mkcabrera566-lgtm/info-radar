# Info Radar 架构与接口契约（MVP v0.1.1）

本文档是后端（T001/T002）与前端（T003）并行开发的**唯一接口契约**。任何模块不得擅自更改字段名、可空性或路径。

## 1. 数据库 Schema（SQLite）

- 数据库路径默认 `../data/radar.db`（由 `DATABASE_PATH` 环境变量控制）。
- 每次连接启用：`PRAGMA journal_mode=WAL;`、`PRAGMA foreign_keys=ON;`、`PRAGMA busy_timeout=5000;`。
- **并发与事务边界**：严禁在网络抓取或 LLM 调用期间持有写事务；仅在批量落库与更新源状态时开启短事务，遇到 `sqlite3.OperationalError`（`locked`）时执行最多 3 次短退避重试（0.1s / 0.3s / 0.6s）。
- **部署约束**：本地单用户工具，仅支持单进程运行（`uvicorn --workers 1`）。

### 表 1：`sources`（信息源）
| 字段 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `name` | TEXT | NOT NULL，展示名称 |
| `type` | TEXT | NOT NULL，枚举：`rss` \| `github_releases` \| `hackernews` \| `github_trending` |
| `config_json` | TEXT | NOT NULL，JSON 字符串 |
| `enabled` | INTEGER | NOT NULL DEFAULT 1（1=启用，0=停用） |
| `last_fetched_at` | TEXT | ISO-8601 UTC 字符串，**可为 NULL** |
| `last_error` | TEXT | 最近一次抓取错误，**可为 NULL** |
| `created_at` | TEXT | NOT NULL，ISO-8601 UTC 字符串 |

### 表 2：`items`（采集条目）
采用**源内去重语义**：`UNIQUE(source_id, fingerprint)`，确保不同源采集到同链接时互不覆盖、删除单源时不误删其他源数据。

| 字段 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `source_id` | INTEGER | NOT NULL，外键关联 `sources(id)` ON DELETE CASCADE |
| `fingerprint` | TEXT | NOT NULL，与 `source_id` 联合唯一（`UNIQUE(source_id, fingerprint)`） |
| `title` | TEXT | NOT NULL |
| `url` | TEXT | NOT NULL |
| `raw_content` | TEXT | NOT NULL DEFAULT `''` |
| `deep_analysis` | TEXT | NOT NULL DEFAULT `''`??????? |
| `summary` | TEXT | NOT NULL DEFAULT `''`（AI 或规则摘要，无摘要时为空串而非 NULL） |
| `score` | INTEGER | NOT NULL DEFAULT 5（1~10 相关性评分） |
| `tags_json` | TEXT | NOT NULL DEFAULT `'[]'`（JSON 字符串数组） |
| `published_at` | TEXT | ISO-8601 UTC 发布时间，**可为 NULL** |
| `fetched_at` | TEXT | NOT NULL，ISO-8601 UTC 抓取时间 |
| `is_read` | INTEGER | NOT NULL DEFAULT 0 |
| `is_starred` | INTEGER | NOT NULL DEFAULT 0 |

---

## 2. REST API 契约（Base URL: `http://localhost:8000/api`）

后端必须配置 CORS，允许 `http://localhost:5173` 访问。

### 2.1 健康检查
- `GET /api/health` → `{"status": "ok", "version": "0.1.0"}`

### 2.2 信息源管理
- `GET /api/sources` → `Source[]`
- `POST /api/sources` → 请求体 `{"name": string, "type": "rss" | "github_releases" | "hackernews" | "github_trending", "config": Record<string, unknown>, "enabled"?: boolean, "category"?: string}`，返回 `201 Created` 与 `Source`
- `PATCH /api/sources/{id}` → 请求体 `{"name"?: string, "config"?: Record<string, unknown>, "enabled"?: boolean, "category"?: string}`，返回 `Source`
- `DELETE /api/sources/{id}` → 返回 `{"deleted": true}`

`Source` 响应类型（严格可空性）：
```ts
interface Source {
  id: number;
  name: string;
  category: string;
  type: "rss" | "github_releases" | "hackernews" | "github_trending";
  config: Record<string, unknown>;
  enabled: boolean;
  last_fetched_at: string | null;
  last_error: string | null;
  created_at: string;
}
```

### 2.3 条目查询与状态更新
- `GET /api/items`
  - Query 参数：
    - `source_id?: number`
    - `category?: string`????????
    - `min_score?: number`（默认 0）
    - `is_read?: boolean`
    - `is_starred?: boolean`
    - `since?: string`（ISO-8601 UTC 时间字符串，过滤 `fetched_at >= since`）
    - `q?: string`（按 `title` / `summary` 模糊搜索）
    - `limit?: number`（默认 50，最大 200）
    - `offset?: number`（默认 0）
  - 排序规则：`score DESC, COALESCE(published_at, fetched_at) DESC, id DESC`
  - 返回：`{"items": Item[], "total": number}`
- `PATCH /api/items/{id}`
  - 请求体：`{"is_read"?: boolean, "is_starred"?: boolean}`
  - 返回：`Item`

`Item` 响应类型（严格可空性）：
```ts
interface Item {
  id: number;
  source_id: number;
  source_name: string;
  source_category: string;
  deep_analysis: string;
  source_type: "rss" | "github_releases" | "hackernews" | "github_trending";
  title: string;
  url: string;
  summary: string;             // 非空字符串，无摘要时为 ""
  score: number;               // 1~10
  tags: string[];              // 非空数组，默认 []
  published_at: string | null; // 可为 null，前端回退展示 fetched_at
  fetched_at: string;          // 非空 ISO-8601 UTC
  is_read: boolean;
  is_starred: boolean;
}
```

### 2.4 触发采集与今日精选口径
- `POST /api/fetch/run`
  - 请求体（可选）：`{"source_id"?: number}`
  - 返回：
    ```ts
    interface FetchRunResult {
      status: "completed" | "already_running";
      sources_processed: number;
      new_items: number;
      errors: Array<{ source_id: number; error: string }>;
    }
    ```
  - 当已有抓取任务正在执行时，**立即返回** `status: "already_running"`（不排队阻塞）。
- `GET /api/digest/today`
  - **统一口径**：按**本机系统时区自然日 00:00:00 对应的 UTC 时间**筛选 `fetched_at >= today_start_utc`；高分阈值固定为 `score >= 7`；`top_items` 返回最多 20 条高分条目。
  - 返回：
    ```ts
    interface DigestToday {
      date: string;             // 本机时区 YYYY-MM-DD
      since_utc: string;        // 今日 0 点对应的 ISO-8601 UTC（前端可直接复用给 /items?since=...）
      total_today: number;
      high_score_count: number;
      top_items: Item[];
    }
    ```

---

## 3. 后端内部契约（T001 → T002）

为保证 `T001` 与 `T002` 无缝衔接，固定以下 Python 模型与 Repository 接口（`db.py` 统一负责 `config_json` / `tags_json` 编解码，上层只操作 Python `dict` / `list`）：

### 3.1 `backend/app/models.py` 必须导出
- `SourceType = Literal["rss", "github_releases", "hackernews", "github_trending"]`
- `CollectedItem(BaseModel)`：`fingerprint: str`, `title: str`, `url: str`, `raw_content: str = ""`, `published_at: str | None = None`
- `ItemCreate(BaseModel)`：`source_id: int`, `fingerprint: str`, `title: str`, `url: str`, `raw_content: str = ""`, `summary: str = ""`, `score: int = 5`, `tags: list[str] = Field(default_factory=list)`, `published_at: str | None = None`, `fetched_at: str | None = None`
- `SourceOut(BaseModel)`（字段同第 2.2 节 `Source`）
- `ItemOut(BaseModel)`（字段同第 2.3 节 `Item`）

### 3.2 `backend/app/db.py` 必须导出 `RadarRepository` 类
- `__init__(self, db_path: str | Path)`
- `init_db(self, seed_defaults: bool = True) -> None`
- `list_sources(self, enabled_only: bool = False) -> list[SourceOut]`
- `get_source(self, source_id: int) -> SourceOut | None`
- `create_source(self, name: str, source_type: SourceType, config: dict, enabled: bool = True) -> SourceOut`
- `update_source(self, source_id: int, name: str | None = None, config: dict | None = None, enabled: bool | None = None) -> SourceOut | None`
- `delete_source(self, source_id: int) -> bool`
- `update_source_fetch_status(self, source_id: int, fetched_at: str, error: str | None = None) -> None`
- `insert_items(self, items: list[ItemCreate]) -> int`（返回实际新增条数，使用短事务与锁冲突重试）
- `list_items(self, *, source_id: int | None = None, min_score: int = 0, is_read: bool | None = None, is_starred: bool | None = None, since: str | None = None, q: str | None = None, limit: int = 50, offset: int = 0) -> tuple[list[ItemOut], int]`
- `update_item_flags(self, item_id: int, is_read: bool | None = None, is_starred: bool | None = None) -> ItemOut | None`
- `get_today_digest(self, since_utc: str, date_str: str, min_score: int = 7, top_limit: int = 20) -> dict`
