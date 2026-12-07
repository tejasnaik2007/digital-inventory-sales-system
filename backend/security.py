"""Password hashing and JWT signing with the standard library.

PBKDF2 and HMAC stay importable inside Cloudflare's Python worker, which
cannot load native modules such as bcrypt.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time

PBKDF2_ROUNDS = 50_000


async def _pbkdf2_sha256(password: bytes, salt: bytes, rounds: int) -> bytes:
    """PBKDF2-HMAC-SHA256.

    CPython has hashlib.pbkdf2_hmac. The Cloudflare Python Worker (Pyodide)
    is built without it, so there the Web Crypto API does the work natively.
    """
    if hasattr(hashlib, "pbkdf2_hmac"):
        return hashlib.pbkdf2_hmac("sha256", password, salt, rounds)
    import js  # type: ignore[import-not-found]
    from pyodide.ffi import to_js  # type: ignore[import-not-found]

    subtle = js.crypto.subtle
    key = await subtle.importKey(
        "raw", to_js(password), "PBKDF2", False, to_js(["deriveBits"])
    )
    params = to_js(
        {"name": "PBKDF2", "hash": "SHA-256", "salt": to_js(salt), "iterations": rounds},
        dict_converter=js.Object.fromEntries,
    )
    bits = await subtle.deriveBits(params, key, 256)
    return bytes(js.Uint8Array.new(bits).to_py())


async def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = await _pbkdf2_sha256(password.encode(), salt, PBKDF2_ROUNDS)
    return f"pbkdf2_sha256${PBKDF2_ROUNDS}${salt.hex()}${digest.hex()}"


async def verify_password(password: str, stored: str) -> bool:
    try:
        algo, rounds, salt_hex, digest_hex = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        check = await _pbkdf2_sha256(password.encode(), bytes.fromhex(salt_hex), int(rounds))
        return hmac.compare_digest(check.hex(), digest_hex)
    except Exception:
        return False


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _b64decode(data: str) -> bytes:
    pad = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + pad)


def create_token(user: dict, secret: str, hours: int = 12, session_version: int | None = None) -> str:
    header = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    payload = {
        "sub": int(user["id"]),
        "role": user["role"],
        "exp": int(time.time()) + hours * 3600,
        "sv": int(session_version if session_version is not None else (user.get("session_version") or 0)),
    }
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    signature = _b64(hmac.new(secret.encode(), f"{header}.{body}".encode(), hashlib.sha256).digest())
    return f"{header}.{body}.{signature}"


def read_token(token: str, secret: str) -> dict | None:
    try:
        header, body, signature = token.split(".")
        expected = _b64(hmac.new(secret.encode(), f"{header}.{body}".encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(expected, signature):
            return None
        payload = json.loads(_b64decode(body))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        return payload
    except Exception:
        return None
