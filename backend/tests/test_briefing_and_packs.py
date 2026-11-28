"""Tests for UX-02 daily briefing digest enhancements and curated source packs."""

from datetime import UTC, datetime, timedelta

import httpx
from fastapi.testclient import TestClient

from app.config import settings
from app.db import RadarRepository
from app.main import create_app
from app.models import ItemCreate


def _make_client(tmp_path):
    db_path = tmp_path / "ux02.db"
    repo = RadarRepository(db_path)
    repo.init_db(seed_defaults=False)
    app = create_app(repo=repo, seed_defaults=False)
    return app, repo


def test_source_packs_list_and_idempotent_install(tmp_path):
    app, repo = _make_client(tmp_path)
    # Pre-seed one source that overlaps with engineering-arch pack
    repo.create_source("Hacker News Top", "hackernews", {"limit": 30}, category="软件工程")

    with TestClient(app) as client:
        packs_resp = client.get("/api/source-packs")
        assert packs_resp.status_code == 200
        packs = packs_resp.json()
        assert len(packs) >= 6

        macro_pack = next(p for p in packs if p["id"] == "macro-geopolitics")
        assert macro_pack["category"] == "政治经济"
        assert macro_pack["total_count"] >= 8
        macro_install = client.post("/api/source-packs/macro-geopolitics/install")
        assert macro_install.status_code == 200
        assert macro_install.json()["imported"] == macro_pack["total_count"]
        assert macro_install.json()["errors"] == []

        eng_pack = next(p for p in packs if p["id"] == "engineering-arch")
        assert eng_pack["installed_count"] == 1
        assert eng_pack["total_count"] > 1
        hn_entry = next(s for s in eng_pack["sources"] if s["type"] == "hackernews")
        assert hn_entry["installed"] is True

        # First install skips already-installed HN and imports the rest
        install_resp = client.post("/api/source-packs/engineering-arch/install")
        assert install_resp.status_code == 200
        result = install_resp.json()
        assert result["imported"] == eng_pack["total_count"] - 1
        assert result["skipped"] == 1
        assert result["errors"] == []

        # Second install is completely idempotent
        second_resp = client.post("/api/source-packs/engineering-arch/install")
        assert second_resp.status_code == 200
        second = second_resp.json()
        assert second["imported"] == 0
        assert second["skipped"] == eng_pack["total_count"]
        assert second["errors"] == []

        # Listing again reflects full installation
        refreshed = next(
            p for p in client.get("/api/source-packs").json() if p["id"] == "engineering-arch"
        )
        assert refreshed["installed_count"] == refreshed["total_count"]

        # Unknown pack returns 404
        assert client.post("/api/source-packs/non-existent/install").status_code == 404


def test_digest_today_enriched_stats_and_dedup(tmp_path):
    app, repo = _make_client(tmp_path)
    s1 = repo.create_source("AI Feed", "rss", {"url": "https://a.example/rss"}, category="AI 前沿")
    s2 = repo.create_source("Eng Feed", "rss", {"url": "https://b.example/rss"}, category="软件工程")
    now = datetime.now(UTC).isoformat().replace("+00:00", "Z")

    repo.insert_items([
        ItemCreate(
            source_id=s1.id, fingerprint="fp1", title="LLM Agent Breakthrough",
            url="https://news.example/agent?utm_source=a",
            canonical_url="https://news.example/agent",
            summary="核心突破摘要", score=9, tags=["LLM", "Agent"], fetched_at=now,
        ),
        # Duplicate canonical_url from another source should fold and not double-count
        ItemCreate(
            source_id=s2.id, fingerprint="fp2", title="LLM Agent Breakthrough (Mirror)",
            url="https://news.example/agent?utm_source=b",
            canonical_url="https://news.example/agent",
            summary="镜像摘要", score=8, tags=["LLM", "Agent"], fetched_at=now,
        ),
        ItemCreate(
            source_id=s2.id, fingerprint="fp3", title="Rust Async Deep Dive",
            url="https://rust.example/async", canonical_url="https://rust.example/async",
            summary="异步性能分析", score=7, tags=["Rust", "llm"], fetched_at=now,
        ),
        ItemCreate(
            source_id=s2.id, fingerprint="fp4", title="Minor Patch Note",
            url="https://rust.example/patch", canonical_url="https://rust.example/patch",
            summary="小版本修复", score=4, tags=["Misc"], fetched_at=now,
        ),
    ])

    # Mark the Rust item as read
    items, _ = repo.list_items(dedup=False)
    rust_item = next(i for i in items if i.title == "Rust Async Deep Dive")
    repo.update_item_flags(rust_item.id, is_read=True)

    with TestClient(app) as client:
        resp = client.get("/api/digest/today")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total_today"] == 3
        assert data["high_score_count"] == 2
        assert data["unread_high_score_count"] == 1
        assert data["fallback_items"] == []
        assert "3 条去重信号" in data["briefing_headline"]
        assert "2 条高分精选" in data["briefing_headline"]

        cats = {c["category"]: c for c in data["category_breakdown"]}
        assert cats["AI 前沿"] == {"category": "AI 前沿", "total": 1, "high_score": 1}
        assert cats["软件工程"] == {"category": "软件工程", "total": 2, "high_score": 1}

        tags = {t["tag"].casefold(): t["count"] for t in data["hot_tags"]}
        assert tags["llm"] == 2
        assert tags["agent"] == 1
        assert tags["rust"] == 1


def test_digest_fallback_items_and_briefing_endpoint(tmp_path, monkeypatch):
    app, repo = _make_client(tmp_path)
    src = repo.create_source("AI Feed", "rss", {"url": "https://a.example/rss"}, category="AI 前沿")
    two_days_ago = (datetime.now(UTC) - timedelta(days=2)).isoformat().replace("+00:00", "Z")
    repo.insert_items([
        ItemCreate(
            source_id=src.id, fingerprint="old1", title="Recent High Signal Paper",
            url="https://arxiv.example/1", canonical_url="https://arxiv.example/1",
            summary="两天前的高分论文摘要", score=9, tags=["AI"], fetched_at=two_days_ago,
        ),
    ])

    monkeypatch.setattr(settings, "llm_api_key", "")
    with TestClient(app) as client:
        digest = client.get("/api/digest/today").json()
        assert digest["total_today"] == 0
        assert digest["high_score_count"] == 0
        assert len(digest["fallback_items"]) == 1
        assert digest["fallback_items"][0]["title"] == "Recent High Signal Paper"
        assert "近 7 天 1 条高价值动态" in digest["briefing_headline"]

        # Offline fallback briefing works without API key
        brief = client.post("/api/digest/briefing")
        assert brief.status_code == 200
        body = brief.json()
        assert body["mode"] == "fallback"
        assert body["item_count"] == 1
        assert "Recent High Signal Paper" in body["content"]

    # Mocked LLM mode
    monkeypatch.setattr(settings, "llm_api_key", "sk-test-key")

    async def fake_post(self, url, **kwargs):
        return httpx.Response(
            200,
            json={
                "choices": [
                    {"message": {"content": "### 核心态势\nAI 领域持续演进。"}}
                ]
            },
            request=httpx.Request("POST", url),
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)
    with TestClient(app) as client:
        brief = client.post("/api/digest/briefing")
        assert brief.status_code == 200
        body = brief.json()
        assert body["mode"] == "llm"
        assert "AI 领域持续演进" in body["content"]
