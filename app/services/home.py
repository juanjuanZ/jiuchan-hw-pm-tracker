"""首页概况只读聚合：口径复用 metrics / projects，today 由调用方注入。"""

from datetime import date, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Project, ProjectNode
from app.services import metrics
from app.services import overdue as overdue_service

DUE_SOON_DAYS = 6


def _is_open(node: ProjectNode) -> bool:
    return metrics.is_pending(node.status)


def _is_overdue(node: ProjectNode, today: date) -> bool:
    return _is_open(node) and node.plan_date is not None and node.plan_date < today


def _base_item(project: Project, node: ProjectNode) -> dict[str, Any]:
    return {
        "project_id": project.id,
        "project_no": project.project_no,
        "project_name": project.name,
        "node_no": node.node_no,
        "node_name": node.name,
        "node_owner": node.owner_name or "",
    }


def build_overview(db: Session, *, today: date | None = None) -> dict[str, Any]:
    today = today or metrics.today_shanghai()
    window_end = today + timedelta(days=DUE_SOON_DAYS)

    nodes_by_project: dict[int, list[ProjectNode]] = {}
    for node in db.scalars(select(ProjectNode).order_by(ProjectNode.node_no)).all():
        nodes_by_project.setdefault(node.project_id, []).append(node)
    projects = list(db.scalars(select(Project)).all())
    running = [p for p in projects if metrics.is_running(p.status)]

    done_projects = sum(1 for p in projects if p.status == "已完成")
    done_nodes = 0
    applicable_nodes = 0
    lagging_projects = 0
    focus_overdue = 0
    overdue_nodes = 0
    due_soon_nodes = 0

    calendar: dict[str, dict[str, Any]] = {}
    week_due: list[dict[str, Any]] = []
    project_items: list[dict[str, Any]] = []

    for project in running:
        nodes = nodes_by_project.get(project.id, [])
        lagging = metrics.lagging_nodes(nodes, today)
        has_over = False
        open_dated: list[ProjectNode] = []

        for node in nodes:
            if node.status == "已完成":
                done_nodes += 1
            if node.status != "不适用":
                applicable_nodes += 1
            if _is_overdue(node, today):
                has_over = True
                overdue_nodes += 1
            if _is_open(node) and node.plan_date is not None:
                open_dated.append(node)
                if today <= node.plan_date <= window_end:
                    due_soon_nodes += 1

            if node.plan_date is not None and node.status != "不适用":
                day = node.plan_date.isoformat()
                overdue_days = (
                    (today - node.plan_date).days if _is_overdue(node, today) else 0
                )
                bucket = calendar.setdefault(day, {"count": 0, "overdue": 0, "items": []})
                bucket["count"] += 1
                if overdue_days:
                    bucket["overdue"] += 1
                bucket["items"].append(
                    {
                        **_base_item(project, node),
                        "status": node.status,
                        "overdue_days": overdue_days,
                    }
                )

            if _is_open(node) and node.plan_date is not None and node.plan_date <= window_end:
                overdue_days = (
                    (today - node.plan_date).days if node.plan_date < today else 0
                )
                week_due.append(
                    {
                        **_base_item(project, node),
                        "plan_date": node.plan_date.isoformat(),
                        "status": node.status,
                        "overdue_days": overdue_days,
                    }
                )

        if lagging > 0:
            lagging_projects += 1
        if has_over:
            focus_overdue += 1
        risk = lagging > 0 or has_over

        next_node = None
        if open_dated:
            next_node_obj = min(open_dated, key=lambda n: (n.plan_date, n.node_no))
            next_node = {
                "node_no": next_node_obj.node_no,
                "node_name": next_node_obj.name,
                "plan_date": next_node_obj.plan_date.isoformat(),
                "overdue": next_node_obj.plan_date < today,
            }

        project_items.append(
            {
                "project_id": project.id,
                "project_no": project.project_no,
                "project_name": project.name,
                "status": project.status,
                "risk": risk,
                "progress_pct": metrics.progress_pct(nodes),
                "owner": project.owner or "—",
                "next_node": next_node,
            }
        )

    for bucket in calendar.values():
        bucket["items"].sort(key=lambda item: (item["project_no"], item["node_no"]))
    week_due.sort(key=lambda item: (item["plan_date"], item["project_no"], item["node_no"]))
    project_items.sort(
        key=lambda item: (
            not item["risk"],
            item["next_node"] is None,
            item["next_node"]["plan_date"] if item["next_node"] else "",
            item["project_no"],
        )
    )

    # 与 metrics.progress_pct 同一 half-up 口径。
    completion_rate = (
        (done_nodes * 200 + applicable_nodes) // (2 * applicable_nodes)
        if applicable_nodes
        else None
    )
    focus_projects = sum(1 for item in project_items if item["risk"])
    overdue_history, history_complete_since = overdue_service.overview_history(db, today)

    return {
        "today": today.isoformat(),
        "kpis": {
            "running_projects": len(running),
            "lagging_projects": lagging_projects,
            "due_soon_nodes": due_soon_nodes,
            "overdue_nodes": overdue_nodes,
            "focus_projects": focus_projects,
            "focus_lagging": lagging_projects,
            "focus_overdue": focus_overdue,
            "completion_rate": completion_rate,
            "done_projects": done_projects,
        },
        "calendar": calendar,
        "week_due": week_due,
        "projects": project_items,
        "overdue_history": overdue_history,
        "history_complete_since": history_complete_since,
    }
