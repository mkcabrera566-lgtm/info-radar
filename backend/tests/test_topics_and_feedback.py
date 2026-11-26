"""Offline acceptance coverage for topics and reversible ranking."""

import pytest

from app.db import RadarRepository
from app.models import ItemCreate


@pytest.fixture
def repo(tmp_path):
    repository = RadarRepository(tmp_path / "topics.db")
    repository.init_db(seed_defaults=False)
    return repository


def test_topic_profile_and_versions(repo):
    before = repo.get_topic_profile_fingerprint()
    topic = repo.create_topic(name="研究", keywords=["AI"])
    assert topic.version == 1
    assert repo.get_topic_profile_fingerprint() != before
    assert repo.update_topic(topic.id, name="研究").version == 1
    changed = repo.update_topic(topic.id, keywords=["Rust"])
    assert changed.version == 2
    assert changed.updated_at != topic.updated_at
    from app.services.scorer import build_score_cache_key

    def key(profile):
        return build_score_cache_key("url", "title", "body", [], model="rule",
                                     expected_mode="rule", topic_profile_hash=profile)

    assert key(before) != key(repo.get_topic_profile_fingerprint())
    repo.update_topic(topic.id, enabled=False)
    assert repo.get_topic_profile_fingerprint() == before
    repo.init_db(seed_defaults=False)
    assert len(repo.list_topics()) == 1


def test_word_boundaries():
    from app.services.ranking import keyword_matches_text
    from app.services.scorer import _rule_score
    assert not keyword_matches_text("ai", "email railway ai_tools")
    assert keyword_matches_text("AI", "An AI agent")
    assert keyword_matches_text("人工智能", "研究人工智能应用")
    assert keyword_matches_text("C++", "Learn C++20")
    assert _rule_score("email", "", ["AI"]).score == 4


def seed_items(repo):
    a = repo.create_source("研究源", "rss", {})
    b = repo.create_source("其他源", "rss", {})
    repo.insert_items([
        ItemCreate(source_id=a.id, fingerprint="a", title="Agent AI", url="https://test/a",
                   score=5, tags=["Rust"], fetched_at="2026-01-04T00:00:00Z"),
        ItemCreate(source_id=b.id, fingerprint="b", title="email 广告", url="https://test/b",
                   score=7, tags=["广告"], fetched_at="2026-01-02T00:00:00Z"),
        ItemCreate(source_id=b.id, fingerprint="c", title="unrelated", url="https://test/c",
                   score=6, fetched_at="2026-01-03T00:00:00Z"),
    ])
    return a, b


def test_topic_ranking_filter_and_pagination(repo):
    a, b = seed_items(repo)
    topic = repo.create_topic(name="Agents", keywords=["Agent", "AI"],
                              exclude_keywords=["广告"], preferred_source_ids=[a.id])
    items, total = repo.list_items(topic_id=topic.id, limit=1)
    assert total == 1 and items[0].effective_score == 10
    assert items[0].score_reasons == ["基础分 5", "命中专题词「Agent」(+2)",
                                      "命中专题词「AI」(+2)", "偏好信息源「研究源」(+1)"]
    assert repo.list_items(topic_id=topic.id)[0] == items
    assert repo.list_items(topic_id=topic.id, offset=1)[0] == []
    with pytest.raises(LookupError):
        repo.list_items(topic_id=9999)
    rule = repo.create_feedback_rule(scope="topic", scope_id=topic.id, target_type="source",
                                     target_value=str(b.id), sentiment="boost")
    assert repo.list_items(topic_id=topic.id)[1] == 2
    repo.delete_feedback_rule(rule.id)
    assert repo.list_items(topic_id=topic.id)[1] == 1


def test_scopes_reversal_and_bookmarks(repo):
    a, b = seed_items(repo)
    original, _ = repo.list_items()
    target = next(item for item in original if item.source_id == a.id)
    topic = repo.create_topic(name="范围")
    rule = repo.create_feedback_rule(scope="topic", scope_id=topic.id, target_type="tag",
                                     target_value="rust", sentiment="boost", reason="研究需要")
    assert repo.list_items()[0] == original
    assert repo.list_items(topic_id=topic.id)[0][0].id == target.id
    assert repo.delete_feedback_rule(rule.id)
    assert repo.list_items(topic_id=topic.id)[0] == original
    rule = repo.create_feedback_rule(scope="global", target_type="tag", target_value="Rust",
                                     sentiment="boost")
    assert repo.list_items()[0][0].id == target.id
    assert repo.list_items(limit=1, offset=1)[1] == 3
    repo.delete_feedback_rule(rule.id)
    rule = repo.create_feedback_rule(scope="source", scope_id=b.id, target_type="keyword",
                                     target_value="Agent", sentiment="demote")
    assert repo.list_items()[0] == original
    repo.delete_feedback_rule(rule.id)
    rule = repo.create_feedback_rule(scope="source", scope_id=a.id, target_type="source",
                                     target_value=str(a.id), sentiment="demote")
    assert next(i for i in repo.list_items()[0] if i.id == target.id).effective_score == 3
    repo.delete_feedback_rule(rule.id)
    repo.update_item_flags(target.id, is_starred=True)
    assert repo.list_feedback_rules() == []
    assert repo.list_items()[0][0].id == original[0].id


def test_cascades_and_duplicates(repo):
    from app.db import DuplicateFeedbackRuleError, DuplicateTopicError
    topic = repo.create_topic(name="研究")
    with pytest.raises(DuplicateTopicError):
        repo.create_topic(name="研究")
    source = repo.create_source("源", "rss", {})
    kwargs = {"scope": "topic", "scope_id": topic.id, "target_type": "tag",
              "target_value": "Rust", "sentiment": "boost"}
    repo.create_feedback_rule(**kwargs)
    with pytest.raises(DuplicateFeedbackRuleError):
        repo.create_feedback_rule(**{**kwargs, "target_value": " RUST "})
    with pytest.raises(LookupError):
        repo.create_feedback_rule(**{**kwargs, "scope_id": 999})
    repo.create_feedback_rule(scope="source", scope_id=source.id, target_type="tag",
                              target_value="AI", sentiment="boost")
    assert repo.delete_topic(topic.id)
    assert len(repo.list_feedback_rules()) == 1
    repo.delete_source(source.id)
    assert repo.list_feedback_rules() == []


@pytest.mark.parametrize(("sentiment", "effective"), [("boost", 9), ("demote", 1)])
def test_feedback_caps_and_scope_isolation(repo, sentiment, effective):
    from app.services.ranking import evaluate_item_ranking
    a, _ = seed_items(repo)
    item = next(i for i in repo.list_items()[0] if i.source_id == a.id)
    topic = repo.create_topic(name="当前")
    other_topic = repo.create_topic(name="其他")
    for scope, scope_id in [("global", None), ("topic", topic.id), ("source", a.id)]:
        repo.create_feedback_rule(scope=scope, scope_id=scope_id, target_type="tag",
                                  target_value="Rust", sentiment=sentiment, reason="可解释")
    repo.create_feedback_rule(scope="topic", scope_id=other_topic.id, target_type="keyword",
                              target_value="Agent", sentiment="demote")
    included, score, reasons = evaluate_item_ranking(
        item, topic=topic, feedback_rules=repo.list_feedback_rules(),
    )
    assert included and score == effective
    assert reasons[0] == "基础分 5" and len(reasons) == 4
    assert all("可解释" in reason for reason in reasons[1:])
    assert evaluate_item_ranking(item, topic=None, feedback_rules=[])[1:] == (5, [])


def test_topic_matching_fields_and_caps(repo):
    from app.services.ranking import evaluate_item_ranking
    a, _ = seed_items(repo)
    item = next(i for i in repo.list_items()[0] if i.source_id == a.id)
    topic = repo.create_topic(name="字段", keywords=["Agent", "AI", "Rust", "研究"],
                              exclude_keywords=["广告"])
    item.summary = "研究 广告"
    assert evaluate_item_ranking(item, topic=topic, feedback_rules=[])[1] == 9
    item.title = "email"
    item.tags = ["AI tools"]
    item.summary = ""
    assert not evaluate_item_ranking(item, topic=topic, feedback_rules=[])[0]
    item.tags = ["广告"]
    assert evaluate_item_ranking(item, topic=topic, feedback_rules=[]) == (False, 5, [])


def test_ranking_after_sql_filters_dedup_and_large_pages(repo):
    a, b = seed_items(repo)
    topic = repo.create_topic(name="全集")
    repo.create_feedback_rule(scope="global", target_type="source", target_value=str(a.id),
                              sentiment="boost")
    # No hidden 200-row candidate cap before preference ranking or pagination.
    repo.insert_items([ItemCreate(source_id=b.id, fingerprint=f"bulk-{index}",
                                 title=f"bulk {index}", score=4, url=f"https://bulk/{index}")
                       for index in range(210)])
    assert repo.list_items(topic_id=topic.id, limit=1, offset=212)[1] == 213
    assert len(repo.list_items(topic_id=topic.id, limit=1, offset=212)[0]) == 1
    repo.insert_items([ItemCreate(source_id=b.id, fingerprint="duplicate", title="Agent AI",
                                 tags=["Rust"], score=4, url="https://test/a")])
    items, total = repo.list_items(topic_id=topic.id, tag="RUST")
    assert total == 1 and items[0].duplicate_count == 2
    assert len(items[0].related_sources) == 1
    assert repo.list_items(topic_id=topic.id, source_id=b.id, tag="Rust")[1] == 1
    assert repo.list_items(topic_id=topic.id, min_score=7)[1] == 1
    assert repo.list_items(topic_id=topic.id, q="广告")[1] == 1
    assert repo.list_items(topic_id=topic.id, sort_by="latest", tag="Rust")[0][0].source_id == b.id
    item = repo.list_items(topic_id=topic.id, source_id=a.id)[0][0]
    repo.update_item_flags(item.id, is_dismissed=True, is_starred=True)
    assert repo.list_items(topic_id=topic.id, source_id=a.id)[1] == 0
    assert repo.list_items(topic_id=topic.id, is_starred=True)[1] == 1
    assert repo.list_items(topic_id=topic.id, noise_mode="dismissed")[1] == 1


async def test_pipeline_uses_changed_topic_profile(repo, monkeypatch):
    from unittest.mock import AsyncMock

    import httpx

    from app.config import settings
    from app.models import CollectedItem
    from app.services import pipeline
    from app.services.scorer import ScoreResult

    async def blocked(*args, **kwargs):
        raise AssertionError("Unexpected external HTTP request")

    monkeypatch.setattr(httpx.AsyncClient, "send", blocked)
    monkeypatch.setattr(settings, "llm_api_key", "")
    topic = repo.create_topic(name="缓存", keywords=["AI"])
    collector = AsyncMock()
    collector.fetch.return_value = [CollectedItem(fingerprint="a", title="AI",
                                                 url="https://cache/a", raw_content="内容")]
    scorer = AsyncMock(return_value=ScoreResult(score=7, summary="摘要", tags=["AI"]))
    monkeypatch.setattr(pipeline, "get_collector", lambda source_type: collector)
    monkeypatch.setattr(pipeline, "score_and_summarize", scorer)
    repo.create_source("A", "rss", {})
    await pipeline.run_fetch(repo)
    repo.create_source("B", "rss", {})
    await pipeline.run_fetch(repo)
    assert scorer.await_count == 1
    repo.update_topic(topic.id, keywords=["Rust"])
    repo.create_source("C", "rss", {})
    await pipeline.run_fetch(repo)
    assert scorer.await_count == 2
