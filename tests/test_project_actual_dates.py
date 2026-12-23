from datetime import date

import pytest

from app.services import projects as project_service

TODAY = date(2026, 12, 17)


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(project_service, "today_shanghai", lambda: TODAY)


def _create(client, project_no="AD-001", **extra):
    payload = {
        "project_no": project_no,
        "name": "实际日期项目",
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


def _logs(client, project_id):
    return client.get(f"/api/projects/{project_id}/operation-logs").json()["items"]


@pytest.mark.parametrize(
    ("status", "expected_start", "expected_finish"),
    [
        ("进行中", TODAY.isoformat(), None),
        ("已完成", None, TODAY.isoformat()),
        ("暂停中", None, None),
        ("停止", None, None),
        ("后续工作", None, None),
    ],
)
def test_create_auto_actual_dates_by_status(
    ready_client, status, expected_start, expected_finish
):
    resp = _create(
        ready_client,
        project_no=f"AD-C-{status}",
        status=status,
        actual_finish_date="2026-12-30",
    )
    assert resp.status_code == 201, resp.text
    project = resp.json()["project"]
    assert project["actual_start_date"] == expected_start
    assert project["actual_finish_date"] == expected_finish
    detail = ready_client.get(f"/api/projects/{project['id']}").json()
    assert detail["project"]["actual_start_date"] == expected_start
    assert detail["project"]["actual_finish_date"] == expected_finish


def test_create_rejects_actual_start_date(ready_client):
    resp = _create(ready_client, actual_start_date="2026-12-05")
    assert resp.status_code == 422
    assert ready_client.get("/api/projects").json()["items"] == []


def test_patch_project_actual_start_auto_and_readonly(ready_client, seed_project):
    later = seed_project(
        project_no="AD-PS1",
        status="后续工作",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
    )
    resp = _patch_project(ready_client, later, {"status": "进行中"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["project"]["actual_start_date"] == TODAY.isoformat()

    kept = seed_project(
        project_no="AD-PS2",
        status="后续工作",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
        actual_start_date=date(2026, 12, 5),
    )
    resp = _patch_project(ready_client, kept, {"status": "进行中"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["project"]["actual_start_date"] == "2026-12-05"

    resp = _patch_project(ready_client, kept, {"status": "暂停中"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["project"]["actual_start_date"] == "2026-12-05"

    no_backfill = seed_project(
        project_no="AD-PS3",
        status="进行中",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
    )
    resp = _patch_project(ready_client, no_backfill, {"risk_note": "备注"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["project"]["actual_start_date"] is None

    rejected = _patch_project(ready_client, kept, {"actual_start_date": "2026-12-06"})
    assert rejected.status_code == 422
    assert _patch_project(ready_client, kept, {"status": "后续工作"}).status_code == 200


def test_patch_project_actual_finish_auto_readonly_and_stop(ready_client, seed_project):
    project_id = seed_project(
        project_no="AD-PF1",
        status="进行中",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
    )
    ignored = _patch_project(
        ready_client, project_id, {"actual_finish_date": "2026-12-01"}
    )
    assert ignored.status_code == 200, ignored.text
    assert ignored.json()["project"]["actual_finish_date"] is None

    done = _patch_project(ready_client, project_id, {"status": "已完成"})
    assert done.status_code == 200, done.text
    assert done.json()["project"]["actual_finish_date"] == TODAY.isoformat()

    reopened = _patch_project(ready_client, project_id, {"status": "进行中"})
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["project"]["actual_finish_date"] == TODAY.isoformat()

    existing = seed_project(
        project_no="AD-PF2",
        status="进行中",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
        actual_finish_date=date(2026, 12, 3),
    )
    resp = _patch_project(ready_client, existing, {"status": "已完成"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["project"]["actual_finish_date"] == "2026-12-03"

    stopped = seed_project(
        project_no="AD-PF3",
        status="进行中",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
    )
    resp = ready_client.patch(
        f"/api/projects/{stopped}", params={"confirm": "true"}, json={"status": "停止"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["project"]["actual_finish_date"] is None
    assert resp.json()["project"]["actual_start_date"] is None


def test_patch_stock_project_missing_plan_dates_422(ready_client, seed_project):
    stock = seed_project(project_no="AD-STK1", status="进行中")
    for body, detail in [
        ({"status": "暂停中"}, "计划开始日、计划完成日不能为空"),
        ({"name": "改名"}, "计划开始日、计划完成日不能为空"),
    ]:
        resp = _patch_project(ready_client, stock, body)
        assert resp.status_code == 422
        assert resp.json() == {"detail": detail}

    no_start = seed_project(
        project_no="AD-STK2",
        plan_finish_date=date(2026, 12, 20),
    )
    resp = _patch_project(ready_client, no_start, {"name": "改名"})
    assert resp.status_code == 422
    assert resp.json() == {"detail": "计划开始日不能为空"}

    no_finish = seed_project(
        project_no="AD-STK3",
        plan_start_date=date(2026, 12, 1),
    )
    resp = _patch_project(ready_client, no_finish, {"name": "改名"})
    assert resp.status_code == 422
    assert resp.json() == {"detail": "计划完成日不能为空"}

    detail_before = ready_client.get(f"/api/projects/{stock}").json()
    assert detail_before["project"]["name"] == "示例项目AD-STK1"
    assert detail_before["project"]["status"] == "进行中"


def test_node_completed_auto_actual_date_and_clear_start(ready_client, seed_project):
    project_id = seed_project(
        project_no="AD-N1",
        nodes={
            7: {"status": "未开始"},
            8: {
                "status": "未开始",
                "actual_date": date(2026, 12, 10),
            },
            9: {"status": "进行中", "actual_start_date": date(2026, 12, 5)},
            10: {"status": "进行中", "actual_start_date": date(2026, 12, 5)},
        },
    )
    resp = _patch_node(ready_client, project_id, 7, {"status": "已完成"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_date"] == TODAY.isoformat()
    assert resp.json()["actual_start_date"] is None

    resp = _patch_node(ready_client, project_id, 8, {"status": "已完成"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_date"] == "2026-12-10"

    resp = _patch_node(ready_client, project_id, 9, {"status": "已完成"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_date"] == TODAY.isoformat()
    assert resp.json()["actual_start_date"] == "2026-12-05"

    resp = _patch_node(ready_client, project_id, 10, {"status": "未开始"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_start_date"] is None
    assert any(
        item["field"] == "实际开始日"
        and item["old_value"] == "2026-12-05"
        and item["new_value"] is None
        for item in _logs(ready_client, project_id)
    )


def test_node_project_actual_range_validation(ready_client, seed_project):
    project_id = seed_project(
        project_no="AD-NR1",
        actual_start_date=date(2026, 12, 10),
        actual_finish_date=date(2026, 12, 20),
        nodes={
            7: {"status": "未开始"},
            8: {"status": "进行中", "actual_start_date": date(2026, 12, 1)},
        },
    )
    before = _node(ready_client, project_id, 7)
    resp = _patch_node(
        ready_client, project_id, 7, {"actual_start_date": "2026-12-09"}
    )
    assert resp.status_code == 422
    assert resp.json() == {
        "detail": "实际开始日 2026-12-09 不能早于项目实际开始日 2026-12-10"
    }
    resp = _patch_node(ready_client, project_id, 7, {"actual_date": "2026-12-21"})
    assert resp.status_code == 422
    assert resp.json() == {
        "detail": "实际完成日 2026-12-21 不能晚于项目实际完成日 2026-12-20"
    }
    resp = _patch_node(
        ready_client,
        project_id,
        7,
        {"actual_start_date": "2026-12-09", "actual_date": "2026-12-21"},
    )
    assert resp.status_code == 422
    assert resp.json() == {
        "detail": "实际开始日 2026-12-09 不能早于项目实际开始日 2026-12-10"
    }
    assert _node(ready_client, project_id, 7) == before
    assert _logs(ready_client, project_id) == []

    resp = _patch_node(
        ready_client,
        project_id,
        7,
        {"actual_start_date": "2026-12-10", "actual_date": "2026-12-20"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_start_date"] == "2026-12-10"
    assert resp.json()["actual_date"] == "2026-12-20"

    resp = _patch_node(ready_client, project_id, 8, {"node_progress": 50})
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_start_date"] == "2026-12-01"
    resp = _patch_node(ready_client, project_id, 8, {"status": "进行中"})
    assert resp.status_code == 422
    assert resp.json() == {
        "detail": "实际开始日 2026-12-01 不能早于项目实际开始日 2026-12-10"
    }


def test_node_auto_completed_date_constrained_and_missing_project_dates_allowed(
    ready_client, seed_project
):
    constrained = seed_project(
        project_no="AD-NR2",
        actual_finish_date=date(2026, 12, 16),
        nodes={7: {"status": "未开始"}},
    )
    resp = _patch_node(ready_client, constrained, 7, {"status": "已完成"})
    assert resp.status_code == 422
    assert resp.json() == {
        "detail": "实际完成日 2026-12-17 不能晚于项目实际完成日 2026-12-16"
    }
    node = _node(ready_client, constrained, 7)
    assert node["status"] == "未开始"
    assert node["actual_date"] is None
    assert _logs(ready_client, constrained) == []

    free = seed_project(project_no="AD-NR3", nodes={7: {"status": "未开始"}})
    resp = _patch_node(
        ready_client,
        free,
        7,
        {"actual_start_date": "2020-01-01", "actual_date": "2030-01-01"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_start_date"] == "2020-01-01"
    assert resp.json()["actual_date"] == "2030-01-01"
