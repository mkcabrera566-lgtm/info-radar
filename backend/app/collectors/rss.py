import calendar
from datetime import UTC, datetime

import feedparser
import httpx

from app.collectors.base import USER_AGENT, BaseCollector, make_fingerprint
from app.models import CollectedItem


class RSSCollector(BaseCollector):
    async def fetch(self, config: dict) -> list[CollectedItem]:
        async with httpx.AsyncClient(
            timeout=15.0, headers={"User-Agent": USER_AGENT}, follow_redirects=True
        ) as client:
            response = await client.get(config["url"])
            response.raise_for_status()
        feed = feedparser.parse(response.content)
        if feed.bozo and not feed.entries:
            raise ValueError(f"Invalid RSS/Atom feed: {feed.bozo_exception}")
        items = []
        for entry in feed.entries:
            url = entry.get("link") or ""
            external_id = entry.get("id") or entry.get("guid")
            if not url and not external_id:
                continue
            timestamp = entry.get("published_parsed") or entry.get("updated_parsed")
            published = (
                (
                    datetime.fromtimestamp(calendar.timegm(timestamp), UTC)
                    .isoformat()
                    .replace("+00:00", "Z")
                )
                if timestamp
                else None
            )
            content = entry.get("content") or []
            raw = content[0].get("value", "") if content else entry.get("summary", "")
            items.append(
                CollectedItem(
                    fingerprint=make_fingerprint("rss", url, external_id),
                    title=entry.get("title") or "",
                    url=url,
                    raw_content=raw or "",
                    published_at=published,
                )
            )
        return items
