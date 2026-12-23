from datetime import timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.auth import verify_password
from app.db import create_engine_for, utcnow
from app.models import Admin, AuthSession, OperationLog
from app.nodes import ROLE_MIGRATION


def _db(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


def _create_account(client, username="alice", display_name="Alice", **extra):
    payload = {
        "username": username,
        "display_name": display_name,
        "job_role": "产品经理",
        **extra,
    }
    return client.post("/api/accounts", json=payload)


def _login(client, username, password):
    return client.post(
        "/api/auth/login", json={"username": username, "password": password}
    )


def _make_member(ready_client, app, username="alice", display_name="Alice",
                 job_role="产品经理", password="Member-Pass-123"):
    created = _create_account(
        ready_client, username=username, display_name=display_name, job_role=job_role
    )
    assert created.status_code == 201, created.text
    body = created.json()
    client = TestClient(app)
    login = _login(client, username, body["initial_password"])
    assert login.status_code == 200, login.text
    changed = client.post(
        "/api/auth/change-password",
        json={
            "current_password": body["initial_password"],
            "new_password": password,
        },
    )
    assert changed.status_code == 200, changed.text
    return client, body["account"], body["initial_password"]


def test_login_last_login_ttl_and_disabled_account(app, settings, ready_client):
    created = _create_account(ready_client, username="alice", display_name="Alice")
    assert created.status_code == 201, created.text
    account = created.json()["account"]
    initial_password = created.json()["initial_password"]

    member = TestClient(app)
    login = _login(member, "alice", initial_password)
    assert login.status_code == 200, login.text
    assert login.json() == {
        "id": account["id"],
        "username": "alice",
        "display_name": "Alice",
        "job_role": "产品经理",
        "role": "member",
        "must_change_password": True,
        "onboarding_completed": False,
    }
    assert "max-age=2592000" in login.headers["set-cookie"].lower()

    engine, db = _db(settings)
    try:
        row = db.get(Admin, account["id"])
        assert row.last_login_at is not None
        assert abs((row.last_login_at - utcnow()).total_seconds()) < 60
        session = db.scalar(
            select(AuthSession).where(AuthSession.admin_id == account["id"])
        )
        assert session is not None
        expected_expiry = session.created_at + timedelta(hours=720)
        assert abs((session.expires_at - expected_expiry).total_seconds()) < 2
    finally:
        db.close()
        engine.dispose()

    disabled = ready_client.patch(
        f"/api/accounts/{account['id']}", json={"is_active": False}
    )
    assert disabled.status_code == 200, disabled.text
    assert _login(member, "alice", initial_password).status_code == 403
    wrong = _login(member, "alice", "Wrong-Pass-123")
    assert wrong.status_code == 401
    assert wrong.json() == {"detail": "invalid_credentials"}
    disabled_login = _login(member, "alice", initial_password)
    assert disabled_login.json() == {"detail": "account_disabled"}

    enabled = ready_client.patch(
        f"/api/accounts/{account['id']}", json={"is_active": True}
    )
    assert enabled.status_code == 200, enabled.text
    assert _login(member, "alice", initial_password).status_code == 200


def test_change_password_works_for_admin_and_member(app, ready_client):
    admin_change = ready_client.post(
        "/api/auth/change-password",
        json={
            "current_password": "Admin-Pass-123",
            "new_password": "Admin-Pass-456",
        },
    )
    assert admin_change.status_code == 200, admin_change.text
    assert admin_change.json() == {
        "id": 1,
        "username": "admin",
        "display_name": "admin",
        "job_role": "产品经理",
        "role": "admin",
        "must_change_password": False,
        "onboarding_completed": False,
    }

    created = _create_account(ready_client, username="alice", display_name="Alice")
    account = created.json()["account"]
    initial = created.json()["initial_password"]
    member = TestClient(app)
    assert _login(member, "alice", initial).status_code == 200
    blocked = member.get("/api/auth/me")
    assert blocked.status_code == 403
    assert blocked.json() == {"detail": "password_change_required"}

    changed = member.post(
        "/api/auth/change-password",
        json={"current_password": initial, "new_password": "Member-Pass-123"},
    )
    assert changed.status_code == 200, changed.text
    assert changed.json() == {
        "id": account["id"],
        "username": "alice",
        "display_name": "Alice",
        "job_role": "产品经理",
        "role": "member",
        "must_change_password": False,
        "onboarding_completed": False,
    }
    me = member.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["must_change_password"] is False
    assert me.json()["role"] == "member"


def test_accounts_api_requires_admin(app, ready_client):
    member, _, _ = _make_member(ready_client, app)
    assert member.get("/api/accounts").status_code == 403
    assert member.get("/api/accounts").json() == {"detail": "admin_required"}
    assert _create_account(member, username="bob", display_name="Bob").status_code == 403
    assert member.patch("/api/accounts/1", json={"display_name": "X"}).status_code == 403
    assert member.post("/api/accounts/1/reset-password").status_code == 403


def test_create_account_validation_list_and_audit(settings, ready_client):
    created = _create_account(
        ready_client,
        username="  alice  ",
        display_name="  Alice  ",
        job_role="品质主管",
        role="member",
    )
    assert created.status_code == 201, created.text
    body = created.json()
    account = body["account"]
    password = body["initial_password"]
    assert len(password) >= 8
    assert account["username"] == "alice"
    assert account["display_name"] == "Alice"
    assert account["job_role"] == "品质主管"
    assert account["role"] == "member"
    assert account["is_active"] is True
    assert account["must_change_password"] is True
    assert account["last_login_at"] is None

    duplicate = _create_account(ready_client, username="alice", display_name="Alice")
    assert duplicate.status_code == 409
    assert duplicate.json() == {"detail": "username_exists"}

    for payload in (
        {"username": "bob", "display_name": "Bob", "extra": 1},
        {"username": "bob", "display_name": "Bob", "job_role": "不存在"},
        *(
            {"username": "bob", "display_name": "Bob", "job_role": old}
            for old in ROLE_MIGRATION
            if old not in ("产品经理", "生产总监")
        ),
        {"username": "bob", "display_name": "Bob", "role": "owner"},
        {"username": "   ", "display_name": "Bob"},
        {"username": "bob", "display_name": "   "},
    ):
        resp = ready_client.post("/api/accounts", json=payload)
        assert resp.status_code == 422, resp.text

    disabled = _create_account(ready_client, username="carol", display_name="Carol")
    ready_client.patch(
        f"/api/accounts/{disabled.json()['account']['id']}",
        json={"is_active": False},
    )
    listing = ready_client.get("/api/accounts")
    assert listing.status_code == 200
    items = listing.json()["items"]
    assert [item["username"] for item in items] == ["admin", "alice", "carol"]
    assert items[2]["is_active"] is False
    assert set(items[0]) == {
        "id",
        "username",
        "display_name",
        "job_role",
        "role",
        "is_active",
        "must_change_password",
        "last_login_at",
    }
    serialized = listing.text
    assert password not in serialized
    assert disabled.json()["initial_password"] not in serialized

    engine, db = _db(settings)
    try:
        row = db.get(Admin, account["id"])
        assert verify_password(password, row.password_hash)
        logs = db.scalars(
            select(OperationLog)
            .where(OperationLog.module == "账号", OperationLog.target_id == account["id"])
            .order_by(OperationLog.id)
        ).all()
        create_logs = [log for log in logs if log.action == "新增"]
        assert len(create_logs) == 1
        assert create_logs[0].operator_account_id == 1
        assert create_logs[0].operator_name == "admin"
        assert create_logs[0].target_type == "account"
        assert create_logs[0].target_name == "alice Alice"
        assert create_logs[0].detail is None
        text = "".join(
            f"{log.target_name}{log.detail or ''}{log.old_value or ''}{log.new_value or ''}"
            for log in db.scalars(select(OperationLog)).all()
        )
        assert password not in text
    finally:
        db.close()
        engine.dispose()


def test_patch_account_audit_disable_enable_and_role_sessions(app, settings, ready_client):
    member, member_account, initial = _make_member(ready_client, app, username="alice")
    created_admin = _create_account(
        ready_client, username="dave", display_name="Dave", role="admin"
    )
    assert created_admin.status_code == 201, created_admin.text
    admin_account = created_admin.json()["account"]

    changed = ready_client.patch(
        f"/api/accounts/{member_account['id']}",
        json={"display_name": "Alice New", "job_role": "结构工程师"},
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["account"]["display_name"] == "Alice New"
    assert changed.json()["account"]["job_role"] == "结构工程师"

    engine, db = _db(settings)
    try:
        account = db.get(Admin, member_account["id"])
        account.role = "admin"
        db.commit()
    finally:
        db.close()
        engine.dispose()
    member_admin_session = member.get("/api/accounts")
    assert member_admin_session.status_code == 200

    engine, db = _db(settings)
    try:
        before_sessions = db.scalars(
            select(AuthSession).where(AuthSession.admin_id == member_account["id"])
        ).all()
        assert len(before_sessions) >= 1
        account = db.get(Admin, member_account["id"])
        account.role = "member"
        db.commit()
    finally:
        db.close()
        engine.dispose()

    demoted_self = ready_client.patch(
        "/api/accounts/1", json={"role": "member", "is_active": True}
    )
    assert demoted_self.status_code == 409
    assert demoted_self.json() == {"detail": "cannot_demote_self"}
    disabled_self = ready_client.patch("/api/accounts/1", json={"is_active": False})
    assert disabled_self.status_code == 409
    assert disabled_self.json() == {"detail": "cannot_disable_self"}
    reset_self = ready_client.post("/api/accounts/1/reset-password")
    assert reset_self.status_code == 409
    assert reset_self.json() == {"detail": "cannot_reset_self"}

    promoted = ready_client.patch(
        f"/api/accounts/{member_account['id']}", json={"role": "admin"}
    )
    assert promoted.status_code == 200, promoted.text
    assert promoted.json()["account"]["role"] == "admin"

    engine, db = _db(settings)
    try:
        after_sessions = db.scalars(
            select(AuthSession).where(AuthSession.admin_id == member_account["id"])
        ).all()
        assert len(after_sessions) == len(before_sessions)
    finally:
        db.close()
        engine.dispose()
    assert member.get("/api/accounts").status_code == 200

    disabled = ready_client.patch(
        f"/api/accounts/{member_account['id']}", json={"is_active": False}
    )
    assert disabled.status_code == 200, disabled.text
    assert disabled.json()["account"]["is_active"] is False
    engine, db = _db(settings)
    try:
        assert db.scalars(
            select(AuthSession).where(AuthSession.admin_id == member_account["id"])
        ).all() == []
        assert db.scalars(
            select(AuthSession).where(AuthSession.admin_id == 1)
        ).all() != []
    finally:
        db.close()
        engine.dispose()
    assert member.get("/api/auth/me").status_code == 401
    assert _login(member, "alice", "Member-Pass-123").status_code == 403

    enabled = ready_client.patch(
        f"/api/accounts/{member_account['id']}", json={"is_active": True}
    )
    assert enabled.status_code == 200, enabled.text
    assert enabled.json()["account"]["is_active"] is True

    reset = ready_client.post(f"/api/accounts/{admin_account['id']}/reset-password")
    assert reset.status_code == 200, reset.text
    assert reset.json()["account"]["must_change_password"] is True
    new_password = reset.json()["initial_password"]
    assert _login(TestClient(app), "dave", new_password).status_code == 200
    assert _login(member, "alice", initial).status_code == 401

    engine, db = _db(settings)
    try:
        logs = db.scalars(
            select(OperationLog)
            .where(
                OperationLog.module == "账号",
                OperationLog.target_id == member_account["id"],
            )
            .order_by(OperationLog.id)
        ).all()
        assert logs[0].action == "新增"
        rows = [
            (log.action, log.field, log.old_value, log.new_value)
            for log in logs[1:]
        ]
        assert rows == [
            ("编辑", "显示名", "Alice", "Alice New"),
            ("编辑", "岗位", "产品经理", "结构工程师"),
            ("编辑", "角色", "成员", "管理员"),
            ("编辑", "启用状态", "启用", "停用"),
            ("编辑", "启用状态", "停用", "启用"),
        ]
        assert all(log.operator_account_id == 1 for log in logs)
        assert all(log.operator_name == "admin" for log in logs)
        assert all(log.target_name == "alice Alice New" for log in logs[2:])
        reset_log = db.scalar(
            select(OperationLog)
            .where(
                OperationLog.module == "账号",
                OperationLog.target_id == admin_account["id"],
                OperationLog.action == "重置口令",
            )
        )
        assert reset_log.operator_name == "admin"
        assert reset_log.operator_account_id == 1
        assert reset_log.target_name == "dave Dave"
        assert reset_log.detail is None
        assert new_password not in (reset_log.detail or "")
    finally:
        db.close()
        engine.dispose()


def test_display_name_boundary_64_and_65(ready_client):
    name64 = "名" * 64
    name65 = "名" * 65

    created = _create_account(ready_client, username="maxname", display_name=name64)
    assert created.status_code == 201, created.text
    account = created.json()["account"]
    assert account["display_name"] == name64
    account_id = account["id"]

    too_long = _create_account(
        ready_client, username="toolong", display_name=name65
    )
    assert too_long.status_code == 422, too_long.text
    assert "显示名不能超过 64 个字符" in too_long.text

    patched = ready_client.patch(
        f"/api/accounts/{account_id}", json={"display_name": name64}
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["account"]["display_name"] == name64

    patch_too_long = ready_client.patch(
        f"/api/accounts/{account_id}", json={"display_name": name65}
    )
    assert patch_too_long.status_code == 422, patch_too_long.text
    assert "显示名不能超过 64 个字符" in patch_too_long.text


def test_patch_account_not_found_validation_and_password_reset_revokes_target(
    app, settings, ready_client
):
    missing = ready_client.patch("/api/accounts/9999", json={"display_name": "X"})
    assert missing.status_code == 404
    assert missing.json() == {"detail": "account_not_found"}
    missing_reset = ready_client.post("/api/accounts/9999/reset-password")
    assert missing_reset.status_code == 404
    assert missing_reset.json() == {"detail": "account_not_found"}

    created = _create_account(ready_client, username="alice", display_name="Alice")
    account_id = created.json()["account"]["id"]
    initial = created.json()["initial_password"]
    member = TestClient(app)
    assert _login(member, "alice", initial).status_code == 200
    other = TestClient(app)
    assert _login(other, "alice", initial).status_code == 200

    for body in (
        {},
        {"unknown": 1},
        {"display_name": None},
        {"job_role": None},
        {"role": None},
        {"is_active": None},
        {"display_name": "  "},
        {"job_role": "不存在"},
        *(
            {"job_role": old}
            for old in ROLE_MIGRATION
            if old not in ("产品经理", "生产总监")
        ),
        {"role": "owner"},
        {"is_active": "yes"},
    ):
        resp = ready_client.patch(f"/api/accounts/{account_id}", json=body)
        assert resp.status_code == 422, resp.text

    reset = ready_client.post(f"/api/accounts/{account_id}/reset-password")
    assert reset.status_code == 200, reset.text
    new_password = reset.json()["initial_password"]
    assert new_password != initial
    assert member.get("/api/auth/me").status_code == 401
    assert other.get("/api/auth/me").status_code == 401
    assert _login(TestClient(app), "alice", initial).status_code == 401
    fresh = TestClient(app)
    login = _login(fresh, "alice", new_password)
    assert login.status_code == 200
    assert login.json()["must_change_password"] is True
    assert ready_client.get("/api/auth/me").status_code == 200

    engine, db = _db(settings)
    try:
        sessions = db.scalars(
            select(AuthSession).where(AuthSession.admin_id == account_id)
        ).all()
        assert len(sessions) == 1
    finally:
        db.close()
        engine.dispose()
