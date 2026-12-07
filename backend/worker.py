"""Cloudflare Python Worker entry. Static files are served from the assets binding."""

import os

os.environ["NEXORA_RUNTIME"] = "cloudflare"

from backend.main import app
from workers import asgi

Default = asgi.entrypoint(app)
