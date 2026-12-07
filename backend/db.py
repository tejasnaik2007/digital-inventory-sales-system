"""SQLite for local Python, Cloudflare D1 when the worker binding is present."""

from __future__ import annotations

import os
import sqlite3
from pathlib import Path

from backend import cache

ROOT = Path(__file__).resolve().parent.parent
SCHEMA_PATH = ROOT / "database" / "schema.sql"
SEED_PATH = ROOT / "database" / "seed.sql"
DEFAULT_SQLITE = ROOT / "data" / "nexora.db"


def sqlite_path() -> Path:
    url = os.environ.get("DATABASE_URL", "")
    if url.startswith("sqlite:///"):
        raw = url[len("sqlite:///") :]
        path = Path(raw) if raw.startswith("/") else ROOT / raw
    else:
        path = DEFAULT_SQLITE
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def _split_sql(script: str) -> list[str]:
    parts: list[str] = []
    buffer: list[str] = []
    for line in script.splitlines():
        stripped = line.strip()
        if stripped.startswith("--"):
            continue
        buffer.append(line)
        if stripped.endswith(";"):
            statement = "\n".join(buffer).strip().rstrip(";").strip()
            buffer = []
            if statement:
                parts.append(statement)
    tail = "\n".join(buffer).strip().rstrip(";").strip()
    if tail:
        parts.append(tail)
    return parts


PASSWORD_RESETS_SQL = """
CREATE TABLE IF NOT EXISTS password_resets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    request_ip TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_password_resets_ip ON password_resets(request_ip, created_at);
"""


def init_sqlite() -> None:
    """Create tables and load demo data the first time the local file is empty."""
    path = sqlite_path()
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.executescript(SCHEMA_PATH.read_text())
    columns = {row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()}
    if "auth_provider" not in columns:
        conn.execute("ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'password'")
    if "google_sub" not in columns:
        conn.execute("ALTER TABLE users ADD COLUMN google_sub TEXT")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL")
    if "session_version" not in columns:
        conn.execute("ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0")
    conn.executescript(PASSWORD_RESETS_SQL)
    count = conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"]
    if count == 0 and SEED_PATH.exists():
        conn.executescript(SEED_PATH.read_text())
    conn.commit()
    conn.close()


def _is_write(sql: str) -> bool:
    return sql.lstrip()[:6].upper() in ("INSERT", "UPDATE", "DELETE", "REPLACE", "CREATE", "ALTER ", "DROP T")


_OPTIONAL_COLUMNS: set[str] = set()


async def optional_columns(db) -> set[str]:
    """Which optional users columns exist. Lets the app run before migration 0006 is applied."""
    if not _OPTIONAL_COLUMNS:
        try:
            rows = await db.query("PRAGMA table_info(users)")
            names = {row.get("name") for row in rows}
            if "session_version" in names:
                _OPTIONAL_COLUMNS.add("session_version")
            _OPTIONAL_COLUMNS.add("checked")
        except Exception:
            pass
    return _OPTIONAL_COLUMNS


def to_py(value):
    if hasattr(value, "to_py"):
        return value.to_py()
    return value


class SqliteDatabase:
    """Async-shaped wrapper so route code matches the D1 adapter."""

    autocommit = False

    def __init__(self):
        self.conn = sqlite3.connect(sqlite_path(), timeout=30, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")

    async def begin(self):
        self.conn.execute("BEGIN")

    async def commit(self):
        self.conn.commit()

    async def rollback(self):
        self.conn.rollback()

    async def close(self):
        self.conn.close()

    async def query(self, sql: str, params=()):
        if _is_write(sql):
            cache.clear()
        cur = self.conn.execute(sql, params)
        return [dict(row) for row in cur.fetchall()]

    async def query_one(self, sql: str, params=()):
        rows = await self.query(sql, params)
        return rows[0] if rows else None

    async def execute(self, sql: str, params=()) -> int:
        cache.clear()
        cur = self.conn.execute(sql, params)
        return cur.rowcount if cur.rowcount is not None else 0

    async def insert(self, sql: str, params=()) -> int:
        cur = self.conn.execute(sql + " RETURNING id", params)
        row = cur.fetchone()
        return int(row["id"])

    async def executescript(self, script: str):
        for statement in _split_sql(script):
            self.conn.execute(statement)


class D1Database:
    """Cloudflare D1. Each statement is its own round trip; RETURNING supplies ids."""

    autocommit = True

    def __init__(self, d1):
        self.d1 = d1

    async def begin(self):
        return None

    async def commit(self):
        return None

    async def rollback(self):
        return None

    async def close(self):
        return None

    def _stmt(self, sql: str, params=()):
        stmt = self.d1.prepare(sql)
        if params:
            stmt = stmt.bind(*[_bind(value) for value in params])
        return stmt

    async def query(self, sql: str, params=()):
        if _is_write(sql):
            cache.clear()
        result = await self._stmt(sql, params).all()
        rows = to_py(getattr(result, "results", None)) or []
        return [dict(row) for row in rows]

    async def query_one(self, sql: str, params=()):
        rows = await self.query(sql, params)
        return rows[0] if rows else None

    async def execute(self, sql: str, params=()) -> int:
        cache.clear()
        result = await self._stmt(sql, params).run()
        meta = to_py(getattr(result, "meta", None)) or {}
        if isinstance(meta, dict):
            return int(meta.get("changes") or 0)
        return 0

    async def insert(self, sql: str, params=()) -> int:
        rows = await self.query(sql + " RETURNING id", params)
        if not rows:
            raise RuntimeError("Insert did not return an id")
        return int(rows[0]["id"])


def _bind(value):
    if isinstance(value, bool):
        return 1 if value else 0
    return value
