from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.nodes import NODE_TEMPLATE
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
    "owner_role",
    "owner_account_id",
    "plan_start_date",
    "plan_finish_date",
    "actual_start_date",
    "actual_finish_date",
    "risk_note",
    "next_follow_up",
    "current_stage",
    "progress_pct",
    "lagging_nodes",
    "node_count",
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
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 16),
        actual_start_date=date(2026, 12, 2),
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
    assert row["owner_role"] == "产品经理"
    assert row["plan_start_date"] == "2026-12-01"
    assert row["plan_finish_date"] == "2026-12-16"
    assert row["actual_start_date"] == "2026-12-02"
    assert row["actual_finish_date"] == "2026-12-10"
    assert row["risk_note"] == "等待物料"
    assert row["next_follow_up"] == "2026-12-20"
    assert row["current_stage"] == "EVT"
    assert row["progress_pct"] == 10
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
    assert row["plan_start_date"] is None
    assert row["plan_finish_date"] is None
    assert row["actual_start_date"] is None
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


def test_detail_nodes_order_phases_and_status_logs(ready_client, seed_project):
    logs = [
        ("后续工作", "进行中", "admin", datetime(2026, 12, 15, 10, 0)),
        ("进行中", "暂停中", "admin", datetime(2026, 12, 16, 10, 0)),
        ("暂停中", "进行中", "admin", datetime(2026, 12, 16, 10, 0)),
    ]
    project_id = seed_project(
        project_no="DEMO-D1",
        model="M-1",
        status="进行中",
        nodes={
            1: {"status": "已完成", "actual_date": date(2026, 12, 1), "owner_name": "张三"},
            4: {"status": "进行中", "plan_date": date(2026, 12, 20)},
            7: {"owner_name": "李四"},
            21: {"status": "不适用"},
        },
        logs=logs,
    )
    resp = ready_client.get(f"/api/projects/{project_id}")
    assert resp.status_code == 200
    body = resp.json()
    assert set(body) == {"project", "nodes", "status_logs"}

    list_item = ready_client.get("/api/projects").json()["items"][0]
    assert body["project"] == list_item

    nodes = body["nodes"]
    assert len(nodes) == 28
    assert [node["node_no"] for node in nodes] == list(range(1, 29))
    for node, template in zip(nodes, NODE_TEMPLATE):
        assert set(node) == {
            "node_no",
            "name",
            "phase",
            "owner_role",
            "owner_name",
            "owner_account_id",
            "updated_by",
            "status",
            "plan_start_date",
            "plan_date",
            "actual_start_date",
            "actual_date",
            "node_progress",
            "material_url",
            "reviewer_account_id",
            "reviewer_name",
            "attachments",
        }
        assert node["name"] == template.name
        assert node["phase"] == template.phase
        assert node["owner_role"] == template.role
        assert node["owner_name"] == {1: "张三", 7: "李四"}.get(node["node_no"], "")
    by_no = {node["node_no"]: node for node in nodes}
    assert by_no[1]["status"] == "已完成"
    assert by_no[1]["plan_date"] is None
    assert by_no[1]["actual_date"] == "2026-12-01"
    assert by_no[4] == {
        "node_no": 4,
        "name": "设计需求文档",
        "phase": "EVT",
        "owner_role": "产品经理",
        "owner_name": "",
        "owner_account_id": None,
        "updated_by": None,
        "status": "进行中",
        "plan_start_date": None,
        "plan_date": "2026-12-20",
        "actual_start_date": None,
        "actual_date": None,
        "node_progress": None,
        "material_url": None,
        "reviewer_account_id": None,
        "reviewer_name": None,
        "attachments": [],
    }
    assert by_no[21]["status"] == "不适用"

    status_logs = body["status_logs"]
    assert [(log["old_status"], log["new_status"]) for log in status_logs] == [
        ("暂停中", "进行中"),
        ("进行中", "暂停中"),
        ("后续工作", "进行中"),
    ]
    assert [log["id"] for log in status_logs] == sorted(
        [log["id"] for log in status_logs], reverse=True
    )
    for log in status_logs:
        assert set(log) == {"id", "old_status", "new_status", "operator", "created_at"}
        assert log["operator"] == "admin"
    assert status_logs[0]["created_at"] == "2026-12-16T10:00:00"
    assert status_logs[2]["created_at"] == "2026-12-15T10:00:00"


def test_detail_missing_project_404(ready_client):
    resp = ready_client.get("/api/projects/99999")
    assert resp.status_code == 404
    assert resp.json() == {"detail": "project_not_found"}


def test_detail_and_patch_require_login_and_changed_password(
    app, initial_password, seed_project
):
    project_id = seed_project(project_no="DEMO-A1")
    anon = TestClient(app)
    resp = anon.get(f"/api/projects/{project_id}")
    assert resp.status_code == 401
    assert resp.json() == {"detail": "not_authenticated"}
    resp = anon.patch(f"/api/projects/{project_id}", json={"name": "新名称"})
    assert resp.status_code == 401
    assert resp.json() == {"detail": "not_authenticated"}

    client = TestClient(app)
    login = client.post(
        "/api/auth/login", json={"username": "admin", "password": initial_password}
    )
    assert login.status_code == 200
    resp = client.get(f"/api/projects/{project_id}")
    assert resp.status_code == 403
    assert resp.json() == {"detail": "password_change_required"}
    resp = client.patch(f"/api/projects/{project_id}", json={"name": "新名称"})
    assert resp.status_code == 403
    assert resp.json() == {"detail": "password_change_required"}


def test_patch_each_field_reflects_in_list_and_detail(ready_client, seed_project):
    project_id = seed_project(
        project_no="DEMO-U1",
        model="M-1",
        name="旧名称",
        owner="张三",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
    )
    steps = [
        ({"name": "  新名称  "}, "name", "新名称"),
        ({"owner": "  李四 "}, "owner", "李四"),
        ({"status": "暂停中"}, "status", "暂停中"),
        ({"plan_finish_date": "2026-12-31"}, "plan_finish_date", "2026-12-31"),
        ({"risk_note": "等待物料"}, "risk_note", "等待物料"),
        ({"next_follow_up": "2026-12-25"}, "next_follow_up", "2026-12-25"),
    ]
    for body, field, expected in steps:
        resp = ready_client.patch(f"/api/projects/{project_id}", json=body)
        assert resp.status_code == 200, resp.text
        assert resp.json()["project"][field] == expected

    ignored = ready_client.patch(
        f"/api/projects/{project_id}", json={"actual_finish_date": "2026-12-30"}
    )
    assert ignored.status_code == 200, ignored.text
    assert ignored.json()["project"]["actual_finish_date"] is None

    detail = ready_client.get(f"/api/projects/{project_id}").json()
    assert detail["project"]["name"] == "新名称"
    assert detail["project"]["owner"] == "李四"
    assert detail["project"]["status"] == "暂停中"
    assert detail["project"]["plan_finish_date"] == "2026-12-31"
    assert detail["project"]["actual_finish_date"] is None
    assert detail["project"]["risk_note"] == "等待物料"
    assert detail["project"]["next_follow_up"] == "2026-12-25"
    assert len(detail["status_logs"]) == 1
    assert detail["status_logs"][0]["old_status"] == "进行中"
    assert detail["status_logs"][0]["new_status"] == "暂停中"
    assert detail["status_logs"][0]["operator"] == "admin"

    items = ready_client.get("/api/projects").json()["items"]
    row = next(item for item in items if item["id"] == project_id)
    assert row == detail["project"]


def test_patch_owner_blank_and_nullable_fields(ready_client, seed_project):
    project_id = seed_project(
        owner="张三",
        risk_note="旧风险",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
        next_follow_up=date(2026, 12, 21),
    )
    resp = ready_client.patch(
        f"/api/projects/{project_id}",
        json={
            "owner": "   ",
            "risk_note": None,
            "next_follow_up": None,
        },
    )
    assert resp.status_code == 200
    project = resp.json()["project"]
    assert project["owner"] == "—"
    assert project["risk_note"] is None
    assert project["plan_finish_date"] == "2026-12-20"
    assert project["next_follow_up"] is None

    resp = ready_client.patch(f"/api/projects/{project_id}", json={"owner": None})
    assert resp.status_code == 200
    assert resp.json()["project"]["owner"] == "—"


def test_patch_status_with_other_fields_writes_single_log(ready_client, seed_project):
    project_id = seed_project(
        project_no="DEMO-L1",
        status="进行中",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
    )
    resp = ready_client.patch(
        f"/api/projects/{project_id}",
        json={
            "status": "后续工作",
            "risk_note": "备注",
            "plan_finish_date": "2026-12-31",
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["project"]["status"] == "后续工作"
    assert body["project"]["risk_note"] == "备注"
    assert body["project"]["plan_finish_date"] == "2026-12-31"
    assert len(body["status_logs"]) == 1
    log = body["status_logs"][0]
    assert (log["old_status"], log["new_status"], log["operator"]) == (
        "进行中",
        "后续工作",
        "admin",
    )


def test_patch_same_status_no_new_log_and_no_change_no_updated_at(
    ready_client, seed_project
):
    project_id = seed_project(
        project_no="DEMO-N1",
        status="进行中",
        name="示例名",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
    )
    resp = ready_client.patch(f"/api/projects/{project_id}", json={"status": "进行中"})
    assert resp.status_code == 200
    assert resp.json()["status_logs"] == []
    before = resp.json()["project"]

    resp = ready_client.patch(f"/api/projects/{project_id}", json={"name": "示例名"})
    assert resp.status_code == 200
    assert resp.json()["project"] == before
    assert resp.json()["status_logs"] == []

    resp = ready_client.patch(f"/api/projects/{project_id}", json={"status": "暂停中"})
    assert resp.status_code == 200
    assert len(resp.json()["status_logs"]) == 1
    resp = ready_client.patch(f"/api/projects/{project_id}", json={"status": "暂停中"})
    assert resp.status_code == 200
    assert len(resp.json()["status_logs"]) == 1


def test_patch_stop_requires_confirm_and_is_terminal(ready_client, seed_project):
    project_id = seed_project(
        project_no="DEMO-S1",
        status="进行中",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
    )
    before = ready_client.get(f"/api/projects/{project_id}").json()

    resp = ready_client.patch(f"/api/projects/{project_id}", json={"status": "停止"})
    assert resp.status_code == 422
    assert resp.json() == {"detail": "confirm_required"}
    resp = ready_client.patch(
        f"/api/projects/{project_id}",
        params={"confirm": "false"},
        json={"status": "停止"},
    )
    assert resp.status_code == 422
    assert resp.json() == {"detail": "confirm_required"}
    assert ready_client.get(f"/api/projects/{project_id}").json() == before

    resp = ready_client.patch(
        f"/api/projects/{project_id}",
        params={"confirm": "true"},
        json={"status": "停止", "name": "停止项目"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["project"]["status"] == "停止"
    assert body["project"]["name"] == "停止项目"
    assert len(body["status_logs"]) == 1
    log = body["status_logs"][0]
    assert (log["old_status"], log["new_status"], log["operator"]) == (
        "进行中",
        "停止",
        "admin",
    )
    stopped = ready_client.get(f"/api/projects/{project_id}").json()

    for payload in (
        {"name": "再改"},
        {"status": "进行中"},
        {"risk_note": "x"},
        {"status": "停止"},
    ):
        resp = ready_client.patch(
            f"/api/projects/{project_id}",
            params={"confirm": "true"},
            json=payload,
        )
        assert resp.status_code == 409
        assert resp.json() == {"detail": "project_stopped"}
        assert ready_client.get(f"/api/projects/{project_id}").json() == stopped


def test_patch_reopen_completed_and_other_status_transitions(ready_client, seed_project):
    project_id = seed_project(
        project_no="DEMO-R1",
        status="已完成",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
    )
    resp = ready_client.patch(f"/api/projects/{project_id}", json={"status": "进行中"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["project"]["status"] == "进行中"
    assert len(body["status_logs"]) == 1
    assert body["status_logs"][0]["old_status"] == "已完成"
    assert body["status_logs"][0]["new_status"] == "进行中"
    assert body["status_logs"][0]["operator"] == "admin"

    resp = ready_client.patch(f"/api/projects/{project_id}", json={"status": "后续工作"})
    assert resp.status_code == 200
    assert resp.json()["project"]["status"] == "后续工作"
    assert len(resp.json()["status_logs"]) == 2
    assert resp.json()["status_logs"][0]["new_status"] == "后续工作"


@pytest.mark.parametrize(
    "body",
    [
        {"project_no": "NEW"},
        {"model": "NEW"},
        {"unknown": 1},
        {"name": ""},
        {"name": "   "},
        {"name": None},
        {"status": "取消"},
        {"status": None},
        {"status": ""},
        {"plan_finish_date": "2026-02-30"},
        {"plan_finish_date": "not-a-date"},
        {"actual_finish_date": "2026-13-01"},
        {"next_follow_up": "2026-02-30"},
    ],
)
def test_patch_validation_rejects(ready_client, seed_project, body):
    project_id = seed_project(project_no="DEMO-V1", name="原名")
    before = ready_client.get(f"/api/projects/{project_id}").json()
    resp = ready_client.patch(f"/api/projects/{project_id}", json=body)
    assert resp.status_code == 422, resp.text
    assert ready_client.get(f"/api/projects/{project_id}").json() == before


def test_patch_missing_project_404(ready_client):
    resp = ready_client.patch("/api/projects/99999", json={"name": "新名称"})
    assert resp.status_code == 404
    assert resp.json() == {"detail": "project_not_found"}


def test_patch_plan_finish_before_start_422_specific_message(ready_client, seed_project):
    project_id = seed_project(
        project_no="DEMO-PR1",
        plan_start_date=date(2026, 12, 20),
        plan_finish_date=date(2026, 12, 25),
    )
    before = ready_client.get(f"/api/projects/{project_id}").json()
    expected = "计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）"

    both = ready_client.patch(
        f"/api/projects/{project_id}",
        json={"plan_start_date": "2026-12-20", "plan_finish_date": "2026-12-18"},
    )
    assert both.status_code == 422
    assert any(expected in str(item.get("msg", "")) for item in both.json()["detail"])

    only_finish = ready_client.patch(
        f"/api/projects/{project_id}", json={"plan_finish_date": "2026-12-18"}
    )
    assert only_finish.status_code == 422
    assert only_finish.json() == {"detail": expected}

    only_start = ready_client.patch(
        f"/api/projects/{project_id}", json={"plan_start_date": "2026-12-26"}
    )
    assert only_start.status_code == 422
    assert only_start.json() == {
        "detail": "计划完成日不能早于计划开始日（当前：开始 2026-12-26、完成 2026-12-25）"
    }
    assert ready_client.get(f"/api/projects/{project_id}").json() == before


def test_patch_plan_dates_equal_ordered_and_required(ready_client, seed_project):
    project_id = seed_project(
        project_no="DEMO-PR2",
        plan_start_date=date(2026, 12, 20),
        plan_finish_date=date(2026, 12, 25),
    )
    equal = ready_client.patch(
        f"/api/projects/{project_id}",
        json={"plan_start_date": "2026-12-20", "plan_finish_date": "2026-12-20"},
    )
    assert equal.status_code == 200, equal.text
    assert equal.json()["project"]["plan_finish_date"] == "2026-12-20"
    before = ready_client.get(f"/api/projects/{project_id}").json()

    cleared_start = ready_client.patch(
        f"/api/projects/{project_id}", json={"plan_start_date": None}
    )
    assert cleared_start.status_code == 422
    assert cleared_start.json() == {"detail": "计划开始日不能为空"}

    cleared_finish = ready_client.patch(
        f"/api/projects/{project_id}", json={"plan_finish_date": None}
    )
    assert cleared_finish.status_code == 422
    assert cleared_finish.json() == {"detail": "计划完成日不能为空"}

    earlier_finish = ready_client.patch(
        f"/api/projects/{project_id}", json={"plan_finish_date": "2026-12-01"}
    )
    assert earlier_finish.status_code == 422
    assert earlier_finish.json() == {
        "detail": "计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-01）"
    }
    assert ready_client.get(f"/api/projects/{project_id}").json() == before


def _node_by_no(client, project_id, node_no):
    detail = client.get(f"/api/projects/{project_id}").json()
    return next(node for node in detail["nodes"] if node["node_no"] == node_no)


def test_patch_node_owner_trims_and_updates_only_target(ready_client, seed_project):
    project_id = seed_project(
        project_no="DEMO-O1",
        model="M-1",
        status="进行中",
        nodes={
            7: {
                "owner_name": "旧名",
                "status": "进行中",
                "plan_date": date(2026, 12, 20),
            }
        },
    )
    before = ready_client.get(f"/api/projects/{project_id}").json()
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"owner_name": " 张三 "}
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body == {
        "node_no": 7,
        "name": "设计图纸",
        "phase": "EVT",
        "owner_role": "结构工程师",
        "owner_name": "张三",
        "owner_account_id": None,
        "updated_by": "admin",
        "status": "进行中",
        "plan_start_date": None,
        "plan_date": "2026-12-20",
        "actual_start_date": None,
        "actual_date": None,
        "node_progress": None,
        "material_url": None,
        "reviewer_account_id": None,
        "reviewer_name": None,
        "attachments": [],
    }
    after = ready_client.get(f"/api/projects/{project_id}").json()
    assert after["project"] == before["project"]
    assert after["status_logs"] == before["status_logs"]
    assert [n for n in after["nodes"] if n["node_no"] != 7] == [
        n for n in before["nodes"] if n["node_no"] != 7
    ]
    assert _node_by_no(ready_client, project_id, 7) == body


def test_patch_node_owner_same_role_nodes_independent(ready_client, seed_project):
    project_id = seed_project(project_no="DEMO-O2", model="M-1")
    for node_no, owner_name in ((7, "张三"), (8, "李四")):
        resp = ready_client.patch(
            f"/api/projects/{project_id}/nodes/{node_no}",
            json={"owner_name": owner_name},
        )
        assert resp.status_code == 200, resp.text
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    by_no = {node["node_no"]: node for node in detail["nodes"]}
    assert by_no[7]["owner_role"] == "结构工程师"
    assert by_no[8]["owner_role"] == "结构工程师"
    assert by_no[7]["owner_name"] == "张三"
    assert by_no[8]["owner_name"] == "李四"

    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"owner_name": "王五"}
    )
    assert resp.status_code == 200
    assert _node_by_no(ready_client, project_id, 7)["owner_name"] == "王五"
    assert _node_by_no(ready_client, project_id, 8)["owner_name"] == "李四"


@pytest.mark.parametrize("value", ["", "   ", None])
def test_patch_node_owner_clears(ready_client, seed_project, value):
    project_id = seed_project(
        project_no="DEMO-O3", model="M-1", nodes={7: {"owner_name": "张三"}}
    )
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"owner_name": value}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["owner_name"] == ""
    assert _node_by_no(ready_client, project_id, 7)["owner_name"] == ""


def test_patch_node_owner_accepts_64_chars(ready_client, seed_project):
    project_id = seed_project(project_no="DEMO-O4", model="M-1")
    name = "人" * 64
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/1", json={"owner_name": name}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["owner_name"] == name


@pytest.mark.parametrize(
    "body",
    [
        {"owner_name": "人" * 65},
        {"owner_name": " " + "人" * 65 + " "},
        {},
        {"owner_name": "张三", "extra": 1},
        {"owner_name": 123},
        {"plan_start_date": "not-a-date"},
        {"plan_start_date": "2026-13-01"},
        {"owner_name": "张三", "plan_start_date": "2026/12/20"},
    ],
)
def test_patch_node_owner_validation_rejects(ready_client, seed_project, body):
    project_id = seed_project(
        project_no="DEMO-O5", model="M-1", nodes={7: {"owner_name": "原值"}}
    )
    before = ready_client.get(f"/api/projects/{project_id}").json()
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json=body
    )
    assert resp.status_code == 422, resp.text
    assert ready_client.get(f"/api/projects/{project_id}").json() == before


def test_patch_node_owner_missing_project_or_node_404(ready_client, seed_project):
    resp = ready_client.patch("/api/projects/99999/nodes/1", json={"owner_name": "张三"})
    assert resp.status_code == 404
    assert resp.json() == {"detail": "project_not_found"}

    project_id = seed_project(project_no="DEMO-O6", model="M-1")
    for node_no in (0, 29, 99):
        resp = ready_client.patch(
            f"/api/projects/{project_id}/nodes/{node_no}", json={"owner_name": "张三"}
        )
        assert resp.status_code == 404
        assert resp.json() == {"detail": "node_not_found"}


def test_patch_node_owner_stopped_rejected_completed_allowed(ready_client, seed_project):
    stopped_id = seed_project(
        project_no="DEMO-O7",
        model="M-1",
        status="停止",
        nodes={7: {"owner_name": "原值"}},
    )
    before = ready_client.get(f"/api/projects/{stopped_id}").json()
    resp = ready_client.patch(
        f"/api/projects/{stopped_id}/nodes/7", json={"owner_name": "张三"}
    )
    assert resp.status_code == 409
    assert resp.json() == {"detail": "project_stopped"}
    assert ready_client.get(f"/api/projects/{stopped_id}").json() == before

    completed_id = seed_project(project_no="DEMO-O8", model="M-1", status="已完成")
    resp = ready_client.patch(
        f"/api/projects/{completed_id}/nodes/7", json={"owner_name": "张三"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["owner_name"] == "张三"


def test_patch_node_owner_requires_login_and_changed_password(
    app, initial_password, seed_project
):
    project_id = seed_project(project_no="DEMO-O9", model="M-1")
    anon = TestClient(app)
    resp = anon.patch(
        f"/api/projects/{project_id}/nodes/7", json={"owner_name": "张三"}
    )
    assert resp.status_code == 401
    assert resp.json() == {"detail": "not_authenticated"}

    client = TestClient(app)
    login = client.post(
        "/api/auth/login", json={"username": "admin", "password": initial_password}
    )
    assert login.status_code == 200
    resp = client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"owner_name": "张三"}
    )
    assert resp.status_code == 403
    assert resp.json() == {"detail": "password_change_required"}


def test_list_and_detail_include_plan_start_date(ready_client, seed_project):
    project_id = seed_project(
        project_no="DEMO-PS1",
        model="M-1",
        plan_start_date=date(2026, 12, 1),
        nodes={
            7: {"plan_start_date": date(2026, 12, 5)},
            8: {"plan_start_date": None},
        },
    )
    row = ready_client.get("/api/projects").json()["items"][0]
    assert row["plan_start_date"] == "2026-12-01"
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    assert detail["project"]["plan_start_date"] == "2026-12-01"
    by_no = {node["node_no"]: node for node in detail["nodes"]}
    assert by_no[7]["plan_start_date"] == "2026-12-05"
    assert by_no[8]["plan_start_date"] is None
    assert by_no[1]["plan_start_date"] is None

    seed_project(project_no="DEMO-PS2", model="M-2")
    items = {item["project_no"]: item for item in ready_client.get("/api/projects").json()["items"]}
    assert items["DEMO-PS2"]["plan_start_date"] is None


def test_patch_project_plan_start_date_set_change_and_reject_clear(
    ready_client, seed_project
):
    project_id = seed_project(
        project_no="DEMO-PS3",
        model="M-1",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
    )
    resp = ready_client.patch(
        f"/api/projects/{project_id}", json={"plan_start_date": "2026-12-02"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["project"]["plan_start_date"] == "2026-12-02"
    assert resp.json()["status_logs"] == []

    resp = ready_client.patch(f"/api/projects/{project_id}", json={"risk_note": "备注"})
    assert resp.status_code == 200
    assert resp.json()["project"]["plan_start_date"] == "2026-12-02"

    resp = ready_client.patch(
        f"/api/projects/{project_id}", json={"plan_start_date": None}
    )
    assert resp.status_code == 422
    assert resp.json() == {"detail": "计划开始日不能为空"}
    assert (
        ready_client.get(f"/api/projects/{project_id}").json()["project"]["plan_start_date"]
        == "2026-12-02"
    )


def test_patch_project_plan_start_date_invalid_and_stopped(ready_client, seed_project):
    project_id = seed_project(project_no="DEMO-PS4", model="M-1")
    resp = ready_client.patch(
        f"/api/projects/{project_id}", json={"plan_start_date": "2026-13-01"}
    )
    assert resp.status_code == 422
    stopped_id = seed_project(project_no="DEMO-PS5", model="M-1", status="停止")
    resp = ready_client.patch(
        f"/api/projects/{stopped_id}", json={"plan_start_date": "2026-12-01"}
    )
    assert resp.status_code == 409
    assert resp.json() == {"detail": "project_stopped"}


def test_patch_node_plan_start_date_set_change_clear(ready_client, seed_project):
    project_id = seed_project(
        project_no="DEMO-PS6", model="M-1", nodes={7: {"owner_name": "原值"}}
    )
    before = ready_client.get(f"/api/projects/{project_id}").json()

    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"plan_start_date": "2026-12-05"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["plan_start_date"] == "2026-12-05"
    assert resp.json()["owner_name"] == "原值"
    assert _node_by_no(ready_client, project_id, 7)["plan_start_date"] == "2026-12-05"

    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"plan_start_date": "2026-12-08"}
    )
    assert resp.status_code == 200
    assert resp.json()["plan_start_date"] == "2026-12-08"

    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"plan_start_date": None}
    )
    assert resp.status_code == 200
    assert resp.json()["plan_start_date"] is None
    assert resp.json()["owner_name"] == "原值"
    after = ready_client.get(f"/api/projects/{project_id}").json()
    assert after["project"] == before["project"]
    assert after["status_logs"] == before["status_logs"]


def test_patch_node_both_fields(ready_client, seed_project):
    project_id = seed_project(
        project_no="DEMO-PS7",
        model="M-1",
        nodes={7: {"owner_name": "旧名", "plan_start_date": date(2026, 12, 1)}},
    )
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7",
        json={"owner_name": " 新名 ", "plan_start_date": "2026-12-03"},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["owner_name"] == "新名"
    assert body["plan_start_date"] == "2026-12-03"

    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7",
        json={"owner_name": None, "plan_start_date": None},
    )
    assert resp.status_code == 200
    assert resp.json()["owner_name"] == ""
    assert resp.json()["plan_start_date"] is None


def test_patch_node_plan_start_date_404_and_stopped(ready_client, seed_project):
    resp = ready_client.patch(
        "/api/projects/99999/nodes/1", json={"plan_start_date": "2026-12-01"}
    )
    assert resp.status_code == 404
    assert resp.json() == {"detail": "project_not_found"}

    project_id = seed_project(project_no="DEMO-PS8", model="M-1")
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/99", json={"plan_start_date": "2026-12-01"}
    )
    assert resp.status_code == 404
    assert resp.json() == {"detail": "node_not_found"}

    stopped_id = seed_project(project_no="DEMO-PS9", model="M-1", status="停止")
    resp = ready_client.patch(
        f"/api/projects/{stopped_id}/nodes/7", json={"plan_start_date": "2026-12-01"}
    )
    assert resp.status_code == 409
    assert resp.json() == {"detail": "project_stopped"}


def test_detail_node_progress_default_null_and_integer(ready_client, seed_project):
    project_id = seed_project(
        project_no="DEMO-NP1",
        model="M-1",
        nodes={7: {"node_progress": 45}, 8: {"node_progress": 0}, 9: {"node_progress": 100}},
    )
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    by_no = {node["node_no"]: node for node in detail["nodes"]}
    assert by_no[7]["node_progress"] == 45
    assert by_no[8]["node_progress"] == 0
    assert by_no[9]["node_progress"] == 100
    assert by_no[1]["node_progress"] is None


@pytest.mark.parametrize("value", [0, 1, 50, 100])
def test_patch_node_progress_set_and_persist(ready_client, seed_project, value):
    project_id = seed_project(
        project_no="DEMO-NP2", model="M-1", nodes={7: {"owner_name": "原值"}}
    )
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"node_progress": value}
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["node_progress"] == value
    assert body["owner_name"] == "原值"
    assert _node_by_no(ready_client, project_id, 7)["node_progress"] == value


def test_patch_node_progress_clear_and_combined_fields(ready_client, seed_project):
    project_id = seed_project(
        project_no="DEMO-NP3",
        model="M-1",
        nodes={7: {"owner_name": "旧名", "node_progress": 30}},
    )
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7",
        json={"owner_name": " 新名 ", "plan_start_date": "2026-12-03", "node_progress": 80},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["owner_name"] == "新名"
    assert resp.json()["plan_start_date"] == "2026-12-03"
    assert resp.json()["node_progress"] == 80

    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"node_progress": None}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["node_progress"] is None
    assert _node_by_no(ready_client, project_id, 7)["node_progress"] is None


@pytest.mark.parametrize("value", [-1, 101, 1.5, "50", True, False, "abc"])
def test_patch_node_progress_invalid_rejected(ready_client, seed_project, value):
    project_id = seed_project(
        project_no="DEMO-NP4", model="M-1", nodes={7: {"node_progress": 30}}
    )
    before = ready_client.get(f"/api/projects/{project_id}").json()
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"node_progress": value}
    )
    assert resp.status_code == 422, resp.text
    messages = [item["msg"] for item in resp.json()["detail"]]
    assert any("节点进度需为 0–100 的整数" in msg for msg in messages), messages
    assert ready_client.get(f"/api/projects/{project_id}").json() == before


def test_patch_node_progress_stopped_rejected_completed_allowed(
    ready_client, seed_project
):
    stopped_id = seed_project(
        project_no="DEMO-NP5", model="M-1", status="停止", nodes={7: {"node_progress": 30}}
    )
    resp = ready_client.patch(
        f"/api/projects/{stopped_id}/nodes/7", json={"node_progress": 50}
    )
    assert resp.status_code == 409
    assert resp.json() == {"detail": "project_stopped"}
    assert _node_by_no(ready_client, stopped_id, 7)["node_progress"] == 30

    completed_id = seed_project(project_no="DEMO-NP6", model="M-1", status="已完成")
    resp = ready_client.patch(
        f"/api/projects/{completed_id}/nodes/7", json={"node_progress": 50}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["node_progress"] == 50


def test_progress_pct_independent_of_project_status(ready_client, seed_project):
    done_id = seed_project(
        project_no="STA-1",
        model="M-1",
        status="已完成",
        nodes={
            1: {"status": "已完成"},
            2: {"status": "已完成"},
            3: {"status": "已完成"},
            4: {"status": "进行中", "node_progress": 50},
        },
    )
    stopped_id = seed_project(
        project_no="STA-2",
        model="M-1",
        status="停止",
        nodes={
            1: {"status": "已完成"},
            2: {"status": "已完成"},
            3: {"status": "已完成"},
        },
    )
    open_id = seed_project(
        project_no="STA-3", model="M-1", status="进行中", node_status="已完成"
    )

    done = ready_client.get(f"/api/projects/{done_id}").json()["project"]
    assert done["status"] == "已完成"
    # 立项 100%、EVT 50/17、DVT 0 → (10×100+50×50/17)/100 = 11.47 → 11 < 100
    assert done["progress_pct"] == 11

    stopped = ready_client.get(f"/api/projects/{stopped_id}").json()["project"]
    assert stopped["status"] == "停止"
    # 立项 100%、EVT/DVT 0 → 10
    assert stopped["progress_pct"] == 10

    open_project = ready_client.get(f"/api/projects/{open_id}").json()["project"]
    assert open_project["progress_pct"] == 100
    assert open_project["status"] == "进行中"
