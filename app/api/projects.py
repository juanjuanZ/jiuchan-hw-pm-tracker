from typing import Literal

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth import AuthContext, get_db, require_active_auth
from app.services import projects as project_service
from app.services.projects import ProjectFilters

router = APIRouter()

FilterParam = Literal["running", "lagging", "due_soon"]
StageParam = Literal["立项", "EVT", "DVT"]
StatusParam = Literal["进行中", "后续工作", "暂停中", "已完成", "停止"]


def get_filters(
    filter: FilterParam | None = None,
    stage: StageParam | None = None,
    status: StatusParam | None = None,
) -> ProjectFilters:
    return ProjectFilters(filter=filter, stage=stage, status=status)


@router.get("/api/projects")
def list_projects(
    filters: ProjectFilters = Depends(get_filters),
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return {"items": project_service.list_projects(db, filters)}
