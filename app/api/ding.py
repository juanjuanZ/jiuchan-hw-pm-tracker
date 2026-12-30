from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.auth import AuthContext, get_app_settings, get_db, require_active_auth
from app.config import Settings
from app.services import ding as ding_service

router = APIRouter()


class DingTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: int
    node_no: int


class DingPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[DingTarget] = Field(min_length=1, max_length=100)


class DingSendItem(DingTarget):
    message: str


class DingSendRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[DingSendItem] = Field(min_length=1)


@router.post("/api/ding/preview")
def preview(
    payload: DingPreviewRequest,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
    settings: Settings = Depends(get_app_settings),
):
    return ding_service.preview(
        db, auth.admin, [item.model_dump() for item in payload.items], settings
    )


@router.post("/api/ding/send")
def send(
    payload: DingSendRequest,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
    settings: Settings = Depends(get_app_settings),
):
    if len(payload.items) > ding_service.BATCH_LIMIT:
        raise HTTPException(status_code=400, detail=ding_service.BATCH_LIMIT_MSG)
    return ding_service.send(
        db, auth.admin, [item.model_dump() for item in payload.items], settings
    )
