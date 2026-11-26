"""Single-process fetch pipeline with bounded network work and short DB calls."""

import asyncio
import logging
from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.collectors.base import CANONICAL_URL_VERSION, canonicalize_url
from app.collectors.registry import get_collector
from app.config import settings
from app.db import RadarRepository
from app.models import CollectedItem, ItemCreate, SourceOut
from app.services.scorer import ScoreResult, build_score_cache_key, score_and_summarize

SOURCE_TIMEOUT = 30.0
BATCH_TIMEOUT = 90.0
SOURCE_CONCURRENCY = 5
SCORE_CHUNK_SIZE = 5
_fetch_lock = asyncio.Lock()
logger = logging.getLogger(__name__)


class FetchError(BaseModel):
    source_id: int
    error: str


class FetchRunResult(BaseModel):
    status: Literal["completed", "already_running"] = "completed"
    sources_processed: int = 0
    new_items: int = 0
    errors: list[FetchError] = Field(default_factory=list)


async def run_fetch(repo: RadarRepository, source_id: int | None = None) -> FetchRunResult:
    # There is no await between the check and acquire on this single event loop.
    if _fetch_lock.locked():
        return FetchRunResult(status="already_running")
    async with _fetch_lock:
        result = FetchRunResult()
        topic_profile_hash = await asyncio.to_thread(repo.get_topic_profile_fingerprint)
        sources = await asyncio.to_thread(repo.list_sources, enabled_only=True)
        if source_id is not None:
            sources = [source for source in sources if source.id == source_id]
        else:
            now = datetime.now(UTC)
            sources = [source for source in sources if not source.next_retry_at or
                       datetime.fromisoformat(source.next_retry_at).replace(tzinfo=UTC) <= now]
        keywords = [word.strip() for word in settings.interest_keywords.split(",") if word.strip()]
        source_slots = asyncio.Semaphore(SOURCE_CONCURRENCY)
        scoring_slots = asyncio.Semaphore(3)
        pending = {source.id: source for source in sources}
        inflight_scores: dict[str, asyncio.Task[ScoreResult]] = {}
        expected_mode = "llm" if settings.llm_api_key.strip() else "rule"

        async def resolve_score(cache_key: str, item: CollectedItem) -> ScoreResult:
            cached = await asyncio.to_thread(repo.find_cached_scoring, cache_key, expected_mode)
            if cached is not None:
                return ScoreResult(**cached, mode=cached["score_mode"])
            async with scoring_slots:
                return await score_and_summarize(item.title, item.raw_content, keywords)

        async def prepare(source: SourceOut, item: CollectedItem, fetched_at: str) -> ItemCreate:
            canonical_url = canonicalize_url(item.url)
            cache_key = build_score_cache_key(
                canonical_url, item.title, item.raw_content, keywords,
                model=settings.llm_model, expected_mode=expected_mode,
                topic_profile_hash=topic_profile_hash,
            )
            if cache_key not in inflight_scores:
                inflight_scores[cache_key] = asyncio.create_task(resolve_score(cache_key, item))
            score = await asyncio.shield(inflight_scores[cache_key])
            return ItemCreate(
                canonical_url=canonical_url, canonical_url_version=CANONICAL_URL_VERSION,
                score_cache_key=cache_key, score_mode=score.mode,
                source_id=source.id,
                **item.model_dump(),
                **score.model_dump(exclude={"mode"}),
                fetched_at=fetched_at,
            )

        async def record_error(source: SourceOut, message: str) -> None:
            result.errors.append(FetchError(source_id=source.id, error=message))
            await asyncio.to_thread(
                repo.update_source_fetch_status, source.id, datetime.now(UTC).isoformat(), message,
            )

        async def process(source: SourceOut) -> None:
            try:
                async with source_slots:
                    collector = get_collector(source.type)
                    items = await asyncio.wait_for(collector.fetch(source.config), SOURCE_TIMEOUT)
                    fetched_at = datetime.now(UTC).isoformat()
                    unique_items = {}
                    for item in items:
                        unique_items.setdefault(item.fingerprint, item)
                    existing = await asyncio.to_thread(
                        repo.get_existing_fingerprints, source.id, list(unique_items),
                    )
                    fresh_items = [
                        item for fingerprint, item in unique_items.items()
                        if fingerprint not in existing
                    ]
                    source_new_items = 0
                    for start in range(0, len(fresh_items), SCORE_CHUNK_SIZE):
                        # Drain sibling tasks on failure; persist each completed chunk immediately.
                        async with asyncio.TaskGroup() as group:
                            tasks = [
                                group.create_task(prepare(source, item, fetched_at))
                                for item in fresh_items[start:start + SCORE_CHUNK_SIZE]
                            ]
                        inserted = await asyncio.to_thread(
                            repo.insert_items, [task.result() for task in tasks],
                        )
                        result.new_items += inserted
                        source_new_items += inserted
                    await asyncio.to_thread(
                        repo.update_source_fetch_status,
                        source.id, fetched_at, new_items_count=source_new_items,
                    )
            except TimeoutError:
                pending.pop(source.id, None)
                result.sources_processed += 1
                await record_error(source, f"Source fetch timeout ({SOURCE_TIMEOUT:g}s)")
                return
            except Exception as error:
                pending.pop(source.id, None)
                result.sources_processed += 1
                logger.exception("Fetch failed for source %s", source.id)
                await record_error(source, str(error) or type(error).__name__)
                return
            pending.pop(source.id, None)
            result.sources_processed += 1

        async def batch() -> None:
            async with asyncio.TaskGroup() as group:
                for source in sources:
                    group.create_task(process(source))

        try:
            await asyncio.wait_for(batch(), BATCH_TIMEOUT)
        except TimeoutError:
            for source in pending.values():
                await record_error(source, f"Batch timeout ({BATCH_TIMEOUT:g}s)")
                result.sources_processed += 1
        finally:
            for task in inflight_scores.values():
                if not task.done():
                    task.cancel()
            await asyncio.gather(*inflight_scores.values(), return_exceptions=True)
        return result
