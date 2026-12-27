"""
FastAPI application entry point.

Run it with:  uvicorn airsky.main:app --reload   (from the backend/ folder)
or simply `make dev` from the repo root.
"""

from __future__ import annotations

import logging
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from airsky import __version__
from airsky.api.routes import router
from airsky.config import PACKAGE_DIR, REPO_ROOT, get_settings
from airsky.engine import Engine

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("airsky")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    log.info("AIRSKY %s starting in %s mode", __version__, settings.mode.upper())
    engine = Engine(settings)
    app.state.engine = engine
    await engine.start()
    try:
        yield
    finally:
        await engine.stop()
        log.info("AIRSKY stopped")


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="AIRSKY API",
        version=__version__,
        description="Sky-and-sea domain awareness from free public ADS-B and AIS data.",
        lifespan=lifespan,
    )
    app.add_middleware(GZipMiddleware, minimum_size=2000)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    started = time.time()

    @app.get("/health")
    def health() -> dict[str, object]:
        """Liveness check used by `make dev`, Docker and the frontend."""
        return {
            "status": "ok",
            "version": __version__,
            "mode": settings.mode,
            "uptime_s": round(time.time() - started, 1),
        }

    @app.get("/api/config")
    def config() -> dict[str, object]:
        """Public (non-secret) settings the frontend needs, e.g. the focus region."""
        return settings.public()

    @app.get("/api/static/land")
    def land() -> FileResponse:
        """Natural Earth land polygons for the region (offline basemap fallback)."""
        return FileResponse(PACKAGE_DIR / "static_data" / "land.geojson", media_type="application/geo+json")

    app.include_router(router)

    # In production (Docker) the built frontend is served from the same origin.
    dist = Path(REPO_ROOT / "frontend" / "dist")
    if dist.exists():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str) -> FileResponse:
            f = (dist / path).resolve()
            if not f.is_relative_to(dist.resolve()):
                return FileResponse(dist / "index.html")
            if path and f.is_dir() and (f / "index.html").is_file():
                return FileResponse(f / "index.html")  # e.g. the 3D story at /3d/
            return FileResponse(f if path and f.is_file() else dist / "index.html")

    return app


app = create_app()
