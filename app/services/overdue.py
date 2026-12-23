"""逾期历史：只读查询、每日快照与历史回填（日期均为 Asia/Shanghai 日历日）。"""

from datetime import date, datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import utcnow
from app.models import (
    OperationLog,
    OverdueBackfill,
    OverdueSnapshot,
    OverdueSnapshotRun,
    Project,
    ProjectNode,
)
from app.nodes import NODE_TEMPLATE
from app.services import metrics

CAVEAT = "历史逾期自 v0.13.0 起完整记录；更早仅回填已完成曾逾期"
PHASE_BY_NODE_NO = {template.node_no: template.phase for template in NODE_TEMPLATE}
SNAPSHOT_STATUSES = ("未开始", "进行中")
CHANGE_FIELDS = ("状态", "计划完成日")


def _project_map(db: Session) -> dict[int, Project]:
    return {project.id: project for project in db.scalars(select(Project)).all()}


def history_complete_since(db: Session, today: date) -> str:
    earliest = db.scalar(
        select(func.min(OverdueSnapshotRun.snapshot_date)).where(
            OverdueSnapshotRun.state == "ok"
        )
    )
    return (earliest or today).isoformat()


def overview_history(db: Session, today: date) -> tuple[dict[str, dict[str, bool]], str]:
    snapshot_dates = set(
        db.scalars(
            select(OverdueSnapshot.plan_finish_date)
            .where(OverdueSnapshot.plan_finish_date < today)
            .distinct()
        ).all()
    )
    backfill_dates = set(
        db.scalars(
            select(OverdueBackfill.plan_finish_date)
            .where(OverdueBackfill.plan_finish_date < today)
            .distinct()
        ).all()
    )
    history = {
        day.isoformat(): {
            "snapshot": day in snapshot_dates,
            "backfilled": day in backfill_dates,
        }
        for day in sorted(snapshot_dates | backfill_dates)
    }
    return history, history_complete_since(db, today)


def _due_items(
    db: Session, day: date, today: date, projects: dict[int, Project]
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for node in db.scalars(select(ProjectNode).order_by(ProjectNode.node_no)).all():
        project = projects.get(node.project_id)
        if project is None or not metrics.is_running(project.status):
            continue
        if node.status == "不适用" or node.plan_date != day:
            continue
        overdue_days = (
            (today - day).days
            if metrics.is_pending(node.status) and day < today
            else 0
        )
        items.append(
            {
                "project_id": project.id,
                "project_no": project.project_no,
                "project_name": project.name,
                "node_no": node.node_no,
                "node_name": node.name,
                "phase": PHASE_BY_NODE_NO.get(node.node_no, ""),
                "owner_role": node.owner_role,
                "owner_name": node.owner_name or "",
                "status": node.status,
                "plan_date": day.isoformat(),
                "overdue_days": overdue_days,
            }
        )
    items.sort(key=lambda item: (item["project_no"], item["node_no"]))
    return items


def _snapshot_overdue_items(
    db: Session, day: date, projects: dict[int, Project]
) -> list[dict[str, Any]]:
    excluded = set(
        db.scalars(
            select(OverdueBackfill.node_id).where(
                OverdueBackfill.plan_finish_date == day
            )
        ).all()
    )
    latest: dict[int, OverdueSnapshot] = {}
    rows = db.scalars(
        select(OverdueSnapshot).where(OverdueSnapshot.plan_finish_date == day)
    ).all()
    for row in rows:
        current = latest.get(row.node_id)
        if current is None or row.snapshot_date > current.snapshot_date:
            latest[row.node_id] = row
    items: list[dict[str, Any]] = []
    for node_id, row in latest.items():
        if node_id in excluded:
            continue
        project = projects.get(row.project_id)
        if project is None:
            continue
        items.append(
            {
                "project_id": project.id,
                "project_no": project.project_no,
                "project_name": project.name,
                "node_no": row.node_no,
                "node_name": row.node_name,
                "phase": row.phase,
                "owner_role": row.owner_role,
                "owner_name": row.owner_name,
                "status": row.status,
                "plan_finish_date": row.plan_finish_date.isoformat(),
                "overdue_days": row.overdue_days,
            }
        )
    items.sort(key=lambda item: (item["project_no"], item["node_no"]))
    return items


def _backfill_items(
    db: Session, day: date, projects: dict[int, Project]
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    rows = db.scalars(
        select(OverdueBackfill).where(OverdueBackfill.plan_finish_date == day)
    ).all()
    for row in rows:
        project = projects.get(row.project_id)
        if project is None:
            continue
        items.append(
            {
                "project_id": project.id,
                "project_no": project.project_no,
                "project_name": project.name,
                "node_no": row.node_no,
                "node_name": row.node_name,
                "phase": row.phase,
                "owner_role": row.owner_role,
                "owner_name": row.owner_name,
                "plan_finish_date": row.plan_finish_date.isoformat(),
                "actual_finish_date": row.actual_finish_date.isoformat(),
                "overdue_days": row.overdue_days,
            }
        )
    items.sort(key=lambda item: (item["project_no"], item["node_no"]))
    return items


def _today_overdue_items(
    db: Session, today: date, projects: dict[int, Project]
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for node in db.scalars(select(ProjectNode).order_by(ProjectNode.node_no)).all():
        project = projects.get(node.project_id)
        if project is None or not metrics.is_running(project.status):
            continue
        if node.status not in SNAPSHOT_STATUSES:
            continue
        if node.plan_date is None or node.plan_date >= today:
            continue
        items.append(
            {
                "project_id": project.id,
                "project_no": project.project_no,
                "project_name": project.name,
                "node_no": node.node_no,
                "node_name": node.name,
                "phase": PHASE_BY_NODE_NO.get(node.node_no, ""),
                "owner_role": node.owner_role,
                "owner_name": node.owner_name or "",
                "status": node.status,
                "plan_finish_date": node.plan_date.isoformat(),
                "overdue_days": (today - node.plan_date).days,
            }
        )
    items.sort(key=lambda item: (item["project_no"], item["node_no"]))
    return items


def build_day(db: Session, day: date, *, today: date | None = None) -> dict[str, Any]:
    today = today or metrics.today_shanghai()
    projects = _project_map(db)
    if day < today:
        mode = "history"
    elif day == today:
        mode = "today"
    else:
        mode = "future"
    due_items = _due_items(db, day, today, projects)
    snapshot_state: str | None = None
    overdue_items: list[dict[str, Any]] = []
    backfilled_items: list[dict[str, Any]] = []
    if mode == "history":
        run = db.scalar(
            select(OverdueSnapshotRun).where(OverdueSnapshotRun.snapshot_date == day)
        )
        snapshot_state = "ok" if run is not None and run.state == "ok" else "no_snapshot"
        overdue_items = _snapshot_overdue_items(db, day, projects)
        backfilled_items = _backfill_items(db, day, projects)
    elif mode == "today":
        overdue_items = _today_overdue_items(db, today, projects)
    return {
        "date": day.isoformat(),
        "today": today.isoformat(),
        "mode": mode,
        "snapshot_state": snapshot_state,
        "caveat": CAVEAT,
        "due_count": len(due_items),
        "due_items": due_items,
        "overdue_items": overdue_items,
        "backfilled_items": backfilled_items,
    }


def overdue_history_payload(db: Session, *, today: date | None = None) -> dict[str, Any]:
    today = today or metrics.today_shanghai()
    snapshot_rows = db.execute(
        select(
            OverdueSnapshot.node_id,
            OverdueSnapshot.project_id,
            OverdueSnapshot.plan_finish_date,
            func.min(OverdueSnapshot.snapshot_date),
            func.max(OverdueSnapshot.snapshot_date),
        ).group_by(
            OverdueSnapshot.node_id,
            OverdueSnapshot.project_id,
            OverdueSnapshot.plan_finish_date,
        )
    ).all()
    items: list[dict[str, Any]] = [
        {
            "node_id": node_id,
            "project_id": project_id,
            "start_date": start.isoformat(),
            "end_date": end.isoformat(),
            "source": "snapshot",
        }
        for node_id, project_id, _plan_date, start, end in snapshot_rows
    ]
    for row in db.scalars(select(OverdueBackfill)).all():
        items.append(
            {
                "node_id": row.node_id,
                "project_id": row.project_id,
                "start_date": (row.plan_finish_date + timedelta(days=1)).isoformat(),
                "end_date": row.actual_finish_date.isoformat(),
                "source": "backfill",
            }
        )
    items.sort(
        key=lambda item: (
            item["start_date"],
            item["end_date"],
            item["node_id"],
            item["source"],
        )
    )
    return {
        "items": items,
        "complete_since": history_complete_since(db, today),
        "caveat": CAVEAT,
    }


def _utc_to_shanghai_date(value: datetime) -> date:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(metrics.SHANGHAI_TZ).date()


def _has_uncertain_change_after(db: Session, day: date) -> bool:
    # 项目删除无墓碑可查；能查询到的保守信号是变更记录里改过 status/plan_date。
    timestamps = db.scalars(
        select(OperationLog.created_at).where(
            OperationLog.module == "节点", OperationLog.field.in_(CHANGE_FIELDS)
        )
    ).all()
    return any(_utc_to_shanghai_date(stamp) > day for stamp in timestamps)


def _snapshot_rows_for(
    db: Session, snapshot_date: date, *, project_created_by: date | None = None
) -> list[OverdueSnapshot]:
    projects = _project_map(db)
    rows: list[OverdueSnapshot] = []
    for node in db.scalars(
        select(ProjectNode).order_by(ProjectNode.project_id, ProjectNode.node_no)
    ).all():
        project = projects.get(node.project_id)
        if project is None:
            continue
        if (
            project_created_by is not None
            and _utc_to_shanghai_date(project.created_at) > project_created_by
        ):
            continue
        if node.status not in SNAPSHOT_STATUSES:
            continue
        if node.plan_date is None or node.plan_date >= snapshot_date:
            continue
        rows.append(
            OverdueSnapshot(
                snapshot_date=snapshot_date,
                project_id=node.project_id,
                node_id=node.id,
                node_no=node.node_no,
                node_name=node.name,
                phase=PHASE_BY_NODE_NO.get(node.node_no, ""),
                owner_role=node.owner_role,
                owner_name=node.owner_name or "",
                status=node.status,
                plan_finish_date=node.plan_date,
                overdue_days=(snapshot_date - node.plan_date).days,
            )
        )
    return rows


def _commit_or_rollback(db: Session) -> None:
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise


def _write_run(
    db: Session, snapshot_date: date, state: str, rows: list[OverdueSnapshot]
) -> None:
    db.add_all(rows)
    db.add(
        OverdueSnapshotRun(
            snapshot_date=snapshot_date,
            state=state,
            node_count=len(rows),
            generated_at=utcnow(),
        )
    )
    _commit_or_rollback(db)


def run_snapshot(
    db: Session, target_date: date | None = None, *, today: date | None = None
) -> dict[str, Any]:
    today = today or metrics.today_shanghai()
    target_date = target_date or today
    if target_date > today:
        raise ValueError("不能生成未来日期的逾期快照")
    existing = db.scalar(
        select(OverdueSnapshotRun).where(
            OverdueSnapshotRun.snapshot_date == target_date
        )
    )
    if existing is not None:
        return {
            "date": target_date.isoformat(),
            "skipped": True,
            "state": existing.state,
            "node_count": existing.node_count,
            "missed_dates": [],
        }
    last_ok = db.scalar(
        select(func.max(OverdueSnapshotRun.snapshot_date)).where(
            OverdueSnapshotRun.state == "ok",
            OverdueSnapshotRun.snapshot_date < target_date,
        )
    )
    missed: list[dict[str, Any]] = []
    if last_ok is not None:
        day = last_ok + timedelta(days=1)
        while day < target_date:
            exists = db.scalar(
                select(OverdueSnapshotRun.id).where(
                    OverdueSnapshotRun.snapshot_date == day
                )
            )
            if exists is None:
                if _has_uncertain_change_after(db, day):
                    _write_run(db, day, "no_snapshot", [])
                    missed.append({"date": day.isoformat(), "state": "no_snapshot"})
                else:
                    rows = _snapshot_rows_for(db, day, project_created_by=day)
                    _write_run(db, day, "ok", rows)
                    missed.append({"date": day.isoformat(), "state": "ok"})
            day += timedelta(days=1)
    rows = _snapshot_rows_for(db, target_date)
    _write_run(db, target_date, "ok", rows)
    return {
        "date": target_date.isoformat(),
        "skipped": False,
        "state": "ok",
        "node_count": len(rows),
        "missed_dates": missed,
    }


def run_backfill(db: Session) -> dict[str, int]:
    existing = {
        (node_id, plan_date)
        for node_id, plan_date in db.execute(
            select(OverdueBackfill.node_id, OverdueBackfill.plan_finish_date)
        ).all()
    }
    nodes = db.scalars(
        select(ProjectNode)
        .where(
            ProjectNode.status == "已完成",
            ProjectNode.actual_date.is_not(None),
            ProjectNode.plan_date.is_not(None),
            ProjectNode.actual_date > ProjectNode.plan_date,
        )
        .order_by(ProjectNode.id)
    ).all()
    now = utcnow()
    inserted = 0
    for node in nodes:
        assert node.plan_date is not None and node.actual_date is not None
        if (node.id, node.plan_date) in existing:
            continue
        db.add(
            OverdueBackfill(
                project_id=node.project_id,
                node_id=node.id,
                node_no=node.node_no,
                node_name=node.name,
                phase=PHASE_BY_NODE_NO.get(node.node_no, ""),
                owner_role=node.owner_role,
                owner_name=node.owner_name or "",
                plan_finish_date=node.plan_date,
                actual_finish_date=node.actual_date,
                overdue_days=(node.actual_date - node.plan_date).days,
                created_at=now,
            )
        )
        existing.add((node.id, node.plan_date))
        inserted += 1
    _commit_or_rollback(db)
    return {"inserted": inserted}
