import sqlite3

from tests.test_migrations import _columns, _run_alembic, _tables


def _fetch(conn, sql):
    return conn.execute(sql).fetchall()


def test_operation_logs_migration_backfills_and_downgrade_keeps_old_tables(tmp_path):
    db_path = tmp_path / "operation_logs.db"
    assert _run_alembic(db_path, "upgrade", "0014_project_actual_start").returncode == 0
    assert "operation_logs" not in _tables(db_path)

    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO admin (id, username, password_hash, must_change_password,"
            " updated_at, onboarding_completed, display_name, job_role, role, is_active)"
            " VALUES (1, 'admin', 'scrypt$admin', 0, '2026-12-17 00:00:00', 1,"
            " '', '产品经理', 'admin', 1)"
        )
        conn.execute(
            "INSERT INTO admin (id, username, password_hash, must_change_password,"
            " updated_at, onboarding_completed, display_name, job_role, role, is_active)"
            " VALUES (2, 'alice', 'scrypt$alice', 0, '2026-12-17 00:00:00', 1,"
            " '爱丽丝', '结构工程师', 'member', 1)"
        )
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, owner_role,"
            " status, created_at, updated_at) VALUES (1, 'MIG-001', 'M-1', '迁移项目',"
            " '张三', '结构', '进行中', '2026-12-17 00:00:00', '2026-12-17 00:00:00')"
        )
        conn.execute(
            "INSERT INTO status_logs (project_id, old_status, new_status, operator,"
            " created_at) VALUES (1, '未开始', '进行中', '管理员甲',"
            " '2026-12-17 01:00:00')"
        )
        conn.execute(
            "INSERT INTO status_logs (project_id, old_status, new_status, operator,"
            " created_at) VALUES (1, '进行中', '暂停中', '导入（管理员甲）',"
            " '2026-12-17 02:00:00')"
        )
        conn.execute(
            "INSERT INTO node_change_logs (project_id, node_no, node_name, field,"
            " old_value, new_value, source, operator, operator_account_id, created_at)"
            " VALUES (1, 4, '设计需求文档', '计划完成日', '2026-12-20', '2026-12-22',"
            " '导入', '导入（管理员甲）', 1, '2026-12-17 03:00:00')"
        )
        conn.execute(
            "INSERT INTO node_change_logs (project_id, node_no, node_name, field,"
            " old_value, new_value, source, operator, operator_account_id, created_at)"
            " VALUES (1, 5, '设计提案', '状态', NULL, '进行中',"
            " '手动', '管理员甲', 1, '2026-12-17 04:00:00')"
        )
        conn.execute(
            "INSERT INTO account_logs (actor_id, actor_name, target_id,"
            " target_username, action, detail, created_at)"
            " VALUES (1, '管理员甲', 2, 'alice', 'create', '', '2026-12-17 05:00:00')"
        )
        conn.execute(
            "INSERT INTO account_logs (actor_id, actor_name, target_id,"
            " target_username, action, detail, created_at)"
            " VALUES (1, '管理员甲', 2, 'alice', 'update',"
            " 'display_name: alice→爱丽丝', '2026-12-17 06:00:00')"
        )
        conn.execute(
            "INSERT INTO account_logs (actor_id, actor_name, target_id,"
            " target_username, action, detail, created_at)"
            " VALUES (1, '管理员甲', 2, 'alice', 'reset_password', '',"
            " '2026-12-17 07:00:00')"
        )
        conn.commit()
        old_status = _fetch(conn, "SELECT * FROM status_logs ORDER BY id")
        old_nodes = _fetch(conn, "SELECT * FROM node_change_logs ORDER BY id")
        old_accounts = _fetch(conn, "SELECT * FROM account_logs ORDER BY id")
    finally:
        conn.close()

    up = _run_alembic(db_path, "upgrade", "head")
    assert up.returncode == 0, up.stderr
    assert "operation_logs" in _tables(db_path)
    columns = _columns(db_path, "operation_logs")
    assert {
        "id",
        "created_at",
        "operator_account_id",
        "operator_name",
        "module",
        "action",
        "target_type",
        "target_id",
        "project_id",
        "node_no",
        "target_name",
        "field",
        "old_value",
        "new_value",
        "detail",
        "source",
    } <= columns

    conn = sqlite3.connect(db_path)
    try:
        rows = _fetch(
            conn,
            "SELECT module, action, operator_name, operator_account_id, target_type,"
            " target_id, project_id, node_no, target_name, field, old_value,"
            " new_value, detail, source, created_at FROM operation_logs ORDER BY id",
        )
        assert len(rows) == len(old_status) + len(old_nodes) + len(old_accounts) == 7
        assert rows[0][:14] == (
            "项目",
            "状态变更",
            "管理员甲",
            None,
            "project",
            1,
            1,
            None,
            "迁移项目",
            "状态",
            "未开始",
            "进行中",
            None,
            "手动",
        )
        assert rows[1][:14] == (
            "项目",
            "状态变更",
            "导入（管理员甲）",
            None,
            "project",
            1,
            1,
            None,
            "迁移项目",
            "状态",
            "进行中",
            "暂停中",
            None,
            "导入",
        )
        assert rows[2][:14] == (
            "节点",
            "编辑",
            "导入（管理员甲）",
            1,
            "node",
            None,
            1,
            4,
            "#4 设计需求文档",
            "计划完成日",
            "2026-12-20",
            "2026-12-22",
            None,
            "导入",
        )
        assert rows[3][:14] == (
            "节点",
            "编辑",
            "管理员甲",
            1,
            "node",
            None,
            1,
            5,
            "#5 设计提案",
            "状态",
            None,
            "进行中",
            None,
            "手动",
        )
        assert [row[:13] for row in rows[4:]] == [
            (
                "账号",
                "新增",
                "管理员甲",
                1,
                "account",
                2,
                None,
                None,
                "alice 爱丽丝",
                None,
                None,
                None,
                None,
            ),
            (
                "账号",
                "编辑",
                "管理员甲",
                1,
                "account",
                2,
                None,
                None,
                "alice 爱丽丝",
                None,
                None,
                None,
                "display_name: alice→爱丽丝",
            ),
            (
                "账号",
                "重置口令",
                "管理员甲",
                1,
                "account",
                2,
                None,
                None,
                "alice 爱丽丝",
                None,
                None,
                None,
                None,
            ),
        ]
        # Old tables stay untouched by the upgrade.
        assert _fetch(conn, "SELECT * FROM status_logs ORDER BY id") == old_status
        assert _fetch(conn, "SELECT * FROM node_change_logs ORDER BY id") == old_nodes
        assert _fetch(conn, "SELECT * FROM account_logs ORDER BY id") == old_accounts
    finally:
        conn.close()

    down = _run_alembic(db_path, "downgrade", "0014_project_actual_start")
    assert down.returncode == 0, down.stderr
    tables = _tables(db_path)
    assert "operation_logs" not in tables
    assert {"status_logs", "node_change_logs", "account_logs", "projects"} <= tables
    conn = sqlite3.connect(db_path)
    try:
        assert _fetch(conn, "SELECT * FROM status_logs ORDER BY id") == old_status
        assert _fetch(conn, "SELECT * FROM node_change_logs ORDER BY id") == old_nodes
        assert _fetch(conn, "SELECT * FROM account_logs ORDER BY id") == old_accounts
    finally:
        conn.close()

    again = _run_alembic(db_path, "upgrade", "head")
    assert again.returncode == 0, again.stderr
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute("SELECT COUNT(*) FROM operation_logs").fetchone()[0] == 7
    finally:
        conn.close()
