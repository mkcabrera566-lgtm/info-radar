from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

SourceType = Literal["rss", "github_releases", "hackernews", "github_trending"]
FeedbackScope = Literal["global", "topic", "source"]
FeedbackTargetType = Literal["tag", "keyword", "source"]
FeedbackSentiment = Literal["boost", "demote"]


class TopicOut(BaseModel):
    id: int
    name: str
    question: str
    keywords: list[str]
    exclude_keywords: list[str]
    preferred_source_ids: list[int]
    enabled: bool
    version: int
    created_at: str
    updated_at: str


class FeedbackRuleOut(BaseModel):
    id: int
    scope: FeedbackScope
    scope_id: int | None
    target_type: FeedbackTargetType
    target_value: str
    sentiment: FeedbackSentiment
    reason: str
    created_at: str


SourceHealthStatus = Literal["healthy", "error", "stale", "disabled", "never_fetched"]


class ImportSourcesResult(BaseModel):
    imported: int
    skipped: int
    errors: list[str] = Field(default_factory=list)


ScoreMode = Literal["llm", "rule"]
CopilotScope = Literal["item", "feed"]


class CopilotMessage(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class CopilotChatRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    scope: CopilotScope
    question: str = Field(min_length=1, max_length=1000)
    item_id: int | None = Field(default=None, gt=0)
    category: str | None = None
    source_id: int | None = Field(default=None, gt=0)
    history: list[CopilotMessage] = Field(default_factory=list, max_length=12)

    @field_validator("category")
    @classmethod
    def normalize_category(cls, value: str | None) -> str | None:
        return value or None

    @model_validator(mode="after")
    def require_item(self):
        if self.scope == "item" and self.item_id is None:
            raise ValueError("item_id is required for item scope")
        return self


class CopilotReference(BaseModel):
    id: int
    title: str
    source_name: str
    source_category: str
    score: int
    url: str


class CopilotChatResponse(BaseModel):
    answer: str
    scope: CopilotScope
    mode: Literal["llm", "fallback"]
    references: list[CopilotReference]


class CollectedItem(BaseModel):
    fingerprint: str
    title: str
    url: str
    raw_content: str = ""
    published_at: str | None = None


class ItemCreate(BaseModel):
    canonical_url: str = ""
    canonical_url_version: int = 1
    score_cache_key: str = ""
    score_mode: ScoreMode = "rule"
    source_id: int
    fingerprint: str
    title: str
    url: str
    raw_content: str = ""
    summary: str = ""
    score: int = Field(default=5, ge=1, le=10)
    tags: list[str] = Field(default_factory=list)
    published_at: str | None = None
    fetched_at: str | None = None


class SourceOut(BaseModel):
    last_success_at: str | None = None
    consecutive_failures: int = 0
    next_retry_at: str | None = None
    last_new_items_at: str | None = None
    health_status: SourceHealthStatus = "healthy"
    id: int
    name: str
    type: SourceType
    config: dict
    enabled: bool
    last_fetched_at: str | None
    last_error: str | None
    created_at: str
    category: str = "未分类"


class RelatedSource(BaseModel):
    item_id: int
    source_id: int
    source_name: str
    source_type: SourceType
    source_category: str
    url: str
    published_at: str | None
    fetched_at: str


class ItemOut(BaseModel):
    effective_score: int = Field(default=1, ge=1, le=10)
    score_reasons: list[str] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def default_effective_score(cls, data):
        if isinstance(data, dict) and data.get("effective_score") is None:
            data = {**data, "effective_score": data.get("score", 1)}
        return data

    user_note: str = ""
    note_updated_at: str | None = None
    has_note: bool = False
    has_full_content: bool = False
    has_deep_analysis: bool = False
    canonical_url: str = ""
    duplicate_count: int = 1
    related_sources: list[RelatedSource] = Field(default_factory=list)
    is_dismissed: bool = False
    muted_by: list[str] = Field(default_factory=list)
    id: int
    source_id: int
    source_name: str
    source_type: SourceType
    source_category: str = "未分类"
    full_content: str = ""
    deep_analysis: str = ""
    raw_content: str = Field(default="", exclude=True)
    title: str
    url: str
    summary: str
    score: int = Field(ge=1, le=10)
    tags: list[str]
    published_at: str | None
    fetched_at: str
    is_read: bool
    is_starred: bool

    def __eq__(self, other: object) -> bool:
        # Equality of API items follows their public representation; raw_content
        # is internal evidence and is deliberately absent from lightweight rows.
        if not isinstance(other, ItemOut):
            return NotImplemented
        return self.model_dump() == other.model_dump()


ItemSortBy = Literal["relevance", "latest"]
NoiseMode = Literal["active", "dismissed", "muted"]


class MuteRuleOut(BaseModel):
    id: int
    keyword: str
    created_at: str


class DigestCategoryStat(BaseModel):
    category: str
    total: int
    high_score: int


class DigestTagStat(BaseModel):
    tag: str
    count: int


class DigestBriefingOut(BaseModel):
    date: str
    mode: Literal["llm", "fallback"]
    content: str
    item_count: int


class SourcePackItemOut(BaseModel):
    name: str
    type: SourceType
    category: str
    config: dict
    description: str = ""
    installed: bool = False


class SourcePackOut(BaseModel):
    id: str
    name: str
    description: str
    category: str
    badge: str = ""
    total_count: int
    installed_count: int
    sources: list[SourcePackItemOut]
