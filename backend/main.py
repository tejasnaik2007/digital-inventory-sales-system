"""Nexora POS application.

Local development serves the API and the frontend from this process.
On Cloudflare the same app runs inside a Python worker and unmatched
paths are read from Workers static assets.
"""

from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response

from backend.db import init_sqlite
from backend.routers.api import router

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = (ROOT / "frontend").resolve()
log = logging.getLogger("nexora")


@asynccontextmanager
async def lifespan(app: FastAPI):
    if os.environ.get("NEXORA_RUNTIME") != "cloudflare":
        init_sqlite()
        log.info("SQLite ready at %s", os.environ.get("DATABASE_URL", "data/nexora.db"))
    yield


app = FastAPI(title="Nexora POS", docs_url="/api/docs", redoc_url=None, lifespan=lifespan)
app.include_router(router)

# The screens can also be served from GitHub Pages, so the API accepts that origin.
# Auth is a Bearer token in the Authorization header, not a cookie.
CORS_ORIGINS = [
    origin.strip()
    for origin in os.environ.get("CORS_ORIGINS", "https://tejasnaik2007.github.io").split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    expose_headers=["Content-Disposition"],
    max_age=86400,
)


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, exc: RequestValidationError):
    messages = []
    for error in exc.errors():
        loc = " ".join(str(part) for part in error.get("loc", []) if part != "body")
        messages.append(f"{loc}: {error.get('msg')}" if loc else error.get("msg", "Invalid input"))
    return JSONResponse(status_code=422, content={"detail": "; ".join(messages) or "Invalid input"})


@app.get("/")
async def home():
    return FileResponse(FRONTEND / "index.html")


@app.get("/login")
async def login_page():
    return FileResponse(FRONTEND / "login.html")


@app.api_route("/{path:path}", methods=["GET", "HEAD"])
async def frontend(path: str, request: Request):
    if path == "api" or path.startswith("api/"):
        raise HTTPException(status_code=404, detail="Not found")
    env = request.scope.get("env")
    assets = getattr(env, "ASSETS", None) if env is not None else None
    if assets is not None:
        asset_url = "https://assets.local/" + path
        asset_response = await assets.fetch(asset_url)
        body = asset_response.bytes()
        if hasattr(body, "__await__"):
            body = await body
        if hasattr(body, "to_py"):
            body = body.to_py()
        if isinstance(body, memoryview):
            body = body.tobytes()
        content_type = None
        try:
            content_type = asset_response.headers.get("content-type")
        except Exception:
            content_type = None
        return Response(content=bytes(body) if body is not None else b"", status_code=asset_response.status, media_type=content_type)
    candidate = (FRONTEND / path).resolve()
    if str(candidate).startswith(str(FRONTEND)) and candidate.is_file():
        return FileResponse(candidate)
    html = (FRONTEND / f"{path}.html").resolve()
    if str(html).startswith(str(FRONTEND)) and html.is_file():
        return FileResponse(html)
    raise HTTPException(status_code=404, detail="Not found")
