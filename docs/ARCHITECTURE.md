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
| `last_fetched_at` | TEXT | ISO-8601 UTC 字符串（最近一次抓取尝试时间），**可为 NULL** |
| `last_success_at` | TEXT | ISO-8601 UTC 字符串（最近一次成功抓取时间，失败时不覆盖），**可为 NULL** |
| `last_error` | TEXT | 最近一次抓取错误，**可为 NULL** |
| `consecutive_failures` | INTEGER | NOT NULL DEFAULT 0（连续失败次数，成功归零） |
| `next_retry_at` | TEXT | ISO-8601 UTC 字符串（失败退避截止时间，成功归 NULL），**可为 NULL** |
| `last_new_items_at` | TEXT | ISO-8601 UTC 字符串（最近一次实际入库新条目的时间），**可为 NULL** |
| `created_at` | TEXT | NOT NULL，ISO-8601 UTC 字符串 |
| `category` | TEXT | NOT NULL DEFAULT `'未分类'`，信息源所属领域分组 |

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
| `full_content` | TEXT | NOT NULL DEFAULT `''`（按需抓取并清洗缓存的网页正文，未抓取时为空串） |
| `deep_analysis` | TEXT | NOT NULL DEFAULT `''`（AI 深度解读缓存，未解读时为空串） |
| `summary` | TEXT | NOT NULL DEFAULT `''`（AI 或规则摘要，无摘要时为空串而非 NULL） |
| `score` | INTEGER | NOT NULL DEFAULT 5（1~10 相关性评分） |
| `tags_json` | TEXT | NOT NULL DEFAULT `'[]'`（JSON 字符串数组） |
| `published_at` | TEXT | ISO-8601 UTC 发布时间，**可为 NULL** |
| `fetched_at` | TEXT | NOT NULL，ISO-8601 UTC 抓取时间 |
| `is_read` | INTEGER | NOT NULL DEFAULT 0 |
| `is_starred` | INTEGER | NOT NULL DEFAULT 0 |
| `is_dismissed` | INTEGER | NOT NULL DEFAULT 0（1=用户手动标记「不感兴趣」隐藏，0=正常） |
| `canonical_url` | TEXT | NOT NULL DEFAULT `''`（归一化链接，用于跨源同链接折叠与缓存键计算；原始 `url` 保持不变） |
| `canonical_url_version` | INTEGER | NOT NULL DEFAULT 1（URL 归一化规则版本号） |
| `score_cache_key` | TEXT | NOT NULL DEFAULT `''`（写时复用评分/摘要缓存键，含归一化链接版本、标题与内容哈希、兴趣配置哈希、模型与提示词版本、生成模式） |
| `score_mode` | TEXT | NOT NULL DEFAULT `'rule'`（`'llm'` \| `'rule'`，标记当前评分摘要来源，避免异常降级结果冒充 LLM 缓存） |
| `is_muted` | INTEGER | NOT NULL DEFAULT 0（物化屏蔽标志，随 `mute_rules` 与条目写入同步更新，供 SQL 层真分页过滤） |
| `muted_by_json` | TEXT | NOT NULL DEFAULT `'[]'`（物化命中的屏蔽词 JSON 数组） |
| `user_note` | TEXT | NOT NULL DEFAULT `''`（用户个人阅读批注/笔记，0~4000 字符） |
| `note_updated_at` | TEXT | ISO-8601 UTC 字符串（最近一次保存个人批注时间，清空时为 NULL），**可为 NULL** |

辅助索引表：
- `item_tags(item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, norm_tag TEXT NOT NULL, PRIMARY KEY(item_id, norm_tag))`：供 SQL 层精确标签过滤与真分页。
- `items_fts`（SQLite FTS5 虚拟表）：存储 `item_id UNINDEXED`、`title`、`summary`、`tags_text`、`content_text`、`cjk_bigrams`，支持英文与中文短词全文检索及 Copilot 全库证据召回。

### 表 3：`mute_rules`（屏蔽词规则）
| 字段 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `keyword` | TEXT | NOT NULL，展示用原始屏蔽词（trim 后 1~60 字符） |
| `normalized_keyword` | TEXT | NOT NULL UNIQUE，小写归一化词（防大小写重复） |
| `created_at` | TEXT | NOT NULL，ISO-8601 UTC 字符串 |

### 表 4：`topics`（个人研究专题）
| 字段 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `name` | TEXT | NOT NULL UNIQUE，专题名称（trim 后 1~60 字符） |
| `question` | TEXT | NOT NULL DEFAULT `''`，长期研究问题（0~400 字符） |
| `keywords_json` | TEXT | NOT NULL DEFAULT `'[]'`，正向关注关键词数组 |
| `exclude_keywords_json` | TEXT | NOT NULL DEFAULT `'[]'`，专题排除词数组 |
| `preferred_source_ids_json` | TEXT | NOT NULL DEFAULT `'[]'`，偏好信息源 ID 数组 |
| `enabled` | INTEGER | NOT NULL DEFAULT 1 |
| `version` | INTEGER | NOT NULL DEFAULT 1（每次配置更新自增） |
| `created_at` | TEXT | NOT NULL，ISO-8601 UTC 字符串 |
| `updated_at` | TEXT | NOT NULL，ISO-8601 UTC 字符串 |

### 表 5：`feedback_rules`（显式偏好反馈规则）
| 字段 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `scope` | TEXT | NOT NULL，枚举：`global` \| `topic` \| `source` |
| `scope_id` | INTEGER | 可为 NULL（`global` 为 NULL；`topic` 关联 `topics(id)`；`source` 关联 `sources(id)`，均 `ON DELETE CASCADE`） |
| `target_type` | TEXT | NOT NULL，枚举：`tag` \| `keyword` \| `source` |
| `target_value` | TEXT | NOT NULL，展示值（标签名/关键词/源 ID 字符串） |
| `normalized_value` | TEXT | NOT NULL，小写归一化值 |
| `sentiment` | TEXT | NOT NULL，枚举：`boost`（+2 提权）\| `demote`（-2 降权） |
| `reason` | TEXT | NOT NULL DEFAULT `''`，可选反馈原因（0~120 字符） |
| `created_at` | TEXT | NOT NULL，ISO-8601 UTC 字符串 |

唯一约束：`UNIQUE(scope, COALESCE(scope_id, 0), target_type, normalized_value)`（通过唯一表达式索引保证同作用域同目标不重复）。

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
- `GET /api/sources/export/opml` → 导出所有 `type="rss"` 信息源的 OPML 2.0 XML（`Content-Type: application/xml; charset=utf-8`，按 `category` 分组）
- `POST /api/sources/import/opml` → 请求体 `{"opml": string}`，幂等导入 RSS 源（按归一化 URL 去重跳过），返回 `ImportSourcesResult`
- `GET /api/sources/export/json` → 导出全部类型信息源配置 JSON：`{"version": 1, "exported_at": string, "sources": Array<{name, type, category, config, enabled}>}`
- `POST /api/sources/import/json` → 请求体 `{"sources": Array<{name, type, category?, config, enabled?}>}`，幂等导入全部类型信息源，返回 `ImportSourcesResult`
- `GET /api/source-packs` → 返回内置高质量精选订阅源包列表 `SourcePack[]`，并实时对照已订阅源标记每项 `installed` 状态及 `installed_count`
- `POST /api/source-packs/{pack_id}/install` → 幂等一键安装指定精选订阅源包（重复源自动跳过），返回 `ImportSourcesResult`（包不存在返回 `404`）

`Source` 响应类型（严格可空性）：
```ts
type SourceHealthStatus = "healthy" | "error" | "stale" | "disabled" | "never_fetched";

interface Source {
  id: number;
  name: string;
  category: string;
  type: "rss" | "github_releases" | "hackernews" | "github_trending";
  config: Record<string, unknown>;
  enabled: boolean;
  last_fetched_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  consecutive_failures: number;
  next_retry_at: string | null;
  last_new_items_at: string | null;
  health_status: SourceHealthStatus;
  created_at: string;
}

interface ImportSourcesResult {
  imported: number;
  skipped: number;
  errors: string[];
}
```

### 2.3 条目查询与状态更新
- `GET /api/items`
  - Query 参数：
    - `source_id?: number`
    - `topic_id?: number`（可选，按指定研究专题过滤并叠加专题关键词/偏好源/反馈规则的可解释排序；专题不存在返回 `404`）
    - `category?: string`（按信息源所属领域精确过滤）
    - `min_score?: number`（默认 0）
    - `is_read?: boolean`
    - `is_starred?: boolean`
    - `noise_mode?: "active" | "dismissed" | "muted"`（默认 `"active"`；`"active"` 过滤手动隐藏与命中屏蔽词的条目，但当 `is_starred=true` 时绕过降噪规则确保收藏可找回；`"dismissed"` 仅返回手动隐藏条目；`"muted"` 仅返回未手动隐藏但命中屏蔽词的条目）
    - `sort_by?: "relevance" | "latest"`（默认 `"relevance"`；`"relevance"` 按 `score DESC, COALESCE(published_at, fetched_at) DESC, id DESC`；`"latest"` 按 `COALESCE(published_at, fetched_at) DESC, score DESC, id DESC`）
    - `tag?: string`（可选，按 `tags` 大小写不敏感精确匹配过滤，空白串忽略）
    - `dedup?: boolean`（默认 `true`；当 `dedup=true` 且 `source_id` 未指定、`noise_mode="active"`、`is_starred` 不为 `true` 时，按非空 `canonical_url` 在 SQL 层跨源折叠，返回组内首条作为代表，并填充 `duplicate_count` 与 `related_sources`；`total` 与分页按折叠后的组数计算）
    - `include_content?: boolean`（默认 `false`；`false` 时列表不读取大字段 `full_content`/`deep_analysis`，返回空串并通过 `has_full_content`/`has_deep_analysis` 标示是否存在缓存，完整正文走 `GET /api/items/{id}`）
    - `since?: string`（ISO-8601 UTC 时间字符串，过滤 `fetched_at >= since`）
    - `q?: string`（优先走 FTS5 全文检索含中文短词，回退模糊匹配）
    - `limit?: number`（默认 50，最大 200）
    - `offset?: number`（默认 0）
  - 排序规则：`score DESC, COALESCE(published_at, fetched_at) DESC, id DESC`
  - 返回：`{"items": Item[], "total": number}`
- `GET /api/items/{id}`
  - 返回：包含完整 `full_content` 与 `deep_analysis` 的 `Item`（不存在返回 `404`）
- `PATCH /api/items/{id}`
  - 请求体：`{"is_read"?: boolean, "is_starred"?: boolean, "is_dismissed"?: boolean, "user_note"?: string}`（隐藏不删除条目，也不联动 `is_read` 或 `is_starred`；`user_note` 最长 4000 字符，trim 后为空串时清空笔记并置 `note_updated_at=null`，否则保存并更新 `note_updated_at` 及 FTS 索引）
  - 返回：`Item`
- `POST /api/items/mark-read`
  - 请求体（均可选）：`{"item_ids"?: number[], "source_id"?: number, "category"?: string, "topic_id"?: number, "tag"?: string, "min_score"?: number, "since"?: string, "q"?: string}`
  - 行为：批量将符合条件的未读条目（未提供 `item_ids` 时仅限 `is_dismissed=0 AND is_muted=0` 的活跃未读条目）标记为 `is_read=1`；`topic_id` 不存在返回 `404`；幂等（重复调用返回 `updated: 0`）。
  - 返回：`{"updated": number}`
- `POST /api/export/markdown`
  - 请求体：`{"scope": "starred" | "topic" | "today" | "notes", "topic_id"?: number, "title"?: string, "include_ai_summary"?: boolean, "include_deep_analysis"?: boolean, "include_notes"?: boolean, "limit"?: number}`
  - 行为：按范围导出结构化中文 Markdown 研报（可直接粘贴到 Obsidian / Notion / 飞书文档）；`scope="topic"` 时 `topic_id` 必填（缺失返回 `422`，不存在返回 `404`）；`limit` 默认 30（1~100）。
  - 返回：`{"filename": string, "title": string, "item_count": number, "content": string}`

`Item` 响应类型（严格可空性）：
```ts
interface RelatedSource {
  item_id: number;
  source_id: number;
  source_name: string;
  source_type: "rss" | "github_releases" | "hackernews" | "github_trending";
  source_category: string;
  url: string;
  published_at: string | null;
  fetched_at: string;
}

interface Item {
  id: number;
  source_id: number;
  source_name: string;
  source_category: string;
  full_content: string;        // 非空字符串，未抓取全文或列表轻量模式时为 ""
  deep_analysis: string;       // 非空字符串，未解读或列表轻量模式时为 ""
  has_full_content: boolean;   // 是否已缓存网页正文
  has_deep_analysis: boolean;  // 是否已缓存 AI 深度解读
  user_note: string;           // 个人批注笔记，列表轻量模式时为 ""
  note_updated_at: string | null; // 最近保存批注的 ISO-8601 UTC 时间
  has_note: boolean;           // 是否存在个人批注
  source_type: "rss" | "github_releases" | "hackernews" | "github_trending";
  title: string;
  url: string;
  canonical_url: string;       // 归一化链接，未归一化时为 ""
  summary: string;             // 非空字符串，无摘要时为 ""
  score: number;               // 1~10 基础评分
  effective_score: number;     // 1~10 叠加专题与显式反馈后的有效评分（无调整时等于 score）
  score_reasons: string[];     // 可解释排序依据列表，默认 []
  tags: string[];              // 非空数组，默认 []
  published_at: string | null; // 可为 null，前端回退展示 fetched_at
  fetched_at: string;          // 非空 ISO-8601 UTC
  is_read: boolean;
  is_starred: boolean;
  is_dismissed: boolean;
  muted_by: string[];          // 命中的屏蔽词列表，默认 []
  duplicate_count: number;     // 同链接折叠组内总条数，未折叠时为 1
  related_sources: RelatedSource[]; // 同链接的其他来源列表，默认 []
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
  - **统一口径**：按**本机系统时区自然日 00:00:00 对应的 UTC 时间**筛选 `fetched_at >= today_start_utc`，排除已手动隐藏及命中屏蔽词的条目，并按非空 `canonical_url` 执行跨源同链接折叠（确保同一新闻不重复计入 `total_today`、`high_score_count` 与 `top_items`）；高分阈值固定为 `score >= 7`；`top_items` 返回最多 20 条高分代表条目；当今日暂无高分条目时，`fallback_items` 返回近 7 天内最多 6 条高分代表条目供首屏补看。
  - 返回：
    ```ts
    interface DigestCategoryStat {
      category: string;
      total: number;
      high_score: number;
    }

    interface DigestTagStat {
      tag: string;
      count: number;
    }

    interface DigestToday {
      date: string;             // 本机时区 YYYY-MM-DD
      since_utc: string;        // 今日 0 点对应的 ISO-8601 UTC（前端可直接复用给 /items?since=...）
      total_today: number;
      high_score_count: number;
      unread_high_score_count: number;
      briefing_headline: string;
      category_breakdown: DigestCategoryStat[];
      hot_tags: DigestTagStat[];
      top_items: Item[];
      fallback_items: Item[];
    }
    ```
- `POST /api/digest/briefing`
  - 基于今日高分条目（若今日暂无高分则回退近期高分条目）生成结构化中文 Markdown《今日情报晨报》；配置 `LLM_API_KEY` 时调用模型生成，未配置或上游异常时平滑降级为本地规则综述。
  - 返回：`{"date": string, "mode": "llm" | "fallback", "content": string, "item_count": number}`

### 2.5 AI 深度解读、正文抓取、批量重摘与 AI Copilot
- `POST /api/items/{id}/extract`
  - 请求体（可选）：`{"force"?: boolean}`（默认 `false`）
  - 行为：按需抓取并清洗目标条目 `url` 的网页正文并缓存至 `items.full_content`；若已有非空 `full_content` 且 `force` 为 `false`，直接返回缓存后的 `Item`。
  - 错误码：条目不存在返回 `404`；URL 非法或不安全（非 `http(s)`、指向本机/私网地址）返回 `422`；目标站点抓取失败、非文本类型或正文为空返回 `502`（返回可读中文 `detail`，不污染缓存）。
- `POST /api/items/{id}/analyze`
  - 请求体（可选）：`{"force"?: boolean}`（默认 `false`）
  - 行为：若尚未缓存 `full_content`，先尽最大努力尝试抓取正文并缓存（失败不阻塞解读），再优先基于 `full_content`（回退 `raw_content`）生成深度解读。仅成功生成的解读写入 `items.deep_analysis` 缓存；未配置 `LLM_API_KEY` 或上游调用失败返回 `503`（含可读中文 `detail`），严禁将失败提示写入缓存。
  - 返回：更新/命中缓存后的 `Item`（条目不存在返回 `404`）
- `POST /api/items/resummarize`
  - 请求体（可选）：`{"limit"?: number, "min_score"?: number, "category"?: string}`
  - 返回：`{"updated": number, "failed": number}`
- `POST /api/copilot/chat`
  - 请求体：
    ```ts
    interface CopilotMessage {
      role: "user" | "assistant";
      content: string;            // trim 后非空，长度 1~4000
    }

    interface CopilotChatRequest {
      scope: "item" | "feed";     // "item"=单篇伴读追问；"feed"=当前领域/全库情报综合问答
      question: string;           // trim 后非空，长度 1~1000
      item_id?: number;           // scope="item" 时必填（>0，缺失返回 422，不存在返回 404）
      category?: string;          // scope="feed" 时可选：限定所属领域，空串视为不过滤（全库）
      source_id?: number;         // scope="feed" 时可选：限定单个信息源（>0，不存在返回 404）
      history?: CopilotMessage[]; // 可选多轮对话历史（最多接受 12 条，服务端截取最近 6 条）
    }
    ```
  - 返回：
    ```ts
    interface CopilotReference {
      id: number;
      title: string;
      source_name: string;
      source_category: string;
      score: number;
      url: string;
    }

    interface CopilotChatResponse {
      answer: string;                   // 中文回答正文
      scope: "item" | "feed";
      mode: "llm" | "fallback";         // "llm"=大模型生成；"fallback"=无 Key 或异常时的本地规则回答
      references: CopilotReference[];   // 本次回答引用的情报条目列表
    }
    ```

### 2.6 屏蔽词规则管理
- 匹配口径：仅匹配条目的 **标题（`title`）与标签（`tags`）**（不扫描正文/摘要，不支持正则）；标签按大小写不敏感精确匹配；标题中纯 ASCII 词按词边界匹配（避免如屏蔽 `ai` 误杀 `email`），含中文或特殊字符按大小写不敏感子串匹配。
- `GET /api/mute-rules` → `MuteRule[]`（按 `id DESC` 排序）
- `POST /api/mute-rules` → 请求体 `{"keyword": string}`（trim 后 1~60 字符），返回 `201 Created` 与 `MuteRule`；若归一化后已存在返回 `409 Conflict`（可读中文 `detail`）
- `DELETE /api/mute-rules/{id}` → 返回 `{"deleted": true}`（不存在返回 `404`）

```ts
interface MuteRule {
  id: number;
  keyword: string;
  created_at: string;
}
```

### 2.7 研究专题与显式偏好反馈（T014）
- **专题管理**：
  - `GET /api/topics` → `Topic[]`（按 `id DESC` 排序）
  - `POST /api/topics` → 请求体 `{"name": string, "question"?: string, "keywords"?: string[], "exclude_keywords"?: string[], "preferred_source_ids"?: number[], "enabled"?: boolean}`，返回 `201 Created` 与 `Topic`（重名返回 `409 Conflict`）
  - `PATCH /api/topics/{id}` → 请求体同上（全可选），有效更新时 `version` 自增，返回 `Topic`（不存在 `404`，重名 `409`）
  - `DELETE /api/topics/{id}` → 返回 `{"deleted": true}`（不存在 `404`）
- **显式反馈规则管理**：
  - `GET /api/feedback-rules`（可选 Query：`scope?: "global" | "topic" | "source"`, `scope_id?: number`）→ `FeedbackRule[]`（按 `id DESC` 排序）
  - `POST /api/feedback-rules` → 请求体 `{"scope": "global" | "topic" | "source", "scope_id"?: number | null, "target_type": "tag" | "keyword" | "source", "target_value": string, "sentiment": "boost" | "demote", "reason"?: string}`，返回 `201 Created` 与 `FeedbackRule`（同作用域同目标重复返回 `409 Conflict`；引用的专题/信息源不存在返回 `404`）
  - `DELETE /api/feedback-rules/{id}` → 撤销反馈规则，返回 `{"deleted": true}`（不存在 `404`）

```ts
type FeedbackScope = "global" | "topic" | "source";
type FeedbackTargetType = "tag" | "keyword" | "source";
type FeedbackSentiment = "boost" | "demote";

interface Topic {
  id: number;
  name: string;
  question: string;
  keywords: string[];
  exclude_keywords: string[];
  preferred_source_ids: number[];
  enabled: boolean;
  version: number;
  created_at: string;
  updated_at: string;
}

interface FeedbackRule {
  id: number;
  scope: FeedbackScope;
  scope_id: number | null;
  target_type: FeedbackTargetType;
  target_value: string;
  sentiment: FeedbackSentiment;
  reason: string;
  created_at: string;
}
```

---

## 3. 后端内部契约（T001 → T009）

为保证各模块无缝衔接，固定以下 Python 模型与 Repository 接口（`db.py` 统一负责 `config_json` / `tags_json` 编解码，上层只操作 Python `dict` / `list`）：

### 3.1 `backend/app/models.py` 必须导出
- `SourceType = Literal["rss", "github_releases", "hackernews", "github_trending"]`
- `SourceHealthStatus = Literal["healthy", "error", "stale", "disabled", "never_fetched"]`
- `CopilotScope = Literal["item", "feed"]`
- `CollectedItem(BaseModel)`：`fingerprint: str`, `title: str`, `url: str`, `raw_content: str = ""`, `published_at: str | None = None`
- `ItemCreate(BaseModel)`：`source_id: int`, `fingerprint: str`, `title: str`, `url: str`, `raw_content: str = ""`, `summary: str = ""`, `score: int = 5`, `tags: list[str] = Field(default_factory=list)`, `published_at: str | None = None`, `fetched_at: str | None = None`, `canonical_url: str = ""`, `canonical_url_version: int = 1`, `score_cache_key: str = ""`, `score_mode: Literal["llm", "rule"] = "rule"`
- `RelatedSource(BaseModel)`（字段同第 2.3 节 `RelatedSource`）
- `SourceOut(BaseModel)`（字段同第 2.2 节 `Source`）
- `ItemOut(BaseModel)`（字段同第 2.3 节 `Item`）
- `CopilotMessage(BaseModel)`、`CopilotChatRequest(BaseModel)`、`CopilotReference(BaseModel)`、`CopilotChatResponse(BaseModel)`（字段同第 2.5 节）
- `MuteRuleOut(BaseModel)`（字段同第 2.6 节 `MuteRule`）、`NoiseMode = Literal["active", "dismissed", "muted"]`、`ItemSortBy = Literal["relevance", "latest"]`、`ScoreMode = Literal["llm", "rule"]`
- `FeedbackScope = Literal["global", "topic", "source"]`、`FeedbackTargetType = Literal["tag", "keyword", "source"]`、`FeedbackSentiment = Literal["boost", "demote"]`、`TopicOut(BaseModel)`、`FeedbackRuleOut(BaseModel)`（字段同第 2.7 节）

### 3.2 `backend/app/db.py` 必须导出 `RadarRepository` 类
- `__init__(self, db_path: str | Path)`
- `init_db(self, seed_defaults: bool = True) -> None`
- `list_sources(self, enabled_only: bool = False) -> list[SourceOut]`
- `get_source(self, source_id: int) -> SourceOut | None`
- `create_source(self, name: str, source_type: SourceType, config: dict, enabled: bool = True, category: str = "未分类") -> SourceOut`
- `update_source(self, source_id: int, name: str | None = None, config: dict | None = None, enabled: bool | None = None, category: str | None = None) -> SourceOut | None`
- `delete_source(self, source_id: int) -> bool`
- `update_source_fetch_status(self, source_id: int, fetched_at: str, error: str | None = None, *, new_items_count: int = 0) -> None`（失败时递增 `consecutive_failures`、计算指数退避 `next_retry_at` 且不覆盖 `last_success_at`；成功时归零并更新 `last_success_at`，`new_items_count > 0` 时更新 `last_new_items_at`）
- `get_existing_fingerprints(self, source_id: int, fingerprints: list[str]) -> set[str]`（只读短连接批量查重，分片避免超出 SQLite 参数上限）
- `find_cached_scoring(self, score_cache_key: str, score_mode: ScoreMode) -> dict | None`（按完整缓存键与模式查找可复用的 `score`/`summary`/`tags`）
- `insert_items(self, items: list[ItemCreate]) -> int`（返回实际新增条数，使用短事务与锁冲突重试）
- `list_items(self, *, source_id: int | None = None, category: str | None = None, score_order: bool = False, sort_by: ItemSortBy = "relevance", tag: str | None = None, dedup: bool = True, include_content: bool = False, min_score: int = 0, is_read: bool | None = None, is_starred: bool | None = None, noise_mode: NoiseMode = "active", since: str | None = None, q: str | None = None, limit: int = 50, offset: int = 0) -> tuple[list[ItemOut], int]`
- `list_mute_rules(self) -> list[MuteRuleOut]`
- `create_mute_rule(self, keyword: str) -> MuteRuleOut`（重复抛出 `ValueError` 或唯一冲突）
- `delete_mute_rule(self, rule_id: int) -> bool`
- `get_item(self, item_id: int) -> ItemOut | None`
- `search_context_items(self, *, question: str = "", category: str | None = None, source_id: int | None = None, limit: int = 8) -> list[ItemOut]`
- `update_item_analysis(self, item_id: int, deep_analysis: str) -> ItemOut | None`
- `update_item_full_content(self, item_id: int, full_content: str) -> ItemOut | None`
- `update_item_scoring(self, item_id: int, score: int, summary: str, tags: list[str], score_cache_key: str | None = None, score_mode: ScoreMode | None = None) -> ItemOut | None`
- `update_item_flags(self, item_id: int, is_read: bool | None = None, is_starred: bool | None = None) -> ItemOut | None`
- `get_today_digest(self, since_utc: str, date_str: str, min_score: int = 7, top_limit: int = 20) -> dict`
