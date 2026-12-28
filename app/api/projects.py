from datetime import date
from typing import Any, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, field_validator, model_validator
from sqlalchemy.orm import Session

from app.auth import (
    AuthContext,
    actor_label,
    get_app_settings,
    get_db,
    require_active_auth,
    require_admin,
)
from app.config import Settings
from app.models import Project
from app.nodes import NODE_ROLES
from app.services import node_notifications
from app.services import operation_logs as operation_log_service
from app.services import projects as project_service
from app.services.projects import ProjectFilters

router = APIRouter()

FilterParam = Literal["running", "lagging", "due_soon"]
StageParam = Literal["立项", "EVT", "DVT"]
StatusParam = Literal["进行中", "后续工作", "暂停中", "已完成", "停止"]
NodeStatusParam = Literal["未开始", "进行中", "已完成", "不适用"]


def _plan_range_message(start: date | None, finish: date | None) -> str | None:
    return project_service.plan_range_message(start, finish)


class ProjectCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_no: str
    name: str
    model: str | None = ""
    owner: str | None = "—"
    owner_role: str | None = "产品经理"
    status: StatusParam = "进行中"
    plan_start_date: date | None = None
    plan_finish_date: date | None = None
    actual_finish_date: date | None = None
    risk_note: str | None = None
    next_follow_up: date | None = None
    owner_account_id: int | None = None

    @field_validator("project_no")
    @classmethod
    def _validate_project_no(cls, value: str) -> str:
        text = value.strip()
        if not text:
            raise ValueError("项目编号不能为空")
        if len(text) > 128:
            raise ValueError("项目编号不能超过 128 个字符")
        return text

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str) -> str:
        text = value.strip()
        if not text:
            raise ValueError("项目名称不能为空")
        if len(text) > 255:
            raise ValueError("项目名称不能超过 255 个字符")
        return text

    @field_validator("model")
    @classmethod
    def _normalize_model(cls, value: str | None) -> str:
        text = (value or "").strip()
        if text == "/":
            text = ""
        if len(text) > 128:
            raise ValueError("型号不能超过 128 个字符")
        return text

    @field_validator("owner")
    @classmethod
    def _normalize_owner(cls, value: str | None) -> str:
        text = (value or "").strip()
        if len(text) > 128:
            raise ValueError("项目负责人不能超过 128 个字符")
        return text or "—"

    @field_validator("owner_role")
    @classmethod
    def _normalize_owner_role(cls, value: str | None) -> str:
        text = (value or "").strip() or "产品经理"
        if text not in NODE_ROLES:
            raise ValueError("岗位不在可选范围内")
        return text

    @field_validator("risk_note")
    @classmethod
    def _normalize_risk_note(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None

    @model_validator(mode="after")
    def _validate_plan_range(self) -> "ProjectCreate":
        message = _plan_range_message(self.plan_start_date, self.plan_finish_date)
        if message is not None:
            raise ValueError(message)
        return self


class ProjectBatchDelete(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ids: list[int]

    @field_validator("ids")
    @classmethod
    def _validate_ids(cls, value: list[int]) -> list[int]:
        if not value:
            raise ValueError("至少选择一个项目")
        return value


class ProjectPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    owner: str | None = None
    owner_role: str | None = None
    status: StatusParam | None = None
    plan_start_date: date | None = None
    plan_finish_date: date | None = None
    actual_finish_date: date | None = None
    risk_note: str | None = None
    next_follow_up: date | None = None
    owner_account_id: int | None = None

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

    @field_validator("owner_role")
    @classmethod
    def _normalize_owner_role(cls, value: str | None) -> str:
        text = (value or "").strip() or "产品经理"
        if text not in NODE_ROLES:
            raise ValueError("岗位不在可选范围内")
        return text

    @field_validator("status")
    @classmethod
    def _validate_status(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("项目状态不能为空")
        return value

    @model_validator(mode="after")
    def _validate_plan_range(self) -> "ProjectPatch":
        message = _plan_range_message(self.plan_start_date, self.plan_finish_date)
        if message is not None:
            raise ValueError(message)
        return self


class NodePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    owner_name: str | None = None
    owner_role: str | None = None
    status: NodeStatusParam | None = None
    node_progress: int | None = None
    plan_start_date: date | None = None
    plan_date: date | None = None
    actual_start_date: date | None = None
    actual_date: date | None = None
    owner_account_id: int | None = None
    material_url: str | None = None
    reviewer_account_id: int | None = None
    reviewer_name: str | None = None

    @field_validator("owner_name")
    @classmethod
    def _normalize_owner_name(cls, value: str | None) -> str:
        text = (value or "").strip()
        if len(text) > 64:
            raise ValueError("节点负责人不能超过 64 个字符")
        return text

    @field_validator("owner_role")
    @classmethod
    def _validate_owner_role(cls, value: str | None) -> str:
        text = (value or "").strip()
        if not text:
            raise ValueError("岗位不能为空")
        if text not in NODE_ROLES:
            raise ValueError("岗位不在可选范围内")
        return text

    @field_validator("status")
    @classmethod
    def _validate_status(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("节点状态不能为空")
        return value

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
            raise ValueError(
                "至少提供一个可修改字段：owner_name、owner_role、owner_account_id、"
                "status、node_progress、plan_start_date、plan_date、actual_start_date、"
                "actual_date、material_url、reviewer_account_id、reviewer_name"
            )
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


@router.post("/api/projects", status_code=201)
def create_project(
    payload: ProjectCreate,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    return project_service.create_project(
        db,
        payload.model_dump(),
        explicit_fields=payload.model_fields_set,
        operator=actor_label(auth.admin),
        operator_account_id=auth.admin.id,
    )


@router.post("/api/projects/batch-delete")
def batch_delete_projects(
    payload: ProjectBatchDelete,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
    settings: Settings = Depends(get_app_settings),
):
    return project_service.delete_projects(
        db,
        payload.ids,
        operator=actor_label(auth.admin),
        operator_account_id=auth.admin.id,
        attachments_dir=settings.tracker_attachments_dir,
    )


@router.delete("/api/projects/{project_id}")
def delete_project(
    project_id: int,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
    settings: Settings = Depends(get_app_settings),
):
    return project_service.delete_project(
        db,
        project_id,
        operator=actor_label(auth.admin),
        operator_account_id=auth.admin.id,
        attachments_dir=settings.tracker_attachments_dir,
    )


@router.get("/api/projects/{project_id}/operation-logs")
def get_operation_logs(
    project_id: int,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return operation_log_service.get_operation_logs(
        db, project_id, limit=limit, offset=offset
    )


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
    changes = payload.model_dump(exclude_unset=True)
    if "plan_start_date" in changes or "plan_finish_date" in changes:
        existing = db.get(Project, project_id)
        if existing is not None:
            start = (
                changes["plan_start_date"]
                if "plan_start_date" in changes
                else existing.plan_start_date
            )
            finish = (
                changes["plan_finish_date"]
                if "plan_finish_date" in changes
                else existing.plan_finish_date
            )
            message = _plan_range_message(start, finish)
            if message is not None:
                raise HTTPException(status_code=422, detail=message)
    return project_service.update_project(
        db,
        project_id,
        changes,
        operator=actor_label(auth.admin),
        actor_id=auth.admin.id,
        actor_role=auth.admin.role,
        confirm=confirm,
    )


@router.patch("/api/projects/{project_id}/nodes/{node_no}")
def patch_node(
    project_id: int,
    node_no: int,
    payload: NodePatch,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
    settings: Settings = Depends(get_app_settings),
):
    pending: list = []
    result = project_service.update_node(
        db,
        project_id,
        node_no,
        payload.model_dump(exclude_unset=True),
        actor_id=auth.admin.id,
        actor_role=auth.admin.role,
        updated_by=actor_label(auth.admin),
        pending_notifications=pending,
    )
    for event in pending:
        background_tasks.add_task(
            node_notifications.deliver_external, db.get_bind(), event, settings
        )
    return result
