import csv
import io
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from app.services import projects as project_service
from app.services import reports as report_service

TODAY = date(2026, 12, 17)
YESTERDAY = TODAY - timedelta(days=1)
FIXED_NOW = datetime(2026, 12, 17, 9, 30, 5, tzinfo=timezone(timedelta(hours=8)))

HEADERS = [
    "项目编号",
    "项目名称",
    "型号",
    "项目状态",
    "当前阶段",
    "项目负责人",
    "计划完成日",
    "实际完成日",
    "进度%",
    "滞后节点数",
    "风险备注",
    "下次跟进",
]


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(project_service, "today_shanghai", lambda: TODAY)
    monkeypatch.setattr(report_service, "now_shanghai", lambda: FIXED_NOW)


def _done_range(start, end):
    return {node_no: {"status": "已完成"} for node_no in range(start, end + 1)}


def _seed_scenario(seed_project):
    p1 = seed_project(
        project_no="R-01",
        model="M-1",
        name="示例项目一",
        owner="张三",
        status="进行中",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 10),
        risk_note="缺料",
        next_follow_up=date(2026, 12, 18),
        nodes={
            1: {"status": "未开始", "plan_date": YESTERDAY},
            2: {"status": "未开始", "plan_date": TODAY},
        },
    )
    p2 = seed_project(
        project_no="R-02",
        model="M-2",
        name="示例项目二",
        owner="李四",
        status="后续工作",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
        nodes={
            **_done_range(1, 3),
            4: {"status": "未开始", "plan_date": date(2026, 12, 20)},
        },
    )
    p3 = seed_project(
        project_no="R-03",
        model="M-3",
        name="示例项目三",
        owner="王五",
        status="暂停中",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 18),
        nodes={
            **_done_range(1, 20),
            21: {"status": "进行中", "plan_date": date(2026, 12, 20)},
        },
    )
    p4 = seed_project(
        project_no="R-04",
        model="M-4",
        name="示例项目四",
        owner="赵六",
        status="已完成",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 1),
        actual_finish_date=date(2026, 12, 1),
        nodes=_done_range(1, 28),
    )
    p5 = seed_project(
        project_no="R-05",
        model="M-5",
        name="示例项目五",
        owner="—",
        status="停止",
        plan_start_date=date(2026, 12, 1),
        node_status="不适用",
    )
    p6 = seed_project(
        project_no="R-06",
        model="M-6",
        name="示例项目六",
        owner="孙七",
        status="进行中",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=TODAY,
        nodes=_done_range(1, 3),
    )
    return {
        "p1": p1,
        "p2": p2,
        "p3": p3,
        "p4": p4,
        "p5": p5,
        "p6": p6,
    }


def _project_nos(items):
    return [item["project_no"] for item in items]


def test_summary_empty_db(ready_client):
    resp = ready_client.get("/api/report/summary")
    assert resp.status_code == 200
    assert resp.json() == {
        "stats": {
            "total": 0,
            "status_counts": {
                "进行中": 0,
                "后续工作": 0,
                "暂停中": 0,
                "已完成": 0,
                "停止": 0,
            },
            "running": 0,
            "lagging": 0,
            "due_soon": 0,
        },
        "items": [],
    }


def test_summary_stats_and_items_match_list(ready_client, seed_project):
    _seed_scenario(seed_project)
    resp = ready_client.get("/api/report/summary")
    assert resp.status_code == 200
    body = resp.json()
    list_items = ready_client.get("/api/projects").json()["items"]
    assert body["items"] == list_items
    assert _project_nos(body["items"]) == ["R-01", "R-04", "R-06", "R-03", "R-02", "R-05"]
    assert body["stats"] == {
        "total": 6,
        "status_counts": {
            "进行中": 2,
            "后续工作": 1,
            "暂停中": 1,
            "已完成": 1,
            "停止": 1,
        },
        "running": 3,
        "lagging": 1,
        "due_soon": 2,
    }
    rows = {item["project_no"]: item for item in body["items"]}
    assert rows["R-01"]["lagging_nodes"] == 1
    assert rows["R-01"]["is_overdue"] is True
    assert rows["R-01"]["is_due_soon"] is False
    assert rows["R-02"]["is_due_soon"] is True
    assert rows["R-05"]["progress_pct"] is None


@pytest.mark.parametrize(
    ("query", "expected_nos"),
    [
        ("filter=running", ["R-01", "R-06", "R-03"]),
        ("filter=lagging", ["R-01"]),
        ("filter=due_soon", ["R-01", "R-03"]),
        ("stage=立项", ["R-01"]),
        ("stage=EVT", ["R-06", "R-02"]),
        ("stage=DVT", ["R-03"]),
        ("status=已完成", ["R-04"]),
        ("status=停止", ["R-05"]),
        ("filter=running&stage=立项", ["R-01"]),
        ("filter=running&status=暂停中", ["R-03"]),
        ("filter=due_soon&stage=DVT", ["R-03"]),
    ],
)
def test_summary_filters_match_list(ready_client, seed_project, query, expected_nos):
    _seed_scenario(seed_project)
    resp = ready_client.get(f"/api/report/summary?{query}")
    assert resp.status_code == 200
    body = resp.json()
    expected_rows = ready_client.get(f"/api/projects?{query}").json()["items"]
    assert body["items"] == expected_rows
    assert _project_nos(body["items"]) == expected_nos
    stats = body["stats"]
    assert stats["total"] == len(body["items"])
    assert sum(stats["status_counts"].values()) == stats["total"]


def test_summary_stats_computed_from_filtered_results(ready_client, seed_project):
    _seed_scenario(seed_project)
    body = ready_client.get("/api/report/summary?status=停止").json()
    assert body["stats"] == {
        "total": 1,
        "status_counts": {
            "进行中": 0,
            "后续工作": 0,
            "暂停中": 0,
            "已完成": 0,
            "停止": 1,
        },
        "running": 0,
        "lagging": 0,
        "due_soon": 0,
    }
    body = ready_client.get("/api/report/summary?filter=lagging").json()
    assert body["stats"] == {
        "total": 1,
        "status_counts": {
            "进行中": 1,
            "后续工作": 0,
            "暂停中": 0,
            "已完成": 0,
            "停止": 0,
        },
        "running": 1,
        "lagging": 1,
        "due_soon": 1,
    }


def test_summary_reflects_patch(ready_client, seed_project):
    ids = _seed_scenario(seed_project)
    resp = ready_client.patch(f"/api/projects/{ids['p1']}", json={"status": "已完成"})
    assert resp.status_code == 200
    body = ready_client.get("/api/report/summary").json()
    assert body["stats"] == {
        "total": 6,
        "status_counts": {
            "进行中": 1,
            "后续工作": 1,
            "暂停中": 1,
            "已完成": 2,
            "停止": 1,
        },
        "running": 2,
        "lagging": 0,
        "due_soon": 1,
    }
    assert _project_nos(body["items"]) == ["R-01", "R-04", "R-06", "R-03", "R-02", "R-05"]

    resp = ready_client.patch(
        f"/api/projects/{ids['p3']}",
        params={"confirm": "true"},
        json={"status": "停止"},
    )
    assert resp.status_code == 200
    body = ready_client.get("/api/report/summary").json()
    assert body["stats"]["running"] == 1
    assert body["stats"]["due_soon"] == 0
    assert body["stats"]["status_counts"]["停止"] == 2
    assert body["stats"]["status_counts"]["暂停中"] == 0


@pytest.mark.parametrize(
    "query",
    [
        "filter=bad",
        "stage=PVT",
        "status=未知",
        "filter=bad&stage=立项",
        "stage=立项&status=未知",
    ],
)
def test_summary_and_export_invalid_filters_422(ready_client, query):
    assert ready_client.get(f"/api/report/summary?{query}").status_code == 422
    assert ready_client.get(f"/api/report/export?format=csv&{query}").status_code == 422


@pytest.mark.parametrize("path", ["/api/report/summary", "/api/report/export?format=csv"])
def test_report_auth_gate(app, initial_password, path):
    anon = TestClient(app)
    resp = anon.get(path)
    assert resp.status_code == 401
    assert resp.json() == {"detail": "not_authenticated"}

    client = TestClient(app)
    login = client.post(
        "/api/auth/login", json={"username": "admin", "password": initial_password}
    )
    assert login.status_code == 200
    resp = client.get(path)
    assert resp.status_code == 403
    assert resp.json() == {"detail": "password_change_required"}


@pytest.mark.parametrize(
    "query",
    ["", "format=pdf", "format=xlsx,csv", "format="],
)
def test_export_invalid_format_422(ready_client, query):
    url = "/api/report/export" if not query else f"/api/report/export?{query}"
    resp = ready_client.get(url)
    assert resp.status_code == 422


def test_export_xlsx_content_and_headers(ready_client, seed_project):
    _seed_scenario(seed_project)
    resp = ready_client.get("/api/report/export?format=xlsx")
    assert resp.status_code == 200
    assert (
        resp.headers["content-type"]
        == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    assert (
        resp.headers["content-disposition"]
        == 'attachment; filename="projects-20261217-093005.xlsx"'
    )

    workbook = load_workbook(io.BytesIO(resp.content))
    assert workbook.sheetnames == ["项目总表"]
    sheet = workbook["项目总表"]
    rows = [[cell.value for cell in row] for row in sheet.iter_rows()]
    assert rows[0] == HEADERS
    # R-01 有完整字段；R-05 全空显示 —，进度 None 显示 —
    assert rows[1] == [
        "R-01",
        "示例项目一",
        "M-1",
        "进行中",
        "立项",
        "张三 · 产品经理",
        "2026-12-10",
        "—",
        0,
        1,
        "缺料",
        "2026-12-18",
    ]
    assert rows[-1] == [
        "R-05",
        "示例项目五",
        "M-5",
        "终止",
        "结项",
        "—",
        "—",
        "—",
        "—",
        0,
        "—",
        "—",
    ]
    listed = ready_client.get("/api/projects").json()["items"]
    assert [row[0] for row in rows[1:]] == _project_nos(listed)
    assert len(rows) == len(listed) + 1


def test_export_csv_content_quoting_and_filters(ready_client, seed_project):
    ids = _seed_scenario(seed_project)
    resp = ready_client.patch(
        f"/api/projects/{ids['p1']}", json={"risk_note": '等待,物料 "A"\n第二行'}
    )
    assert resp.status_code == 200
    resp = ready_client.get("/api/report/export?format=csv&filter=lagging")
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "text/csv; charset=utf-8"
    assert (
        resp.headers["content-disposition"]
        == 'attachment; filename="projects-20261217-093005.csv"'
    )
    assert resp.content.startswith(b"\xef\xbb\xbf")
    text = resp.content.decode("utf-8-sig")
    parsed = list(csv.reader(io.StringIO(text, newline="")))
    assert parsed[0] == HEADERS
    assert len(parsed) == 2
    assert parsed[1][0] == "R-01"
    assert parsed[1][5] == "张三 · 产品经理"
    assert parsed[1][8] == "0"
    assert parsed[1][9] == "1"
    assert parsed[1][10] == '等待,物料 "A"\n第二行'

    resp = ready_client.get("/api/report/export?format=csv&status=已完成")
    parsed = list(csv.reader(io.StringIO(resp.content.decode("utf-8-sig"), newline="")))
    assert [row[0] for row in parsed[1:]] == ["R-04"]
    assert parsed[1][8] == "100"


def test_export_empty_db_still_has_header(ready_client):
    resp = ready_client.get("/api/report/export?format=xlsx")
    assert resp.status_code == 200
    workbook = load_workbook(io.BytesIO(resp.content))
    sheet = workbook["项目总表"]
    rows = [[cell.value for cell in row] for row in sheet.iter_rows()]
    assert rows == [HEADERS]

    resp = ready_client.get("/api/report/export?format=csv")
    assert resp.status_code == 200
    assert resp.content.startswith(b"\xef\xbb\xbf")
    parsed = list(csv.reader(io.StringIO(resp.content.decode("utf-8-sig"), newline="")))
    assert parsed == [HEADERS]


def test_export_empty_risk_note_and_str_progress():
    rows = [
        {
            "project_no": "DEMO-001",
            "name": "示例项目",
            "model": "M-1",
            "status": "进行中",
            "owner": "张三",
            "owner_role": "产品经理",
            "plan_finish_date": None,
            "actual_finish_date": None,
            "risk_note": "",
            "next_follow_up": None,
            "current_stage": "立项",
            "progress_pct": None,
            "lagging_nodes": 0,
        }
    ]
    cells = report_service._export_cells(rows[0])
    assert cells == [
        "DEMO-001",
        "示例项目",
        "M-1",
        "进行中",
        "立项",
        "张三 · 产品经理",
        "—",
        "—",
        "—",
        0,
        "—",
        "—",
    ]


def test_export_empty_model_shows_dash_in_xlsx_and_csv(ready_client, seed_project):
    seed_project(project_no="DEMO-001", model="")
    resp = ready_client.get("/api/report/export?format=xlsx")
    assert resp.status_code == 200, resp.text
    sheet = load_workbook(io.BytesIO(resp.content))["项目总表"]
    rows = [[cell.value for cell in row] for row in sheet.iter_rows()]
    assert rows[1][2] == "—"

    resp = ready_client.get("/api/report/export?format=csv")
    assert resp.status_code == 200, resp.text
    parsed = list(csv.reader(io.StringIO(resp.content.decode("utf-8-sig"), newline="")))
    assert parsed[1][2] == "—"


def test_export_owner_cell_with_and_without_role():
    base = {
        "project_no": "DEMO-001",
        "name": "示例项目",
        "model": "M-1",
        "status": "进行中",
        "plan_finish_date": None,
        "actual_finish_date": None,
        "risk_note": "",
        "next_follow_up": None,
        "current_stage": "立项",
        "progress_pct": None,
        "lagging_nodes": 0,
    }
    with_role = report_service._export_cells({**base, "owner": "李四", "owner_role": "结构"})
    assert with_role[5] == "李四 · 结构"
    blank_role = report_service._export_cells({**base, "owner": "李四", "owner_role": "  "})
    assert blank_role[5] == "李四 · —"
    missing_role = report_service._export_cells({**base, "owner": "李四"})
    assert missing_role[5] == "李四 · —"
    empty_owner = report_service._export_cells({**base, "owner": "", "owner_role": "结构"})
    assert empty_owner[5] == ""
    none_owner = report_service._export_cells({**base, "owner": None, "owner_role": "结构"})
    assert none_owner[5] is None
    dash_owner = report_service._export_cells({**base, "owner": "—", "owner_role": "结构"})
    assert dash_owner[5] == "—"
