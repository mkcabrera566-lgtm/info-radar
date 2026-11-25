"""Offline subscription serialization and identity helpers."""

from datetime import UTC, datetime
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET

from app.collectors.base import canonicalize_url
from app.models import SourceOut, SourceType


def valid_http_url(value: str) -> bool:
    try:
        parsed = urlsplit(value)
        return parsed.scheme.lower() in {"http", "https"} and bool(parsed.hostname) and (
            parsed.port is None or 0 < parsed.port < 65536
        ) and not any(char.isspace() for char in value)
    except ValueError:
        return False


def export_opml(sources: list[SourceOut]) -> str:
    root = ET.Element("opml", version="2.0")
    ET.SubElement(ET.SubElement(root, "head"), "title").text = "Info Radar RSS"
    body = ET.SubElement(root, "body")
    groups = {}
    for source in sources:
        if source.type != "rss":
            continue
        category = source.category or "未分类"
        if category not in groups:
            groups[category] = ET.SubElement(body, "outline", text=category, title=category)
        ET.SubElement(groups[category], "outline", type="rss", text=source.name,
                      title=source.name, xmlUrl=str(source.config.get("url", "")))
    return ET.tostring(root, encoding="utf-8", xml_declaration=True).decode("utf-8")


def parse_opml(opml_text: str) -> tuple[list[dict], list[str]]:
    try:
        root = ET.fromstring(opml_text)
        if root.tag != "opml" or root.find("body") is None:
            raise ValueError
    except (ET.ParseError, ValueError) as error:
        raise ValueError("OPML 格式无效，请检查 XML 内容") from error
    sources, errors = [], []

    def walk(node, category="未分类"):
        for outline in node.findall("outline"):
            url = outline.get("xmlUrl")
            name = (outline.get("text") or outline.get("title") or "").strip()
            if url is not None:
                url = url.strip()
                if not valid_http_url(url):
                    errors.append(f"{name or url}：订阅地址必须为有效 http(s) URL")
                else:
                    sources.append({"name": name or urlsplit(url).hostname or url,
                                    "type": "rss", "category": category, "config": {"url": url}})
            walk(outline, category if url is not None else name or category)

    walk(root.find("body"))
    return sources, errors


def export_sources_json(sources: list[SourceOut]) -> dict:
    return {"version": 1, "exported_at": datetime.now(UTC).isoformat(), "sources": [
        source.model_dump(include={"name", "type", "category", "config", "enabled"})
        for source in sources
    ]}


def source_dedup_key(source_type: SourceType, config: dict) -> str:
    if source_type == "rss":
        return f"rss:{canonicalize_url(str(config.get('url', '')))}"
    if source_type == "github_releases":
        return f"github_releases:{str(config.get('repo', '')).strip().lower()}"
    if source_type == "github_trending":
        return (f"github_trending:{int(config.get('days', 7))}:"
                f"{str(config.get('language', '')).strip().lower()}:{int(config.get('limit', 15))}")
    return f"hackernews:{int(config.get('limit', 30))}"
