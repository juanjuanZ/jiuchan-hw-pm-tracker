import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.auth import (
    COOKIE_NAME,
    AuthContext,
    actor_label,
    auth_user_payload,
    get_app_settings,
    get_current_auth,
    get_db,
    hash_password,
    hash_session_token,
    require_active_auth,
    verify_password,
)
from app.config import Settings
from app.db import utcnow
from app.models import Admin, AuthSession
from app.services.operation_logs import actor_name, record_operation

router = APIRouter()


class LoginRequest(BaseModel):
    username: str
    password: str


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


@router.post("/api/auth/login")
def login(
    payload: LoginRequest,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    admin = db.scalar(select(Admin).where(Admin.username == payload.username))
    if admin is None:
        record_operation(
            db,
            module="登录",
            action="登录失败",
            target_type="login",
            target_name=payload.username,
            operator=payload.username,
            detail="账号不存在",
        )
        db.commit()
        raise HTTPException(status_code=401, detail="invalid_credentials")
    if not verify_password(payload.password, admin.password_hash):
        record_operation(
            db,
            module="登录",
            action="登录失败",
            target_type="login",
            target_name=admin.username,
            operator=actor_name(admin),
            operator_account_id=admin.id,
            detail="密码错误",
        )
        db.commit()
        raise HTTPException(status_code=401, detail="invalid_credentials")
    if not admin.is_active:
        record_operation(
            db,
            module="登录",
            action="登录失败",
            target_type="login",
            target_name=admin.username,
            operator=actor_name(admin),
            operator_account_id=admin.id,
            detail="账号已停用",
        )
        db.commit()
        raise HTTPException(status_code=403, detail="account_disabled")
    now = utcnow()
    admin.last_login_at = now
    record_operation(
        db,
        module="登录",
        action="登录成功",
        target_type="login",
        target_name=admin.username,
        operator=actor_name(admin),
        operator_account_id=admin.id,
        created_at=now,
    )
    token = secrets.token_urlsafe(32)
    max_age = settings.tracker_session_ttl_hours * 3600
    db.add(
        AuthSession(
            token_hash=hash_session_token(token, settings.session_secret),
            admin_id=admin.id,
            expires_at=now + timedelta(hours=settings.tracker_session_ttl_hours),
            created_at=now,
        )
    )
    db.commit()
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        max_age=max_age,
        path=settings.tracker_cookie_path,
        secure=settings.tracker_cookie_secure,
        httponly=True,
        samesite="lax",
    )
    return auth_user_payload(admin)


@router.post("/api/auth/logout")
def logout(
    response: Response,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    db.delete(auth.session)
    record_operation(
        db,
        module="登录",
        action="登出",
        target_type="login",
        target_name=auth.admin.username,
        operator=actor_label(auth.admin),
        operator_account_id=auth.admin.id,
    )
    db.commit()
    response.delete_cookie(
        key=COOKIE_NAME,
        path=settings.tracker_cookie_path,
        secure=settings.tracker_cookie_secure,
        httponly=True,
        samesite="lax",
    )
    return {"ok": True}


@router.post("/api/auth/change-password")
def change_password(
    payload: ChangePasswordRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    admin = auth.admin
    if not verify_password(payload.current_password, admin.password_hash):
        raise HTTPException(status_code=400, detail="invalid_current_password")
    if len(payload.new_password) < 8:
        raise HTTPException(status_code=400, detail="password_too_short")
    if payload.new_password == payload.current_password:
        raise HTTPException(status_code=400, detail="password_unchanged")
    first_login = admin.must_change_password
    admin.password_hash = hash_password(payload.new_password)
    admin.must_change_password = False
    admin.updated_at = utcnow()
    record_operation(
        db,
        module="登录",
        action="改密",
        target_type="login",
        target_name=admin.username,
        operator=actor_label(admin),
        operator_account_id=admin.id,
        detail="首次登录改密" if first_login else None,
    )
    db.execute(
        delete(AuthSession).where(
            AuthSession.admin_id == admin.id,
            AuthSession.id != auth.session.id,
        )
    )
    db.commit()
    return auth_user_payload(admin)


@router.get("/api/auth/me")
def me(auth: AuthContext = Depends(require_active_auth)):
    return auth_user_payload(auth.admin)


@router.post("/api/auth/onboarding/complete")
def complete_onboarding(
    auth: AuthContext = Depends(require_active_auth),
    db: Session = Depends(get_db),
):
    admin = auth.admin
    if not admin.onboarding_completed:
        admin.onboarding_completed = True
        admin.updated_at = utcnow()
        record_operation(
            db,
            module="登录",
            action="其他",
            target_type="login",
            target_name=admin.username,
            operator=actor_label(admin),
            operator_account_id=admin.id,
            detail="完成首次登录引导",
        )
        db.commit()
    return {"onboarding_completed": True}
