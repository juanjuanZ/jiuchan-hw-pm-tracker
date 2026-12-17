from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.services import projects as project_service

TODAY = date(2026, 12, 17)
YESTERDAY = TODAY - timedelta(days=1)

ROW_KEYS = {
    "id",
    "project_no",
    "name",
    "model",
    "status",
    "owner",
    "plan_finish_date",
    "actual_finish_date",
    "risk_note",
    "next_follow_up",
    "current_stage",
    "progress_pct",
    "lagging_nodes",
    "phase_progress",
    "is_lagging",
    "is_overdue",
    "is_due_soon",
    "created_at",
    "updated_at",
}


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(project_service, "today_shanghai", lambda: TODAY)


def _keys(payload):
    return [f"{item['project_no']}/{item['model']}" for item in payload["items"]]


def test_list_requires_login_and_changed_password(app, initial_password):
    anon = TestClient(app)
    resp = anon.get("/api/projects")
    assert resp.status_code == 401
    assert resp.json() == {"detail": "not_authenticated"}

    client = TestClient(app)
    login = client.post(
        "/api/auth/login", json={"username": "admin", "password": initial_password}
    )
    assert login.status_code == 200
    resp = client.get("/api/projects")
    assert resp.status_code == 403
    assert resp.json() == {"detail": "password_change_required"}

    changed = client.post(
        "/api/auth/change-password",
        json={"current_password": initial_password, "new_password": "Admin-Pass-123"},
    )
    assert changed.status_code == 200
    resp = client.get("/api/projects")
    assert resp.status_code == 200
    assert resp.json() == {"items": []}


def test_list_row_fields_and_metrics(ready_client, seed_project):
    project_id = seed_project(
        project_no="DEMO-007",
        model="KX-20",
        name="示例项目七",
        owner="李四",
        status="进行中",
        plan_finish_date=date(2026, 12, 16),
        actual_finish_date=date(2026, 12, 10),
        risk_note="等待物料",
        next_follow_up=date(2026, 12, 20),
        nodes={
            1: {"status": "已完成", "actual_date": date(2026, 12, 1)},
            2: {"status": "已完成"},
            3: {"status": "不适用"},
            4: {"status": "未开始", "plan_date": date(2026, 12, 16)},
        },
    )
    resp = ready_client.get("/api/projects")
    assert resp.status_code == 200
    items = resp.json()["items"]
    assert len(items) == 1
    row = items[0]
    assert set(row) == ROW_KEYS
    assert row["id"] == project_id
    assert row["project_no"] == "DEMO-007"
    assert row["name"] == "示例项目七"
    assert row["model"] == "KX-20"
    assert row["status"] == "进行中"
    assert row["owner"] == "李四"
    assert row["plan_finish_date"] == "2026-12-16"
    assert row["actual_finish_date"] == "2026-12-10"
    assert row["risk_note"] == "等待物料"
    assert row["next_follow_up"] == "2026-12-20"
    assert row["current_stage"] == "EVT"
    assert row["progress_pct"] == 7
    assert row["lagging_nodes"] == 1
    assert row["phase_progress"] == {
        "立项": {"completed": 2, "applicable": 2},
        "EVT": {"completed": 0, "applicable": 17},
        "DVT": {"completed": 0, "applicable": 8},
    }
    assert row["is_lagging"] is True
    assert row["is_overdue"] is True
    assert row["is_due_soon"] is False
    assert isinstance(row["created_at"], str)
    assert isinstance(row["updated_at"], str)


def test_list_null_fields_are_json_null(ready_client, seed_project):
    seed_project(project_no="DEMO-001", model="M-1", node_status="不适用")
    row = ready_client.get("/api/projects").json()["items"][0]
    assert row["plan_finish_date"] is None
    assert row["actual_finish_date"] is None
    assert row["risk_note"] is None
    assert row["next_follow_up"] is None
    assert row["progress_pct"] is None
    assert row["current_stage"] == "全部阶段完成"


def test_list_default_sorting(ready_client, seed_project):
    lagging = {1: {"status": "未开始", "plan_date": YESTERDAY}}
    plan = date(2026, 12, 25)
    seed_project(project_no="DEMO-010", model="M-1", nodes=lagging, plan_finish_date=plan)
    seed_project(project_no="DEMO-010", model="M-2", nodes=lagging, plan_finish_date=plan)
    seed_project(project_no="DEMO-009", model="M-1", nodes=lagging, plan_finish_date=plan)
    seed_project(
        project_no="DEMO-020", model="M-1", nodes=lagging, plan_finish_date=date(2026, 12, 30)
    )
    seed_project(project_no="DEMO-030", model="M-1", plan_finish_date=date(2026, 12, 18))
    seed_project(project_no="DEMO-025", model="M-1", plan_finish_date=date(2026, 12, 20))
    seed_project(project_no="DEMO-001", model="M-1", plan_finish_date=None)

    resp = ready_client.get("/api/projects")
    assert resp.status_code == 200
    assert _keys(resp.json()) == [
        "DEMO-009/M-1",
        "DEMO-010/M-1",
        "DEMO-010/M-2",
        "DEMO-020/M-1",
        "DEMO-030/M-1",
        "DEMO-025/M-1",
        "DEMO-001/M-1",
    ]


def _seed_filter_projects(seed_project):
    # 1 进行中，滞后 1（EVT）
    seed_project(
        project_no="F-01",
        model="M-1",
        status="进行中",
        nodes={
            1: {"status": "已完成"},
            2: {"status": "已完成"},
            3: {"status": "已完成"},
            4: {"status": "未开始", "plan_date": YESTERDAY},
        },
    )
    # 2 暂停中，节点 plan_date = today（临期），EVT
    seed_project(
        project_no="F-02",
        model="M-1",
        status="暂停中",
        nodes={
            1: {"status": "已完成"},
            2: {"status": "已完成"},
            3: {"status": "已完成"},
            4: {"status": "未开始", "plan_date": TODAY},
        },
    )
    # 3 进行中，node 21 = today+7（临期），DVT
    evt_done = {node_no: {"status": "已完成"} for node_no in range(1, 21)}
    evt_done[21] = {"status": "未开始", "plan_date": TODAY + timedelta(days=7)}
    seed_project(project_no="F-03", model="M-1", status="进行中", nodes=evt_done)
    # 4 进行中，node 4 = today+8（不临期），EVT
    seed_project(
        project_no="F-04",
        model="M-1",
        status="进行中",
        nodes={
            1: {"status": "已完成"},
            2: {"status": "已完成"},
            3: {"status": "已完成"},
            4: {"status": "未开始", "plan_date": TODAY + timedelta(days=8)},
        },
    )
    # 5 进行中，全部完成
    seed_project(project_no="F-05", model="M-1", status="进行中", node_status="已完成")
    # 6 后续工作，滞后 1（立项），非在跑
    seed_project(
        project_no="F-06",
        model="M-1",
        status="后续工作",
        nodes={1: {"status": "未开始", "plan_date": YESTERDAY}},
    )
    # 7 已完成
    seed_project(project_no="F-07", model="M-1", status="已完成", node_status="已完成")
    # 8 停止
    seed_project(project_no="F-08", model="M-1", status="停止", node_status="已完成")


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        (
            {},
            [
                "F-01/M-1",
                "F-06/M-1",
                "F-02/M-1",
                "F-03/M-1",
                "F-04/M-1",
                "F-05/M-1",
                "F-07/M-1",
                "F-08/M-1",
            ],
        ),
        ({"filter": "running"}, ["F-01/M-1", "F-02/M-1", "F-03/M-1", "F-04/M-1", "F-05/M-1"]),
        ({"filter": "lagging"}, ["F-01/M-1"]),
        ({"filter": "due_soon"}, ["F-02/M-1", "F-03/M-1"]),
        ({"stage": "立项"}, ["F-06/M-1"]),
        ({"stage": "EVT"}, ["F-01/M-1", "F-02/M-1", "F-04/M-1"]),
        ({"stage": "DVT"}, ["F-03/M-1"]),
        ({"status": "暂停中"}, ["F-02/M-1"]),
        ({"filter": "lagging", "status": "进行中"}, ["F-01/M-1"]),
        ({"filter": "lagging", "status": "后续工作"}, []),
        ({"filter": "running", "stage": "EVT"}, ["F-01/M-1", "F-02/M-1", "F-04/M-1"]),
        ({"stage": "EVT", "status": "进行中"}, ["F-01/M-1", "F-04/M-1"]),
        ({"filter": "lagging", "stage": "立项"}, []),
        ({"filter": "running", "stage": "DVT", "status": "进行中"}, ["F-03/M-1"]),
    ],
)
def test_list_filters_and_combinations(ready_client, seed_project, params, expected):
    _seed_filter_projects(seed_project)
    resp = ready_client.get("/api/projects", params=params)
    assert resp.status_code == 200, resp.text
    assert _keys(resp.json()) == expected
    # 清空筛选恢复全量
    cleared = ready_client.get("/api/projects").json()["items"]
    assert len(cleared) == 8


@pytest.mark.parametrize(
    "params",
    [
        {"filter": "bad"},
        {"filter": ""},
        {"stage": "DX"},
        {"status": "取消"},
        {"status": ""},
    ],
)
def test_list_rejects_invalid_filter_params(ready_client, params):
    resp = ready_client.get("/api/projects", params=params)
    assert resp.status_code == 422
