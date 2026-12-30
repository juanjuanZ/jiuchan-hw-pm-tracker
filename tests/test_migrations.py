import os
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

from app.db import create_engine_for

REPO_ROOT = Path(__file__).resolve().parent.parent

EXPECTED_TABLES = {
    "admin",
    "projects",
    "project_nodes",
    "status_logs",
    "sessions",
    "node_change_logs",
    "overdue_snapshots",
    "overdue_backfills",
    "overdue_snapshot_runs",
    "reminders",
    "reminder_settings",
    "personal_todos",
    "project_follows",
    "operation_logs",
    "node_attachments",
    "ding_sends",
}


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


def _columns(db_path, table):
    conn = sqlite3.connect(db_path)
    try:
        return {row[1] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    finally:
        conn.close()


def test_owner_columns_migration_backfills_and_preserves_rows(tmp_path):
    db_path = tmp_path / "owner.db"
    first = _run_alembic(db_path, "upgrade", "0001_initial")
    assert first.returncode == 0, first.stderr
    assert "owner_role" not in _columns(db_path, "project_nodes")
    assert "owner_name" not in _columns(db_path, "project_nodes")

    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, status, "
            "created_at, updated_at) VALUES (1, 'OLD-1', 'M-1', '旧项目', '—', "
            "'进行中', '2026-12-17 00:00:00', '2026-12-17 00:00:00')"
        )
        for node_no, name in ((1, "产品立项"), (7, "设计图纸"), (17, "测试验证"),
                              (28, "项目复盘")):
            conn.execute(
                "INSERT INTO project_nodes (project_id, node_no, name, status)"
                " VALUES (1, ?, ?, '未开始')",
                (node_no, name),
            )
        conn.commit()
    finally:
        conn.close()

    up = _run_alembic(db_path, "upgrade", "head")
    assert up.returncode == 0, up.stderr
    conn = sqlite3.connect(db_path)
    try:
        rows = conn.execute(
            "SELECT node_no, name, owner_role, owner_name FROM project_nodes"
            " ORDER BY node_no"
        ).fetchall()
        project = conn.execute(
            "SELECT project_no, name FROM projects WHERE id = 1"
        ).fetchone()
    finally:
        conn.close()
    assert project == ("OLD-1", "旧项目")
    assert rows == [
        (1, "产品立项", "产品经理", ""),
        (7, "设计图纸", "结构工程师", ""),
        (17, "测试验证", "品质主管", ""),
        (28, "项目复盘", "部门经理", ""),
    ]

    down = _run_alembic(db_path, "downgrade", "0001_initial")
    assert down.returncode == 0, down.stderr
    assert "owner_role" not in _columns(db_path, "project_nodes")
    assert "owner_name" not in _columns(db_path, "project_nodes")
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute(
            "SELECT node_no, name, status FROM project_nodes ORDER BY node_no"
        ).fetchall() == [
            (1, "产品立项", "未开始"),
            (7, "设计图纸", "未开始"),
            (17, "测试验证", "未开始"),
            (28, "项目复盘", "未开始"),
        ]
    finally:
        conn.close()

    again = _run_alembic(db_path, "upgrade", "head")
    assert again.returncode == 0, again.stderr
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute(
            "SELECT node_no, owner_role FROM project_nodes ORDER BY node_no"
        ).fetchall() == [
            (1, "产品经理"),
            (7, "结构工程师"),
            (17, "品质主管"),
            (28, "部门经理"),
        ]
    finally:
        conn.close()


def test_plan_start_date_migration_upgrade_and_downgrade(tmp_path):
    db_path = tmp_path / "plan_start.db"
    assert _run_alembic(db_path, "upgrade", "head").returncode == 0
    assert "plan_start_date" in _columns(db_path, "projects")
    assert "plan_start_date" in _columns(db_path, "project_nodes")

    down = _run_alembic(db_path, "downgrade", "0002_project_node_owner")
    assert down.returncode == 0, down.stderr
    assert "plan_start_date" not in _columns(db_path, "projects")
    assert "plan_start_date" not in _columns(db_path, "project_nodes")

    up = _run_alembic(db_path, "upgrade", "head")
    assert up.returncode == 0, up.stderr
    assert "plan_start_date" in _columns(db_path, "projects")
    assert "plan_start_date" in _columns(db_path, "project_nodes")


def test_node_progress_migration_upgrade_and_downgrade(tmp_path):
    db_path = tmp_path / "node_progress.db"
    assert _run_alembic(db_path, "upgrade", "0003_plan_start_date").returncode == 0
    assert "node_progress" not in _columns(db_path, "project_nodes")

    up = _run_alembic(db_path, "upgrade", "head")
    assert up.returncode == 0, up.stderr
    assert "node_progress" in _columns(db_path, "project_nodes")

    down = _run_alembic(db_path, "downgrade", "0003_plan_start_date")
    assert down.returncode == 0, down.stderr
    assert "node_progress" not in _columns(db_path, "project_nodes")

    again = _run_alembic(db_path, "upgrade", "head")
    assert again.returncode == 0, again.stderr
    assert "node_progress" in _columns(db_path, "project_nodes")


def test_node_actual_start_migration_upgrade_and_downgrade(tmp_path):
    db_path = tmp_path / "node_actual_start.db"
    assert _run_alembic(db_path, "upgrade", "0011_role_template_v15").returncode == 0
    assert "actual_start_date" not in _columns(db_path, "project_nodes")
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, owner_role, "
            "status, created_at, updated_at) VALUES (1, 'HW-001', 'SCC-800', '旧项目', "
            "'张三', '产品经理', '进行中', '2026-12-20 00:00:00', '2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO project_nodes (id, project_id, node_no, name, owner_role, "
            "owner_name, status, actual_date) VALUES (1, 1, 1, 'PRD/MRD', '产品经理', "
            "'张三', '已完成', '2026-12-19')"
        )
        conn.commit()
    finally:
        conn.close()

    up = _run_alembic(db_path, "upgrade", "0012_node_actual_start")
    assert up.returncode == 0, up.stderr
    assert "actual_start_date" in _columns(db_path, "project_nodes")
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute(
            "SELECT status, actual_date, actual_start_date FROM project_nodes WHERE id = 1"
        ).fetchone() == ("已完成", "2026-12-19", None)
    finally:
        conn.close()

    down = _run_alembic(db_path, "downgrade", "0011_role_template_v15")
    assert down.returncode == 0, down.stderr
    assert "actual_start_date" not in _columns(db_path, "project_nodes")
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute(
            "SELECT status, actual_date FROM project_nodes WHERE id = 1"
        ).fetchone() == ("已完成", "2026-12-19")
    finally:
        conn.close()


def test_project_actual_start_migration_upgrade_and_downgrade(tmp_path):
    db_path = tmp_path / "project_actual_start.db"
    assert _run_alembic(db_path, "upgrade", "0013_staff_directory").returncode == 0
    assert "actual_start_date" not in _columns(db_path, "projects")
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, owner_role, "
            "status, created_at, updated_at) VALUES (1, 'HW-001', 'SCC-800', '旧项目', "
            "'张三', '产品经理', '进行中', '2026-12-20 00:00:00', '2026-12-20 00:00:00')"
        )
        conn.commit()
    finally:
        conn.close()

    up = _run_alembic(db_path, "upgrade", "0014_project_actual_start")
    assert up.returncode == 0, up.stderr
    assert "actual_start_date" in _columns(db_path, "projects")
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute(
            "SELECT project_no, status, actual_start_date FROM projects WHERE id = 1"
        ).fetchone() == ("HW-001", "进行中", None)
        assert conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0] == 1
    finally:
        conn.close()

    down = _run_alembic(db_path, "downgrade", "0013_staff_directory")
    assert down.returncode == 0, down.stderr
    assert "actual_start_date" not in _columns(db_path, "projects")
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute(
            "SELECT project_no, status FROM projects WHERE id = 1"
        ).fetchone() == ("HW-001", "进行中")
    finally:
        conn.close()

    again = _run_alembic(db_path, "upgrade", "head")
    assert again.returncode == 0, again.stderr
    assert "actual_start_date" in _columns(db_path, "projects")


def test_migrations_preserve_auth_sessions(tmp_path):
    db_path = tmp_path / "sessions.db"
    assert _run_alembic(db_path, "upgrade", "0001_initial").returncode == 0
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO admin (id, username, password_hash, must_change_password,"
            " updated_at) VALUES (1, 'admin', 'scrypt$x', 0, '2026-12-17 00:00:00')"
        )
        conn.execute(
            "INSERT INTO sessions (token_hash, admin_id, expires_at, created_at)"
            " VALUES ('hash-1', 1, '2027-01-16 00:00:00', '2026-12-17 00:00:00')"
        )
        conn.commit()
    finally:
        conn.close()

    up = _run_alembic(db_path, "upgrade", "head")
    assert up.returncode == 0, up.stderr
    down = _run_alembic(db_path, "downgrade", "0001_initial")
    assert down.returncode == 0, down.stderr
    conn = sqlite3.connect(db_path)
    try:
        rows = conn.execute(
            "SELECT token_hash, admin_id, expires_at FROM sessions"
        ).fetchall()
    finally:
        conn.close()
    assert rows == [("hash-1", 1, "2027-01-16 00:00:00")]


def test_project_owner_role_migration_upgrade_and_downgrade(tmp_path):
    db_path = tmp_path / "project_owner_role.db"
    assert _run_alembic(db_path, "upgrade", "0005_onboarding_completed").returncode == 0
    assert "owner_role" not in _columns(db_path, "projects")

    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO admin (id, username, password_hash, must_change_password,"
            " updated_at, onboarding_completed) VALUES (1, 'admin', 'scrypt$x', 0,"
            " '2026-12-17 00:00:00', 0)"
        )
        conn.execute(
            "INSERT INTO sessions (token_hash, admin_id, expires_at, created_at)"
            " VALUES ('hash-1', 1, '2027-01-16 00:00:00', '2026-12-17 00:00:00')"
        )
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, status,"
            " created_at, updated_at) VALUES (1, 'OLD-1', 'M-1', '旧项目', '张三',"
            " '进行中', '2026-12-17 00:00:00', '2026-12-17 00:00:00')"
        )
        for node_no, name, role in (
            (1, "产品立项", "产品经理"),
            (7, "设计图纸", "结构"),
            (26, "测试验收要求", "软件PM"),
        ):
            conn.execute(
                "INSERT INTO project_nodes (project_id, node_no, name, owner_role,"
                " status) VALUES (1, ?, ?, ?, '未开始')",
                (node_no, name, role),
            )
        conn.commit()
    finally:
        conn.close()

    up = _run_alembic(db_path, "upgrade", "head")
    assert up.returncode == 0, up.stderr
    assert "owner_role" in _columns(db_path, "projects")
    conn = sqlite3.connect(db_path)
    try:
        project = conn.execute(
            "SELECT project_no, owner, owner_role FROM projects WHERE id = 1"
        ).fetchone()
        nodes = conn.execute(
            "SELECT node_no, owner_role FROM project_nodes ORDER BY node_no"
        ).fetchall()
        admin = conn.execute(
            "SELECT username, onboarding_completed FROM admin WHERE id = 1"
        ).fetchone()
        sessions = conn.execute("SELECT token_hash FROM sessions").fetchall()
    finally:
        conn.close()
    assert project == ("OLD-1", "张三", "产品经理")
    assert nodes == [(1, "产品经理"), (7, "结构工程师"), (26, "项目经理")]
    assert admin == ("admin", 0)
    assert sessions == [("hash-1",)]

    down = _run_alembic(db_path, "downgrade", "0005_onboarding_completed")
    assert down.returncode == 0, down.stderr
    assert "owner_role" not in _columns(db_path, "projects")
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute(
            "SELECT project_no, name, owner FROM projects WHERE id = 1"
        ).fetchone() == ("OLD-1", "旧项目", "张三")
        assert conn.execute(
            "SELECT node_no, owner_role FROM project_nodes ORDER BY node_no"
        ).fetchall() == [(1, "产品经理"), (7, "结构"), (26, "PM")]
        assert conn.execute("SELECT username FROM admin WHERE id = 1").fetchone() == ("admin",)
        assert conn.execute("SELECT token_hash FROM sessions").fetchall() == [("hash-1",)]
    finally:
        conn.close()

    again = _run_alembic(db_path, "upgrade", "head")
    assert again.returncode == 0, again.stderr
    assert "owner_role" in _columns(db_path, "projects")
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute(
            "SELECT owner_role FROM projects WHERE id = 1"
        ).fetchone() == ("产品经理",)
    finally:
        conn.close()


OLD_ROLES = [
    "产品经理",
    "研发经理",
    "PM",
    "软件PM",
    "ID",
    "结构",
    "硬件",
    "嵌入式",
    "测试",
    "生产总监",
]
UPGRADED_ROLES = [
    "产品经理",
    "部门经理",
    "项目经理",
    "项目经理",
    "产品经理",
    "结构工程师",
    "硬件开发工程师",
    "嵌入式软件工程师",
    "品质主管",
    "生产总监",
]
DOWNGRADED_ROLES = [
    "产品经理",
    "研发经理",
    "PM",
    "PM",
    "产品经理",
    "结构",
    "硬件",
    "嵌入式",
    "品质主管",
    "生产总监",
]
ROLE_COLUMNS = [
    ("admin", "job_role"),
    ("projects", "owner_role"),
    ("project_nodes", "owner_role"),
    ("overdue_snapshots", "owner_role"),
    ("overdue_backfills", "owner_role"),
    ("reminders", "owner_role"),
]


def _role_rows(db_path):
    conn = sqlite3.connect(db_path)
    try:
        return {
            table: conn.execute(
                f"SELECT id, {column} FROM {table} ORDER BY id"
            ).fetchall()
            for table, column in ROLE_COLUMNS
        }
    finally:
        conn.close()


def test_role_template_v15_migration_maps_six_tables_and_downgrade(tmp_path):
    db_path = tmp_path / "role_template_v15.db"
    base = _run_alembic(db_path, "upgrade", "0010_workbench")
    assert base.returncode == 0, base.stderr
    roles = [*OLD_ROLES, "历史岗位"]
    conn = sqlite3.connect(db_path)
    try:
        for index, role in enumerate(roles, start=1):
            conn.execute(
                "INSERT INTO admin (id, username, password_hash, must_change_password, "
                "onboarding_completed, display_name, job_role, role, is_active, updated_at) "
                "VALUES (?, ?, 'hash', 0, 0, '用户', ?, 'member', 1, "
                "'2026-12-20 00:00:00')",
                (index, f"user-{index}", role),
            )
            conn.execute(
                "INSERT INTO projects (id, project_no, model, name, owner, owner_role, "
                "status, created_at, updated_at) VALUES (?, ?, 'M-1', '项目', '张三', ?, "
                "'进行中', '2026-12-20 00:00:00', '2026-12-20 00:00:00')",
                (index, f"P-{index}", role),
            )
            conn.execute(
                "INSERT INTO project_nodes (id, project_id, node_no, name, owner_role, "
                "owner_name, status) VALUES (?, 1, ?, 'PRD/MRD', ?, '张三', '未开始')",
                (index, index, role),
            )
            conn.execute(
                "INSERT INTO overdue_snapshots (id, snapshot_date, project_id, node_id, "
                "node_no, node_name, phase, owner_role, owner_name, status, "
                "plan_finish_date, overdue_days) VALUES (?, '2026-12-17', 1, ?, ?, "
                "'PRD/MRD', '立项', ?, '张三', '未开始', '2026-12-20', 1)",
                (index, index, index, role),
            )
            conn.execute(
                "INSERT INTO overdue_backfills (id, project_id, node_id, node_no, "
                "node_name, phase, owner_role, owner_name, plan_finish_date, "
                "actual_finish_date, overdue_days, created_at) VALUES (?, 1, ?, ?, "
                "'PRD/MRD', '立项', ?, '张三', '2026-12-20', '2026-12-21', 1, "
                "'2026-12-21 00:00:00')",
                (index, index, index, role),
            )
            conn.execute(
                "INSERT INTO reminders (id, account_id, project_id, node_id, "
                "reminder_type, plan_date, period_key, days, project_no, project_name, "
                "project_model, node_no, node_name, phase, owner_role, owner_name, "
                "created_at) VALUES (?, ?, 1, ?, 'today', '2026-12-20', '', 0, 'P-1', "
                "'项目', 'M-1', ?, 'PRD/MRD', '立项', ?, '张三', "
                "'2026-12-20 00:00:00')",
                (index, index, index, index, role),
            )
        conn.commit()
    finally:
        conn.close()

    def expected(values):
        return {
            table: [(index, value) for index, value in enumerate(values, start=1)]
            + [(len(values) + 1, "历史岗位")]
            for table, _ in ROLE_COLUMNS
        }

    def table_counts():
        conn = sqlite3.connect(db_path)
        try:
            return {
                table: conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                for table, _ in ROLE_COLUMNS
            }
        finally:
            conn.close()

    counts = table_counts()
    assert counts == {table: len(roles) for table, _ in ROLE_COLUMNS}
    assert _role_rows(db_path) == {
        table: [(index, role) for index, role in enumerate(roles, start=1)]
        for table, _ in ROLE_COLUMNS
    }

    up = _run_alembic(db_path, "upgrade", "head")
    assert up.returncode == 0, up.stderr
    assert table_counts() == counts
    assert _role_rows(db_path) == expected(UPGRADED_ROLES)

    again = _run_alembic(db_path, "upgrade", "head")
    assert again.returncode == 0, again.stderr
    assert table_counts() == counts
    assert _role_rows(db_path) == expected(UPGRADED_ROLES)

    down = _run_alembic(db_path, "downgrade", "0010_workbench")
    assert down.returncode == 0, down.stderr
    assert table_counts() == counts
    assert _role_rows(db_path) == expected(DOWNGRADED_ROLES)

    reup = _run_alembic(db_path, "upgrade", "head")
    assert reup.returncode == 0, reup.stderr
    assert table_counts() == counts
    assert _role_rows(db_path) == expected(UPGRADED_ROLES)


def test_overdue_history_migration_upgrade_downgrade_preserves_rows(tmp_path):
    db_path = tmp_path / "overdue_history.db"
    base = _run_alembic(db_path, "upgrade", "0007_accounts_roles")
    assert base.returncode == 0, base.stderr
    assert not (
        {
            "node_change_logs",
            "overdue_snapshots",
            "overdue_backfills",
            "overdue_snapshot_runs",
        }
        & _tables(db_path)
    )

    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, status, "
            "created_at, updated_at) VALUES (1, 'OLD-1', 'M-1', '旧项目', '—', "
            "'进行中', '2026-12-17 00:00:00', '2026-12-17 00:00:00')"
        )
        conn.execute(
            "INSERT INTO project_nodes (project_id, node_no, name, status)"
            " VALUES (1, 1, '产品立项', '未开始')"
        )
        conn.commit()
    finally:
        conn.close()

    up = _run_alembic(db_path, "upgrade", "head")
    assert up.returncode == 0, up.stderr
    assert EXPECTED_TABLES <= _tables(db_path)
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute(
            "SELECT project_no, name FROM projects WHERE id = 1"
        ).fetchone() == ("OLD-1", "旧项目")
        assert conn.execute(
            "SELECT node_no, name, status FROM project_nodes"
        ).fetchall() == [(1, "产品立项", "未开始")]
    finally:
        conn.close()

    down = _run_alembic(db_path, "downgrade", "0007_accounts_roles")
    assert down.returncode == 0, down.stderr
    assert not (
        {
            "node_change_logs",
            "overdue_snapshots",
            "overdue_backfills",
            "overdue_snapshot_runs",
        }
        & _tables(db_path)
    )
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute(
            "SELECT project_no, name FROM projects WHERE id = 1"
        ).fetchone() == ("OLD-1", "旧项目")
        assert conn.execute(
            "SELECT node_no, name, status FROM project_nodes"
        ).fetchall() == [(1, "产品立项", "未开始")]
    finally:
        conn.close()


def _old_tables_snapshot(db_path):
    conn = sqlite3.connect(db_path)
    try:
        tables = sorted(
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' "
                "AND name NOT LIKE 'sqlite_%' AND name != 'alembic_version'"
            ).fetchall()
        )
        snapshot = {}
        for table in tables:
            columns = [
                row[1] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()
            ]
            rows = conn.execute(f"SELECT * FROM {table} ORDER BY 1").fetchall()
            snapshot[table] = (columns, rows)
        return snapshot
    finally:
        conn.close()


def test_reminders_migration_up_down_up_preserves_existing_data(tmp_path):
    db_path = tmp_path / "reminders_migration.db"
    base = _run_alembic(db_path, "upgrade", "0008_overdue_history")
    assert base.returncode == 0, base.stderr
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO admin (id, username, password_hash, must_change_password, "
            "onboarding_completed, display_name, job_role, role, is_active, updated_at) "
            "VALUES (1, 'admin', 'hash', 0, 0, '管理员', '产品经理', 'admin', 1, "
            "'2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, owner_role, status, "
            "created_at, updated_at) VALUES (1, 'HW-001', 'SCC-800', '旧项目', '张三', "
            "'产品经理', '进行中', '2026-12-20 00:00:00', '2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO project_nodes (id, project_id, node_no, name, owner_role, "
            "owner_name, status) VALUES (1, 1, 1, 'PRD/MRD', '产品经理', '张三', '未开始')"
        )
        conn.commit()
    finally:
        conn.close()
    before = _old_tables_snapshot(db_path)

    def old_tables_unchanged():
        after = _old_tables_snapshot(db_path)
        for table, (columns, rows) in before.items():
            acols, arows = after.get(table, ([], []))
            if not set(columns) <= set(acols):
                return False
            idx = [acols.index(c) for c in columns]
            if [tuple(r[i] for i in idx) for r in arows] != rows:
                return False
        return True

    up = _run_alembic(db_path, "upgrade", "head")
    assert up.returncode == 0, up.stderr
    assert {"reminders", "reminder_settings"} <= _tables(db_path)
    assert old_tables_unchanged()

    down = _run_alembic(db_path, "downgrade", "0008_overdue_history")
    assert down.returncode == 0, down.stderr
    assert not ({"reminders", "reminder_settings"} & _tables(db_path))
    assert old_tables_unchanged()

    again = _run_alembic(db_path, "upgrade", "head")
    assert again.returncode == 0, again.stderr
    assert {"reminders", "reminder_settings"} <= _tables(db_path)
    assert old_tables_unchanged()


def _trigger_names(db_path):
    conn = sqlite3.connect(db_path)
    try:
        return {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='trigger'"
            ).fetchall()
        }
    finally:
        conn.close()


def _count_rows(db_path, table):
    conn = sqlite3.connect(db_path)
    try:
        return conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
    finally:
        conn.close()


def test_workbench_migration_up_down_up_preserves_existing_data(tmp_path):
    db_path = tmp_path / "workbench_migration.db"
    base = _run_alembic(db_path, "upgrade", "0009_reminders")
    assert base.returncode == 0, base.stderr
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO admin (id, username, password_hash, must_change_password, "
            "onboarding_completed, display_name, job_role, role, is_active, updated_at) "
            "VALUES (1, 'admin', 'hash', 0, 0, '管理员', '产品经理', 'admin', 1, "
            "'2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, owner_role, status, "
            "created_at, updated_at) VALUES (1, 'HW-001', 'SCC-800', '旧项目', '张三', "
            "'产品经理', '进行中', '2026-12-20 00:00:00', '2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO project_nodes (id, project_id, node_no, name, owner_role, "
            "owner_name, status) VALUES (1, 1, 1, 'PRD/MRD', '产品经理', '张三', '未开始')"
        )
        conn.execute(
            "INSERT INTO reminders (id, account_id, project_id, node_id, reminder_type, "
            "plan_date, period_key, days, project_no, project_name, project_model, "
            "node_no, node_name, phase, owner_role, owner_name, created_at) "
            "VALUES (1, 1, 1, 1, 'today', '2026-12-20', '', 0, 'HW-001', '旧项目', "
            "'SCC-800', 1, 'PRD/MRD', '立项', '产品经理', '张三', "
            "'2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO reminder_settings (id, account_id, advance_days, "
            "in_app_enabled, updated_at) VALUES (1, 1, 7, 1, '2026-12-20 00:00:00')"
        )
        conn.commit()
    finally:
        conn.close()
    before = _old_tables_snapshot(db_path)

    def old_tables_unchanged():
        after = _old_tables_snapshot(db_path)
        for table, (columns, rows) in before.items():
            acols, arows = after.get(table, ([], []))
            if not set(columns) <= set(acols):
                return False
            idx = [acols.index(c) for c in columns]
            if [tuple(r[i] for i in idx) for r in arows] != rows:
                return False
        return True

    new_tables = {"personal_todos", "project_follows"}
    trigger = "trg_personal_todos_clear_project"

    up = _run_alembic(db_path, "upgrade", "0010_workbench")
    assert up.returncode == 0, up.stderr
    assert new_tables <= _tables(db_path)
    assert _count_rows(db_path, "personal_todos") == 0
    assert _count_rows(db_path, "project_follows") == 0
    assert trigger in _trigger_names(db_path)
    assert old_tables_unchanged()

    down = _run_alembic(db_path, "downgrade", "0009_reminders")
    assert down.returncode == 0, down.stderr
    assert not (new_tables & _tables(db_path))
    assert trigger not in _trigger_names(db_path)
    assert old_tables_unchanged()

    again = _run_alembic(db_path, "upgrade", "0010_workbench")
    assert again.returncode == 0, again.stderr
    assert new_tables <= _tables(db_path)
    assert _count_rows(db_path, "personal_todos") == 0
    assert _count_rows(db_path, "project_follows") == 0
    assert trigger in _trigger_names(db_path)
    assert old_tables_unchanged()


def _table_sql(db_path, table):
    conn = sqlite3.connect(db_path)
    try:
        row = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (table,)
        ).fetchone()
        return row[0] if row else ""
    finally:
        conn.close()


def _index_names(db_path, table):
    conn = sqlite3.connect(db_path)
    try:
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name=?", (table,)
        ).fetchall()
        return {row[0] for row in rows if row[0]}
    finally:
        conn.close()


def test_node_done_notify_migration_up_down_up_preserves_existing_data(tmp_path):
    db_path = tmp_path / "node_done_notify_migration.db"
    base = _run_alembic(db_path, "upgrade", "0015_operation_logs")
    assert base.returncode == 0, base.stderr
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO admin (id, username, password_hash, must_change_password, "
            "onboarding_completed, display_name, job_role, role, is_active, updated_at) "
            "VALUES (1, 'admin', 'hash', 0, 0, '管理员', '产品经理', 'admin', 1, "
            "'2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO staff (id, name, department, job_role, status, created_at, updated_at) "
            "VALUES (1, '张三', '研发部', '产品经理', 'active', "
            "'2026-12-20 00:00:00', '2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, owner_role, status, "
            "created_at, updated_at) VALUES (1, 'HW-001', 'SCC-800', '旧项目', '张三', "
            "'产品经理', '进行中', '2026-12-20 00:00:00', '2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO project_nodes (id, project_id, node_no, name, owner_role, "
            "owner_name, status) VALUES (1, 1, 1, 'PRD/MRD', '产品经理', '张三', '未开始')"
        )
        conn.execute(
            "INSERT INTO reminders (id, account_id, project_id, node_id, reminder_type, "
            "plan_date, period_key, days, project_no, project_name, project_model, "
            "node_no, node_name, phase, owner_role, owner_name, created_at) "
            "VALUES (1, 1, 1, 1, 'today', '2026-12-20', '', 0, 'HW-001', '旧项目', "
            "'SCC-800', 1, 'PRD/MRD', '立项', '产品经理', '张三', "
            "'2026-12-20 00:00:00')"
        )
        conn.commit()
    finally:
        conn.close()
    before = _old_tables_snapshot(db_path)

    def old_tables_unchanged():
        after = _old_tables_snapshot(db_path)
        for table, (columns, rows) in before.items():
            acols, arows = after.get(table, ([], []))
            if not set(columns) <= set(acols):
                return False
            idx = [acols.index(c) for c in columns]
            if [tuple(r[i] for i in idx) for r in arows] != rows:
                return False
        return True

    up = _run_alembic(db_path, "upgrade", "0016_node_done_notify")
    assert up.returncode == 0, up.stderr
    assert {"material_url", "reviewer_account_id", "reviewer_name"} <= _columns(
        db_path, "project_nodes"
    )
    assert "email" in _columns(db_path, "staff")
    assert {"material_url", "operator_name"} <= _columns(db_path, "reminders")
    node_sql = _table_sql(db_path, "project_nodes")
    assert "fk_project_nodes_reviewer_account_id" in node_sql
    assert "SET NULL" in node_sql
    reminder_sql = _table_sql(db_path, "reminders")
    assert "ck_reminders_type" in reminder_sql
    assert "node_done" in reminder_sql
    assert "uq_reminders_account_node_type_plan_period" in reminder_sql
    assert {
        "ix_reminders_account_created",
        "ix_reminders_account_unread",
    } <= _index_names(db_path, "reminders")
    assert old_tables_unchanged()

    # 新约束接受 node_done；旧三值行仍在
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO reminders (id, account_id, project_id, node_id, reminder_type, "
            "plan_date, period_key, days, project_no, project_name, project_model, "
            "node_no, node_name, phase, owner_role, owner_name, created_at, "
            "material_url, operator_name) VALUES (2, 1, 1, 1, 'node_done', "
            "'2026-12-20', 'd1', 0, 'HW-001', '旧项目', 'SCC-800', 1, 'PRD/MRD', "
            "'立项', '产品经理', '张三', '2026-12-20 00:00:00', "
            "'https://example.com/a', '管理员')"
        )
        conn.commit()
    finally:
        conn.close()
    assert _count_rows(db_path, "reminders") == 2

    down = _run_alembic(db_path, "downgrade", "0015_operation_logs")
    assert down.returncode == 0, down.stderr
    assert not ({"material_url", "reviewer_account_id", "reviewer_name"} & _columns(
        db_path, "project_nodes"
    ))
    assert "email" not in _columns(db_path, "staff")
    assert not ({"material_url", "operator_name"} & _columns(db_path, "reminders"))
    assert "node_done" not in _table_sql(db_path, "reminders")
    assert {
        "ix_reminders_account_created",
        "ix_reminders_account_unread",
    } <= _index_names(db_path, "reminders")
    # 旧行保留，node_done 行删除
    assert _count_rows(db_path, "reminders") == 1
    assert old_tables_unchanged()
    conn = sqlite3.connect(db_path)
    try:
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO reminders (id, account_id, project_id, node_id, reminder_type, "
                "plan_date, period_key, days, project_no, project_name, project_model, "
                "node_no, node_name, phase, owner_role, owner_name, created_at) "
                "VALUES (3, 1, 1, 1, 'node_done', '2026-12-20', 'd2', 0, 'HW-001', "
                "'旧项目', 'SCC-800', 1, 'PRD/MRD', '立项', '产品经理', '张三', "
                "'2026-12-20 00:00:00')"
            )
    finally:
        conn.close()

    again = _run_alembic(db_path, "upgrade", "0016_node_done_notify")
    assert again.returncode == 0, again.stderr
    assert "email" in _columns(db_path, "staff")
    assert "node_done" in _table_sql(db_path, "reminders")
    assert _count_rows(db_path, "reminders") == 1
    assert old_tables_unchanged()


def test_node_attachments_migration_up_down_up_preserves_existing_data(tmp_path):
    db_path = tmp_path / "node_attachments_migration.db"
    base = _run_alembic(db_path, "upgrade", "0016_node_done_notify")
    assert base.returncode == 0, base.stderr
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO admin (id, username, password_hash, must_change_password, "
            "onboarding_completed, display_name, job_role, role, is_active, updated_at) "
            "VALUES (1, 'admin', 'hash', 0, 0, '管理员', '产品经理', 'admin', 1, "
            "'2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO staff (id, name, department, job_role, status, created_at, updated_at) "
            "VALUES (1, '张三', '研发部', '产品经理', 'active', "
            "'2026-12-20 00:00:00', '2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, owner_role, status, "
            "created_at, updated_at) VALUES (1, 'HW-001', 'SCC-800', '旧项目', '张三', "
            "'产品经理', '进行中', '2026-12-20 00:00:00', '2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO project_nodes (id, project_id, node_no, name, owner_role, "
            "owner_name, status) VALUES (1, 1, 1, 'PRD/MRD', '产品经理', '张三', '未开始')"
        )
        conn.execute(
            "INSERT INTO reminders (id, account_id, project_id, node_id, reminder_type, "
            "plan_date, period_key, days, project_no, project_name, project_model, "
            "node_no, node_name, phase, owner_role, owner_name, created_at) "
            "VALUES (1, 1, 1, 1, 'node_done', '2026-12-20', 'd1', 0, 'HW-001', '旧项目', "
            "'SCC-800', 1, 'PRD/MRD', '立项', '产品经理', '张三', "
            "'2026-12-20 00:00:00')"
        )
        conn.commit()
    finally:
        conn.close()
    before = _old_tables_snapshot(db_path)

    def old_tables_unchanged():
        after = _old_tables_snapshot(db_path)
        for table, (columns, rows) in before.items():
            acols, arows = after.get(table, ([], []))
            if not set(columns) <= set(acols):
                return False
            idx = [acols.index(c) for c in columns]
            if [tuple(r[i] for i in idx) for r in arows] != rows:
                return False
        return True

    up = _run_alembic(db_path, "upgrade", "0017_node_attachments")
    assert up.returncode == 0, up.stderr
    assert "node_attachments" in _tables(db_path)
    assert _columns(db_path, "node_attachments") == {
        "id",
        "node_id",
        "original_name",
        "stored_name",
        "size",
        "mime",
        "uploaded_by",
        "uploaded_by_account_id",
        "created_at",
    }
    assert "attachment_count" in _columns(db_path, "reminders")
    att_sql = _table_sql(db_path, "node_attachments")
    assert "fk_node_attachments_node_id" in att_sql
    assert "fk_node_attachments_uploaded_by_account_id" in att_sql
    assert "CASCADE" in att_sql and "SET NULL" in att_sql
    assert "uq_node_attachments_stored_name" in att_sql or "UNIQUE" in att_sql
    assert "ix_node_attachments_node_id" in _index_names(db_path, "node_attachments")
    assert old_tables_unchanged()

    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO node_attachments (id, node_id, original_name, stored_name, "
            "size, mime, uploaded_by, uploaded_by_account_id, created_at) VALUES "
            "(1, 1, '资料.pdf', 'abc123', 1024, 'application/pdf', '管理员', 1, "
            "'2026-12-28 00:00:00')"
        )
        conn.execute("UPDATE reminders SET attachment_count = 1 WHERE id = 1")
        conn.commit()
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO node_attachments (id, node_id, original_name, stored_name, "
                "size, mime, uploaded_by, uploaded_by_account_id, created_at) VALUES "
                "(2, 1, '重复.pdf', 'abc123', 1, 'application/pdf', '管理员', 1, "
                "'2026-12-28 00:00:00')"
            )
    finally:
        conn.close()
    assert _count_rows(db_path, "node_attachments") == 1

    down = _run_alembic(db_path, "downgrade", "0016_node_done_notify")
    assert down.returncode == 0, down.stderr
    assert "node_attachments" not in _tables(db_path)
    assert "attachment_count" not in _columns(db_path, "reminders")
    assert _count_rows(db_path, "reminders") == 1
    assert "node_done" in _table_sql(db_path, "reminders")
    assert old_tables_unchanged()

    again = _run_alembic(db_path, "upgrade", "0017_node_attachments")
    assert again.returncode == 0, again.stderr
    assert "node_attachments" in _tables(db_path)
    assert "attachment_count" in _columns(db_path, "reminders")
    assert _count_rows(db_path, "reminders") == 1
    assert old_tables_unchanged()


def test_node_ding_migration_up_down_up_preserves_existing_data(tmp_path):
    db_path = tmp_path / "node_ding_migration.db"
    base = _run_alembic(db_path, "upgrade", "0017_node_attachments")
    assert base.returncode == 0, base.stderr
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO admin (id, username, password_hash, must_change_password, "
            "onboarding_completed, display_name, job_role, role, is_active, updated_at) "
            "VALUES (1, 'admin', 'hash', 0, 0, '管理员', '产品经理', 'admin', 1, "
            "'2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO staff (id, name, department, job_role, status, created_at, updated_at) "
            "VALUES (1, '张三', '研发部', '产品经理', 'active', "
            "'2026-12-20 00:00:00', '2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, owner_role, status, "
            "created_at, updated_at) VALUES (1, 'DING-001', 'SCC-800', '叮项目', '张三', "
            "'产品经理', '进行中', '2026-12-20 00:00:00', '2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO project_nodes (id, project_id, node_no, name, owner_role, "
            "owner_name, status) VALUES (1, 1, 1, 'PRD/MRD', '产品经理', '张三', '未开始')"
        )
        rows = [
            (1, "due_soon", ""),
            (2, "today", ""),
            (3, "overdue", ""),
            (4, "node_done", "op"),
        ]
        for rid, reminder_type, period_key in rows:
            conn.execute(
                "INSERT INTO reminders (id, account_id, project_id, node_id, reminder_type, "
                "plan_date, period_key, days, project_no, project_name, project_model, "
                "node_no, node_name, phase, owner_role, owner_name, created_at, "
                "material_url, operator_name, attachment_count) VALUES (?, 1, 1, 1, ?, "
                "'2026-12-20', ?, 0, 'DING-001', '叮项目', 'SCC-800', 1, 'PRD/MRD', '立项', "
                "'产品经理', '张三', '2026-12-20 00:00:00', NULL, '管理员', 0)",
                (rid, reminder_type, period_key),
            )
        conn.commit()
    finally:
        conn.close()
    before = _old_tables_snapshot(db_path)

    def old_tables_unchanged():
        after = _old_tables_snapshot(db_path)
        for table, (columns, rows) in before.items():
            acols, arows = after.get(table, ([], []))
            if not set(columns) <= set(acols):
                return False
            idx = [acols.index(c) for c in columns]
            if [tuple(r[i] for i in idx) for r in arows] != rows:
                return False
        return True

    up = _run_alembic(db_path, "upgrade", "0018_node_ding")
    assert up.returncode == 0, up.stderr
    assert "ding_sends" in _tables(db_path)
    assert _columns(db_path, "ding_sends") == {
        "id",
        "created_at",
        "sender_account_id",
        "recipient_account_id",
        "project_id",
        "node_id",
        "channel",
    }
    assert "ix_ding_sends_node_recipient_created" in _index_names(db_path, "ding_sends")
    assert "ix_ding_sends_sender_created" in _index_names(db_path, "ding_sends")
    assert "message" in _columns(db_path, "reminders")
    rem_sql = _table_sql(db_path, "reminders")
    assert "ck_reminders_type" in rem_sql
    assert "'ding'" in rem_sql
    assert "uq_reminders_account_node_type_plan_period" in rem_sql
    assert {"ix_reminders_account_created", "ix_reminders_account_unread"} <= _index_names(
        db_path, "reminders"
    )
    assert _count_rows(db_path, "reminders") == 4
    assert old_tables_unchanged()

    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO reminders (id, account_id, project_id, node_id, reminder_type, "
            "plan_date, period_key, days, project_no, project_name, project_model, "
            "node_no, node_name, phase, owner_role, owner_name, created_at, message) "
            "VALUES (5, 1, 1, 1, 'ding', '2026-12-20', 'g1', 0, 'DING-001', '叮项目', "
            "'SCC-800', 1, 'PRD/MRD', '立项', '产品经理', '张三', "
            "'2026-12-20 00:00:00', '叮一下消息')"
        )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO reminders (id, account_id, project_id, node_id, reminder_type, "
                "plan_date, period_key, days, project_no, project_name, project_model, "
                "node_no, node_name, phase, owner_role, owner_name, created_at) "
                "VALUES (6, 1, 1, 1, 'bogus', '2026-12-20', 'x', 0, 'DING-001', '叮项目', "
                "'SCC-800', 1, 'PRD/MRD', '立项', '产品经理', '张三', "
                "'2026-12-20 00:00:00')"
            )
        conn.commit()
        assert conn.execute(
            "SELECT message FROM reminders WHERE id = 5"
        ).fetchone() == ("叮一下消息",)
    finally:
        conn.close()

    down = _run_alembic(db_path, "downgrade", "0017_node_attachments")
    assert down.returncode == 0, down.stderr
    assert "ding_sends" not in _tables(db_path)
    assert "message" not in _columns(db_path, "reminders")
    assert _count_rows(db_path, "reminders") == 4
    down_sql = _table_sql(db_path, "reminders")
    assert "'node_done'" in down_sql
    assert "'ding'" not in down_sql
    assert old_tables_unchanged()

    again = _run_alembic(db_path, "upgrade", "0018_node_ding")
    assert again.returncode == 0, again.stderr
    assert "ding_sends" in _tables(db_path)
    assert "message" in _columns(db_path, "reminders")
    assert _count_rows(db_path, "reminders") == 4
    assert old_tables_unchanged()


def test_fill_actual_migration_up_down_up_preserves_existing_data(tmp_path):
    db_path = tmp_path / "fill_actual_migration.db"
    base = _run_alembic(db_path, "upgrade", "0018_node_ding")
    assert base.returncode == 0, base.stderr
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO admin (id, username, password_hash, must_change_password, "
            "onboarding_completed, display_name, job_role, role, is_active, updated_at) "
            "VALUES (1, 'admin', 'hash', 0, 0, '管理员', '产品经理', 'admin', 1, "
            "'2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO staff (id, name, department, job_role, status, created_at, updated_at) "
            "VALUES (1, '张三', '研发部', '产品经理', 'active', "
            "'2026-12-20 00:00:00', '2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, owner_role, status, "
            "created_at, updated_at) VALUES (1, 'FA-001', 'SCC-800', '补录项目', '张三', "
            "'产品经理', '进行中', '2026-12-20 00:00:00', '2026-12-20 00:00:00')"
        )
        conn.execute(
            "INSERT INTO project_nodes (id, project_id, node_no, name, owner_role, "
            "owner_name, status) VALUES (1, 1, 1, 'PRD/MRD', '产品经理', '张三', '已完成')"
        )
        rows = [
            (1, "due_soon", ""),
            (2, "today", ""),
            (3, "overdue", ""),
            (4, "node_done", "op"),
            (5, "ding", "g1"),
        ]
        for rid, reminder_type, period_key in rows:
            conn.execute(
                "INSERT INTO reminders (id, account_id, project_id, node_id, reminder_type, "
                "plan_date, period_key, days, project_no, project_name, project_model, "
                "node_no, node_name, phase, owner_role, owner_name, created_at, "
                "material_url, operator_name, attachment_count, message) VALUES (?, 1, 1, "
                "1, ?, '2026-12-20', ?, 0, 'FA-001', '补录项目', 'SCC-800', 1, 'PRD/MRD', "
                "'立项', '产品经理', '张三', '2026-12-20 00:00:00', NULL, '管理员', 0, "
                "'原消息')",
                (rid, reminder_type, period_key),
            )
        conn.commit()
    finally:
        conn.close()
    before = _old_tables_snapshot(db_path)

    def old_tables_unchanged():
        after = _old_tables_snapshot(db_path)
        for table, (columns, rows) in before.items():
            acols, arows = after.get(table, ([], []))
            if not set(columns) <= set(acols):
                return False
            idx = [acols.index(c) for c in columns]
            if [tuple(r[i] for i in idx) for r in arows] != rows:
                return False
        return True

    up = _run_alembic(db_path, "upgrade", "0019_reminder_fill_actual")
    assert up.returncode == 0, up.stderr
    rem_sql = _table_sql(db_path, "reminders")
    assert "ck_reminders_type" in rem_sql
    assert "'ding'" in rem_sql
    assert "'fill_actual'" in rem_sql
    assert "uq_reminders_account_node_type_plan_period" in rem_sql
    assert {"ix_reminders_account_created", "ix_reminders_account_unread"} <= _index_names(
        db_path, "reminders"
    )
    assert "message" in _columns(db_path, "reminders")
    assert _count_rows(db_path, "reminders") == 5
    assert old_tables_unchanged()

    conn = sqlite3.connect(db_path)
    try:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute(
            "INSERT INTO reminders (id, account_id, project_id, node_id, reminder_type, "
            "plan_date, period_key, days, project_no, project_name, project_model, "
            "node_no, node_name, phase, owner_role, owner_name, created_at, message) "
            "VALUES (6, 1, 1, 1, 'fill_actual', '2026-12-20', '', 2, 'FA-001', '补录项目', "
            "'SCC-800', 1, 'PRD/MRD', '立项', '产品经理', '张三', '2026-12-20 00:00:00', "
            "'补录正文')"
        )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO reminders (id, account_id, project_id, node_id, reminder_type, "
                "plan_date, period_key, days, project_no, project_name, project_model, "
                "node_no, node_name, phase, owner_role, owner_name, created_at) "
                "VALUES (7, 1, 1, 1, 'bogus', '2026-12-20', 'x', 0, 'FA-001', '补录项目', "
                "'SCC-800', 1, 'PRD/MRD', '立项', '产品经理', '张三', "
                "'2026-12-20 00:00:00')"
            )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO reminders (id, account_id, project_id, node_id, reminder_type, "
                "plan_date, period_key, days, project_no, project_name, project_model, "
                "node_no, node_name, phase, owner_role, owner_name, created_at) "
                "VALUES (8, 1, 1, 1, 'fill_actual', '2026-12-20', '', 2, 'FA-001', "
                "'补录项目', 'SCC-800', 1, 'PRD/MRD', '立项', '产品经理', '张三', "
                "'2026-12-20 00:00:00')"
            )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO reminders (id, account_id, project_id, node_id, reminder_type, "
                "plan_date, period_key, days, project_no, project_name, project_model, "
                "node_no, node_name, phase, owner_role, owner_name, created_at) "
                "VALUES (9, 1, 999, 1, 'fill_actual', '2026-12-21', '', 2, 'FA-001', "
                "'补录项目', 'SCC-800', 1, 'PRD/MRD', '立项', '产品经理', '张三', "
                "'2026-12-20 00:00:00')"
            )
        conn.commit()
        assert conn.execute(
            "SELECT message FROM reminders WHERE id = 6"
        ).fetchone() == ("补录正文",)
        assert conn.execute(
            "SELECT message FROM reminders WHERE id = 5"
        ).fetchone() == ("原消息",)
    finally:
        conn.close()

    down = _run_alembic(db_path, "downgrade", "0018_node_ding")
    assert down.returncode == 0, down.stderr
    down_sql = _table_sql(db_path, "reminders")
    assert "'fill_actual'" not in down_sql
    assert "'ding'" in down_sql
    assert _count_rows(db_path, "reminders") == 5
    assert old_tables_unchanged()

    again = _run_alembic(db_path, "upgrade", "0019_reminder_fill_actual")
    assert again.returncode == 0, again.stderr
    again_sql = _table_sql(db_path, "reminders")
    assert "'fill_actual'" in again_sql
    assert _count_rows(db_path, "reminders") == 5
    assert old_tables_unchanged()
