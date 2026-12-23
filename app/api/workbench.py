import re
from datetime import date

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, field_validator, model_validator
from sqlalchemy.orm import Session

from app.auth import AuthContext, get_db, require_active_auth
from app.services import workbench as workbench_service
from app.services.operation_logs import actor_name

router = APIRouter()

TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def _clean_title(value: str | None) -> str:
    if value is None:
        raise ValueError("待办标题不能为空")
    text = value.strip()
    if not text:
        raise ValueError("待办标题不能为空")
    if len(text) > 255:
        raise ValueError("待办标题不能超过 255 个字符")
    return text


def _clean_due_time(value: str | None) -> str | None:
    if value is None:
        return None
    if not TIME_RE.fullmatch(value):
        raise ValueError("时间格式应为 HH:MM")
    return value


class TodoCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str
    due_date: date | None = None
    due_time: str | None = None
    project_id: int | None = None
    node_no: int | None = None

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        return _clean_title(value)

    @field_validator("due_time")
    @classmethod
    def _validate_due_time(cls, value: str | None) -> str | None:
        return _clean_due_time(value)

    @model_validator(mode="after")
    def _validate_pairs(self) -> "TodoCreate":
        if self.due_time is not None and self.due_date is None:
            raise ValueError("设置时间前请先选择截止日")
        if self.node_no is not None and self.project_id is None:
            raise ValueError("关联节点前请先选择项目")
        return self


class TodoPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = None
    due_date: date | None = None
    due_time: str | None = None
    project_id: int | None = None
    node_no: int | None = None
    completed: bool | None = None

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str | None) -> str:
        return _clean_title(value)

    @field_validator("due_time")
    @classmethod
    def _validate_due_time(cls, value: str | None) -> str | None:
        return _clean_due_time(value)

    @model_validator(mode="after")
    def _validate_completed(self) -> "TodoPatch":
        if "completed" in self.model_fields_set and self.completed is None:
            raise ValueError("completed 不能为空")
        return self


class FollowPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pinned: bool


@router.get("/api/workbench")
def get_workbench(
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return workbench_service.build_workbench(db, auth.admin.id)


@router.post("/api/workbench/todos", status_code=201)
def create_todo(
    payload: TodoCreate,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return workbench_service.create_todo(
        db,
        auth.admin.id,
        payload.model_dump(),
        operator=actor_name(auth.admin),
        operator_account_id=auth.admin.id,
    )


@router.patch("/api/workbench/todos/{todo_id}")
def update_todo(
    todo_id: int,
    payload: TodoPatch,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return workbench_service.update_todo(
        db,
        auth.admin.id,
        todo_id,
        payload.model_dump(exclude_unset=True),
        operator=actor_name(auth.admin),
        operator_account_id=auth.admin.id,
    )


@router.delete("/api/workbench/todos/{todo_id}")
def delete_todo(
    todo_id: int,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return workbench_service.delete_todo(
        db,
        auth.admin.id,
        todo_id,
        operator=actor_name(auth.admin),
        operator_account_id=auth.admin.id,
    )


@router.get("/api/workbench/follows")
def list_follows(
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return workbench_service.list_follows(db, auth.admin.id)


@router.put("/api/workbench/follows/{project_id}")
def follow_project(
    project_id: int,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return workbench_service.follow_project(
        db,
        auth.admin.id,
        project_id,
        operator=actor_name(auth.admin),
        operator_account_id=auth.admin.id,
    )


@router.delete("/api/workbench/follows/{project_id}")
def unfollow_project(
    project_id: int,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return workbench_service.unfollow_project(
        db,
        auth.admin.id,
        project_id,
        operator=actor_name(auth.admin),
        operator_account_id=auth.admin.id,
    )


@router.patch("/api/workbench/follows/{project_id}")
def pin_follow(
    project_id: int,
    payload: FollowPatch,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    return workbench_service.pin_follow(
        db,
        auth.admin.id,
        project_id,
        payload.pinned,
        operator=actor_name(auth.admin),
        operator_account_id=auth.admin.id,
    )
