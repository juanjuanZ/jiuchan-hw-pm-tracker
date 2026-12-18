from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, field_validator, model_validator
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import (
    AuthContext,
    actor_label,
    generate_password,
    get_db,
    hash_password,
    require_admin,
)
from app.db import utcnow
from app.models import AccountLog, Admin, AuthSession
from app.nodes import NODE_ROLES

router = APIRouter()


def _account_out(account: Admin) -> dict:
    return {
        "id": account.id,
        "username": account.username,
        "display_name": account.display_name,
        "job_role": account.job_role,
        "role": account.role,
        "is_active": account.is_active,
        "must_change_password": account.must_change_password,
        "last_login_at": (
            account.last_login_at.isoformat() if account.last_login_at is not None else None
        ),
    }


def _add_log(
    db: Session,
    actor: Admin,
    target: Admin,
    action: str,
    detail: str,
    now,
) -> None:
    db.add(
        AccountLog(
            actor_id=actor.id,
            actor_name=actor_label(actor),
            target_id=target.id,
            target_username=target.username,
            action=action,
            detail=detail[:255],
            created_at=now,
        )
    )


def _validate_display_name(value: str | None) -> str:
    if value is None:
        raise ValueError("显示名不能为空")
    text = value.strip()
    if not text:
        raise ValueError("显示名不能为空")
    if len(text) > 64:
        raise ValueError("显示名不能超过 64 个字符")
    return text


def _validate_job_role(value: str | None) -> str:
    if value is None:
        raise ValueError("岗位不能为空")
    text = value.strip()
    if text not in NODE_ROLES:
        raise ValueError("岗位不在可选范围内")
    return text


class AccountCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str
    display_name: str
    job_role: str
    role: Literal["admin", "member"] = "member"

    @field_validator("username")
    @classmethod
    def _validate_username(cls, value: str) -> str:
        text = value.strip()
        if not text:
            raise ValueError("用户名不能为空")
        if len(text) > 64:
            raise ValueError("用户名不能超过 64 个字符")
        return text

    @field_validator("display_name")
    @classmethod
    def _validate_display_name(cls, value: str) -> str:
        return _validate_display_name(value)

    @field_validator("job_role")
    @classmethod
    def _validate_job_role(cls, value: str) -> str:
        return _validate_job_role(value)


class AccountPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    display_name: str | None = None
    job_role: str | None = None
    role: Literal["admin", "member"] | None = None
    is_active: bool | None = None

    @field_validator("display_name")
    @classmethod
    def _validate_display_name(cls, value: str | None) -> str:
        return _validate_display_name(value)

    @field_validator("job_role")
    @classmethod
    def _validate_job_role(cls, value: str | None) -> str:
        return _validate_job_role(value)

    @field_validator("role")
    @classmethod
    def _validate_role(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("角色不能为空")
        return value

    @field_validator("is_active", mode="before")
    @classmethod
    def _validate_is_active(cls, value: bool | None) -> bool:
        if value is None:
            raise ValueError("启用状态不能为空")
        if type(value) is not bool:
            raise ValueError("启用状态需为布尔值")
        return value

    @model_validator(mode="after")
    def _require_any_field(self) -> "AccountPatch":
        if not self.model_fields_set:
            raise ValueError(
                "至少提供一个可修改字段：display_name、job_role、role、is_active"
            )
        return self


@router.get("/api/accounts")
def list_accounts(
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    accounts = db.scalars(select(Admin).order_by(Admin.id)).all()
    return {"items": [_account_out(account) for account in accounts]}


@router.post("/api/accounts", status_code=201)
def create_account(
    payload: AccountCreate,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    existing = db.scalar(select(Admin).where(Admin.username == payload.username))
    if existing is not None:
        raise HTTPException(status_code=409, detail="username_exists")
    now = utcnow()
    password = generate_password()
    account = Admin(
        username=payload.username,
        password_hash=hash_password(password),
        must_change_password=True,
        onboarding_completed=False,
        display_name=payload.display_name,
        job_role=payload.job_role,
        role=payload.role,
        is_active=True,
        updated_at=now,
    )
    db.add(account)
    try:
        db.flush()
        _add_log(db, auth.admin, account, "create", "", now)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="username_exists")
    except Exception:
        db.rollback()
        raise
    return {"account": _account_out(account), "initial_password": password}


@router.patch("/api/accounts/{account_id}")
def patch_account(
    account_id: int,
    payload: AccountPatch,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    target = db.get(Admin, account_id)
    if target is None:
        raise HTTPException(status_code=404, detail="account_not_found")
    actor = auth.admin
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("is_active") is False and target.id == actor.id:
        raise HTTPException(status_code=409, detail="cannot_disable_self")
    if changes.get("role") == "member" and target.id == actor.id:
        raise HTTPException(status_code=409, detail="cannot_demote_self")

    new_role = changes.get("role", target.role)
    new_active = changes.get("is_active", target.is_active)
    if (
        target.role == "admin"
        and target.is_active
        and not (new_role == "admin" and new_active)
    ):
        others = db.scalar(
            select(func.count())
            .select_from(Admin)
            .where(
                Admin.role == "admin",
                Admin.is_active.is_(True),
                Admin.id != target.id,
            )
        )
        if not others:
            raise HTTPException(status_code=409, detail="last_admin_required")

    now = utcnow()
    audit: list[tuple[str, str]] = []
    update_details: list[str] = []
    changed = False

    if "display_name" in changes and changes["display_name"] != target.display_name:
        update_details.append(f"display_name: {target.display_name}→{changes['display_name']}")
        target.display_name = changes["display_name"]
        changed = True
    if "job_role" in changes and changes["job_role"] != target.job_role:
        update_details.append(f"job_role: {target.job_role}→{changes['job_role']}")
        target.job_role = changes["job_role"]
        changed = True
    if update_details:
        audit.append(("update", "; ".join(update_details)))
    if "role" in changes and changes["role"] != target.role:
        audit.append(("change_role", f"role: {target.role}→{changes['role']}"))
        target.role = changes["role"]
        changed = True
    if "is_active" in changes and changes["is_active"] != target.is_active:
        old_active = target.is_active
        target.is_active = changes["is_active"]
        changed = True
        if old_active and not target.is_active:
            audit.append(("disable", "is_active: true→false"))
            db.execute(delete(AuthSession).where(AuthSession.admin_id == target.id))
        else:
            audit.append(("enable", "is_active: false→true"))

    if changed:
        target.updated_at = now
        for action, detail in audit:
            _add_log(db, actor, target, action, detail, now)
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    return {"account": _account_out(target)}


@router.post("/api/accounts/{account_id}/reset-password")
def reset_account_password(
    account_id: int,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    target = db.get(Admin, account_id)
    if target is None:
        raise HTTPException(status_code=404, detail="account_not_found")
    if target.id == auth.admin.id:
        raise HTTPException(status_code=409, detail="cannot_reset_self")
    now = utcnow()
    password = generate_password()
    target.password_hash = hash_password(password)
    target.must_change_password = True
    target.updated_at = now
    db.execute(delete(AuthSession).where(AuthSession.admin_id == target.id))
    _add_log(db, auth.admin, target, "reset_password", "", now)
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    return {"account": _account_out(target), "initial_password": password}
