"""Offline Markdown reports using the same filters as the reading views."""

import re
from collections import Counter
from datetime import UTC, datetime, time
from typing import Literal
from urllib.parse import quote

from pydantic import BaseModel, Field, model_validator

from app.db import RadarRepository


class MarkdownExportRequest(BaseModel):
    scope: Literal["starred", "topic", "today", "notes"]
    topic_id: int | None = Field(default=None, gt=0)
    title: str | None = Field(default=None, max_length=120)
    include_ai_summary: bool = True
    include_deep_analysis: bool = False
    include_notes: bool = True
    limit: int = Field(default=30, ge=1, le=100)

    @model_validator(mode="after")
    def require_topic(self):
        if self.scope == "topic" and self.topic_id is None:
            raise ValueError("请选择研究专题")
        return self


class MarkdownExportResponse(BaseModel):
    filename: str
    title: str
    item_count: int
    content: str


def _inline(text: str) -> str:
    """Keep external titles and metadata on one Markdown line."""
    text = " ".join(text.split())
    return re.sub(r"([\\`*\[\]<>_#])", r"\\\1", text)


def export_markdown(repo: RadarRepository, body: MarkdownExportRequest) -> MarkdownExportResponse:
    now = datetime.now().astimezone()
    date = now.date().isoformat()
    topic = repo.get_topic(body.topic_id) if body.scope == "topic" else None
    if body.scope == "topic" and topic is None:
        raise LookupError("专题不存在")
    options = {"include_content": True, "limit": body.limit}
    if body.scope == "starred":
        options["is_starred"] = True
    elif body.scope == "topic":
        options["topic_id"] = body.topic_id
    elif body.scope == "today":
        options.update(min_score=7, since=datetime.combine(
            now.date(), time.min,
        ).astimezone(UTC).isoformat())
    else:
        options["has_note_only"] = True
    items, _ = repo.list_items(**options)
    titles = {
        "starred": f"个人收藏情报研报（{date}）",
        "topic": f"专题研报：{topic.name}" if topic else "专题研报",
        "today": f"今日情报精选研报（{date}）",
        "notes": f"个人阅读批注合集（{date}）",
    }
    title = " ".join((body.title or "").split()) or titles[body.scope]
    categories = list(dict.fromkeys(item.source_category for item in items))
    tags = Counter(tag for item in items for tag in item.tags)
    lines = [f"# {_inline(title)}", "", f"- 生成日期：{now.isoformat(timespec='seconds')}",
             f"- 条目数：{len(items)}", f"- 覆盖领域：{'、'.join(map(_inline, categories)) or '暂无'}",
             "- 高频标签：" + ("、".join(f"{_inline(tag)}（{count}）"
                                      for tag, count in tags.most_common(8)) or "暂无")]
    if topic:
        lines += [f"- 专题研究问题：{_inline(topic.question) or '暂未设置'}",
                  f"- 关注关键词：{'、'.join(map(_inline, topic.keywords)) or '暂未设置'}"]
    lines += ["", "## 情报条目", ""]
    if not items:
        lines += ["当前范围暂无可导出的情报，收藏文章或添加个人批注后再来生成研报。", ""]
    for index, item in enumerate(items, 1):
        # Encode Markdown delimiters so links work in the built-in preview as well.
        url = quote(item.url.replace("\n", "").replace("\r", ""), safe=":/?#@!$&'*+,;=%~-._")
        heading = _inline(item.title)
        if re.match(r"^https?://", url, re.IGNORECASE):
            heading = f"[{heading}]({url})"
        lines += [f"### {index}. {heading}", "",
                  (f"来源：{_inline(item.source_name)} · 领域：{_inline(item.source_category)} · "
                   f"评分：{item.effective_score}/10 · 时间：{item.published_at or item.fetched_at}"),
                  "", "标签：" + ("、".join(f"#{_inline(tag)}" for tag in item.tags) or "无"), ""]
        if body.include_notes and item.user_note.strip():
            lines += ["> **个人批注**：" + item.user_note.replace("\n", "\n> "), ""]
        if body.include_ai_summary and item.summary.strip():
            lines += ["#### AI 摘要", "", item.summary, ""]
        if body.include_deep_analysis and item.deep_analysis.strip():
            lines += ["#### AI 深度精读", "", item.deep_analysis, ""]
    filename = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "-", title).strip(" .") or "info-radar"
    return MarkdownExportResponse(filename=f"{filename}.md", title=title,
                                  item_count=len(items), content="\n".join(lines))
