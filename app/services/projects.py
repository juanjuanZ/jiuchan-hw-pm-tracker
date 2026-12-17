from dataclasses import dataclass
from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Project, ProjectNode
from app.services import metrics
from app.services.metrics import today_shanghai


@dataclass(frozen=True)
class ProjectFilters:
    filter: str | None = None
    stage: str | None = None
    status: str | None = None


def _iso_date(value: date | None) -> str | None:
    return value.isoformat() if value is not None else None


def build_row(project: Project, nodes: list[ProjectNode], today: date) -> dict[str, Any]:
    lagging = metrics.lagging_nodes(nodes, today)
    flags = metrics.project_flags(project.status, project.plan_finish_date, lagging, today)
    return {
        "id": project.id,
        "project_no": project.project_no,
        "name": project.name,
        "model": project.model,
        "status": project.status,
        "owner": project.owner,
        "plan_finish_date": _iso_date(project.plan_finish_date),
        "actual_finish_date": _iso_date(project.actual_finish_date),
        "risk_note": project.risk_note,
        "next_follow_up": _iso_date(project.next_follow_up),
        "current_stage": metrics.current_stage(nodes),
        "progress_pct": metrics.progress_pct(nodes),
        "lagging_nodes": lagging,
        "phase_progress": metrics.phase_progress(nodes),
        "is_lagging": flags["is_lagging"],
        "is_overdue": flags["is_overdue"],
        "is_due_soon": flags["is_due_soon"],
        "created_at": project.created_at.isoformat(),
        "updated_at": project.updated_at.isoformat(),
    }


def _load_nodes_by_project(db: Session) -> dict[int, list[ProjectNode]]:
    result: dict[int, list[ProjectNode]] = {}
    for node in db.scalars(select(ProjectNode).order_by(ProjectNode.node_no)).all():
        result.setdefault(node.project_id, []).append(node)
    return result


def _matches(
    project: Project,
    row: dict[str, Any],
    nodes: list[ProjectNode],
    filters: ProjectFilters,
    today: date,
) -> bool:
    if filters.status is not None and project.status != filters.status:
        return False
    if filters.stage is not None and row["current_stage"] != filters.stage:
        return False
    if filters.filter is not None:
        if not metrics.is_running(project.status):
            return False
        if filters.filter == "lagging" and row["lagging_nodes"] <= 0:
            return False
        if filters.filter == "due_soon" and not metrics.has_due_soon_node(nodes, today):
            return False
    return True


def query_projects(
    db: Session,
    filters: ProjectFilters | None = None,
    *,
    today: date | None = None,
) -> list[tuple[dict[str, Any], Project, list[ProjectNode]]]:
    filters = filters or ProjectFilters()
    today = today or today_shanghai()
    nodes_by_project = _load_nodes_by_project(db)
    entries: list[tuple[dict[str, Any], Project, list[ProjectNode]]] = []
    for project in db.scalars(select(Project)).all():
        nodes = nodes_by_project.get(project.id, [])
        row = build_row(project, nodes, today)
        if _matches(project, row, nodes, filters, today):
            entries.append((row, project, nodes))
    entries.sort(
        key=lambda entry: (
            -entry[0]["lagging_nodes"],
            (
                entry[1].plan_finish_date is None,
                entry[1].plan_finish_date or date.max,
            ),
            entry[0]["project_no"],
            entry[0]["id"],
        )
    )
    return entries


def list_projects(
    db: Session,
    filters: ProjectFilters | None = None,
    *,
    today: date | None = None,
) -> list[dict[str, Any]]:
    return [row for row, _, _ in query_projects(db, filters, today=today)]
