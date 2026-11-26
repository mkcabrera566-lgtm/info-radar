# 工单 T014：专题与显式反馈闭环（研究专题 + 有作用域可撤销反馈 + 可解释排序）

## 1. 目标
建立 Info Radar 从“通用阅读器”迈向“个人长期专题情报工作台”的核心差异化基础：
1. **研究专题（Topics）**：用户可围绕长期研究问题建立多个专题，配置正向关键词、排除词、偏好信息源，并支持版本追踪（`version`）与联动评分缓存失效。
2. **显式偏好反馈（Feedback Rules）**：借鉴 NewsBlur Intelligence Trainer，支持对标签、关键词、信息源添加有作用域（`global` / `topic` / `source`）、可带原因、可一键撤销的提权（`boost`，+2）或降权（`demote`，-2）规则；**收藏（`is_starred`）保持纯粹书签语义，绝不自动等同永久兴趣**。
3. **可解释排序（Explainable Ranking）**：完全离线/无 Key 可用，统一词边界匹配（修复英文短词误匹配如 `ai` 命中 `email`），返回 `effective_score` 与可读中文 `score_reasons`，让用户清楚看见“为什么这条排在前面”。

## 2. 允许修改/新建的文件范围
- `backend/app/models.py`
- `backend/app/db.py`
- `backend/app/services/ranking.py`（新建：词边界匹配、专题过滤与可解释排序纯逻辑）
- `backend/app/services/scorer.py`
- `backend/app/services/pipeline.py`
- `backend/app/api/routes.py`
- `backend/tests/test_api.py`
- `backend/tests/test_topics_and_feedback.py`（新建：专题、显式反馈、可解释排序与缓存联动离线测试）
- `frontend/src/api/client.ts`
- `frontend/src/App.tsx`
- `frontend/src/components/SourceSidebar.tsx`
- `frontend/src/components/FeedList.tsx`
- `frontend/src/components/ReaderPane.tsx`
- `frontend/src/components/FilterDrawer.tsx`
- `frontend/src/components/TopicModal.tsx`（新建：专题创建/编辑弹窗）

## 3. 禁止修改的文件
- 禁止修改 `docs/ARCHITECTURE.md`（契约已更新就绪，请 100% 对齐 `docs/ARCHITECTURE.md`）。
- 禁止修改 `backend/pyproject.toml`、`frontend/package.json`、`frontend/src/style.css` 及其他无关组件。
- **编码红线**：所有读写必须使用 UTF-8 编码，严禁引入任何 `???` 乱码。

## 4. 技术规格与验收标准

### 4.1 数据模型与增量迁移（`models.py` / `db.py`）
- [ ] `models.py`：
  - 导出 `FeedbackScope = Literal["global", "topic", "source"]`、`FeedbackTargetType = Literal["tag", "keyword", "source"]`、`FeedbackSentiment = Literal["boost", "demote"]`。
  - 导出 `TopicOut(BaseModel)` 与 `FeedbackRuleOut(BaseModel)`（严格对齐 `docs/ARCHITECTURE.md` 第 2.7 节）。
  - `ItemOut` 新增 `effective_score: int | None = None`（或通过 `model_validator(mode="after")` 在未显式传入时默认等于 `score`，保证序列化始终为 `1~10` 的 `int`）与 `score_reasons: list[str] = Field(default_factory=list)`。
- [ ] `db.py`：
  - 在 `init_db()` 中幂等创建 `topics` 表、`feedback_rules` 表及唯一表达式索引：
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_feedback_unique ON feedback_rules(scope, COALESCE(scope_id, 0), target_type, normalized_value)`。
  - 实现专题 CRUD 方法：`list_topics()`、`get_topic(topic_id)`、`create_topic(...)`、`update_topic(...)`（有效修改时 `version = version + 1`、`updated_at = _utc()`）、`delete_topic(topic_id)`；重名抛出自定义 `DuplicateTopicError(ValueError)`。
  - 实现反馈规则 CRUD 方法：`list_feedback_rules(scope=None, scope_id=None)`、`create_feedback_rule(...)`、`delete_feedback_rule(rule_id)`；重复抛出 `DuplicateFeedbackRuleError(ValueError)`；当 `scope="topic"` 且专题不存在或 `scope="source"` 且信息源不存在时抛出 `LookupError`。
  - 新增 `get_topic_profile_fingerprint() -> str`：基于所有启用专题的 `(id, version, keywords, exclude_keywords, preferred_source_ids)` 生成确定性摘要，供 `pipeline.py` 注入评分缓存键，保证专题配置变更后写时复用缓存自动失效。

### 4.2 可解释排序与词边界匹配引擎（`backend/app/services/ranking.py` / `scorer.py` / `pipeline.py`）
- [ ] `ranking.py`：
  - 导出 `keyword_matches_text(keyword: str, text: str) -> bool`：纯 ASCII 词走词边界正则 `(?<![a-z0-9_])...(?![a-z0-9_])`（保证 `ai` 不误中 `email`），含中文或特殊字符走大小写不敏感子串匹配；标签按大小写不敏感精确匹配。
  - 导出 `evaluate_item_ranking(item: ItemOut, *, topic: TopicOut | None, feedback_rules: list[FeedbackRuleOut]) -> tuple[bool, int, list[str]]`：
    - 返回 `(included, effective_score, score_reasons)`：
    - **专题排除**：若 `topic` 非空且条目 `title` 或 `tags` 命中任意 `topic.exclude_keywords`，返回 `(False, item.score, [])`。
    - **专题命中与加分**（`topic` 非空时）：
      - 匹配 `topic.keywords`（按 `title` / `summary` / `tags` 词边界匹配）：每个命中词 `+2`（专题关键词总加分上限 `+4`），记录理由如 `命中专题词「Agent」(+2)`。
      - 匹配 `topic.preferred_source_ids`：`+1`，记录理由 `偏好信息源「{item.source_name}」(+1)`。
      - 若专题配置了至少一个 `keywords` 或 `preferred_source_ids`，且条目既未命中关键词、也非偏好源、也未命中该专题下的正向反馈规则，则 `included = False`。
    - **显式反馈叠加**（仅作用于当前条目适用的规则：`scope == "global"`，或 `scope == "topic" and scope_id == topic.id`，或 `scope == "source" and scope_id == item.source_id`）：
      - `target_type == "tag"`：精确匹配 `item.tags`；
      - `target_type == "keyword"`：词边界匹配 `item.title` 或精确匹配 `item.tags`；
      - `target_type == "source"`：`normalized_value == str(item.source_id)`；
      - 命中 `boost` `+2`、`demote` `-2`（反馈总调整限幅 `[-4, +4]`），记录可读中文理由（如 `全局反馈提权 #Rust (+2)`、`专题反馈降权「广告」(-2)`，若填写了 `reason` 附在括号内）。
    - 最终 `effective_score = max(1, min(10, item.score + topic_delta + feedback_delta))`；若存在任何专题/反馈理由，在 `score_reasons` 首位附 `基础分 {item.score}`，否则返回 `[]`。
- [ ] `scorer.py`：
  - `_rule_score` 改为复用 `keyword_matches_text`（修复历史子串误匹配，保持兼容现有单测）。
  - `build_score_cache_key` 新增可选参数 `topic_profile_hash: str = ""`（默认空串保持旧测试兼容）。
- [ ] `pipeline.py`：
  - 在 `run_fetch` 启动时通过 `await asyncio.to_thread(repo.get_topic_profile_fingerprint)` 获取当前专题画像哈希并传入 `build_score_cache_key`。

### 4.3 查询与 API 接入（`db.py` / `routes.py`）
- [ ] `db.py` 的 `list_items(...)` 新增 `topic_id: int | None = None`：
  - 当 `topic_id is None` 且当前库中**没有任何 `feedback_rules`** 时：保持 T013 的纯 SQL 真分页快速路径，零额外开销！
  - 当指定了 `topic_id`（不存在抛出 `LookupError`）或存在生效 `feedback_rules` 时：
    - 在 SQL 层先应用所有基础过滤（`source_id`、`category`、`min_score`、`is_read`、`is_starred`、`since`、`noise_mode`、`tag`、`q` 与跨源折叠）；
    - 对候选集应用 `evaluate_item_ranking`（若 `topic_id` 存在则先过滤 `included=False`）；
    - `sort_by == "relevance"` 时按 `effective_score DESC, COALESCE(published_at, fetched_at) DESC, id DESC` 排序（`sort_by == "latest"` 仍按时间优先、`effective_score` 次之）；
    - 正确计算 `total` 与 `offset`/`limit` 分页切片。
- [ ] `routes.py`：
  - 新增专题管理 4 个端点：`GET /api/topics`、`POST /api/topics`（201 / 409）、`PATCH /api/topics/{topic_id}`（200 / 404 / 409）、`DELETE /api/topics/{topic_id}`（200 / 404）。
  - 新增反馈规则 3 个端点：`GET /api/feedback-rules`、`POST /api/feedback-rules`（201 / 404 / 409 / 422）、`DELETE /api/feedback-rules/{rule_id}`（200 / 404）。
  - `GET /api/items` 新增可选 Query 参数 `topic_id: int | None = Query(default=None, gt=0)`，专题不存在返回 `404`。

### 4.4 前端研究专题与显式反馈交互（`client.ts` / `App.tsx` / `SourceSidebar.tsx` / `TopicModal.tsx` / `FeedList.tsx` / `ReaderPane.tsx` / `FilterDrawer.tsx`）
- [ ] `client.ts`：
  - 新增 `Topic`、`TopicCreate`、`FeedbackRule`、`FeedbackRuleCreate`、`FeedbackScope`、`FeedbackTargetType`、`FeedbackSentiment` 类型；`Item` 补充 `effective_score: number; score_reasons: string[]`；`ItemQuery` 补充 `topic_id?: number`。
  - 新增对应 API 方法：`topics`、`createTopic`、`updateTopic`、`deleteTopic`、`feedbackRules`、`createFeedbackRule`、`deleteFeedbackRule`。
- [ ] `TopicModal.tsx` & `SourceSidebar.tsx` & `App.tsx`：
  - 侧边栏新增 **「研究专题」** 区块：展示专题列表（支持点击切换 `topicId` 筛选）、新建按钮、悬停编辑/删除按钮。
  - `TopicModal.tsx` 支持新建/编辑专题（名称、研究问题、关注关键词、排除词、偏好信息源勾选）。
  - `App.tsx` 保持 T013 的按资源独立刷新原则，新增 `topicsRevision` / `feedbackRevision`，不回退成全局刷新。
- [ ] `FeedList.tsx` & `ReaderPane.tsx` & `FilterDrawer.tsx`：
  - 中栏选中专题时展示专题胶囊与研究问题摘要；条目卡片展示 `effective_score`（与 `score` 不同时显示 `+N` / `-N` 紧凑标，悬停可见 `score_reasons`）。
  - `ReaderPane.tsx` 展示 `effective_score` 与可读的 **「排序依据」** 展开/提示区；提供对当前文章来源或标签的 **「多看此类 (+2)」 / 「少看此类 (-2)」** 显式反馈按钮（选中专题时默认作用于当前专题，否则全局，反馈后弹带一键「撤销」的提示条）。
  - `FilterDrawer.tsx` 新增 **「偏好反馈」** Tab，集中查看与一键撤销 `feedback_rules`。

### 4.5 离线单元测试（`backend/tests/test_topics_and_feedback.py` & `test_api.py`）
- [ ] 全部离线测试，覆盖：
  1. 专题 CRUD（创建、重名 `409`、更新触发 `version` 自增、删除 `404` / 级联清理关联 `topic` 作用域反馈规则）。
  2. 词边界匹配测试：验证 `ai` 不误中 `email`，中文关键词子串匹配正常。
  3. 专题过滤与可解释排序测试：验证 `keywords` 加分、`preferred_source_ids` 加分、`exclude_keywords` 排除，以及 `effective_score` 与 `score_reasons` 在固定样本下 100% 确定性复现。
  4. 显式反馈作用域与可撤销性测试：`global` / `topic` / `source` 三种作用域精确隔离；`boost`/`demote` 立即改变排序；撤销后恢复原始排序；收藏 `is_starred=True` 不产生任何反馈规则。
  5. 专题配置更新后 `get_topic_profile_fingerprint()` 变化导致 `build_score_cache_key` 自动失效。

## 5. 验收命令
```powershell
cd backend
uv run ruff check app tests
uv run pytest -v
cd ../frontend
npm run build
```
