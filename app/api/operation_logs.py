from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy.orm import Session

from app.auth import AuthContext, get_db, require_active_auth, require_admin
from app.services import operation_logs as operation_log_service
from app.services.operation_logs import actor_name, record_operation

router = APIRouter()


class ExportLogPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
    ]
    detail: str | None = Field(default=None, max_length=512)


@router.get("/api/operation-logs")
def list_operation_logs(
    start: date | None = None,
    end: date | None = None,
    module: str | None = None,
    action: str | None = None,
    operator: str | None = None,
    q: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    return operation_log_service.list_operation_logs(
        db,
        start_date=start,
        end_date=end,
        module=module or None,
        action=action or None,
        operator=operator or None,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.get("/api/operation-logs/operators")
def list_operation_log_operators(
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    return operation_log_service.list_operators(db)


@router.post("/api/operation-logs/export")
def log_export(
    payload: ExportLogPayload,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    record_operation(
        db,
        module="导出",
        action="导出",
        target_type="export",
        target_name=payload.target_name.strip(),
        operator=actor_name(auth.admin),
        operator_account_id=auth.admin.id,
        detail=payload.detail,
    )
    db.commit()
    return {"ok": True}
