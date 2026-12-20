from typing import Literal

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.api.projects import get_filters
from app.auth import AuthContext, get_db, require_active_auth
from app.services import overdue as overdue_service
from app.services import reports as report_service
from app.services.projects import ProjectFilters

router = APIRouter()

ExportFormat = Literal["xlsx", "csv"]


@router.get("/api/report/summary")
def report_summary(
    filters: ProjectFilters = Depends(get_filters),
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return report_service.build_summary(db, filters)


@router.get("/api/report/export")
def report_export(
    format: ExportFormat,
    filters: ProjectFilters = Depends(get_filters),
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    rows = report_service.export_rows(db, filters)
    if format == "xlsx":
        content = report_service.build_xlsx(rows)
        media_type = report_service.XLSX_MEDIA_TYPE
    else:
        content = report_service.build_csv(rows)
        media_type = report_service.CSV_MEDIA_TYPE
    filename = report_service.export_filename(format)
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/api/stats/overdue-history")
def stats_overdue_history(
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return overdue_service.overdue_history_payload(db)
