import sqlite3

from fastapi.testclient import TestClient

from app.auth import hash_password


def test_me_defaults_onboarding_not_completed(ready_client):
    resp = ready_client.get("/api/auth/me")
    assert resp.status_code == 200
    assert resp.json() == {
        "id": 1,
        "username": "admin",
        "display_name": "admin",
        "job_role": "产品经理",
        "role": "admin",
        "must_change_password": False,
        "onboarding_completed": False,
    }


def test_complete_onboarding_persists_and_is_idempotent(ready_client):
    first = ready_client.post("/api/auth/onboarding/complete")
    assert first.status_code == 200
    assert first.json() == {"onboarding_completed": True}
    assert ready_client.get("/api/auth/me").json()["onboarding_completed"] is True

    again = ready_client.post("/api/auth/onboarding/complete")
    assert again.status_code == 200
    assert again.json() == {"onboarding_completed": True}
    assert ready_client.get("/api/auth/me").json()["onboarding_completed"] is True


def test_complete_onboarding_requires_auth(client):
    resp = client.post("/api/auth/onboarding/complete")
    assert resp.status_code == 401


def test_existing_account_defaults_to_not_completed(app, settings):
    conn = sqlite3.connect(settings.tracker_db_path)
    try:
        columns = {row[1]: row for row in conn.execute("PRAGMA table_info(admin)")}
        assert columns["onboarding_completed"][3] == 1
        assert columns["onboarding_completed"][4] == "0"
        conn.execute(
            "INSERT INTO admin (username, password_hash, must_change_password, updated_at) "
            "VALUES ('legacy', ?, 0, '2026-01-01 00:00:00')",
            (hash_password("Legacy-Pass-123"),),
        )
        conn.commit()
    finally:
        conn.close()

    client = TestClient(app)
    login = client.post(
        "/api/auth/login", json={"username": "legacy", "password": "Legacy-Pass-123"}
    )
    assert login.status_code == 200
    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["must_change_password"] is False
    assert me.json()["onboarding_completed"] is False
