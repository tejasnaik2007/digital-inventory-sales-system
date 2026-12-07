"""Request dependencies shared by every route."""

from __future__ import annotations

import os

from fastapi import Depends, HTTPException, Request

from backend.db import D1Database, SqliteDatabase, optional_columns
from backend.security import read_token


def secret_key(request: Request) -> str:
    env = request.scope.get("env")
    if env is not None:
        value = getattr(env, "SECRET_KEY", None)
        if value:
            return str(value)
    return os.environ.get("SECRET_KEY", "dev-nexora-change-me")


async def get_db(request: Request):
    env = request.scope.get("env")
    if env is not None and getattr(env, "DB", None) is not None:
        database = D1Database(env.DB)
        try:
            yield database
        finally:
            await database.close()
        return
    database = SqliteDatabase()
    try:
        await database.begin()
        yield database
        await database.commit()
    except Exception:
        try:
            await database.rollback()
        except Exception:
            pass
        raise
    finally:
        await database.close()


async def current_user(request: Request, db=Depends(get_db)):
    header = request.headers.get("authorization", "")
    token = header[7:].strip() if header.lower().startswith("bearer ") else ""
    if not token:
        raise HTTPException(status_code=401, detail="Sign in to continue")
    payload = read_token(token, secret_key(request))
    if not payload:
        raise HTTPException(status_code=401, detail="Your session expired. Sign in again.")
    if "session_version" in await optional_columns(db):
        user = await db.query_one(
            "SELECT id, name, email, role, phone, active, created_at, session_version FROM users WHERE id = ?",
            (int(payload["sub"]),),
        )
        # A password reset or an admin password change bumps session_version and signs out older tokens.
        if user and int(payload.get("sv", 0) or 0) != int(user.get("session_version") or 0):
            raise HTTPException(status_code=401, detail="Your session ended. Sign in again.")
    else:
        user = await db.query_one(
            "SELECT id, name, email, role, phone, active, created_at FROM users WHERE id = ?",
            (int(payload["sub"]),),
        )
    if not user or not user["active"]:
        raise HTTPException(status_code=401, detail="This account is not active")
    return user


def require_roles(*roles):
    async def checker(user=Depends(current_user)):
        if roles and user["role"] not in roles:
            raise HTTPException(status_code=403, detail="You do not have permission for this action")
        return user

    return checker
