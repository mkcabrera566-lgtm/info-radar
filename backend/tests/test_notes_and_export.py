"""Offline acceptance tests for personal notes and Markdown reports."""

from datetime import UTC, datetime, timedelta
from itertools import product

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routes import router
from app.db import RadarRepository
from app.models import ItemCreate


@pytest.fixture
def repo(tmp_path):
    repository = RadarRepository(tmp_path / "notes.db")
    repository.init_db(seed_defaults=False)
    return repository


@pytest.fixture
def client(repo):
    # No lifespan scheduler or collectors: all endpoints use this isolated database.
    app = FastAPI()
    app.state.repo = repo
    app.include_router(router)
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def seeded(repo):
    source = repo.create_source("研究信号源", "rss", {}, category="人工智能")
    now = datetime.now(UTC)
    repo.insert_items([
        ItemCreate(source_id=source.id, fingerprint=str(index), title=title,
                   url=f"https://example.com/{index}", score=score, tags=["Agent", "研究"],
                   summary="独特摘要内容", fetched_at=fetched.isoformat())
        for index, (title, score, fetched) in enumerate([
            ("AI 今日高分", 9, now), ("AI 历史收藏", 8, now - timedelta(days=3)),
            ("AI 今日低分", 3, now), ("其他内容", 8, now),
        ], 1)
    ])
    repo.update_item_flags(2, is_starred=True)
    repo.update_item_flags(1, user_note="第一条个人洞见\n后续行动")
    repo.update_item_flags(3, user_note="第二条低分笔记", is_dismissed=True)
    for item_id in range(1, 5):
        repo.update_item_analysis(item_id, "独特深度分析")
    return repo.create_topic(name="智能体研究", question="智能体如何应用？", keywords=["AI"])


def test_notes_lifecycle_search_and_lightweight_list(client, repo):
    source = repo.create_source("源", "rss", {})
    repo.insert_items([ItemCreate(source_id=source.id, fingerprint="one", title="普通条目",
                                  url="https://example.com/one")])
    url = "/api/items/1"
    assert client.get(url).json()["user_note"] == ""
    assert client.get(url).json()["has_note"] is False
    response = client.patch(url, json={"user_note": "  量子计算 qubitmemo\n个人见解  "})
    assert response.status_code == 200
    saved = response.json()
    assert saved["user_note"] == "量子计算 qubitmemo\n个人见解"
    assert saved["has_note"] and saved["note_updated_at"].endswith("Z")
    for query in ["量子计算", "qubitmemo", "个人见解"]:
        page = client.get("/api/items", params={"q": query}).json()
        assert page["total"] == 1
        assert page["items"][0]["user_note"] == ""
        assert page["items"][0]["has_note"] is True
    with repo._connect() as connection:
        assert connection.execute(
            "SELECT count(*) FROM items_fts WHERE items_fts MATCH ?", ('"量子"',),
        ).fetchone()[0] == 1
    assert client.get(url).json()["user_note"] == saved["user_note"]
    assert client.get("/api/items?include_content=true").json()["items"][0]["user_note"] == saved["user_note"]
    assert client.patch(url, json={"is_read": True}).json()["note_updated_at"] == saved["note_updated_at"]
    updated = client.patch(url, json={"user_note": "新批注 replacementmemo"}).json()
    assert updated["note_updated_at"] >= saved["note_updated_at"]
    assert client.get("/api/items?q=qubitmemo").json()["total"] == 0
    assert client.get("/api/items?q=replacementmemo").json()["total"] == 1
    for _ in range(2):
        repo.init_db(seed_defaults=False)
        assert repo.get_item(1).user_note == updated["user_note"]
    cleared = client.patch(url, json={"user_note": " \n\t "}).json()
    assert (cleared["user_note"], cleared["note_updated_at"], cleared["has_note"]) == ("", None, False)
    assert client.get("/api/items?q=replacementmemo").json()["total"] == 0
    assert client.get("/api/items?q=新批注").json()["total"] == 0


@pytest.mark.parametrize(("scope", "titles"), [
    ("starred", ["AI 历史收藏"]), ("topic", ["AI 今日高分", "AI 历史收藏", "AI 今日低分"]),
    ("today", ["AI 今日高分", "其他内容"]), ("notes", ["AI 今日低分", "AI 今日高分"]),
])
def test_export_scopes(client, repo, seeded, scope, titles):
    # The dismissed low-score note remains in the personal notebook, not active views.
    if scope == "topic":
        repo.update_item_flags(3, is_dismissed=False)
    response = client.post("/api/export/markdown", json={"scope": scope, "topic_id": seeded.id})
    assert response.status_code == 200
    report = response.json()
    assert report["item_count"] == len(titles)
    assert report["filename"].endswith(".md")
    assert report["content"].startswith("# " + report["title"])
    for index, title in enumerate(titles, 1):
        assert f"### {index}. [{title}]" in report["content"]
    assert "生成日期" in report["content"] and "覆盖领域：人工智能" in report["content"]
    assert "高频标签：Agent" in report["content"]
    if scope == "topic":
        assert "智能体如何应用？" in report["content"] and "关注关键词：AI" in report["content"]


@pytest.mark.parametrize(("summary", "analysis", "notes"), list(product([False, True], repeat=3)))
def test_export_content_switches(client, seeded, summary, analysis, notes):
    report = client.post("/api/export/markdown", json={
        "scope": "notes", "title": "我的研究报告", "limit": 1,
        "include_ai_summary": summary, "include_deep_analysis": analysis, "include_notes": notes,
    }).json()
    assert report["item_count"] == 1 and report["title"] == "我的研究报告"
    assert ("独特摘要内容" in report["content"]) == summary
    assert ("独特深度分析" in report["content"]) == analysis
    assert ("第二条低分笔记" in report["content"]) == notes


def test_export_and_note_validation(client, seeded):
    assert client.post("/api/export/markdown", json={"scope": "topic"}).status_code == 422
    assert client.post("/api/export/markdown", json={"scope": "topic", "topic_id": 999}).status_code == 404
    for body in [{"scope": "bad"}, {"scope": "notes", "limit": 0},
                 {"scope": "notes", "limit": 101}, {"scope": "notes", "title": "长" * 121}]:
        assert client.post("/api/export/markdown", json=body).status_code == 422
    assert client.patch("/api/items/1", json={"user_note": "长" * 4001}).status_code == 422
    assert client.patch("/api/items/1", json={"user_note": "长" * 4000}).status_code == 200
    assert client.patch("/api/items/999", json={"user_note": "批注"}).status_code == 404


@pytest.mark.parametrize("scope", ["starred", "today", "notes"])
def test_empty_export(client, scope):
    response = client.post("/api/export/markdown", json={"scope": scope})
    assert response.status_code == 200
    assert response.json()["item_count"] == 0
    assert "暂无可导出" in response.json()["content"]


def test_legacy_migration_and_index_refresh(repo, client):
    source = repo.create_source("旧数据源", "rss", {})
    repo.insert_items([ItemCreate(source_id=source.id, fingerprint="legacy", title="历史条目",
                                  raw_content="legacybody", url="https://example.com/legacy")])
    with repo._connect() as connection:
        connection.execute("ALTER TABLE items DROP COLUMN user_note")
        connection.execute("ALTER TABLE items DROP COLUMN note_updated_at")
    for _ in range(2):
        repo.init_db(seed_defaults=False)
        item = repo.get_item(1)
        assert item.user_note == "" and item.note_updated_at is None and not item.has_note
    assert client.get("/api/items?q=legacybody").json()["total"] == 1
    repo.update_item_flags(1, user_note="持久批注 persistentmemo")
    repo.update_item_full_content(1, "新抓取全文")
    repo.update_item_scoring(1, 9, "新摘要", ["新标签"])
    assert client.get("/api/items?q=persistentmemo").json()["total"] == 1
    assert client.get("/api/items?q=持久批注").json()["total"] == 1


def test_notes_keep_duplicate_and_muted_entries_in_save_order(repo, client, seeded):
    source = repo.create_source("重复源", "rss", {})
    repo.insert_items([ItemCreate(source_id=source.id, fingerprint="duplicate", title="广告副本",
                                  url="https://example.com/1")])
    repo.create_mute_rule("广告")
    repo.update_item_flags(5, user_note="副本笔记")
    repo.update_item_flags(1, user_note="最新笔记")
    # Equal timestamps use the item ID as the deterministic tie-breaker.
    with repo._connect() as connection:
        connection.execute("UPDATE items SET note_updated_at=? WHERE id IN (1,5)",
                           ("2099-01-01T00:00:00.000000Z",))
    report = client.post("/api/export/markdown", json={"scope": "notes"}).json()
    assert report["item_count"] == 3
    assert "### 1. [广告副本]" in report["content"]
    assert "### 2. [AI 今日高分]" in report["content"]
    assert "副本笔记" in report["content"] and "第二条低分笔记" in report["content"]


def test_report_markdown_links_and_filename(repo, client):
    source = repo.create_source("源", "rss", {})
    repo.insert_items([ItemCreate(source_id=source.id, fingerprint="link", title="报告 [草稿]",
                                  url="https://example.com/a(b) c")])
    repo.update_item_flags(1, is_starred=True, user_note="第一行\n第二行")
    report = client.post("/api/export/markdown", json={"scope": "starred", "title": '研究:/报告?'}).json()
    assert report["filename"] == "研究--报告-.md"
    assert "https://example.com/a%28b%29%20c" in report["content"]
    assert "> **个人批注**：第一行\n> 第二行" in report["content"]
