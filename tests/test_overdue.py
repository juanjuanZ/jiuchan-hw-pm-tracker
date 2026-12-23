from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app import cli
from app.db import create_engine_for, utcnow
from app.models import (
    OperationLog,
    OverdueBackfill,
    OverdueSnapshot,
    OverdueSnapshotRun,
    Project,
    ProjectNode,
)
from app.nodes import NODE_TEMPLATE
from app.services.overdue import CAVEAT

TODAY = date(2026, 12, 18)
TEMPLATE_BY_NO = {template.node_no: template for template in NODE_TEMPLATE}


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr("app.services.metrics.today_shanghai", lambda: TODAY)
    return TODAY


def _db(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


def _project_node_ids(settings, project_id):
    engine, db = _db(settings)
    try:
        rows = db.scalars(
            select(ProjectNode).where(ProjectNode.project_id == project_id)
        ).all()
        return {row.node_no: row.id for row in rows}
    finally:
        db.close()
        engine.dispose()


def _add_snapshot(
    db,
    project_id,
    node_id,
    *,
    plan_finish_date,
    snapshot_date=None,
    node_no=1,
    node_name="快照节点",
    phase="立项",
    owner_role="产品经理",
    owner_name="",
    status="进行中",
    overdue_days=1,
):
    db.add(
        OverdueSnapshot(
            snapshot_date=snapshot_date or plan_finish_date,
            project_id=project_id,
            node_id=node_id,
            node_no=node_no,
            node_name=node_name,
            phase=phase,
            owner_role=owner_role,
            owner_name=owner_name,
            status=status,
            plan_finish_date=plan_finish_date,
            overdue_days=overdue_days,
        )
    )


def _add_backfill(
    db,
    project_id,
    node_id,
    *,
    plan_finish_date,
    actual_finish_date,
    overdue_days,
    node_no=1,
    node_name="回填节点",
    phase="立项",
    owner_role="产品经理",
    owner_name="",
):
    db.add(
        OverdueBackfill(
            project_id=project_id,
            node_id=node_id,
            node_no=node_no,
            node_name=node_name,
            phase=phase,
            owner_role=owner_role,
            owner_name=owner_name,
            plan_finish_date=plan_finish_date,
            actual_finish_date=actual_finish_date,
            overdue_days=overdue_days,
            created_at=utcnow(),
        )
    )


def _add_run(db, snapshot_date, state="ok", node_count=0):
    db.add(
        OverdueSnapshotRun(
            snapshot_date=snapshot_date,
            state=state,
            node_count=node_count,
            generated_at=utcnow(),
        )
    )


def _table_counts(settings):
    engine, db = _db(settings)
    try:
        return {
            model.__name__: len(db.scalars(select(model)).all())
            for model in (
                OverdueSnapshot,
                OverdueBackfill,
                OverdueSnapshotRun,
                OperationLog,
            )
        }
    finally:
        db.close()
        engine.dispose()


def test_overview_overdue_history_and_complete_since(
    ready_client, seed_project, settings
):
    project_id = seed_project(project_no="OV-001")
    node_id = _project_node_ids(settings, project_id)[1]
    engine, db = _db(settings)
    try:
        _add_snapshot(
            db,
            project_id,
            node_id,
            plan_finish_date=date(2026, 11, 3),
            snapshot_date=date(2026, 11, 3),
            overdue_days=2,
        )
        _add_snapshot(
            db,
            project_id,
            node_id,
            plan_finish_date=date(2026, 11, 10),
            snapshot_date=date(2026, 11, 11),
            overdue_days=1,
        )
        _add_snapshot(
            db,
            project_id,
            node_id,
            plan_finish_date=TODAY,
            snapshot_date=TODAY,
            overdue_days=1,
        )
        _add_snapshot(
            db,
            project_id,
            node_id,
            plan_finish_date=date(2026, 12, 19),
            snapshot_date=date(2026, 12, 19),
            overdue_days=1,
        )
        _add_backfill(
            db,
            project_id,
            node_id,
            plan_finish_date=date(2026, 11, 10),
            actual_finish_date=date(2026, 11, 12),
            overdue_days=2,
        )
        _add_backfill(
            db,
            project_id,
            node_id,
            plan_finish_date=date(2026, 11, 12),
            actual_finish_date=date(2026, 11, 14),
            overdue_days=2,
        )
        _add_backfill(
            db,
            project_id,
            node_id,
            plan_finish_date=TODAY,
            actual_finish_date=date(2026, 12, 20),
            overdue_days=2,
        )
        _add_run(db, date(2026, 12, 1), state="no_snapshot")
        _add_run(db, date(2026, 12, 10), state="ok", node_count=0)
        db.commit()
    finally:
        db.close()
        engine.dispose()

    before = _table_counts(settings)
    resp = ready_client.get("/api/home/overview")
    after = _table_counts(settings)
    assert resp.status_code == 200
    body = resp.json()
    assert body["today"] == TODAY.isoformat()
    assert body["overdue_history"] == {
        "2026-11-03": {"snapshot": True, "backfilled": False},
        "2026-11-10": {"snapshot": True, "backfilled": True},
        "2026-11-12": {"snapshot": False, "backfilled": True},
    }
    assert body["history_complete_since"] == "2026-12-10"
    assert {"today", "kpis", "calendar", "week_due", "projects"} <= set(body)
    assert after == before


def test_overview_complete_since_falls_back_to_today_without_ok_run(
    ready_client, seed_project, settings
):
    seed_project(project_no="OV-002")
    engine, db = _db(settings)
    try:
        _add_run(db, date(2026, 12, 1), state="no_snapshot")
        db.commit()
    finally:
        db.close()
        engine.dispose()
    body = ready_client.get("/api/home/overview").json()
    assert body["overdue_history"] == {}
    assert body["history_complete_since"] == TODAY.isoformat()


def test_heatmap_day_history_snapshot_backfill_priority_and_due_items(
    ready_client, seed_project, settings
):
    d_hist = date(2026, 11, 3)
    p_a = seed_project(
        project_no="HM-001",
        name="原始项目名",
        status="进行中",
        node_status="不适用",
        nodes={
            4: {
                "status": "未开始",
                "plan_date": d_hist,
                "owner_name": "到期负责人",
            },
            6: {
                "status": "进行中",
                "plan_date": date(2026, 12, 25),
                "owner_name": "当前负责人",
            },
            7: {"status": "进行中", "plan_date": date(2026, 12, 26)},
            8: {"status": "不适用", "plan_date": d_hist},
        },
    )
    p_b = seed_project(
        project_no="HM-002",
        name="回填项目",
        status="暂停中",
        node_status="不适用",
        nodes={9: {"status": "未开始", "plan_date": d_hist}},
    )
    seed_project(
        project_no="HM-003",
        status="已完成",
        node_status="不适用",
        nodes={4: {"status": "未开始", "plan_date": d_hist}},
    )
    ids_a = _project_node_ids(settings, p_a)
    ids_b = _project_node_ids(settings, p_b)

    engine, db = _db(settings)
    try:
        project_a = db.get(Project, p_a)
        project_a.name = "当前项目名"
        _add_snapshot(
            db,
            p_a,
            ids_a[6],
            plan_finish_date=d_hist,
            snapshot_date=date(2026, 11, 3),
            node_no=6,
            node_name="旧节点名",
            phase="EVT",
            owner_role="硬件开发工程师",
            owner_name="旧负责人",
            status="进行中",
            overdue_days=2,
        )
        _add_snapshot(
            db,
            p_a,
            ids_a[6],
            plan_finish_date=d_hist,
            snapshot_date=date(2026, 11, 4),
            node_no=6,
            node_name="旧节点名2",
            phase="EVT",
            owner_role="硬件开发工程师",
            owner_name="最新负责人",
            status="未开始",
            overdue_days=3,
        )
        _add_snapshot(
            db,
            p_a,
            ids_a[7],
            plan_finish_date=d_hist,
            snapshot_date=date(2026, 11, 3),
            node_no=7,
            node_name="被回填覆盖节点",
            phase="EVT",
            owner_role="结构工程师",
            owner_name="旧负责人",
            status="进行中",
            overdue_days=2,
        )
        _add_backfill(
            db,
            p_a,
            ids_a[7],
            plan_finish_date=d_hist,
            actual_finish_date=d_hist + timedelta(days=2),
            overdue_days=2,
            node_no=7,
            node_name="被回填覆盖节点",
            phase="EVT",
            owner_role="结构工程师",
            owner_name="回填负责人",
        )
        _add_backfill(
            db,
            p_b,
            ids_b[9],
            plan_finish_date=d_hist,
            actual_finish_date=d_hist + timedelta(days=4),
            overdue_days=4,
            node_no=9,
            node_name="回填节点9",
            phase="EVT",
            owner_role="结构工程师",
            owner_name="回填负责人乙",
        )
        _add_run(db, d_hist, state="ok", node_count=3)
        _add_run(db, date(2026, 11, 5), state="no_snapshot")
        db.commit()
    finally:
        db.close()
        engine.dispose()

    before = _table_counts(settings)
    resp = ready_client.get(f"/api/heatmap/day?date={d_hist.isoformat()}")
    after = _table_counts(settings)
    assert resp.status_code == 200
    body = resp.json()
    assert body["date"] == d_hist.isoformat()
    assert body["today"] == TODAY.isoformat()
    assert body["mode"] == "history"
    assert body["snapshot_state"] == "ok"
    assert body["caveat"] == CAVEAT
    assert body["due_count"] == 2
    assert body["due_items"] == [
        {
            "project_id": p_a,
            "project_no": "HM-001",
            "project_name": "当前项目名",
            "node_no": 4,
            "node_name": TEMPLATE_BY_NO[4].name,
            "phase": "EVT",
            "owner_role": "产品经理",
            "owner_name": "到期负责人",
            "status": "未开始",
            "plan_date": d_hist.isoformat(),
            "overdue_days": (TODAY - d_hist).days,
        },
        {
            "project_id": p_b,
            "project_no": "HM-002",
            "project_name": "回填项目",
            "node_no": 9,
            "node_name": TEMPLATE_BY_NO[9].name,
            "phase": "EVT",
            "owner_role": "结构工程师",
            "owner_name": "",
            "status": "未开始",
            "plan_date": d_hist.isoformat(),
            "overdue_days": (TODAY - d_hist).days,
        },
    ]
    assert body["overdue_items"] == [
        {
            "project_id": p_a,
            "project_no": "HM-001",
            "project_name": "当前项目名",
            "node_no": 6,
            "node_name": "旧节点名2",
            "phase": "EVT",
            "owner_role": "硬件开发工程师",
            "owner_name": "最新负责人",
            "status": "未开始",
            "plan_finish_date": d_hist.isoformat(),
            "overdue_days": 3,
        }
    ]
    assert body["backfilled_items"] == [
        {
            "project_id": p_a,
            "project_no": "HM-001",
            "project_name": "当前项目名",
            "node_no": 7,
            "node_name": "被回填覆盖节点",
            "phase": "EVT",
            "owner_role": "结构工程师",
            "owner_name": "回填负责人",
            "plan_finish_date": d_hist.isoformat(),
            "actual_finish_date": (d_hist + timedelta(days=2)).isoformat(),
            "overdue_days": 2,
        },
        {
            "project_id": p_b,
            "project_no": "HM-002",
            "project_name": "回填项目",
            "node_no": 9,
            "node_name": "回填节点9",
            "phase": "EVT",
            "owner_role": "结构工程师",
            "owner_name": "回填负责人乙",
            "plan_finish_date": d_hist.isoformat(),
            "actual_finish_date": (d_hist + timedelta(days=4)).isoformat(),
            "overdue_days": 4,
        },
    ]
    assert after == before

    no_snapshot = ready_client.get("/api/heatmap/day?date=2026-11-05").json()
    assert no_snapshot["mode"] == "history"
    assert no_snapshot["snapshot_state"] == "no_snapshot"
    assert no_snapshot["overdue_items"] == []
    assert no_snapshot["backfilled_items"] == []

    no_run = ready_client.get("/api/heatmap/day?date=2026-11-06").json()
    assert no_run["snapshot_state"] == "no_snapshot"


def test_heatmap_day_today_realtime_and_future_modes(
    ready_client, seed_project, settings
):
    p_a = seed_project(
        project_no="HM-T1",
        status="进行中",
        node_status="不适用",
        nodes={
            1: {
                "status": "进行中",
                "plan_date": TODAY - timedelta(days=2),
                "owner_name": "甲",
            },
            2: {"status": "未开始", "plan_date": TODAY - timedelta(days=5)},
            3: {"status": "已完成", "plan_date": TODAY - timedelta(days=4)},
            4: {"status": "不适用", "plan_date": TODAY - timedelta(days=3)},
            5: {"status": "未开始", "plan_date": TODAY},
            6: {"status": "已完成", "plan_date": TODAY},
            7: {"status": "进行中", "plan_date": None},
        },
    )
    seed_project(
        project_no="HM-T2",
        status="暂停中",
        node_status="不适用",
        nodes={1: {"status": "未开始", "plan_date": TODAY - timedelta(days=3)}},
    )
    seed_project(
        project_no="HM-T3",
        status="已完成",
        node_status="不适用",
        nodes={1: {"status": "未开始", "plan_date": TODAY - timedelta(days=1)}},
    )
    seed_project(
        project_no="HM-T4",
        status="停止",
        node_status="不适用",
        nodes={1: {"status": "进行中", "plan_date": TODAY - timedelta(days=1)}},
    )

    today_resp = ready_client.get(f"/api/heatmap/day?date={TODAY.isoformat()}")
    assert today_resp.status_code == 200
    body = today_resp.json()
    assert body["mode"] == "today"
    assert body["snapshot_state"] is None
    assert body["backfilled_items"] == []
    assert body["caveat"] == CAVEAT
    assert [i["node_no"] for i in body["due_items"]] == [5, 6]
    assert body["due_count"] == 2
    assert body["due_items"][0] == {
        "project_id": p_a,
        "project_no": "HM-T1",
        "project_name": "示例项目HM-T1",
        "node_no": 5,
        "node_name": TEMPLATE_BY_NO[5].name,
        "phase": "EVT",
        "owner_role": "产品经理",
        "owner_name": "",
        "status": "未开始",
        "plan_date": TODAY.isoformat(),
        "overdue_days": 0,
    }
    assert [i["status"] for i in body["due_items"]] == ["未开始", "已完成"]
    assert [(i["project_no"], i["node_no"]) for i in body["overdue_items"]] == [
        ("HM-T1", 1),
        ("HM-T1", 2),
        ("HM-T2", 1),
    ]
    assert [i["overdue_days"] for i in body["overdue_items"]] == [2, 5, 3]
    assert body["overdue_items"][0]["plan_finish_date"] == (
        TODAY - timedelta(days=2)
    ).isoformat()
    assert body["overdue_items"][0]["owner_name"] == "甲"
    assert body["overdue_items"][1]["owner_name"] == ""

    future_day = TODAY + timedelta(days=5)
    p_future = seed_project(
        project_no="HM-F1",
        status="进行中",
        node_status="不适用",
        nodes={
            1: {"status": "未开始", "plan_date": future_day},
            2: {"status": "进行中", "plan_date": future_day},
        },
    )
    p_done = seed_project(
        project_no="HM-F2",
        status="已完成",
        node_status="不适用",
        nodes={1: {"status": "未开始", "plan_date": future_day}},
    )
    engine, db = _db(settings)
    try:
        node_id = _project_node_ids(settings, p_future)[1]
        _add_backfill(
            db,
            p_future,
            node_id,
            plan_finish_date=future_day,
            actual_finish_date=future_day + timedelta(days=1),
            overdue_days=1,
        )
        _add_snapshot(
            db,
            p_done,
            _project_node_ids(settings, p_done)[1],
            plan_finish_date=future_day,
            snapshot_date=future_day,
        )
        db.commit()
    finally:
        db.close()
        engine.dispose()

    future = ready_client.get(
        f"/api/heatmap/day?date={future_day.isoformat()}"
    ).json()
    assert future["mode"] == "future"
    assert future["snapshot_state"] is None
    assert future["overdue_items"] == []
    assert future["backfilled_items"] == []
    assert future["due_count"] == 2
    assert [(i["project_no"], i["node_no"]) for i in future["due_items"]] == [
        ("HM-F1", 1),
        ("HM-F1", 2),
    ]
    assert [i["phase"] for i in future["due_items"]] == ["立项", "立项"]
    assert [i["plan_date"] for i in future["due_items"]] == [
        future_day.isoformat(),
        future_day.isoformat(),
    ]
    assert [i["overdue_days"] for i in future["due_items"]] == [0, 0]


def test_heatmap_day_validation_and_auth(ready_client, app):
    for query in (
        "",
        "?date=not-a-date",
        "?date=2026-13-01",
        "?date=2026-02-30",
    ):
        resp = ready_client.get(f"/api/heatmap/day{query}")
        assert resp.status_code == 422
    anon = TestClient(app)
    resp = anon.get(f"/api/heatmap/day?date={TODAY.isoformat()}")
    assert resp.status_code == 401


def test_stats_overdue_history_ranges_complete_since_and_no_writes(
    ready_client, seed_project, settings, app
):
    p_a = seed_project(project_no="ST-001")
    p_b = seed_project(project_no="ST-002")
    ids_a = _project_node_ids(settings, p_a)
    ids_b = _project_node_ids(settings, p_b)
    engine, db = _db(settings)
    try:
        for snap_date in (date(2026, 11, 1), date(2026, 11, 2)):
            _add_snapshot(
                db,
                p_a,
                ids_a[1],
                plan_finish_date=date(2026, 11, 1),
                snapshot_date=snap_date,
                overdue_days=(snap_date - date(2026, 11, 1)).days,
            )
        _add_snapshot(
            db,
            p_a,
            ids_a[1],
            plan_finish_date=date(2026, 11, 10),
            snapshot_date=date(2026, 11, 10),
            overdue_days=1,
        )
        for snap_date in (date(2026, 11, 4), date(2026, 11, 6)):
            _add_snapshot(
                db,
                p_b,
                ids_b[1],
                plan_finish_date=date(2026, 11, 3),
                snapshot_date=snap_date,
                overdue_days=(snap_date - date(2026, 11, 3)).days,
            )
        _add_backfill(
            db,
            p_a,
            ids_a[2],
            plan_finish_date=date(2026, 11, 1),
            actual_finish_date=date(2026, 11, 5),
            overdue_days=4,
            node_no=2,
        )
        _add_run(db, date(2026, 12, 1), state="ok")
        _add_run(db, date(2026, 12, 5), state="ok")
        db.commit()
    finally:
        db.close()
        engine.dispose()

    before = _table_counts(settings)
    resp = ready_client.get("/api/stats/overdue-history")
    after = _table_counts(settings)
    assert resp.status_code == 200
    body = resp.json()
    assert body["caveat"] == CAVEAT
    assert body["complete_since"] == "2026-12-01"
    assert {
        (
            item["node_id"],
            item["project_id"],
            item["start_date"],
            item["end_date"],
            item["source"],
        )
        for item in body["items"]
    } == {
        (ids_a[1], p_a, "2026-11-01", "2026-11-02", "snapshot"),
        (ids_a[1], p_a, "2026-11-10", "2026-11-10", "snapshot"),
        (ids_b[1], p_b, "2026-11-04", "2026-11-06", "snapshot"),
        (ids_a[2], p_a, "2026-11-02", "2026-11-05", "backfill"),
    }
    assert after == before

    anon = TestClient(app)
    assert anon.get("/api/stats/overdue-history").status_code == 401


def test_stats_overdue_history_complete_since_fallback(
    ready_client, seed_project, settings
):
    seed_project(project_no="ST-003")
    engine, db = _db(settings)
    try:
        _add_run(db, date(2026, 12, 1), state="no_snapshot")
        db.commit()
    finally:
        db.close()
        engine.dispose()
    body = ready_client.get("/api/stats/overdue-history").json()
    assert body["items"] == []
    assert body["complete_since"] == TODAY.isoformat()


def _cli_env(monkeypatch, settings):
    monkeypatch.setenv("TRACKER_DB_PATH", settings.tracker_db_path)
    monkeypatch.setenv("SESSION_SECRET", "test-session-secret")


def test_cli_snapshot_overdue_scope_idempotent_and_future(
    settings, seed_project, monkeypatch, capsys
):
    _cli_env(monkeypatch, settings)
    p_running = seed_project(
        project_no="CLI-R",
        status="进行中",
        node_status="不适用",
        nodes={
            1: {"status": "进行中", "plan_date": date(2026, 12, 10)},
            2: {"status": "已完成", "plan_date": date(2026, 12, 1)},
            3: {"status": "不适用", "plan_date": date(2026, 12, 1)},
            4: {"status": "进行中", "plan_date": TODAY},
            5: {"status": "未开始", "plan_date": None},
        },
    )
    p_paused = seed_project(
        project_no="CLI-P",
        status="暂停中",
        node_status="不适用",
        nodes={
            2: {
                "status": "未开始",
                "plan_date": date(2026, 12, 15),
                "owner_name": "李工",
            }
        },
    )
    p_done = seed_project(
        project_no="CLI-D",
        status="已完成",
        node_status="不适用",
        nodes={3: {"status": "未开始", "plan_date": date(2026, 12, 1)}},
    )
    p_stopped = seed_project(
        project_no="CLI-S",
        status="停止",
        node_status="不适用",
        nodes={1: {"status": "进行中", "plan_date": date(2026, 12, 11)}},
    )
    p_follow = seed_project(
        project_no="CLI-F",
        status="后续工作",
        node_status="不适用",
        nodes={1: {"status": "未开始", "plan_date": date(2026, 12, 12)}},
    )

    assert cli.main(["snapshot-overdue", "--date", "2026-12-18"]) == 0
    engine, db = _db(settings)
    try:
        runs = db.scalars(select(OverdueSnapshotRun)).all()
        assert len(runs) == 1
        assert runs[0].snapshot_date == TODAY
        assert runs[0].state == "ok"
        assert runs[0].node_count == 5
        snaps = db.scalars(select(OverdueSnapshot)).all()
        assert len(snaps) == 5
        by_key = {(s.project_id, s.node_no): s for s in snaps}
        assert {(s.project_id, s.node_no): s.plan_finish_date for s in snaps} == {
            (p_running, 1): date(2026, 12, 10),
            (p_paused, 2): date(2026, 12, 15),
            (p_done, 3): date(2026, 12, 1),
            (p_stopped, 1): date(2026, 12, 11),
            (p_follow, 1): date(2026, 12, 12),
        }
        assert {key: s.overdue_days for key, s in by_key.items()} == {
            (p_running, 1): 8,
            (p_paused, 2): 3,
            (p_done, 3): 17,
            (p_stopped, 1): 7,
            (p_follow, 1): 6,
        }
        paused_node = by_key[(p_paused, 2)]
        assert paused_node.owner_name == "李工"
        assert paused_node.status == "未开始"
        assert paused_node.phase == TEMPLATE_BY_NO[2].phase
        assert paused_node.owner_role == TEMPLATE_BY_NO[2].role
        assert paused_node.node_name == TEMPLATE_BY_NO[2].name
        assert all(s.snapshot_date == TODAY for s in snaps)
        node = db.scalar(
            select(ProjectNode).where(
                ProjectNode.project_id == p_running, ProjectNode.node_no == 1
            )
        )
        node.status = "已完成"
        node.plan_date = date(2026, 12, 1)
        db.commit()
    finally:
        db.close()
        engine.dispose()

    capsys.readouterr()
    assert cli.main(["snapshot-overdue", "--date", "2026-12-18"]) == 0
    assert "跳过" in capsys.readouterr().out
    engine, db = _db(settings)
    try:
        assert len(db.scalars(select(OverdueSnapshotRun)).all()) == 1
        snaps = db.scalars(select(OverdueSnapshot)).all()
        assert len(snaps) == 5
        by_key = {(s.project_id, s.node_no): s for s in snaps}
        assert by_key[(p_running, 1)].status == "进行中"
        assert by_key[(p_running, 1)].plan_finish_date == date(2026, 12, 10)
        assert by_key[(p_running, 1)].overdue_days == 8
    finally:
        db.close()
        engine.dispose()

    capsys.readouterr()
    assert cli.main(["snapshot-overdue", "--date", "2026-12-19"]) == 1
    assert "未来" in capsys.readouterr().err
    assert cli.main(["snapshot-overdue", "--date", "2026-13-40"]) == 1
    engine, db = _db(settings)
    try:
        assert len(db.scalars(select(OverdueSnapshotRun)).all()) == 1
        assert len(db.scalars(select(OverdueSnapshot)).all()) == 5
    finally:
        db.close()
        engine.dispose()


def test_cli_snapshot_overdue_zero_overdue_writes_ok_run_default_date(
    settings, seed_project, monkeypatch
):
    _cli_env(monkeypatch, settings)
    seed_project(
        project_no="CLI-Z",
        status="进行中",
        node_status="不适用",
        nodes={1: {"status": "进行中", "plan_date": TODAY}},
    )
    assert cli.main(["snapshot-overdue"]) == 0
    assert cli.main(["snapshot-overdue"]) == 0
    engine, db = _db(settings)
    try:
        runs = db.scalars(select(OverdueSnapshotRun)).all()
        assert len(runs) == 1
        assert runs[0].snapshot_date == TODAY
        assert runs[0].state == "ok"
        assert runs[0].node_count == 0
        assert db.scalars(select(OverdueSnapshot)).all() == []
    finally:
        db.close()
        engine.dispose()


def test_cli_snapshot_catch_up_conservative_and_created_boundary(
    settings, seed_project, monkeypatch
):
    _cli_env(monkeypatch, settings)
    p1 = seed_project(
        project_no="CU-1",
        status="进行中",
        node_status="不适用",
        nodes={
            1: {
                "status": "进行中",
                "plan_date": date(2026, 12, 10),
                "owner_name": "甲",
            }
        },
    )
    p2 = seed_project(
        project_no="CU-2",
        status="进行中",
        node_status="不适用",
        nodes={1: {"status": "进行中", "plan_date": date(2026, 12, 10)}},
    )
    engine, db = _db(settings)
    try:
        db.get(Project, p1).created_at = datetime(2026, 12, 1, 0, 0, 0)
        # UTC 16:30 已是 Asia/Shanghai 次日（12-17）。
        db.get(Project, p2).created_at = datetime(2026, 12, 16, 16, 30, 0)
        _add_run(db, date(2026, 12, 15), state="ok", node_count=0)
        db.commit()
    finally:
        db.close()
        engine.dispose()

    assert cli.main(["snapshot-overdue", "--date", "2026-12-18"]) == 0
    engine, db = _db(settings)
    try:
        runs = {
            r.snapshot_date: r
            for r in db.scalars(select(OverdueSnapshotRun)).all()
        }
        assert sorted(runs) == [
            date(2026, 12, 15),
            date(2026, 12, 16),
            date(2026, 12, 17),
            date(2026, 12, 18),
        ]
        assert {d: runs[d].state for d in runs} == {
            date(2026, 12, 15): "ok",
            date(2026, 12, 16): "ok",
            date(2026, 12, 17): "ok",
            date(2026, 12, 18): "ok",
        }
        assert runs[date(2026, 12, 16)].node_count == 1
        assert runs[date(2026, 12, 17)].node_count == 2
        assert runs[date(2026, 12, 18)].node_count == 2
        snaps = {
            (s.snapshot_date, s.project_id): s
            for s in db.scalars(select(OverdueSnapshot)).all()
        }
        assert set(snaps) == {
            (date(2026, 12, 16), p1),
            (date(2026, 12, 17), p1),
            (date(2026, 12, 17), p2),
            (date(2026, 12, 18), p1),
            (date(2026, 12, 18), p2),
        }
        assert snaps[(date(2026, 12, 16), p1)].overdue_days == 6
        assert snaps[(date(2026, 12, 17), p1)].overdue_days == 7
        assert snaps[(date(2026, 12, 17), p2)].overdue_days == 7
        assert snaps[(date(2026, 12, 18), p1)].overdue_days == 8
    finally:
        db.close()
        engine.dispose()


def test_cli_snapshot_catch_up_changed_fields_writes_no_snapshot(
    settings, seed_project, monkeypatch
):
    _cli_env(monkeypatch, settings)
    p = seed_project(
        project_no="CU-C",
        status="进行中",
        node_status="不适用",
        nodes={1: {"status": "进行中", "plan_date": date(2026, 12, 10)}},
    )
    engine, db = _db(settings)
    try:
        db.get(Project, p).created_at = datetime(2026, 12, 1, 0, 0, 0)
        _add_run(db, date(2026, 12, 15), state="ok", node_count=0)
        db.add(
            OperationLog(
                project_id=p,
                node_no=1,
                target_type="node",
                target_name=f"#1 {TEMPLATE_BY_NO[1].name}",
                module="节点",
                action="编辑",
                field="状态",
                old_value="未开始",
                new_value="进行中",
                source="手动",
                operator_name="admin",
                operator_account_id=None,
                created_at=datetime(2026, 12, 16, 16, 30, 0),
            )
        )
        db.commit()
    finally:
        db.close()
        engine.dispose()

    assert cli.main(["snapshot-overdue", "--date", "2026-12-18"]) == 0
    engine, db = _db(settings)
    try:
        runs = {
            r.snapshot_date: r
            for r in db.scalars(select(OverdueSnapshotRun)).all()
        }
        assert set(runs) == {
            date(2026, 12, 15),
            date(2026, 12, 16),
            date(2026, 12, 17),
            date(2026, 12, 18),
        }
        assert runs[date(2026, 12, 16)].state == "no_snapshot"
        assert runs[date(2026, 12, 16)].node_count == 0
        assert runs[date(2026, 12, 17)].state == "ok"
        assert runs[date(2026, 12, 17)].node_count == 1
        assert runs[date(2026, 12, 18)].state == "ok"
        assert runs[date(2026, 12, 18)].node_count == 1
        snaps = {
            s.snapshot_date: s for s in db.scalars(select(OverdueSnapshot)).all()
        }
        assert set(snaps) == {date(2026, 12, 17), date(2026, 12, 18)}
        assert snaps[date(2026, 12, 17)].overdue_days == 7
        assert snaps[date(2026, 12, 18)].overdue_days == 8
    finally:
        db.close()
        engine.dispose()


def test_cli_snapshot_without_prior_ok_run_does_not_infer_earlier_days(
    settings, seed_project, monkeypatch
):
    _cli_env(monkeypatch, settings)
    p = seed_project(
        project_no="CU-N",
        status="进行中",
        node_status="不适用",
        nodes={1: {"status": "进行中", "plan_date": date(2026, 12, 10)}},
    )
    engine, db = _db(settings)
    try:
        db.get(Project, p).created_at = datetime(2026, 12, 1, 0, 0, 0)
        db.commit()
    finally:
        db.close()
        engine.dispose()

    assert cli.main(["snapshot-overdue", "--date", "2026-12-17"]) == 0
    engine, db = _db(settings)
    try:
        runs = db.scalars(select(OverdueSnapshotRun)).all()
        assert [(r.snapshot_date, r.state) for r in runs] == [
            (date(2026, 12, 17), "ok")
        ]
        snaps = db.scalars(select(OverdueSnapshot)).all()
        assert [s.snapshot_date for s in snaps] == [date(2026, 12, 17)]
    finally:
        db.close()
        engine.dispose()


def test_cli_backfill_overdue_history_scope_idempotency_and_no_snapshots(
    settings, seed_project, monkeypatch
):
    _cli_env(monkeypatch, settings)
    p1 = seed_project(
        project_no="BF-1",
        status="进行中",
        node_status="不适用",
        nodes={
            1: {
                "status": "已完成",
                "plan_date": date(2026, 12, 5),
                "actual_date": date(2026, 12, 10),
                "owner_name": "王工",
            },
            2: {
                "status": "已完成",
                "plan_date": date(2026, 12, 10),
                "actual_date": date(2026, 12, 10),
            },
            3: {
                "status": "已完成",
                "plan_date": date(2026, 12, 5),
                "actual_date": None,
            },
            4: {
                "status": "进行中",
                "plan_date": date(2026, 12, 5),
                "actual_date": date(2026, 12, 10),
            },
            5: {
                "status": "已完成",
                "plan_date": None,
                "actual_date": date(2026, 12, 10),
            },
        },
    )
    p2 = seed_project(
        project_no="BF-2",
        status="停止",
        node_status="不适用",
        nodes={
            1: {
                "status": "已完成",
                "plan_date": date(2026, 12, 1),
                "actual_date": date(2026, 12, 3),
            }
        },
    )
    ids1 = _project_node_ids(settings, p1)
    ids2 = _project_node_ids(settings, p2)

    assert cli.main(["backfill-overdue-history"]) == 0
    engine, db = _db(settings)
    try:
        rows = db.scalars(
            select(OverdueBackfill).order_by(OverdueBackfill.project_id)
        ).all()
        assert [
            (
                r.project_id,
                r.node_id,
                r.node_no,
                r.node_name,
                r.phase,
                r.owner_role,
                r.owner_name,
                r.plan_finish_date,
                r.actual_finish_date,
                r.overdue_days,
            )
            for r in rows
        ] == [
            (
                p1,
                ids1[1],
                1,
                TEMPLATE_BY_NO[1].name,
                "立项",
                TEMPLATE_BY_NO[1].role,
                "王工",
                date(2026, 12, 5),
                date(2026, 12, 10),
                5,
            ),
            (
                p2,
                ids2[1],
                1,
                TEMPLATE_BY_NO[1].name,
                "立项",
                TEMPLATE_BY_NO[1].role,
                "",
                date(2026, 12, 1),
                date(2026, 12, 3),
                2,
            ),
        ]
        assert all(r.created_at is not None for r in rows)
        assert db.scalars(select(OverdueSnapshot)).all() == []
        assert db.scalars(select(OverdueSnapshotRun)).all() == []
    finally:
        db.close()
        engine.dispose()

    assert cli.main(["backfill-overdue-history"]) == 0
    engine, db = _db(settings)
    try:
        rows = db.scalars(select(OverdueBackfill)).all()
        assert len(rows) == 2
        assert db.scalars(select(OverdueSnapshot)).all() == []
        assert db.scalars(select(OverdueSnapshotRun)).all() == []
    finally:
        db.close()
        engine.dispose()
