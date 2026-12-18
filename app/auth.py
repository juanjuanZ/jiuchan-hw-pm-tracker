import hashlib
import hmac
import secrets
from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import Settings
from app.db import utcnow
from app.models import Admin, AuthSession

COOKIE_NAME = "tracker_session"
ADMIN_USERNAME = "admin"

_SCRYPT_N = 2**14
_SCRYPT_R = 8
_SCRYPT_P = 1
_PASSWORD_LENGTH = 20
_UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ"
_LOWER = "abcdefghijkmnopqrstuvwxyz"
_DIGITS = "23456789"
_SYMBOLS = "!@#$%^&*-_=+"
_PASSWORD_ALPHABET = _UPPER + _LOWER + _DIGITS + _SYMBOLS


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=32,
    )
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, n, r, p, salt_hex, digest_hex = stored.split("$")
        if scheme != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(digest_hex)
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=int(n),
            r=int(r),
            p=int(p),
            dklen=len(expected),
        )
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def generate_password() -> str:
    chars = [
        secrets.choice(_UPPER),
        secrets.choice(_LOWER),
        secrets.choice(_DIGITS),
        secrets.choice(_SYMBOLS),
        *(secrets.choice(_PASSWORD_ALPHABET) for _ in range(_PASSWORD_LENGTH - 4)),
    ]
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars)


def hash_session_token(token: str, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), token.encode("utf-8"), hashlib.sha256).hexdigest()


def create_admin(db: Session, username: str = ADMIN_USERNAME) -> str:
    password = generate_password()
    db.add(
        Admin(
            username=username,
            password_hash=hash_password(password),
            must_change_password=True,
            display_name=username,
            job_role="产品经理",
            role="admin",
            is_active=True,
            updated_at=utcnow(),
        )
    )
    db.commit()
    return password


def actor_label(account: Admin) -> str:
    return (account.display_name or "").strip() or account.username


def auth_user_payload(admin: Admin) -> dict:
    return {
        "id": admin.id,
        "username": admin.username,
        "display_name": admin.display_name,
        "job_role": admin.job_role,
        "role": admin.role,
        "must_change_password": admin.must_change_password,
        "onboarding_completed": admin.onboarding_completed,
    }


def reset_admin_password(db: Session, admin: Admin) -> str:
    password = generate_password()
    admin.password_hash = hash_password(password)
    admin.must_change_password = True
    admin.updated_at = utcnow()
    db.execute(delete(AuthSession).where(AuthSession.admin_id == admin.id))
    db.commit()
    return password


def get_db(request: Request):
    db = request.app.state.session_factory()
    try:
        yield db
    finally:
        db.close()


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


@dataclass
class AuthContext:
    admin: Admin
    session: AuthSession


def get_current_auth(
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> AuthContext:
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        raise HTTPException(status_code=401, detail="not_authenticated")
    token_hash = hash_session_token(token, settings.session_secret)
    session = db.scalar(select(AuthSession).where(AuthSession.token_hash == token_hash))
    if session is None:
        raise HTTPException(status_code=401, detail="not_authenticated")
    if session.expires_at <= utcnow():
        db.delete(session)
        db.commit()
        raise HTTPException(status_code=401, detail="not_authenticated")
    admin = db.get(Admin, session.admin_id)
    if admin is None or not admin.is_active:
        raise HTTPException(status_code=401, detail="not_authenticated")
    return AuthContext(admin=admin, session=session)


def require_active_auth(auth: AuthContext = Depends(get_current_auth)) -> AuthContext:
    if auth.admin.must_change_password:
        raise HTTPException(status_code=403, detail="password_change_required")
    return auth


def require_admin(auth: AuthContext = Depends(require_active_auth)) -> AuthContext:
    if auth.admin.role != "admin":
        raise HTTPException(status_code=403, detail="admin_required")
    return auth
