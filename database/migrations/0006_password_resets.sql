-- Forgot password: one-time reset links (only the SHA-256 hash of the token is stored).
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
-- Bumped when a password changes through reset or an admin, which signs out older sessions.
ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
