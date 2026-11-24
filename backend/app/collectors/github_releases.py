import httpx

from app.collectors.base import USER_AGENT, BaseCollector, make_fingerprint
from app.models import CollectedItem


class GitHubReleasesCollector(BaseCollector):
    async def fetch(self, config: dict) -> list[CollectedItem]:
        repo = config["repo"]
        async with httpx.AsyncClient(
            timeout=15.0,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/vnd.github+json",
            },
        ) as client:
            response = await client.get(f"https://api.github.com/repos/{repo}/releases?per_page=10")
            response.raise_for_status()
        return [
            CollectedItem(
                fingerprint=make_fingerprint(
                    "github_releases", release.get("html_url"), f"{repo}:{release['id']}"
                ),
                title=release.get("name") or release.get("tag_name") or str(release["id"]),
                url=release.get("html_url") or "",
                raw_content=release.get("body") or "",
                published_at=release.get("published_at"),
            )
            for release in response.json()
        ]
