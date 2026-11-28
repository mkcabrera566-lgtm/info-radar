"""SQLite persistence; connections and transactions never escape repository calls."""

import hashlib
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
    DigestCategoryStat,
    DigestTagStat,
    FeedbackRuleOut,
    FeedbackScope,
    FeedbackSentiment,
    FeedbackTargetType,
    ItemCreate,
    ItemOut,
    ItemSortBy,
    MuteRuleOut,
    NoiseMode,
    RelatedSource,
    ScoreMode,
    SourceOut,
    SourceType,
    TopicOut,
)
from app.services.briefing import build_briefing_headline
from app.services.ranking import evaluate_item_ranking

T = TypeVar("T")
ITEM_FROM = " FROM items i JOIN sources s ON s.id = i.source_id"
ITEM_COLUMNS = """i.id, i.source_id, i.title, i.url, i.summary, i.score, i.tags_json,
    i.published_at, i.fetched_at, i.is_read, i.is_starred, i.is_dismissed,
    i.canonical_url, i.muted_by_json, s.name AS source_name, s.type AS source_type,
    s.category AS source_category, i.note_updated_at,
    (length(trim(i.user_note)) > 0) AS has_note,
    (length(trim(i.full_content)) > 0) AS has_full_content,
    (length(trim(i.deep_analysis)) > 0) AS has_deep_analysis"""
ITEM_LIST_SELECT = ("SELECT " + ITEM_COLUMNS +
                    ", '' AS user_note, '' AS raw_content, '' AS full_content, '' AS deep_analysis" + ITEM_FROM)
ITEM_FULL_SELECT = ("SELECT " + ITEM_COLUMNS +
                    ", i.user_note, i.raw_content, i.full_content, i.deep_analysis" + ITEM_FROM)
ITEM_ORDER = "i.score DESC, COALESCE(i.published_at, i.fetched_at) DESC, i.id DESC"
ITEM_GROUP = "CASE WHEN i.canonical_url != '' THEN 'url:' || i.canonical_url ELSE 'id:' || i.id END"
CJK_PATTERN = r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U0002fa1f]+"


def build_cjk_bigrams(text: str) -> str:
    return " ".join(
        phrase[index:index + 2]
        for phrase in re.findall(CJK_PATTERN, text)
        for index in range(max(1, len(phrase) - 1))
    )


def _search_tokens(text: str) -> list[str]:
    return list(dict.fromkeys(
        re.findall(r"[a-z0-9]+", text.casefold()) + build_cjk_bigrams(text).split()
    ))[:64]


def _fts_query(text: str, operator: str = "OR") -> str:
    return (" " + operator + " ").join(
        '"' + token.replace('"', '""') + '"' for token in _search_tokens(text)
    )


def _utc(value: str | None = None) -> str:
    parsed = datetime.fromisoformat(value) if value else datetime.now(UTC)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")


class DuplicateTopicError(ValueError):
    pass


class DuplicateFeedbackRuleError(ValueError):
    pass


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
    def _item(row: sqlite3.Row) -> ItemOut:
        data = dict(row)
        data["tags"] = json.loads(data.pop("tags_json"))
        data["muted_by"] = json.loads(data.pop("muted_by_json"))
        return ItemOut(**data)

    def init_db(self, seed_defaults: bool = True) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)

        def initialize(connection):
            needs_backfill = False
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
                ("items", "user_note", "TEXT NOT NULL DEFAULT ''"),
                ("items", "note_updated_at", "TEXT"),
                ("items", "is_dismissed", "INTEGER NOT NULL DEFAULT 0"),
                ("items", "deep_analysis", "TEXT NOT NULL DEFAULT ''"),
                ("items", "canonical_url", "TEXT NOT NULL DEFAULT ''"),
                ("items", "canonical_url_version", "INTEGER NOT NULL DEFAULT 1"),
                ("items", "score_cache_key", "TEXT NOT NULL DEFAULT ''"),
                ("items", "score_mode", "TEXT NOT NULL DEFAULT 'rule'"),
                ("items", "is_muted", "INTEGER NOT NULL DEFAULT 0"),
                ("items", "muted_by_json", "TEXT NOT NULL DEFAULT '[]'"),
            ):
                columns = {row[1] for row in connection.execute(f"PRAGMA table_info({table})")}
                if column not in columns:
                    connection.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
                    if column in {"is_muted", "muted_by_json", "user_note"}:
                        needs_backfill = True
            connection.execute("""UPDATE sources SET last_success_at=last_fetched_at
                WHERE last_success_at IS NULL AND last_fetched_at IS NOT NULL
                AND last_error IS NULL""")
            connection.execute("""UPDATE sources SET consecutive_failures=1
                WHERE last_error IS NOT NULL AND consecutive_failures=0""")
            connection.execute("""CREATE TABLE IF NOT EXISTS mute_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT, keyword TEXT NOT NULL,
                normalized_keyword TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL)""")
            connection.execute("""CREATE TABLE IF NOT EXISTS topics (
                id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
                question TEXT NOT NULL DEFAULT '', keywords_json TEXT NOT NULL DEFAULT '[]',
                exclude_keywords_json TEXT NOT NULL DEFAULT '[]',
                preferred_source_ids_json TEXT NOT NULL DEFAULT '[]',
                enabled INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL)""")
            connection.execute("""CREATE TABLE IF NOT EXISTS feedback_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                scope TEXT NOT NULL CHECK(scope IN ('global','topic','source')),
                scope_id INTEGER, target_type TEXT NOT NULL
                    CHECK(target_type IN ('tag','keyword','source')),
                target_value TEXT NOT NULL, normalized_value TEXT NOT NULL,
                sentiment TEXT NOT NULL CHECK(sentiment IN ('boost','demote')),
                reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
                CHECK((scope='global' AND scope_id IS NULL) OR
                      (scope IN ('topic','source') AND scope_id > 0)))""")
            connection.execute("""CREATE UNIQUE INDEX IF NOT EXISTS idx_feedback_unique
                ON feedback_rules(scope, COALESCE(scope_id, 0), target_type, normalized_value)""")
            # A polymorphic scope cannot use a single SQLite foreign key.
            for scope, table in (("topic", "topics"), ("source", "sources")):
                connection.execute(f"""CREATE TRIGGER IF NOT EXISTS feedback_{scope}_delete
                    AFTER DELETE ON {table} BEGIN
                    DELETE FROM feedback_rules WHERE scope='{scope}' AND scope_id=old.id;
                    END""")
            needs_backfill = needs_backfill or not connection.execute(
                "SELECT 1 FROM sqlite_master WHERE name='items_fts'"
            ).fetchone() or not connection.execute(
                "SELECT 1 FROM sqlite_master WHERE name='item_tags'"
            ).fetchone()
            connection.execute("CREATE INDEX IF NOT EXISTS idx_items_source_id ON items(source_id)")
            connection.execute("CREATE INDEX IF NOT EXISTS idx_items_relevance ON items("
                               "score DESC, COALESCE(published_at, fetched_at) DESC, id DESC)")
            connection.execute("CREATE INDEX IF NOT EXISTS idx_items_latest ON items("
                               "COALESCE(published_at, fetched_at) DESC, score DESC, id DESC)")
            connection.execute("""CREATE TABLE IF NOT EXISTS item_tags (
                item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                norm_tag TEXT NOT NULL, PRIMARY KEY(item_id, norm_tag))""")
            connection.execute("CREATE INDEX IF NOT EXISTS idx_item_tags_norm "
                               "ON item_tags(norm_tag, item_id)")
            connection.execute("""CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(
                item_id UNINDEXED, title, summary, tags_text, content_text, cjk_bigrams,
                tokenize='unicode61')""")
            connection.execute("""CREATE TRIGGER IF NOT EXISTS items_fts_delete AFTER DELETE ON items
                BEGIN DELETE FROM items_fts WHERE rowid=old.id; END""")
            if needs_backfill:
                rules = self._rules(connection)
                cursor = connection.execute("SELECT id FROM items")
                while batch := cursor.fetchmany(250):
                    for row in batch:
                        self._sync_item_indexes(connection, row["id"], rules)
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

    @staticmethod
    def _topic(row) -> TopicOut:
        data = dict(row)
        for field in ("keywords", "exclude_keywords", "preferred_source_ids"):
            data[field] = json.loads(data.pop(field + "_json"))
        return TopicOut(**data)

    def list_topics(self) -> list[TopicOut]:
        with closing(self._connect()) as connection:
            return [self._topic(row) for row in connection.execute(
                "SELECT * FROM topics ORDER BY id DESC"
            )]

    def get_topic(self, topic_id: int) -> TopicOut | None:
        with closing(self._connect()) as connection:
            row = connection.execute("SELECT * FROM topics WHERE id=?", (topic_id,)).fetchone()
            return self._topic(row) if row else None

    @staticmethod
    def _topic_fields(fields):
        result = {}
        for key, value in fields.items():
            if key in {"keywords", "exclude_keywords"}:
                unique = {}
                for word in value:
                    word = word.strip()
                    if not 1 <= len(word) <= 60:
                        raise ValueError("关键词长度须为 1~60 字符")
                    unique.setdefault(word.casefold(), word)
                value = list(unique.values())
            elif key == "preferred_source_ids":
                if any(isinstance(i, bool) or not isinstance(i, int) or i <= 0 for i in value):
                    raise ValueError("信息源 ID 必须为正整数")
                value = list(dict.fromkeys(value))
            elif key in {"name", "question"}:
                value = value.strip()
                if key == "name" and not 1 <= len(value) <= 60:
                    raise ValueError("专题名称长度须为 1~60 字符")
                if key == "question" and len(value) > 400:
                    raise ValueError("研究问题最多 400 字符")
            result[key] = value
        return result

    def create_topic(self, name: str, question: str = "", keywords: list[str] | None = None,
                     exclude_keywords: list[str] | None = None,
                     preferred_source_ids: list[int] | None = None,
                     enabled: bool = True) -> TopicOut:
        fields = self._topic_fields({
            "name": name, "question": question, "keywords": keywords or [],
            "exclude_keywords": exclude_keywords or [],
            "preferred_source_ids": preferred_source_ids or [], "enabled": enabled,
        })

        def create(connection):
            now = _utc()
            columns, values = [], []
            for key, value in fields.items():
                columns.append(key + "_json" if isinstance(value, list) else key)
                values.append(json.dumps(value, ensure_ascii=False) if isinstance(value, list) else value)
            try:
                cursor = connection.execute(
                    "INSERT INTO topics(" + ",".join(columns) + ",created_at,updated_at) VALUES ("
                    + ",".join("?" for _ in range(len(values) + 2)) + ")", [*values, now, now],
                )
            except sqlite3.IntegrityError as error:
                raise DuplicateTopicError("该专题名称已存在") from error
            return self._topic(connection.execute(
                "SELECT * FROM topics WHERE id=?", (cursor.lastrowid,)
            ).fetchone())
        return self._write(create)

    def update_topic(self, topic_id: int, **fields) -> TopicOut | None:
        allowed = {"name", "question", "keywords", "exclude_keywords", "preferred_source_ids", "enabled"}
        if fields.keys() - allowed or any(value is None for value in fields.values()):
            raise ValueError("无效专题字段")
        fields = self._topic_fields(fields)

        def update(connection):
            row = connection.execute("SELECT * FROM topics WHERE id=?", (topic_id,)).fetchone()
            if row is None:
                return None
            current = self._topic(row)
            changes = {}
            for key, value in fields.items():
                if value != getattr(current, key):
                    column = key + "_json" if isinstance(value, list) else key
                    changes[column] = json.dumps(value, ensure_ascii=False) if isinstance(value, list) else value
            if changes:
                changes["updated_at"] = _utc()
                try:
                    connection.execute("UPDATE topics SET version=version+1, " +
                                       ",".join(f"{key}=?" for key in changes) + " WHERE id=?",
                                       [*changes.values(), topic_id])
                except sqlite3.IntegrityError as error:
                    raise DuplicateTopicError("该专题名称已存在") from error
            return self._topic(connection.execute(
                "SELECT * FROM topics WHERE id=?", (topic_id,)
            ).fetchone())
        return self._write(update)

    def delete_topic(self, topic_id: int) -> bool:
        return self._write(lambda connection: connection.execute(
            "DELETE FROM topics WHERE id=?", (topic_id,)
        ).rowcount > 0)

    def get_topic_profile_fingerprint(self) -> str:
        profile = [(t.id, t.version, t.keywords, t.exclude_keywords, t.preferred_source_ids)
                   for t in self.list_topics() if t.enabled]
        if not profile:
            return ""
        return hashlib.sha256(json.dumps(profile, ensure_ascii=False,
                                          separators=(",", ":")).encode("utf-8")).hexdigest()

    def list_feedback_rules(self, scope: FeedbackScope | None = None,
                            scope_id: int | None = None) -> list[FeedbackRuleOut]:
        clauses, values = [], []
        for key, value in (("scope", scope), ("scope_id", scope_id)):
            if value is not None:
                clauses.append(f"{key}=?")
                values.append(value)
        with closing(self._connect()) as connection:
            return [FeedbackRuleOut(**dict(row)) for row in connection.execute(
                "SELECT * FROM feedback_rules" + (" WHERE " + " AND ".join(clauses) if clauses else "")
                + " ORDER BY id DESC", values,
            )]

    def create_feedback_rule(self, *, scope: FeedbackScope, target_type: FeedbackTargetType,
                             target_value: str, sentiment: FeedbackSentiment,
                             scope_id: int | None = None, reason: str = "") -> FeedbackRuleOut:
        target_value, reason = target_value.strip(), reason.strip()
        if (scope not in {"global", "topic", "source"}
                or target_type not in {"tag", "keyword", "source"}
                or sentiment not in {"boost", "demote"}
                or not 1 <= len(target_value) <= 60 or len(reason) > 120):
            raise ValueError("无效反馈规则")
        if (scope == "global" and scope_id is not None) or (
            scope != "global" and (scope_id is None or isinstance(scope_id, bool) or scope_id <= 0)
        ):
            raise ValueError("反馈作用域与 ID 不匹配")
        if target_type == "source":
            if not re.fullmatch(r"[0-9]+", target_value) or int(target_value) <= 0:
                raise ValueError("目标信息源 ID 必须为正整数")
            target_value = str(int(target_value))

        def create(connection):
            references = []
            if scope != "global":
                references.append(("topics" if scope == "topic" else "sources", scope_id))
            if target_type == "source":
                references.append(("sources", int(target_value)))
            for table, identity in references:
                if not connection.execute(f"SELECT 1 FROM {table} WHERE id=?", (identity,)).fetchone():
                    raise LookupError("引用的专题或信息源不存在")
            try:
                cursor = connection.execute(
                    "INSERT INTO feedback_rules(scope,scope_id,target_type,target_value,"
                    "normalized_value,sentiment,reason,created_at) VALUES (?,?,?,?,?,?,?,?)",
                    (scope, scope_id, target_type, target_value, target_value.casefold(),
                     sentiment, reason, _utc()),
                )
            except sqlite3.IntegrityError as error:
                raise DuplicateFeedbackRuleError("该作用域下的反馈目标已存在，请先撤销原规则") from error
            return FeedbackRuleOut(**dict(connection.execute(
                "SELECT * FROM feedback_rules WHERE id=?", (cursor.lastrowid,)
            ).fetchone()))
        return self._write(create)

    def delete_feedback_rule(self, rule_id: int) -> bool:
        return self._write(lambda connection: connection.execute(
            "DELETE FROM feedback_rules WHERE id=?", (rule_id,)
        ).rowcount > 0)

    def search_context_items(
        self, *, question: str = "", category: str | None = None,
        source_id: int | None = None, limit: int = 8,
    ) -> list[ItemOut]:
        conditions, params = ["i.is_dismissed=0", "i.is_muted=0"], []
        if category:
            conditions.append("s.category=?")
            params.append(category)
        if source_id is not None:
            conditions.append("i.source_id=?")
            params.append(source_id)
        where = " WHERE " + " AND ".join(conditions)
        limit = max(1, min(limit, 15))
        with closing(self._connect()) as connection, connection:
            connection.execute("BEGIN")
            match = _fts_query(question)
            if match:
                rows = connection.execute(
                    ITEM_FULL_SELECT + " JOIN items_fts ON items_fts.rowid=i.id" + where +
                    " AND items_fts MATCH ? ORDER BY bm25(items_fts), " + ITEM_ORDER + " LIMIT ?",
                    [*params, match, limit],
                ).fetchall()
                if rows:
                    return [self._item(row) for row in rows]
            tokens = _search_tokens(question) or ([question.strip()] if question.strip() else [])
            if tokens:
                likes = " OR ".join(
                    "(i.title LIKE ? ESCAPE '\\' OR i.summary LIKE ? ESCAPE '\\' "
                    "OR i.tags_json LIKE ? ESCAPE '\\' "
                    "OR i.raw_content LIKE ? ESCAPE '\\' OR i.full_content LIKE ? ESCAPE '\\')"
                    for _ in tokens
                )
                values = [self._like(token) for token in tokens for _ in range(5)]
                rows = connection.execute(
                    ITEM_FULL_SELECT + where + " AND (" + likes + ") ORDER BY " +
                    ITEM_ORDER + " LIMIT ?", [*params, *values, limit],
                ).fetchall()
                if rows:
                    return [self._item(row) for row in rows]
            return [self._item(row) for row in connection.execute(
                ITEM_FULL_SELECT + where + " ORDER BY " + ITEM_ORDER + " LIMIT ?", [*params, limit]
            )]

    @staticmethod
    def _like(text: str) -> str:
        return "%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"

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
    def _sync_item_indexes(connection, item_id: int, rules: list[MuteRuleOut]) -> None:
        row = connection.execute(
            "SELECT title, summary, tags_json, raw_content, full_content, user_note FROM items WHERE id=?",
            (item_id,),
        ).fetchone()
        if row is None:
            return
        tags = json.loads(row["tags_json"])
        muted = match_mute_rules(row["title"], tags, rules)
        connection.execute("UPDATE items SET is_muted=?, muted_by_json=? WHERE id=?",
                           (bool(muted), json.dumps(muted, ensure_ascii=False), item_id))
        connection.execute("DELETE FROM item_tags WHERE item_id=?", (item_id,))
        connection.executemany("INSERT INTO item_tags(item_id,norm_tag) VALUES (?,?)",
                               [(item_id, tag) for tag in {t.strip().casefold() for t in tags}])
        content = " ".join((row["raw_content"], row["full_content"], row["user_note"]))
        tags_text = " ".join(tags)
        connection.execute("DELETE FROM items_fts WHERE rowid=?", (item_id,))
        connection.execute(
            "INSERT INTO items_fts(rowid,item_id,title,summary,tags_text,content_text,cjk_bigrams) "
            "VALUES (?,?,?,?,?,?,?)",
            (item_id, item_id, row["title"], row["summary"], tags_text, content,
             build_cjk_bigrams(" ".join((row["title"], row["summary"], tags_text, content)))),
        )

    def _refresh_visibility(self, connection) -> None:
        rules = self._rules(connection)
        cursor = connection.execute("SELECT id, title, tags_json FROM items")
        while batch := cursor.fetchmany(250):
            values = []
            for row in batch:
                muted = match_mute_rules(row["title"], json.loads(row["tags_json"]), rules)
                values.append((bool(muted), json.dumps(muted, ensure_ascii=False), row["id"]))
            connection.executemany("UPDATE items SET is_muted=?,muted_by_json=? WHERE id=?", values)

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
            inserted = 0
            rules = self._rules(connection)
            for row in rows:
                cursor = connection.execute(
                    """INSERT INTO items
                    (source_id,fingerprint,title,url,raw_content,summary,score,tags_json,
                     published_at,fetched_at,canonical_url,canonical_url_version,score_cache_key,score_mode)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                    ON CONFLICT(source_id,fingerprint) DO NOTHING RETURNING id""", row,
                )
                added = cursor.fetchone()
                if added:
                    inserted += 1
                    self._sync_item_indexes(connection, added[0], rules)
            return inserted

        return self._write(insert)

    def list_items(
        self,
        *,
        source_id: int | None = None,
        topic_id: int | None = None,
        category: str | None = None,
        score_order: bool = False,
        sort_by: ItemSortBy = "relevance",
        tag: str | None = None,
        dedup: bool = True,
        include_content: bool = False,
        has_note_only: bool = False,
        min_score: int = 0,
        is_read: bool | None = None,
        is_starred: bool | None = None,
        noise_mode: NoiseMode = "active",
        since: str | None = None,
        q: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[ItemOut], int]:
        # Scores are constrained to 1..10; a redundant lower bound makes SQLite
        # prefer the score index even when the latest index can satisfy ordering.
        conditions = ["i.score >= ?"] if min_score > 1 else ["1=1"]
        params = [min_score] if min_score > 1 else []
        if has_note_only:
            conditions.append("length(trim(i.user_note)) > 0")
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
        if noise_mode == "dismissed":
            conditions.append("i.is_dismissed=1")
        elif noise_mode == "muted":
            conditions.extend(["i.is_dismissed=0", "i.is_muted=1"])
        elif is_starred is not True and not has_note_only:
            conditions.extend(["i.is_dismissed=0", "i.is_muted=0"])
        norm_tag = (tag or "").strip().casefold()
        if norm_tag:
            conditions.append("EXISTS (SELECT 1 FROM item_tags t WHERE t.item_id=i.id AND t.norm_tag=?)")
            params.append(norm_tag)
        order = ("i.score DESC, i.id DESC" if score_order else
                 "COALESCE(i.published_at, i.fetched_at) DESC, i.score DESC, i.id DESC"
                 if sort_by == "latest" else ITEM_ORDER)
        if has_note_only:
            order = "i.note_updated_at DESC, i.id DESC"
        fold = (dedup and not has_note_only and source_id is None
                and noise_mode == "active" and is_starred is not True)
        with closing(self._connect()) as connection, connection:
            connection.execute("BEGIN")
            if q and q.strip():
                match = _fts_query(q, "AND")
                if match and connection.execute(
                    "SELECT 1" + ITEM_FROM + " WHERE " + " AND ".join(conditions) +
                    " AND i.id IN (SELECT rowid FROM items_fts WHERE items_fts MATCH ?) LIMIT 1",
                    [*params, match],
                ).fetchone():
                    conditions.append("i.id IN (SELECT rowid FROM items_fts WHERE items_fts MATCH ?)")
                    params.append(match)
                else:
                    conditions.append("(i.title LIKE ? ESCAPE '\\' OR i.summary LIKE ? ESCAPE '\\' "
                                      "OR i.tags_json LIKE ? ESCAPE '\\' "
                                      "OR i.raw_content LIKE ? ESCAPE '\\' "
                                      "OR i.full_content LIKE ? ESCAPE '\\' "
                                      "OR i.user_note LIKE ? ESCAPE '\\')")
                    params.extend([self._like(q.strip())] * 6)
            topic = None
            if topic_id is not None:
                row = connection.execute("SELECT * FROM topics WHERE id=?", (topic_id,)).fetchone()
                if row is None:
                    raise LookupError("专题不存在")
                topic = self._topic(row)
            rules = [FeedbackRuleOut(**dict(row)) for row in connection.execute(
                "SELECT * FROM feedback_rules WHERE scope='global' OR scope='source' "
                "OR (scope='topic' AND scope_id=?) ORDER BY id DESC", (topic_id,)
            )]
            if topic is None and not rules:
                return self._item_page(connection, conditions, params, order, fold,
                                       include_content, limit, offset)
            candidates, _ = self._item_page(connection, conditions, params, order, fold,
                                            include_content, -1, 0)
            ranked = []
            for item in candidates:
                included, item.effective_score, item.score_reasons = evaluate_item_ranking(
                    item, topic=topic, feedback_rules=rules,
                )
                if included:
                    ranked.append(item)
            def ranking_key(item):
                date = item.published_at or item.fetched_at
                return ((date, item.effective_score, item.id) if sort_by == "latest" else
                        (item.effective_score, date, item.id))
            ranked.sort(key=(lambda item: (item.note_updated_at or "", item.id))
                        if has_note_only else ranking_key, reverse=True)
            start = max(0, offset)
            end = None if limit == -1 else start + max(0, min(limit, 200))
            return ranked[start:end], len(ranked)

    def mark_items_read(
        self, *, item_ids: list[int] | None = None, source_id: int | None = None,
        category: str | None = None, topic_id: int | None = None, tag: str | None = None,
        min_score: int = 0, since: str | None = None, q: str | None = None,
    ) -> int:
        if item_ids is None:
            # Resolve the whole scope before taking the short write lock. Disabling
            # folding also clears unread copies behind a deduplicated representative.
            items, _ = self.list_items(
                source_id=source_id, category=category, topic_id=topic_id, tag=tag,
                min_score=min_score, since=since, q=q, dedup=False,
                noise_mode="active", is_read=False, limit=-1,
            )
            item_ids = [item.id for item in items]
            active_only = True
        else:
            active_only = False
        ids = list(dict.fromkeys(item_ids))
        if not ids:
            return 0

        def update(connection):
            updated = 0
            for start in range(0, len(ids), 400):
                batch = ids[start:start + 400]
                placeholders = ",".join("?" for _ in batch)
                updated += connection.execute(
                    f"UPDATE items SET is_read=1 WHERE id IN ({placeholders}) AND is_read=0"
                    + (" AND is_dismissed=0 AND is_muted=0" if active_only else ""), batch,
                ).rowcount
            return updated

        return self._write(update)

    def _item_page(self, connection, conditions, params, order, fold, include_content, limit, offset):
        where = " WHERE " + " AND ".join(conditions)
        select = ITEM_FULL_SELECT if include_content else ITEM_LIST_SELECT
        if fold:
            cte = ("WITH ranked AS (SELECT i.id, ROW_NUMBER() OVER (PARTITION BY " + ITEM_GROUP +
                   " ORDER BY " + order + ") AS rn, COUNT(*) OVER (PARTITION BY " + ITEM_GROUP +
                   ") AS duplicate_count" + ITEM_FROM + where + ") ")
            total = connection.execute(cte + "SELECT COUNT(*) FROM ranked WHERE rn=1", params).fetchone()[0]
            query = (cte + select.replace("SELECT ", "SELECT r.duplicate_count, ", 1) +
                     " JOIN ranked r ON r.id=i.id WHERE r.rn=1 ORDER BY " + order)
        else:
            total = connection.execute("SELECT COUNT(*)" + ITEM_FROM + where, params).fetchone()[0]
            query = select + where + " ORDER BY " + order
        rows = connection.execute(query + " LIMIT ? OFFSET ?",
                                  [*params, -1 if limit == -1 else max(0, min(limit, 200)), max(0, offset)]).fetchall()
        items = [self._item(row) for row in rows]
        groups = {item.canonical_url: item for item in items if item.duplicate_count > 1}
        if groups:
            related = []
            group_urls = list(groups)
            for start in range(0, len(group_urls), 400):
                batch = group_urls[start:start + 400]
                related.extend(connection.execute(
                "SELECT i.id AS item_id, i.canonical_url, i.source_id, s.name AS source_name, "
                "s.type AS source_type, s.category AS source_category, i.url, i.published_at, i.fetched_at" +
                ITEM_FROM + where + " AND i.canonical_url IN (" + ",".join("?" for _ in batch) +
                ") ORDER BY " + order, [*params, *batch],
                ).fetchall())
            for row in related:
                representative = groups[row["canonical_url"]]
                if row["item_id"] != representative.id:
                    representative.related_sources.append(RelatedSource(**dict(row)))
        return items, total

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
            self._refresh_visibility(connection)
            return MuteRuleOut(**dict(connection.execute(
                "SELECT * FROM mute_rules WHERE id=?", (cursor.lastrowid,)
            ).fetchone()))
        return self._write(create)

    def delete_mute_rule(self, rule_id: int) -> bool:
        def delete(connection):
            deleted = connection.execute("DELETE FROM mute_rules WHERE id=?", (rule_id,)).rowcount > 0
            if deleted:
                self._refresh_visibility(connection)
            return deleted
        return self._write(delete)

    def get_item(self, item_id: int) -> ItemOut | None:
        with closing(self._connect()) as connection:
            row = connection.execute(ITEM_FULL_SELECT + " WHERE i.id=?", (item_id,)).fetchone()
            return self._item(row) if row else None

    def _update_item(self, item_id: int, fields: dict) -> ItemOut | None:
        def update(connection):
            connection.execute(
                "UPDATE items SET " + ", ".join(f"{key}=?" for key in fields) + " WHERE id=?",
                (*fields.values(), item_id),
            )
            if fields.keys() & {"summary", "tags_json", "full_content"}:
                self._sync_item_indexes(connection, item_id, self._rules(connection))
            row = connection.execute(ITEM_FULL_SELECT + " WHERE i.id=?", (item_id,)).fetchone()
            return self._item(row) if row else None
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
        is_dismissed: bool | None = None, user_note: str | None = None
    ) -> ItemOut | None:
        fields = {
            key: value
            for key, value in (("is_read", is_read), ("is_starred", is_starred), ("is_dismissed", is_dismissed))
            if value is not None
        }

        if user_note is not None:
            fields["user_note"] = user_note.strip()
            fields["note_updated_at"] = _utc() if fields["user_note"] else None

        def update(connection):
            if fields:
                connection.execute(
                    "UPDATE items SET " + ", ".join(f"{key}=?" for key in fields) + " WHERE id=?",
                    (*fields.values(), item_id),
                )
            if user_note is not None:
                self._sync_item_indexes(connection, item_id, self._rules(connection))
            row = connection.execute(ITEM_FULL_SELECT + " WHERE i.id=?", (item_id,)).fetchone()
            return self._item(row) if row else None

        return self._write(update)

    def get_today_digest(
        self, since_utc: str, date_str: str, min_score: int = 7, top_limit: int = 20
    ) -> dict:
        since = _utc(since_utc)
        with closing(self._connect()) as connection, connection:
            connection.execute("BEGIN")
            conditions = ["i.fetched_at>=?", "i.is_dismissed=0", "i.is_muted=0"]
            params = [since]
            cte = (
                "WITH ranked AS (SELECT i.score, i.is_read, i.tags_json, "
                "s.category AS source_category, ROW_NUMBER() OVER (PARTITION BY " +
                ITEM_GROUP + " ORDER BY " + ITEM_ORDER + ") AS rn" + ITEM_FROM +
                " WHERE " + " AND ".join(conditions) + ") "
            )
            counts = connection.execute(
                cte + "SELECT COUNT(*), COALESCE(SUM(score>=?),0), "
                "COALESCE(SUM(score>=? AND is_read=0),0) FROM ranked WHERE rn=1",
                [*params, min_score, min_score],
            ).fetchone()
            category_rows = connection.execute(
                cte + "SELECT source_category, COUNT(*) AS total, "
                "COALESCE(SUM(score>=?),0) AS high_score FROM ranked WHERE rn=1 "
                "GROUP BY source_category ORDER BY high_score DESC, total DESC, source_category ASC",
                [*params, min_score],
            ).fetchall()
            category_breakdown = [
                DigestCategoryStat(
                    category=row["source_category"],
                    total=row["total"],
                    high_score=row["high_score"],
                )
                for row in category_rows
            ]
            tag_rows = connection.execute(
                cte + "SELECT tags_json FROM ranked WHERE rn=1 LIMIT 500",
                params,
            ).fetchall()
            tag_counts: dict[str, int] = {}
            tag_labels: dict[str, str] = {}
            for row in tag_rows:
                for raw_tag in json.loads(row["tags_json"]):
                    label = str(raw_tag).strip()
                    if not label:
                        continue
                    norm = label.casefold()
                    tag_labels.setdefault(norm, label)
                    tag_counts[norm] = tag_counts.get(norm, 0) + 1
            hot_tags = [
                DigestTagStat(tag=tag_labels[norm], count=count)
                for norm, count in sorted(
                    tag_counts.items(), key=lambda pair: (-pair[1], tag_labels[pair[0]].casefold())
                )[:8]
            ]
            top, _ = self._item_page(
                connection, [*conditions, "i.score>=?"],
                [*params, min_score], ITEM_ORDER, True, False,
                max(0, min(top_limit, 20)), 0,
            )
            fallback_items: list[ItemOut] = []
            if counts[1] == 0:
                week_since = _utc(
                    (datetime.fromisoformat(since) - timedelta(days=7)).isoformat()
                )
                fallback_items, _ = self._item_page(
                    connection,
                    ["i.fetched_at>=?", "i.is_dismissed=0", "i.is_muted=0", "i.score>=?"],
                    [week_since, min_score], ITEM_ORDER, True, False, 6, 0,
                )
            headline = build_briefing_headline(
                counts[0], counts[1], category_breakdown, hot_tags, len(fallback_items)
            )
            return {
                "date": date_str,
                "since_utc": since_utc,
                "total_today": counts[0],
                "high_score_count": counts[1],
                "unread_high_score_count": counts[2],
                "briefing_headline": headline,
                "category_breakdown": category_breakdown,
                "hot_tags": hot_tags,
                "top_items": top,
                "fallback_items": fallback_items,
            }
