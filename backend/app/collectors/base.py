import hashlib
from abc import ABC, abstractmethod
from urllib.parse import parse_qsl, unquote_plus, urlencode, urlsplit, urlunsplit

from app.models import CollectedItem

USER_AGENT = "InfoRadar/0.1 (+personal feed reader)"
CANONICAL_URL_VERSION = 1


def canonicalize_url(url: str) -> str:
    value = url.strip()
    try:
        parts = urlsplit(value)
        if parts.scheme.lower() not in {"http", "https"} or not parts.hostname:
            return value
        scheme = parts.scheme.lower()
        userinfo, separator, _ = parts.netloc.rpartition("@")
        host = parts.hostname.lower()
        if ":" in host:
            host = f"[{host}]"
        port = parts.port
        if port is not None and (scheme, port) not in {("http", 80), ("https", 443)}:
            host += f":{port}"
        netloc = (userinfo + separator if separator else "") + host
        tracking = {"fbclid", "gclid", "mc_cid", "mc_eid", "spm", "ref_src",
                    "ref_url", "igshid", "si"}
        query = sorted((key, val) for key, val in parse_qsl(parts.query, keep_blank_values=True)
                       if not key.lower().startswith("utm_") and key.lower() not in tracking)
        return urlunsplit((scheme, netloc, parts.path.rstrip("/") or "/", urlencode(query), ""))
    except ValueError:
        return value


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
