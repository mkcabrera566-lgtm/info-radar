import pytest

from app.db import RadarRepository


def test_opml_roundtrip_and_validation(tmp_path):
    from app.services.source_io import export_opml, parse_opml

    repo = RadarRepository(tmp_path / "io.db")
    repo.init_db(seed_defaults=False)
    source = repo.create_source("中文 & 博客", "rss", {"url": "https://example.test/rss"},
                                category="科技 & AI")
    repo.create_source("HN", "hackernews", {})
    xml = export_opml(repo.list_sources())
    assert xml.startswith("<?xml") and 'version="2.0"' in xml
    items, errors = parse_opml(xml)
    assert errors == [] and len(items) == 1
    assert items[0]["name"] == source.name and items[0]["category"] == "科技 & AI"
    assert items[0]["config"] == source.config
    items, errors = parse_opml('''<opml version="2.0"><body>
      <outline xmlUrl="https://flat.test/feed" />
      <outline text="外层"><outline title="内层">
        <outline text="嵌套" xmlUrl="https://nested.test/feed" />
      </outline></outline>
      <outline xmlUrl="file:///bad" /><outline xmlUrl="https://" />
    </body></opml>''')
    assert len(errors) == 2
    assert [(s["name"], s["category"]) for s in items] == [
        ("flat.test", "未分类"), ("嵌套", "内层")]
    with pytest.raises(ValueError, match="OPML 格式无效"):
        parse_opml("<opml>")


@pytest.mark.parametrize(("kind", "config", "expected"), [
    ("rss", {"url": "https://EXAMPLE.test/feed/?utm_source=x#top"},
     "rss:https://example.test/feed"),
    ("github_releases", {"repo": " Owner/Repo "}, "github_releases:owner/repo"),
    ("github_trending", {}, "github_trending:7::15"),
    ("hackernews", {}, "hackernews:30"),
])
def test_dedup_keys(kind, config, expected):
    from app.services.source_io import source_dedup_key

    assert source_dedup_key(kind, config) == expected
