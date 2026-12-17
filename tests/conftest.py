import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("SESSION_SECRET", "test-session-secret")

from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parent.parent


def run_alembic(db_path: str, action: str, target: str = "head") -> None:
    cfg = Config(str(REPO_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(REPO_ROOT / "alembic"))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_path}")
    if action == "upgrade":
        command.upgrade(cfg, target)
    else:
        command.downgrade(cfg, target)


@pytest.fixture
def settings(tmp_path):
    from app.config import Settings

    s = Settings(
        session_secret="test-secret",
        tracker_db_path=str(tmp_path / "tracker.db"),
        tracker_cookie_secure=False,
        tracker_cookie_path="/",
    )
    run_alembic(s.tracker_db_path, "upgrade")
    return s


@pytest.fixture
def app(settings):
    from app.main import create_app

    return create_app(settings)


@pytest.fixture
def client(app):
    return TestClient(app)


@pytest.fixture
def initial_password(settings):
    from sqlalchemy.orm import sessionmaker

    from app.auth import create_admin
    from app.db import create_engine_for

    engine = create_engine_for(settings.tracker_db_path)
    try:
        with sessionmaker(bind=engine)() as db:
            return create_admin(db)
    finally:
        engine.dispose()
