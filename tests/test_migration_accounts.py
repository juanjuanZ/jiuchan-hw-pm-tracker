import sqlite3

from tests.test_migrations import _columns, _run_alembic, _tables


def _insert_accounts(conn):
    conn.execute(
        "INSERT INTO admin (id, username, password_hash, must_change_password,"
        " updated_at, onboarding_completed) VALUES (1, 'admin', 'scrypt$admin', 0,"
        " '2026-12-17 00:00:00', 1)"
    )
    conn.execute(
        "INSERT INTO admin (id, username, password_hash, must_change_password,"
        " updated_at, onboarding_completed) VALUES (2, 'zhouhuan', 'scrypt$zhou', 1,"
        " '2026-12-17 00:00:01', 0)"
    )
    conn.execute(
        "INSERT INTO admin (id, username, password_hash, must_change_password,"
        " updated_at, onboarding_completed) VALUES (3, 'legacy', 'scrypt$legacy', 0,"
        " '2026-12-17 00:00:02', 1)"
    )


def test_accounts_roles_migration_backfills_all_existing_accounts(tmp_path):
    db_path = tmp_path / "accounts.db"
    assert _run_alembic(db_path, "upgrade", "0006_project_owner_role").returncode == 0

    conn = sqlite3.connect(db_path)
    try:
        _insert_accounts(conn)
        conn.execute(
            "INSERT INTO sessions (token_hash, admin_id, expires_at, created_at)"
            " VALUES ('hash-1', 1, '2027-01-16 00:00:00', '2026-12-17 00:00:00')"
        )
        conn.execute(
            "INSERT INTO sessions (token_hash, admin_id, expires_at, created_at)"
            " VALUES ('hash-2', 2, '2027-01-16 00:00:00', '2026-12-17 00:00:00')"
        )
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, owner_role,"
            " status, created_at, updated_at) VALUES (1, 'JC-001', 'M-1', '旧项目',"
            " '张三', '结构', '进行中', '2026-12-17 00:00:00', '2026-12-17 00:00:00')"
        )
        conn.execute(
            "INSERT INTO project_nodes (project_id, node_no, name, owner_role,"
            " owner_name, status) VALUES (1, 7, '设计图纸', '结构', '李四', '进行中')"
        )
        conn.execute(
            "INSERT INTO status_logs (project_id, old_status, new_status,"
            " operator, created_at) VALUES (1, '未开始', '进行中', '张三',"
            " '2026-12-17 00:00:00')"
        )
        conn.commit()
    finally:
        conn.close()

    for table in ("projects", "project_nodes"):
        assert "owner_account_id" not in _columns(db_path, table)
    assert "display_name" not in _columns(db_path, "admin")
    assert "updated_by" not in _columns(db_path, "project_nodes")
    assert "account_logs" not in _tables(db_path)

    up = _run_alembic(db_path, "upgrade", "head")
    assert up.returncode == 0, up.stderr
    assert "account_logs" in _tables(db_path)
    conn = sqlite3.connect(db_path)
    try:
        admin_columns = {
            row[1]: row for row in conn.execute("PRAGMA table_info(admin)").fetchall()
        }
        assert admin_columns["role"][4] == "'member'"
        assert admin_columns["is_active"][4] == "1"
        assert admin_columns["job_role"][4] == "'产品经理'"
        assert admin_columns["display_name"][4] == "''"
        accounts = conn.execute(
            "SELECT username, display_name, job_role, role, is_active,"
            " password_hash, must_change_password, onboarding_completed"
            " FROM admin ORDER BY id"
        ).fetchall()
        sessions = conn.execute(
            "SELECT token_hash, admin_id FROM sessions ORDER BY token_hash"
        ).fetchall()
        project = conn.execute(
            "SELECT project_no, name, owner, owner_role, owner_account_id"
            " FROM projects WHERE id = 1"
        ).fetchone()
        node = conn.execute(
            "SELECT node_no, name, owner_role, owner_name, owner_account_id,"
            " updated_by, status FROM project_nodes WHERE project_id = 1"
        ).fetchone()
        log = conn.execute(
            "SELECT old_status, new_status, operator FROM status_logs"
        ).fetchone()
        logs_count = conn.execute("SELECT COUNT(*) FROM account_logs").fetchone()[0]
        fk_rows = conn.execute("PRAGMA foreign_key_list(project_nodes)").fetchall()
        project_fks = conn.execute("PRAGMA foreign_key_list(projects)").fetchall()
    finally:
        conn.close()

    assert accounts == [
        ("admin", "admin", "产品经理", "admin", 1, "scrypt$admin", 0, 1),
        ("zhouhuan", "zhouhuan", "产品经理", "admin", 1, "scrypt$zhou", 1, 0),
        ("legacy", "legacy", "产品经理", "admin", 1, "scrypt$legacy", 0, 1),
    ]
    assert sessions == [("hash-1", 1), ("hash-2", 2)]
    assert project == ("JC-001", "旧项目", "张三", "结构工程师", None)
    assert node == (7, "设计图纸", "结构工程师", "李四", None, None, "进行中")
    assert log == ("未开始", "进行中", "张三")
    assert logs_count == 0
    node_fk = next(
        row for row in fk_rows if row[2] == "admin" and row[3] == "owner_account_id"
    )
    assert node_fk[6] == "SET NULL"
    project_fk = next(row for row in project_fks if row[2] == "admin")
    assert project_fk[3] == "owner_account_id"
    assert project_fk[6] == "SET NULL"

    down = _run_alembic(db_path, "downgrade", "0006_project_owner_role")
    assert down.returncode == 0, down.stderr
    assert "account_logs" not in _tables(db_path)
    for table in ("admin", "projects", "project_nodes"):
        assert "owner_account_id" not in _columns(db_path, table)
    assert "updated_by" not in _columns(db_path, "project_nodes")
    for column in ("display_name", "job_role", "role", "is_active", "last_login_at"):
        assert column not in _columns(db_path, "admin")
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute(
            "SELECT username, password_hash FROM admin ORDER BY id"
        ).fetchall() == [
            ("admin", "scrypt$admin"),
            ("zhouhuan", "scrypt$zhou"),
            ("legacy", "scrypt$legacy"),
        ]
        assert conn.execute("SELECT token_hash FROM sessions ORDER BY token_hash").fetchall() == [
            ("hash-1",),
            ("hash-2",),
        ]
        assert conn.execute(
            "SELECT project_no, owner, owner_role FROM projects WHERE id = 1"
        ).fetchone() == ("JC-001", "张三", "结构")
        assert conn.execute(
            "SELECT node_no, owner_name, owner_role, status FROM project_nodes"
        ).fetchone() == (7, "李四", "结构", "进行中")
    finally:
        conn.close()

    again = _run_alembic(db_path, "upgrade", "head")
    assert again.returncode == 0, again.stderr
    conn = sqlite3.connect(db_path)
    try:
        roles = conn.execute(
            "SELECT username, display_name, role, is_active FROM admin ORDER BY id"
        ).fetchall()
    finally:
        conn.close()
    assert roles == [
        ("admin", "admin", "admin", 1),
        ("zhouhuan", "zhouhuan", "admin", 1),
        ("legacy", "legacy", "admin", 1),
    ]
