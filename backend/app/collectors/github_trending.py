from datetime import UTC, datetime, timedelta

import httpx

from app.collectors.base import USER_AGENT, BaseCollector, make_fingerprint
from app.models import CollectedItem


class GitHubTrendingCollector(BaseCollector):
    async def fetch(self, config: dict) -> list[CollectedItem]:
        days = max(1, min(90, int(config.get("days", 7))))
        limit = max(1, min(50, int(config.get("limit", 15))))
        min_stars = int(config.get("min_stars", 50))
        language = (config.get("language") or "").strip()
        since = datetime.now(UTC).date() - timedelta(days=days)
        query = f"created:>{since} stars:>={min_stars}"
        if language:
            query += f" language:{language}"

        async with httpx.AsyncClient(
            timeout=15.0,
            headers={"User-Agent": USER_AGENT, "Accept": "application/vnd.github+json"},
        ) as client:
            response = await client.get(
                "https://api.github.com/search/repositories",
                params={"q": query, "sort": "stars", "order": "desc", "per_page": limit},
            )
            response.raise_for_status()

        return [
            CollectedItem(
                fingerprint=make_fingerprint("github_trending", repo["html_url"], str(repo["id"])),
                title=f"{repo['full_name']} (★ {repo['stargazers_count']:,})",
                url=repo["html_url"],
                raw_content=(
                    f"{repo.get('description') or ''} | Lang: {repo.get('language') or ''}"
                    f" | Topics: {', '.join(repo.get('topics') or [])}"
                ),
                published_at=repo.get("created_at") or repo.get("pushed_at"),
            )
            for repo in response.json()["items"]
        ]
