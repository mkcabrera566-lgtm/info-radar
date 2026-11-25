import asyncio
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import httpx
import pytest

from app.collectors.base import canonicalize_url
from app.config import settings
from app.db import RadarRepository
from app.models import CollectedItem
from app.services import pipeline, scorer
from app.services.scorer import build_score_cache_key


async def test_failure_backoff_and_manual_recovery(setup_pipeline, monkeypatch):
    repo, _, _ = setup_pipeline
    monkeypatch.setattr(settings, "llm_api_key", "")
    source = repo.create_source("恢复测试", "rss", {"url": "https://example.test/a"})
    success_at = datetime.now(UTC).isoformat()
    repo.update_source_fetch_status(source.id, success_at)
    monkeypatch.setattr(pipeline, "get_collector", lambda _: type(
        "Collector", (), {"fetch": AsyncMock(side_effect=RuntimeError("离线失败"))})())
    result = await pipeline.run_fetch(repo, source.id)
    failed = repo.get_source(source.id)
    assert len(result.errors) == 1
    assert datetime.fromisoformat(failed.last_success_at) == datetime.fromisoformat(success_at)
    assert failed.consecutive_failures == 1 and failed.health_status == "error"
    assert datetime.fromisoformat(failed.next_retry_at) - datetime.fromisoformat(
        failed.last_fetched_at) == timedelta(minutes=15)
    assert (await pipeline.run_fetch(repo)).sources_processed == 0
    monkeypatch.setattr(pipeline, "get_collector", lambda _: type(
        "Collector", (), {"fetch": AsyncMock(return_value=[CollectedItem(
            fingerprint="new", title="AI", url="https://example.test/new")])})())
    result = await pipeline.run_fetch(repo, source.id)
    recovered = repo.get_source(source.id)
    assert result.sources_processed == result.new_items == 1
    assert recovered.consecutive_failures == 0 and recovered.next_retry_at is None
    assert recovered.health_status == "healthy"
    assert recovered.last_new_items_at == recovered.last_success_at
    assert (await pipeline.run_fetch(repo, source.id)).new_items == 0
    assert repo.get_source(source.id).last_new_items_at == recovered.last_new_items_at


async def test_expired_backoff_is_automatically_retried(setup_pipeline):
    repo, _, _ = setup_pipeline
    source = repo.create_source("到期恢复", "rss", {"url": "https://example.test/a"})
    repo.update_source_fetch_status(source.id,
                                    (datetime.now(UTC) - timedelta(hours=1)).isoformat(), "失败")
    result = await pipeline.run_fetch(repo)
    assert result.sources_processed == result.new_items == 1
    assert repo.get_source(source.id).health_status == "healthy"


@pytest.fixture
def setup_pipeline(tmp_path, monkeypatch):
    repo = RadarRepository(tmp_path / "pipeline.db")
    repo.init_db(seed_defaults=False)
    monkeypatch.setattr(settings, "llm_api_key", "test-key")
    monkeypatch.setattr(settings, "interest_keywords", "Python,AI")
    calls = []
    fail = [False]

    async def send(client, request, **kwargs):
        calls.append(request)
        await asyncio.sleep(0.01)
        if fail[0]:
            raise httpx.ReadTimeout("mock timeout", request=request)
        return httpx.Response(200, request=request, json={"choices": [{"message": {
            "content": '{"score":9,"summary":"中文摘要","tags":["AI"]}'}}]})

    async def fetch(config):
        return [CollectedItem(fingerprint="same", title="Python AI", url=config["url"],
                              raw_content=config.get("body", "正文"))]

    monkeypatch.setattr(httpx.AsyncClient, "send", send)
    monkeypatch.setattr(pipeline, "get_collector", lambda _: type(
        "Collector", (), {"fetch": staticmethod(fetch)})())
    return repo, calls, fail


async def test_shared_inflight_and_persisted_cache_copy_only_scoring(setup_pipeline):
    repo, calls, _ = setup_pipeline
    first = repo.create_source("RSS", "rss", {"url": "https://EXAMPLE.test/a/?utm_source=rss"})
    repo.create_source("HN", "hackernews", {"url": "https://example.test/a#top"})
    result = await pipeline.run_fetch(repo)
    assert result.new_items == 2 and result.errors == [] and len(calls) == 1
    items, total = repo.list_items(dedup=False)
    assert total == 2 and all(item.score == 9 and item.summary == "中文摘要" and
                             item.tags == ["AI"] for item in items)
    original = items[0]
    repo.update_item_flags(original.id, is_read=True, is_starred=True, is_dismissed=True)
    repo.update_item_full_content(original.id, "独立全文")
    repo.update_item_analysis(original.id, "独立解读")
    third = repo.create_source("新来源", "rss", {"url": first.config["url"]})
    result = await pipeline.run_fetch(repo, third.id)
    assert result.new_items == 1 and len(calls) == 1
    copied = repo.list_items(source_id=third.id)[0][0]
    assert copied.score == 9 and copied.summary == "中文摘要" and copied.tags == ["AI"]
    assert not copied.is_read and not copied.is_starred and not copied.is_dismissed
    assert copied.full_content == copied.deep_analysis == ""
    assert repo.find_cached_scoring("", "llm") is None


async def test_different_content_and_interest_changes_invalidate_cache(setup_pipeline, monkeypatch):
    repo, calls, _ = setup_pipeline
    repo.create_source("HN", "hackernews", {"url": "https://example.test/a", "body": ""})
    repo.create_source("RSS", "rss", {"url": "https://example.test/a/", "body": "完整正文"})
    assert (await pipeline.run_fetch(repo)).new_items == 2
    assert len(calls) == 2
    monkeypatch.setattr(settings, "interest_keywords", "Rust")
    source = repo.create_source("新兴趣", "rss", {"url": "https://example.test/a", "body": ""})
    assert (await pipeline.run_fetch(repo, source.id)).new_items == 1
    assert len(calls) == 3


async def test_fallback_cannot_poison_llm_cache(setup_pipeline):
    repo, calls, fail = setup_pipeline
    url = "https://example.test/a"
    repo.create_source("失败来源", "rss", {"url": url})
    fail[0] = True
    assert (await pipeline.run_fetch(repo)).new_items == 1
    key = build_score_cache_key(canonicalize_url(url), "Python AI", "正文", ["Python", "AI"],
                                model=settings.llm_model, expected_mode="llm")
    assert repo.find_cached_scoring(key, "llm") is None
    assert repo.find_cached_scoring(key, "rule")["score_mode"] == "rule"
    fail[0] = False
    source = repo.create_source("恢复来源", "rss", {"url": url})
    assert (await pipeline.run_fetch(repo, source.id)).new_items == 1
    assert len(calls) == 2 and repo.find_cached_scoring(key, "llm")["score"] == 9


async def test_rule_cache_and_generation_mode_are_separate(setup_pipeline, monkeypatch):
    repo, calls, _ = setup_pipeline
    monkeypatch.setattr(settings, "llm_api_key", "")
    repo.create_source("规则源", "rss", {"url": "https://example.test/a"})
    assert (await pipeline.run_fetch(repo)).new_items == 1
    assert calls == []
    source = repo.create_source("规则复用", "rss", {"url": "https://example.test/a/"})
    scoring = AsyncMock(wraps=scorer.score_and_summarize)
    monkeypatch.setattr(pipeline, "score_and_summarize", scoring)
    assert (await pipeline.run_fetch(repo, source.id)).new_items == 1
    scoring.assert_not_awaited()
    monkeypatch.setattr(settings, "llm_api_key", "test")
    source = repo.create_source("LLM源", "rss", {"url": "https://example.test/a"})
    assert (await pipeline.run_fetch(repo, source.id)).new_items == 1
    assert len(calls) == 1


def test_cache_key_is_versioned_and_deterministic(monkeypatch):
    def key(**changes):
        args = {"canonical_url": "https://example.test/a", "title": " 标题 ", "raw_content": " 正文 ",
                "keywords": ["AI", "Python", "ai", ""], "model": "model-a", "expected_mode": "llm"}
        return build_score_cache_key(**(args | changes))

    original = key()
    assert original == key(title="标题", raw_content="正文", keywords=["python", " ai "])
    for change in [{"canonical_url": "https://example.test/b"}, {"title": "新标题"},
                   {"raw_content": "新正文"}, {"keywords": ["Rust"]}, {"model": "model-b"},
                   {"expected_mode": "rule"}]:
        assert key(**change) != original
    assert key(expected_mode="rule", model="a") == key(expected_mode="rule", model="b")
    monkeypatch.setattr(scorer, "SCORE_PROMPT_VERSION", "v2")
    assert key() != original
    monkeypatch.setattr(scorer, "SCORE_PROMPT_VERSION", "v1")
    monkeypatch.setattr(scorer, "CANONICAL_URL_VERSION", 2)
    assert key() != original
