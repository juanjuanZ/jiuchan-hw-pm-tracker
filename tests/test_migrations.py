import os
import sqlite3
import subprocess
import sys
from pathlib import Path

from app.db import create_engine_for

REPO_ROOT = Path(__file__).resolve().parent.parent

EXPECTED_TABLES = {"admin", "projects", "project_nodes", "status_logs", "sessions"}


def _run_alembic(db_path, *args):
    env = dict(os.environ)
    env["TRACKER_DB_PATH"] = str(db_path)
    env["SESSION_SECRET"] = "migration-test-secret"
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=REPO_ROOT,
        env=env,
        capture_output=True,
        text=True,
    )


def _tables(db_path):
    conn = sqlite3.connect(db_path)
    try:
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
        return {row[0] for row in rows}
    finally:
        conn.close()


def test_upgrade_repeat_downgrade_upgrade(tmp_path):
    db_path = tmp_path / "migration.db"

    first = _run_alembic(db_path, "upgrade", "head")
    assert first.returncode == 0, first.stderr
    assert EXPECTED_TABLES <= _tables(db_path)

    second = _run_alembic(db_path, "upgrade", "head")
    assert second.returncode == 0, second.stderr
    assert EXPECTED_TABLES <= _tables(db_path)

    down = _run_alembic(db_path, "downgrade", "base")
    assert down.returncode == 0, down.stderr
    assert not (EXPECTED_TABLES & _tables(db_path))

    again = _run_alembic(db_path, "upgrade", "head")
    assert again.returncode == 0, again.stderr
    assert EXPECTED_TABLES <= _tables(db_path)


def test_sqlite_engine_sets_wal_and_foreign_keys(tmp_path):
    engine = create_engine_for(str(tmp_path / "pragma.db"))
    try:
        with engine.connect() as conn:
            foreign_keys = conn.exec_driver_sql("PRAGMA foreign_keys").scalar()
            journal_mode = conn.exec_driver_sql("PRAGMA journal_mode").scalar()
        assert foreign_keys == 1
        assert journal_mode.lower() == "wal"
    finally:
        engine.dispose()
