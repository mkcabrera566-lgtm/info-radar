"""SQLite persistence; connections and transactions never escape repository calls."""

import json
import re
import sqlite3
import time
from collections.abc import Callable
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import TypeVar

from app.collectors.base import CANONICAL_URL_VERSION, canonicalize_url
from app.models import (
    ItemCreate,
    ItemOut,
    ItemSortBy,
    MuteRuleOut,
    NoiseMode,
    RelatedSource,
    ScoreMode,
    SourceOut,
    SourceType,
)

T = TypeVar("T")
ITEM_SELECT = """SELECT i.*, s.name AS source_name, s.type AS source_type, s.category AS source_category
                 FROM items i JOIN sources s ON s.id = i.source_id"""
ITEM_ORDER = " ORDER BY i.score DESC, COALESCE(i.published_at, i.fetched_at) DESC, i.id DESC"


def _utc(value: str | None = None) -> str:
    parsed = datetime.fromisoformat(value) if value else datetime.now(UTC)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")


class DuplicateMuteRuleError(ValueError):
    pass


def match_mute_rules(title: str, tags: list[str], rules: list[MuteRuleOut]) -> list[str]:
    title = title.casefold()
    tags = {tag.strip().casefold() for tag in tags}
    matches = []
    for rule in rules:
        norm = rule.keyword.strip().casefold()
        if not norm:
            continue
        ascii_word = re.fullmatch(r"[a-z0-9][a-z0-9._+-]*[a-z0-9]|[a-z0-9]", norm)
        title_match = (re.search(r"(?<![a-z0-9_])" + re.escape(norm) + r"(?![a-z0-9_])", title)
                       if ascii_word else norm in title)
        if norm in tags or title_match:
            matches.append(rule.keyword)
    return matches


class RadarRepository:
    def __init__(self, db_path: str | Path):
        self.db_path = Path(db_path)

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(str(self.db_path), timeout=5.0)
        connection.row_factory = sqlite3.Row
        try:
            connection.execute("PRAGMA busy_timeout=5000")
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("PRAGMA foreign_keys=ON")
        except Exception:
            connection.close()
            raise
        return connection

    def _write(
        self, operation: Callable[[sqlite3.Connection], T], *, foreign_keys: bool = True
    ) -> T:
        delays = (0.1, 0.3, 0.6)
        for attempt in range(4):
            try:
                with closing(self._connect()) as connection, connection:
                    if not foreign_keys:
                        # Table rebuilds must preserve child rows while replacing their parent.
                        connection.execute("PRAGMA foreign_keys=OFF")
                    connection.execute("BEGIN IMMEDIATE")
                    return operation(connection)
            except sqlite3.OperationalError as error:
                if "locked" not in str(error).lower() or attempt == 3:
                    raise
                time.sleep(delays[attempt])
        raise AssertionError("unreachable")

    @staticmethod
    def _source(row: sqlite3.Row) -> SourceOut:
        data = dict(row)
        data["config"] = json.loads(data.pop("config_json"))
        if not data["enabled"]:
            status = "disabled"
        elif data.get("consecutive_failures", 0) > 0 or data["last_error"]:
            status = "error"
        elif data["last_fetched_at"] is None:
            status = "never_fetched"
        else:
            stale_since = data.get("last_new_items_at") or (
                data["created_at"] if data.get("last_success_at") else None
            )
            status = "stale" if stale_since and (
                datetime.now(UTC) - datetime.fromisoformat(_utc(stale_since))
            ) > timedelta(days=14) else "healthy"
        data["health_status"] = status
        return SourceOut(**data)

    @staticmethod
    def _item(row: sqlite3.Row, rules=()) -> ItemOut:
        data = dict(row)
        data["tags"] = json.loads(data.pop("tags_json"))
        data["muted_by"] = match_mute_rules(data["title"], data["tags"], rules)
        return ItemOut(**data)

    def init_db(self, seed_defaults: bool = True) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)

        def initialize(connection):
            source_schema = """CREATE TABLE IF NOT EXISTS sources (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                type TEXT NOT NULL CHECK(type IN (
                    'rss', 'github_releases', 'hackernews', 'github_trending')),
                config_json TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                last_fetched_at TEXT,
                last_error TEXT,
                last_success_at TEXT,
                consecutive_failures INTEGER NOT NULL DEFAULT 0,
                next_retry_at TEXT,
                last_new_items_at TEXT,
                created_at TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT '未分类')"""
            connection.execute(source_schema)
            existing_schema = connection.execute(
                "SELECT sql FROM sqlite_master WHERE type='table' AND name='sources'"
            ).fetchone()[0]
            if "github_trending" not in existing_schema:
                sequence = connection.execute(
                    "SELECT seq FROM sqlite_sequence WHERE name='sources'"
                ).fetchone()
                connection.execute(source_schema.replace("IF NOT EXISTS sources", "sources_updated"))
                columns = [row[1] for row in connection.execute("PRAGMA table_info(sources)")]
                shared = ",".join(columns)
                connection.execute(f"INSERT INTO sources_updated ({shared}) SELECT {shared} FROM sources")
                connection.execute("DROP TABLE sources")
                connection.execute("ALTER TABLE sources_updated RENAME TO sources")
                if sequence:
                    connection.execute(
                        "UPDATE sqlite_sequence SET seq=? WHERE name='sources'", (sequence[0],)
                    )
                if connection.execute("PRAGMA foreign_key_check").fetchone():
                    raise sqlite3.IntegrityError("Foreign key violation during source type migration")
            connection.execute("""CREATE TABLE IF NOT EXISTS items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
                fingerprint TEXT NOT NULL,
                title TEXT NOT NULL,
                url TEXT NOT NULL,
                raw_content TEXT NOT NULL DEFAULT '',
                summary TEXT NOT NULL DEFAULT '',
                score INTEGER NOT NULL DEFAULT 5 CHECK(score BETWEEN 1 AND 10),
                tags_json TEXT NOT NULL DEFAULT '[]',
                published_at TEXT,
                fetched_at TEXT NOT NULL,
                is_read INTEGER NOT NULL DEFAULT 0,
                is_starred INTEGER NOT NULL DEFAULT 0,
                UNIQUE(source_id, fingerprint))""")
            for table, column, definition in (
                ("sources", "last_success_at", "TEXT"),
                ("sources", "consecutive_failures", "INTEGER NOT NULL DEFAULT 0"),
                ("sources", "next_retry_at", "TEXT"),
                ("sources", "last_new_items_at", "TEXT"),
                ("sources", "category", "TEXT NOT NULL DEFAULT '未分类'"),
                ("items", "full_content", "TEXT NOT NULL DEFAULT ''"),
                ("items", "is_dismissed", "INTEGER NOT NULL DEFAULT 0"),
                ("items", "deep_analysis", "TEXT NOT NULL DEFAULT ''"),
                ("items", "canonical_url", "TEXT NOT NULL DEFAULT ''"),
                ("items", "canonical_url_version", "INTEGER NOT NULL DEFAULT 1"),
                ("items", "score_cache_key", "TEXT NOT NULL DEFAULT ''"),
                ("items", "score_mode", "TEXT NOT NULL DEFAULT 'rule'"),
            ):
                columns = {row[1] for row in connection.execute(f"PRAGMA table_info({table})")}
                if column not in columns:
                    connection.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
            connection.execute("""UPDATE sources SET last_success_at=last_fetched_at
                WHERE last_success_at IS NULL AND last_fetched_at IS NOT NULL
                AND last_error IS NULL""")
            connection.execute("""UPDATE sources SET consecutive_failures=1
                WHERE last_error IS NOT NULL AND consecutive_failures=0""")
            connection.execute("""CREATE TABLE IF NOT EXISTS mute_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT, keyword TEXT NOT NULL,
                normalized_keyword TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL)""")
            connection.execute("CREATE INDEX IF NOT EXISTS idx_items_fetched ON items(fetched_at)")
            for column in ("canonical_url", "score_cache_key"):
                connection.execute(f"CREATE INDEX IF NOT EXISTS idx_items_{column} ON items({column})")
            rows = connection.execute(
                "SELECT id, url FROM items WHERE canonical_url='' OR canonical_url_version<?",
                (CANONICAL_URL_VERSION,),
            ).fetchall()
            connection.executemany(
                "UPDATE items SET canonical_url=?, canonical_url_version=? WHERE id=?",
                [(canonicalize_url(row["url"]), CANONICAL_URL_VERSION, row["id"]) for row in rows],
            )
            if seed_defaults and not connection.execute("SELECT 1 FROM sources LIMIT 1").fetchone():
                for name, kind, config in [
                    ("Hacker News Top", "hackernews", {"limit": 30}),
                    (
                        "Python Insider",
                        "rss",
                        {"url": "https://blog.python.org/feeds/posts/default"},
                    ),
                    ("FastAPI Releases", "github_releases", {"repo": "fastapi/fastapi"}),
                ]:
                    connection.execute(
                        "INSERT INTO sources(name,type,config_json,created_at) VALUES (?,?,?,?)",
                        (name, kind, json.dumps(config), _utc()),
                    )

        self._write(initialize, foreign_keys=False)

    def list_sources(self, enabled_only: bool = False) -> list[SourceOut]:
        with closing(self._connect()) as connection:
            rows = connection.execute(
                "SELECT * FROM sources"
                + (" WHERE enabled=1" if enabled_only else "")
                + " ORDER BY id"
            ).fetchall()
            return [self._source(row) for row in rows]

    def search_context_items(
        self, *, question: str = "", category: str | None = None,
        source_id: int | None = None, limit: int = 8,
    ) -> list[ItemOut]:
        clauses, params = [], []
        if category:
            clauses.append("s.category = ?")
            params.append(category)
        if source_id is not None:
            clauses.append("i.source_id = ?")
            params.append(source_id)
        where = " WHERE " + " AND ".join(clauses) if clauses else ""
        with closing(self._connect()) as connection:
            rows = connection.execute(
                ITEM_SELECT + where + ITEM_ORDER + " LIMIT 60", params
            ).fetchall()
            items = [self._item(row) for row in rows]
        tokens = set(re.findall(r"[a-z0-9]{2,}", question.lower()))
        for phrase in re.findall(r"[\u4e00-\u9fff]+", question):
            tokens.update(phrase[index:index + 2] for index in range(len(phrase) - 1))

        def relevance(item: ItemOut) -> int:
            text = " ".join((item.title, item.summary, *item.tags, item.raw_content[:500], item.full_content[:500])).lower()
            return sum(token in text for token in tokens) * 3 + item.score

        return sorted(items, key=relevance, reverse=True)[:max(1, min(limit, 15))]

    def get_source(self, source_id: int) -> SourceOut | None:
        with closing(self._connect()) as connection:
            row = connection.execute("SELECT * FROM sources WHERE id=?", (source_id,)).fetchone()
            return self._source(row) if row else None

    def create_source(
        self, name: str, source_type: SourceType, config: dict, enabled: bool = True,
        category: str = "未分类"
    ) -> SourceOut:
        config_json = json.dumps(config, ensure_ascii=False)

        def create(connection):
            cursor = connection.execute(
                "INSERT INTO sources(name,type,config_json,enabled,created_at,category) VALUES (?,?,?,?,?,?)",
                (name, source_type, config_json, enabled, _utc(), category),
            )
            return self._source(
                connection.execute(
                    "SELECT * FROM sources WHERE id=?", (cursor.lastrowid,)
                ).fetchone()
            )

        return self._write(create)

    def update_source(
        self,
        source_id: int,
        name: str | None = None,
        config: dict | None = None,
        enabled: bool | None = None,
        category: str | None = None,
    ) -> SourceOut | None:
        fields = {
            "name": name,
            "category": category,
            "config_json": json.dumps(config, ensure_ascii=False) if config is not None else None,
            "enabled": enabled,
        }
        fields = {key: value for key, value in fields.items() if value is not None}

        def update(connection):
            if fields:
                connection.execute(
                    "UPDATE sources SET " + ", ".join(f"{key}=?" for key in fields) + " WHERE id=?",
                    (*fields.values(), source_id),
                )
            row = connection.execute("SELECT * FROM sources WHERE id=?", (source_id,)).fetchone()
            return self._source(row) if row else None

        return self._write(update)

    def delete_source(self, source_id: int) -> bool:
        return self._write(
            lambda connection: (
                connection.execute("DELETE FROM sources WHERE id=?", (source_id,)).rowcount > 0
            )
        )

    def update_source_fetch_status(
        self, source_id: int, fetched_at: str, error: str | None = None,
        *, new_items_count: int = 0,
    ) -> None:
        fetched_at = _utc(fetched_at)
        def update(connection):
            if error is None:
                connection.execute("""UPDATE sources SET last_fetched_at=?,last_success_at=?,
                    last_error=NULL,consecutive_failures=0,next_retry_at=NULL,
                    last_new_items_at=CASE WHEN ? > 0 THEN ? ELSE last_new_items_at END
                    WHERE id=?""", (fetched_at, fetched_at, new_items_count, fetched_at, source_id))
            else:
                row = connection.execute(
                    "SELECT consecutive_failures FROM sources WHERE id=?", (source_id,)
                ).fetchone()
                if row is None:
                    return
                failures = row[0] + 1
                minutes = min(360, 15 * 2 ** min(failures - 1, 5))
                next_retry = _utc((datetime.fromisoformat(fetched_at) +
                                   timedelta(minutes=minutes)).isoformat())
                connection.execute("""UPDATE sources SET last_fetched_at=?,last_error=?,
                    consecutive_failures=?,next_retry_at=? WHERE id=?""",
                                   (fetched_at, error, failures, next_retry, source_id))

        self._write(update)

    def get_existing_fingerprints(self, source_id: int, fingerprints: list[str]) -> set[str]:
        if not fingerprints:
            return set()
        existing: set[str] = set()
        with closing(self._connect()) as connection:
            for start in range(0, len(fingerprints), 500):
                chunk = fingerprints[start:start + 500]
                placeholders = ",".join("?" for _ in chunk)
                rows = connection.execute(
                    f"SELECT fingerprint FROM items WHERE source_id=? "
                    f"AND fingerprint IN ({placeholders})",
                    [source_id, *chunk],
                )
                existing.update(row["fingerprint"] for row in rows)
        return existing

    def find_cached_scoring(self, score_cache_key: str, score_mode: ScoreMode) -> dict | None:
        if not score_cache_key:
            return None
        with closing(self._connect()) as connection:
            row = connection.execute(
                "SELECT score, summary, tags_json, score_mode FROM items "
                "WHERE score_cache_key=? AND score_mode=? ORDER BY fetched_at DESC, id DESC LIMIT 1",
                (score_cache_key, score_mode),
            ).fetchone()
            return ({"score": row["score"], "summary": row["summary"],
                     "tags": json.loads(row["tags_json"]), "score_mode": row["score_mode"]}
                    if row else None)

    @staticmethod
    def _fold_items(items: list[ItemOut]) -> list[ItemOut]:
        representatives: dict[str, ItemOut] = {}
        folded = []
        for item in items:
            representative = representatives.get(item.canonical_url) if item.canonical_url else None
            if representative is None:
                folded.append(item)
                if item.canonical_url:
                    representatives[item.canonical_url] = item
            else:
                representative.duplicate_count += 1
                representative.related_sources.append(RelatedSource(
                    item_id=item.id, **item.model_dump(include={
                        "source_id", "source_name", "source_type", "source_category",
                        "url", "published_at", "fetched_at",
                    }),
                ))
        return folded

    def insert_items(self, items: list[ItemCreate]) -> int:
        if not items:
            return 0
        # Prepare serialization before taking the write lock.
        rows = [
            (
                item.source_id,
                item.fingerprint,
                item.title,
                item.url,
                item.raw_content,
                item.summary,
                item.score,
                json.dumps(item.tags, ensure_ascii=False),
                _utc(item.published_at) if item.published_at else None,
                _utc(item.fetched_at),
                item.canonical_url or canonicalize_url(item.url),
                item.canonical_url_version if item.canonical_url else CANONICAL_URL_VERSION,
                item.score_cache_key,
                item.score_mode,
            )
            for item in items
        ]

        def insert(connection):
            before = connection.total_changes
            connection.executemany(
                """INSERT INTO items
                (source_id,fingerprint,title,url,raw_content,summary,score,tags_json,
                 published_at,fetched_at,canonical_url,canonical_url_version,score_cache_key,score_mode)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(source_id,fingerprint) DO NOTHING""",
                rows,
            )
            return connection.total_changes - before

        return self._write(insert)

    def list_items(
        self,
        *,
        source_id: int | None = None,
        category: str | None = None,
        score_order: bool = False,
        sort_by: ItemSortBy = "relevance",
        tag: str | None = None,
        dedup: bool = True,
        min_score: int = 0,
        is_read: bool | None = None,
        is_starred: bool | None = None,
        noise_mode: NoiseMode = "active",
        since: str | None = None,
        q: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[ItemOut], int]:
        conditions = ["i.score >= ?"]
        params = [min_score]
        for key, value in (
            ("source_id", source_id),
            ("is_read", is_read),
            ("is_starred", is_starred),
        ):
            if value is not None:
                conditions.append(f"i.{key}=?")
                params.append(value)
        if category is not None:
            conditions.append("s.category = ?")
            params.append(category)
        if since is not None:
            conditions.append("i.fetched_at >= ?")
            params.append(_utc(since))
        if q:
            conditions.append("(i.title LIKE ? OR i.summary LIKE ?)")
            params.extend([f"%{q}%", f"%{q}%"])
        where = " WHERE " + " AND ".join(conditions)
        with closing(self._connect()) as connection, connection:
            connection.execute("BEGIN")
            rules = self._rules(connection)
            rows = connection.execute(
                ITEM_SELECT + where + (" ORDER BY i.score DESC, i.id DESC" if score_order else
                    " ORDER BY COALESCE(i.published_at, i.fetched_at) DESC, i.score DESC, i.id DESC"
                    if sort_by == "latest" else ITEM_ORDER), params,
            ).fetchall()
            items = [self._item(row, rules) for row in rows]
            if noise_mode == "dismissed":
                items = [item for item in items if item.is_dismissed]
            elif noise_mode == "muted":
                items = [item for item in items if not item.is_dismissed and item.muted_by]
            elif is_starred is not True:
                items = [item for item in items if not item.is_dismissed and not item.muted_by]
            norm_tag = (tag or "").strip().casefold()
            if norm_tag:
                items = [item for item in items if any(t.strip().casefold() == norm_tag for t in item.tags)]
            if dedup and source_id is None and noise_mode == "active" and is_starred is not True:
                items = self._fold_items(items)
            offset = max(0, offset)
            return items[offset:offset + max(0, min(limit, 200))], len(items)

    @staticmethod
    def _rules(connection) -> list[MuteRuleOut]:
        return [MuteRuleOut(**dict(row)) for row in connection.execute(
            "SELECT id, keyword, created_at FROM mute_rules ORDER BY id DESC"
        )]

    def list_mute_rules(self) -> list[MuteRuleOut]:
        with closing(self._connect()) as connection:
            return self._rules(connection)

    def create_mute_rule(self, keyword: str) -> MuteRuleOut:
        keyword = keyword.strip()
        if not 1 <= len(keyword) <= 60:
            raise ValueError("屏蔽词长度须为 1~60 字符")

        def create(connection):
            try:
                cursor = connection.execute(
                    "INSERT INTO mute_rules(keyword, normalized_keyword, created_at) VALUES (?,?,?)",
                    (keyword, keyword.casefold(), _utc()),
                )
            except sqlite3.IntegrityError as error:
                raise DuplicateMuteRuleError("该屏蔽词已存在") from error
            return MuteRuleOut(**dict(connection.execute(
                "SELECT * FROM mute_rules WHERE id=?", (cursor.lastrowid,)
            ).fetchone()))
        return self._write(create)

    def delete_mute_rule(self, rule_id: int) -> bool:
        return self._write(lambda connection: connection.execute(
            "DELETE FROM mute_rules WHERE id=?", (rule_id,)
        ).rowcount > 0)

    def get_item(self, item_id: int) -> ItemOut | None:
        with closing(self._connect()) as connection:
            row = connection.execute(ITEM_SELECT + " WHERE i.id=?", (item_id,)).fetchone()
            return self._item(row, self._rules(connection)) if row else None

    def _update_item(self, item_id: int, fields: dict) -> ItemOut | None:
        def update(connection):
            connection.execute(
                "UPDATE items SET " + ", ".join(f"{key}=?" for key in fields) + " WHERE id=?",
                (*fields.values(), item_id),
            )
            row = connection.execute(ITEM_SELECT + " WHERE i.id=?", (item_id,)).fetchone()
            return self._item(row, self._rules(connection)) if row else None
        return self._write(update)

    def update_item_full_content(self, item_id: int, full_content: str) -> ItemOut | None:
        return self._update_item(item_id, {"full_content": full_content})

    def update_item_analysis(self, item_id: int, deep_analysis: str) -> ItemOut | None:
        return self._update_item(item_id, {"deep_analysis": deep_analysis})

    def update_item_scoring(
        self, item_id: int, score: int, summary: str, tags: list[str],
        score_cache_key: str | None = None, score_mode: ScoreMode | None = None,
    ) -> ItemOut | None:
        fields = {
            "score": score, "summary": summary, "tags_json": json.dumps(tags, ensure_ascii=False)
        }
        if score_cache_key is not None:
            fields["score_cache_key"] = score_cache_key
        if score_mode is not None:
            fields["score_mode"] = score_mode
        return self._update_item(item_id, fields)

    def update_item_flags(
        self, item_id: int, is_read: bool | None = None, is_starred: bool | None = None,
        is_dismissed: bool | None = None
    ) -> ItemOut | None:
        fields = {
            key: value
            for key, value in (("is_read", is_read), ("is_starred", is_starred), ("is_dismissed", is_dismissed))
            if value is not None
        }

        def update(connection):
            if fields:
                connection.execute(
                    "UPDATE items SET " + ", ".join(f"{key}=?" for key in fields) + " WHERE id=?",
                    (*fields.values(), item_id),
                )
            row = connection.execute(ITEM_SELECT + " WHERE i.id=?", (item_id,)).fetchone()
            return self._item(row, self._rules(connection)) if row else None

        return self._write(update)

    def get_today_digest(
        self, since_utc: str, date_str: str, min_score: int = 7, top_limit: int = 20
    ) -> dict:
        since = _utc(since_utc)
        with closing(self._connect()) as connection, connection:
            connection.execute("BEGIN")
            rules = self._rules(connection)
            items = [self._item(row, rules) for row in connection.execute(
                ITEM_SELECT + " WHERE i.fetched_at>=?" + ITEM_ORDER, (since,)
            )]
            items = [item for item in items if not item.is_dismissed and not item.muted_by]
            items = self._fold_items(items)
            high = [item for item in items if item.score >= min_score]
            return {
                "date": date_str, "since_utc": since_utc,
                "total_today": len(items), "high_score_count": len(high),
                "top_items": high[:max(0, min(top_limit, 20))],
            }
