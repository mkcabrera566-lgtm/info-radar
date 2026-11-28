import asyncio
import re
from datetime import UTC, datetime, time
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError, model_validator

from app.collectors.base import canonicalize_url
from app.config import settings
from app.db import (
    DuplicateFeedbackRuleError,
    DuplicateMuteRuleError,
    DuplicateTopicError,
    RadarRepository,
)
from app.models import (
    CopilotChatRequest,
    CopilotChatResponse,
    CopilotReference,
    DigestBriefingOut,
    DigestCategoryStat,
    DigestTagStat,
    FeedbackRuleOut,
    FeedbackScope,
    FeedbackSentiment,
    FeedbackTargetType,
    ImportSourcesResult,
    ItemOut,
    ItemSortBy,
    MuteRuleOut,
    NoiseMode,
    SourceOut,
    SourcePackOut,
    SourceType,
    TopicOut,
)
from app.services.briefing import generate_daily_briefing
from app.services.copilot import chat_with_copilot
from app.services.exporter import MarkdownExportRequest, MarkdownExportResponse, export_markdown
from app.services.extractor import ExtractionError, InvalidUrlError, extract_article_content
from app.services.pipeline import FetchRunResult, run_fetch
from app.services.ranking import evaluate_item_ranking
from app.services.scorer import (
    AnalysisError,
    analyze_item,
    build_score_cache_key,
    score_and_summarize,
)
from app.services.source_io import (
    export_opml,
    export_sources_json,
    parse_opml,
    source_dedup_key,
    valid_http_url,
)
from app.services.source_packs import get_source_pack_sources, list_source_packs

router = APIRouter(prefix="/api")


def get_repo(request: Request) -> RadarRepository:
    return request.app.state.repo


Repository = Annotated[RadarRepository, Depends(get_repo)]


class SourceCreate(BaseModel):
    name: str
    type: SourceType
    config: dict
    enabled: bool = True
    category: str = "未分类"


class PatchModel(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def reject_null(self):
        if any(getattr(self, key) is None for key in self.model_fields_set):
            raise ValueError("Patch fields cannot be null")
        return self


class SourcePatch(PatchModel):
    category: str | None = None
    name: str | None = None
    config: dict | None = None
    enabled: bool | None = None


class ItemPatch(PatchModel):
    user_note: str | None = Field(default=None, max_length=4000)
    is_dismissed: bool | None = None
    is_read: bool | None = None
    is_starred: bool | None = None


class TopicCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=1, max_length=60)
    question: str = Field(default="", max_length=400)
    keywords: list[Annotated[str, Field(min_length=1, max_length=60)]] = Field(default_factory=list)
    exclude_keywords: list[Annotated[str, Field(min_length=1, max_length=60)]] = Field(default_factory=list)
    preferred_source_ids: list[Annotated[int, Field(gt=0, strict=True)]] = Field(default_factory=list)
    enabled: bool = True


class TopicPatch(PatchModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str | None = Field(default=None, min_length=1, max_length=60)
    question: str | None = Field(default=None, max_length=400)
    keywords: list[Annotated[str, Field(min_length=1, max_length=60)]] | None = None
    exclude_keywords: list[Annotated[str, Field(min_length=1, max_length=60)]] | None = None
    preferred_source_ids: list[Annotated[int, Field(gt=0, strict=True)]] | None = None
    enabled: bool | None = None


class FeedbackCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    scope: FeedbackScope
    scope_id: int | None = Field(default=None, gt=0, le=2**63 - 1, strict=True)
    target_type: FeedbackTargetType
    target_value: str = Field(min_length=1, max_length=60)
    sentiment: FeedbackSentiment
    reason: str = Field(default="", max_length=120)

    @model_validator(mode="after")
    def validate_scope(self):
        if (self.scope == "global") != (self.scope_id is None):
            raise ValueError("全局反馈不需要 ID，专题或信息源反馈必须指定 ID")
        if self.target_type == "source" and (
            not re.fullmatch(r"[0-9]+", self.target_value)
            or not 0 < int(self.target_value) <= 2**63 - 1
        ):
            raise ValueError("目标信息源 ID 必须为正整数")
        return self


@router.get("/topics", response_model=list[TopicOut])
def list_topics(repo: Repository):
    return repo.list_topics()


@router.post("/topics", response_model=TopicOut, status_code=201)
def create_topic(body: TopicCreate, repo: Repository):
    try:
        return repo.create_topic(**body.model_dump())
    except DuplicateTopicError as error:
        raise HTTPException(409, str(error)) from error


@router.patch("/topics/{topic_id}", response_model=TopicOut)
def update_topic(topic_id: int, body: TopicPatch, repo: Repository):
    try:
        topic = repo.update_topic(topic_id, **body.model_dump(exclude_unset=True))
    except DuplicateTopicError as error:
        raise HTTPException(409, str(error)) from error
    if topic is None:
        raise HTTPException(404, "专题不存在")
    return topic


@router.delete("/topics/{topic_id}")
def delete_topic(topic_id: int, repo: Repository):
    if not repo.delete_topic(topic_id):
        raise HTTPException(404, "专题不存在")
    return {"deleted": True}


@router.get("/feedback-rules", response_model=list[FeedbackRuleOut])
def list_feedback_rules(repo: Repository, scope: FeedbackScope | None = None,
                        scope_id: int | None = Query(default=None, gt=0)):
    return repo.list_feedback_rules(scope, scope_id)


@router.post("/feedback-rules", response_model=FeedbackRuleOut, status_code=201)
def create_feedback_rule(body: FeedbackCreate, repo: Repository):
    try:
        return repo.create_feedback_rule(**body.model_dump())
    except DuplicateFeedbackRuleError as error:
        raise HTTPException(409, str(error)) from error
    except LookupError as error:
        raise HTTPException(404, str(error)) from error


@router.delete("/feedback-rules/{rule_id}")
def delete_feedback_rule(rule_id: int, repo: Repository):
    if not repo.delete_feedback_rule(rule_id):
        raise HTTPException(404, "反馈规则不存在")
    return {"deleted": True}


class FetchRequest(BaseModel):
    source_id: int | None = Field(default=None, gt=0)


class ItemPage(BaseModel):
    items: list[ItemOut]
    total: int


class DigestToday(BaseModel):
    date: str
    since_utc: str
    total_today: int
    high_score_count: int
    unread_high_score_count: int = 0
    briefing_headline: str = ""
    category_breakdown: list[DigestCategoryStat] = Field(default_factory=list)
    hot_tags: list[DigestTagStat] = Field(default_factory=list)
    top_items: list[ItemOut]
    fallback_items: list[ItemOut] = Field(default_factory=list)


@router.post("/export/markdown", response_model=MarkdownExportResponse)
def markdown_report(body: MarkdownExportRequest, repo: Repository):
    try:
        return export_markdown(repo, body)
    except LookupError as error:
        raise HTTPException(404, str(error)) from error


@router.get("/health")
def health() -> dict:
    return {"status": "ok", "version": "0.1.0"}


@router.post("/copilot/chat", response_model=CopilotChatResponse)
async def copilot_chat(body: CopilotChatRequest, repo: Repository):
    if body.scope == "item":
        item = await asyncio.to_thread(repo.get_item, body.item_id)
        if item is None:
            raise HTTPException(404, "Item not found")
        item = await _ensure_full_content(item, repo)
        items = [item]
    else:
        if (body.source_id is not None
                and await asyncio.to_thread(repo.get_source, body.source_id) is None):
            raise HTTPException(404, "Source not found")
        items = await asyncio.to_thread(
            repo.search_context_items,
            question=body.question, category=body.category, source_id=body.source_id, limit=8
        )
    answer, mode = await chat_with_copilot(
        scope=body.scope, question=body.question, items=items,
        history=body.history, category=body.category,
    )
    return CopilotChatResponse(
        answer=answer, scope=body.scope, mode=mode,
        references=[CopilotReference(**item.model_dump()) for item in items],
    )


@router.get("/sources", response_model=list[SourceOut])
def list_sources(repo: Repository):
    return repo.list_sources()


@router.post("/sources", status_code=201, response_model=SourceOut)
def create_source(body: SourceCreate, repo: Repository):
    return repo.create_source(body.name, body.type, body.config, body.enabled, body.category)


class SourceImportItem(SourceCreate):
    @model_validator(mode="after")
    def validate_config(self):
        if not self.name.strip():
            raise ValueError("信息源名称不能为空")
        if self.type == "rss" and not valid_http_url(str(self.config.get("url", ""))):
            raise ValueError("RSS 订阅地址必须为有效 http(s) URL")
        if self.type == "github_releases" and not re.fullmatch(
            r"[\w.-]+/[\w.-]+", str(self.config.get("repo", "")).strip(), re.ASCII,
        ):
            raise ValueError("GitHub 仓库格式应为 owner/repo")
        for key in (
            ["days", "limit"] if self.type == "github_trending"
            else ["limit"] if self.type == "hackernews" else []
        ):
            if key not in self.config:
                continue
            value = self.config[key]
            if isinstance(value, bool) or not isinstance(value, (str, int)):
                raise ValueError(f"{key} 必须为整数")  # noqa: TRY004 - Pydantic validation error
            int(value)
        return self


class OpmlImportRequest(BaseModel):
    opml: str


class JsonImportRequest(BaseModel):
    # Validate each item separately so a malformed record does not discard valid ones.
    sources: list[object]


def _import_sources(items: list, repo: RadarRepository, errors=None) -> ImportSourcesResult:
    result = ImportSourcesResult(imported=0, skipped=0, errors=list(errors or []))
    keys = set()
    for source in repo.list_sources():
        try:
            keys.add(source_dedup_key(source.type, source.config))
        except (ValueError, TypeError, OverflowError):
            continue
    for index, item in enumerate(items, start=1):
        try:
            source = SourceImportItem.model_validate(item)
            key = source_dedup_key(source.type, source.config)
        except (ValidationError, ValueError, TypeError, OverflowError) as error:
            result.errors.append(f"第 {index} 条：{error}")
            continue
        if key in keys:
            result.skipped += 1
            continue
        repo.create_source(source.name, source.type, source.config, source.enabled, source.category)
        keys.add(key)
        result.imported += 1
    return result


@router.get("/sources/export/opml")
def download_opml(repo: Repository):
    return Response(content=export_opml(repo.list_sources()),
                    media_type="application/xml; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="info-radar-rss.opml"'})


@router.post("/sources/import/opml", response_model=ImportSourcesResult)
def import_opml(body: OpmlImportRequest, repo: Repository):
    try:
        items, errors = parse_opml(body.opml)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    return _import_sources(items, repo, errors)


@router.get("/sources/export/json")
def download_sources_json(repo: Repository):
    return export_sources_json(repo.list_sources())


@router.post("/sources/import/json", response_model=ImportSourcesResult)
def import_sources_json(body: JsonImportRequest, repo: Repository):
    return _import_sources(body.sources, repo)


@router.get("/source-packs", response_model=list[SourcePackOut])
def get_source_packs(repo: Repository):
    return list_source_packs(repo.list_sources())


@router.post("/source-packs/{pack_id}/install", response_model=ImportSourcesResult)
def install_source_pack(pack_id: str, repo: Repository):
    sources = get_source_pack_sources(pack_id)
    if sources is None:
        raise HTTPException(404, "精选订阅源包不存在")
    return _import_sources(sources, repo)


@router.patch("/sources/{source_id}", response_model=SourceOut)
def update_source(source_id: int, body: SourcePatch, repo: Repository):
    source = repo.update_source(source_id, **body.model_dump(exclude_unset=True))
    if source is None:
        raise HTTPException(404, "Source not found")
    return source


@router.delete("/sources/{source_id}")
def delete_source(source_id: int, repo: Repository) -> dict:
    if not repo.delete_source(source_id):
        raise HTTPException(404, "Source not found")
    return {"deleted": True}


@router.get("/items", response_model=ItemPage)
def list_items(
    repo: Repository,
    topic_id: int | None = Query(default=None, gt=0),
    source_id: int | None = None,
    category: str | None = None,
    min_score: Annotated[int, Query(ge=0, le=10)] = 0,
    is_read: bool | None = None,
    is_starred: bool | None = None,
    noise_mode: NoiseMode = "active",
    sort_by: ItemSortBy = "relevance",
    tag: str | None = None,
    dedup: bool = True,
    include_content: bool = False,
    since: AwareDatetime | None = None,
    q: str | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    try:
        return _list_item_page(repo, topic_id, source_id, category, min_score, is_read,
                               is_starred, noise_mode, sort_by, tag, dedup, include_content,
                               since, q, limit, offset)
    except LookupError as error:
        raise HTTPException(404, str(error)) from error


def _list_item_page(repo, topic_id, source_id, category, min_score, is_read, is_starred,
                    noise_mode, sort_by, tag, dedup, include_content, since, q, limit, offset):
    items, total = repo.list_items(
        topic_id=topic_id,
        source_id=source_id,
        category=category,
        noise_mode=noise_mode,
        sort_by=sort_by,
        tag=tag,
        dedup=dedup,
        include_content=include_content,
        min_score=min_score,
        is_read=is_read,
        is_starred=is_starred,
        since=since.astimezone(UTC).isoformat() if since else None,
        q=q,
        limit=limit,
        offset=offset,
    )
    return ItemPage(items=items, total=total)


class MarkReadRequest(BaseModel):
    item_ids: list[Annotated[int, Field(gt=0)]] | None = Field(default=None, max_length=200)
    source_id: int | None = None
    category: str | None = None
    topic_id: int | None = Field(default=None, gt=0)
    tag: str | None = None
    min_score: int = Field(default=0, ge=0, le=10)
    since: AwareDatetime | None = None
    q: str | None = None


@router.post("/items/mark-read")
def mark_items_read(body: MarkReadRequest, repo: Repository):
    fields = body.model_dump()
    fields["since"] = body.since.astimezone(UTC).isoformat() if body.since else None
    try:
        return {"updated": repo.mark_items_read(**fields)}
    except LookupError as error:
        raise HTTPException(404, str(error)) from error


class ExtractRequest(BaseModel):
    force: bool = False


async def _ensure_full_content(item: ItemOut, repo: RadarRepository) -> ItemOut:
    if not item.full_content.strip():
        try:
            text = await extract_article_content(item.url)
        except (InvalidUrlError, ExtractionError):
            return item
        updated = await asyncio.to_thread(repo.update_item_full_content, item.id, text)
        if updated is None:
            raise HTTPException(404, "Item not found")
        return updated
    return item


@router.post("/items/{item_id}/extract", response_model=ItemOut)
async def extract(item_id: int, repo: Repository, body: ExtractRequest | None = None):
    item = await asyncio.to_thread(repo.get_item, item_id)
    if item is None:
        raise HTTPException(404, "条目不存在")
    if item.full_content.strip() and not (body and body.force):
        return item
    try:
        text = await extract_article_content(item.url)
    except InvalidUrlError as error:
        raise HTTPException(422, str(error)) from error
    except ExtractionError as error:
        raise HTTPException(502, str(error)) from error
    updated = await asyncio.to_thread(repo.update_item_full_content, item_id, text)
    if updated is None:
        raise HTTPException(404, "条目不存在")
    return updated


class AnalyzeRequest(BaseModel):
    force: bool = False


class ResummarizeRequest(BaseModel):
    limit: int = Field(default=15, ge=1, le=50)
    min_score: int = Field(default=7, ge=0, le=10)
    category: str | None = None


@router.post("/items/resummarize")
async def resummarize(repo: Repository, body: ResummarizeRequest | None = None):
    body = body or ResummarizeRequest()
    items, _ = await asyncio.to_thread(
        repo.list_items, category=body.category, min_score=body.min_score,
        limit=body.limit, score_order=True, dedup=False, include_content=True,
    )
    semaphore = asyncio.Semaphore(3)
    keywords = [word.strip() for word in settings.interest_keywords.split(",") if word.strip()]

    async def process(item):
        try:
            async with semaphore:
                result = await score_and_summarize(item.title, item.raw_content, keywords)
            cache_key = build_score_cache_key(
                canonicalize_url(item.url), item.title, item.raw_content, keywords,
                model=settings.llm_model,
                expected_mode="llm" if settings.llm_api_key.strip() else "rule",
            )
            return await asyncio.to_thread(
                repo.update_item_scoring,
                item.id, result.score, result.summary, result.tags,
                score_cache_key=cache_key, score_mode=result.mode,
            ) is not None
        except Exception:  # noqa: BLE001 - count failures independently per item
            return False

    results = await asyncio.gather(*(process(item) for item in items))
    return {"updated": sum(results), "failed": len(results) - sum(results)}


@router.post("/items/{item_id}/analyze", response_model=ItemOut)
async def analyze(item_id: int, repo: Repository, body: AnalyzeRequest | None = None):
    item = await asyncio.to_thread(repo.get_item, item_id)
    if item is None:
        raise HTTPException(404, "Item not found")
    invalid_cache = item.deep_analysis.startswith((
        "尚未配置大模型 API Key", "模型暂时繁忙或调用超时",
    ))
    if item.deep_analysis.strip() and not invalid_cache and not (body and body.force):
        return item
    item = await _ensure_full_content(item, repo)
    try:
        analysis = await analyze_item(item.title, item.full_content.strip() or item.raw_content, item.url)
    except AnalysisError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    updated = await asyncio.to_thread(repo.update_item_analysis, item_id, analysis)
    if updated is None:
        raise HTTPException(404, "Item not found")
    return updated


@router.get("/items/{item_id}", response_model=ItemOut)
def get_item(item_id: int, repo: Repository,
             topic_id: int | None = Query(default=None, gt=0, le=2**63 - 1)):
    item = repo.get_item(item_id)
    if item is None:
        raise HTTPException(404, "Item not found")
    topic = repo.get_topic(topic_id) if topic_id is not None else None
    if topic_id is not None and topic is None:
        raise HTTPException(404, "专题不存在")
    # A pinned reader remains available after marking read or changing exclusions.
    # Its rank still follows the current context, independent of feed membership.
    _, item.effective_score, item.score_reasons = evaluate_item_ranking(
        item, topic=topic, feedback_rules=repo.list_feedback_rules(),
    )
    return item


@router.patch("/items/{item_id}", response_model=ItemOut)
def update_item(item_id: int, body: ItemPatch, repo: Repository):
    item = repo.update_item_flags(item_id, **body.model_dump(exclude_unset=True))
    if item is None:
        raise HTTPException(404, "Item not found")
    return item


@router.post("/fetch/run", response_model=FetchRunResult)
async def fetch_run(repo: Repository, body: FetchRequest | None = None):
    source_id = body.source_id if body else None
    if source_id is not None:
        source = await asyncio.to_thread(repo.get_source, source_id)
        if source is None:
            raise HTTPException(404, "Source not found")
        if not source.enabled:
            raise HTTPException(400, "该信息源已停用，请先启用后再抓取")
    return await run_fetch(repo, source_id)


@router.get("/digest/today", response_model=DigestToday)
def digest_today(repo: Repository):
    # Convert naive local midnight separately so DST uses midnight's UTC offset.
    today = datetime.now().date()
    midnight = datetime.combine(today, time.min).astimezone(UTC)
    since_utc = midnight.isoformat().replace("+00:00", "Z")
    return repo.get_today_digest(since_utc, today.isoformat(), min_score=7, top_limit=20)


@router.post("/digest/briefing", response_model=DigestBriefingOut)
async def digest_briefing(repo: Repository):
    today = datetime.now().date()
    midnight = datetime.combine(today, time.min).astimezone(UTC)
    since_utc = midnight.isoformat().replace("+00:00", "Z")
    digest = await asyncio.to_thread(
        repo.get_today_digest, since_utc, today.isoformat(), min_score=7, top_limit=12
    )
    items = digest["top_items"] or digest["fallback_items"]
    is_fallback_window = not digest["top_items"] and bool(digest["fallback_items"])
    content, mode = await generate_daily_briefing(
        digest["date"], items, is_fallback_window=is_fallback_window
    )
    return DigestBriefingOut(
        date=digest["date"],
        mode=mode,
        content=content,
        item_count=len(items),
    )


class MuteRuleCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    keyword: str = Field(min_length=1, max_length=60)


@router.get("/mute-rules", response_model=list[MuteRuleOut])
def list_mute_rules(repo: Repository):
    return repo.list_mute_rules()


@router.post("/mute-rules", status_code=201, response_model=MuteRuleOut)
def create_mute_rule(body: MuteRuleCreate, repo: Repository):
    try:
        return repo.create_mute_rule(body.keyword)
    except DuplicateMuteRuleError as error:
        raise HTTPException(409, "该屏蔽词已存在") from error


@router.delete("/mute-rules/{rule_id}")
def delete_mute_rule(rule_id: int, repo: Repository):
    if not repo.delete_mute_rule(rule_id):
        raise HTTPException(404, "屏蔽词不存在")
    return {"deleted": True}
