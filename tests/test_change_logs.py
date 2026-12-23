from datetime import date, datetime

from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.db import create_engine_for, utcnow
from app.models import (
    Admin,
    NodeChangeLog,
    OverdueBackfill,
    OverdueSnapshot,
    OverdueSnapshotRun,
    Project,
    ProjectNode,
)
from app.nodes import NODE_TEMPLATE
from app.services import projects as project_service
from app.services.change_logs import record_node_changes
from tests.xlsx_factory import ORANGE, build_workbook


def _db(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


def _upload(client, data: bytes):
    return client.post(
        "/api/import",
        files={
            "file": (
                "demo.xlsx",
                data,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )


def test_record_node_changes_normalizes_and_skips_unchanged(settings, seed_project):
    project_id = seed_project(project_no="LOG-001")
    engine, db = _db(settings)
    try:
        project = db.get(Project, project_id)
        created = record_node_changes(
            db,
            project,
            2,
            "方案论证",
            {
                "status": "未开始",
                "owner_name": "",
                "owner_role": "产品经理",
                "node_progress": None,
                "plan_start_date": None,
                "plan_date": None,
                "actual_date": None,
            },
            {
                "status": "进行中",
                "owner_name": "李工",
                "owner_role": "产品经理",
                "node_progress": 50,
                "plan_start_date": date(2026, 12, 1),
                "plan_date": date(2026, 12, 20),
                "actual_date": None,
            },
            operator="王工",
            operator_account_id=None,
            source="手动",
            now=datetime(2026, 12, 18, 2, 3, 4),
        )
        db.commit()
        assert len(created) == 5
        rows = db.scalars(
            select(NodeChangeLog)
            .where(NodeChangeLog.project_id == project_id)
            .order_by(NodeChangeLog.id)
        ).all()
        assert [(r.field, r.old_value, r.new_value) for r in rows] == [
            ("状态", "未开始", "进行中"),
            ("节点负责人", None, "李工"),
            ("节点进度%", None, "50"),
            ("计划开始日", None, "2026-12-01"),
            ("计划完成日", None, "2026-12-20"),
        ]
        assert all(r.source == "手动" for r in rows)
        assert all(r.operator == "王工" for r in rows)
        assert all(r.operator_account_id is None for r in rows)
        assert all(r.created_at == datetime(2026, 12, 18, 2, 3, 4) for r in rows)
        assert all(r.node_no == 2 and r.node_name == "方案论证" for r in rows)

        created_second = record_node_changes(
            db,
            project,
            2,
            "方案论证",
            {
                "status": "进行中",
                "owner_name": "李工",
                "owner_role": "产品经理",
                "node_progress": 50,
                "plan_start_date": date(2026, 12, 1),
                "plan_date": date(2026, 12, 20),
                "actual_date": None,
            },
            {
                "status": "进行中",
                "owner_name": "",
                "owner_role": "产品经理",
                "node_progress": 50,
                "plan_start_date": date(2026, 12, 1),
                "plan_date": date(2026, 12, 20),
                "actual_date": None,
            },
            operator="王工",
            operator_account_id=None,
            source="手动",
            now=datetime(2026, 12, 18, 3, 0, 0),
        )
        db.commit()
        assert len(created_second) == 1
        assert created_second[0].field == "节点负责人"
        assert created_second[0].old_value == "李工"
        assert created_second[0].new_value is None
    finally:
        db.close()
        engine.dispose()


def test_create_project_writes_initial_status_and_role_logs(ready_client, settings):
    resp = ready_client.post(
        "/api/projects",
        json={
            "project_no": "LOG-010",
            "name": "日志项目",
            "plan_start_date": "2026-12-01",
            "plan_finish_date": "2026-12-20",
        },
    )
    assert resp.status_code == 201
    project_id = resp.json()["project"]["id"]
    engine, db = _db(settings)
    try:
        admin_id = db.scalar(select(Admin.id).where(Admin.username == "admin"))
        rows = db.scalars(
            select(NodeChangeLog)
            .where(NodeChangeLog.project_id == project_id)
            .order_by(NodeChangeLog.id)
        ).all()
        assert len(rows) == len(NODE_TEMPLATE) * 2
        by_node: dict[int, list[NodeChangeLog]] = {}
        for row in rows:
            by_node.setdefault(row.node_no, []).append(row)
        for template in NODE_TEMPLATE:
            node_rows = by_node[template.node_no]
            assert len(node_rows) == 2
            assert {r.field for r in node_rows} == {"状态", "岗位"}
            status_row = next(r for r in node_rows if r.field == "状态")
            role_row = next(r for r in node_rows if r.field == "岗位")
            assert status_row.old_value is None
            assert status_row.new_value == "未开始"
            assert role_row.old_value is None
            assert role_row.new_value == template.role
            assert all(r.node_name == template.name for r in node_rows)
            assert all(r.operator == "admin" for r in node_rows)
            assert all(r.operator_account_id == admin_id for r in node_rows)
            assert all(r.source == "手动" for r in node_rows)
    finally:
        db.close()
        engine.dispose()


def test_update_node_logs_linked_values_and_skips_unchanged_and_blocked(
    ready_client, seed_project, settings, monkeypatch
):
    monkeypatch.setattr(project_service, "today_shanghai", lambda: date(2026, 12, 17))
    project_id = seed_project(project_no="LOG-020")
    stopped_id = seed_project(project_no="LOG-021", status="停止", node_status="不适用")
    engine, db = _db(settings)
    try:
        admin_id = db.scalar(select(Admin.id).where(Admin.username == "admin"))
    finally:
        db.close()
        engine.dispose()

    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/2", json={"status": "已完成"}
    )
    assert resp.status_code == 200
    assert resp.json()["node_progress"] == 100

    engine, db = _db(settings)
    try:
        rows = db.scalars(
            select(NodeChangeLog)
            .where(NodeChangeLog.project_id == project_id)
            .order_by(NodeChangeLog.id)
        ).all()
        assert [(r.field, r.old_value, r.new_value) for r in rows] == [
            ("状态", "未开始", "已完成"),
            ("节点进度%", None, "100"),
            ("实际完成日", None, "2026-12-17"),
        ]
        assert all(r.operator == "admin" for r in rows)
        assert all(r.operator_account_id == admin_id for r in rows)
        assert all(r.source == "手动" for r in rows)
    finally:
        db.close()
        engine.dispose()

    same = ready_client.patch(
        f"/api/projects/{project_id}/nodes/2", json={"status": "已完成"}
    )
    assert same.status_code == 200
    stopped = ready_client.patch(
        f"/api/projects/{stopped_id}/nodes/1", json={"status": "进行中"}
    )
    assert stopped.status_code == 409

    engine, db = _db(settings)
    try:
        count = len(
            db.scalars(
                select(NodeChangeLog).where(
                    NodeChangeLog.project_id.in_([project_id, stopped_id])
                )
            ).all()
        )
        assert count == 3
        project = db.get(Project, project_id)
        node = db.scalar(
            select(ProjectNode).where(
                ProjectNode.project_id == project_id, ProjectNode.node_no == 2
            )
        )
        record_node_changes(
            db,
            project,
            node.node_no,
            node.name,
            {"owner_name": "李工", "node_progress": 50},
            {"owner_name": "李工", "node_progress": 50},
            operator="admin",
            operator_account_id=admin_id,
            source="手动",
            now=utcnow(),
        )
        db.commit()
        assert (
            len(
                db.scalars(
                    select(NodeChangeLog).where(NodeChangeLog.project_id == project_id)
                ).all()
            )
            == 3
        )
    finally:
        db.close()
        engine.dispose()

    blocked = ready_client.patch(
        f"/api/projects/{project_id}/nodes/2",
        json={"status": "不适用", "node_progress": 50},
    )
    assert blocked.status_code == 200
    assert blocked.json()["node_progress"] is None
    engine, db = _db(settings)
    try:
        latest = db.scalars(
            select(NodeChangeLog)
            .where(NodeChangeLog.project_id == project_id)
            .order_by(NodeChangeLog.id.desc())
        ).all()
        assert [(r.field, r.old_value, r.new_value) for r in latest[:2]] == [
            ("节点进度%", "100", None),
            ("状态", "已完成", "不适用"),
        ]
    finally:
        db.close()
        engine.dispose()


def test_import_logs_new_update_skip_and_operator(
    settings, ready_client, monkeypatch
):
    monkeypatch.setattr("app.services.importer.today_shanghai", lambda: date(2026, 12, 18))
    data = build_workbook(
        [
            {
                "project_no": "IMP-001",
                "name": "导入日志项目",
                "model": "M-1",
                "owner": "张三",
                "status_text": "进行中",
                "nodes": {1: {"value": date(2026, 12, 1), "fill": ORANGE}},
            }
        ]
    )
    first = _upload(ready_client, data)
    assert first.status_code == 200, first.text
    assert first.json()["inserted"] == 1

    engine, db = _db(settings)
    try:
        admin_id = db.scalar(select(Admin.id).where(Admin.username == "admin"))
        project = db.scalar(select(Project).where(Project.project_no == "IMP-001"))
        first_logs = db.scalars(
            select(NodeChangeLog).where(NodeChangeLog.project_id == project.id)
        ).all()
        assert first_logs
        assert all(r.source == "导入" for r in first_logs)
        assert all(r.operator == "导入（admin）" for r in first_logs)
        assert all(r.operator_account_id == admin_id for r in first_logs)
        node1 = [r for r in first_logs if r.node_no == 1]
        assert {r.field: r.new_value for r in node1} == {
            "状态": "进行中",
            "节点负责人": "张三",
            "岗位": "产品经理",
            "计划完成日": "2026-12-01",
        }
        first_count = len(first_logs)
        project_id = project.id
    finally:
        db.close()
        engine.dispose()

    skipped = _upload(ready_client, data)
    assert skipped.status_code == 200
    assert skipped.json()["skipped"] == 1

    changed_data = build_workbook(
        [
            {
                "project_no": "IMP-001",
                "name": "导入日志项目",
                "model": "M-1",
                "owner": "张三",
                "status_text": "进行中",
                "nodes": {
                    1: {"value": date(2026, 12, 2), "fill": ORANGE},
                    2: "已完成",
                },
            }
        ]
    )
    changed = _upload(ready_client, changed_data)
    assert changed.status_code == 200
    assert changed.json()["updated"] == 1

    engine, db = _db(settings)
    try:
        logs = db.scalars(
            select(NodeChangeLog)
            .where(NodeChangeLog.project_id == project_id)
            .order_by(NodeChangeLog.id)
        ).all()
        assert len(logs) == first_count + 2
        added = logs[first_count:]
        assert [(r.node_no, r.field, r.old_value, r.new_value) for r in added] == [
            (1, "计划完成日", "2026-12-01", "2026-12-02"),
            (2, "状态", "未开始", "已完成"),
        ]
        assert all(r.source == "导入" and r.operator == "导入（admin）" for r in added)
    finally:
        db.close()
        engine.dispose()


def test_delete_project_removes_change_and_overdue_rows_but_keeps_runs(
    ready_client, seed_project, settings
):
    project_id = seed_project(project_no="DEL-LOG-1")
    engine, db = _db(settings)
    try:
        project = db.get(Project, project_id)
        node = db.scalar(
            select(ProjectNode).where(
                ProjectNode.project_id == project_id, ProjectNode.node_no == 1
            )
        )
        db.add(
            NodeChangeLog(
                project_id=project_id,
                node_no=1,
                node_name=node.name,
                field="状态",
                old_value=None,
                new_value="进行中",
                source="手动",
                operator="admin",
                operator_account_id=None,
                created_at=utcnow(),
            )
        )
        db.add(
            OverdueSnapshot(
                snapshot_date=date(2026, 12, 10),
                project_id=project_id,
                node_id=node.id,
                node_no=1,
                node_name=node.name,
                phase="立项",
                owner_role=node.owner_role,
                owner_name="",
                status="进行中",
                plan_finish_date=date(2026, 12, 1),
                overdue_days=9,
            )
        )
        db.add(
            OverdueBackfill(
                project_id=project_id,
                node_id=node.id,
                node_no=1,
                node_name=node.name,
                phase="立项",
                owner_role=node.owner_role,
                owner_name="",
                plan_finish_date=date(2026, 12, 1),
                actual_finish_date=date(2026, 12, 5),
                overdue_days=4,
                created_at=utcnow(),
            )
        )
        db.add(
            OverdueSnapshotRun(
                snapshot_date=date(2026, 12, 10),
                state="ok",
                node_count=1,
                generated_at=utcnow(),
            )
        )
        db.commit()
        assert project.id == project_id
    finally:
        db.close()
        engine.dispose()

    resp = ready_client.delete(f"/api/projects/{project_id}")
    assert resp.status_code == 200
    assert resp.json() == {"deleted_projects": 1, "deleted_nodes": 28}

    engine, db = _db(settings)
    try:
        assert (
            len(
                db.scalars(
                    select(NodeChangeLog).where(NodeChangeLog.project_id == project_id)
                ).all()
            )
            == 0
        )
        assert (
            len(
                db.scalars(
                    select(OverdueSnapshot).where(
                        OverdueSnapshot.project_id == project_id
                    )
                ).all()
            )
            == 0
        )
        assert (
            len(
                db.scalars(
                    select(OverdueBackfill).where(
                        OverdueBackfill.project_id == project_id
                    )
                ).all()
            )
            == 0
        )
        assert (
            len(
                db.scalars(
                    select(OverdueSnapshotRun).where(
                        OverdueSnapshotRun.snapshot_date == date(2026, 12, 10)
                    )
                ).all()
            )
            == 1
        )
    finally:
        db.close()
        engine.dispose()
