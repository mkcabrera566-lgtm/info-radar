# 工单 T009：精准负反馈降噪闭环（「不感兴趣」隐藏与撤销 + 屏蔽词规则管理与防误杀恢复）

## 1. 目标
聚焦「减少不想看的内容」，落地干净、可解释、可恢复的负反馈降噪闭环：
1. **文章负反馈**：支持对任意条目点击 **「不感兴趣」**（含快捷键 `x`）持久化隐藏，不删除条目、不联动已读/收藏，并弹 Toast 支持精准 **「撤销」**（连续隐藏无串操作）。
2. **屏蔽词规则持久化与防误杀**：SQLite 新增 `mute_rules` 表，仅匹配标题与标签（标签大小写不敏感精确匹配；标题英文按词边界匹配、中文按子串匹配），后端**先过滤再计算 `total` 与分页**，且「已收藏」视图默认绕过降噪规则确保收藏永不丢失。
3. **主动点选标签加入屏蔽词 + 过滤规则抽屉**：在阅读面板支持从文章标签主动挑选单个标签加入屏蔽词；顶部栏新增 Google Material 3 **「过滤规则」抽屉**，支持增删屏蔽词，并分开查看「手动隐藏」与「规则命中（显示命中词）」列表及对应恢复/移除规则操作。

## 2. 允许修改/新建的文件范围
- `backend/app/models.py`
- `backend/app/db.py`
- `backend/app/api/routes.py`
- `backend/tests/test_api.py`
- `backend/tests/test_collectors.py`
- `frontend/src/api/client.ts`
- `frontend/src/App.tsx`
- `frontend/src/components/FeedList.tsx`
- `frontend/src/components/ReaderPane.tsx`
- `frontend/src/components/FilterDrawer.tsx`（新建）

## 3. 禁止修改的文件
- 禁止修改 `docs/ARCHITECTURE.md`（契约已就绪，请 100% 对齐 `docs/ARCHITECTURE.md`）。
- 禁止修改 `backend/pyproject.toml`、`frontend/package.json`、`backend/app/collectors/`、`frontend/src/style.css` 与 `frontend/src/components/CopilotPanel.tsx` / `SourceSidebar.tsx` / `SourceModal.tsx`。
- **编码红线**：所有读写必须使用 UTF-8 编码，严禁引入任何 `???` 乱码。

## 4. 技术规格与验收标准

### 4.1 数据库幂等迁移、模型与精确匹配（`models.py` / `db.py`）
- [ ] `backend/app/models.py`：
  - 新增 `NoiseMode = Literal["active", "dismissed", "muted"]`。
  - 新增 `MuteRuleOut(BaseModel)`：`id: int`、`keyword: str`、`created_at: str`。
  - `ItemOut` 新增 `is_dismissed: bool = False`、`muted_by: list[str] = Field(default_factory=list)`。
- [ ] `backend/app/db.py`：
  - `init_db()` 幂等迁移为 `items` 表新增 `is_dismissed INTEGER NOT NULL DEFAULT 0`；新建 `mute_rules` 表（`id INTEGER PRIMARY KEY AUTOINCREMENT, keyword TEXT NOT NULL, normalized_keyword TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL`）。
  - 实现纯函数 `match_mute_rules(title: str, tags: list[str], rules: list[MuteRuleOut]) -> list[str]`：
    - 标签：对每个 `tag` 按 `tag.strip().casefold() == rule.keyword.strip().casefold()` 精确匹配。
    - 标题：对 `norm = rule.keyword.strip().casefold()`，若 `norm` 仅含 ASCII 字母数字/常见词内连接符且首尾为 ASCII 字母数字（`re.fullmatch(r"[a-z0-9][a-z0-9._+-]*[a-z0-9]|[a-z0-9]", norm)`），使用词边界 `(?<![a-z0-9_])re.escape(norm)(?![a-z0-9_])` 在 `title.casefold()` 中匹配（确保屏蔽 `ai` 不会误杀 `email`、`rail`）；否则使用 `norm in title.casefold()` 子串匹配。严禁扫描正文/摘要，严禁把用户输入当作原始正则执行。
  - `RadarRepository` 新增：
    - `list_mute_rules() -> list[MuteRuleOut]`（按 `id DESC`）
    - `create_mute_rule(keyword: str) -> MuteRuleOut`（trim 后空串抛 `ValueError`，归一化重复抛 `DuplicateMuteRuleError(ValueError)`）
    - `delete_mute_rule(rule_id: int) -> bool`
  - `update_item_flags(...)` 扩展支持 `is_dismissed: bool | None = None`（绝不修改 `is_read` 或 `is_starred`），返回带 `muted_by` 信息的 `ItemOut`。
  - `list_items(...)` 新增 `noise_mode: NoiseMode = "active"`：
    - **分页总数一致性红线**：必须先按 `noise_mode` 完成过滤，再计算 `total` 与切片 `offset:offset+limit`！
    - `noise_mode == "active"`：当 `is_starred is True` 时绕过隐藏与屏蔽词过滤（直接保留收藏条目，同时仍可填充 `muted_by`）；否则排除 `is_dismissed == 1` 且排除命中任意 `mute_rules` 的条目。
    - `noise_mode == "dismissed"`：仅返回 `is_dismissed == 1` 的条目（同时填充 `muted_by`，便于前端提示该条目是否同时命中屏蔽词）。
    - `noise_mode == "muted"`：仅返回 `is_dismissed == 0` 且 `len(muted_by) > 0` 的条目。
  - `get_today_digest(...)` 同步排除 `is_dismissed == 1` 与命中 `mute_rules` 的条目，确保今日计数与高分列表与主信息流一致。

### 4.2 后端路由（`api/routes.py`）
- [ ] `ItemPatch` 新增 `is_dismissed: bool | None = None`（沿用 `PatchModel` 拒绝显式 `null`）。
- [ ] `GET /api/items` 新增 `noise_mode: NoiseMode = "active"` Query 参数。
- [ ] 新增屏蔽词路由：
  - `GET /api/mute-rules`（`response_model=list[MuteRuleOut]`）
  - `POST /api/mute-rules`（`status_code=201`，请求体 `MuteRuleCreate`：`keyword: str = Field(min_length=1, max_length=60)` + `str_strip_whitespace=True`；重复返回 `409 Conflict` 且 `detail="该屏蔽词已存在"`）
  - `DELETE /api/mute-rules/{rule_id}`（返回 `{"deleted": true}`，不存在返回 `404`）

### 4.3 前端负反馈、标签屏蔽与过滤规则抽屉（`frontend/src/`）
- [ ] `frontend/src/api/client.ts`：
  - 新增 `NoiseMode = 'active' | 'dismissed' | 'muted'`、`MuteRule` 接口；`Item` 新增 `is_dismissed: boolean`、`muted_by: string[]`；`ItemQuery` 新增 `noise_mode?: NoiseMode`。
  - `api.updateItem` 支持 `is_dismissed?: boolean`；新增 `api.muteRules()`、`api.createMuteRule(keyword)`、`api.deleteMuteRule(id)`。
- [ ] **「不感兴趣」一键隐藏 + 安全撤销 + 焦点清理**（`FeedList.tsx`、`ReaderPane.tsx`、`App.tsx`）：
  - 列表卡片快捷操作区与右侧阅读栏工具栏新增轻量 **「不感兴趣」** 按钮（`EyeOff` 图标；快捷键 `x`，在非输入框/无弹窗时触发）。
  - 隐藏后：立即从当前列表刷新并清理右侧面板中被隐藏的 `activeItem`（避免旧请求或焦点残留），同时弹出 Material 3 Snackbar Toast（例如 `已隐藏该内容` + **「撤销」** 按钮）；撤销按钮严格绑定当次被隐藏的 `item.id`，连续隐藏多条时每次撤销只撤回对应条目。
- [ ] **主动点选标签加入屏蔽词**（`ReaderPane.tsx`）：
  - 在阅读面板的文章 `#标签` 旁提供轻量交互（点击标签或标签旁微按钮，展开确认或直接点击带清晰提示的「屏蔽 `#标签`」动作，确认前/后明确提示将影响后续命中该标签的内容），调用 `api.createMuteRule(tag)` 后刷新列表并弹 Toast。
- [ ] **顶部栏「过滤规则」按钮 + Material 3 侧边抽屉**（`FilterDrawer.tsx`、`App.tsx`）：
  - 顶部栏右侧增加轻量胶囊按钮 **「过滤规则」**（当存在屏蔽词时显示数量角标）。
  - `FilterDrawer.tsx` 使用 Google Material 3 抽屉样式（支持点击遮罩或 `Esc` 关闭，打开时屏蔽全局阅读快捷键），内含 3 个分段 Tab：
    1. **屏蔽词规则**：输入并添加屏蔽词（附 1 行规则说明：仅匹配标题与标签，英文按词边界匹配，不影响「已收藏」），列出全部已存屏蔽词胶囊并支持一键删除（删除后立即刷新主列表）。
    2. **手动隐藏**：加载 `noise_mode: 'dismissed'` 列表，支持单条 **「恢复显示」**（`is_dismissed: false`）；若该条 `muted_by.length > 0`，清晰提示 `同时命中屏蔽词：xxx` 并提示需移除规则才会在主信息流出现。
    3. **规则命中**：加载 `noise_mode: 'muted'` 列表，清晰展示每条命中的屏蔽词徽标（`muted_by`），并提供 **「移除规则」** 按钮一键解除对应屏蔽词。

### 4.4 单元测试（`backend/tests/test_api.py` / `backend/tests/test_collectors.py`）
- [ ] 全部离线 Mock，覆盖：
  - `test_collectors.py`：旧库升级无损添加 `items.is_dismissed` 与 `mute_rules` 表；`match_mute_rules()` 验证英文词边界（`ai` 不误杀 `email` / `rail`）、中文子串匹配、标签精确匹配、不扫描正文。
  - `test_api.py`：
    - `POST/GET/DELETE /api/mute-rules` 全生命周期（含大小写重复返回 `409`、空白返回 `422`、不存在返回 `404`）。
    - `PATCH /api/items/{id}` 隐藏与撤销（不改 `is_read`/`is_starred`）。
    - `GET /api/items` 过滤后 `total` 与分页（`limit`/`offset`）完全一致；`noise_mode="dismissed"` 与 `noise_mode="muted"`（含 `muted_by`）精确分离；`is_starred=true` 绕过隐藏与屏蔽词确保收藏可找回；`GET /api/digest/today` 排除隐藏与屏蔽条目。

## 5. 验收命令
```powershell
cd backend
uv run ruff check app tests
uv run pytest -v
cd ../frontend
npm run build
```
