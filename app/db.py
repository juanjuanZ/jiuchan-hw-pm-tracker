from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine


def sqlite_url(db_path: str) -> str:
    return f"sqlite:///{db_path}"


def ensure_db_parent(db_path: str) -> None:
    if db_path != ":memory:":
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)


def create_engine_for(db_path: str) -> Engine:
    engine = create_engine(sqlite_url(db_path), connect_args={"check_same_thread": False})

    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, connection_record):  # noqa: ANN001
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()

    return engine


def utcnow() -> datetime:
    """库内时间统一存 UTC 无时区值。"""
    return datetime.now(timezone.utc).replace(tzinfo=None)
