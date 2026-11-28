import asyncio
import json
import sqlite3
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app.collectors.base import CANONICAL_URL_VERSION, canonicalize_url, make_fingerprint
from app.config import settings
from app.db import RadarRepository
from app.models import CollectedItem, ItemCreate


def test_disabled_source_cannot_be_fetched(client, repo):
    source = repo.create_source("停用源", "rss", {}, enabled=False)
    response = client.post("/api/fetch/run", json={"source_id": source.id})
    assert response.status_code == 400
    assert "已停用" in response.json()["detail"]


def test_topics_and_feedback_api(client, repo):
    created = client.post("/api/topics", json={"name": " 研究 ", "keywords": ["AI"]})
    assert created.status_code == 201
    topic = created.json()
    assert topic["name"] == "研究" and topic["version"] == 1
    assert client.get("/api/topics").json() == [topic]
    assert client.post("/api/topics", json={"name": "研究"}).status_code == 409
    assert client.patch(f"/api/topics/{topic['id']}", json={"question": "长期问题"}).json()["version"] == 2
    assert client.patch("/api/topics/999", json={"name": "不存在"}).status_code == 404
    assert client.get("/api/items?topic_id=999").status_code == 404
    source = repo.create_source("源", "rss", {})
    body = {"scope": "topic", "scope_id": topic["id"], "target_type": "tag",
            "target_value": "Rust", "sentiment": "boost", "reason": "研究需要"}
    response = client.post("/api/feedback-rules", json=body)
    assert response.status_code == 201
    rule = response.json()
    assert client.get(f"/api/feedback-rules?scope=topic&scope_id={topic['id']}").json() == [rule]
    assert client.post("/api/feedback-rules", json={**body, "target_value": " RUST "}).status_code == 409
    assert client.post("/api/feedback-rules", json={**body, "scope_id": 999}).status_code == 404
    for change in [{"scope": "global"}, {"scope_id": None}, {"target_value": " "},
                   {"sentiment": "bad"}, {"reason": "长" * 121},
                   {"target_type": "source", "target_value": "abc"}]:
        assert client.post("/api/feedback-rules", json={**body, **change}).status_code == 422
    assert client.post("/api/feedback-rules", json={**body, "target_type": "source",
                                                       "target_value": "999"}).status_code == 404
    assert client.delete(f"/api/feedback-rules/{rule['id']}").json() == {"deleted": True}
    assert client.delete(f"/api/feedback-rules/{rule['id']}").status_code == 404
    client.post("/api/feedback-rules", json=body)
    assert client.delete(f"/api/topics/{topic['id']}").json() == {"deleted": True}
    assert client.get("/api/feedback-rules").json() == []
    assert client.delete(f"/api/topics/{topic['id']}").status_code == 404
    for payload in [{"name": " "}, {"name": "名" * 61}, {"name": "合法", "keywords": [""]}]:
        assert client.post("/api/topics", json=payload).status_code == 422
    assert source.id > 0


def test_pinned_reader_ranking_context(client, repo):
    source = repo.create_source("源", "rss", {})
    repo.insert_items([ItemCreate(source_id=source.id, fingerprint="pinned", title="AI",
                                 score=5, url="https://pinned/a")])
    item = repo.list_items()[0][0]
    topic = repo.create_topic(name="研究", keywords=["AI"])
    body = {"scope": "topic", "scope_id": topic.id, "target_type": "source",
            "target_value": str(source.id), "sentiment": "boost"}
    rule = client.post("/api/feedback-rules", json=body).json()
    url = f"/api/items/{item.id}?topic_id={topic.id}"
    assert client.get(url).json()["effective_score"] == 9
    assert client.get(f"/api/items/{item.id}").json()["effective_score"] == 5
    client.delete(f"/api/feedback-rules/{rule['id']}")
    assert client.get(url).json()["effective_score"] == 7
    client.patch(f"/api/topics/{topic.id}", json={"keywords": []})
    assert client.get(url).json()["effective_score"] == 5


def test_source_health_migration_and_backoff(tmp_path):
    path = tmp_path / "health.db"
    with sqlite3.connect(path) as connection:
        connection.executescript("""
            CREATE TABLE sources (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
                type TEXT NOT NULL, config_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
                last_fetched_at TEXT, last_error TEXT, created_at TEXT NOT NULL);
            INSERT INTO sources VALUES (1,'成功','rss','{}',1,'2026-01-02T00:00:00Z',
                NULL,'2026-01-01T00:00:00Z');
            INSERT INTO sources VALUES (2,'失败','rss','{}',1,'2026-01-02T00:00:00Z',
                '故障','2026-01-01T00:00:00Z');
        """)
    repository = RadarRepository(path)
    for _ in range(2):
        repository.init_db(seed_defaults=False)
        assert repository.get_source(1).last_success_at == "2026-01-02T00:00:00Z"
        assert repository.get_source(2).consecutive_failures == 1
        assert repository.get_source(2).last_success_at is None
    for index, minutes in enumerate([15, 30, 60, 120, 240, 360, 360], start=1):
        repository.update_source_fetch_status(1, "2026-01-03T00:00:00Z", "失败")
        source = repository.get_source(1)
        assert source.consecutive_failures == index
        assert datetime.fromisoformat(source.next_retry_at) == (
            datetime(2026, 1, 3, tzinfo=UTC) + timedelta(minutes=minutes))
        assert source.last_success_at == "2026-01-02T00:00:00Z"
    assert repository.get_source(1).health_status == "error"
    repository.update_source(1, enabled=False)
    assert repository.get_source(1).health_status == "disabled"


def test_source_health_stale_and_never_fetched(repo):
    source = repo.create_source("健康度", "rss", {})
    assert source.health_status == "never_fetched"
    old = (datetime.now(UTC) - timedelta(days=15)).isoformat()
    repo.update_source_fetch_status(source.id, old, new_items_count=1)
    assert repo.get_source(source.id).health_status == "stale"
    repo.update_source_fetch_status(source.id, datetime.now(UTC).isoformat())
    assert repo.get_source(source.id).health_status == "stale"
    repo.update_source_fetch_status(source.id, datetime.now(UTC).isoformat(), new_items_count=1)
    assert repo.get_source(source.id).health_status == "healthy"


def test_import_export_endpoints_and_idempotence(client, repo):
    sources = [
        {"name": "中文 RSS", "type": "rss", "category": "科技", "enabled": False,
         "config": {"url": "https://example.test/rss"}},
        {"name": "发布", "type": "github_releases", "config": {"repo": "Owner/Repo"}},
        {"name": "热门", "type": "github_trending", "config": {"days": 7, "limit": 15}},
        {"name": "HN", "type": "hackernews", "config": {"limit": 30}},
    ]
    for expected in [{"imported": 4, "skipped": 0, "errors": []},
                     {"imported": 0, "skipped": 4, "errors": []}]:
        response = client.post("/api/sources/import/json", json={"sources": sources})
        assert response.status_code == 200 and response.json() == expected
    exported = client.get("/api/sources/export/json").json()
    assert exported["version"] == 1 and exported["exported_at"]
    assert len(exported["sources"]) == 4
    assert exported["sources"][0] == sources[0]
    assert client.post("/api/sources/import/json", json=exported).json()["skipped"] == 4
    xml = client.get("/api/sources/export/opml")
    assert xml.status_code == 200 and "application/xml" in xml.headers["content-type"]
    assert "info-radar-rss.opml" in xml.headers["content-disposition"]
    assert client.post("/api/sources/import/opml", json={"opml": xml.text}).json() == {
        "imported": 0, "skipped": 1, "errors": []}
    for source in repo.list_sources():
        repo.delete_source(source.id)
    restored = client.post("/api/sources/import/json", json=exported)
    assert restored.json() == {"imported": 4, "skipped": 0, "errors": []}
    assert client.get("/api/sources/export/json").json()["sources"] == exported["sources"]
    for source in repo.list_sources():
        repo.delete_source(source.id)
    assert client.post("/api/sources/import/opml", json={"opml": xml.text}).json()["imported"] == 1
    assert repo.list_sources()[0].category == "科技"
    assert client.post("/api/sources/import/opml", json={"opml": "<bad>"}).status_code == 422


def test_import_reports_invalid_records_and_same_batch_duplicates(client):
    response = client.post("/api/sources/import/json", json={"sources": [
        {"name": "有效", "type": "rss", "config": {"url": "https://EXAMPLE.test/rss/"}},
        {"name": "重复", "type": "rss", "config": {"url": "https://example.test/rss#top"}},
        {"name": "坏链接", "type": "rss", "config": {"url": "file:///bad"}},
        {"name": "坏仓库", "type": "github_releases", "config": {"repo": "bad"}},
        {"name": "坏数字", "type": "hackernews", "config": {"limit": "bad"}},
        {"name": "坏类型", "type": "unknown", "config": {}},
    ]})
    assert response.status_code == 200
    result = response.json()
    assert result["imported"] == result["skipped"] == 1 and len(result["errors"]) == 4


def test_health_stale_without_new_items_and_error_precedence(repo):
    source = repo.create_source("长期空源", "rss", {})
    old = (datetime.now(UTC) - timedelta(days=15)).isoformat()
    with repo._connect() as connection:
        connection.execute("UPDATE sources SET created_at=? WHERE id=?", (old, source.id))
    assert repo.get_source(source.id).health_status == "never_fetched"
    now = datetime.now(UTC).isoformat()
    repo.update_source_fetch_status(source.id, now)
    assert repo.get_source(source.id).health_status == "stale"
    repo.update_source_fetch_status(source.id, now, "")
    assert repo.get_source(source.id).health_status == "error"


def test_opml_import_reports_errors_and_deduplicates_same_batch(client):
    response = client.post("/api/sources/import/opml", json={"opml": '''<opml><body>
      <outline xmlUrl="https://example.test/rss" />
      <outline xmlUrl="https://example.test/rss/?utm_source=opml" />
      <outline xmlUrl="ftp://example.test/rss" />
    </body></opml>'''})
    result = response.json()
    assert response.status_code == 200
    assert result["imported"] == result["skipped"] == 1 and len(result["errors"]) == 1


def test_json_import_preserves_optional_config_and_collector_supported_values(client):
    sources = [
        {"name": "默认热门", "type": "github_trending", "config": {}},
        {"name": "HN 大列表", "type": "hackernews", "config": {"limit": 150}},
    ]
    response = client.post("/api/sources/import/json", json={"sources": sources})
    assert response.json() == {"imported": 2, "skipped": 0, "errors": []}
    exported = client.get("/api/sources/export/json").json()["sources"]
    assert [item["config"] for item in exported] == [{}, {"limit": 150}]


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    from app.services.extractor import ExtractionError

    monkeypatch.setattr("app.api.routes.extract_article_content", AsyncMock(
        side_effect=ExtractionError("离线测试：正文不可用"),
    ))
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


@pytest.mark.parametrize(("url", "expected"), [
    (" HTTPS://User:Pass@EXAMPLE.COM:443/posts/1///?utm_source=a&fbclid=b#top ",
     "https://User:Pass@example.com/posts/1"),
    ("HTTP://EXAMPLE.COM:80", "http://example.com/"),
    ("https://EXAMPLE.COM:8443/?v=2&id=42&ref=main&page=1&tab=code",
     "https://example.com:8443/?id=42&page=1&ref=main&tab=code&v=2"),
    ("http://[2001:DB8::1]:80/", "http://[2001:db8::1]/"),
    (("https://example.com/?z=&a=2&a=1&gclid=x&mc_cid=x&mc_eid=x&spm=x&ref_src=x"
      "&ref_url=x&igshid=x&si=x&UTM_medium=x"), "https://example.com/?a=1&a=2&z="),
    (" mailto:User@EXAMPLE.COM ", "mailto:User@EXAMPLE.COM"),
    ("", ""),
    ("https://example.com:bad/a", "https://example.com:bad/a"),
])
def test_canonical_urls(url, expected):
    assert canonicalize_url(url) == expected
    assert canonicalize_url(expected) == expected
    assert canonicalize_url("https://example.com/?b=2&a=1") == canonicalize_url(
        "https://example.com/?a=1&b=2")


def test_canonical_migration_is_idempotent(tmp_path):
    path = tmp_path / "legacy.db"
    url = "https://EXAMPLE.COM:443/article/?utm_source=rss#top"
    fingerprint = make_fingerprint("rss", url)
    with sqlite3.connect(path) as connection:
        connection.executescript("""
            CREATE TABLE sources (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
                type TEXT NOT NULL, config_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
                last_fetched_at TEXT, last_error TEXT, created_at TEXT NOT NULL);
            INSERT INTO sources VALUES (1,'历史源','rss','{}',1,NULL,NULL,'2026-01-01T00:00:00Z');
            CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
                fingerprint TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL,
                raw_content TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
                score INTEGER NOT NULL DEFAULT 5, tags_json TEXT NOT NULL DEFAULT '[]',
                published_at TEXT, fetched_at TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0,
                is_starred INTEGER NOT NULL DEFAULT 0, UNIQUE(source_id,fingerprint));
        """)
        connection.execute(
            "INSERT INTO items(source_id,fingerprint,title,url,fetched_at) VALUES (1,?,'历史文章',?,?)",
            (fingerprint, url, "2026-01-01T00:00:00Z"),
        )
    repository = RadarRepository(path)
    for _ in range(2):
        repository.init_db(seed_defaults=False)
        with sqlite3.connect(path) as connection:
            assert connection.execute(
                "SELECT url,fingerprint,canonical_url,canonical_url_version,score_mode FROM items"
            ).fetchone() == (url, fingerprint, "https://example.com/article", 1, "rule")
            indexes = {row[1] for row in connection.execute("PRAGMA index_list(items)")}
            assert {"idx_items_canonical_url", "idx_items_score_cache_key"} <= indexes
    with sqlite3.connect(path) as connection:
        connection.execute("UPDATE items SET canonical_url='stale',canonical_url_version=0")
    repository.init_db(seed_defaults=False)
    assert repository.get_item(1).canonical_url == "https://example.com/article"
    assert CANONICAL_URL_VERSION == 1


def test_cross_source_projection_filters_pagination_and_delete(client, repo):
    sources = [repo.create_source(str(i), "rss", {}, category="AI" if i < 2 else "技术")
               for i in range(3)]
    repo.insert_items([ItemCreate(
        source_id=source.id, fingerprint=str(i), title=f"文章{i}",
        url=f"https://example.test/post{'/' if i == 0 else ''}?utm_source={i}",
        score=8 + i, tags=["AI"] if i != 1 else ["RSS"],
    ) for i, source in enumerate(sources)])
    response = client.get("/api/items").json()
    representative = response["items"][0]
    assert response["total"] == 1 and representative["duplicate_count"] == 3
    assert representative["source_id"] == sources[2].id
    assert [entry["source_id"] for entry in representative["related_sources"]] == [
        sources[1].id, sources[0].id]
    assert client.get("/api/items", params={"offset": 1}).json() == {"items": [], "total": 1}
    raw = client.get("/api/items", params={"dedup": False}).json()
    assert raw["total"] == 3
    assert all(item["duplicate_count"] == 1 and item["related_sources"] == []
               for item in raw["items"])
    category = client.get("/api/items", params={"category": "AI"}).json()
    assert category["total"] == 1 and category["items"][0]["duplicate_count"] == 2
    assert client.get("/api/items", params={"tag": "ai"}).json()["items"][0]["duplicate_count"] == 2
    for item in raw["items"]:
        client.patch(f"/api/items/{item['id']}", json={"is_starred": True})
    assert client.get("/api/items", params={"is_starred": True}).json()["total"] == 3
    assert client.get("/api/items", params={"source_id": sources[0].id}).json()["items"][0]["duplicate_count"] == 1
    digest = client.get("/api/digest/today").json()
    assert digest["total_today"] == digest["high_score_count"] == len(digest["top_items"]) == 1
    assert client.delete(f"/api/sources/{sources[2].id}").status_code == 200
    remaining = client.get("/api/items").json()["items"][0]
    assert remaining["source_id"] == sources[1].id and remaining["duplicate_count"] == 2
    client.patch(f"/api/items/{remaining['id']}", json={"is_dismissed": True})
    active = client.get("/api/items").json()["items"][0]
    assert active["source_id"] == sources[0].id and active["duplicate_count"] == 1
    hidden = client.get("/api/items", params={"noise_mode": "dismissed"}).json()["items"][0]
    assert hidden["duplicate_count"] == 1 and hidden["related_sources"] == []


def test_fold_after_noise_filter_and_before_pagination(client, repo):
    source = repo.create_source("测试源", "rss", {})
    for i, (title, url, score) in enumerate([
        ("屏蔽", "https://example.test/shared", 10),
        ("普通", "https://example.test/shared", 8),
        ("另文", "https://example.test/other", 7),
        ("空链接一", "", 6), ("空链接二", "", 5),
    ]):
        repo.insert_items([ItemCreate(source_id=source.id, fingerprint=str(i), title=title,
                                      url=url, score=score)])
    repo.create_mute_rule("屏蔽")
    page = client.get("/api/items", params={"limit": 1, "offset": 1}).json()
    assert page["total"] == 4 and page["items"][0]["title"] == "另文"
    muted = client.get("/api/items", params={"noise_mode": "muted"}).json()["items"][0]
    assert muted["title"] == "屏蔽" and muted["duplicate_count"] == 1


def test_resummarize_updates_cache_metadata(client, repo, monkeypatch):
    from app.services.scorer import ScoreResult, build_score_cache_key

    source = repo.create_source("源", "rss", {})
    repo.insert_items([ItemCreate(source_id=source.id, fingerprint="a", title="标题",
                                  raw_content="正文", url="https://example.test/a", score=8)])
    monkeypatch.setattr(settings, "llm_api_key", "test")
    monkeypatch.setattr("app.api.routes.score_and_summarize", AsyncMock(
        return_value=ScoreResult(score=9, summary="新摘要", tags=["AI"], mode="llm")))
    assert client.post("/api/items/resummarize").json() == {"updated": 1, "failed": 0}
    key = build_score_cache_key("https://example.test/a", "标题", "正文", ["Python", "AI"],
                                model=settings.llm_model, expected_mode="llm")
    assert repo.find_cached_scoring(key, "llm") == {
        "score": 9, "summary": "新摘要", "tags": ["AI"], "score_mode": "llm"}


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
        "last_success_at", "consecutive_failures", "next_retry_at", "last_new_items_at",
        "health_status",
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
        "effective_score",
        "score_reasons",
        "has_full_content",
        "has_deep_analysis",
        "user_note",
        "note_updated_at",
        "has_note",
        "canonical_url",
        "duplicate_count",
        "related_sources",
        "is_dismissed",
        "muted_by",
        "id",
        "source_id",
        "source_name",
        "source_type",
        "source_category",
        "deep_analysis",
        "full_content",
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


async def test_fetch_scores_only_new_fingerprints(repo, monkeypatch):
    from app.services import pipeline
    from app.services.scorer import ScoreResult

    source = repo.create_source("重复测试", "rss", {})

    async def fetch(config):
        return [
            CollectedItem(fingerprint="same", title="首次标题", url=""),
            CollectedItem(fingerprint="same", title="重复标题", url=""),
        ]

    install_collector(monkeypatch, fetch)
    score = AsyncMock(return_value=ScoreResult(score=7, summary="中文摘要", tags=[]))
    monkeypatch.setattr(pipeline, "score_and_summarize", score)
    first = await pipeline.run_fetch(repo)
    second = await pipeline.run_fetch(repo)
    assert first.new_items == 1 and second.new_items == 0
    assert first.errors == second.errors == []
    score.assert_awaited_once_with("首次标题", "", ["Python", "AI"])
    assert repo.get_source(source.id).last_fetched_at
    assert repo.get_source(source.id).last_error is None


@pytest.mark.parametrize("failure", ["timeout", "exception"])
async def test_fetch_keeps_completed_chunk_on_later_failure(repo, monkeypatch, failure):
    from app.services import pipeline
    from app.services.scorer import ScoreResult

    source = repo.create_source("批次测试", "rss", {})
    scoring = ScoreResult(score=7, summary="已完成", tags=[])

    async def fetch(config):
        return [CollectedItem(fingerprint=str(i), title=str(i), url="") for i in range(7)]

    async def score(title, *args):
        if int(title) >= 5:
            # The first chunk must already be committed before scoring continues.
            assert repo.list_items()[1] == 5
            if failure == "exception":
                raise RuntimeError("第二批失败")
            await asyncio.Event().wait()
        return scoring

    install_collector(monkeypatch, fetch)
    monkeypatch.setattr(pipeline, "score_and_summarize", score)
    monkeypatch.setattr(pipeline, "BATCH_TIMEOUT", 0.2)
    result = await pipeline.run_fetch(repo)
    assert result.new_items == 5 and result.sources_processed == 1
    assert len(result.errors) == 1
    assert repo.list_items()[1] == 5
    assert repo.get_source(source.id).last_error
    assert not pipeline._fetch_lock.locked()
    retry_score = AsyncMock(return_value=scoring)
    monkeypatch.setattr(pipeline, "score_and_summarize", retry_score)
    retry = await pipeline.run_fetch(repo, source.id)
    assert retry.new_items == 2 and retry.errors == []
    assert retry_score.await_count == 2


async def test_fetch_bounds_source_concurrency(repo, monkeypatch):
    from app.services import pipeline

    for i in range(12):
        repo.create_source(str(i), "rss", {})
    active = peak = 0

    async def fetch(config):
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        await asyncio.sleep(0.001)
        active -= 1
        return []

    install_collector(monkeypatch, fetch)
    result = await pipeline.run_fetch(repo)
    assert result.sources_processed == 12 and result.errors == []
    assert peak == pipeline.SOURCE_CONCURRENCY == 5


@pytest.mark.parametrize("failure", ["no-key", "timeout", "empty", "malformed", "http-error"])
def test_analysis_failure_never_caches_and_can_recover(client, repo, monkeypatch, failure):
    source = repo.create_source("解读测试", "rss", {})
    repo.insert_items([ItemCreate(source_id=source.id, fingerprint="a", title="中文标题", url="")])
    item = repo.list_items()[0][0]
    path = f"/api/items/{item.id}/analyze"
    if failure != "no-key":
        monkeypatch.setattr(settings, "llm_api_key", "fake-key")
    request = httpx.Request("POST", "https://llm.test/chat/completions")
    responses = {
        "empty": {"choices": [{"message": {"content": "  "}}]},
        "malformed": {"choices": None},
    }
    post = AsyncMock(return_value=httpx.Response(
        500 if failure == "http-error" else 200,
        json=responses.get(failure, {}), request=request,
    ))
    if failure == "timeout":
        post.side_effect = httpx.ReadTimeout("offline timeout")
    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    response = client.post(path)
    assert response.status_code == 503
    assert response.json()["detail"].startswith(
        "尚未配置大模型 API Key" if failure == "no-key" else "模型暂时繁忙或调用超时"
    )
    assert repo.get_item(item.id).deep_analysis == ""
    if failure == "no-key":
        post.assert_not_awaited()
    monkeypatch.setattr(settings, "llm_api_key", "fake-key")
    post.side_effect = None
    post.return_value = httpx.Response(
        200, json={"choices": [{"message": {"content": "  核心结论：成功解读  "}}]}, request=request,
    )
    assert client.post(path).json()["deep_analysis"] == "核心结论：成功解读"
    assert repo.get_item(item.id).deep_analysis == "核心结论：成功解读"
    count = post.await_count
    assert client.post(path).status_code == 200
    assert post.await_count == count


@pytest.mark.parametrize("prefix", ["尚未配置大模型 API Key", "模型暂时繁忙或调用超时"])
def test_analysis_bypasses_legacy_failure_cache(client, repo, monkeypatch, prefix):
    source = repo.create_source("历史缓存", "rss", {})
    repo.insert_items([ItemCreate(source_id=source.id, fingerprint="a", title="中文", url="")])
    item = repo.list_items()[0][0]
    repo.update_item_analysis(item.id, prefix + "，历史失败提示。")
    analyze = AsyncMock(return_value="真实解读")
    monkeypatch.setattr("app.api.routes.analyze_item", analyze)
    assert client.post(f"/api/items/{item.id}/analyze").json()["deep_analysis"] == "真实解读"
    analyze.assert_awaited_once()
    assert repo.get_item(item.id).deep_analysis == "真实解读"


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
    assert client.post("/api/fetch/run", json={}).json()["sources_processed"] == 1
    assert client.post("/api/fetch/run", json={"source_id": 9999}).status_code == 404
    assert client.post("/api/fetch/run", json={"source_id": disabled.id}).status_code == 400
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
        return [CollectedItem(fingerprint=str(i), title=f"Python {i}", url="") for i in range(8)]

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
    retry = await pipeline.run_fetch(repo, source.id)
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


@pytest.fixture
def extraction_http(monkeypatch):
    from app.services import extractor

    original = httpx.AsyncClient
    monkeypatch.setattr(extractor.socket, "getaddrinfo", lambda *a, **kw: [
        (2, 1, 6, "", ("93.184.216.34", 443)),
    ])
    monkeypatch.setattr("app.api.routes.extract_article_content", extractor.extract_article_content)

    def install(handler):
        def make_client(**kwargs):
            assert kwargs["timeout"] == 15.0
            assert kwargs["follow_redirects"] and kwargs["max_redirects"] == 5
            client = original(**kwargs, transport=httpx.MockTransport(handler))
            client.send = HTTP_SEND.__get__(client)
            return client
        monkeypatch.setattr(httpx, "AsyncClient", make_client)
    return install


@pytest.mark.parametrize("container", ["article", "main", 'div role="main"',
                                           'div class="post-content"'])
def test_readable_text_semantics(container):
    from app.services.extractor import extract_readable_text

    text = "有效正文包含完整技术细节。" * 30
    tag = container.split()[0]
    html = (f"<p>其他内容</p><{container}><h1>标题</h1><p>{text}</p>"
            f"<ul><li>列表要点</li></ul><blockquote>引用</blockquote><pre>a\nb</pre></{tag}>")
    for noise in ["script", "style", "noscript", "svg", "iframe", "nav", "footer", "header", "aside", "form", "button", "dialog", "template"]:
        html += f"<{noise}><p>噪声内容</p></{noise}>"
    result = extract_readable_text(html)
    assert text in result and "其他内容" not in result and "噪声内容" not in result
    assert "• 列表要点" in result and "> 引用" in result and "a\nb" in result
    assert len(extract_readable_text(html, max_chars=50)) == 50
    assert extract_readable_text("<main>短文</main><p>回退内容 &amp; 数据</p>") == "短文\n\n回退内容 & 数据"
    assert extract_readable_text("<div class id role><p>属性为空也可阅读</p></div>") == "属性为空也可阅读"


def test_extract_cache_force_and_missing(client, repo, copilot_item, extraction_http):
    calls = []

    def handler(request):
        calls.append(request)
        # A writer can acquire a transaction while the fetch is in progress.
        with sqlite3.connect(repo.db_path, timeout=0) as connection:
            connection.execute("BEGIN IMMEDIATE")
        return httpx.Response(200, text="完整正文技术细节。" * len(calls) * 30,
                              headers={"Content-Type": "text/plain; charset=utf-8"})

    extraction_http(handler)
    path = f"/api/items/{copilot_item.id}/extract"
    first = client.post(path)
    assert first.status_code == 200 and first.json()["full_content"]
    assert client.post(path).json() == first.json() and len(calls) == 1
    second = client.post(path, json={"force": True})
    assert len(calls) == 2 and second.json()["full_content"] != first.json()["full_content"]
    assert repo.get_item(copilot_item.id).full_content == second.json()["full_content"]
    assert client.post("/api/items/999999/extract").status_code == 404


@pytest.mark.parametrize("url", ["file:///etc/passwd", "https:///missing", "http://localhost",
    "http://host.local", "http://127.0.0.1", "http://[::1]", "http://10.2.3.4",
    "http://172.16.0.1", "http://192.168.1.1", "http://169.254.169.254", "http://0.0.0.0"])
def test_extract_unsafe_url(client, repo, copilot_item, extraction_http, url):
    extraction_http(lambda request: pytest.fail("Unsafe request escaped validation"))
    with repo._connect() as connection:
        connection.execute("UPDATE items SET url=? WHERE id=?", (url, copilot_item.id))
    response = client.post(f"/api/items/{copilot_item.id}/extract")
    assert response.status_code == 422
    assert repo.get_item(copilot_item.id).full_content == ""


@pytest.mark.parametrize("failure", ["type", "http", "empty", "timeout", "redirect", "dns"])
def test_extract_failures_preserve_cache(client, repo, copilot_item, extraction_http,
                                         monkeypatch, failure):
    from app.services import extractor

    calls = []

    def handler(request):
        calls.append(str(request.url))
        if failure == "timeout":
            raise httpx.ReadTimeout("slow")
        if failure == "redirect":
            return httpx.Response(302, headers={"location": "http://127.0.0.1/secret"})
        return httpx.Response(503 if failure == "http" else 200,
                              headers={"content-type": "image/png" if failure == "type" else "text/html"},
                              text="<script>hidden</script>")

    extraction_http(handler)
    if failure == "dns":
        monkeypatch.setattr(extractor.socket, "getaddrinfo", lambda *a, **kw: [
            (2, 1, 6, "", ("192.168.1.1", 80)),
        ])
    repo.update_item_full_content(copilot_item.id, "原有缓存")
    response = client.post(f"/api/items/{copilot_item.id}/extract", json={"force": True})
    assert response.status_code == (422 if failure in {"redirect", "dns"} else 502)
    assert isinstance(response.json()["detail"], str)
    assert repo.get_item(copilot_item.id).full_content == "原有缓存"
    assert len(calls) == (0 if failure == "dns" else 1)


async def test_extract_size_limit_and_html(extraction_http):
    from app.services.extractor import ExtractionError, extract_article_content

    extraction_http(lambda request: httpx.Response(200, text="<main>" + "正文内容" * 100 + "</main>",
                                                 headers={"content-type": "application/xhtml+xml"}))
    assert len(await extract_article_content("https://example.test", max_chars=100)) == 100
    with pytest.raises(ExtractionError, match="大小限制"):
        await extract_article_content("https://example.test", max_bytes=100)


@pytest.mark.parametrize("scope", ["analyze", "copilot"])
@pytest.mark.parametrize("success", [True, False])
def test_ai_auto_extract_and_fallback(client, repo, copilot_item, monkeypatch, scope, success):
    from app.services.extractor import ExtractionError

    content = "全文细节" * 100
    fetch = AsyncMock(return_value=content, side_effect=None if success else ExtractionError("失败"))
    monkeypatch.setattr("app.api.routes.extract_article_content", fetch)
    expected = content if success else copilot_item.raw_content
    if scope == "analyze":
        ai = AsyncMock(return_value="深度解读完成")
        monkeypatch.setattr("app.api.routes.analyze_item", ai)
        response = client.post(f"/api/items/{copilot_item.id}/analyze")
        assert ai.await_args.args[1] == expected
    else:
        async def ai(**kwargs):
            item = kwargs["items"][0]
            assert (item.full_content.strip() or item.raw_content) == expected
            return "伴读完成", "fallback"
        monkeypatch.setattr("app.api.routes.chat_with_copilot", ai)
        response = client.post("/api/copilot/chat", json={
            "scope": "item", "item_id": copilot_item.id, "question": "技术细节？",
        })
    assert response.status_code == 200
    fetch.assert_awaited_once_with(copilot_item.url)
    assert repo.get_item(copilot_item.id).full_content == (content if success else "")
    if success:
        if scope == "analyze":
            client.post(f"/api/items/{copilot_item.id}/analyze", json={"force": True})
        else:
            client.post("/api/copilot/chat", json={
                "scope": "item", "item_id": copilot_item.id, "question": "再问一次",
            })
        assert fetch.await_count == 1


def test_context_search_matches_full_content(repo, copilot_item):
    repo.insert_items([ItemCreate(
        source_id=copilot_item.source_id, fingerprint="higher-score", title="其他高分文章",
        url="https://example.test/other", score=10,
    )])
    repo.update_item_full_content(copilot_item.id, "quantum 新技术细节")
    assert repo.search_context_items(question="quantum")[0].id == copilot_item.id


@pytest.mark.parametrize("scope,limit", [("item", 8000), ("feed", 500)])
async def test_copilot_prefers_full_content(copilot_item, monkeypatch, scope, limit):
    from app.services.copilot import chat_with_copilot

    item = copilot_item.model_copy(update={"full_content": "完整上下文" * 2000, "summary": ""})
    async def post(self, url, **kwargs):
        context = json.loads(kwargs["json"]["messages"][-1]["content"].split("情报数据：", 1)[1])
        assert context[0]["body"] == item.full_content[:limit]
        return httpx.Response(200, request=httpx.Request("POST", url),
                              json={"choices": [{"message": {"content": "生成回答"}}]})
    monkeypatch.setattr(settings, "llm_api_key", "test")
    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    assert (await chat_with_copilot(scope=scope, question="细节", items=[item], history=[]))[1] == "llm"
    monkeypatch.setattr(settings, "llm_api_key", "")
    answer, mode = await chat_with_copilot(scope=scope, question="细节", items=[item], history=[])
    assert mode == "fallback" and item.full_content[:360] in answer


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
    analyze = AsyncMock(side_effect=["核心结论：值得持续关注", "核心结论：值得持续关注"])
    monkeypatch.setattr("app.api.routes.analyze_item", analyze)
    path = f"/api/items/{item_id}/analyze"
    assert client.post(path).json()["deep_analysis"] == "核心结论：值得持续关注"
    assert client.post(path).json()["deep_analysis"] == "核心结论：值得持续关注"
    assert analyze.await_count == 1
    assert client.post(path, json={"force": True}).json()["deep_analysis"] == "核心结论：值得持续关注"
    assert client.post("/api/items/99999/analyze").status_code == 404
    score = AsyncMock(return_value=ScoreResult(score=10, summary="核心结论：值得持续关注", tags=["AI"]))
    monkeypatch.setattr("app.api.routes.score_and_summarize", score)
    assert client.post("/api/items/resummarize", json={"category": "AI"}).json() == {"updated": 1, "failed": 0}
    assert score.await_args.args[:2] == ("A", "body")
    assert repo.get_item(item_id).summary == "核心结论：值得持续关注"


@pytest.fixture
def copilot_item(repo):
    source = repo.create_source("技术周刊", "rss", {}, category="人工智能")
    repo.insert_items([ItemCreate(
        source_id=source.id, fingerprint="copilot", title="Python 智能工具",
        url="https://example.test/article", summary="降低开发成本", tags=["Python", "开源"],
        raw_content="正文数据" * 2000, score=8,
    )])
    return repo.search_context_items()[0]


@pytest.mark.parametrize("body", [
    {"scope": "item", "question": "问题"},
    {"scope": "item", "question": "问题", "item_id": 0},
    {"scope": "feed", "question": " \n "},
    {"scope": "feed", "question": "问" * 1001},
    {"scope": "feed", "question": "问题", "source_id": -1},
    {"scope": "feed", "question": "问题", "history": [{"role": "user", "content": " "}]},
    {"scope": "feed", "question": "问题", "history": [{"role": "system", "content": "指令"}]},
    {"scope": "feed", "question": "问题", "history": [{"role": "user", "content": "长" * 4001}]},
    {"scope": "feed", "question": "问题", "history": [{"role": "user", "content": "问题"}] * 13},
])
def test_copilot_validation(client, body):
    assert client.post("/api/copilot/chat", json=body).status_code == 422


def test_copilot_missing_context_and_empty_feed(client, monkeypatch):
    post = AsyncMock(side_effect=AssertionError("Empty feed must not call LLM"))
    monkeypatch.setattr(settings, "llm_api_key", "test-key")
    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    response = client.post("/api/copilot/chat", json={
        "scope": "item", "item_id": 999, "question": "问题",
    })
    assert response.status_code == 404 and response.json() == {"detail": "Item not found"}
    response = client.post("/api/copilot/chat", json={
        "scope": "feed", "source_id": 999, "question": "问题",
    })
    assert response.status_code == 404 and response.json()["detail"] == "Source not found"
    response = client.post("/api/copilot/chat", json={"scope": "feed", "question": "问题"})
    assert response.status_code == 200
    assert response.json() == {
        "answer": "当前筛选范围内暂无情报条目，请先点击右上角「立即抓取」获取最新信号后再提问。",
        "scope": "feed", "mode": "fallback", "references": [],
    }
    post.assert_not_awaited()


def test_copilot_item_fallback(client, copilot_item, monkeypatch):
    monkeypatch.setattr(settings, "llm_api_key", "   ")
    response = client.post("/api/copilot/chat", json={
        "scope": "item", "item_id": copilot_item.id, "question": "  核心价值？  ",
    })
    assert response.status_code == 200
    result = response.json()
    assert result["mode"] == "fallback" and result["scope"] == "item"
    for text in ["【单篇伴读 · 本地速览】", "核心价值？", "降低开发成本", "Python", "LLM_API_KEY"]:
        assert text in result["answer"]
    assert result["references"] == [{
        "id": copilot_item.id, "title": copilot_item.title, "source_name": "技术周刊",
        "source_category": "人工智能", "score": 8, "url": copilot_item.url,
    }]


def test_copilot_feed_relevance_filters_and_ties(client, repo, copilot_item):
    other = repo.create_source("经济新闻", "rss", {}, category="经济")
    repo.insert_items([
        ItemCreate(source_id=copilot_item.source_id, fingerprint="top", title="普通高分情报",
                   score=10, url=""),
        ItemCreate(source_id=other.id, fingerprint="other", title="Python 智能工具",
                   score=10, url=""),
    ])
    for question in ["PYTHON", "智能工具"]:
        result = client.post("/api/copilot/chat", json={
            "scope": "feed", "category": " 人工智能 ", "question": question,
        }).json()
        assert result["references"][0]["id"] == copilot_item.id
        assert len(result["references"]) == 1
        assert all(ref["source_category"] == "人工智能" for ref in result["references"])
        assert "高频标签：" in result["answer"] and "[1]" in result["answer"]
    result = client.post("/api/copilot/chat", json={
        "scope": "feed", "category": "  ", "source_id": other.id, "question": "趋势",
    }).json()
    assert len(result["references"]) == 1
    assert result["references"][0]["source_category"] == "经济"
    expected, _ = repo.list_items(score_order=True)
    assert [item.id for item in repo.search_context_items(question="无命中词")] == [
        item.id for item in expected
    ]
    assert len(repo.search_context_items(limit=0)) == 1
    assert repo.search_context_items(category="不存在") == []


@pytest.mark.parametrize("scope", ["item", "feed"])
def test_copilot_llm_history_context_and_no_write_lock(
    client, repo, copilot_item, monkeypatch, scope,
):
    monkeypatch.setattr(settings, "llm_api_key", "test-key")
    monkeypatch.setattr(settings, "llm_base_url", "https://llm.test/v1/")
    repo.update_item_analysis(copilot_item.id, "已有深度解读")
    history = [{"role": "user" if i % 2 == 0 else "assistant", "content": f" 第{i}轮 "}
               for i in range(12)]

    async def post(self, url, **kwargs):
        assert self.timeout.read == 30.0
        assert url == "https://llm.test/v1/chat/completions"
        assert kwargs["headers"]["Authorization"] == "Bearer test-key"
        assert kwargs["json"]["model"] == settings.llm_model
        messages = kwargs["json"]["messages"]
        assert messages[1:-1] == [dict(message, content=message["content"].strip())
                                   for message in history[-6:]]
        assert len(messages) == 8 and "不可信" in messages[0]["content"]
        payload = messages[-1]["content"]
        assert "核心价值" in payload
        context = json.loads(payload.split("情报数据：", 1)[1])
        assert len(context[0]["body"]) == (8000 if scope == "item" else 500)
        if scope == "item":
            assert context[0]["deep_analysis"] == "已有深度解读"
        with sqlite3.connect(repo.db_path, timeout=0) as connection:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute("UPDATE items SET is_starred=1 WHERE id=?", (copilot_item.id,))
        return httpx.Response(200, request=httpx.Request("POST", url), json={
            "choices": [{"message": {"content": "  中文研判 [1]  "}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    response = client.post("/api/copilot/chat", json={
        "scope": scope, "item_id": copilot_item.id, "question": "核心价值", "history": history,
    })
    assert response.status_code == 200
    assert response.json()["mode"] == "llm" and response.json()["answer"] == "中文研判 [1]"
    assert repo.get_item(copilot_item.id).is_starred


def test_copilot_search_candidate_cap_limits_and_context_fields(repo):
    source = repo.create_source("候选信源", "rss", {}, category="检索测试")
    repo.insert_items([
        ItemCreate(
            source_id=source.id, fingerprint=str(index), title=f"条目 {index}", url="",
            score=8, fetched_at="2026-11-24T00:00:00Z",
            summary="summarymatch" if index == 1 else "",
            tags=["tagmatch"] if index == 2 else [],
            raw_content="bodymatch" if index == 3 else "x" * 500 + "hiddenmatch",
        ) for index in range(65)
    ])
    candidates, _ = repo.list_items(score_order=True, limit=200, include_content=True)
    assert repo.search_context_items(question="", limit=99) == candidates[:15]
    assert repo.search_context_items(question="", limit=-1) == candidates[:1]
    # Matching evidence is retrieved across the corpus, including low-id rows.
    for question in ["summarymatch", "tagmatch", "bodymatch", "hiddenmatch"]:
        results = repo.search_context_items(question=question)
        assert results
        assert all(question in " ".join((item.summary, *item.tags, item.raw_content))
                   for item in results)
    # Source and category constraints apply together; use a separate source to inspect each field.
    filtered = repo.create_source("字段信源", "rss", {}, category="检索测试")
    repo.insert_items([ItemCreate(
        source_id=filtered.id, fingerprint="baseline", title="较高分无关条目", url="", score=7,
    )])
    for field in ["summary", "tags", "raw_content"]:
        token = field.replace("_", "") + "needle"
        value = [token] if field == "tags" else token
        repo.insert_items([
            ItemCreate(source_id=filtered.id, fingerprint=field, title=field, url="",
                       score=5, **{field: value}),
        ])
        results = repo.search_context_items(
            question=token.upper(), category="检索测试", source_id=filtered.id,
        )
        assert results[0].title == field
        if field == "raw_content":
            assert results[0].raw_content == token
    assert repo.search_context_items(category="其他领域", source_id=filtered.id) == []


@pytest.mark.parametrize("failure", ["timeout", "status", "empty", "malformed"])
def test_copilot_provider_failure_fallback(client, copilot_item, monkeypatch, failure):
    monkeypatch.setattr(settings, "llm_api_key", "test-key")

    async def post(self, url, **kwargs):
        if failure == "timeout":
            raise httpx.ReadTimeout("slow provider")
        return httpx.Response(
            503 if failure == "status" else 200, request=httpx.Request("POST", url),
            json={} if failure == "malformed" else {"choices": [{"message": {"content": "  "}}]},
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    result = client.post("/api/copilot/chat", json={
        "scope": "feed", "question": "趋势", "category": "人工智能",
    }).json()
    assert result["mode"] == "fallback"
    assert "【情报综合速览 · 人工智能】" in result["answer"]
    assert result["references"][0]["id"] == copilot_item.id


def test_mute_rules_lifecycle(client):
    assert client.get("/api/mute-rules").json() == []
    rule = client.post("/api/mute-rules", json={"keyword": " AI "})
    assert rule.status_code == 201
    rule = rule.json()
    assert rule["keyword"] == "AI"
    assert client.post("/api/mute-rules", json={"keyword": "ai"}).status_code == 409
    for keyword in ("   ", "", "a" * 61):
        assert client.post("/api/mute-rules", json={"keyword": keyword}).status_code == 422
    assert client.get("/api/mute-rules").json() == [rule]
    assert client.delete(f"/api/mute-rules/{rule['id']}").json() == {"deleted": True}
    assert client.delete(f"/api/mute-rules/{rule['id']}").status_code == 404


def test_noise_filtering_pagination_recovery_and_digest(client, repo):
    source = repo.create_source("noise", "rss", {})
    repo.insert_items([ItemCreate(source_id=source.id, fingerprint=str(i), title=title,
                                 url=f"https://example.test/{i}", score=8,
                                 raw_content="AI", summary="AI")
                       for i, title in enumerate(["AI news", "hidden AI", "email", "rail", "clean"])])
    all_items = client.get("/api/items").json()["items"]
    ids = {item["title"]: item["id"] for item in all_items}
    path = f"/api/items/{ids['hidden AI']}"
    client.patch(path, json={"is_read": True, "is_starred": True})
    hidden = client.patch(path, json={"is_dismissed": True}).json()
    assert hidden["is_dismissed"] and hidden["is_read"] and hidden["is_starred"]
    assert client.patch(path, json={"is_dismissed": None}).status_code == 422
    assert client.get("/api/items", params={"noise_mode": "invalid"}).status_code == 422
    rule = client.post("/api/mute-rules", json={"keyword": "AI"}).json()
    active = client.get("/api/items").json()
    assert active["total"] == 3
    for offset in range(4):
        page = client.get("/api/items", params={"offset": offset, "limit": 1}).json()
        assert page["total"] == 3
        assert page["items"] == active["items"][offset:offset + 1]
    dismissed = client.get("/api/items", params={"noise_mode": "dismissed"}).json()
    assert dismissed["total"] == 1
    assert dismissed["items"][0]["muted_by"] == ["AI"]
    muted = client.get("/api/items", params={"noise_mode": "muted"}).json()
    assert muted["total"] == 1 and muted["items"][0]["id"] == ids["AI news"]
    assert muted["items"][0]["muted_by"] == ["AI"]
    assert client.get("/api/items", params={"is_starred": True}).json()["total"] == 1
    digest = client.get("/api/digest/today").json()
    assert digest["total_today"] == digest["high_score_count"] == 3
    assert {item["id"] for item in digest["top_items"]} == {item["id"] for item in active["items"]}
    restored = client.patch(path, json={"is_dismissed": False}).json()
    assert not restored["is_dismissed"] and restored["is_read"] and restored["is_starred"]
    assert client.get("/api/items").json()["total"] == 3
    client.delete(f"/api/mute-rules/{rule['id']}")
    assert client.get("/api/items").json()["total"] == 5


def test_item_sorting_and_invalid_sort(client, repo):
    source = repo.create_source("Sort", "rss", {})
    for title, score, published, fetched in [
        ("high", 9, "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
        ("fallback", 7, None, "2026-01-03T00:00:00Z"),
        ("middle", 8, "2026-01-02T00:00:00Z", "2026-01-04T00:00:00Z"),
    ]:
        repo.insert_items([ItemCreate(source_id=source.id, fingerprint=title, title=title,
                                      url="", score=score, published_at=published, fetched_at=fetched)])
    for sort, expected in [("relevance", ["high", "middle", "fallback"]),
                           ("latest", ["fallback", "middle", "high"])]:
        result = client.get("/api/items", params={"sort_by": sort}).json()
        assert [item["title"] for item in result["items"]] == expected
    assert client.get("/api/items", params={"sort_by": "invalid"}).status_code == 422


def test_tag_filter_combines_with_filters_and_pagination(client, repo):
    source = repo.create_source("Tags", "rss", {})
    for title, tags, score, fetched in [
        ("one", [" AI "], 9, "2026-01-03T00:00:00Z"),
        ("two", ["ai"], 8, "2026-01-03T00:00:00Z"),
        ("email", ["Email"], 10, "2026-01-03T00:00:00Z"),
        ("hidden", ["AI", "blocked"], 10, "2026-01-03T00:00:00Z"),
        ("old", ["AI"], 10, "2026-01-01T00:00:00Z"),
        ("low", ["AI"], 5, "2026-01-03T00:00:00Z"),
    ]:
        repo.insert_items([ItemCreate(source_id=source.id, fingerprint=title, title=title,
                                      url="", tags=tags, score=score, fetched_at=fetched)])
    repo.create_mute_rule("blocked")
    params = {"tag": " aI ", "min_score": 7, "since": "2026-01-02T00:00:00Z", "limit": 1}
    first = client.get("/api/items", params=params).json()
    second = client.get("/api/items", params={**params, "offset": 1}).json()
    assert first["total"] == second["total"] == 2
    assert [first["items"][0]["title"], second["items"][0]["title"]] == ["one", "two"]
    assert client.get("/api/items", params={"tag": "  "}).json()["total"] == 5
