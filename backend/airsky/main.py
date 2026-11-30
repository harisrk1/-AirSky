"""
FastAPI application entry point.

Run it with:  uvicorn airsky.main:app --reload   (from the backend/ folder)
"""

from __future__ import annotations

import logging
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from airsky import __version__
from airsky.config import PACKAGE_DIR, get_settings

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("airsky")


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    log.info("AIRSKY %s starting in %s mode", __version__, settings.mode.upper())
    yield
    log.info("AIRSKY stopped")


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="AIRSKY API", version=__version__, lifespan=lifespan)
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

    return app


app = create_app()
