import os
import re
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from sqlalchemy.orm import sessionmaker

from app import __version__
from app.api.auth import router as auth_router
from app.api.imports import router as imports_router
from app.api.projects import router as projects_router
from app.api.reports import router as reports_router
from app.config import Settings, get_settings
from app.db import create_engine_for, ensure_db_parent

BUILD_COMMIT_FILE = Path(__file__).resolve().parent.parent / ".build_commit"
_COMMIT_RE = re.compile(r"^[0-9a-fA-F]{40}$")


def resolve_commit(commit_file: Path = BUILD_COMMIT_FILE) -> str:
    raw = os.environ.get("TRACKER_BUILD_COMMIT", "").strip()
    if not raw:
        try:
            raw = commit_file.read_text(encoding="utf-8").strip()
        except OSError:
            raw = ""
    return raw if _COMMIT_RE.fullmatch(raw) else "unknown"


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        ensure_db_parent(app.state.settings.tracker_db_path)
        yield

    app = FastAPI(title="jiuchan-hw-pm-tracker", version=__version__, lifespan=lifespan)
    engine = create_engine_for(settings.tracker_db_path)
    app.state.settings = settings
    app.state.engine = engine
    app.state.session_factory = sessionmaker(
        bind=engine, autoflush=False, expire_on_commit=False
    )
    app.include_router(auth_router)
    app.include_router(imports_router)
    app.include_router(projects_router)
    app.include_router(reports_router)

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "version": __version__, "commit": resolve_commit()}

    return app


app = create_app()
