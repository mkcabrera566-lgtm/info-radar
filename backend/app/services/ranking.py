"""Deterministic offline matching and explainable preference ranking."""

import re

from app.models import FeedbackRuleOut, ItemOut, TopicOut


def keyword_matches_text(keyword: str, text: str) -> bool:
    word = keyword.strip().casefold()
    if not word:
        return False
    text = text.casefold()
    if re.fullmatch(r"[a-z0-9_]+", word):
        return bool(re.search(r"(?<![a-z0-9_])" + re.escape(word) + r"(?![a-z0-9_])", text))
    return word in text


def evaluate_item_ranking(
    item: ItemOut, *, topic: TopicOut | None, feedback_rules: list[FeedbackRuleOut],
) -> tuple[bool, int, list[str]]:
    tags = {tag.strip().casefold() for tag in item.tags}

    def matches(word, *, summary=False):
        return (word.strip().casefold() in tags or keyword_matches_text(word, item.title)
                or (summary and keyword_matches_text(word, item.summary)))

    if topic and any(matches(word) for word in topic.exclude_keywords):
        return False, item.score, []
    reasons = []
    topic_delta = 0
    hit = False
    if topic:
        for word in topic.keywords:
            if matches(word, summary=True):
                hit = True
                if topic_delta < 4:
                    topic_delta += 2
                    reasons.append(f"命中专题词「{word}」(+2)")
        if item.source_id in topic.preferred_source_ids:
            hit = True
            topic_delta += 1
            reasons.append(f"偏好信息源「{item.source_name}」(+1)")
    feedback_delta = 0
    topic_boost = False
    for rule in feedback_rules:
        applicable = (rule.scope == "global"
                      or (rule.scope == "topic" and topic and rule.scope_id == topic.id)
                      or (rule.scope == "source" and rule.scope_id == item.source_id))
        value = rule.target_value.strip().casefold()
        matched = (value in tags if rule.target_type == "tag" else
                   value == str(item.source_id) if rule.target_type == "source" else matches(value))
        if not applicable or not matched:
            continue
        boost = rule.sentiment == "boost"
        topic_boost |= rule.scope == "topic" and boost
        feedback_delta += 2 if boost else -2
        scope = {"global": "全局", "topic": "专题", "source": "信息源"}[rule.scope]
        target = (f"#{rule.target_value}" if rule.target_type == "tag" else
                  f"信息源「{item.source_name}」" if rule.target_type == "source" else
                  f"「{rule.target_value}」")
        reason = f"{scope}反馈{'提权' if boost else '降权'} {target} ({'+2' if boost else '-2'})"
        if rule.reason:
            reason += f"（{rule.reason}）"
        reasons.append(reason)
    included = not (topic and (topic.keywords or topic.preferred_source_ids)
                    and not hit and not topic_boost)
    feedback_delta = max(-4, min(4, feedback_delta))
    effective = max(1, min(10, item.score + topic_delta + feedback_delta))
    return included, effective, [f"基础分 {item.score}", *reasons] if reasons else []
