import asyncio
import json
import sqlite3
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.db import RadarRepository
from app.models import CollectedItem, ItemCreate


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    monkeypatch.setattr(settings, "llm_api_key", "")
    monkeypatch.setattr(settings, "interest_keywords", "Python,AI")

    async def blocked(*args, **kwargs):
        raise AssertionError("Unexpected network request")

    monkeypatch.setattr(httpx.AsyncClient, "send", blocked)


@pytest.fixture
def repo(tmp_path):
    repository = RadarRepository(tmp_path / "radar.db")
    repository.init_db(seed_defaults=False)
    return repository


@pytest.fixture
def client(repo):
    from app.main import create_app

    with TestClient(create_app(repo, seed_defaults=False)) as instance:
        yield instance


def test_health_cors_and_source_lifecycle(client):
    assert client.get("/api/health").json() == {"status": "ok", "version": "0.1.0"}
    response = client.options(
        "/api/sources",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert client.get("/api/sources").json() == []
    response = client.post("/api/sources", json={"name": "RSS", "type": "rss", "config": {}})
    assert response.status_code == 201
    source = response.json()
    assert set(source) == {
        "id",
        "name",
        "type",
        "config",
        "enabled",
        "last_fetched_at",
        "last_error",
        "created_at",
        "category",
    }
    assert source["enabled"] is True
    assert source["last_error"] is source["last_fetched_at"] is None
    path = f"/api/sources/{source['id']}"
    changed = client.patch(path, json={"name": "New", "enabled": False, "config": {"x": 1}})
    assert changed.status_code == 200
    assert changed.json()["config"] == {"x": 1}
    assert changed.json()["enabled"] is False
    assert client.get("/api/sources").json() == [changed.json()]
    assert client.patch(path, json={}).json() == changed.json()
    assert client.delete(path).json() == {"deleted": True}
    assert client.delete(path).status_code == 404
    assert client.patch(path, json={"name": "Missing"}).status_code == 404


def test_items_contract_filters_flags_and_cascade(client, repo):
    source = repo.create_source("RSS", "rss", {})
    other = repo.create_source("Other", "hackernews", {})
    for index, (sid, score, fetched, summary) in enumerate(
        [
            (source.id, 10, "2026-11-23T23:59:59Z", ""),
            (source.id, 8, "2026-11-24T00:00:00Z", "needle"),
            (other.id, 8, "2026-11-24T00:00:00Z", ""),
            (source.id, 4, "2026-11-24T01:00:00Z", ""),
        ]
    ):
        repo.insert_items(
            [
                ItemCreate(
                    source_id=sid,
                    fingerprint=str(index),
                    title=f"Title {index}",
                    url="",
                    score=score,
                    fetched_at=fetched,
                    summary=summary,
                )
            ]
        )
    response = client.get("/api/items").json()
    assert response["total"] == 4
    assert [item["title"] for item in response["items"]] == [
        "Title 0",
        "Title 2",
        "Title 1",
        "Title 3",
    ]
    item = response["items"][0]
    assert set(item) == {
        "id",
        "source_id",
        "source_name",
        "source_type",
        "source_category",
        "deep_analysis",
        "title",
        "url",
        "summary",
        "score",
        "tags",
        "published_at",
        "fetched_at",
        "is_read",
        "is_starred",
    }
    assert item["summary"] == "" and item["tags"] == [] and item["published_at"] is None
    assert item["is_read"] is item["is_starred"] is False
    assert client.get("/api/items", params={"since": "2026-11-24T00:00:00Z"}).json()["total"] == 3
    assert (
        client.get("/api/items", params={"since": "2026-11-24T08:00:00+08:00"}).json()["total"] == 3
    )
    for params, count in [
        ({"source_id": source.id}, 3),
        ({"min_score": 8}, 3),
        ({"q": "needle"}, 1),
        ({"q": "Title 2"}, 1),
    ]:
        assert client.get("/api/items", params=params).json()["total"] == count
    page = client.get("/api/items", params={"limit": 1, "offset": 1}).json()
    assert page["total"] == 4 and page["items"][0]["title"] == "Title 2"
    path = f"/api/items/{item['id']}"
    changed = client.patch(path, json={"is_read": True, "is_starred": True}).json()
    assert changed["is_read"] is changed["is_starred"] is True
    assert (
        client.get("/api/items", params={"is_read": True, "is_starred": True}).json()["total"] == 1
    )
    assert client.get("/api/items", params={"is_read": False}).json()["total"] == 3
    assert client.patch(path, json={"is_read": False}).json()["is_starred"] is True
    assert client.patch("/api/items/9999", json={"is_read": True}).status_code == 404
    assert client.delete(f"/api/sources/{source.id}").status_code == 200
    assert client.get("/api/items").json()["total"] == 1


@pytest.mark.parametrize(
    "method,path,kwargs",
    [
        ("post", "/api/sources", {"json": {"name": "x", "type": "bad", "config": {}}}),
        ("patch", "/api/sources/1", {"json": {"enabled": None}}),
        ("patch", "/api/items/1", {"json": {"is_read": None}}),
        ("get", "/api/items", {"params": {"since": "bad"}}),
        ("get", "/api/items", {"params": {"since": "2026-11-24T00:00:00"}}),
        ("get", "/api/items", {"params": {"limit": 201}}),
        ("get", "/api/items", {"params": {"offset": -1}}),
    ],
)
def test_invalid_requests(client, method, path, kwargs):
    assert getattr(client, method)(path, **kwargs).status_code == 422


def test_digest_local_day_and_cap(client, repo):
    source = repo.create_source("RSS", "rss", {})
    midnight = datetime.combine(datetime.now().date(), datetime.min.time()).astimezone(UTC)
    for index in range(24):
        repo.insert_items(
            [
                ItemCreate(
                    source_id=source.id,
                    fingerprint=str(index),
                    title=str(index),
                    url="",
                    score=6 if index == 0 else 7,
                    fetched_at=(
                        midnight - timedelta(seconds=1) if index == 1 else midnight
                    ).isoformat(),
                )
            ]
        )
    digest = client.get("/api/digest/today").json()
    assert digest["date"] == datetime.now().date().isoformat()
    assert datetime.fromisoformat(digest["since_utc"]) == midnight
    assert digest["total_today"] == 23 and digest["high_score_count"] == 22
    assert len(digest["top_items"]) == 20
    assert client.get("/api/items", params={"since": digest["since_utc"]}).json()["total"] == 23


def install_collector(monkeypatch, fetch):
    from app.services import pipeline

    collector = type("Collector", (), {"fetch": staticmethod(fetch)})()
    monkeypatch.setattr(pipeline, "get_collector", lambda kind: collector)


def test_fetch_api_isolation_dedup_and_selection(client, repo, monkeypatch):
    bad = repo.create_source("Bad", "rss", {"bad": True})
    good = repo.create_source("Good", "rss", {})
    disabled = repo.create_source("Off", "rss", {}, False)

    async def fetch(config):
        if config.get("bad"):
            raise ValueError("broken feed")
        return [CollectedItem(fingerprint="one", title="Python AI", url="")]

    install_collector(monkeypatch, fetch)
    result = client.post("/api/fetch/run").json()
    assert result == {
        "status": "completed",
        "sources_processed": 2,
        "new_items": 1,
        "errors": [{"source_id": bad.id, "error": "broken feed"}],
    }
    assert repo.get_source(bad.id).last_error == "broken feed"
    assert repo.get_source(good.id).last_error is None
    assert repo.get_source(disabled.id).last_fetched_at is None
    assert client.post("/api/fetch/run", json={"source_id": good.id}).json()["new_items"] == 0
    assert client.post("/api/fetch/run", json={}).json()["sources_processed"] == 2
    assert client.post("/api/fetch/run", json={"source_id": 9999}).status_code == 404
    assert (
        client.post("/api/fetch/run", json={"source_id": disabled.id}).json()["sources_processed"]
        == 0
    )
    from app.services import pipeline

    async def locked_request():
        async with pipeline._fetch_lock:
            return client.post("/api/fetch/run").json()

    assert asyncio.run(locked_request()) == {
        "status": "already_running",
        "sources_processed": 0,
        "new_items": 0,
        "errors": [],
    }


async def test_nonblocking_reentry_and_cancellation(repo, monkeypatch):
    from app.services import pipeline

    repo.create_source("RSS", "rss", {})
    started = asyncio.Event()

    async def fetch(config):
        started.set()
        await asyncio.Event().wait()

    install_collector(monkeypatch, fetch)
    task = asyncio.create_task(pipeline.run_fetch(repo))
    await started.wait()
    result = await asyncio.wait_for(pipeline.run_fetch(repo), timeout=0.1)
    assert result.status == "already_running"
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert not pipeline._fetch_lock.locked()


@pytest.mark.parametrize("batch", [False, True])
async def test_timeouts_keep_other_sources_and_release_lock(repo, monkeypatch, batch):
    from app.services import pipeline

    slow = repo.create_source("Slow", "rss", {"slow": True})
    repo.create_source("Good", "rss", {})

    async def fetch(config):
        if config.get("slow"):
            await asyncio.Event().wait()
        return [CollectedItem(fingerprint="x", title="Python", url="")]

    install_collector(monkeypatch, fetch)
    monkeypatch.setattr(pipeline, "SOURCE_TIMEOUT", 1 if batch else 0.02)
    monkeypatch.setattr(pipeline, "BATCH_TIMEOUT", 0.04 if batch else 1)
    result = await pipeline.run_fetch(repo)
    assert result.status == "completed" and result.new_items == 1
    assert result.sources_processed == 2
    assert result.errors[0].source_id == slow.id
    assert "timeout" in result.errors[0].error.lower()
    assert repo.get_source(slow.id).last_error == result.errors[0].error
    assert not pipeline._fetch_lock.locked()


async def test_scoring_concurrency_and_no_write_transaction(repo, monkeypatch):
    from app.services import pipeline
    from app.services.scorer import ScoreResult

    repo.create_source("RSS", "rss", {})
    active = peak = 0

    async def fetch(config):
        return [CollectedItem(fingerprint=str(i), title="Python", url="") for i in range(8)]

    async def score(*args):
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        with sqlite3.connect(repo.db_path, timeout=0) as connection:
            connection.execute("BEGIN IMMEDIATE")
        await asyncio.sleep(0.001)
        active -= 1
        return ScoreResult(score=8, summary="summary", tags=["Python"])

    install_collector(monkeypatch, fetch)
    monkeypatch.setattr(pipeline, "score_and_summarize", score)
    result = await pipeline.run_fetch(repo)
    assert result.new_items == 8 and peak == 3 and result.errors == []


async def test_keyword_fallback(monkeypatch):
    from app.services.scorer import score_and_summarize

    matched = await score_and_summarize("PYTHON AI", "body", ["Python", "AI", "Python", ""])
    assert 4 <= matched.score <= 10
    assert matched.tags == ["Python", "AI"] and matched.summary
    empty = await score_and_summarize("", "", ["Python"])
    assert empty.score == 4 and empty.tags == [] and empty.summary == ""


async def test_llm_timeout_falls_back(monkeypatch):
    from app.services.scorer import score_and_summarize

    monkeypatch.setattr(settings, "llm_api_key", "test-key")
    monkeypatch.setattr(
        httpx.AsyncClient, "post", AsyncMock(side_effect=httpx.ReadTimeout("slow LLM"))
    )
    result = await score_and_summarize("Python", "body", ["Python"])
    assert result.score == 6 and result.tags == ["Python"] and result.summary == "body"


async def test_batch_timeout_drains_scoring_and_allows_next_run(repo, monkeypatch):
    from app.services import pipeline
    from app.services.scorer import ScoreResult

    source = repo.create_source("RSS", "rss", {})
    active = 0

    async def fetch(config):
        return [CollectedItem(fingerprint=str(i), title="Python", url="") for i in range(6)]

    async def slow_score(*args):
        nonlocal active
        active += 1
        try:
            await asyncio.Event().wait()
        finally:
            active -= 1

    install_collector(monkeypatch, fetch)
    monkeypatch.setattr(pipeline, "score_and_summarize", slow_score)
    monkeypatch.setattr(pipeline, "BATCH_TIMEOUT", 0.03)
    result = await pipeline.run_fetch(repo)
    assert result.new_items == 0 and active == 0
    assert "Batch timeout" in repo.get_source(source.id).last_error
    monkeypatch.setattr(
        pipeline,
        "score_and_summarize",
        AsyncMock(return_value=ScoreResult(score=6, summary="body", tags=["Python"])),
    )
    monkeypatch.setattr(pipeline, "BATCH_TIMEOUT", 1)
    retry = await pipeline.run_fetch(repo)
    assert retry.new_items == 6 and retry.errors == []
    assert repo.get_source(source.id).last_error is None


@pytest.mark.parametrize(
    "content,status",
    [
        ('{"score":9,"summary":"中文摘要","tags":["AI"]}', 200),
        ("bad json", 200),
        ('{"score":11,"summary":null,"tags":[]}', 200),
        ("{}", 503),
    ],
)
async def test_llm_json_and_fallback(monkeypatch, content, status):
    from app.services import scorer

    monkeypatch.setattr(settings, "llm_api_key", "test-key")
    monkeypatch.setattr(settings, "llm_base_url", "https://llm.test/v1/")
    original = httpx.AsyncClient

    async def handler(request):
        assert str(request.url) == "https://llm.test/v1/chat/completions"
        assert request.headers["Authorization"] == "Bearer test-key"
        assert json.loads(request.content)["model"] == settings.llm_model
        return httpx.Response(status, json={"choices": [{"message": {"content": content}}]})

    def mock_client(**kwargs):
        assert kwargs["timeout"] == 20.0
        instance = original(**kwargs, transport=httpx.MockTransport(handler))
        instance.send = HTTP_SEND.__get__(instance)
        return instance

    monkeypatch.setattr(scorer.httpx, "AsyncClient", mock_client)
    result = await scorer.score_and_summarize("Python", "body", ["Python"])
    if status == 200 and content.startswith('{"score":9'):
        assert result.score == 9 and result.summary == "中文摘要" and result.tags == ["AI"]
    else:
        assert result.tags == ["Python"] and 4 <= result.score <= 10 and result.summary


HTTP_SEND = httpx.AsyncClient.send


async def test_scheduler_interval_and_single_instance(repo, monkeypatch):
    from app.services import scheduler

    run = AsyncMock()
    monkeypatch.setattr(scheduler, "run_fetch", run)
    instance = scheduler.create_scheduler(repo)
    job = instance.get_job("fetch")
    assert job.max_instances == 1
    assert job.trigger.interval.total_seconds() == settings.fetch_interval_minutes * 60
    await job.func(*job.args, **job.kwargs)
    run.assert_awaited_once_with(repo)


def test_lifespan_scheduler_stops(repo):
    from app.main import create_app

    app = create_app(repo, seed_defaults=False)
    with TestClient(app):
        assert app.state.scheduler.running
    assert not app.state.scheduler.running


def test_category_analysis_and_resummarize(client, repo, monkeypatch):
    from app.services.scorer import ScoreResult

    first = repo.create_source("One", "rss", {}, category="AI")
    second = repo.create_source("Two", "rss", {}, category="Other")
    repo.insert_items([
        ItemCreate(source_id=first.id, fingerprint="a", title="A", url="https://a", raw_content="body", score=8),
        ItemCreate(source_id=second.id, fingerprint="b", title="B", url="https://b", score=9),
    ])
    items = client.get("/api/items", params={"category": "AI"}).json()
    assert items["total"] == 1
    item_id = items["items"][0]["id"]
    analyze = AsyncMock(side_effect=["????", "????"])
    monkeypatch.setattr("app.api.routes.analyze_item", analyze)
    path = f"/api/items/{item_id}/analyze"
    assert client.post(path).json()["deep_analysis"] == "????"
    assert client.post(path).json()["deep_analysis"] == "????"
    assert analyze.await_count == 1
    assert client.post(path, json={"force": True}).json()["deep_analysis"] == "????"
    assert client.post("/api/items/99999/analyze").status_code == 404
    score = AsyncMock(return_value=ScoreResult(score=10, summary="????", tags=["AI"]))
    monkeypatch.setattr("app.api.routes.score_and_summarize", score)
    assert client.post("/api/items/resummarize", json={"category": "AI"}).json() == {"updated": 1, "failed": 0}
    assert score.await_args.args[:2] == ("A", "body")
    assert repo.get_item(item_id).summary == "????"
