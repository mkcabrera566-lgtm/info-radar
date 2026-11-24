from app.collectors.base import BaseCollector
from app.collectors.github_releases import GitHubReleasesCollector
from app.collectors.hackernews import HackerNewsCollector
from app.collectors.rss import RSSCollector

COLLECTORS = {
    "rss": RSSCollector,
    "github_releases": GitHubReleasesCollector,
    "hackernews": HackerNewsCollector,
}


def get_collector(source_type: str) -> BaseCollector:
    try:
        return COLLECTORS[source_type]()
    except KeyError:
        raise ValueError(f"unsupported source type: {source_type}") from None
