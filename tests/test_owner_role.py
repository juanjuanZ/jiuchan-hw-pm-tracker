from datetime import date

import pytest
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.db import create_engine_for
from app.models import Project, ProjectNode
from app.nodes import NODE_ROLES, NODE_TEMPLATE, ROLE_MIGRATION
from tests.test_import import _upload, _valid_row
from tests.xlsx_factory import build_workbook


def _create(client, project_no="ROLE-001", **extra):
    payload = {
        "project_no": project_no,
        "name": "岗位项目",
        "plan_start_date": "2026-12-01",
        "plan_finish_date": "2026-12-20",
        **extra,
    }
    return client.post("/api/projects", json=payload)


def _patch_project(client, project_id, body):
    return client.patch(f"/api/projects/{project_id}", json=body)


def _patch_node(client, project_id, node_no, body):
    return client.patch(f"/api/projects/{project_id}/nodes/{node_no}", json=body)


def _node(client, project_id, node_no):
    detail = client.get(f"/api/projects/{project_id}").json()
    return next(node for node in detail["nodes"] if node["node_no"] == node_no)


def _db(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


def test_create_project_owner_role_default_and_explicit(ready_client):
    resp = _create(ready_client, project_no="ROLE-001")
    assert resp.status_code == 201, resp.text
    project = resp.json()["project"]
    assert project["owner_role"] == "产品经理"
    detail = ready_client.get(f"/api/projects/{project['id']}").json()
    assert detail["project"]["owner_role"] == "产品经理"
    rows = ready_client.get("/api/projects").json()["items"]
    assert rows[0]["owner_role"] == "产品经理"

    other = _create(ready_client, project_no="ROLE-002", owner="李四", owner_role="结构工程师")
    assert other.status_code == 201, other.text
    assert other.json()["project"]["owner_role"] == "结构工程师"

    listed = {row["project_no"]: row for row in ready_client.get("/api/projects").json()["items"]}
    assert listed["ROLE-002"]["owner_role"] == "结构工程师"


def test_create_project_owner_role_invalid_and_blank(ready_client):
    bad = _create(ready_client, project_no="ROLE-BAD", owner_role="不存在岗位")
    assert bad.status_code == 422, bad.text

    for index, value in enumerate(("", "   ", None)):
        resp = _create(ready_client, project_no=f"ROLE-BLANK-{index}", owner_role=value)
        assert resp.status_code == 201, resp.text
        assert resp.json()["project"]["owner_role"] == "产品经理"


def test_patch_project_owner_role_updates_and_rejects(ready_client, seed_project):
    project_id = seed_project(
        project_no="ROLE-P1",
        model="M-1",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
    )
    resp = _patch_project(ready_client, project_id, {"owner_role": "品质主管"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["project"]["owner_role"] == "品质主管"
    detail = ready_client.get(f"/api/projects/{project_id}").json()["project"]
    assert detail["owner_role"] == "品质主管"
    row = ready_client.get("/api/projects").json()["items"][0]
    assert row["owner_role"] == "品质主管"

    bad = _patch_project(ready_client, project_id, {"owner_role": "不存在岗位"})
    assert bad.status_code == 422, bad.text
    detail = ready_client.get(f"/api/projects/{project_id}").json()["project"]
    assert detail["owner_role"] == "品质主管"

    for value in ("", "   ", None):
        normalized = _patch_project(ready_client, project_id, {"owner_role": value})
        assert normalized.status_code == 200, normalized.text
        assert normalized.json()["project"]["owner_role"] == "产品经理"

    renamed = _patch_project(ready_client, project_id, {"name": "改名项目"})
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["project"]["owner_role"] == "产品经理"


def test_patch_stopped_project_owner_role_rejected(ready_client, seed_project):
    project_id = seed_project(project_no="ROLE-STOP", model="M-1", status="停止")
    resp = _patch_project(ready_client, project_id, {"owner_role": "结构工程师"})
    assert resp.status_code == 409, resp.text
    assert resp.json() == {"detail": "project_stopped"}
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    assert detail["project"]["owner_role"] == "产品经理"


@pytest.mark.parametrize("role", NODE_ROLES)
def test_patch_node_owner_role(ready_client, seed_project, role):
    project_id = seed_project(
        project_no="ROLE-N1",
        model="M-1",
        nodes={
            2: {
                "owner_name": "王五",
                "status": "进行中",
                "node_progress": 30,
            }
        },
    )
    resp = _patch_node(ready_client, project_id, 2, {"owner_role": role})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["owner_role"] == role
    assert body["owner_name"] == "王五"
    assert body["status"] == "进行中"
    assert body["node_progress"] == 30
    node = _node(ready_client, project_id, 2)
    assert node["owner_role"] == role
    assert node["owner_name"] == "王五"

    untouched = _patch_node(ready_client, project_id, 2, {"owner_name": "赵六"})
    assert untouched.status_code == 200, untouched.text
    assert untouched.json()["owner_role"] == role
    assert untouched.json()["owner_name"] == "赵六"


def test_patch_node_owner_role_validation(ready_client, seed_project):
    project_id = seed_project(project_no="ROLE-N2", model="M-1")
    before = _node(ready_client, project_id, 2)
    for body in (
        {"owner_role": "不存在岗位"},
        {"owner_role": ""},
        {"owner_role": "   "},
        {"owner_role": None},
    ):
        resp = _patch_node(ready_client, project_id, 2, body)
        assert resp.status_code == 422, resp.text
    assert _node(ready_client, project_id, 2) == before

    empty = _patch_node(ready_client, project_id, 2, {})
    assert empty.status_code == 422, empty.text
    messages = [item["msg"] for item in empty.json()["detail"]]
    assert any("owner_role" in msg for msg in messages), messages


def test_patch_node_owner_role_stopped_project_rejected(ready_client, seed_project):
    project_id = seed_project(project_no="ROLE-N3", model="M-1", status="停止")
    before = _node(ready_client, project_id, 2)
    resp = _patch_node(ready_client, project_id, 2, {"owner_role": "品质主管"})
    assert resp.status_code == 409, resp.text
    assert resp.json() == {"detail": "project_stopped"}
    assert _node(ready_client, project_id, 2) == before


EXPECTED_NODE_ROLES = (
    "产品经理",
    "产品总监",
    "项目经理",
    "项目经理助理",
    "交付经理",
    "部门经理",
    "结构工程师",
    "硬件开发工程师",
    "嵌入式软件工程师",
    "嵌入式开发工程师",
    "PCB工程师",
    "生产总监",
    "生产经理",
    "品质主管",
    "仓库主管",
)


def test_node_roles_match_template_roles():
    assert NODE_ROLES == EXPECTED_NODE_ROLES
    template_roles = {node.role for node in NODE_TEMPLATE}
    assert template_roles <= set(NODE_ROLES)
    assert set(ROLE_MIGRATION.values()) <= set(NODE_ROLES)


def test_old_roles_rejected_on_write(ready_client, seed_project):
    project_id = seed_project(project_no="ROLE-OLD", model="M-1")
    old_roles = [role for role in ROLE_MIGRATION if role not in NODE_ROLES]
    assert len(old_roles) == 8
    for old in old_roles:
        create = _create(ready_client, project_no=f"ROLE-OLD-{old}", owner_role=old)
        assert create.status_code == 422, (old, create.text)
        patch_project = _patch_project(ready_client, project_id, {"owner_role": old})
        assert patch_project.status_code == 422, (old, patch_project.text)
        patch_node = _patch_node(ready_client, project_id, 2, {"owner_role": old})
        assert patch_node.status_code == 422, (old, patch_node.text)


def test_import_owner_role_defaults_and_preserves_manual_roles(settings, ready_client):
    data = build_workbook([_valid_row("DEMO-001")])
    first = _upload(ready_client, data)
    assert first.status_code == 200, first.text
    assert first.json()["inserted"] == 1

    items = ready_client.get("/api/projects").json()["items"]
    assert items[0]["owner_role"] == "产品经理"
    project_id = items[0]["id"]
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    assert [node["owner_role"] for node in detail["nodes"]] == [
        template.role for template in NODE_TEMPLATE
    ]

    engine, db = _db(settings)
    try:
        project = db.get(Project, project_id)
        project.owner_role = "部门经理"
        node2 = db.scalar(
            select(ProjectNode).where(
                ProjectNode.project_id == project_id, ProjectNode.node_no == 2
            )
        )
        node2.owner_role = "品质主管"
        db.commit()
    finally:
        db.close()
        engine.dispose()

    same = _upload(ready_client, data)
    assert same.status_code == 200, same.text
    assert same.json() == {
        "inserted": 0,
        "updated": 0,
        "skipped": 1,
        "error_rows": 0,
        "errors": [],
    }
    kept = _node(ready_client, project_id, 2)
    assert kept["owner_role"] == "品质主管"
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    assert detail["project"]["owner_role"] == "部门经理"

    engine, db = _db(settings)
    try:
        node2 = db.scalar(
            select(ProjectNode).where(
                ProjectNode.project_id == project_id, ProjectNode.node_no == 2
            )
        )
        node2.status = "进行中"
        db.commit()
    finally:
        db.close()
        engine.dispose()

    changed = _upload(ready_client, data)
    assert changed.status_code == 200, changed.text
    assert changed.json()["updated"] == 1
    assert _node(ready_client, project_id, 2)["owner_role"] == "品质主管"
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    assert detail["project"]["owner_role"] == "部门经理"

    engine, db = _db(settings)
    try:
        node2 = db.scalar(
            select(ProjectNode).where(
                ProjectNode.project_id == project_id, ProjectNode.node_no == 2
            )
        )
        node2.owner_role = ""
        db.commit()
    finally:
        db.close()
        engine.dispose()

    repaired = _upload(ready_client, data)
    assert repaired.status_code == 200, repaired.text
    assert repaired.json()["updated"] == 1
    assert _node(ready_client, project_id, 2)["owner_role"] == "部门经理"
