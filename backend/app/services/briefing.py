"""Daily intelligence briefing generation with deterministic offline fallback."""

import json
import logging
from collections import Counter

import httpx

from app.config import settings
from app.models import DigestCategoryStat, DigestTagStat, ItemOut

logger = logging.getLogger(__name__)


def build_briefing_headline(
    total_today: int,
    high_score_count: int,
    category_breakdown: list[DigestCategoryStat],
    hot_tags: list[DigestTagStat],
    fallback_count: int,
) -> str:
    if total_today == 0:
        if fallback_count > 0:
            return (
                f"今日尚未捕获新信号，已为你备好近 7 天 {fallback_count} 条高价值动态，"
                "点击「立即抓取」获取今日最新情报。"
            )
        return "今日情报雷达尚未启动，点击「精选订阅源包」一键配置信息源，再点击「立即抓取」即可开启每日简报。"

    parts = [f"今日共捕获 {total_today} 条去重信号"]
    if high_score_count > 0:
        parts.append(f"筛选出 {high_score_count} 条高分精选（≥7 分）")
    else:
        parts.append("暂未出现 ≥7 分高分信号")

    if category_breakdown:
        top_cats = "、".join(stat.category for stat in category_breakdown[:2])
        parts.append(f"主要聚焦于 {top_cats}")

    if hot_tags:
        tags_text = " ".join(f"#{stat.tag}" for stat in hot_tags[:3])
        parts.append(f"热门主题 {tags_text}")

    return "，".join(parts) + "。"


def _fallback_briefing(date_str: str, items: list[ItemOut], is_fallback_window: bool) -> str:
    if not items:
        return (
            f"### {date_str} 今日情报晨报\n\n"
            "当前暂无可供汇总的高分条目。建议先通过 **精选订阅源包** 添加高质量信息源，然后点击顶部 **立即抓取**。"
        )

    categories = Counter(item.source_category for item in items)
    top_cats = "、".join(cat for cat, _ in categories.most_common(3))
    tags = Counter(tag for item in items for tag in item.tags if tag.strip())
    top_tags = " ".join(f"`#{tag}`" for tag, _ in tags.most_common(5))

    scope_note = (
        "（今日尚无 ≥7 分新条目，以下基于近 7 天高分动态汇总）"
        if is_fallback_window
        else f"（基于今日 {len(items)} 条高分精选信号自动提炼）"
    )
    lines = [
        f"### 核心态势 {scope_note}",
        f"- 重点覆盖领域：**{top_cats}**" + (f"；高频主题：{top_tags}" if top_tags else "") + "。",
        "",
        "### 重点信号速览",
    ]
    for idx, item in enumerate(items[:6], start=1):
        summary = item.summary.strip() or "点击左侧条目可查看原文与 AI 深度精读。"
        if len(summary) > 120:
            summary = summary[:119].rstrip() + "…"
        lines.append(
            f"{idx}. **[{item.score}分] {item.title}**（{item.source_name}）— {summary}"
        )

    lines.extend([
        "",
        "### 建议行动",
        "- 优先点开分值 ≥8 的条目进行精读，或使用右侧 **AI Copilot** 跨条目追问关键影响。",
    ])
    return "\n".join(lines)


async def generate_daily_briefing(
    date_str: str,
    items: list[ItemOut],
    *,
    is_fallback_window: bool = False,
) -> tuple[str, str]:
    """Return (markdown_content, mode) where mode is 'llm' or 'fallback'."""
    selected = items[:12]
    if not selected:
        return _fallback_briefing(date_str, [], is_fallback_window), "fallback"

    if settings.llm_api_key.strip():
        try:
            payload = [
                {
                    "title": item.title,
                    "source": item.source_name,
                    "category": item.source_category,
                    "score": item.score,
                    "tags": item.tags[:4],
                    "summary": item.summary[:300],
                }
                for item in selected
            ]
            window_hint = "近 7 天高分精选（今日暂未抓取到新条目）" if is_fallback_window else f"{date_str} 今日高分精选"
            async with httpx.AsyncClient(timeout=25.0) as client:
                response = await client.post(
                    f"{settings.llm_base_url.rstrip('/')}/chat/completions",
                    headers={"Authorization": f"Bearer {settings.llm_api_key}"},
                    json={
                        "model": settings.llm_model,
                        "messages": [
                            {
                                "role": "system",
                                "content": (
                                    "你是一位资深的科技与宏观情报主编。请根据提供的多源高分动态，撰写一份克制、高密度的中文 Markdown《今日情报晨报》。"
                                    "要求严格包含三个二级/三级标题部分：\n"
                                    "1. `### 核心态势`（2~3句话总览今日主线与趋势）\n"
                                    "2. `### 重点事件速览`（3~5条最重要的信号，每条用加粗小标题+一句话说清核心价值）\n"
                                    "3. `### 值得持续跟踪`（1~2条跨条目的延伸判断或行动建议）\n"
                                    "严禁编造输入中不存在的事实，不要输出免责声明或客套话。"
                                ),
                            },
                            {
                                "role": "user",
                                "content": json.dumps(
                                    {"date": date_str, "window": window_hint, "items": payload},
                                    ensure_ascii=False,
                                ),
                            },
                        ],
                    },
                )
                response.raise_for_status()
                content = response.json()["choices"][0]["message"]["content"]
                if isinstance(content, str) and content.strip():
                    return content.strip(), "llm"
        except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError):
            logger.warning("LLM daily briefing generation failed; falling back to local summary")

    return _fallback_briefing(date_str, selected, is_fallback_window), "fallback"
