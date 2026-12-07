"""Forgot-password flow: one-time reset links, stored hashed, 30-minute expiry."""

from __future__ import annotations

import hashlib
import logging
import secrets
from datetime import datetime, timedelta
from urllib.parse import urlsplit

from backend import mailer
from backend.db import optional_columns
from backend.services import log_activity
from backend.security import hash_password

log = logging.getLogger("nexora.reset")

RESET_MINUTES = 30
GENERIC_MESSAGE = "If an account exists for that email, we've sent a password reset link. Check your inbox and spam folder."
MAX_PER_EMAIL = 3       # reset links per account per 15 minutes
MAX_PER_IP = 10         # reset requests per IP address per 15 minutes
WINDOW_MINUTES = 15

DEFAULT_ORIGIN = "https://digital-inventory-sales-system.pages.dev"
ALLOWED_HOSTS = {
    "digital-inventory-sales-system.pages.dev",
    "nexora-pos.indian-festivals.workers.dev",
    "digital-inventory-sales-system-h7x9.onrender.com",
    "digital-inventory-sales-system.vercel.app",
    "localhost",
    "127.0.0.1",
}
GITHUB_PAGES_HOST = "tejasnaik2007.github.io"
GITHUB_PAGES_PATH = "/digital-inventory-sales-system"


def _normalize_origin(value: str) -> str | None:
    if not value:
        return None
    parts = urlsplit(value.strip())
    host = (parts.hostname or "").lower()
    if parts.scheme not in ("http", "https") or not host:
        return None
    port = f":{parts.port}" if parts.port and parts.port not in (80, 443) else ""
    if host in ("localhost", "127.0.0.1"):
        return f"{parts.scheme}://{host}{port}"
    if parts.scheme != "https":
        return None
    if host == GITHUB_PAGES_HOST:
        if parts.path.rstrip("/").startswith(GITHUB_PAGES_PATH) or parts.path == "":
            return f"https://{host}{GITHUB_PAGES_PATH}"
        return None
    if host in ALLOWED_HOSTS or host.endswith(".digital-inventory-sales-system.pages.dev"):
        return f"https://{host}"
    return None


def site_origin(request, body_origin: str = "") -> str:
    """The site the reset link should point to, from an allowlist of our deployments."""
    candidates = [
        body_origin,
        request.headers.get("origin", ""),
        request.headers.get("referer", ""),
        str(request.base_url),
    ]
    for candidate in candidates:
        origin = _normalize_origin(candidate)
        if origin:
            return origin
    return DEFAULT_ORIGIN


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _stamp(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%d %H:%M:%S")


def client_ip(request) -> str:
    forwarded = request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for", "").split(",")[0]
    if forwarded.strip():
        return forwarded.strip()[:64]
    return (request.client.host if request.client else "")[:64]


async def bump_session_version(db, user_id: int) -> None:
    if "session_version" in await optional_columns(db):
        await db.execute("UPDATE users SET session_version = session_version + 1 WHERE id = ?", (user_id,))


async def request_reset(db, request, email: str, body_origin: str = "") -> dict:
    """Always returns the same message. Creates and emails a link only for eligible accounts."""
    ip = client_ip(request)
    now = datetime.now()
    since = _stamp(now - timedelta(minutes=WINDOW_MINUTES))
    try:
        ip_count = await db.query_one(
            "SELECT COUNT(*) AS c FROM password_resets WHERE request_ip = ? AND created_at >= ?", (ip, since)
        )
        if ip and int(ip_count["c"]) >= MAX_PER_IP:
            log.info("Password reset rate-limited for an IP")
            return {"ok": True, "message": GENERIC_MESSAGE}
        user = await db.query_one("SELECT * FROM users WHERE email = ?", (email,))
        google_only = bool(user) and user.get("auth_provider") == "google" and not str(user.get("password_hash", "")).startswith("pbkdf2_sha256$")
        if not user or not user["active"] or google_only:
            return {"ok": True, "message": GENERIC_MESSAGE}
        recent = await db.query_one(
            "SELECT COUNT(*) AS c FROM password_resets WHERE user_id = ? AND created_at >= ?", (user["id"], since)
        )
        if int(recent["c"]) >= MAX_PER_EMAIL:
            log.info("Password reset rate-limited for a user")
            return {"ok": True, "message": GENERIC_MESSAGE}
        token = secrets.token_urlsafe(32)
        await db.execute(
            "INSERT INTO password_resets (user_id, token_hash, expires_at, request_ip, created_at) VALUES (?, ?, ?, ?, ?)",
            (user["id"], hash_token(token), _stamp(now + timedelta(minutes=RESET_MINUTES)), ip, _stamp(now)),
        )
    except Exception as exc:
        # Missing table (migration not applied yet) or database trouble: stay generic.
        log.error("Password reset could not be stored: %s", exc)
        return {"ok": True, "message": GENERIC_MESSAGE}

    link = f"{site_origin(request, body_origin)}/reset.html?token={token}"
    subject, html, text = mailer.reset_email(user.get("name") or "", link, RESET_MINUTES)
    sent = await mailer.send_email(request.scope.get("env"), user["email"], user.get("name") or "", subject, html, text)
    try:
        await log_activity(db, user["id"], "password_reset_requested", "user", user["id"], "Reset link emailed" if sent else "Reset link created (email not sent)")
    except Exception:
        pass
    return {"ok": True, "message": GENERIC_MESSAGE}


class ResetError(Exception):
    pass


async def reset_password(db, token: str, password: str) -> dict:
    token = (token or "").strip()
    if not token or len(token) > 200:
        raise ResetError("This reset link is not valid. Request a new one.")
    try:
        row = await db.query_one(
            "SELECT r.id, r.user_id, r.expires_at, r.used_at, u.active FROM password_resets r "
            "JOIN users u ON u.id = r.user_id WHERE r.token_hash = ?",
            (hash_token(token),),
        )
    except Exception as exc:
        log.error("Password reset lookup failed: %s", exc)
        raise ResetError("Password reset isn't available right now. Ask an admin to set a new password.") from exc
    if not row or not row["active"]:
        raise ResetError("This reset link is not valid. Request a new one.")
    if row["used_at"]:
        raise ResetError("This reset link has already been used. Request a new one.")
    if str(row["expires_at"]) < _stamp(datetime.now()):
        raise ResetError("This reset link has expired. Request a new one.")
    # One statement changes the password only if this link is still unused and unexpired, and marks
    # the link (and any other open links for the account) used. Parallel requests can't both win.
    now = _stamp(datetime.now())
    changed = await db.execute(
        "UPDATE users SET password_hash = ? WHERE id = ? AND EXISTS ("
        "SELECT 1 FROM password_resets WHERE id = ? AND used_at IS NULL AND expires_at >= ?)",
        (await hash_password(password), row["user_id"], row["id"], now),
    )
    if not changed:
        raise ResetError("This reset link has already been used. Request a new one.")
    await db.execute(
        "UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL", (now, row["user_id"])
    )
    await bump_session_version(db, row["user_id"])
    try:
        await log_activity(db, row["user_id"], "password_reset", "user", row["user_id"], "Password changed with a reset link")
    except Exception:
        pass
    return {"ok": True, "message": "Your password has been changed. Sign in with your new password."}
