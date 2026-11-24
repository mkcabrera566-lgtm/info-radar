import asyncio
from datetime import UTC, datetime, time
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from app.config import settings
from app.db import RadarRepository
from app.models import ItemOut, SourceOut, SourceType
from app.services.pipeline import FetchRunResult, run_fetch
from app.services.scorer import analyze_item, score_and_summarize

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
    is_read: bool | None = None
    is_starred: bool | None = None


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
    top_items: list[ItemOut]


@router.get("/health")
def health() -> dict:
    return {"status": "ok", "version": "0.1.0"}


@router.get("/sources", response_model=list[SourceOut])
def list_sources(repo: Repository):
    return repo.list_sources()


@router.post("/sources", status_code=201, response_model=SourceOut)
def create_source(body: SourceCreate, repo: Repository):
    return repo.create_source(body.name, body.type, body.config, body.enabled, body.category)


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
    source_id: int | None = None,
    category: str | None = None,
    min_score: Annotated[int, Query(ge=0, le=10)] = 0,
    is_read: bool | None = None,
    is_starred: bool | None = None,
    since: AwareDatetime | None = None,
    q: str | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    items, total = repo.list_items(
        source_id=source_id,
        category=category,
        min_score=min_score,
        is_read=is_read,
        is_starred=is_starred,
        since=since.astimezone(UTC).isoformat() if since else None,
        q=q,
        limit=limit,
        offset=offset,
    )
    return ItemPage(items=items, total=total)


class AnalyzeRequest(BaseModel):
    force: bool = False


class ResummarizeRequest(BaseModel):
    limit: int = Field(default=15, ge=1, le=50)
    min_score: int = Field(default=7, ge=0, le=10)
    category: str | None = None


@router.post("/items/resummarize")
async def resummarize(repo: Repository, body: ResummarizeRequest | None = None):
    body = body or ResummarizeRequest()
    items, _ = repo.list_items(category=body.category, min_score=body.min_score,
                               limit=body.limit, score_order=True)
    semaphore = asyncio.Semaphore(3)
    keywords = [word.strip() for word in settings.interest_keywords.split(",") if word.strip()]

    async def process(item):
        try:
            async with semaphore:
                result = await score_and_summarize(item.title, item.raw_content, keywords)
            return repo.update_item_scoring(item.id, result.score, result.summary, result.tags) is not None
        except Exception:  # noqa: BLE001 - count failures independently per item
            return False

    results = await asyncio.gather(*(process(item) for item in items))
    return {"updated": sum(results), "failed": len(results) - sum(results)}


@router.post("/items/{item_id}/analyze", response_model=ItemOut)
async def analyze(item_id: int, repo: Repository, body: AnalyzeRequest | None = None):
    item = repo.get_item(item_id)
    if item is None:
        raise HTTPException(404, "Item not found")
    if item.deep_analysis.strip() and not (body and body.force):
        return item
    analysis = await analyze_item(item.title, item.raw_content, item.url)
    updated = repo.update_item_analysis(item_id, analysis)
    if updated is None:
        raise HTTPException(404, "Item not found")
    return updated


@router.patch("/items/{item_id}", response_model=ItemOut)
def update_item(item_id: int, body: ItemPatch, repo: Repository):
    item = repo.update_item_flags(item_id, **body.model_dump(exclude_unset=True))
    if item is None:
        raise HTTPException(404, "Item not found")
    return item


@router.post("/fetch/run", response_model=FetchRunResult)
async def fetch_run(repo: Repository, body: FetchRequest | None = None):
    source_id = body.source_id if body else None
    if source_id is not None and repo.get_source(source_id) is None:
        raise HTTPException(404, "Source not found")
    return await run_fetch(repo, source_id)


@router.get("/digest/today", response_model=DigestToday)
def digest_today(repo: Repository):
    # Convert naive local midnight separately so DST uses midnight's UTC offset.
    today = datetime.now().date()
    midnight = datetime.combine(today, time.min).astimezone(UTC)
    since_utc = midnight.isoformat().replace("+00:00", "Z")
    return repo.get_today_digest(since_utc, today.isoformat(), min_score=7, top_limit=20)
