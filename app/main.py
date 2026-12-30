import os
import re
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exception_handlers import http_exception_handler
from fastapi.responses import FileResponse
from sqlalchemy.orm import sessionmaker
from starlette.exceptions import HTTPException as StarletteHTTPException

from app import __version__
from app.api.accounts import router as accounts_router
from app.api.attachments import router as attachments_router
from app.api.auth import router as auth_router
from app.api.ding import router as ding_router
from app.api.heatmap import router as heatmap_router
from app.api.home import router as home_router
from app.api.imports import router as imports_router
from app.api.operation_logs import router as operation_logs_router
from app.api.projects import router as projects_router
from app.api.reminders import router as reminders_router
from app.api.reports import router as reports_router
from app.api.staff import router as staff_router
from app.api.workbench import router as workbench_router
from app.config import Settings, ensure_attachments_dir, get_settings
from app.db import create_engine_for, ensure_db_parent

BUILD_COMMIT_FILE = Path(__file__).resolve().parent.parent / ".build_commit"
DEFAULT_DIST_DIR = Path(__file__).resolve().parent.parent / "web" / "dist"
_COMMIT_RE = re.compile(r"^[0-9a-fA-F]{40}$")


def resolve_commit(commit_file: Path = BUILD_COMMIT_FILE) -> str:
    raw = os.environ.get("TRACKER_BUILD_COMMIT", "").strip()
    if not raw:
        try:
            raw = commit_file.read_text(encoding="utf-8").strip()
        except OSError:
            raw = ""
    return raw if _COMMIT_RE.fullmatch(raw) else "unknown"


def create_app(settings: Settings | None = None, dist_dir: Path | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        ensure_db_parent(app.state.settings.tracker_db_path)
        ensure_attachments_dir(app.state.settings.tracker_attachments_dir)
        yield

    app = FastAPI(title="jiuchan-hw-pm-tracker", version=__version__, lifespan=lifespan)
    engine = create_engine_for(settings.tracker_db_path)
    app.state.settings = settings
    app.state.engine = engine
    app.state.session_factory = sessionmaker(
        bind=engine, autoflush=False, expire_on_commit=False
    )
    app.include_router(accounts_router)
    app.include_router(attachments_router)
    app.include_router(auth_router)
    app.include_router(ding_router)
    app.include_router(heatmap_router)
    app.include_router(home_router)
    app.include_router(imports_router)
    app.include_router(operation_logs_router)
    app.include_router(projects_router)
    app.include_router(reminders_router)
    app.include_router(reports_router)
    app.include_router(staff_router)
    app.include_router(workbench_router)

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "version": __version__, "commit": resolve_commit()}

    dist = Path(dist_dir) if dist_dir is not None else DEFAULT_DIST_DIR
    if dist.is_dir():
        dist_root = dist.resolve()
        index_file = dist_root / "index.html"

        @app.exception_handler(StarletteHTTPException)
        async def spa_fallback(request: Request, exc: StarletteHTTPException):
            path = request.url.path
            is_api = path == "/api" or path.startswith("/api/")
            if exc.status_code == 404 and request.method == "GET" and not is_api:
                candidate = (dist_root / path.lstrip("/")).resolve()
                try:
                    candidate.relative_to(dist_root)
                except ValueError:
                    candidate = None
                if candidate is not None and candidate.is_file():
                    return FileResponse(candidate)
                if index_file.is_file():
                    return FileResponse(index_file)
            return await http_exception_handler(request, exc)

    return app


app = create_app()
