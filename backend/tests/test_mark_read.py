"""Offline acceptance tests for bulk reading across the complete filter scope."""

import httpx
import pytest
from fastapi.testclient import TestClient

from app.db import RadarRepository
from app.main import create_app
from app.models import ItemCreate


@pytest.fixture
def repo(tmp_path):
    repository = RadarRepository(tmp_path / "mark-read.db")
    repository.init_db(seed_defaults=False)
    return repository


@pytest.fixture
def client(repo, monkeypatch):
    async def blocked(*args, **kwargs):
        raise AssertionError("Unexpected network request")

    monkeypatch.setattr(httpx.AsyncClient, "send", blocked)
    app = create_app(repo, seed_defaults=False)
    app.state.repo = repo
    # No lifespan: these route tests do not start the collection scheduler.
    instance = TestClient(app)
    try:
        yield instance
    finally:
        instance.close()


def add(repo, source, key, **fields):
    repo.insert_items([ItemCreate(source_id=source.id, fingerprint=key,
                                 title=fields.pop("title", key),
                                 url=f"https://example.test/{key}", **fields)])
    return repo.list_items(source_id=source.id, dedup=False)[0][0]


def test_ids_and_empty_scope_are_idempotent(client, repo):
    source = repo.create_source("测试源", "rss", {})
    first = add(repo, source, "first")
    second = add(repo, source, "second")
    body = {"item_ids": [first.id, first.id, 99999], "topic_id": 99999}
    assert client.post("/api/items/mark-read", json={"item_ids": []}).json() == {"updated": 0}
    assert client.post("/api/items/mark-read", json=body).json() == {"updated": 1}
    assert client.post("/api/items/mark-read", json=body).json() == {"updated": 0}
    assert repo.get_item(first.id).is_read
    assert not repo.get_item(second.id).is_read


@pytest.mark.parametrize("field", ["source_id", "category", "tag", "min_score", "since", "q"])
def test_each_filter_limits_updates(client, repo, field):
    source = repo.create_source("科技源", "rss", {}, category="科技")
    other = repo.create_source("其他源", "rss", {}, category="其他")
    wanted = add(repo, source, "wanted", title="中文效率阅读", score=9, tags=["AI"],
                 fetched_at="2026-01-03T00:00:00Z")
    excluded = add(repo, other, "excluded", score=2, tags=["Other"],
                   fetched_at="2026-01-01T00:00:00Z")
    values = {"source_id": source.id, "category": "科技", "tag": " ai ",
              "min_score": 7, "since": "2026-01-02T08:00:00+08:00", "q": "效率"}
    body = {field: values[field]}
    assert client.post("/api/items/mark-read", json=body).json() == {"updated": 1}
    assert repo.get_item(wanted.id).is_read
    assert not repo.get_item(excluded.id).is_read
    assert client.post("/api/items/mark-read", json=body).json() == {"updated": 0}


def test_topic_respects_exclusions_and_missing_topic(client, repo):
    source = repo.create_source("研究源", "rss", {})
    wanted = add(repo, source, "wanted", title="AI 研究")
    excluded = add(repo, source, "excluded", title="AI 广告")
    unrelated = add(repo, source, "unrelated", title="其他新闻")
    topic = repo.create_topic(name="研究", keywords=["AI"], exclude_keywords=["广告"])
    assert client.post("/api/items/mark-read", json={"topic_id": 999}).status_code == 404
    assert client.post("/api/items/mark-read", json={"topic_id": topic.id}).json() == {"updated": 1}
    assert repo.get_item(wanted.id).is_read
    assert not repo.get_item(excluded.id).is_read
    assert not repo.get_item(unrelated.id).is_read


def test_active_only_and_combined_filters(client, repo):
    source = repo.create_source("研究源", "rss", {}, category="科技")
    visible = add(repo, source, "visible", score=8, tags=["AI"])
    hidden = add(repo, source, "hidden", score=8, tags=["AI"])
    muted = add(repo, source, "muted", title="广告", score=8, tags=["AI"])
    repo.update_item_flags(hidden.id, is_dismissed=True)
    repo.create_mute_rule("广告")
    body = {"source_id": source.id, "category": "科技", "tag": "AI", "min_score": 7}
    assert client.post("/api/items/mark-read", json=body).json() == {"updated": 1}
    assert repo.get_item(visible.id).is_read
    assert not repo.get_item(hidden.id).is_read
    assert not repo.get_item(muted.id).is_read


def test_all_pages_duplicates_and_topic_ranking(client, repo):
    source = repo.create_source("大量动态", "rss", {})
    repo.insert_items([ItemCreate(source_id=source.id, fingerprint=str(index), title="AI",
                                 url="https://example.test/shared", score=8)
                       for index in range(245)])
    topic = repo.create_topic(name="研究", keywords=["AI"])
    assert client.post("/api/items/mark-read", json={"topic_id": topic.id}).json() == {"updated": 245}
    assert repo.list_items(is_read=False, dedup=False)[1] == 0


@pytest.mark.parametrize("body", [
    {"item_ids": [0]}, {"item_ids": [-1]}, {"item_ids": list(range(1, 202))},
    {"topic_id": 0}, {"min_score": -1}, {"min_score": 11},
    {"since": "2026-01-01T00:00:00"},
])
def test_invalid_requests(client, body):
    assert client.post("/api/items/mark-read", json=body).status_code == 422
