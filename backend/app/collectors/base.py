import hashlib
from abc import ABC, abstractmethod
from urllib.parse import unquote_plus, urlsplit, urlunsplit

from app.models import CollectedItem

USER_AGENT = "InfoRadar/0.1 (+personal feed reader)"


class BaseCollector(ABC):
    @abstractmethod
    async def fetch(self, config: dict) -> list[CollectedItem]:
        """Fetch remote entries without holding any database transaction."""


def make_fingerprint(source_type: str, url: str | None, external_id: str | None = None) -> str:
    if url:
        parts = urlsplit(url)
        # Preserve path, query values, ordering and escaping; remove only tracking fields.
        query = "&".join(
            part
            for part in parts.query.split("&")
            if part
            and not (
                (key := unquote_plus(part.split("=", 1)[0]).lower()).startswith("utm_")
                or key in {"fbclid", "ref"}
            )
        )
        # User information may be case sensitive, unlike the hostname.
        userinfo, separator, hostport = parts.netloc.rpartition("@")
        netloc = (userinfo + separator if separator else "") + hostport.lower()
        value = urlunsplit((parts.scheme.lower(), netloc, parts.path, query, ""))
    else:
        value = f"{source_type}:{external_id}"
    return hashlib.sha256(value.encode("utf-8")).hexdigest()
