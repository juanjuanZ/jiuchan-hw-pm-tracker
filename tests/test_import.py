from datetime import date, datetime

import pytest
from fastapi.testclient import TestClient
from openpyxl.utils import get_column_letter
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.db import create_engine_for
from app.models import OperationLog, Project, ProjectNode
from app.nodes import NODE_NAMES, NODE_TEMPLATE
from app.services import importer
from app.services.importer import MAX_FILE_BYTES, interpret_date_text, parse_import
from tests.xlsx_factory import BLUE, GREEN, ORANGE, RED, YELLOW, build_workbook


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(importer, "today_shanghai", lambda: date(2026, 12, 17))


def _upload(client, data: bytes, filename: str = "demo.xlsx"):
    return client.post(
        "/api/import",
        files={
            "file": (
                filename,
                data,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )


def _db(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


def _snapshot(settings):
    engine, db = _db(settings)
    try:
        projects = db.scalars(
            select(Project).order_by(Project.project_no, Project.model)
        ).all()
        pno_by_id = {project.id: project.project_no for project in projects}
        project_rows = []
        for project in projects:
            nodes = db.scalars(
                select(ProjectNode)
                .where(ProjectNode.project_id == project.id)
                .order_by(ProjectNode.node_no)
            ).all()
            project_rows.append(
                {
                    "id": project.id,
                    "project_no": project.project_no,
                    "model": project.model,
                    "name": project.name,
                    "owner": project.owner,
                    "status": project.status,
                    "plan_start_date": project.plan_start_date,
                    "plan_finish_date": project.plan_finish_date,
                    "actual_finish_date": project.actual_finish_date,
                    "risk_note": project.risk_note,
                    "next_follow_up": project.next_follow_up,
                    "created_at": project.created_at,
                    "updated_at": project.updated_at,
                    "nodes": [
                        {
                            "node_no": node.node_no,
                            "name": node.name,
                            "owner_role": node.owner_role,
                            "owner_name": node.owner_name,
                            "status": node.status,
                            "plan_start_date": node.plan_start_date,
                            "plan_date": node.plan_date,
                            "actual_start_date": node.actual_start_date,
                            "actual_date": node.actual_date,
                        }
                        for node in nodes
                    ],
                }
            )
        logs = [
            {
                "project_no": pno_by_id.get(log.project_id),
                "old_status": log.old_value,
                "new_status": log.new_value,
                "operator": log.operator_name,
                "created_at": log.created_at,
            }
            for log in db.scalars(
                select(OperationLog)
                .where(
                    OperationLog.module == "项目",
                    OperationLog.action == "状态变更",
                )
                .order_by(OperationLog.id)
            ).all()
        ]
        return {"projects": project_rows, "logs": logs}
    finally:
        db.close()
        engine.dispose()


def _valid_row(project_no: str, model: str = "M-100") -> dict:
    return {
        "project_no": project_no,
        "name": f"示例项目{project_no}",
        "model": model,
        "owner": "张三",
        "status_text": "进行中",
    }


def test_import_inserts_project_and_28_nodes(settings, ready_client):
    nodes = {
        1: "已完成",
        2: {"value": date(2026, 12, 1), "fill": GREEN},
        3: {"value": "01-05", "fill": ORANGE},
        4: "不适用",
        5: {"value": None, "fill": YELLOW},
        6: {"value": "2026-12-10", "fill": RED},
        7: "default",
        8: "未开始",
        9: "暂停中",
        10: "后续工作",
        11: {"value": datetime(2026, 11, 30, 8, 0), "fill": GREEN},
        12: "N/A",
        13: {"value": date(2026, 12, 5), "fill": YELLOW},
    }
    data = build_workbook(
        [
            {
                "project_no": "DEMO-001",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "  张三  ",
                "status_text": "进行中",
                "status_fill": ORANGE,
                "nodes": nodes,
            },
            {
                "project_no": "DEMO-002",
                "name": "示例项目B",
                "model": "M-200",
                "status_text": None,
                "status_fill": GREEN,
            },
        ]
    )
    resp = _upload(ready_client, data)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "inserted": 2,
        "updated": 0,
        "skipped": 0,
        "error_rows": 0,
        "errors": [],
    }

    snapshot = _snapshot(settings)
    assert len(snapshot["projects"]) == 2
    first = snapshot["projects"][0]
    assert first["project_no"] == "DEMO-001"
    assert first["name"] == "示例项目A"
    assert first["model"] == "M-100"
    assert first["owner"] == "张三"
    assert first["status"] == "进行中"
    assert first["plan_finish_date"] is None
    assert first["actual_finish_date"] is None
    assert first["risk_note"] is None
    assert first["next_follow_up"] is None
    assert [node["node_no"] for node in first["nodes"]] == list(range(1, 29))
    assert [node["name"] for node in first["nodes"]] == list(NODE_NAMES)
    by_no = {node["node_no"]: node for node in first["nodes"]}

    expected = {
        1: ("已完成", None, date(2026, 12, 17)),
        2: ("已完成", None, date(2026, 12, 1)),
        3: ("进行中", date(2027, 1, 5), None),
        4: ("不适用", None, None),
        5: ("未开始", None, None),
        6: ("进行中", date(2026, 12, 10), None),
        7: ("未开始", None, None),
        8: ("未开始", None, None),
        9: ("进行中", None, None),
        10: ("未开始", None, None),
        11: ("已完成", None, date(2026, 11, 30)),
        12: ("不适用", None, None),
        13: ("未开始", date(2026, 12, 5), None),
    }
    for node_no, (status, plan_date, actual_date) in expected.items():
        node = by_no[node_no]
        assert (node["status"], node["plan_date"], node["actual_date"]) == (
            status,
            plan_date,
            actual_date,
        ), f"node {node_no}"
    for node_no in range(14, 29):
        assert by_no[node_no]["status"] == "未开始"
        assert by_no[node_no]["plan_date"] is None
        assert by_no[node_no]["actual_date"] is None

    second = snapshot["projects"][1]
    assert second["project_no"] == "DEMO-002"
    assert second["owner"] == "—"
    assert second["status"] == "已完成"
    assert all(node["status"] == "未开始" for node in second["nodes"])
    assert snapshot["logs"] == []


def test_reimport_same_file_is_idempotent_all_skipped(settings, ready_client):
    data = build_workbook(
        [
            {
                "project_no": "DEMO-001",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "张三",
                "status_text": "进行中",
                "nodes": {
                    1: "已完成",
                    2: {"value": "12-25", "fill": ORANGE},
                },
            }
        ]
    )
    first = _upload(ready_client, data)
    assert first.status_code == 200
    assert first.json()["inserted"] == 1
    before = _snapshot(settings)

    second = _upload(ready_client, data)
    assert second.status_code == 200
    assert second.json() == {
        "inserted": 0,
        "updated": 0,
        "skipped": 1,
        "error_rows": 0,
        "errors": [],
    }
    assert _snapshot(settings) == before


def test_import_accepts_empty_and_blank_model(settings, ready_client):
    data = build_workbook(
        [
            _valid_row("DEMO-001", model=None),
            _valid_row("DEMO-002", model=""),
            _valid_row("DEMO-003", model="   "),
        ]
    )
    resp = _upload(ready_client, data)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "inserted": 3,
        "updated": 0,
        "skipped": 0,
        "error_rows": 0,
        "errors": [],
    }
    snapshot = _snapshot(settings)
    assert [(p["project_no"], p["model"]) for p in snapshot["projects"]] == [
        ("DEMO-001", ""),
        ("DEMO-002", ""),
        ("DEMO-003", ""),
    ]

    again = _upload(ready_client, data)
    assert again.status_code == 200, again.text
    assert again.json() == {
        "inserted": 0,
        "updated": 0,
        "skipped": 3,
        "error_rows": 0,
        "errors": [],
    }
    assert _snapshot(settings) == snapshot


def test_import_normalizes_slash_model_to_empty(settings, ready_client):
    data = build_workbook([_valid_row("DEMO-001", model="/")])
    resp = _upload(ready_client, data)
    assert resp.status_code == 200, resp.text
    assert resp.json()["inserted"] == 1
    assert [p["model"] for p in _snapshot(settings)["projects"]] == [""]


def test_import_mixed_model_and_empty_model_created(settings, ready_client):
    data = build_workbook(
        [
            _valid_row("DEMO-001", model="M-100"),
            _valid_row("DEMO-002", model=None),
        ]
    )
    resp = _upload(ready_client, data)
    assert resp.status_code == 200, resp.text
    assert resp.json()["inserted"] == 2
    snapshot = _snapshot(settings)
    assert [(p["project_no"], p["model"]) for p in snapshot["projects"]] == [
        ("DEMO-001", "M-100"),
        ("DEMO-002", ""),
    ]


def test_duplicate_empty_model_in_file_rejected(settings, ready_client):
    data = build_workbook(
        [
            _valid_row("DEMO-001", model=None),
            _valid_row("DEMO-001", model="   "),
        ]
    )
    resp = _upload(ready_client, data)
    assert resp.status_code == 422, resp.text
    errors = resp.json()["errors"]
    assert any(
        e["row"] == 11
        and e["field"] == "项目编号+型号"
        and "第 10 行" in e["message"]
        for e in errors
    ), errors
    assert _snapshot(settings)["projects"] == []


def test_same_project_no_empty_and_nonempty_model_coexist_and_update(
    settings, ready_client
):
    first = build_workbook(
        [
            _valid_row("DEMO-001", model=None),
            {**_valid_row("DEMO-001", model="M-100"), "name": "示例项目B"},
        ]
    )
    resp = _upload(ready_client, first)
    assert resp.status_code == 200, resp.text
    assert resp.json()["inserted"] == 2

    second = build_workbook(
        [{**_valid_row("DEMO-001", model=""), "name": "示例项目A改"}]
    )
    resp = _upload(ready_client, second)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "inserted": 0,
        "updated": 1,
        "skipped": 0,
        "error_rows": 0,
        "errors": [],
    }
    snapshot = _snapshot(settings)
    assert [(p["project_no"], p["model"], p["name"]) for p in snapshot["projects"]] == [
        ("DEMO-001", "", "示例项目A改"),
        ("DEMO-001", "M-100", "示例项目B"),
    ]


def test_empty_model_returned_by_list_and_detail_api(ready_client):
    data = build_workbook([_valid_row("DEMO-001", model=None)])
    resp = _upload(ready_client, data)
    assert resp.status_code == 200, resp.text

    listing = ready_client.get("/api/projects")
    assert listing.status_code == 200, listing.text
    items = listing.json()["items"]
    assert len(items) == 1
    assert items[0]["model"] == ""

    detail = ready_client.get(f"/api/projects/{items[0]['id']}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["project"]["model"] == ""


def test_update_overwrites_sheet_fields_preserves_ui_fields_and_logs_status(
    settings, ready_client
):
    initial = build_workbook(
        [
            {
                "project_no": "DEMO-001",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "张三",
                "status_text": "进行中",
                "nodes": {
                    1: "已完成",
                    2: {"value": date(2026, 12, 1), "fill": GREEN},
                },
            }
        ]
    )
    assert _upload(ready_client, initial).status_code == 200

    engine, db = _db(settings)
    try:
        project = db.scalar(select(Project).where(Project.project_no == "DEMO-001"))
        project.plan_finish_date = date(2027, 1, 31)
        project.actual_finish_date = date(2026, 12, 30)
        project.risk_note = "示例风险"
        project.next_follow_up = date(2027, 1, 10)
        node20 = db.scalar(
            select(ProjectNode).where(
                ProjectNode.project_id == project.id, ProjectNode.node_no == 20
            )
        )
        node20.status = "已完成"
        node20.actual_date = date(2026, 12, 15)
        old_updated_at = project.updated_at
        db.commit()
    finally:
        db.close()
        engine.dispose()

    changed = build_workbook(
        [
            {
                "project_no": "DEMO-001",
                "name": "示例项目A改",
                "model": "M-100",
                "owner": "李四",
                "status_text": "已完成",
                "nodes": {
                    1: "进行中",
                    2: {"value": date(2026, 12, 20), "fill": ORANGE},
                },
            }
        ]
    )
    resp = _upload(ready_client, changed)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "inserted": 0,
        "updated": 1,
        "skipped": 0,
        "error_rows": 0,
        "errors": [],
    }

    snapshot = _snapshot(settings)
    assert len(snapshot["projects"]) == 1
    project = snapshot["projects"][0]
    assert project["name"] == "示例项目A改"
    assert project["owner"] == "李四"
    assert project["status"] == "已完成"
    assert project["plan_finish_date"] == date(2027, 1, 31)
    assert project["actual_finish_date"] == date(2026, 12, 30)
    assert project["risk_note"] == "示例风险"
    assert project["next_follow_up"] == date(2027, 1, 10)
    assert project["updated_at"] >= old_updated_at

    by_no = {node["node_no"]: node for node in project["nodes"]}
    assert len(project["nodes"]) == 28
    assert (by_no[1]["status"], by_no[1]["plan_date"], by_no[1]["actual_date"]) == (
        "进行中",
        None,
        None,
    )
    assert (by_no[2]["status"], by_no[2]["plan_date"], by_no[2]["actual_date"]) == (
        "进行中",
        date(2026, 12, 20),
        None,
    )
    # UI-edited node 20 is fully overwritten by the sheet (back to default 未开始).
    assert (by_no[20]["status"], by_no[20]["plan_date"], by_no[20]["actual_date"]) == (
        "未开始",
        None,
        None,
    )

    assert len(snapshot["logs"]) == 1
    log = snapshot["logs"][0]
    assert log["project_no"] == "DEMO-001"
    assert log["old_status"] == "进行中"
    assert log["new_status"] == "已完成"
    assert log["operator"] == "导入（admin）"


def test_update_without_status_change_writes_no_status_log(settings, ready_client):
    initial = build_workbook(
        [
            {
                "project_no": "DEMO-001",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "张三",
                "status_text": "进行中",
            }
        ]
    )
    assert _upload(ready_client, initial).status_code == 200
    changed = build_workbook(
        [
            {
                "project_no": "DEMO-001",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "李四",
                "status_text": "进行中",
            }
        ]
    )
    resp = _upload(ready_client, changed)
    assert resp.status_code == 200
    assert resp.json() == {
        "inserted": 0,
        "updated": 1,
        "skipped": 0,
        "error_rows": 0,
        "errors": [],
    }
    snapshot = _snapshot(settings)
    assert snapshot["projects"][0]["owner"] == "李四"
    assert snapshot["logs"] == []


def test_mixed_insert_update_skip(settings, ready_client):
    initial = build_workbook(
        [
            {
                "project_no": "DEMO-001",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "张三",
                "status_text": "进行中",
            },
            {
                "project_no": "DEMO-002",
                "name": "示例项目B",
                "model": "M-200",
                "owner": "李四",
                "status_text": "进行中",
            },
        ]
    )
    assert _upload(ready_client, initial).status_code == 200
    before = _snapshot(settings)
    before_a = next(p for p in before["projects"] if p["project_no"] == "DEMO-001")

    mixed = build_workbook(
        [
            {
                "project_no": "DEMO-003",
                "name": "示例项目C",
                "model": "M-300",
                "owner": "王五",
                "status_text": "进行中",
            },
            {
                "project_no": "DEMO-001",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "张三",
                "status_text": "进行中",
            },
            {
                "project_no": "DEMO-002",
                "name": "示例项目B",
                "model": "M-200",
                "owner": "王五",
                "status_text": "后续工作",
                "status_fill": GREEN,
            },
        ]
    )
    resp = _upload(ready_client, mixed)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "inserted": 1,
        "updated": 1,
        "skipped": 1,
        "error_rows": 0,
        "errors": [],
    }
    after = _snapshot(settings)
    assert [p["project_no"] for p in after["projects"]] == [
        "DEMO-001",
        "DEMO-002",
        "DEMO-003",
    ]
    after_a = next(p for p in after["projects"] if p["project_no"] == "DEMO-001")
    assert after_a == before_a
    after_b = next(p for p in after["projects"] if p["project_no"] == "DEMO-002")
    # Text status wins over the green fill.
    assert after_b["status"] == "后续工作"
    assert after_b["owner"] == "王五"
    assert len(after["logs"]) == 1
    assert after["logs"][0]["project_no"] == "DEMO-002"
    assert after["logs"][0]["old_status"] == "进行中"
    assert after["logs"][0]["new_status"] == "后续工作"


def test_merged_cells_and_header_normalization(settings, ready_client):
    data = build_workbook(
        [
            {
                "project_no": "DEMO-001",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "张三",
                "status_text": "进行中",
            },
            {
                "project_no": "DEMO-002",
                "model": "M-200",
                "owner": "李四",
                "status_text": "进行中",
            },
            {
                "project_no": "DEMO-003",
                "name": "示例项目C",
                "model": "M-300",
                "owner": "王五",
                "status_text": "进行中",
            },
        ],
        project_headers={3: " 项目\n编号 ", 7: "产品经理"},
        node_names={1: " PRD/\nMRD "},
        merges=["D10:D11", "L12:AM12"],
    )
    resp = _upload(ready_client, data)
    assert resp.status_code == 200, resp.text
    assert resp.json()["inserted"] == 3
    snapshot = _snapshot(settings)
    by_no = {p["project_no"]: p for p in snapshot["projects"]}
    assert by_no["DEMO-002"]["name"] == "示例项目A"
    assert all(node["status"] == "未开始" for node in by_no["DEMO-003"]["nodes"])
    assert all(node["plan_date"] is None for node in by_no["DEMO-003"]["nodes"])


def test_whole_batch_rejected_on_any_error(settings, ready_client):
    baseline = build_workbook([_valid_row("DEMO-001")])
    assert _upload(ready_client, baseline).status_code == 200
    baseline_snapshot = _snapshot(settings)

    cases = [
        (
            "non_xlsx",
            "demo.csv",
            b"a,b\n1,2\n",
            lambda errs: errs[0]["row"] is None
            and errs[0]["field"] == "file"
            and ".xlsx" in errs[0]["message"],
        ),
        (
            "corrupt",
            "demo.xlsx",
            b"not an excel file",
            lambda errs: errs[0]["row"] is None
            and errs[0]["field"] == "file"
            and "无法读取" in errs[0]["message"],
        ),
        (
            "missing_sheet",
            "demo.xlsx",
            build_workbook([_valid_row("DEMO-002")], sheet_name="Sheet2"),
            lambda errs: errs[0]["row"] is None
            and errs[0]["field"] == "file"
            and "Sheet1" in errs[0]["message"],
        ),
        (
            "header_row_missing",
            "demo.xlsx",
            build_workbook([_valid_row("DEMO-002")], header_row=10),
            lambda errs: any(
                e["row"] == 9 and e["field"] == "项目编号" for e in errs
            ),
        ),
        (
            "missing_column_header",
            "demo.xlsx",
            build_workbook([_valid_row("DEMO-002")], project_headers={5: "规格"}),
            lambda errs: any(
                e["row"] == 9 and e["column"] == "E" and e["field"] == "型号"
                for e in errs
            ),
        ),
        (
            "node_header_mismatch",
            "demo.xlsx",
            build_workbook([_valid_row("DEMO-002")], node_names={5: "非模板节点"}),
            lambda errs: any(
                e["row"] == 8
                and e["column"] == "P"
                and e["field"] == "节点#5"
                and "非模板节点" in e["message"]
                for e in errs
            ),
        ),
        (
            "unrecognized_project_status",
            "demo.xlsx",
            build_workbook(
                [
                    _valid_row("DEMO-002"),
                    {
                        "project_no": "DEMO-003",
                        "name": "示例项目C",
                        "model": "M-300",
                        "owner": "张三",
                        "status_text": None,
                    },
                ]
            ),
            lambda errs: any(
                e["row"] == 11 and e["column"] == "F" and e["field"] == "总览"
                for e in errs
            ),
        ),
        (
            "invalid_date",
            "demo.xlsx",
            build_workbook(
                [
                    _valid_row("DEMO-002"),
                    {
                        **_valid_row("DEMO-003"),
                        "nodes": {1: {"value": "2026-13-40", "fill": GREEN}},
                    },
                ]
            ),
            lambda errs: any(
                e["row"] == 11
                and e["column"] == "L"
                and e["field"] == "节点#1"
                and "日期" in e["message"]
                for e in errs
            ),
        ),
        (
            "unrecognized_fill",
            "demo.xlsx",
            build_workbook(
                [
                    _valid_row("DEMO-002"),
                    {
                        **_valid_row("DEMO-003"),
                        "nodes": {1: {"value": date(2026, 12, 1), "fill": BLUE}},
                    },
                ]
            ),
            lambda errs: any(
                e["row"] == 11
                and e["column"] == "L"
                and e["field"] == "节点#1"
                and "填充色" in e["message"]
                for e in errs
            ),
        ),
        (
            "unrecognized_node_text",
            "demo.xlsx",
            build_workbook(
                [
                    _valid_row("DEMO-002"),
                    {**_valid_row("DEMO-003"), "nodes": {1: "进行"}},
                ]
            ),
            lambda errs: any(
                e["row"] == 11
                and e["field"] == "节点#1"
                and "无法识别" in e["message"]
                for e in errs
            ),
        ),
        (
            "unrecognized_empty_fill",
            "demo.xlsx",
            build_workbook(
                [
                    _valid_row("DEMO-002"),
                    {
                        **_valid_row("DEMO-003"),
                        "nodes": {2: {"value": None, "fill": BLUE}},
                    },
                ]
            ),
            lambda errs: any(
                e["row"] == 11
                and e["column"] == "M"
                and e["field"] == "节点#2"
                and "填充色" in e["message"]
                for e in errs
            ),
        ),
        (
            "missing_required_field",
            "demo.xlsx",
            build_workbook(
                [
                    _valid_row("DEMO-002"),
                    {
                        "project_no": "DEMO-003",
                        "name": None,
                        "model": "M-300",
                        "owner": "张三",
                        "status_text": "进行中",
                    },
                ]
            ),
            lambda errs: any(
                e["row"] == 11 and e["column"] == "D" and e["field"] == "项目名称"
                for e in errs
            ),
        ),
        (
            "duplicate_key_in_file",
            "demo.xlsx",
            build_workbook([_valid_row("DEMO-002"), _valid_row("DEMO-002")]),
            lambda errs: any(
                e["row"] == 11
                and e["field"] == "项目编号+型号"
                and "第 10 行" in e["message"]
                for e in errs
            ),
        ),
        (
            "multiple_errors_same_row",
            "demo.xlsx",
            build_workbook(
                [
                    _valid_row("DEMO-002"),
                    {
                        "project_no": None,
                        "name": None,
                        "model": None,
                        "owner": "张三",
                        "status_text": None,
                    },
                ]
            ),
            lambda errs: {
                (e["row"], e["field"]) for e in errs
            }
            == {(11, "项目编号"), (11, "项目名称"), (11, "总览")},
        ),
        (
            "two_bad_rows",
            "demo.xlsx",
            build_workbook(
                [
                    _valid_row("DEMO-002"),
                    {
                        "project_no": "DEMO-003",
                        "name": None,
                        "model": "M-300",
                        "owner": "张三",
                        "status_text": "进行中",
                    },
                    {
                        "project_no": None,
                        "name": "示例项目D",
                        "model": "M-400",
                        "owner": "张三",
                        "status_text": "进行中",
                    },
                ]
            ),
            lambda errs: {e["row"] for e in errs} == {11, 12},
        ),
    ]

    for name, filename, data, check in cases:
        resp = _upload(ready_client, data, filename=filename)
        assert resp.status_code == 422, f"{name}: {resp.status_code} {resp.text}"
        body = resp.json()
        assert body["inserted"] == 0, name
        assert body["updated"] == 0, name
        assert body["skipped"] == 0, name
        assert body["errors"], name
        assert check(body["errors"]), f"{name}: {body['errors']}"
        expected_rows = len({e["row"] for e in body["errors"] if e["row"] is not None})
        assert body["error_rows"] == expected_rows, name
        assert _snapshot(settings) == baseline_snapshot, name


def test_import_requires_login_and_changed_password(app, initial_password, settings):
    data = build_workbook([_valid_row("DEMO-001")])
    anon = TestClient(app)
    resp = _upload(anon, data)
    assert resp.status_code == 401
    assert resp.json() == {"detail": "not_authenticated"}

    client = TestClient(app)
    login = client.post(
        "/api/auth/login", json={"username": "admin", "password": initial_password}
    )
    assert login.status_code == 200
    resp = _upload(client, data)
    assert resp.status_code == 403
    assert resp.json() == {"detail": "password_change_required"}
    assert _snapshot(settings)["projects"] == []

    changed = client.post(
        "/api/auth/change-password",
        json={"current_password": initial_password, "new_password": "Admin-Pass-123"},
    )
    assert changed.status_code == 200
    resp = _upload(client, data)
    assert resp.status_code == 200
    assert resp.json()["inserted"] == 1

    missing_file = client.post("/api/import")
    assert missing_file.status_code == 422


def test_interpret_date_text_rules():
    base = date(2026, 12, 17)
    assert interpret_date_text(date(2026, 1, 2), base) == date(2026, 1, 2)
    assert interpret_date_text(datetime(2026, 1, 2, 8, 0), base) == date(2026, 1, 2)
    assert interpret_date_text("2026/12/05", base) == date(2026, 12, 5)
    assert interpret_date_text("2026.11.04", base) == date(2026, 11, 4)
    assert interpret_date_text("12-25", base) == date(2026, 12, 25)
    assert interpret_date_text("06-20", base) == date(2026, 6, 20)
    assert interpret_date_text("06-19", base) == date(2027, 6, 19)
    assert interpret_date_text("01-05", base) == date(2027, 1, 5)
    assert interpret_date_text("2026-02-30", base) is None
    assert interpret_date_text("13-01", base) is None
    assert interpret_date_text("随意文字", base) is None


def test_oversized_file_rejected():
    result = parse_import(b"x" * (MAX_FILE_BYTES + 1), "demo.xlsx")
    assert result.projects == []
    assert len(result.errors) == 1
    assert result.errors[0].row is None
    assert result.errors[0].field == "file"
    assert "10 MB" in result.errors[0].message


def test_project_status_red_fill_pause_text_and_empty_sheet(settings, ready_client):
    data = build_workbook(
        [
            {
                "project_no": "DEMO-001",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "张三",
                "status_text": None,
                "status_fill": RED,
            },
            {
                "project_no": "DEMO-002",
                "name": "示例项目B",
                "model": "M-200",
                "owner": "李四",
                "status_text": "暂停中",
            },
        ]
    )
    resp = _upload(ready_client, data)
    assert resp.status_code == 200, resp.text
    assert resp.json()["inserted"] == 2
    by_no = {p["project_no"]: p for p in _snapshot(settings)["projects"]}
    assert by_no["DEMO-001"]["status"] == "停止"
    assert by_no["DEMO-002"]["status"] == "暂停中"

    empty = _upload(ready_client, build_workbook([]))
    assert empty.status_code == 422, empty.text
    assert empty.json() == {
        "inserted": 0,
        "updated": 0,
        "skipped": 0,
        "error_rows": 0,
        "errors": [
            {
                "row": None,
                "column": None,
                "field": "file",
                "message": "表里没有项目数据行（第 10 行起为空）",
            }
        ],
    }
    assert len(_snapshot(settings)["projects"]) == 2


def test_project_status_accepts_terminated_and_legacy_stopped(settings, ready_client):
    data = build_workbook(
        [
            {
                "project_no": "DEMO-001",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "张三",
                "status_text": "终止",
            },
            {
                "project_no": "DEMO-002",
                "name": "示例项目B",
                "model": "M-200",
                "owner": "李四",
                "status_text": "停止",
            },
        ]
    )
    resp = _upload(ready_client, data)
    assert resp.status_code == 200, resp.text
    assert resp.json()["inserted"] == 2
    by_no = {p["project_no"]: p for p in _snapshot(settings)["projects"]}
    assert by_no["DEMO-001"]["status"] == "停止"
    assert by_no["DEMO-002"]["status"] == "停止"


ROLE_EXPECTED_OWNER = {
    "产品经理": "产品甲",
    "结构工程师": "结构乙",
    "硬件开发工程师": "硬件丙",
    "嵌入式软件工程师": "嵌入丁",
    "品质主管": "测试戊",
}


def test_import_prefills_owner_name_and_role_for_all_nodes(settings, ready_client):
    data = build_workbook(
        [
            {
                "project_no": "DEMO-001",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "产品甲",
                "status_text": "进行中",
                "role_names": {8: "结构乙", 9: "硬件丙", 10: "嵌入丁", 11: "测试戊"},
            },
            {
                "project_no": "DEMO-002",
                "name": "示例项目B",
                "model": "M-200",
                "status_text": "进行中",
            },
        ]
    )
    resp = _upload(ready_client, data)
    assert resp.status_code == 200, resp.text
    assert resp.json()["inserted"] == 2

    by_project = {p["project_no"]: p for p in _snapshot(settings)["projects"]}
    first = by_project["DEMO-001"]
    nodes = first["nodes"]
    assert [n["node_no"] for n in nodes] == list(range(1, 29))
    for node, template in zip(nodes, NODE_TEMPLATE):
        assert node["name"] == template.name
        assert node["owner_role"] == template.role
        assert node["owner_name"] == ROLE_EXPECTED_OWNER.get(template.role, "")
    by_no = {n["node_no"]: n for n in nodes}
    for node_no in (1, 4, 5, 6):
        assert by_no[node_no]["owner_name"] == "产品甲"
    for node_no in (7, 8, 9, 10):
        assert by_no[node_no]["owner_name"] == "结构乙"
    for node_no in (11, 13, 14):
        assert by_no[node_no]["owner_name"] == "硬件丙"
    for node_no in (15, 16, 18, 24):
        assert by_no[node_no]["owner_name"] == "嵌入丁"
    for node_no in (17, 27):
        assert by_no[node_no]["owner_name"] == "测试戊"
    for node_no in (2, 3, 12, 19, 20, 21, 22, 23, 25, 26, 28):
        assert by_no[node_no]["owner_name"] == ""

    second = by_project["DEMO-002"]
    assert second["owner"] == "—"
    assert all(node["owner_name"] == "" for node in second["nodes"])
    assert [node["owner_role"] for node in second["nodes"]] == [
        template.role for template in NODE_TEMPLATE
    ]


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("", ""),
        ("/", ""),
        ("-", ""),
        ("—", ""),
        ("N/A", ""),
        ("NA", ""),
        ("n/a", ""),
        ("无", ""),
        (" / ", ""),
        ("张三", "张三"),
        ("  张三  ", "张三"),
        ("王工", "王工"),
    ],
)
def test_normalize_owner_placeholders_and_names(value, expected):
    assert importer.normalize_owner(value) == expected


def test_import_normalizes_owner_placeholders_to_empty(settings, ready_client):
    placeholders = ["", "/", "-", "—", "N/A", "NA", "n/a", "无", " / "]
    rows = [
        {
            "project_no": f"DEMO-OWN-P{i}",
            "name": f"占位项目{i}",
            "model": "M-100",
            "owner": value,
            "status_text": "进行中",
            "role_names": {8: value},
        }
        for i, value in enumerate(placeholders)
    ]
    rows.append(
        {
            "project_no": "DEMO-OWN-NAME",
            "name": "真名项目",
            "model": "M-100",
            "owner": " 张三 ",
            "status_text": "进行中",
            "role_names": {8: "张三", 9: "  张三  ", 10: "王工"},
        }
    )
    resp = _upload(ready_client, build_workbook(rows))
    assert resp.status_code == 200, resp.text
    assert resp.json()["inserted"] == len(rows)

    by_project = {p["project_no"]: p for p in _snapshot(settings)["projects"]}
    for i in range(len(placeholders)):
        project = by_project[f"DEMO-OWN-P{i}"]
        assert project["owner"] == "—"
        assert all(node["owner_name"] == "" for node in project["nodes"])
        by_no = {node["node_no"]: node for node in project["nodes"]}
        assert by_no[1]["owner_name"] == ""
        assert by_no[7]["owner_name"] == ""

    named = by_project["DEMO-OWN-NAME"]
    assert named["owner"] == "张三"
    by_no = {node["node_no"]: node for node in named["nodes"]}
    assert by_no[1]["owner_name"] == "张三"
    assert by_no[7]["owner_name"] == "张三"
    assert by_no[11]["owner_name"] == "张三"
    assert by_no[15]["owner_name"] == "王工"
    assert all(node["owner_name"] != "/" for node in named["nodes"])


def test_reimport_overwrites_mapped_owner_names_and_keeps_other_roles(
    settings, ready_client
):
    initial = build_workbook(
        [
            {
                "project_no": "DEMO-001",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "产品甲",
                "status_text": "进行中",
                "role_names": {8: "结构乙", 11: "测试戊"},
            }
        ]
    )
    assert _upload(ready_client, initial).status_code == 200
    project_id = ready_client.get("/api/projects").json()["items"][0]["id"]
    patched = ready_client.patch(
        f"/api/projects/{project_id}/nodes/2", json={"owner_name": "人工甲"}
    )
    assert patched.status_code == 200, patched.text

    changed = build_workbook(
        [
            {
                "project_no": "DEMO-001",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "产品甲",
                "status_text": "进行中",
                "role_names": {8: "结构丙"},
            }
        ]
    )
    resp = _upload(ready_client, changed)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "inserted": 0,
        "updated": 1,
        "skipped": 0,
        "error_rows": 0,
        "errors": [],
    }
    project = _snapshot(settings)["projects"][0]
    by_no = {node["node_no"]: node for node in project["nodes"]}
    assert by_no[2]["owner_role"] == "部门经理"
    assert by_no[2]["owner_name"] == "人工甲"
    for node_no in (7, 8, 9, 10):
        assert by_no[node_no]["owner_role"] == "结构工程师"
        assert by_no[node_no]["owner_name"] == "结构丙"
    for node_no in (17, 27):
        assert by_no[node_no]["owner_role"] == "品质主管"
        assert by_no[node_no]["owner_name"] == ""
    for node_no in (1, 4, 5, 6):
        assert by_no[node_no]["owner_name"] == "产品甲"


@pytest.mark.parametrize(
    ("headers", "owner"),
    [
        (
            {
                7: "产品经理",
                8: "结构工程师",
                9: "硬件开发工程师",
                10: "嵌入式软件工程师",
                11: "品质主管",
            },
            "新表头甲",
        ),
        (
            {
                7: "产品经理",
                8: "结构",
                9: "硬件开发工程师",
                10: "嵌入式",
                11: "测试",
            },
            "混用乙",
        ),
    ],
)
def test_import_accepts_new_and_mixed_role_headers(
    settings, ready_client, headers, owner
):
    data = build_workbook(
        [
            {
                "project_no": "DEMO-HDR",
                "name": "示例项目",
                "model": "M-100",
                "owner": owner,
                "status_text": "进行中",
                "role_names": {
                    8: "结构甲",
                    9: "硬件乙",
                    10: "嵌入丙",
                    11: "品质丁",
                },
            }
        ],
        project_headers=headers,
    )
    resp = _upload(ready_client, data)
    assert resp.status_code == 200, resp.text
    assert resp.json()["inserted"] == 1
    nodes = {n["node_no"]: n for n in _snapshot(settings)["projects"][0]["nodes"]}
    assert nodes[1]["owner_role"] == "产品经理"
    assert nodes[1]["owner_name"] == owner
    assert nodes[5]["owner_role"] == "产品经理"
    assert nodes[5]["owner_name"] == owner
    for node_no in (7, 8, 9, 10):
        assert (nodes[node_no]["owner_role"], nodes[node_no]["owner_name"]) == (
            "结构工程师",
            "结构甲",
        )
    for node_no in (11, 13, 14):
        assert (nodes[node_no]["owner_role"], nodes[node_no]["owner_name"]) == (
            "硬件开发工程师",
            "硬件乙",
        )
    for node_no in (15, 16, 18, 24):
        assert (nodes[node_no]["owner_role"], nodes[node_no]["owner_name"]) == (
            "嵌入式软件工程师",
            "嵌入丙",
        )
    for node_no in (17, 27):
        assert (nodes[node_no]["owner_role"], nodes[node_no]["owner_name"]) == (
            "品质主管",
            "品质丁",
        )


@pytest.mark.parametrize(
    ("col", "expected_label"),
    [
        (8, "结构工程师"),
        (9, "硬件开发工程师"),
        (10, "嵌入式软件工程师"),
        (11, "品质主管"),
    ],
)
@pytest.mark.parametrize("value", ["", "错误列"])
def test_missing_or_wrong_owner_role_header_rejected(
    settings, ready_client, col, expected_label, value
):
    data = build_workbook([_valid_row("DEMO-001")], project_headers={col: value})
    resp = _upload(ready_client, data)
    assert resp.status_code == 422, resp.text
    body = resp.json()
    assert body["inserted"] == 0
    assert any(
        e["row"] == 9 and e["column"] == get_column_letter(col) and e["field"] == expected_label
        for e in body["errors"]
    ), body["errors"]
    assert _snapshot(settings)["projects"] == []


def test_import_leaves_plan_start_date_null_and_preserves_ui_values(
    settings, ready_client
):
    data = build_workbook(
        [
            {
                "project_no": "DEMO-PS1",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "张三",
                "status_text": "进行中",
                "nodes": {
                    1: "已完成",
                    2: {"value": date(2026, 12, 1), "fill": GREEN},
                },
            }
        ]
    )
    resp = _upload(ready_client, data)
    assert resp.status_code == 200, resp.text
    snapshot = _snapshot(settings)
    project_row = snapshot["projects"][0]
    assert project_row["plan_start_date"] is None
    assert all(node["plan_start_date"] is None for node in project_row["nodes"])

    project_id = project_row["id"]
    resp = ready_client.patch(
        f"/api/projects/{project_id}",
        json={"plan_start_date": "2026-12-02", "plan_finish_date": "2026-12-31"},
    )
    assert resp.status_code == 200, resp.text
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/2", json={"plan_start_date": "2026-12-03"}
    )
    assert resp.status_code == 200, resp.text

    same = _upload(ready_client, data)
    assert same.status_code == 200
    assert same.json()["skipped"] == 1
    snapshot = _snapshot(settings)
    assert snapshot["projects"][0]["plan_start_date"] == date(2026, 12, 2)
    by_no = {node["node_no"]: node for node in snapshot["projects"][0]["nodes"]}
    assert by_no[2]["plan_start_date"] == date(2026, 12, 3)

    changed = build_workbook(
        [
            {
                "project_no": "DEMO-PS1",
                "name": "示例项目A改",
                "model": "M-100",
                "owner": "李四",
                "status_text": "已完成",
                "nodes": {
                    1: "进行中",
                    2: {"value": date(2026, 12, 20), "fill": ORANGE},
                },
            }
        ]
    )
    resp = _upload(ready_client, changed)
    assert resp.status_code == 200, resp.text
    assert resp.json()["updated"] == 1
    snapshot = _snapshot(settings)
    project_row = snapshot["projects"][0]
    assert project_row["name"] == "示例项目A改"
    assert project_row["status"] == "已完成"
    assert project_row["plan_start_date"] == date(2026, 12, 2)
    by_no = {node["node_no"]: node for node in project_row["nodes"]}
    assert by_no[2]["plan_date"] == date(2026, 12, 20)
    assert by_no[2]["plan_start_date"] == date(2026, 12, 3)
    assert by_no[1]["plan_start_date"] is None


def test_import_leaves_node_progress_null_and_preserves_ui_values(settings, ready_client):
    data = build_workbook(
        [
            {
                "project_no": "DEMO-NP1",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "张三",
                "status_text": "进行中",
                "nodes": {1: "已完成"},
            }
        ]
    )
    resp = _upload(ready_client, data)
    assert resp.status_code == 200, resp.text
    project_id = _snapshot(settings)["projects"][0]["id"]
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    assert all(node["node_progress"] is None for node in detail["nodes"])

    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/2", json={"node_progress": 60}
    )
    assert resp.status_code == 200, resp.text

    same = _upload(ready_client, data)
    assert same.status_code == 200
    assert same.json()["skipped"] == 1
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    by_no = {node["node_no"]: node for node in detail["nodes"]}
    assert by_no[2]["node_progress"] == 60

    changed = build_workbook(
        [
            {
                "project_no": "DEMO-NP1",
                "name": "示例项目A改",
                "model": "M-100",
                "owner": "李四",
                "status_text": "进行中",
                "nodes": {1: "进行中"},
            }
        ]
    )
    resp = _upload(ready_client, changed)
    assert resp.status_code == 200, resp.text
    assert resp.json()["updated"] == 1
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    by_no = {node["node_no"]: node for node in detail["nodes"]}
    assert by_no[2]["node_progress"] == 60
    assert by_no[1]["node_progress"] is None


def test_import_leaves_actual_start_date_null_and_preserves_ui_values(
    settings, ready_client
):
    data = build_workbook(
        [
            {
                "project_no": "DEMO-AS1",
                "name": "示例项目A",
                "model": "M-100",
                "owner": "张三",
                "status_text": "进行中",
                "nodes": {
                    1: "已完成",
                    2: {"value": date(2026, 12, 1), "fill": GREEN},
                },
            }
        ]
    )
    resp = _upload(ready_client, data)
    assert resp.status_code == 200, resp.text
    snapshot = _snapshot(settings)
    project_row = snapshot["projects"][0]
    assert all(node["actual_start_date"] is None for node in project_row["nodes"])

    project_id = project_row["id"]
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/2",
        json={"actual_start_date": "2026-12-01"},
    )
    assert resp.status_code == 200, resp.text

    same = _upload(ready_client, data)
    assert same.status_code == 200
    assert same.json()["skipped"] == 1
    by_no = {
        node["node_no"]: node
        for node in _snapshot(settings)["projects"][0]["nodes"]
    }
    assert by_no[2]["actual_start_date"] == date(2026, 12, 1)

    changed = build_workbook(
        [
            {
                "project_no": "DEMO-AS1",
                "name": "示例项目A改",
                "model": "M-100",
                "owner": "李四",
                "status_text": "已完成",
                "nodes": {
                    1: "进行中",
                    2: {"value": date(2026, 12, 20), "fill": ORANGE},
                },
            }
        ]
    )
    resp = _upload(ready_client, changed)
    assert resp.status_code == 200, resp.text
    assert resp.json()["updated"] == 1
    by_no = {
        node["node_no"]: node
        for node in _snapshot(settings)["projects"][0]["nodes"]
    }
    assert by_no[2]["status"] == "进行中"
    assert by_no[2]["actual_start_date"] == date(2026, 12, 1)
    assert by_no[1]["actual_start_date"] is None
