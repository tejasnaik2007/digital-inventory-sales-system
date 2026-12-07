"""Vercel entrypoint for Nexora POS.

Vercel's filesystem is read-only apart from /tmp, so the SQLite database lives in
/tmp and is re-seeded with the demo data whenever a new instance starts (same as Render).
"""

import os

os.environ.setdefault("DATABASE_URL", "sqlite:////tmp/nexora.db")

from backend.main import app  # noqa: E402,F401
