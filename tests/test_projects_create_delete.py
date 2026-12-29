from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import sessionmaker

from app.db import create_engine_for
from app.models import OperationLog, Project, ProjectNode
from app.nodes import NODE_TEMPLATE
from app.services import projects as project_service

TODAY = date(2026, 12, 17)


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(project_service, "today_shanghai", lambda: TODAY)


def _counts(settings):
    engine = create_engine_for(settings.tracker_db_path)
    try:
        with sessionmaker(bind=engine)() as db:
            return (
                db.scalar(select(func.count()).select_from(Project)),
                db.scalar(select(func.count()).select_from(ProjectNode)),
                db.scalar(
                    select(func.count())
                    .select_from(OperationLog)
                    .where(OperationLog.action == "状态变更")
                ),
            )
    finally:
        engine.dispose()


def _create(ready_client, project_no="NEW-001", name="新项目", **extra):
    payload = {
        "project_no": project_no,
        "name": name,
        "plan_start_date": "2026-12-01",
        "plan_finish_date": "2026-12-20",
        **extra,
    }
    return ready_client.post("/api/projects", json=payload)


def test_health_reports_version_0_12_0(ready_client):
    resp = ready_client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json()["version"] == "0.23.0"

def test_create_defaults_28_nodes_visible_in_list_and_detail(ready_client, settings):
    resp = _create(ready_client)
    assert resp.status_code == 201
    body = resp.json()
    project = body["project"]
    assert project["project_no"] == "NEW-001"
    assert project["name"] == "新项目"
    assert project["model"] == ""
    assert project["owner"] == "—"
    assert project["status"] == "进行中"
    assert project["plan_start_date"] == "2026-12-01"
    assert project["plan_finish_date"] == "2026-12-20"
    assert project["actual_start_date"] == "2026-12-17"
    assert project["actual_finish_date"] is None
    assert project["next_follow_up"] is None
    assert project["risk_note"] is None
    assert project["node_count"] == 28
    assert body["status_logs"] == []
    assert body["nodes"] == [
        {
            "node_no": template.node_no,
            "name": template.name,
            "phase": template.phase,
            "owner_role": template.role,
            "owner_name": "",
            "owner_account_id": None,
            "updated_by": None,
            "status": "未开始",
            "plan_start_date": None,
            "plan_date": None,
            "actual_start_date": None,
            "actual_date": None,
            "node_progress": None,
            "material_url": None,
            "reviewer_account_id": None,
            "reviewer_name": None,
            "attachments": [],
        }
        for template in NODE_TEMPLATE
    ]
    assert _counts(settings) == (1, 28, 0)

    project_id = project["id"]
    detail = ready_client.get(f"/api/projects/{project_id}")
    assert detail.status_code == 200
    assert detail.json() == body

    items = ready_client.get("/api/projects").json()["items"]
    assert len(items) == 1
    assert items[0]["id"] == project_id
    assert items[0]["project_no"] == "NEW-001"
    assert items[0]["node_count"] == 28


def test_create_full_fields_trims_and_normalizes(ready_client):
    resp = _create(
        ready_client,
        project_no="  FULL-001  ",
        name="  全字段项目  ",
        model=" / ",
        owner=" 李四 ",
        status="暂停中",
        plan_start_date="2026-12-01",
        plan_finish_date="2027-01-31",
        actual_finish_date="2026-12-20",
        next_follow_up="2026-12-25",
        risk_note="  等待物料  ",
    )
    assert resp.status_code == 201
    project = resp.json()["project"]
    assert project["project_no"] == "FULL-001"
    assert project["name"] == "全字段项目"
    assert project["model"] == ""
    assert project["owner"] == "李四"
    assert project["status"] == "暂停中"
    assert project["plan_start_date"] == "2026-12-01"
    assert project["plan_finish_date"] == "2027-01-31"
    assert project["actual_start_date"] is None
    assert project["actual_finish_date"] is None
    assert project["next_follow_up"] == "2026-12-25"
    assert project["risk_note"] == "等待物料"
    assert project["node_count"] == 28


@pytest.mark.parametrize("model", [None, "", "   ", "/", " / "])
def test_create_blank_models_normalize_to_empty(ready_client, model):
    resp = _create(ready_client, project_no="BLANK-001", model=model)
    assert resp.status_code == 201
    assert resp.json()["project"]["model"] == ""


def test_create_model_trims(ready_client):
    resp = _create(ready_client, project_no="TRIM-001", model="  M-100  ")
    assert resp.status_code == 201
    assert resp.json()["project"]["model"] == "M-100"


@pytest.mark.parametrize("owner", [None, "", "   "])
def test_create_blank_owner_becomes_dash(ready_client, owner):
    resp = _create(ready_client, project_no="OWNER-001", owner=owner)
    assert resp.status_code == 201
    assert resp.json()["project"]["owner"] == "—"


@pytest.mark.parametrize("risk_note", [None, "", "   "])
def test_create_blank_risk_note_becomes_none(ready_client, risk_note):
    resp = _create(ready_client, project_no="RISK-001", risk_note=risk_note)
    assert resp.status_code == 201
    assert resp.json()["project"]["risk_note"] is None


def test_create_duplicate_key_409(ready_client, settings):
    assert _create(ready_client, project_no="DUP-001", name="A", model="M1").status_code == 201
    resp = _create(ready_client, project_no="DUP-001", name="B", model="M1")
    assert resp.status_code == 409
    assert resp.json() == {"detail": "duplicate_project"}
    resp = _create(ready_client, project_no="  DUP-001  ", name="B", model="M1")
    assert resp.status_code == 409
    assert resp.json() == {"detail": "duplicate_project"}
    assert _counts(settings) == (1, 28, 0)

    resp = _create(ready_client, project_no="DUP-001", name="C", model="M2")
    assert resp.status_code == 201

    assert _create(ready_client, project_no="DUP-002", name="D").status_code == 201
    for model in ["", "/", "   "]:
        resp = _create(ready_client, project_no="DUP-002", name="E", model=model)
        assert resp.status_code == 409
        assert resp.json() == {"detail": "duplicate_project"}
    assert _counts(settings) == (3, 84, 0)


@pytest.mark.parametrize(
    "payload",
    [
        {"name": "缺编号"},
        {"project_no": "P-1"},
        {"project_no": "", "name": "A"},
        {"project_no": "   ", "name": "A"},
        {"project_no": "P" * 129, "name": "A"},
        {"project_no": "P-1", "name": ""},
        {"project_no": "P-1", "name": "   "},
        {"project_no": "P-1", "name": "N" * 256},
        {"project_no": "P-1", "name": "A", "model": "M" * 129},
        {"project_no": "P-1", "name": "A", "owner": "O" * 129},
        {"project_no": "P-1", "name": "A", "status": "未知"},
        {"project_no": "P-1", "name": "A", "plan_start_date": "2026-13-40"},
        {"project_no": "P-1", "name": "A", "plan_finish_date": "not-a-date"},
        {"project_no": "P-1", "name": "A", "extra": 1},
    ],
)
def test_create_validation_422(ready_client, settings, payload):
    resp = ready_client.post("/api/projects", json=payload)
    assert resp.status_code == 422
    assert _counts(settings) == (0, 0, 0)


def test_create_plan_finish_before_start_422_specific_message(ready_client, settings):
    resp = ready_client.post(
        "/api/projects",
        json={
            "project_no": "R-001",
            "name": "范围错误",
            "plan_start_date": "2026-12-20",
            "plan_finish_date": "2026-12-18",
        },
    )
    assert resp.status_code == 422
    detail = resp.json()["detail"]
    expected = "计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）"
    assert isinstance(detail, list)
    assert any(expected in str(item.get("msg", "")) for item in detail), detail
    assert _counts(settings) == (0, 0, 0)


def test_create_plan_dates_equal_allowed_and_missing_required(ready_client, settings):
    equal = _create(
        ready_client,
        project_no="R-002",
        name="同一天",
        plan_start_date="2026-12-20",
        plan_finish_date="2026-12-20",
    )
    assert equal.status_code == 201
    assert equal.json()["project"]["plan_start_date"] == "2026-12-20"
    assert equal.json()["project"]["plan_finish_date"] == "2026-12-20"

    missing_both = ready_client.post(
        "/api/projects", json={"project_no": "R-003", "name": "缺计划"}
    )
    assert missing_both.status_code == 422
    assert missing_both.json() == {"detail": "计划开始日、计划完成日不能为空"}

    only_start = ready_client.post(
        "/api/projects",
        json={
            "project_no": "R-004",
            "name": "仅开始",
            "plan_start_date": "2026-12-20",
        },
    )
    assert only_start.status_code == 422
    assert only_start.json() == {"detail": "计划完成日不能为空"}

    only_finish = ready_client.post(
        "/api/projects",
        json={
            "project_no": "R-005",
            "name": "仅完成",
            "plan_finish_date": "2026-12-18",
        },
    )
    assert only_finish.status_code == 422
    assert only_finish.json() == {"detail": "计划开始日不能为空"}
    assert _counts(settings) == (1, 28, 0)


def test_delete_removes_project_nodes_and_logs_and_recreate_succeeds(ready_client, settings):
    created = _create(ready_client, project_no="DEL-001", name="删我", model="M1")
    project_id = created.json()["project"]["id"]
    patched = ready_client.patch(f"/api/projects/{project_id}", json={"status": "暂停中"})
    assert patched.status_code == 200
    assert len(patched.json()["status_logs"]) == 1

    resp = ready_client.delete(f"/api/projects/{project_id}")
    assert resp.status_code == 200
    assert resp.json() == {"deleted_projects": 1, "deleted_nodes": 28}

    detail = ready_client.get(f"/api/projects/{project_id}")
    assert detail.status_code == 404
    assert detail.json() == {"detail": "project_not_found"}
    assert ready_client.get("/api/projects").json() == {"items": []}
    assert _counts(settings) == (0, 0, 1)

    again = _create(ready_client, project_no="DEL-001", name="再建", model="M1")
    assert again.status_code == 201
    assert _counts(settings) == (1, 28, 1)


def test_delete_missing_project_404(ready_client):
    resp = ready_client.delete("/api/projects/99999")
    assert resp.status_code == 404
    assert resp.json() == {"detail": "project_not_found"}


def test_batch_delete_removes_selected_and_keeps_others(ready_client, settings):
    ids = []
    for index in range(1, 4):
        created = _create(ready_client, project_no=f"B-{index}", name=f"项目{index}", model="M")
        assert created.status_code == 201
        ids.append(created.json()["project"]["id"])
    first = ready_client.patch(f"/api/projects/{ids[0]}", json={"status": "暂停中"})
    assert first.status_code == 200
    second = ready_client.patch(f"/api/projects/{ids[1]}", json={"status": "已完成"})
    assert second.status_code == 200
    assert _counts(settings) == (3, 84, 2)

    resp = ready_client.post(
        "/api/projects/batch-delete", json={"ids": [ids[0], ids[1], ids[0]]}
    )
    assert resp.status_code == 200
    assert resp.json() == {"deleted_projects": 2, "deleted_nodes": 56}

    items = ready_client.get("/api/projects").json()["items"]
    assert [item["id"] for item in items] == [ids[2]]
    assert _counts(settings) == (1, 28, 2)


def test_batch_delete_missing_id_404_and_deletes_nothing(ready_client, settings):
    created = _create(ready_client, project_no="B-MISS", name="保留", model="M")
    project_id = created.json()["project"]["id"]
    resp = ready_client.post(
        "/api/projects/batch-delete", json={"ids": [project_id, 99999]}
    )
    assert resp.status_code == 404
    assert resp.json() == {"detail": "project_not_found"}
    items = ready_client.get("/api/projects").json()["items"]
    assert [item["id"] for item in items] == [project_id]
    assert _counts(settings) == (1, 28, 0)


@pytest.mark.parametrize("payload", [{"ids": []}, {}, {"ids": [1], "extra": 1}])
def test_batch_delete_validation_422(ready_client, payload):
    resp = ready_client.post("/api/projects/batch-delete", json=payload)
    assert resp.status_code == 422


def test_create_delete_require_login_and_changed_password(
    app, initial_password, seed_project, settings
):
    project_id = seed_project(project_no="AUTH-001")
    cases = [
        ("post", "/api/projects", {"project_no": "X-1", "name": "Y"}),
        ("delete", f"/api/projects/{project_id}", None),
        ("post", "/api/projects/batch-delete", {"ids": [project_id]}),
    ]
    anon = TestClient(app)
    for method, path, body in cases:
        kwargs = {"json": body} if body is not None else {}
        resp = getattr(anon, method)(path, **kwargs)
        assert resp.status_code == 401
        assert resp.json() == {"detail": "not_authenticated"}

    client = TestClient(app)
    login = client.post(
        "/api/auth/login", json={"username": "admin", "password": initial_password}
    )
    assert login.status_code == 200
    for method, path, body in cases:
        kwargs = {"json": body} if body is not None else {}
        resp = getattr(client, method)(path, **kwargs)
        assert resp.status_code == 403
        assert resp.json() == {"detail": "password_change_required"}

    assert _counts(settings) == (1, 28, 0)
