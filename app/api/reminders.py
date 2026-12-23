from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, StrictBool
from sqlalchemy.orm import Session

from app.auth import AuthContext, get_db, require_active_auth
from app.services import reminders as reminder_service
from app.services.operation_logs import actor_name

router = APIRouter()

FilterParam = Literal["unread", "all"]


class ReminderSettingsPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    advance_days: Literal[1, 3, 7] | None = None
    in_app_enabled: StrictBool | None = None


def _settings_payload(advance_days: int, in_app_enabled: bool) -> dict:
    return {
        "advance_days": advance_days,
        "in_app_enabled": in_app_enabled,
    }


@router.get("/api/reminders/unread-count")
def unread_count(
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return {"unread_count": reminder_service.unread_count(db, auth.admin.id)}


@router.get("/api/reminders")
def list_reminders(
    filter: FilterParam = "all",
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return reminder_service.list_reminders(
        db, auth.admin.id, filter=filter, limit=limit, offset=offset
    )


@router.post("/api/reminders/read-all")
def mark_all_read(
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    updated = reminder_service.mark_all_read(db, auth.admin.id)
    return {
        "updated": updated,
        "unread_count": reminder_service.unread_count(db, auth.admin.id),
    }


@router.post("/api/reminders/{reminder_id}/read")
def mark_read(
    reminder_id: int,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    reminder = reminder_service.mark_read(db, auth.admin.id, reminder_id)
    if reminder is None:
        raise HTTPException(status_code=404, detail="reminder_not_found")
    return {
        "reminder": reminder_service.item_payload(reminder),
        "unread_count": reminder_service.unread_count(db, auth.admin.id),
    }


@router.get("/api/reminders/settings")
def get_reminder_settings(
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    advance_days, in_app_enabled = reminder_service.get_account_settings(
        db, auth.admin.id
    )
    return _settings_payload(advance_days, in_app_enabled)


@router.patch("/api/reminders/settings")
def patch_reminder_settings(
    payload: ReminderSettingsPatch,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    advance_days, in_app_enabled = reminder_service.update_account_settings(
        db,
        auth.admin.id,
        advance_days=payload.advance_days,
        in_app_enabled=payload.in_app_enabled,
        operator=actor_name(auth.admin),
        operator_account_id=auth.admin.id,
    )
    return _settings_payload(advance_days, in_app_enabled)
