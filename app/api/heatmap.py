from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth import AuthContext, get_db, require_active_auth
from app.services import overdue as overdue_service

router = APIRouter()


@router.get("/api/heatmap/day")
def heatmap_day(
    day: date = Query(..., alias="date"),
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return overdue_service.build_day(db, day)
