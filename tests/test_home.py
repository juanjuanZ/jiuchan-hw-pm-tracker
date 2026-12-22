from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.nodes import NODE_TEMPLATE

TODAY = date(2026, 12, 18)
NODE_NAME = {template.node_no: template.name for template in NODE_TEMPLATE}


@pytest.fixture
def fixed_today(monkeypatch):
    monkeypatch.setattr("app.services.metrics.today_shanghai", lambda: TODAY)
    return TODAY


def _day(offset: int) -> str:
    return (TODAY + timedelta(days=offset)).isoformat()


def _seed_home_dataset(seed_project):
    seed_project(
        project_no="P-001",
        status="进行中",
        owner="张三",
        node_status="不适用",
        nodes={
            1: {"status": "已完成", "plan_date": TODAY - timedelta(days=10)},
            2: {
                "status": "进行中",
                "plan_date": TODAY - timedelta(days=2),
                "owner_name": "李工",
            },
            3: {"status": "未开始", "plan_date": TODAY},
            4: {"status": "未开始", "plan_date": TODAY + timedelta(days=6)},
            5: {"status": "未开始", "plan_date": TODAY + timedelta(days=7)},
            6: {"status": "不适用", "plan_date": TODAY - timedelta(days=5)},
            7: {"status": "已完成", "plan_date": TODAY - timedelta(days=5)},
        },
    )
    seed_project(
        project_no="P-002",
        status="暂停中",
        owner="",
        node_status="不适用",
        nodes={
            1: {"status": "已完成"},
            2: {"status": "未开始", "plan_date": TODAY + timedelta(days=1)},
            3: {"status": "已完成", "plan_date": TODAY - timedelta(days=5)},
        },
    )
    seed_project(project_no="P-003", status="已完成", node_status="已完成")
    seed_project(
        project_no="P-004",
        status="停止",
        node_status="不适用",
        nodes={1: {"status": "未开始", "plan_date": TODAY - timedelta(days=2)}},
    )
    seed_project(
        project_no="P-005",
        status="后续工作",
        node_status="不适用",
        nodes={1: {"status": "未开始", "plan_date": TODAY}},
    )


def test_overview_requires_auth(app):
    resp = TestClient(app).get("/api/home/overview")
    assert resp.status_code == 401


def test_home_overview_aggregates_kpis_calendar_week_and_projects(
    ready_client, seed_project, fixed_today
):
    _seed_home_dataset(seed_project)

    resp = ready_client.get("/api/home/overview")
    assert resp.status_code == 200
    body = resp.json()

    assert body["today"] == "2026-12-18"
    assert body["kpis"] == {
        "running_projects": 2,
        "lagging_projects": 1,
        "due_soon_nodes": 3,
        "overdue_nodes": 1,
        "focus_projects": 1,
        "focus_lagging": 1,
        "focus_overdue": 1,
        "completion_rate": 44,
        "done_projects": 1,
        "total_projects": 5,
    }

    calendar = body["calendar"]
    assert set(calendar) == {
        _day(-10),
        _day(-5),
        _day(-2),
        _day(0),
        _day(1),
        _day(6),
        _day(7),
    }
    assert calendar[_day(-10)]["count"] == 1
    assert calendar[_day(-10)]["overdue"] == 0
    assert calendar[_day(-10)]["items"][0]["overdue_days"] == 0

    # 不适用节点（P-001 node 6，同为 _day(-5)）不计入 count/overdue/items。
    same_day = calendar[_day(-5)]
    assert same_day["count"] == 2
    assert same_day["overdue"] == 0
    assert [(i["project_no"], i["node_no"]) for i in same_day["items"]] == [
        ("P-001", 7),
        ("P-002", 3),
    ]
    assert all(i["overdue_days"] == 0 for i in same_day["items"])
    assert all(i["status"] != "不适用" for i in same_day["items"])

    overdue_day = calendar[_day(-2)]
    assert overdue_day["count"] == 1
    assert overdue_day["overdue"] == 1
    assert overdue_day["items"] == [
        {
            "project_id": overdue_day["items"][0]["project_id"],
            "project_no": "P-001",
            "project_name": "示例项目P-001",
            "node_no": 2,
            "node_name": NODE_NAME[2],
            "node_owner": "李工",
            "node_owner_role": "研发经理",
            "status": "进行中",
            "overdue_days": 2,
        }
    ]

    week_due = body["week_due"]
    assert [(i["project_no"], i["node_no"]) for i in week_due] == [
        ("P-001", 2),
        ("P-001", 3),
        ("P-002", 2),
        ("P-001", 4),
    ]
    assert [i["plan_date"] for i in week_due] == [
        _day(-2),
        _day(0),
        _day(1),
        _day(6),
    ]
    assert [i["overdue_days"] for i in week_due] == [2, 0, 0, 0]
    assert week_due[0]["node_owner"] == "李工"
    assert week_due[0]["node_owner_role"] == "研发经理"
    assert week_due[2]["node_owner"] == ""
    assert week_due[2]["node_owner_role"] == "研发经理"

    projects = body["projects"]
    assert [p["project_no"] for p in projects] == ["P-001", "P-002"]
    first, second = projects
    assert first["status"] == "进行中"
    assert first["risk"] is True
    assert first["progress_pct"] == 33
    assert first["owner"] == "张三"
    assert first["owner_role"] == "产品经理"
    assert first["next_node"] == {
        "node_no": 2,
        "node_name": NODE_NAME[2],
        "plan_date": _day(-2),
        "overdue": True,
    }
    assert second["status"] == "暂停中"
    assert second["risk"] is False
    assert second["progress_pct"] == 67
    assert second["owner"] == "—"
    assert second["owner_role"] == "产品经理"
    assert second["next_node"] == {
        "node_no": 2,
        "node_name": NODE_NAME[2],
        "plan_date": _day(1),
        "overdue": False,
    }


def test_home_overview_empty_denominator_and_null_next_node(
    ready_client, seed_project, fixed_today
):
    seed_project(
        project_no="P-010",
        status="进行中",
        node_status="不适用",
    )

    body = ready_client.get("/api/home/overview").json()

    assert body["kpis"]["completion_rate"] is None
    assert body["kpis"]["total_projects"] == 1
    assert body["calendar"] == {}
    assert body["week_due"] == []
    assert body["projects"] == [
        {
            "project_id": body["projects"][0]["project_id"],
            "project_no": "P-010",
            "project_name": "示例项目P-010",
            "status": "进行中",
            "risk": False,
            "progress_pct": None,
            "owner": "张三",
            "owner_role": "产品经理",
            "next_node": None,
        }
    ]


def test_home_overview_project_sort_risk_then_next_plan_then_no(
    ready_client, seed_project, fixed_today
):
    seed_project(
        project_no="P-020",
        status="进行中",
        node_status="不适用",
        nodes={1: {"status": "未开始", "plan_date": TODAY + timedelta(days=2)}},
    )
    seed_project(
        project_no="P-021",
        status="进行中",
        node_status="不适用",
    )
    seed_project(
        project_no="P-022",
        status="进行中",
        node_status="不适用",
        nodes={1: {"status": "进行中", "plan_date": TODAY - timedelta(days=1)}},
    )

    body = ready_client.get("/api/home/overview").json()
    assert [p["project_no"] for p in body["projects"]] == [
        "P-022",
        "P-020",
        "P-021",
    ]
    assert body["projects"][0]["risk"] is True
    assert body["projects"][1]["risk"] is False
    assert body["projects"][1]["next_node"]["overdue"] is False
    assert body["projects"][2]["next_node"] is None


def test_home_overview_completion_rate_half_up_boundary(
    ready_client, seed_project, fixed_today
):
    nodes = {1: {"status": "已完成"}}
    for node_no in range(2, 9):
        nodes[node_no] = {"status": "未开始"}
    seed_project(
        project_no="P-030",
        status="进行中",
        node_status="不适用",
        nodes=nodes,
    )

    body = ready_client.get("/api/home/overview").json()
    # 1/8 = 12.5%，half-up 应为 13（Python round 会得 12）。
    assert body["kpis"]["completion_rate"] == 13


def test_home_overview_progress_uses_node_progress_and_matches_list(
    ready_client, seed_project, fixed_today
):
    seed_project(
        project_no="P-040",
        status="进行中",
        node_status="不适用",
        nodes={
            1: {"status": "进行中", "node_progress": 99},
            2: {"status": "进行中", "node_progress": 30},
        },
    )

    body = ready_client.get("/api/home/overview").json()
    row = ready_client.get("/api/projects").json()["items"][0]
    # 仅立项 2 节点适用：(99+30)/2 = 64.5 → 65，首页与列表同源同数。
    assert body["projects"][0]["progress_pct"] == 65
    assert row["progress_pct"] == 65
    assert body["kpis"]["completion_rate"] == 65


def test_home_overview_node_average_differs_from_project_progress(
    ready_client, seed_project, fixed_today
):
    seed_project(
        project_no="P-041",
        status="进行中",
        nodes={
            1: {"status": "进行中", "node_progress": 99},
            2: {"status": "进行中", "node_progress": 30},
        },
    )

    body = ready_client.get("/api/home/overview").json()
    # 项目进度：立项 43×10% = 4.3 → 4；节点平均进度：(99+30)/28 = 4.607 → 5
    assert body["projects"][0]["progress_pct"] == 4
    assert body["kpis"]["completion_rate"] == 5
    assert body["kpis"]["done_projects"] == 0
    assert body["kpis"]["total_projects"] == 1
