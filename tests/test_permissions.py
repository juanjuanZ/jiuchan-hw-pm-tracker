from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.db import create_engine_for
from app.models import OperationLog, Project, ProjectNode
from tests.test_import import _upload, _valid_row
from tests.xlsx_factory import build_workbook


def _db(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


def _create_account(client, username, display_name, job_role="产品经理", **extra):
    return client.post(
        "/api/accounts",
        json={
            "username": username,
            "display_name": display_name,
            "job_role": job_role,
            **extra,
        },
    )


def _login(client, username, password):
    return client.post(
        "/api/auth/login", json={"username": username, "password": password}
    )


def _make_member(ready_client, app, username, display_name, job_role="产品经理",
                 password="Member-Pass-123"):
    created = _create_account(
        ready_client, username=username, display_name=display_name, job_role=job_role
    )
    assert created.status_code == 201, created.text
    body = created.json()
    member = TestClient(app)
    assert _login(member, username, body["initial_password"]).status_code == 200
    changed = member.post(
        "/api/auth/change-password",
        json={
            "current_password": body["initial_password"],
            "new_password": password,
        },
    )
    assert changed.status_code == 200, changed.text
    return member, body["account"]


def _create_project(client, project_no, **extra):
    payload = {
        "project_no": project_no,
        "name": "权限项目",
        "plan_start_date": "2026-12-01",
        "plan_finish_date": "2026-12-20",
        **extra,
    }
    return client.post("/api/projects", json=payload)


def _node(client, project_id, node_no):
    detail = client.get(f"/api/projects/{project_id}").json()
    return next(node for node in detail["nodes"] if node["node_no"] == node_no)


def test_member_reads_but_cannot_create_delete_import(app, settings, ready_client):
    member, _ = _make_member(ready_client, app, "alice", "李四", "结构工程师")
    created = _create_project(ready_client, "PERM-1")
    assert created.status_code == 201, created.text
    project_id = created.json()["project"]["id"]

    assert member.get("/api/projects").status_code == 200
    assert member.get(f"/api/projects/{project_id}").status_code == 200
    assert member.get("/api/home/overview").status_code == 200
    assert member.get("/api/report/summary").status_code == 200
    assert member.get("/api/report/export?format=csv").status_code == 200
    assert member.get("/api/report/export?format=xlsx").status_code == 200

    create = _create_project(member, "PERM-2")
    assert create.status_code == 403
    assert create.json() == {"detail": "admin_required"}
    batch = member.post("/api/projects/batch-delete", json={"ids": [project_id]})
    assert batch.status_code == 403
    assert batch.json() == {"detail": "admin_required"}
    delete = member.delete(f"/api/projects/{project_id}")
    assert delete.status_code == 403
    assert delete.json() == {"detail": "admin_required"}
    upload = _upload(member, build_workbook([_valid_row("PERM-IMP")]))
    assert upload.status_code == 403
    assert upload.json() == {"detail": "admin_required"}

    engine, db = _db(settings)
    try:
        projects = db.scalars(select(Project)).all()
        assert [project.project_no for project in projects] == ["PERM-1"]
    finally:
        db.close()
        engine.dispose()


def test_project_member_owner_and_admin_permission_matrix(app, settings, ready_client):
    alice, alice_account = _make_member(ready_client, app, "alice", "李四", "结构工程师")
    bob, _ = _make_member(ready_client, app, "bob", "王五", "品质主管")

    created = _create_project(
        ready_client,
        "PERM-3",
        status="后续工作",
        owner_account_id=alice_account["id"],
    )
    assert created.status_code == 201, created.text
    project = created.json()["project"]
    project_id = project["id"]
    assert project["owner"] == "李四"
    assert project["owner_role"] == "结构工程师"
    assert project["owner_account_id"] == alice_account["id"]

    allowed = {
        "plan_start_date": "2026-12-01",
        "plan_finish_date": "2026-12-20",
        "risk_note": "交期风险",
        "next_follow_up": "2026-12-17",
    }
    updated = alice.patch(f"/api/projects/{project_id}", json=allowed)
    assert updated.status_code == 200, updated.text
    for key, value in allowed.items():
        assert updated.json()["project"][key] == value
    assert updated.json()["project"]["actual_finish_date"] is None

    forbidden_field = alice.patch(f"/api/projects/{project_id}", json={"name": "改名"})
    assert forbidden_field.status_code == 403
    assert forbidden_field.json() == {"detail": "forbidden_fields"}
    assert ready_client.get(f"/api/projects/{project_id}").json()["project"]["name"] == "权限项目"

    forbidden_actual_finish = alice.patch(
        f"/api/projects/{project_id}", json={"actual_finish_date": "2026-12-18"}
    )
    assert forbidden_actual_finish.status_code == 403
    assert forbidden_actual_finish.json() == {"detail": "forbidden_fields"}
    assert (
        ready_client.get(f"/api/projects/{project_id}").json()["project"]["actual_finish_date"]
        is None
    )

    other_owner = bob.patch(f"/api/projects/{project_id}", json={"risk_note": "越权"})
    assert other_owner.status_code == 403
    assert other_owner.json() == {"detail": "forbidden"}
    assert (
        ready_client.get(f"/api/projects/{project_id}").json()["project"]["risk_note"]
        == "交期风险"
    )

    admin_edit = ready_client.patch(
        f"/api/projects/{project_id}",
        json={"name": "管理员改名", "owner": "外部负责人"},
    )
    assert admin_edit.status_code == 200, admin_edit.text
    assert admin_edit.json()["project"]["name"] == "管理员改名"
    assert admin_edit.json()["project"]["owner_account_id"] is None

    node_owner = ready_client.patch(
        f"/api/projects/{project_id}/nodes/1",
        json={"owner_account_id": alice_account["id"]},
    )
    assert node_owner.status_code == 200, node_owner.text
    assert node_owner.json()["owner_name"] == "李四"
    assert node_owner.json()["owner_role"] == "结构工程师"
    assert node_owner.json()["owner_account_id"] == alice_account["id"]
    assert node_owner.json()["updated_by"] == "admin"

    node_allowed = {
        "status": "进行中",
        "node_progress": 40,
        "plan_start_date": "2026-12-01",
        "plan_date": "2026-12-10",
        "actual_start_date": "2026-12-01",
        "actual_date": "2026-12-09",
    }
    node_updated = alice.patch(f"/api/projects/{project_id}/nodes/1", json=node_allowed)
    assert node_updated.status_code == 200, node_updated.text
    for key, value in node_allowed.items():
        assert node_updated.json()[key] == value
    assert node_updated.json()["updated_by"] == "李四"

    for body in (
        {"owner_name": "越权"},
        {"owner_role": "品质主管"},
        {"owner_account_id": alice_account["id"]},
    ):
        resp = alice.patch(f"/api/projects/{project_id}/nodes/1", json=body)
        assert resp.status_code == 403, resp.text
        assert resp.json() == {"detail": "forbidden_fields"}
    before = _node(ready_client, project_id, 1)
    assert before["owner_name"] == "李四"
    assert before["owner_role"] == "结构工程师"

    other_node = bob.patch(f"/api/projects/{project_id}/nodes/1", json={"status": "已完成"})
    assert other_node.status_code == 403
    assert other_node.json() == {"detail": "forbidden"}
    unassigned = alice.patch(f"/api/projects/{project_id}/nodes/2", json={"status": "已完成"})
    assert unassigned.status_code == 403
    assert unassigned.json() == {"detail": "forbidden"}

    stopped = _create_project(
        ready_client, "PERM-STOP", status="停止", owner_account_id=alice_account["id"]
    )
    assert stopped.status_code == 201, stopped.text
    stopped_id = stopped.json()["project"]["id"]
    stopped_patch = alice.patch(f"/api/projects/{stopped_id}", json={"risk_note": "x"})
    assert stopped_patch.status_code == 409
    assert stopped_patch.json() == {"detail": "project_stopped"}
    stopped_node = alice.patch(
        f"/api/projects/{stopped_id}/nodes/1", json={"status": "进行中"}
    )
    assert stopped_node.status_code == 409
    assert stopped_node.json() == {"detail": "project_stopped"}

    engine, db = _db(settings)
    try:
        log = db.scalar(
            select(OperationLog).where(
                OperationLog.project_id == stopped_id,
                OperationLog.action == "状态变更",
            )
        )
        assert log is None
        project_row = db.get(Project, project_id)
        assert project_row.owner_account_id is None
    finally:
        db.close()
        engine.dispose()


def test_owner_account_snapshot_override_clear_and_validation(settings, ready_client):
    first = _create_account(ready_client, "same1", "同名", "结构工程师").json()["account"]
    second = _create_account(ready_client, "same2", "同名", "品质主管").json()["account"]
    resting = _create_account(ready_client, "resting", "停用者", "项目经理").json()["account"]
    disabled = ready_client.patch(
        f"/api/accounts/{resting['id']}", json={"is_active": False}
    )
    assert disabled.status_code == 200, disabled.text

    p1 = _create_project(
        ready_client,
        "OWN-1",
        owner_account_id=first["id"],
        owner="手填名字",
        owner_role="品质主管",
    )
    assert p1.status_code == 201, p1.text
    project = p1.json()["project"]
    assert project["owner"] == "同名"
    assert project["owner_role"] == "品质主管"
    assert project["owner_account_id"] == first["id"]

    p2 = _create_project(ready_client, "OWN-2", owner_account_id=second["id"])
    assert p2.status_code == 201, p2.text
    assert p2.json()["project"]["owner"] == "同名"
    assert p2.json()["project"]["owner_role"] == "品质主管"
    assert p2.json()["project"]["owner_account_id"] == second["id"]

    missing = _create_project(ready_client, "OWN-MISS", owner_account_id=99999)
    assert missing.status_code == 422
    assert missing.json() == {"detail": "owner_account_not_found"}

    inactive = _create_project(ready_client, "OWN-INACT", owner_account_id=resting["id"])
    assert inactive.status_code == 201, inactive.text
    assert inactive.json()["project"]["owner"] == "停用者"
    assert inactive.json()["project"]["owner_role"] == "项目经理"

    project_id = project["id"]
    switched = ready_client.patch(
        f"/api/projects/{project_id}", json={"owner_account_id": second["id"]}
    )
    assert switched.status_code == 200, switched.text
    assert switched.json()["project"]["owner"] == "同名"
    assert switched.json()["project"]["owner_role"] == "品质主管"
    assert switched.json()["project"]["owner_account_id"] == second["id"]

    override_owner = ready_client.patch(
        f"/api/projects/{project_id}",
        json={"owner_account_id": second["id"], "owner": "仍被覆盖"},
    )
    assert override_owner.status_code == 200, override_owner.text
    assert override_owner.json()["project"]["owner"] == "同名"
    assert override_owner.json()["project"]["owner_account_id"] == second["id"]

    explicit_role = ready_client.patch(
        f"/api/projects/{project_id}",
        json={"owner_account_id": first["id"], "owner_role": "产品经理"},
    )
    assert explicit_role.status_code == 200, explicit_role.text
    assert explicit_role.json()["project"]["owner"] == "同名"
    assert explicit_role.json()["project"]["owner_role"] == "产品经理"
    assert explicit_role.json()["project"]["owner_account_id"] == first["id"]

    cleared = ready_client.patch(
        f"/api/projects/{project_id}", json={"owner_account_id": None}
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["project"]["owner"] == "同名"
    assert cleared.json()["project"]["owner_role"] == "产品经理"
    assert cleared.json()["project"]["owner_account_id"] is None

    linked = ready_client.patch(
        f"/api/projects/{project_id}", json={"owner_account_id": first["id"]}
    )
    assert linked.json()["project"]["owner_account_id"] == first["id"]
    manual_owner = ready_client.patch(
        f"/api/projects/{project_id}", json={"owner": "外部负责人"}
    )
    assert manual_owner.status_code == 200, manual_owner.text
    assert manual_owner.json()["project"]["owner"] == "外部负责人"
    assert manual_owner.json()["project"]["owner_role"] == "结构工程师"
    assert manual_owner.json()["project"]["owner_account_id"] is None

    linked = ready_client.patch(
        f"/api/projects/{project_id}", json={"owner_account_id": first["id"]}
    )
    assert linked.json()["project"]["owner_account_id"] == first["id"]
    manual_role = ready_client.patch(
        f"/api/projects/{project_id}", json={"owner_role": "部门经理"}
    )
    assert manual_role.status_code == 200, manual_role.text
    assert manual_role.json()["project"]["owner_role"] == "部门经理"
    assert manual_role.json()["project"]["owner_account_id"] is None

    bad_patch = ready_client.patch(
        f"/api/projects/{project_id}", json={"owner_account_id": 99999}
    )
    assert bad_patch.status_code == 422
    assert bad_patch.json() == {"detail": "owner_account_not_found"}
    missing_node = ready_client.patch(
        f"/api/projects/{project_id}/nodes/1", json={"owner_account_id": 99999}
    )
    assert missing_node.status_code == 422
    assert missing_node.json() == {"detail": "owner_account_not_found"}

    rows = {
        row["project_no"]: row
        for row in ready_client.get("/api/projects").json()["items"]
    }
    assert rows["OWN-1"]["owner_account_id"] is None
    assert rows["OWN-2"]["owner_account_id"] == second["id"]
    assert rows["OWN-INACT"]["owner_account_id"] == resting["id"]

    engine, db = _db(settings)
    try:
        node = db.scalar(
            select(ProjectNode).where(
                ProjectNode.project_id == project_id, ProjectNode.node_no == 1
            )
        )
        assert node.owner_account_id is None
    finally:
        db.close()
        engine.dispose()


def test_node_owner_account_snapshot_clear_updated_by_and_operator(settings, ready_client):
    first = _create_account(ready_client, "same1", "同名", "结构工程师").json()["account"]
    second = _create_account(ready_client, "same2", "同名", "品质主管").json()["account"]
    resting = _create_account(ready_client, "resting", "停用者", "项目经理").json()["account"]
    assert ready_client.patch(
        f"/api/accounts/{resting['id']}", json={"is_active": False}
    ).status_code == 200
    assert ready_client.patch(
        "/api/accounts/1", json={"display_name": "管理员甲"}
    ).status_code == 200

    created = _create_project(ready_client, "NODE-OWN")
    assert created.status_code == 201, created.text
    project_id = created.json()["project"]["id"]

    snap = ready_client.patch(
        f"/api/projects/{project_id}/nodes/1", json={"owner_account_id": first["id"]}
    )
    assert snap.status_code == 200, snap.text
    assert snap.json()["owner_name"] == "同名"
    assert snap.json()["owner_role"] == "结构工程师"
    assert snap.json()["owner_account_id"] == first["id"]
    assert snap.json()["updated_by"] == "管理员甲"

    explicit = ready_client.patch(
        f"/api/projects/{project_id}/nodes/1",
        json={"owner_account_id": second["id"], "owner_role": "部门经理"},
    )
    assert explicit.status_code == 200, explicit.text
    assert explicit.json()["owner_name"] == "同名"
    assert explicit.json()["owner_role"] == "部门经理"
    assert explicit.json()["owner_account_id"] == second["id"]

    override_name = ready_client.patch(
        f"/api/projects/{project_id}/nodes/1",
        json={"owner_account_id": first["id"], "owner_name": "仍被覆盖"},
    )
    assert override_name.status_code == 200, override_name.text
    assert override_name.json()["owner_name"] == "同名"
    assert override_name.json()["owner_role"] == "结构工程师"
    assert override_name.json()["owner_account_id"] == first["id"]

    switched = ready_client.patch(
        f"/api/projects/{project_id}/nodes/1", json={"owner_account_id": first["id"]}
    )
    assert switched.json()["owner_role"] == "结构工程师"
    assert switched.json()["owner_account_id"] == first["id"]

    cleared = ready_client.patch(
        f"/api/projects/{project_id}/nodes/1", json={"owner_account_id": None}
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["owner_name"] == "同名"
    assert cleared.json()["owner_role"] == "结构工程师"
    assert cleared.json()["owner_account_id"] is None

    assert ready_client.patch(
        f"/api/projects/{project_id}/nodes/1", json={"owner_account_id": first["id"]}
    ).status_code == 200
    manual_name = ready_client.patch(
        f"/api/projects/{project_id}/nodes/1", json={"owner_name": "外部人员"}
    )
    assert manual_name.status_code == 200, manual_name.text
    assert manual_name.json()["owner_name"] == "外部人员"
    assert manual_name.json()["owner_role"] == "结构工程师"
    assert manual_name.json()["owner_account_id"] is None

    assert ready_client.patch(
        f"/api/projects/{project_id}/nodes/1", json={"owner_account_id": first["id"]}
    ).status_code == 200
    manual_role = ready_client.patch(
        f"/api/projects/{project_id}/nodes/1", json={"owner_role": "产品经理"}
    )
    assert manual_role.status_code == 200, manual_role.text
    assert manual_role.json()["owner_name"] == "同名"
    assert manual_role.json()["owner_role"] == "产品经理"
    assert manual_role.json()["owner_account_id"] is None

    inactive = ready_client.patch(
        f"/api/projects/{project_id}/nodes/2", json={"owner_account_id": resting["id"]}
    )
    assert inactive.status_code == 200, inactive.text
    assert inactive.json()["owner_name"] == "停用者"
    assert inactive.json()["owner_role"] == "项目经理"

    changed = ready_client.patch(
        f"/api/projects/{project_id}", json={"status": "已完成"}
    )
    assert changed.status_code == 200, changed.text
    engine, db = _db(settings)
    try:
        log = db.scalar(
            select(OperationLog).where(
                OperationLog.project_id == project_id,
                OperationLog.action == "状态变更",
            )
        )
        assert log.operator_name == "管理员甲"
        assert log.new_value == "已完成"
        logs = db.scalars(
            select(OperationLog).where(
                OperationLog.module == "账号",
                OperationLog.operator_account_id == 1,
            )
        ).all()
        assert any(
            log.module == "账号"
            and log.action == "编辑"
            and log.operator_name == "管理员甲"
            for log in logs
        )
    finally:
        db.close()
        engine.dispose()


def test_import_uses_display_name_and_clears_owner_account(settings, ready_client):
    account = _create_account(ready_client, "alice", "李四", "结构工程师").json()["account"]
    assert ready_client.patch(
        "/api/accounts/1", json={"display_name": "管理员甲"}
    ).status_code == 200

    row = _valid_row("IMP-OWN")
    first = _upload(ready_client, build_workbook([row]))
    assert first.status_code == 200, first.text
    assert first.json()["inserted"] == 1
    project = ready_client.get("/api/projects").json()["items"][0]
    project_id = project["id"]
    assert project["owner_account_id"] is None
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    assert all(node["owner_account_id"] is None for node in detail["nodes"])
    assert all(node["updated_by"] is None for node in detail["nodes"])

    assert ready_client.patch(
        f"/api/projects/{project_id}",
        json={
            "owner_account_id": account["id"],
            "plan_start_date": "2026-12-01",
            "plan_finish_date": "2026-12-20",
        },
    ).status_code == 200
    assert ready_client.patch(
        f"/api/projects/{project_id}/nodes/1", json={"owner_account_id": account["id"]}
    ).status_code == 200

    changed_row = {**row, "status_text": "已完成"}
    second = _upload(ready_client, build_workbook([changed_row]))
    assert second.status_code == 200, second.text
    assert second.json()["updated"] == 1
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    assert detail["project"]["owner_account_id"] is None
    assert all(node["owner_account_id"] is None for node in detail["nodes"])

    engine, db = _db(settings)
    try:
        log = db.scalar(
            select(OperationLog).where(
                OperationLog.project_id == project_id,
                OperationLog.action == "状态变更",
                OperationLog.operator_name == "导入（管理员甲）",
            )
        )
        assert log is not None
        assert log.old_value == "进行中"
        assert log.new_value == "已完成"
    finally:
        db.close()
        engine.dispose()
