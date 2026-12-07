"""Google Sign-In: verify an ID token from Google Identity Services.

Google's tokeninfo endpoint checks the signature and expiry for us. We still check
the audience (our client id), issuer, expiry, and that the email is verified.
The HTTP call uses the Workers fetch API inside a Cloudflare Python Worker and
urllib everywhere else.
"""

from __future__ import annotations

import asyncio
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo?id_token="
VALID_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}
DEFAULT_ADMIN_EMAILS = "tejasnaik674@gmail.com"


class GoogleAuthError(Exception):
    def __init__(self, message: str, status: int = 401):
        super().__init__(message)
        self.status = status


def _env_value(env, name: str, default: str = "") -> str:
    if env is not None:
        value = getattr(env, name, None)
        if value:
            return str(value)
    return os.environ.get(name, default)


def google_client_id(env=None) -> str:
    return _env_value(env, "GOOGLE_CLIENT_ID").strip()


def admin_emails(env=None) -> set[str]:
    raw = _env_value(env, "ADMIN_EMAILS", DEFAULT_ADMIN_EMAILS)
    return {item.strip().lower() for item in raw.split(",") if item.strip()}


def _urllib_get(url: str):
    try:
        with urllib.request.urlopen(url, timeout=10) as response:
            return response.status, json.loads(response.read().decode())
    except urllib.error.HTTPError as exc:
        return exc.code, {}


async def fetch_tokeninfo(credential: str) -> dict:
    """Ask Google to validate the token. Returns the claims, or raises GoogleAuthError."""
    url = TOKENINFO_URL + urllib.parse.quote(credential, safe="")
    try:
        import js  # type: ignore[import-not-found]  # present inside Cloudflare Workers (Pyodide)
    except ImportError:
        js = None
    try:
        if js is not None:
            response = await js.fetch(url)
            status = int(response.status)
            body = (await response.json()).to_py() if status == 200 else {}
        else:
            status, body = await asyncio.to_thread(_urllib_get, url)
    except Exception as exc:
        raise GoogleAuthError("Could not reach Google to verify the sign-in", 502) from exc
    if status != 200 or not isinstance(body, dict):
        raise GoogleAuthError("Google sign-in could not be verified")
    return body


async def verify_google_credential(credential: str, client_id: str) -> dict:
    """Return the verified profile: sub, email, name, picture. Raise GoogleAuthError otherwise."""
    if not client_id:
        raise GoogleAuthError("Google sign-in is not set up on this server", 503)
    if not credential or len(credential) > 4096:
        raise GoogleAuthError("Missing Google credential", 400)
    claims = await fetch_tokeninfo(credential)
    if claims.get("aud") != client_id:
        raise GoogleAuthError("This Google sign-in was issued for a different app")
    if claims.get("iss") not in VALID_ISSUERS:
        raise GoogleAuthError("Google sign-in has an unexpected issuer")
    try:
        expires = int(claims.get("exp", 0))
    except (TypeError, ValueError):
        expires = 0
    if expires <= int(time.time()):
        raise GoogleAuthError("Your Google sign-in expired. Try again.")
    if str(claims.get("email_verified")).lower() != "true":
        raise GoogleAuthError("Verify your Google email address first")
    email = str(claims.get("email") or "").strip().lower()
    sub = str(claims.get("sub") or "")
    if not email or not sub:
        raise GoogleAuthError("Google did not share an email address")
    name = str(claims.get("name") or email.split("@")[0]).strip()[:120]
    return {"sub": sub, "email": email, "name": name, "picture": claims.get("picture", "")}
