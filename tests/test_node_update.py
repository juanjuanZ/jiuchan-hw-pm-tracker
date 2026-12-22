import csv
import io
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.services import projects as project_service

TODAY = date(2026, 12, 17)
YESTERDAY = TODAY - timedelta(days=1)


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(project_service, "today_shanghai", lambda: TODAY)


def _patch_node(client, project_id, node_no, body):
    return client.patch(f"/api/projects/{project_id}/nodes/{node_no}", json=body)


def _node_by_no(client, project_id, node_no):
    detail = client.get(f"/api/projects/{project_id}").json()
    return next(node for node in detail["nodes"] if node["node_no"] == node_no)


@pytest.mark.parametrize(
    ("body", "expected"),
    [
        ({"owner_name": " 李四 "}, {"owner_name": "李四"}),
        ({"status": "进行中"}, {"status": "进行中"}),
        ({"node_progress": 45}, {"node_progress": 45}),
        ({"plan_start_date": "2026-12-01"}, {"plan_start_date": "2026-12-01"}),
        ({"plan_date": "2026-12-20"}, {"plan_date": "2026-12-20"}),
        ({"actual_date": "2026-12-18"}, {"actual_date": "2026-12-18"}),
        ({"actual_start_date": "2026-12-01"}, {"actual_start_date": "2026-12-01"}),
    ],
)
def test_patch_node_each_field_updates(ready_client, seed_project, body, expected):
    project_id = seed_project(project_no="NUD-A1", model="M-1")
    resp = _patch_node(ready_client, project_id, 7, body)
    assert resp.status_code == 200, resp.text
    for key, value in expected.items():
        assert resp.json()[key] == value
        assert _node_by_no(ready_client, project_id, 7)[key] == value


@pytest.mark.parametrize(
    ("body", "field", "expected"),
    [
        ({"owner_name": None}, "owner_name", ""),
        ({"owner_name": "   "}, "owner_name", ""),
        ({"plan_start_date": None}, "plan_start_date", None),
        ({"plan_date": None}, "plan_date", None),
        ({"actual_date": None}, "actual_date", None),
        ({"actual_start_date": None}, "actual_start_date", None),
        ({"node_progress": None}, "node_progress", None),
    ],
)
def test_patch_node_clears_field(
    ready_client, seed_project, body, field, expected
):
    project_id = seed_project(
        project_no="NUD-A2",
        model="M-1",
        nodes={
            7: {
                "owner_name": "张三",
                "status": "进行中",
                "node_progress": 50,
                "plan_start_date": date(2026, 12, 1),
                "plan_date": date(2026, 12, 10),
                "actual_start_date": date(2026, 12, 1),
                "actual_date": date(2026, 12, 9),
            }
        },
    )
    before = _node_by_no(ready_client, project_id, 7)
    resp = _patch_node(ready_client, project_id, 7, body)
    assert resp.status_code == 200, resp.text
    assert resp.json()[field] == expected
    after = _node_by_no(ready_client, project_id, 7)
    assert after[field] == expected
    for key in (
        "owner_name",
        "status",
        "node_progress",
        "plan_start_date",
        "plan_date",
        "actual_start_date",
        "actual_date",
    ):
        if key != field:
            assert after[key] == before[key]


def test_patch_node_multiple_fields(ready_client, seed_project):
    project_id = seed_project(
        project_no="NUD-A3",
        model="M-1",
        nodes={7: {"owner_name": "旧名", "status": "未开始"}},
    )
    body = {
        "owner_name": " 新名 ",
        "status": "进行中",
        "node_progress": 80,
        "plan_start_date": "2026-12-02",
        "plan_date": "2026-12-05",
        "actual_start_date": "2026-12-03",
        "actual_date": "2026-12-06",
    }
    resp = _patch_node(ready_client, project_id, 7, body)
    assert resp.status_code == 200, resp.text
    expected = {
        "owner_name": "新名",
        "status": "进行中",
        "node_progress": 80,
        "plan_start_date": "2026-12-02",
        "plan_date": "2026-12-05",
        "actual_start_date": "2026-12-03",
        "actual_date": "2026-12-06",
    }
    for key, value in expected.items():
        assert resp.json()[key] == value
        assert _node_by_no(ready_client, project_id, 7)[key] == value


@pytest.mark.parametrize(
    "body",
    [
        {"status": "取消"},
        {"status": ""},
        {"status": None},
        {"node_progress": -1},
        {"node_progress": 101},
        {"node_progress": 1.5},
        {"node_progress": "50"},
        {"node_progress": True},
        {"plan_start_date": "2026-13-01"},
        {"plan_start_date": "abc"},
        {"plan_start_date": ""},
        {"plan_date": "2026-13-01"},
        {"plan_date": "abc"},
        {"plan_date": ""},
        {"actual_date": "2026-13-01"},
        {"actual_date": "abc"},
        {"actual_date": ""},
        {"actual_start_date": "2026-13-01"},
        {"actual_start_date": "abc"},
        {"actual_start_date": ""},
        {},
    ],
)
def test_patch_node_validation_rejects(ready_client, seed_project, body):
    project_id = seed_project(
        project_no="NUD-B1",
        model="M-1",
        nodes={
            7: {
                "owner_name": "原值",
                "status": "进行中",
                "node_progress": 20,
                "plan_start_date": date(2026, 12, 1),
                "plan_date": date(2026, 12, 5),
                "actual_date": date(2026, 12, 6),
            }
        },
    )
    before = ready_client.get(f"/api/projects/{project_id}").json()
    resp = _patch_node(ready_client, project_id, 7, body)
    assert resp.status_code == 422, resp.text
    assert ready_client.get(f"/api/projects/{project_id}").json() == before


def test_patch_node_status_null_message(ready_client, seed_project):
    project_id = seed_project(project_no="NUD-B2", model="M-1")
    resp = _patch_node(ready_client, project_id, 7, {"status": None})
    assert resp.status_code == 422, resp.text
    messages = [item["msg"] for item in resp.json()["detail"]]
    assert any("节点状态不能为空" in msg for msg in messages), messages


def test_patch_node_date_order_same_request_rejected(ready_client, seed_project):
    project_id = seed_project(
        project_no="NUD-C1",
        model="M-1",
        nodes={
            7: {
                "plan_start_date": date(2026, 12, 1),
                "plan_date": date(2026, 12, 10),
            }
        },
    )
    before = _node_by_no(ready_client, project_id, 7)
    resp = _patch_node(
        ready_client,
        project_id,
        7,
        {"plan_start_date": "2026-12-11", "plan_date": "2026-12-10"},
    )
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"detail": "计划完成日不能早于计划开始日"}
    assert _node_by_no(ready_client, project_id, 7) == before


def test_patch_node_plan_date_before_existing_start_rejected(
    ready_client, seed_project
):
    project_id = seed_project(
        project_no="NUD-C2",
        model="M-1",
        nodes={7: {"plan_start_date": date(2026, 12, 10)}},
    )
    resp = _patch_node(ready_client, project_id, 7, {"plan_date": "2026-12-09"})
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"detail": "计划完成日不能早于计划开始日"}
    assert _node_by_no(ready_client, project_id, 7)["plan_date"] is None


def test_patch_node_plan_start_after_existing_finish_rejected(
    ready_client, seed_project
):
    project_id = seed_project(
        project_no="NUD-C3",
        model="M-1",
        nodes={7: {"plan_date": date(2026, 12, 10)}},
    )
    resp = _patch_node(
        ready_client, project_id, 7, {"plan_start_date": "2026-12-11"}
    )
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"detail": "计划完成日不能早于计划开始日"}
    assert _node_by_no(ready_client, project_id, 7)["plan_start_date"] is None


def test_patch_node_same_day_dates_allowed(ready_client, seed_project):
    project_id = seed_project(project_no="NUD-C4", model="M-1")
    resp = _patch_node(
        ready_client,
        project_id,
        7,
        {"plan_start_date": "2026-12-10", "plan_date": "2026-12-10"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["plan_start_date"] == "2026-12-10"
    assert resp.json()["plan_date"] == "2026-12-10"


def test_patch_node_clear_other_date_then_set_allowed(ready_client, seed_project):
    project_id = seed_project(
        project_no="NUD-C5",
        model="M-1",
        nodes={
            7: {
                "plan_start_date": date(2026, 12, 20),
                "plan_date": date(2026, 12, 10),
            },
            8: {
                "plan_start_date": date(2026, 12, 20),
                "plan_date": date(2026, 12, 10),
            },
        },
    )
    resp = _patch_node(
        ready_client,
        project_id,
        7,
        {"plan_date": None, "plan_start_date": "2026-12-15"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["plan_start_date"] == "2026-12-15"
    assert resp.json()["plan_date"] is None

    resp = _patch_node(
        ready_client,
        project_id,
        8,
        {"plan_start_date": None, "plan_date": "2026-12-05"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["plan_start_date"] is None
    assert resp.json()["plan_date"] == "2026-12-05"


def test_patch_node_completed_forces_progress_100(ready_client, seed_project):
    project_id = seed_project(
        project_no="NUD-D1",
        model="M-1",
        nodes={
            7: {"status": "进行中", "node_progress": 40},
            8: {"status": "进行中", "node_progress": 40},
        },
    )
    resp = _patch_node(
        ready_client, project_id, 7, {"status": "已完成", "node_progress": 30}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "已完成"
    assert resp.json()["node_progress"] == 100
    assert _node_by_no(ready_client, project_id, 7)["node_progress"] == 100

    resp = _patch_node(ready_client, project_id, 8, {"status": "已完成"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["node_progress"] == 100
    assert _node_by_no(ready_client, project_id, 8)["node_progress"] == 100


def test_patch_node_na_clears_progress(ready_client, seed_project):
    project_id = seed_project(
        project_no="NUD-D2",
        model="M-1",
        nodes={
            7: {"status": "进行中", "node_progress": 50},
            8: {"status": "进行中", "node_progress": 50},
        },
    )
    resp = _patch_node(
        ready_client, project_id, 7, {"status": "不适用", "node_progress": 50}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "不适用"
    assert resp.json()["node_progress"] is None
    assert _node_by_no(ready_client, project_id, 7)["node_progress"] is None

    resp = _patch_node(ready_client, project_id, 8, {"status": "不适用"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["node_progress"] is None
    assert _node_by_no(ready_client, project_id, 8)["node_progress"] is None


def test_patch_node_completed_back_to_in_progress_keeps_progress(
    ready_client, seed_project
):
    project_id = seed_project(
        project_no="NUD-D3",
        model="M-1",
        nodes={7: {"status": "已完成", "node_progress": 100}},
    )
    resp = _patch_node(ready_client, project_id, 7, {"status": "进行中"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "进行中"
    assert resp.json()["node_progress"] == 100
    assert _node_by_no(ready_client, project_id, 7)["node_progress"] == 100


def test_patch_node_completed_other_field_forces_progress_100(
    ready_client, seed_project
):
    project_id = seed_project(
        project_no="NUD-D4",
        model="M-1",
        nodes={7: {"status": "已完成", "node_progress": None}},
    )
    resp = _patch_node(ready_client, project_id, 7, {"owner_name": "张三"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["node_progress"] == 100


@pytest.mark.parametrize(
    ("status", "progress"),
    [("进行中", 0), ("进行中", 100), ("未开始", 40)],
)
def test_patch_node_open_status_progress_allowed(
    ready_client, seed_project, status, progress
):
    project_id = seed_project(project_no="NUD-D5", model="M-1")
    resp = _patch_node(
        ready_client,
        project_id,
        7,
        {"status": status, "node_progress": progress},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == status
    assert resp.json()["node_progress"] == progress
    assert _node_by_no(ready_client, project_id, 7)["node_progress"] == progress


def test_patch_node_stopped_rejects_all_fields_unchanged(ready_client, seed_project):
    project_id = seed_project(
        project_no="NUD-E1",
        model="M-1",
        status="停止",
        nodes={
            7: {
                "owner_name": "原值",
                "status": "进行中",
                "node_progress": 20,
                "plan_start_date": date(2026, 12, 1),
                "plan_date": date(2026, 12, 5),
                "actual_date": date(2026, 12, 6),
            }
        },
    )
    before = ready_client.get(f"/api/projects/{project_id}").json()
    resp = _patch_node(
        ready_client,
        project_id,
        7,
        {
            "owner_name": "新值",
            "status": "已完成",
            "node_progress": 80,
            "plan_start_date": "2026-12-02",
            "plan_date": "2026-12-03",
            "actual_date": "2026-12-04",
        },
    )
    assert resp.status_code == 409, resp.text
    assert resp.json() == {"detail": "project_stopped"}
    assert ready_client.get(f"/api/projects/{project_id}").json() == before


def test_patch_node_completed_project_allowed(ready_client, seed_project):
    project_id = seed_project(
        project_no="NUD-E2", model="M-1", status="已完成"
    )
    resp = _patch_node(
        ready_client,
        project_id,
        7,
        {
            "owner_name": "新名",
            "status": "已完成",
            "node_progress": 30,
            "plan_start_date": "2026-12-01",
            "plan_date": "2026-12-03",
            "actual_date": "2026-12-04",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["owner_name"] == "新名"
    assert body["status"] == "已完成"
    assert body["node_progress"] == 100
    assert body["plan_start_date"] == "2026-12-01"
    assert body["plan_date"] == "2026-12-03"
    assert body["actual_date"] == "2026-12-04"


def test_patch_node_missing_project_or_node_404(ready_client, seed_project):
    resp = _patch_node(ready_client, 99999, 1, {"status": "已完成"})
    assert resp.status_code == 404
    assert resp.json() == {"detail": "project_not_found"}

    project_id = seed_project(project_no="NUD-E3", model="M-1")
    resp = _patch_node(ready_client, project_id, 99, {"status": "已完成"})
    assert resp.status_code == 404
    assert resp.json() == {"detail": "node_not_found"}


def test_patch_node_updates_derived_project_metrics(ready_client, seed_project):
    project_id = seed_project(project_no="NUD-F1", model="M-1", status="进行中")
    before = ready_client.get(f"/api/projects/{project_id}").json()["project"]
    assert before["progress_pct"] == 0
    assert before["current_stage"] == "立项"
    assert before["lagging_nodes"] == 0
    assert before["phase_progress"]["立项"] == {"completed": 0, "applicable": 3}

    for node_no in (1, 2, 3):
        resp = _patch_node(ready_client, project_id, node_no, {"status": "已完成"})
        assert resp.status_code == 200, resp.text
    resp = _patch_node(
        ready_client,
        project_id,
        4,
        {"status": "进行中", "node_progress": 50, "plan_date": YESTERDAY.isoformat()},
    )
    assert resp.status_code == 200, resp.text

    after = ready_client.get(f"/api/projects/{project_id}").json()["project"]
    # 立项 100%×10% + EVT 50/17×50% = 11.47 → 11
    assert after["progress_pct"] == 11
    assert after["current_stage"] == "EVT"
    assert after["lagging_nodes"] == 1
    assert after["is_lagging"] is True
    assert after["phase_progress"]["立项"] == {"completed": 3, "applicable": 3}

    resp = _patch_node(ready_client, project_id, 4, {"status": "已完成"})
    assert resp.status_code == 200, resp.text
    final = ready_client.get(f"/api/projects/{project_id}").json()["project"]
    # 立项 100%×10% + EVT 100/17×50% = 12.94 → 13
    assert final["progress_pct"] == 13
    assert final["current_stage"] == "EVT"
    assert final["lagging_nodes"] == 0
    assert final["is_lagging"] is False


def test_progress_pct_phase_weighted_and_follows_edits(
    ready_client, seed_project
):
    project_id = seed_project(
        project_no="NUD-F2",
        model="M-1",
        status="进行中",
        nodes={
            1: {"status": "进行中", "node_progress": 99},
            2: {"status": "进行中", "node_progress": 30},
        },
    )
    # 立项 (99+30+0)/3 = 43；10%×43 = 4.3 → 4
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    assert detail["project"]["progress_pct"] == 4
    row = next(
        item
        for item in ready_client.get("/api/projects").json()["items"]
        if item["id"] == project_id
    )
    assert row["progress_pct"] == 4

    resp = _patch_node(ready_client, project_id, 1, {"node_progress": 100})
    assert resp.status_code == 200, resp.text
    resp = _patch_node(ready_client, project_id, 2, {"node_progress": 100})
    assert resp.status_code == 200, resp.text
    # 立项 (100+100+0)/3 = 66.67；10%×66.67 = 6.67 → 7
    assert (
        ready_client.get(f"/api/projects/{project_id}").json()["project"]["progress_pct"]
        == 7
    )

    for node_no in (1, 2):
        resp = _patch_node(ready_client, project_id, node_no, {"node_progress": None})
        assert resp.status_code == 200, resp.text
    assert (
        ready_client.get(f"/api/projects/{project_id}").json()["project"]["progress_pct"]
        == 0
    )


def test_patch_node_requires_login(app, seed_project):
    project_id = seed_project(project_no="NUD-G1", model="M-1")
    anon = TestClient(app)
    resp = _patch_node(anon, project_id, 7, {"status": "已完成"})
    assert resp.status_code == 401
    assert resp.json() == {"detail": "not_authenticated"}


def test_progress_pct_same_across_all_surfaces(ready_client, seed_project):
    project_id = seed_project(
        project_no="NUD-H1",
        model="M-1",
        status="进行中",
        nodes={
            4: {"status": "进行中", "node_progress": 99},
            5: {"status": "进行中", "node_progress": 30},
        },
    )
    expected = 4  # EVT (99+30)/17×50% = 3.794 → 4
    list_row = next(
        item
        for item in ready_client.get("/api/projects").json()["items"]
        if item["id"] == project_id
    )
    detail = ready_client.get(f"/api/projects/{project_id}").json()["project"]
    home = next(
        item
        for item in ready_client.get("/api/home/overview").json()["projects"]
        if item["project_id"] == project_id
    )
    summary = next(
        item
        for item in ready_client.get("/api/report/summary").json()["items"]
        if item["id"] == project_id
    )
    csv_resp = ready_client.get("/api/report/export?format=csv")
    assert csv_resp.status_code == 200
    rows = list(
        csv.reader(io.StringIO(csv_resp.content.decode("utf-8-sig"), newline=""))
    )
    header = rows[0]
    exported_pct = int(rows[1][header.index("进度%")])

    follow = ready_client.put(f"/api/workbench/follows/{project_id}")
    assert follow.status_code == 200, follow.text
    workbench = next(
        row
        for row in ready_client.get("/api/workbench").json()["followed_projects"]
        if row["id"] == project_id
    )
    assert {
        "list": list_row["progress_pct"],
        "detail": detail["progress_pct"],
        "home": home["progress_pct"],
        "summary": summary["progress_pct"],
        "export": exported_pct,
        "workbench": workbench["progress_pct"],
    } == dict.fromkeys(
        ("list", "detail", "home", "summary", "export", "workbench"), expected
    )


def test_patch_node_actual_start_status_transitions(ready_client, seed_project):
    project_id = seed_project(
        project_no="NUD-AS1",
        model="M-1",
        nodes={
            7: {"status": "未开始"},
            8: {"status": "未开始"},
            9: {
                "status": "已完成",
                "actual_start_date": date(2026, 12, 1),
                "actual_date": date(2026, 12, 3),
            },
            10: {"status": "进行中", "actual_start_date": date(2026, 12, 2)},
            11: {"status": "进行中", "actual_start_date": date(2026, 12, 2)},
        },
    )
    # 直达已完成不自动补实际开始日
    resp = _patch_node(ready_client, project_id, 7, {"status": "已完成"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_start_date"] is None

    # 切换进行中自动填今天
    resp = _patch_node(ready_client, project_id, 8, {"status": "进行中"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_start_date"] == TODAY.isoformat()

    # 已完成→进行中保留已有实际开始日
    resp = _patch_node(ready_client, project_id, 9, {"status": "进行中"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_start_date"] == "2026-12-01"
    assert resp.json()["actual_date"] == "2026-12-03"

    # 同请求明确给值时不覆盖
    resp = _patch_node(
        ready_client,
        project_id,
        10,
        {"status": "进行中"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_start_date"] == "2026-12-02"

    # 切到未开始/不适用清空并留痕
    resp = _patch_node(ready_client, project_id, 11, {"status": "不适用"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_start_date"] is None
    logs = ready_client.get(
        f"/api/projects/{project_id}/operation-logs"
    ).json()["items"]
    assert any(
        item["field"] == "实际开始日"
        and item["field_key"] == "actual_start_date"
        and item["old_value"] == "2026-12-02"
        and item["new_value"] is None
        for item in logs
    )

    # 未开始节点手动填写实际开始日不被清空
    resp = _patch_node(
        ready_client, project_id, 7, {"actual_start_date": "2026-12-05"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_start_date"] == "2026-12-05"


def test_patch_node_actual_start_auto_fill_capped_by_actual_date(
    ready_client, seed_project
):
    project_id = seed_project(
        project_no="NUD-AS4",
        model="M-1",
        nodes={
            7: {"status": "已完成", "actual_date": date(2026, 12, 10)},
            8: {"status": "已完成", "actual_date": TODAY},
            9: {"status": "未开始", "actual_date": date(2026, 12, 20)},
            10: {
                "status": "已完成",
                "actual_start_date": date(2026, 12, 1),
                "actual_date": date(2026, 12, 3),
            },
            11: {
                "status": "已完成",
                "actual_start_date": date(2026, 12, 10),
                "actual_date": date(2026, 12, 10),
            },
        },
    )
    # 已完成旧节点实际完成日早于今天：切回进行中填实际完成日而非今天
    resp = _patch_node(ready_client, project_id, 7, {"status": "进行中"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "进行中"
    assert resp.json()["actual_start_date"] == "2026-12-10"
    assert resp.json()["actual_date"] == "2026-12-10"
    logs = ready_client.get(
        f"/api/projects/{project_id}/operation-logs"
    ).json()["items"]
    assert any(
        item["field"] == "实际开始日"
        and item["field_key"] == "actual_start_date"
        and item["old_value"] is None
        and item["new_value"] == "2026-12-10"
        for item in logs
    )

    # 实际完成日等于今天或晚于今天：填今天
    for node_no in (8, 9):
        resp = _patch_node(ready_client, project_id, node_no, {"status": "进行中"})
        assert resp.status_code == 200, resp.text
        assert resp.json()["actual_start_date"] == TODAY.isoformat()

    # 已有实际开始日不覆盖
    resp = _patch_node(ready_client, project_id, 10, {"status": "进行中"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_start_date"] == "2026-12-01"

    # 用户手填实际完成日早于实际开始日仍拒绝
    resp = _patch_node(ready_client, project_id, 11, {"actual_date": "2026-12-09"})
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"detail": "实际完成日不能早于实际开始日"}


def test_patch_node_actual_start_explicit_in_transition(ready_client, seed_project):
    project_id = seed_project(project_no="NUD-AS2", model="M-1")
    resp = _patch_node(
        ready_client,
        project_id,
        7,
        {"status": "进行中", "actual_start_date": "2026-12-02"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_start_date"] == "2026-12-02"


def test_patch_node_actual_dates_order_rejected(ready_client, seed_project):
    project_id = seed_project(
        project_no="NUD-AS3",
        model="M-1",
        nodes={
            7: {"actual_start_date": date(2026, 12, 10)},
            8: {"actual_date": date(2026, 12, 5)},
            9: {"actual_start_date": date(2026, 12, 5)},
        },
    )
    resp = _patch_node(ready_client, project_id, 7, {"actual_date": "2026-12-09"})
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"detail": "实际完成日不能早于实际开始日"}

    resp = _patch_node(
        ready_client, project_id, 8, {"actual_start_date": "2026-12-06"}
    )
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"detail": "实际完成日不能早于实际开始日"}

    resp = _patch_node(
        ready_client,
        project_id,
        7,
        {"actual_start_date": "2026-12-11", "actual_date": "2026-12-10"},
    )
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"detail": "实际完成日不能早于实际开始日"}
    assert _node_by_no(ready_client, project_id, 7)["actual_start_date"] == "2026-12-10"

    resp = _patch_node(
        ready_client, project_id, 9, {"actual_date": "2026-12-05"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_date"] == "2026-12-05"
