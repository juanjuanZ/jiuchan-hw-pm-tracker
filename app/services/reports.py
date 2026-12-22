import csv
import io
from datetime import datetime
from typing import Any

from openpyxl import Workbook
from sqlalchemy.orm import Session

from app.nodes import PROJECT_STATUSES
from app.services import metrics
from app.services import projects as project_service
from app.services.projects import ProjectFilters

EXPORT_HEADERS = [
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

XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
CSV_MEDIA_TYPE = "text/csv; charset=utf-8"
SHEET_TITLE = "项目总表"


def now_shanghai() -> datetime:
    return datetime.now(metrics.SHANGHAI_TZ)


def _report_entries(
    db: Session, filters: ProjectFilters | None, today=None
) -> tuple[Any, list[tuple[dict[str, Any], Any, Any]]]:
    today = today or project_service.today_shanghai()
    entries = project_service.query_projects(db, filters, today=today)
    return today, entries


def build_summary(
    db: Session, filters: ProjectFilters | None = None, *, today=None
) -> dict[str, Any]:
    today, entries = _report_entries(db, filters, today)
    status_counts = {status: 0 for status in PROJECT_STATUSES}
    running = 0
    lagging = 0
    due_soon = 0
    rows = []
    for row, project, nodes in entries:
        rows.append(row)
        status_counts[project.status] = status_counts.get(project.status, 0) + 1
        if metrics.is_running(project.status):
            running += 1
            if row["lagging_nodes"] > 0:
                lagging += 1
            if metrics.has_due_soon_node(nodes, today):
                due_soon += 1
    return {
        "stats": {
            "total": len(rows),
            "status_counts": status_counts,
            "running": running,
            "lagging": lagging,
            "due_soon": due_soon,
        },
        "items": rows,
    }


def export_rows(
    db: Session, filters: ProjectFilters | None = None, *, today=None
) -> list[dict[str, Any]]:
    _, entries = _report_entries(db, filters, today)
    return [row for row, _, _ in entries]


def _owner_cell(row: dict[str, Any]) -> str | None:
    owner = row["owner"]
    name = (owner or "").strip()
    if not name or name == "—":
        return owner
    role = (row.get("owner_role") or "").strip() or "—"
    return f"{name} · {role}"


def _export_cells(row: dict[str, Any]) -> list[Any]:
    risk_note = row["risk_note"]
    return [
        row["project_no"],
        row["name"],
        row["model"] if row["model"] and row["model"].strip() else "—",
        "终止" if row["status"] == "停止" else row["status"],
        "结项" if row["current_stage"] == "全部阶段完成" else row["current_stage"],
        _owner_cell(row),
        row["plan_finish_date"] if row["plan_finish_date"] is not None else "—",
        row["actual_finish_date"] if row["actual_finish_date"] is not None else "—",
        row["progress_pct"] if row["progress_pct"] is not None else "—",
        row["lagging_nodes"],
        risk_note if risk_note and risk_note.strip() else "—",
        row["next_follow_up"] if row["next_follow_up"] is not None else "—",
    ]


def build_xlsx(rows: list[dict[str, Any]]) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = SHEET_TITLE
    sheet.append(EXPORT_HEADERS)
    for row in rows:
        sheet.append(_export_cells(row))
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def build_csv(rows: list[dict[str, Any]]) -> bytes:
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(EXPORT_HEADERS)
    for row in rows:
        writer.writerow(_export_cells(row))
    return buffer.getvalue().encode("utf-8-sig")


def export_filename(extension: str) -> str:
    stamp = now_shanghai().strftime("%Y%m%d-%H%M%S")
    return f"projects-{stamp}.{extension}"
