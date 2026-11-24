import asyncio
from datetime import UTC, datetime

import httpx

from app.collectors.base import USER_AGENT, BaseCollector, make_fingerprint
from app.models import CollectedItem

API_URL = "https://hacker-news.firebaseio.com/v0"


class HackerNewsCollector(BaseCollector):
    async def fetch(self, config: dict) -> list[CollectedItem]:
        limit = max(0, int(config.get("limit", 30)))
        semaphore = asyncio.Semaphore(5)
        async with httpx.AsyncClient(timeout=15.0, headers={"User-Agent": USER_AGENT}) as client:
            response = await client.get(f"{API_URL}/topstories.json")
            response.raise_for_status()

            async def fetch_item(identifier):
                async with semaphore:
                    detail = await client.get(f"{API_URL}/item/{identifier}.json")
                    detail.raise_for_status()
                    story = detail.json()
                if not story or story.get("deleted") or story.get("dead"):
                    return None
                url = story.get("url") or f"https://news.ycombinator.com/item?id={identifier}"
                timestamp = story.get("time")
                published = (
                    (datetime.fromtimestamp(timestamp, UTC).isoformat().replace("+00:00", "Z"))
                    if timestamp is not None
                    else None
                )
                return CollectedItem(
                    fingerprint=make_fingerprint("hackernews", url, str(identifier)),
                    title=story.get("title") or "",
                    url=url,
                    raw_content=story.get("text") or "",
                    published_at=published,
                )

            # Await every request before the client is closed, including after an error.
            results = await asyncio.gather(
                *(fetch_item(identifier) for identifier in response.json()[:limit]),
                return_exceptions=True,
            )
            for result in results:
                if isinstance(result, BaseException):
                    raise result
            return [item for item in results if item is not None]
