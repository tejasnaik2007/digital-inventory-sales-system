"""Tiny per-isolate cache for read-heavy screens (dashboard, reports, bootstrap).

D1's free plan allows 5M rows read per day and the dashboard aggregates over every sale,
so repeated loads must not hit the database each time. Entries live for a short time and
are dropped as soon as this isolate writes anything (see backend/db.py), so a user always
sees their own changes immediately.
"""

from __future__ import annotations

import time

DEFAULT_TTL = 60.0
_MAX_ENTRIES = 200
_store: dict = {}


def get(key):
    hit = _store.get(key)
    if not hit:
        return None
    expires, value = hit
    if expires < time.monotonic():
        _store.pop(key, None)
        return None
    return value


def put(key, value, ttl: float = DEFAULT_TTL):
    if len(_store) >= _MAX_ENTRIES:
        _store.clear()
    _store[key] = (time.monotonic() + ttl, value)
    return value


def clear():
    _store.clear()
