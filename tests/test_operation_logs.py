from datetime import datetime

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.db import create_engine_for
from app.models import Admin, NodeChangeLog, StatusLog
from app.services.change_logs import FIELD_KEYS


def _db(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


def test_operation_logs_merge_order_mapping_and_detail_status_logs_kept(
    ready_client, seed_project, settings
):
    project_id = seed_project(
        project_no="OP-001",
        logs=[
            ("进行中", "暂停中", "导入（admin）", datetime(2026, 12, 18, 1, 0, 0)),
            ("暂停中", "进行中", "admin", datetime(2026, 12, 17, 0, 0, 0)),
        ],
    )
    engine, db = _db(settings)
    try:
        admin_id = db.scalar(select(Admin.id).where(Admin.username == "admin"))
        first = NodeChangeLog(
            project_id=project_id,
            node_no=4,
            node_name="设计需求文档",
            field="计划完成日",
            old_value="2026-12-20",
            new_value="2026-12-22",
            source="手动",
            operator="显示名",
            operator_account_id=admin_id,
            created_at=datetime(2026, 12, 18, 2, 3, 4),
        )
        db.add(first)
        db.flush()
        first_id = first.id
        other_labels = [
            (label, key, idx)
            for label, key in (
                ("状态", "status"),
                ("节点负责人", "owner_name"),
                ("岗位", "owner_role"),
                ("节点进度%", "node_progress"),
                ("计划开始日", "plan_start_date"),
                ("实际开始日", "actual_start_date"),
                ("实际完成日", "actual_date"),
            )
            for idx in [0]
        ]
        node_log_ids = []
        for offset, (label, _key, _idx) in enumerate(other_labels):
            row = NodeChangeLog(
                project_id=project_id,
                node_no=5,
                node_name="设计提案",
                field=label,
                old_value=None,
                new_value="v",
                source="导入",
                operator="导入（显示名）",
                operator_account_id=None,
                created_at=datetime(2026, 12, 16, 0, offset, 0),
            )
            db.add(row)
            db.flush()
            node_log_ids.append((row.id, label))
        db.commit()
    finally:
        db.close()
        engine.dispose()

    resp = ready_client.get(f"/api/projects/{project_id}/operation-logs")
    assert resp.status_code == 200
    body = resp.json()
    assert body["total"] == 10
    assert body["limit"] == 50
    assert body["offset"] == 0
    assert body["has_more"] is False
    items = body["items"]
    assert len(items) == 10

    assert items[0] == {
        "id": f"node-{first_id}",
        "kind": "node_field",
        "created_at": "2026-12-18T02:03:04",
        "operator": "显示名",
        "operator_account_id": admin_id,
        "source": "手动",
        "target_type": "node",
        "node_no": 4,
        "target": "节点 #4 设计需求文档",
        "field": "计划完成日",
        "field_key": "plan_date",
        "old_value": "2026-12-20",
        "new_value": "2026-12-22",
    }
    assert items[1]["kind"] == "project_status"
    assert items[1]["target_type"] == "project"
    assert items[1]["node_no"] is None
    assert items[1]["operator"] == "导入（admin）"
    assert items[1]["operator_account_id"] is None
    assert items[1]["source"] == "导入"
    assert items[1]["target"] == "项目"
    assert items[1]["field"] == "状态"
    assert items[1]["field_key"] == "status"
    assert items[1]["old_value"] == "进行中"
    assert items[1]["new_value"] == "暂停中"
    assert items[1]["created_at"] == "2026-12-18T01:00:00"
    assert items[1]["id"].startswith("status-")
    assert items[2]["kind"] == "project_status"
    assert items[2]["source"] == "手动"
    assert items[2]["operator"] == "admin"
    assert items[2]["created_at"] == "2026-12-17T00:00:00"

    mapping = {
        **FIELD_KEYS,
    }
    node_items = [item for item in items if item["kind"] == "node_field"]
    assert {item["field"]: item["field_key"] for item in node_items} == mapping
    assert all(item["source"] == "导入" for item in node_items[1:])
    assert len(node_log_ids) == 7

    detail = ready_client.get(f"/api/projects/{project_id}")
    assert detail.status_code == 200
    assert [log["new_status"] for log in detail.json()["status_logs"]] == [
        "暂停中",
        "进行中",
    ]


def test_operation_logs_same_timestamp_order_is_deterministic(
    ready_client, seed_project, settings
):
    same_time = datetime(2026, 12, 18, 1, 0, 0)
    project_id = seed_project(project_no="OP-TIE")
    engine, db = _db(settings)
    try:
        for index in range(8):
            db.add(
                StatusLog(
                    project_id=project_id,
                    old_status="未开始",
                    new_status="进行中",
                    operator="admin",
                    created_at=datetime(2026, 12, 17, 0, index, 0),
                )
            )
        for _ in range(2):
            db.add(
                StatusLog(
                    project_id=project_id,
                    old_status="未开始",
                    new_status="进行中",
                    operator="admin",
                    created_at=same_time,
                )
            )
        db.add(
            NodeChangeLog(
                project_id=project_id,
                node_no=4,
                node_name="设计需求文档",
                field="计划完成日",
                old_value="2026-12-20",
                new_value="2026-12-22",
                source="手动",
                operator="admin",
                operator_account_id=None,
                created_at=same_time,
            )
        )
        db.commit()
    finally:
        db.close()
        engine.dispose()

    first = ready_client.get(f"/api/projects/{project_id}/operation-logs")
    second = ready_client.get(f"/api/projects/{project_id}/operation-logs")
    assert first.status_code == 200
    assert second.status_code == 200
    first_items = first.json()["items"]
    second_items = second.json()["items"]
    same_time_items = [
        item for item in first_items if item["created_at"] == "2026-12-18T01:00:00"
    ]
    assert [item["id"] for item in same_time_items] == [
        "node-1",
        "status-10",
        "status-9",
    ]
    assert [item["id"] for item in first_items] == [
        item["id"] for item in second_items
    ]


def test_operation_logs_pagination_empty_404_validation_and_auth(
    ready_client, seed_project, settings, app
):
    paged_id = seed_project(project_no="OP-PAGE")
    empty_id = seed_project(project_no="OP-EMPTY")
    engine, db = _db(settings)
    try:
        for index in range(5):
            db.add(
                NodeChangeLog(
                    project_id=paged_id,
                    node_no=index + 1,
                    node_name="节点",
                    field="状态",
                    old_value="未开始",
                    new_value="进行中",
                    source="手动",
                    operator="admin",
                    operator_account_id=None,
                    created_at=datetime(2026, 12, 18, 0, index, 0),
                )
            )
        db.commit()
    finally:
        db.close()
        engine.dispose()

    page1 = ready_client.get(
        f"/api/projects/{paged_id}/operation-logs?limit=2&offset=0"
    )
    assert page1.status_code == 200
    body1 = page1.json()
    assert body1["total"] == 5
    assert body1["limit"] == 2
    assert body1["offset"] == 0
    assert body1["has_more"] is True
    assert [item["created_at"] for item in body1["items"]] == [
        "2026-12-18T00:04:00",
        "2026-12-18T00:03:00",
    ]

    last = ready_client.get(
        f"/api/projects/{paged_id}/operation-logs?limit=2&offset=4"
    )
    assert last.status_code == 200
    last_body = last.json()
    assert last_body["total"] == 5
    assert last_body["has_more"] is False
    assert [item["created_at"] for item in last_body["items"]] == [
        "2026-12-18T00:00:00"
    ]

    past = ready_client.get(
        f"/api/projects/{paged_id}/operation-logs?limit=2&offset=5"
    )
    assert past.status_code == 200
    assert past.json()["items"] == []
    assert past.json()["total"] == 5
    assert past.json()["has_more"] is False

    empty = ready_client.get(f"/api/projects/{empty_id}/operation-logs")
    assert empty.status_code == 200
    assert empty.json() == {
        "items": [],
        "total": 0,
        "limit": 50,
        "offset": 0,
        "has_more": False,
    }

    max_page = ready_client.get(
        f"/api/projects/{empty_id}/operation-logs?limit=100"
    )
    assert max_page.status_code == 200
    assert max_page.json()["limit"] == 100

    missing = ready_client.get("/api/projects/999999/operation-logs")
    assert missing.status_code == 404
    assert missing.json() == {"detail": "project_not_found"}

    for query in (
        "limit=0",
        "limit=101",
        "offset=-1",
        "limit=abc",
        "offset=abc",
    ):
        resp = ready_client.get(f"/api/projects/{paged_id}/operation-logs?{query}")
        assert resp.status_code == 422

    anon = TestClient(app)
    resp = anon.get(f"/api/projects/{paged_id}/operation-logs")
    assert resp.status_code == 401
