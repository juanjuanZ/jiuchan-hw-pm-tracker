from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth import AuthContext, get_db, require_active_auth
from app.services import home as home_service

router = APIRouter()


@router.get("/api/home/overview")
def home_overview(
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return home_service.build_overview(db)
