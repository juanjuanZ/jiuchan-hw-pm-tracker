import os
import subprocess
import sys
from datetime import timedelta

from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.auth import (
    COOKIE_NAME,
    generate_password,
    hash_password,
    hash_session_token,
    require_active_auth,
    verify_password,
)
from app.config import Settings
from app.db import create_engine_for, utcnow
from app.main import create_app
from app.models import Admin, AuthSession
from tests.conftest import REPO_ROOT, run_alembic


def _session(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


def _login(client, password, username="admin"):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def test_password_hash_is_salted_scrypt():
    hashed = hash_password("Demo-Pass-123")
    assert hashed.startswith("scrypt$")
    assert "Demo-Pass-123" not in hashed
    assert verify_password("Demo-Pass-123", hashed) is True
    assert verify_password("wrong", hashed) is False
    assert verify_password("Demo-Pass-123", "not-a-valid-hash") is False
    assert hash_password("Demo-Pass-123") != hashed


def test_generated_password_is_strong():
    password = generate_password()
    assert len(password) >= 16
    assert any(c.isupper() for c in password)
    assert any(c.islower() for c in password)
    assert any(c.isdigit() for c in password)
    assert any(not c.isalnum() for c in password)
    assert generate_password() != password


def test_login_rejects_unknown_user_and_wrong_password_uniformly(client, initial_password):
    resp = _login(client, "wrong-password")
    assert resp.status_code == 401
    assert resp.json() == {"detail": "invalid_credentials"}
    assert COOKIE_NAME not in resp.cookies

    resp = _login(client, initial_password, username="nobody")
    assert resp.status_code == 401
    assert resp.json() == {"detail": "invalid_credentials"}

    # No default password: a fresh database without admin rejects admin/admin.
    empty_db = Settings(
        session_secret="test-secret",
        tracker_db_path=str(client.app.state.settings.tracker_db_path) + ".empty",
        tracker_cookie_secure=False,
        tracker_cookie_path="/",
    )
    run_alembic(empty_db.tracker_db_path, "upgrade")
    empty_client = TestClient(create_app(empty_db))
    resp = _login(empty_client, "admin")
    assert resp.status_code == 401
    assert resp.json() == {"detail": "invalid_credentials"}


def test_login_cookie_attributes_secure_and_custom_path(settings, initial_password):
    secure_settings = Settings(
        session_secret="test-secret",
        tracker_db_path=settings.tracker_db_path,
        tracker_cookie_secure=True,
        tracker_cookie_path="/tracker",
    )
    client = TestClient(create_app(secure_settings))
    resp = _login(client, initial_password)
    assert resp.status_code == 200
    assert resp.json() == {
        "id": 1,
        "username": "admin",
        "display_name": "admin",
        "job_role": "产品经理",
        "role": "admin",
        "must_change_password": True,
        "onboarding_completed": False,
    }
    attrs = [part.strip().lower() for part in resp.headers["set-cookie"].split(";")]
    assert "httponly" in attrs
    assert "samesite=lax" in attrs
    assert "path=/tracker" in attrs
    assert "secure" in attrs
    assert "max-age=2592000" in attrs  # 720h = 30 天

    # Local/non-secure config omits the Secure attribute.
    local = TestClient(create_app(Settings(
        session_secret="test-secret",
        tracker_db_path=settings.tracker_db_path,
        tracker_cookie_secure=False,
        tracker_cookie_path="/",
    )))
    resp = _login(local, initial_password)
    local_attrs = [part.strip().lower() for part in resp.headers["set-cookie"].split(";")]
    assert "secure" not in local_attrs
    assert "httponly" in local_attrs
    assert "path=/" in local_attrs


def test_unauthenticated_requests_get_401(app):
    @app.get("/api/_probe")
    def probe(auth=Depends(require_active_auth)):
        return {"username": auth.admin.username}

    client = TestClient(app)
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/_probe").status_code == 401
    assert client.post("/api/auth/logout").status_code == 401
    assert client.post(
        "/api/auth/change-password",
        json={"current_password": "x", "new_password": "new-password"},
    ).status_code == 401


def test_must_change_password_gate_and_change_flow(app, initial_password):
    @app.get("/api/_probe")
    def probe(auth=Depends(require_active_auth)):
        return {"username": auth.admin.username}

    client = TestClient(app)
    assert _login(client, initial_password).status_code == 200

    me = client.get("/api/auth/me")
    assert me.status_code == 403
    assert me.json() == {"detail": "password_change_required"}

    blocked = client.get("/api/_probe")
    assert blocked.status_code == 403
    assert blocked.json() == {"detail": "password_change_required"}

    bad_current = client.post(
        "/api/auth/change-password",
        json={"current_password": "not-it", "new_password": "New-Pass-1234"},
    )
    assert bad_current.status_code == 400
    assert bad_current.json() == {"detail": "invalid_current_password"}

    short = client.post(
        "/api/auth/change-password",
        json={"current_password": initial_password, "new_password": "short"},
    )
    assert short.status_code == 400
    assert short.json() == {"detail": "password_too_short"}

    same = client.post(
        "/api/auth/change-password",
        json={"current_password": initial_password, "new_password": initial_password},
    )
    assert same.status_code == 400
    assert same.json() == {"detail": "password_unchanged"}

    changed = client.post(
        "/api/auth/change-password",
        json={"current_password": initial_password, "new_password": "New-Pass-1234"},
    )
    assert changed.status_code == 200
    assert changed.json() == {
        "id": 1,
        "username": "admin",
        "display_name": "admin",
        "job_role": "产品经理",
        "role": "admin",
        "must_change_password": False,
        "onboarding_completed": False,
    }
    assert client.get("/api/auth/me").status_code == 200
    assert client.get("/api/auth/me").json()["must_change_password"] is False
    assert client.get("/api/_probe").status_code == 200


def test_sessions_store_only_token_hash_with_expiry(settings, client, initial_password):
    resp = _login(client, initial_password)
    assert resp.status_code == 200
    token = client.cookies.get(COOKIE_NAME)
    assert token
    engine, db = _session(settings)
    try:
        rows = db.scalars(select(AuthSession)).all()
        assert len(rows) == 1
        row = rows[0]
        assert row.token_hash != token
        assert row.token_hash == hash_session_token(token, settings.session_secret)
        assert settings.tracker_session_ttl_hours == 720
        expected = utcnow() + timedelta(hours=720)
        assert abs((row.expires_at - expected).total_seconds()) < 60
    finally:
        db.close()
        engine.dispose()


def test_expired_session_rejected_and_removed(settings, client, initial_password):
    _login(client, initial_password)
    engine, db = _session(settings)
    try:
        row = db.scalar(select(AuthSession))
        row.expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
    finally:
        db.close()
        engine.dispose()
    assert client.get("/api/auth/me").status_code == 401
    engine, db = _session(settings)
    try:
        assert db.scalars(select(AuthSession)).all() == []
    finally:
        db.close()
        engine.dispose()


def test_logout_revokes_session(app, client, initial_password):
    _login(client, initial_password)
    token = client.cookies.get(COOKIE_NAME)
    resp = client.post("/api/auth/logout")
    assert resp.status_code == 200
    assert client.get("/api/auth/me").status_code == 401
    replay = TestClient(app, cookies={COOKIE_NAME: token})
    assert replay.get("/api/auth/me").status_code == 401


def test_change_password_revokes_other_sessions_and_old_password(
    settings, app, client, initial_password
):
    other = TestClient(app)
    assert _login(client, initial_password).status_code == 200
    assert _login(other, initial_password).status_code == 200
    engine, db = _session(settings)
    try:
        by_token = {
            row.token_hash: row.expires_at for row in db.scalars(select(AuthSession)).all()
        }
    finally:
        db.close()
        engine.dispose()
    current_expires = by_token[
        hash_session_token(client.cookies.get(COOKIE_NAME), settings.session_secret)
    ]
    resp = client.post(
        "/api/auth/change-password",
        json={"current_password": initial_password, "new_password": "New-Pass-1234"},
    )
    assert resp.status_code == 200
    assert COOKIE_NAME not in resp.cookies
    assert other.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me").status_code == 200
    engine, db = _session(settings)
    try:
        rows = db.scalars(select(AuthSession)).all()
        assert len(rows) == 1
        assert rows[0].expires_at == current_expires
    finally:
        db.close()
        engine.dispose()

    fresh = TestClient(app)
    assert _login(fresh, initial_password).status_code == 401
    relogin = _login(fresh, "New-Pass-1234")
    assert relogin.status_code == 200
    assert relogin.json()["must_change_password"] is False
    assert fresh.get("/api/auth/me").json()["must_change_password"] is False


def _run_cli(db_path, *args, secret="test-secret"):
    env = os.environ.copy()
    env["TRACKER_DB_PATH"] = str(db_path)
    env.pop("SESSION_SECRET", None)
    if secret is not None:
        env["SESSION_SECRET"] = secret
    return subprocess.run(
        [sys.executable, "-m", "app.cli", *args],
        cwd=REPO_ROOT,
        env=env,
        capture_output=True,
        text=True,
    )


def _last_line(output: str) -> str:
    lines = [line for line in output.splitlines() if line.strip()]
    return lines[-1].strip()


def test_cli_init_admin_one_time_password_and_reset(tmp_path, settings):
    db_path = settings.tracker_db_path
    result = _run_cli(db_path, "init-admin")
    assert result.returncode == 0, result.stderr
    password = _last_line(result.stdout)
    assert len(password) >= 16
    assert result.stdout.count(password) == 1
    assert password not in result.stderr

    engine, db = _session(settings)
    try:
        admin = db.scalar(select(Admin))
        assert admin.username == "admin"
        assert admin.must_change_password is True
        assert admin.password_hash.startswith("scrypt$")
        assert password not in admin.password_hash
    finally:
        db.close()
        engine.dispose()

    second = _run_cli(db_path, "init-admin")
    assert second.returncode != 0
    assert "reset-password" in second.stderr
    assert second.stdout.strip() == ""

    # Initial password works via API and enforces password change.
    client = TestClient(create_app(settings))
    resp = _login(client, password)
    assert resp.status_code == 200
    assert resp.json()["must_change_password"] is True
    changed = client.post(
        "/api/auth/change-password",
        json={"current_password": password, "new_password": "Changed-Pass-123"},
    )
    assert changed.status_code == 200

    reset = _run_cli(db_path, "reset-password")
    assert reset.returncode == 0, reset.stderr
    new_password = _last_line(reset.stdout)
    assert new_password != password
    assert reset.stdout.count(new_password) == 1
    assert new_password not in reset.stderr

    # Existing login session was revoked; old password no longer works.
    assert client.get("/api/auth/me").status_code == 401
    engine, db = _session(settings)
    try:
        admin = db.scalar(select(Admin))
        assert admin.must_change_password is True
        assert new_password not in admin.password_hash
        assert db.scalars(select(AuthSession)).all() == []
    finally:
        db.close()
        engine.dispose()

    fresh = TestClient(create_app(settings))
    assert _login(fresh, "Changed-Pass-123").status_code == 401
    relogin = _login(fresh, new_password)
    assert relogin.status_code == 200
    assert relogin.json()["must_change_password"] is True


def test_cli_error_cases(tmp_path, settings):
    # reset-password without admin
    result = _run_cli(settings.tracker_db_path, "reset-password")
    assert result.returncode != 0
    assert "init-admin" in result.stderr

    # Uninitialized database (existing but empty file and missing file)
    empty_file = tmp_path / "empty.db"
    empty_file.write_bytes(b"")
    result = _run_cli(empty_file, "init-admin")
    assert result.returncode != 0
    assert "alembic upgrade head" in result.stderr

    missing = tmp_path / "missing.db"
    result = _run_cli(missing, "init-admin")
    assert result.returncode != 0
    assert "alembic upgrade head" in result.stderr
    assert not missing.exists()

    # Missing SESSION_SECRET
    result = _run_cli(settings.tracker_db_path, "init-admin", secret=None)
    assert result.returncode != 0
    assert "SESSION_SECRET" in result.stderr
