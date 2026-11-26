"""Offline regression tests for SQL projections, corpus search and async I/O."""

import asyncio
import json
import sqlite3
import threading
import time
from contextlib import closing
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.db import RadarRepository, build_cjk_bigrams, match_mute_rules
from app.main import create_app
from app.models import CollectedItem, ItemCreate
from app.services import pipeline
from app.services.extractor import ExtractionError


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    monkeypatch.setattr(settings, "llm_api_key", "")
    monkeypatch.setattr("app.api.routes.extract_article_content", AsyncMock(
        side_effect=ExtractionError("离线测试"),
    ))
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", lambda *a, **k: pytest.fail(
        "Unexpected external HTTP request",
    ))
    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", AsyncMock(
        side_effect=AssertionError("Unexpected external HTTP request"),
    ))


@pytest.fixture
def repo(tmp_path):
    repository = RadarRepository(tmp_path / "search.db")
    repository.init_db(seed_defaults=False)
    return repository


@pytest.fixture
def client(repo):
    with TestClient(create_app(repo, seed_defaults=False)) as instance:
        yield instance


def add_item(repo, source_id, title="文章", **fields):
    fingerprint = fields.pop("fingerprint", title)
    repo.insert_items([ItemCreate(source_id=source_id, fingerprint=fingerprint, title=title,
                                  url=fields.pop("url", ""), **fields)])
    return repo.list_items(source_id=source_id, q=title, include_content=True)[0][0]


def test_light_list_detail_and_digest_projection(client, repo):
    source = repo.create_source("技术", "rss", {})
    item = add_item(repo, source.id, raw_content="原始正文", score=9)
    repo.update_item_full_content(item.id, "全文" * 1000)
    repo.update_item_analysis(item.id, "解读" * 1000)
    add_item(repo, source.id, "空白缓存", score=8)
    blank = repo.list_items(source_id=source.id, q="空白缓存")[0][0]
    repo.update_item_full_content(blank.id, "   ")
    repo.update_item_analysis(blank.id, "   ")
    page = client.get("/api/items").json()
    assert page["total"] == 2
    light, empty = page["items"]
    assert light["full_content"] == light["deep_analysis"] == ""
    assert light["has_full_content"] and light["has_deep_analysis"]
    assert not empty["has_full_content"] and not empty["has_deep_analysis"]
    assert repo.list_items()[0][0].raw_content == ""
    detail = client.get(f"/api/items/{item.id}")
    assert detail.status_code == 200
    assert detail.json()["full_content"] == "全文" * 1000
    assert detail.json()["deep_analysis"] == "解读" * 1000
    assert detail.json()["has_full_content"] and detail.json()["has_deep_analysis"]
    full = client.get("/api/items", params={"include_content": True}).json()["items"][0]
    assert full == detail.json()
    assert "raw_content" not in full
    assert client.get("/api/items/999999").status_code == 404
    assert all(not row["full_content"] and not row["deep_analysis"]
               for row in client.get("/api/digest/today").json()["top_items"])


@pytest.mark.parametrize("sort_by", ["relevance", "latest"])
@pytest.mark.parametrize("dedup", [False, True])
def test_sql_pages_filters_and_current_page_related_sources(repo, monkeypatch, sort_by, dedup):
    sources = [repo.create_source(str(n), "rss", {}, category="技术") for n in range(2)]
    rows = []
    for n in range(12):
        for source in sources:
            rows.append(ItemCreate(
                source_id=source.id, fingerprint=str(n), title=f"文章 {n}",
                url=f"https://example.test/{n}", tags=[" Ai ", "AI"], score=10 - n % 5,
                fetched_at=f"2026-11-{n + 1:02}T00:00:00Z",
            ))
    repo.insert_items(rows)
    hidden = repo.list_items(source_id=sources[0].id, q="文章 9")[0][0]
    repo.update_item_flags(hidden.id, is_dismissed=True)
    repo.create_mute_rule("文章 10")
    options = {"sort_by": sort_by, "dedup": dedup, "category": "技术", "tag": " aI ",
               "min_score": 7, "since": "2026-11-03T00:00:00Z", "is_read": False}
    queries = []
    connect = repo._connect

    def traced_connect():
        connection = connect()
        connection.set_trace_callback(queries.append)
        return connection

    monkeypatch.setattr(repo, "_connect", traced_connect)
    materialized = []
    convert = repo._item

    def convert_counted(row):
        materialized.append(row["id"])
        return convert(row)

    monkeypatch.setattr(repo, "_item", convert_counted)
    pages = []
    for offset in range(0, 16, 2):
        page, total = repo.list_items(**options, limit=2, offset=offset)
        pages.extend(page)
        assert len(page) <= 2
        assert total == (7 if dedup else 14)
    assert len(materialized) == len(pages) == (7 if dedup else 14)
    assert len({item.id for item in pages}) == len(pages)
    expected_numbers = [n for n in range(2, 12) if 10 - n % 5 >= 7 and n != 10]
    key = (lambda n: (10 - n % 5, n)) if sort_by == "relevance" else (lambda n: (n, 10 - n % 5))
    expected_numbers.sort(key=key, reverse=True)
    assert [int(item.title.split()[-1]) for item in pages] == [
        n for n in expected_numbers for _ in range(1 if dedup else 2)
    ]
    for item in pages:
        assert item.duplicate_count == (2 if dedup else 1)
        assert len(item.related_sources) == (1 if dedup else 0)
        if dedup:
            assert item.source_id == sources[1].id
            assert item.related_sources[0].source_id == sources[0].id
    data_queries = [q for q in queries if "AS has_full_content" in q]
    assert data_queries and all(" LIMIT 2 OFFSET " in q and "i.*" not in q for q in data_queries)
    with closing(connect()) as connection:
        plan = " ".join(str(tuple(row)) for row in connection.execute(
            "EXPLAIN QUERY PLAN " + data_queries[0],
        ))
    assert "idx_item_tags_norm" in plan or "sqlite_autoindex_item_tags" in plan
    for sort, index in [("relevance", "idx_items_relevance"), ("latest", "idx_items_latest")]:
        queries.clear()
        repo.list_items(dedup=False, sort_by=sort, limit=2)
        query = next(q for q in queries if "AS has_full_content" in q)
        with closing(connect()) as connection:
            plan = " ".join(str(tuple(row)) for row in connection.execute("EXPLAIN QUERY PLAN " + query))
        assert index in plan
    assert repo.list_items(noise_mode="dismissed")[1] == 1
    assert repo.list_items(noise_mode="muted")[1] == 2
    assert repo.list_items(tag="email")[1] == 0
    with closing(connect()) as connection:
        source_plan = " ".join(str(tuple(row)) for row in connection.execute(
            "EXPLAIN QUERY PLAN SELECT id FROM items WHERE source_id=?", (sources[0].id,),
        ))
    assert "idx_items_source_id" in source_plan


def test_canonical_empty_keys_do_not_collide_with_numeric_urls(repo):
    source = repo.create_source("测试", "rss", {})
    first = add_item(repo, source.id, "独立条目")
    add_item(repo, source.id, "特殊链接", canonical_url=str(first.id))
    assert repo.list_items()[1] == 2


@pytest.mark.parametrize("query", ["芯片", "开源", "GPU 芯片", '"芯片" OR GPU',
                                    '"*(): NEAR - +', "%_\\", "芯"])
def test_cjk_and_safe_queries(client, repo, query):
    source = repo.create_source("技术", "rss", {})
    item = add_item(repo, source.id, "GPU 开源芯片研发", tags=["硬件"])
    response = client.get("/api/items", params={"q": query})
    assert response.status_code == 200
    result = repo.search_context_items(question=query)
    if query in {"芯片", "开源", "GPU 芯片", "芯"}:
        assert response.json()["items"][0]["id"] == item.id
        assert result[0].id == item.id
    assert build_cjk_bigrams("GPU开源芯片，云 AI") == "开源 源芯 芯片 云"


def test_full_corpus_recall_and_visibility(client, repo):
    source = repo.create_source("硬件", "rss", {}, category="科技")
    other = repo.create_source("其他", "rss", {}, category="财经")
    repo.insert_items([ItemCreate(source_id=source.id, fingerprint=str(n),
                                  title=f"无关新闻 {n}", score=10, url="") for n in range(80)])
    target = add_item(repo, source.id, "光子芯片技术", score=1, raw_content="研发取得突破")
    hidden = add_item(repo, source.id, "光子芯片隐藏证据", score=10)
    muted = add_item(repo, source.id, "光子芯片广告", score=10)
    add_item(repo, other.id, "光子芯片财经", score=10)
    repo.update_item_flags(hidden.id, is_dismissed=True, is_starred=True)
    repo.create_mute_rule("广告")
    assert repo.search_context_items(question="光子芯片", category="科技", source_id=source.id)[0].id == target.id
    response = client.post("/api/copilot/chat", json={
        "scope": "feed", "question": "光子芯片", "category": "科技", "source_id": source.id,
    })
    assert response.status_code == 200
    assert [ref["id"] for ref in response.json()["references"]] == [target.id]
    for question in ["", "没有命中的英文 missingtoken", "光子芯片"]:
        assert not {hidden.id, muted.id} & {item.id for item in repo.search_context_items(question=question)}
    assert repo.list_items(is_starred=True)[0][0].id == hidden.id


def test_search_fallback_respects_scope_and_literal_wildcards(repo):
    source = repo.create_source("目标", "rss", {}, category="技术")
    other = repo.create_source("外部", "rss", {}, category="其他")
    add_item(repo, other.id, "news")
    target = add_item(repo, source.id, "newsletter", tags=["longtagneedle"])
    assert repo.list_items(source_id=source.id, q="news")[0][0].id == target.id
    assert repo.search_context_items(source_id=source.id, question="tagneedle")[0].id == target.id
    percent = add_item(repo, source.id, "增长100%_指标")
    assert repo.list_items(q="%_")[0][0].id == percent.id


def test_index_updates_visibility_and_source_cascade(repo):
    source = repo.create_source("测试", "rss", {})
    survivor_source = repo.create_source("保留", "rss", {})
    survivor = add_item(repo, survivor_source.id, "保留文章", tags=["安全"])
    for title, tags in [("AI 工具", []), ("email 产品", []), ("普通文章", ["aI"]),
                        ("芯片突破", ["硬件"]), ("C++ 实践", [])]:
        add_item(repo, source.id, title, tags=tags)
    rules = [repo.create_mute_rule(word) for word in ["AI", "芯片", "C++"]]
    # Compare materialized matches against the canonical rule matcher for every row.
    all_items = [repo.get_item(row[0]) for row in sqlite_rows(repo, "SELECT id FROM items")]
    for item in all_items:
        assert item.muted_by == match_mute_rules(item.title, item.tags, repo.list_mute_rules())
    item = next(item for item in all_items if item.title == "email 产品")
    updated = repo.update_item_scoring(item.id, 9, "量子计算", [" AI ", "计算"])
    assert updated.muted_by == ["AI"]
    assert repo.list_items(tag="计算", noise_mode="muted")[0][0].id == item.id
    repo.delete_mute_rule(rules[0].id)
    assert repo.get_item(item.id).muted_by == []
    assert repo.list_items(q="量子计算")[0][0].id == item.id
    repo.update_item_full_content(item.id, "稀有正文 evidenceword")
    assert repo.search_context_items(question="evidenceword")[0].id == item.id
    repo.update_item_full_content(item.id, "替换正文")
    assert repo.list_items(q="evidenceword")[1] == 0
    assert repo.delete_source(source.id)
    assert sqlite_rows(repo, "SELECT item_id FROM items_fts") == [(survivor.id,)]
    assert sqlite_rows(repo, "SELECT item_id FROM item_tags") == [(survivor.id,)]


def sqlite_rows(repo, query):
    with sqlite3.connect(repo.db_path) as connection:
        return connection.execute(query).fetchall()


def test_legacy_index_backfill_is_idempotent(repo):
    source = repo.create_source("旧数据", "rss", {})
    item = add_item(repo, source.id, "开源芯片", tags=[" Ai ", "AI"])
    repo.create_mute_rule("芯片")
    with sqlite3.connect(repo.db_path) as connection:
        connection.execute("DROP TRIGGER items_fts_delete")
        connection.execute("DROP TABLE items_fts")
        connection.execute("DROP TABLE item_tags")
        connection.execute("ALTER TABLE items DROP COLUMN is_muted")
        connection.execute("ALTER TABLE items DROP COLUMN muted_by_json")
    repo.init_db(seed_defaults=False)
    repo.init_db(seed_defaults=False)
    assert repo.get_item(item.id).muted_by == ["芯片"]
    assert repo.list_items()[1] == 0
    assert repo.list_items(tag="ai", noise_mode="muted")[1] == 1
    assert sqlite_rows(repo, "SELECT COUNT(*) FROM items_fts") == [(1,)]
    assert sqlite_rows(repo, "SELECT norm_tag FROM item_tags") == [("ai",)]
    with sqlite3.connect(repo.db_path) as connection:
        connection.execute("DELETE FROM mute_rules")
        connection.execute("ALTER TABLE items DROP COLUMN is_muted")
    repo.init_db(seed_defaults=False)
    assert repo.list_items(q="芯片")[0][0].id == item.id


@pytest.mark.parametrize("operation", ["copilot", "extract", "analyze", "resummarize", "fetch"])
async def test_async_routes_do_not_block_health(repo, monkeypatch, operation):
    source = repo.create_source("测试", "rss", {})
    item = add_item(repo, source.id, score=9)
    started, release = threading.Event(), threading.Event()
    method = {"copilot": "search_context_items", "extract": "get_item", "analyze": "get_item",
              "resummarize": "list_items", "fetch": "get_source"}[operation]
    original = getattr(repo, method)

    def slow(*args, **kwargs):
        started.set()
        assert release.wait(timeout=2)
        return original(*args, **kwargs)

    monkeypatch.setattr(repo, method, slow)
    app = create_app(repo, seed_defaults=False)
    app.state.repo = repo
    path, body = {
        "copilot": ("/api/copilot/chat", {"scope": "feed", "question": "芯片"}),
        "extract": (f"/api/items/{item.id}/extract", {}),
        "analyze": (f"/api/items/{item.id}/analyze", {}),
        "resummarize": ("/api/items/resummarize", {}),
        "fetch": ("/api/fetch/run", {"source_id": source.id}),
    }[operation]
    monkeypatch.setattr("app.api.routes.run_fetch", AsyncMock(return_value=pipeline.FetchRunResult()))
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        task = asyncio.create_task(client.post(path, json=body))
        try:
            assert await asyncio.to_thread(started.wait, 1)
            health = await asyncio.wait_for(client.get("/api/health"), timeout=0.5)
            assert health.status_code == 200 and not task.done()
        finally:
            release.set()
            await task


async def test_pipeline_repository_calls_run_off_event_loop(repo, monkeypatch):
    source = repo.create_source("离线源", "rss", {})
    loop_thread = threading.get_ident()
    checked = set()
    for name in ["list_sources", "find_cached_scoring", "get_existing_fingerprints",
                 "insert_items", "update_source_fetch_status"]:
        original = getattr(repo, name)

        def checked_call(*args, _name=name, _original=original, **kwargs):
            assert threading.get_ident() != loop_thread
            checked.add(_name)
            return _original(*args, **kwargs)

        monkeypatch.setattr(repo, name, checked_call)
    collector = type("OfflineCollector", (), {})()
    collector.fetch = AsyncMock(return_value=[CollectedItem(fingerprint="a", title="开源芯片", url="")])
    monkeypatch.setattr(pipeline, "get_collector", lambda _: collector)
    result = await pipeline.run_fetch(repo, source.id)
    assert result.new_items == 1 and not result.errors
    assert len(checked) == 5
    collector.fetch.side_effect = ValueError("离线错误")
    failed = await pipeline.run_fetch(repo, source.id)
    assert len(failed.errors) == 1


def test_local_batch_performance_baseline(repo, record_property):
    source = repo.create_source("性能样本", "rss", {})
    start = time.perf_counter()
    repo.insert_items([ItemCreate(
        source_id=source.id, fingerprint=str(n), title=f"动态 {n}", url=f"https://test/{n // 2}",
        summary="开源芯片" if n % 100 == 0 else "普通产品", raw_content="样本正文" * 20,
        tags=["技术"], score=1 + n % 10,
    ) for n in range(2000)])
    seeded = time.perf_counter()
    page, total = repo.list_items(limit=20)
    paged = time.perf_counter()
    hits, matched = repo.list_items(q="芯片", limit=20)
    searched = time.perf_counter()
    assert len(page) == 20 and total == 1000
    assert len(hits) == matched == 20
    assert paged - seeded < 0.5
    assert searched - paged < 0.5
    assert searched - start < 3.0
    record_property("baseline_ms", json.dumps({
        "seed": (seeded - start) * 1000, "page": (paged - seeded) * 1000,
        "cjk_search": (searched - paged) * 1000,
    }))
