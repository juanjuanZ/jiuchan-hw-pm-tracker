from fastapi import APIRouter, BackgroundTasks, Depends, File, UploadFile
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.auth import (
    AuthContext,
    actor_label,
    get_app_settings,
    get_db,
    require_admin,
)
from app.config import Settings
from app.services import importer, node_notifications
from app.services.importer import MAX_FILE_BYTES, ImportResult, apply_import, parse_import

router = APIRouter()


@router.post("/api/import")
async def import_projects(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
    settings: Settings = Depends(get_app_settings),
):
    data = await file.read(MAX_FILE_BYTES + 1)
    parsed = parse_import(data, file.filename or "")
    if parsed.errors:
        payload = importer.result_to_dict(ImportResult(errors=parsed.errors))
        return JSONResponse(status_code=422, content=payload)
    pending: list = []
    result = apply_import(
        db,
        parsed.projects,
        actor=actor_label(auth.admin),
        operator_account_id=auth.admin.id,
        filename=file.filename or "",
        pending_notifications=pending,
    )
    for event in pending:
        background_tasks.add_task(
            node_notifications.deliver_external, db.get_bind(), event, settings
        )
    return importer.result_to_dict(result)
