import asyncio
import hashlib
import sqlite3
from datetime import UTC, datetime, timedelta
from unittest.mock import Mock

import httpx
import pytest


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    async def blocked(*args, **kwargs):
        raise AssertionError("Real network requests are forbidden")

    monkeypatch.setattr(httpx.AsyncClient, "send", blocked)


@pytest.fixture
def repo(tmp_path):
    from app.db import RadarRepository

    repository = RadarRepository(tmp_path / "nested" / "radar.db")
    repository.init_db(seed_defaults=False)
    return repository


def test_settings(tmp_path, monkeypatch):
    from app.config import Settings

    monkeypatch.chdir(tmp_path)
    (tmp_path / ".env").write_text(
        "DATABASE_PATH=test.db\nLLM_API_KEY=\nLLM_BASE_URL=https://llm.test/v1\n"
        "LLM_MODEL=test\nFETCH_INTERVAL_MINUTES=12\nINTEREST_KEYWORDS=AI,Python\n"
        "UNRELATED=ignored\n",
        encoding="utf-8",
    )
    settings = Settings()
    assert str(settings.database_path) == "test.db"
    assert settings.llm_api_key == ""
    assert settings.llm_base_url == "https://llm.test/v1"
    assert settings.llm_model == "test"
    assert settings.fetch_interval_minutes == 12
    assert settings.interest_keywords == "AI,Python"


def test_source_lifecycle_and_pragmas(repo):
    assert repo.list_sources() == []
    repo.init_db()
    sources = repo.list_sources()
    assert len(sources) == 3
    assert {s.type for s in sources} == {"rss", "github_releases", "hackernews"}
    assert all(s.enabled and s.last_error is None for s in sources)
    repo.init_db()
    assert len(repo.list_sources()) == 3
    source = repo.create_source("测试", "rss", {"url": "https://test/feed"}, False)
    assert repo.get_source(source.id) == source
    assert source not in repo.list_sources(enabled_only=True)
    updated = repo.update_source(source.id, name="new", config={}, enabled=True)
    assert (updated.name, updated.config, updated.enabled) == ("new", {}, True)
    repo.update_source_fetch_status(source.id, "2026-11-24T00:00:00Z", "failed")
    assert repo.get_source(source.id).last_error == "failed"
    repo.update_source_fetch_status(source.id, "2026-11-24T01:00:00Z")
    assert repo.get_source(source.id).last_error is None
    assert repo.get_source(source.id).last_fetched_at == "2026-11-24T01:00:00.000000Z"
    assert repo.update_source(source.id) == repo.get_source(source.id)
    assert repo.delete_source(source.id)
    assert not repo.delete_source(source.id)
    assert repo.get_source(source.id) is None
    assert repo.update_source(source.id, name="missing") is None
    with repo._connect() as connection:
        assert connection.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        assert connection.execute("PRAGMA foreign_keys").fetchone()[0] == 1
        assert connection.execute("PRAGMA busy_timeout").fetchone()[0] == 5000


def test_existing_fingerprints_empty_scoped_and_chunked(repo, monkeypatch):
    from app.models import ItemCreate

    first = repo.create_source("第一源", "rss", {})
    second = repo.create_source("第二源", "rss", {})
    fingerprints = [f"指纹-{index}" for index in range(1003)]
    repo.insert_items([
        ItemCreate(source_id=first.id, fingerprint=value, title=value, url="")
        for value in fingerprints
    ])
    repo.insert_items([
        ItemCreate(source_id=second.id, fingerprint="仅第二源", title="其他", url=""),
    ])
    connect = repo._connect
    queries = []
    connections = []

    def traced_connect():
        connection = connect()
        connection.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, 501)
        connection.set_trace_callback(queries.append)
        connections.append(connection)
        return connection

    monkeypatch.setattr(repo, "_connect", traced_connect)
    assert repo.get_existing_fingerprints(first.id, []) == set()
    assert connections == []
    assert repo.get_existing_fingerprints(first.id, ["指纹-0", "缺失", "仅第二源"]) == {"指纹-0"}
    queries.clear()
    assert repo.get_existing_fingerprints(first.id, [*fingerprints, "缺失"]) == set(fingerprints)
    assert len([query for query in queries if query.startswith("SELECT fingerprint")]) == 3
    for connection in connections:
        with pytest.raises(sqlite3.ProgrammingError):
            connection.execute("SELECT 1")


def test_items_filters_digest_and_cascade(repo):
    from app.models import ItemCreate

    first = repo.create_source("First", "rss", {})
    second = repo.create_source("Second", "hackernews", {})
    common = {
        "fingerprint": "same",
        "title": "Python",
        "url": "https://test",
        "score": 8,
        "tags": ["开源"],
        "fetched_at": "2026-11-24T00:00:00Z",
    }
    one = ItemCreate(source_id=first.id, **common)
    two = ItemCreate(source_id=second.id, **common)
    old = ItemCreate(
        source_id=first.id,
        fingerprint="old",
        title="Old",
        url="",
        fetched_at="2026-11-23T23:59:59Z",
        score=10,
    )
    low = ItemCreate(
        source_id=first.id,
        fingerprint="low",
        title="Low",
        url="",
        summary="unique summary",
        fetched_at="2026-11-24T01:00:00+00:00",
    )
    assert repo.insert_items([one, one, two, old, low]) == 4
    assert repo.insert_items([]) == 0
    assert repo.insert_items([one]) == 0
    items, total = repo.list_items()
    assert total == 3 and items[0].title == "Old"
    assert items[1].duplicate_count == 2
    assert items[1].source_id == second.id
    assert items[1].tags == ["开源"]
    assert items[1].source_name == "Second" and items[1].source_type == "hackernews"
    assert repo.list_items(source_id=first.id)[1] == 3
    assert repo.list_items(min_score=8)[1] == 2
    assert repo.list_items(q="unique")[1] == 1
    assert repo.list_items(q="Python")[1] == 1
    assert len(repo.list_items(limit=1, offset=1)[0]) == 1
    assert repo.list_items(since="2026-11-24T00:00:00+00:00")[1] == 2
    item = repo.update_item_flags(items[1].id, is_read=True, is_starred=True)
    assert item.is_read and item.is_starred
    assert repo.list_items(is_read=True, is_starred=True)[1] == 1
    assert repo.list_items(is_read=False, is_starred=False)[1] == 3
    assert repo.update_item_flags(item.id, is_read=False).is_starred
    assert repo.update_item_flags(item.id) == repo.list_items(is_starred=True)[0][0]
    assert repo.update_item_flags(99999, True) is None
    digest = repo.get_today_digest("2026-11-24T00:00:00Z", "2026-11-24", top_limit=1)
    assert digest["total_today"] == 2 and digest["high_score_count"] == 1
    assert len(digest["top_items"]) == 1
    assert digest["date"] == "2026-11-24"
    assert digest["since_utc"] == "2026-11-24T00:00:00Z"
    assert repo.delete_source(first.id)
    assert repo.list_items()[1] == 1
    fresh = ItemCreate(source_id=second.id, fingerprint="fresh", title="New", url="")
    assert repo.insert_items([fresh]) == 1
    assert repo.list_items()[0][-1].fetched_at.endswith("Z")


def test_atomic_rollback(repo):
    from app.models import ItemCreate

    source = repo.create_source("rss", "rss", {})
    with pytest.raises(sqlite3.IntegrityError):
        repo.insert_items(
            [
                ItemCreate(source_id=source.id, fingerprint="a", title="a", url=""),
                ItemCreate(source_id=9999, fingerprint="b", title="b", url=""),
            ]
        )
    assert repo.list_items()[1] == 0


@pytest.mark.parametrize(
    "failures,message", [(3, "database is locked"), (4, "database is locked"), (1, "syntax error")]
)
def test_lock_retries(repo, monkeypatch, failures, message):
    from app import db

    original = repo._connect
    calls = 0

    def connect():
        nonlocal calls
        calls += 1
        if calls <= failures:
            raise sqlite3.OperationalError(message)
        return original()

    sleep = Mock()
    monkeypatch.setattr(repo, "_connect", connect)
    monkeypatch.setattr(db.time, "sleep", sleep)
    if failures == 3:
        assert repo.create_source("rss", "rss", {}).name == "rss"
    else:
        with pytest.raises(sqlite3.OperationalError, match=message):
            repo.create_source("rss", "rss", {})
    assert calls == (4 if "locked" in message else 1)
    assert [call.args[0] for call in sleep.call_args_list] == (
        [0.1, 0.3, 0.6] if "locked" in message else []
    )


def test_fingerprints():
    from app.collectors.base import make_fingerprint

    clean = "https://example.com/Path/?id=1"
    tracked = "HTTPS://EXAMPLE.COM/Path/?utm_source=x&id=1&fbclid=y&ref=z#fragment"
    assert make_fingerprint("rss", tracked) == hashlib.sha256(clean.encode()).hexdigest()
    assert make_fingerprint("rss", clean) == make_fingerprint("hackernews", clean)
    assert make_fingerprint("rss", clean) != make_fingerprint(
        "rss", clean.replace("/Path/", "/Path")
    )
    assert make_fingerprint("rss", clean) != make_fingerprint("rss", clean.replace("Path", "path"))
    assert (
        make_fingerprint("github_releases", None, "a/b:1")
        == hashlib.sha256(b"github_releases:a/b:1").hexdigest()
    )


@pytest.fixture
def mock_http(monkeypatch):
    def install(handler):
        original = httpx.AsyncClient

        def client(**kwargs):
            assert kwargs["timeout"] == 15.0
            assert kwargs["headers"]["User-Agent"]
            instance = original(**kwargs, transport=httpx.MockTransport(handler))
            # Override the global network guard only for this mock transport client.
            instance.send = SEND.__get__(instance)
            return instance

        monkeypatch.setattr(httpx, "AsyncClient", client)

    return install


SEND = httpx.AsyncClient.send


@pytest.mark.parametrize(
    "config,days,limit,min_stars,language",
    [
        ({}, 7, 15, 50, ""),
        ({"days": 30, "limit": 10, "min_stars": 100, "language": "Python"},
         30, 10, 100, "Python"),
        ({"days": 0, "limit": 0}, 1, 1, 50, ""),
        ({"days": 120, "limit": 100}, 90, 50, 50, ""),
    ],
)
async def test_github_trending(mock_http, monkeypatch, config, days, limit, min_stars, language):
    from app.collectors import github_trending
    from app.collectors.base import make_fingerprint
    from app.collectors.registry import get_collector

    class FixedDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            assert tz == UTC
            return cls(2026, 11, 24, 0, 30, tzinfo=UTC)

    monkeypatch.setattr(github_trending, "datetime", FixedDateTime)
    today = datetime(2026, 11, 24).date()

    def handler(request):
        assert str(request.url.copy_with(query=None)) == (
            "https://api.github.com/search/repositories"
        )
        assert request.headers["Accept"] == "application/vnd.github+json"
        expected = f"created:>{today - timedelta(days=days)} stars:>={min_stars}"
        if language:
            expected += f" language:{language}"
        assert dict(request.url.params) == {
            "q": expected, "sort": "stars", "order": "desc", "per_page": str(limit)
        }
        return httpx.Response(200, json={"items": [
            {
                "id": 42, "full_name": "example/radar",
                "html_url": "https://github.com/example/radar",
                "stargazers_count": 1234, "description": "A useful radar",
                "language": "Python", "topics": ["ai", "feeds"],
                "created_at": "2026-11-20T00:00:00Z",
                "pushed_at": "2026-11-24T00:00:00Z",
            },
            {
                "id": 43, "full_name": "example/empty",
                "html_url": "https://github.com/example/empty",
                "stargazers_count": 50, "description": None,
                "language": None, "topics": [], "created_at": None,
                "pushed_at": "2026-11-23T00:00:00Z",
            },
        ]})

    mock_http(handler)
    items = await get_collector("github_trending").fetch(config)
    assert len(items) == 2
    assert items[0].title == "example/radar (★ 1,234)"
    assert items[0].url == "https://github.com/example/radar"
    assert items[0].raw_content == "A useful radar | Lang: Python | Topics: ai, feeds"
    assert items[0].published_at == "2026-11-20T00:00:00Z"
    assert items[0].fingerprint == make_fingerprint(
        "github_trending", "https://github.com/example/radar", "42"
    )
    assert "None" not in items[1].raw_content
    assert items[1].published_at == "2026-11-23T00:00:00Z"


async def test_github_trending_empty_results(mock_http):
    from app.collectors.registry import get_collector

    mock_http(lambda request: httpx.Response(200, json={"items": []}))
    assert await get_collector("github_trending").fetch({}) == []


def test_github_trending_source_and_items(repo):
    from app.models import ItemCreate

    source = repo.create_source("热门项目", "github_trending", {"days": 7})
    assert repo.get_source(source.id).type == "github_trending"
    assert repo.insert_items([
        ItemCreate(source_id=source.id, fingerprint="repo42", title="Project", url="https://test")
    ]) == 1
    assert repo.list_items(source_id=source.id)[0][0].source_type == "github_trending"


def test_github_trending_upgrades_existing_source_constraint(repo):
    from app.models import ItemCreate

    # Reproduce a database created before github_trending was added.
    with repo._connect() as connection:
        connection.execute("DROP TABLE sources")
        connection.execute("""CREATE TABLE sources (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            type TEXT NOT NULL CHECK(type IN ('rss', 'github_releases', 'hackernews')),
            config_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
            last_fetched_at TEXT, last_error TEXT, created_at TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT '未分类')""")
    original = repo.create_source("Existing RSS", "rss", {"url": "https://test/feed"})
    repo.insert_items([
        ItemCreate(source_id=original.id, fingerprint="old", title="Saved", url="https://test")
    ])
    removed = repo.create_source("Removed", "rss", {})
    repo.delete_source(removed.id)

    repo.init_db(seed_defaults=False)
    assert repo.get_source(original.id) == original
    assert repo.list_items()[0][0].title == "Saved"
    trending = repo.create_source("热门项目", "github_trending", {})
    assert trending.id > removed.id
    repo.init_db(seed_defaults=False)
    assert repo.get_source(trending.id).type == "github_trending"
    with repo._connect() as connection:
        assert connection.execute("PRAGMA foreign_key_check").fetchall() == []
        assert connection.execute("PRAGMA foreign_keys").fetchone()[0] == 1
    repo.delete_source(original.id)
    assert repo.list_items()[1] == 0


async def test_rss(mock_http):
    from app.collectors.registry import get_collector

    xml = b"""<rss version="2.0"><channel><title>Test</title><item><title>Release</title>
    <link>https://example.com/a</link><description>Body</description>
    <pubDate>Tue, 24 Nov 2026 00:00:00 GMT</pubDate></item>
    <item><title>No link</title><guid>guid-only</guid></item></channel></rss>"""
    mock_http(lambda request: httpx.Response(200, content=xml))
    items = await get_collector("rss").fetch({"url": "https://test/feed"})
    assert len(items) == 2 and items[0].title == "Release"
    assert items[0].raw_content == "Body"
    assert items[0].published_at == "2026-11-24T00:00:00Z"
    assert items[1].published_at is None


async def test_github(mock_http):
    from app.collectors.base import make_fingerprint
    from app.collectors.registry import get_collector

    def handler(request):
        assert (
            str(request.url) == "https://api.github.com/repos/fastapi/fastapi/releases?per_page=10"
        )
        return httpx.Response(
            200,
            json=[
                {
                    "id": 1,
                    "name": "v1",
                    "html_url": "https://github.com/a",
                    "body": "Notes",
                    "published_at": "2026-11-24T00:00:00Z",
                },
                {"id": 2, "tag_name": "v2", "body": None, "html_url": None},
            ],
        )

    mock_http(handler)
    items = await get_collector("github_releases").fetch({"repo": "fastapi/fastapi"})
    assert items[0].title == "v1" and items[0].raw_content == "Notes"
    assert items[1].title == "v2" and items[1].url == ""
    assert items[1].fingerprint == make_fingerprint("github_releases", None, "fastapi/fastapi:2")


async def test_hackernews_concurrency(mock_http):
    from app.collectors.registry import get_collector

    active = peak = 0
    requested = []

    async def handler(request):
        nonlocal active, peak
        if request.url.path.endswith("topstories.json"):
            return httpx.Response(200, json=list(range(12)))
        identifier = int(request.url.path.rsplit("/", 1)[1].split(".")[0])
        requested.append(identifier)
        active += 1
        peak = max(peak, active)
        await asyncio.sleep(0.001)
        active -= 1
        if identifier == 1:
            return httpx.Response(200, json={"deleted": True})
        return httpx.Response(
            200, json={"id": identifier, "title": f"Story {identifier}", "time": 0, "text": "Body"}
        )

    mock_http(handler)
    items = await get_collector("hackernews").fetch({"limit": 10})
    assert len(items) == 9 and set(requested) == set(range(10))
    assert peak == 5
    assert items[0].url == "https://news.ycombinator.com/item?id=0"
    assert items[0].published_at == "1970-01-01T00:00:00Z"


@pytest.mark.parametrize(
    "kind,config",
    [
        ("rss", {"url": "https://test/feed"}),
        ("github_releases", {"repo": "a/b"}),
        ("hackernews", {}),
        ("github_trending", {}),
    ],
)
async def test_http_errors_propagate(mock_http, kind, config):
    from app.collectors.registry import get_collector

    mock_http(lambda request: httpx.Response(503))
    with pytest.raises(httpx.HTTPStatusError):
        await get_collector(kind).fetch(config)


def test_unknown_collector():
    from app.collectors.registry import get_collector

    with pytest.raises(ValueError, match="unsupported"):
        get_collector("unknown")


def test_models_defaults_and_nullability():
    from pydantic import ValidationError

    from app.models import CollectedItem, ItemCreate

    collected = CollectedItem(fingerprint="x", title="x", url="")
    assert collected.raw_content == "" and collected.published_at is None
    first = ItemCreate(source_id=1, **collected.model_dump())
    second = ItemCreate(source_id=1, **collected.model_dump())
    first.tags.append("Python")
    assert second.tags == [] and second.summary == "" and second.score == 5
    with pytest.raises(ValidationError):
        ItemCreate(source_id=1, fingerprint="x", title="x", url="", score=11)


def test_item_sorting_pagination_and_digest_cap(repo):
    from app.models import ItemCreate

    source = repo.create_source("rss", "rss", {})
    repo.insert_items(
        [
            ItemCreate(
                source_id=source.id,
                fingerprint=str(index),
                title=str(index),
                url="",
                score=7,
                fetched_at="2026-11-24T01:00:00Z",
                published_at="2026-11-23T00:00:00Z" if index == 204 else None,
            )
            for index in range(205)
        ]
    )
    items, total = repo.list_items(limit=999)
    assert total == 205 and len(items) == 200
    assert items[0].title == "203"
    assert repo.list_items(offset=204)[0][0].title == "204"
    digest = repo.get_today_digest("2026-11-24T00:00:00Z", "2026-11-24", top_limit=999)
    assert len(digest["top_items"]) == 20 and digest["high_score_count"] == 205
    empty = repo.get_today_digest("2026-11-25T00:00:00Z", "2026-11-25")
    assert empty["total_today"] == empty["high_score_count"] == 0
    assert empty["top_items"] == []


async def test_atom_and_malformed_feed(mock_http):
    from app.collectors.registry import get_collector

    xml = b"""<feed xmlns="http://www.w3.org/2005/Atom"><title>Test</title>
    <entry><id>urn:item:1</id><title>Atom</title><link href="https://test/a"/>
    <updated>2026-11-24T08:00:00+08:00</updated><content>Full body</content></entry>
    </feed>"""
    mock_http(lambda request: httpx.Response(200, content=xml))
    items = await get_collector("rss").fetch({"url": "https://test/feed"})
    assert items[0].raw_content == "Full body"
    assert items[0].published_at == "2026-11-24T00:00:00Z"


async def test_malformed_feed(mock_http):
    from app.collectors.registry import get_collector

    mock_http(lambda request: httpx.Response(200, content=b"<broken"))
    with pytest.raises(ValueError, match="Invalid"):
        await get_collector("rss").fetch({"url": "https://test/feed"})


def test_reader_columns_migrate_old_database(tmp_path):
    import sqlite3

    from app.db import RadarRepository

    path = tmp_path / "old.db"
    with sqlite3.connect(path) as connection:
        connection.executescript("""
            CREATE TABLE sources (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
              type TEXT NOT NULL CHECK(type IN ('rss', 'github_trending')), config_json TEXT NOT NULL,
              enabled INTEGER NOT NULL DEFAULT 1, last_fetched_at TEXT, last_error TEXT,
              created_at TEXT NOT NULL);
            CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, source_id INTEGER NOT NULL,
              fingerprint TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL,
              raw_content TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
              score INTEGER NOT NULL DEFAULT 5, tags_json TEXT NOT NULL DEFAULT '[]',
              published_at TEXT, fetched_at TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0,
              is_starred INTEGER NOT NULL DEFAULT 0, UNIQUE(source_id, fingerprint));
            INSERT INTO sources(name,type,config_json,created_at) VALUES ('old','rss','{}','2026-01-01');
            INSERT INTO items(source_id,fingerprint,title,url,fetched_at) VALUES (1,'a','old','https://a','2026-01-01');
        """)
    repo = RadarRepository(path)
    repo.init_db(seed_defaults=False)
    repo.init_db(seed_defaults=False)
    assert repo.get_source(1).category == "未分类"
    assert repo.get_item(1).deep_analysis == ""
    assert repo.get_item(1).title == "old"
    assert repo.get_item(1).full_content == ""
    assert repo.update_item_full_content(1, "升级后保存的中文全文").full_content == "升级后保存的中文全文"
    repo.init_db(seed_defaults=False)
    assert repo.get_item(1).full_content == "升级后保存的中文全文"
    assert repo.update_item_full_content(999999, "不存在") is None
    assert repo.search_context_items(question="中文全文")[0].full_content == "升级后保存的中文全文"
    with repo._connect() as connection:
        columns = [row for row in connection.execute("PRAGMA table_info(items)") if row[1] == "full_content"]
        assert len(columns) == 1 and columns[0][3] == 1 and columns[0][4] == "''"


@pytest.mark.parametrize(("keyword", "title", "tags", "matched"), [
    ("ai", "email rail", [], False), ("ai", "AI: tools", [], True),
    ("ai", "my_ai", [], False), ("人工智能", "关注人工智能新闻", [], True),
    ("ai", "other", [" AI "], True), ("ai", "other", ["email"], False),
    ("c++", "C++ tools", [], True), ("a.b", "aXb", [], False),
    ("[x]", "literal [x]", [], True), ("ai", "other", [], False),
])
def test_match_mute_rules(keyword, title, tags, matched):
    from app.db import match_mute_rules
    from app.models import MuteRuleOut

    rule = MuteRuleOut(id=1, keyword=keyword, created_at="2026-01-01T00:00:00Z")
    assert match_mute_rules(title, tags, [rule]) == ([keyword] if matched else [])


def test_noise_migration_preserves_existing_rows(repo):
    from app.models import ItemCreate

    source = repo.create_source("旧源", "rss", {})
    repo.insert_items([ItemCreate(source_id=source.id, fingerprint="old", title="旧条目",
                                 url="https://example.test", raw_content="旧正文")])
    before = repo.list_items()[0][0]
    with sqlite3.connect(repo.db_path) as connection:
        connection.execute("ALTER TABLE items DROP COLUMN is_dismissed")
        connection.execute("DROP TABLE mute_rules")
    repo.init_db(seed_defaults=False)
    repo.init_db(seed_defaults=False)
    after = repo.get_item(before.id)
    assert after == before
    assert repo.list_mute_rules() == []
    repo.create_mute_rule("旧")
    assert repo.get_item(before.id).muted_by == ["旧"]
