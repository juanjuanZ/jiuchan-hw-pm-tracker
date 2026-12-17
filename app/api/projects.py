from datetime import date
from typing import Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, field_validator, model_validator
from sqlalchemy.orm import Session

from app.auth import AuthContext, get_db, require_active_auth
from app.services import projects as project_service
from app.services.projects import ProjectFilters

router = APIRouter()

FilterParam = Literal["running", "lagging", "due_soon"]
StageParam = Literal["立项", "EVT", "DVT"]
StatusParam = Literal["进行中", "后续工作", "暂停中", "已完成", "停止"]


class ProjectPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    owner: str | None = None
    status: StatusParam | None = None
    plan_start_date: date | None = None
    plan_finish_date: date | None = None
    actual_finish_date: date | None = None
    risk_note: str | None = None
    next_follow_up: date | None = None

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str | None) -> str:
        if value is None or not value.strip():
            raise ValueError("项目名称不能为空")
        return value.strip()

    @field_validator("owner")
    @classmethod
    def _normalize_owner(cls, value: str | None) -> str:
        return (value or "").strip() or "—"

    @field_validator("status")
    @classmethod
    def _validate_status(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("项目状态不能为空")
        return value


class NodePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    owner_name: str | None = None
    plan_start_date: date | None = None
    node_progress: int | None = None

    @field_validator("owner_name")
    @classmethod
    def _normalize_owner_name(cls, value: str | None) -> str:
        text = (value or "").strip()
        if len(text) > 64:
            raise ValueError("节点负责人不能超过 64 个字符")
        return text

    @field_validator("node_progress", mode="before")
    @classmethod
    def _validate_node_progress(cls, value: Any) -> int | None:
        if value is None:
            return None
        if type(value) is not int or not 0 <= value <= 100:
            raise ValueError("节点进度需为 0–100 的整数")
        return value

    @model_validator(mode="after")
    def _require_any_field(self) -> "NodePatch":
        if not self.model_fields_set:
            raise ValueError("至少提供 owner_name、plan_start_date 或 node_progress")
        return self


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


@router.get("/api/projects/{project_id}")
def get_project(
    project_id: int,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return project_service.get_project_detail(db, project_id)


@router.patch("/api/projects/{project_id}")
def patch_project(
    project_id: int,
    payload: ProjectPatch,
    confirm: bool = False,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return project_service.update_project(
        db,
        project_id,
        payload.model_dump(exclude_unset=True),
        operator=auth.admin.username,
        confirm=confirm,
    )


@router.patch("/api/projects/{project_id}/nodes/{node_no}")
def patch_node(
    project_id: int,
    node_no: int,
    payload: NodePatch,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return project_service.update_node(
        db, project_id, node_no, payload.model_dump(exclude_unset=True)
    )
