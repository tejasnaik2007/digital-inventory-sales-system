"""Cloudflare Python Worker entry. Static files are served from the assets binding."""

import os
import sys
import types

os.environ["NEXORA_RUNTIME"] = "cloudflare"

# Wrangler uploads the files in backend/ at the root of the Worker bundle, so
# there is no "backend" folder at runtime. Register this folder as the
# "backend" package so imports like `from backend.main import app` resolve.
if "backend" not in sys.modules:
    _pkg = types.ModuleType("backend")
    _pkg.__path__ = [os.path.dirname(os.path.abspath(__file__))]
    sys.modules["backend"] = _pkg

from backend.main import app  # noqa: E402
from workers import asgi  # noqa: E402

Default = asgi.entrypoint(app)
