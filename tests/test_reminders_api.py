from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.models import ProjectNode, ReminderSetting
from tests.test_permissions import _create_account, _login, _make_member
from tests.test_reminders import (
    TEMPLATES,
    TODAY,
    _add_project,
    _open,
    _rows,
    _run,
    _update,
)

ITEM_KEYS = {
    "id",
    "type",
    "days",
    "project_id",
    "project_no",
    "project_name",
    "project_model",
    "node_id",
    "node_no",
    "node_name",
    "phase",
    "owner_role",
    "owner_name",
    "plan_date",
    "created_at",
    "read_at",
    "is_read",
    "material_url",
    "operator_name",
    "attachment_count",
    "message",
}


@pytest.fixture(autouse=True)
def _freeze_today(monkeypatch):
    monkeypatch.setattr("app.services.metrics.today_shanghai", lambda: TODAY)


def test_reminder_api_list_pagination_read_only_and_mark_read(
    app, settings, ready_client
):
    alice_client, alice = _make_member(
        ready_client, app, "alice", "李四", "结构工程师"
    )
    bob_client, bob = _make_member(ready_client, app, "bob", "王五", "项目经理")
    nodes = [
        {
            "node_no": node_no,
            "plan_date": TODAY,
            "owner_account_id": alice["id"],
            "owner_name": "李四",
            "owner_role": "结构工程师",
        }
        for node_no in range(1, 53)
    ]
    _add_project(
        settings, "PAGE-1", nodes, name="分页项目", model="SCC-800"
    )
    assert _run(settings)["created"] == 52

    anon = TestClient(app)
    assert anon.get("/api/reminders/unread-count").status_code == 401
    assert anon.get("/api/reminders").status_code == 401
    assert anon.get("/api/reminders/settings").status_code == 401
    assert anon.post("/api/reminders/read-all").status_code == 401

    assert alice_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 52
    }
    assert bob_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 0
    }

    before = _rows(settings)
    assert all(
        row["read_at"] is None and row["invalidated_at"] is None
        for row in before
    )
    assert alice_client.get("/api/reminders/settings").json() == {
        "advance_days": 3,
        "in_app_enabled": True,
    }
    engine, db = _open(settings)
    try:
        assert db.scalars(select(ReminderSetting)).all() == []
    finally:
        db.close()
        engine.dispose()

    first = alice_client.get("/api/reminders?filter=unread")
    assert first.status_code == 200
    body = first.json()
    assert body["total"] == 52
    assert body["has_more"] is True
    assert len(body["items"]) == 50
    first_ids = [item["id"] for item in body["items"]]
    assert first_ids == sorted(first_ids, reverse=True)

    second = alice_client.get("/api/reminders?filter=unread&offset=50")
    body2 = second.json()
    assert body2["total"] == 52
    assert body2["has_more"] is False
    assert len(body2["items"]) == 2
    second_ids = {item["id"] for item in body2["items"]}
    assert set(first_ids).isdisjoint(second_ids)

    assert alice_client.get("/api/reminders").json()["total"] == 52
    item = next(it for it in body2["items"] if it["node_no"] == 1)
    template = TEMPLATES[1]
    assert set(item) == ITEM_KEYS
    assert item["type"] == "today"
    assert item["days"] == 0
    assert item["project_no"] == "PAGE-1"
    assert item["project_name"] == "分页项目"
    assert item["project_model"] == "SCC-800"
    assert item["node_no"] == 1
    assert item["node_name"] == template.name
    assert item["phase"] == template.phase
    assert item["owner_role"] == "结构工程师"
    assert item["owner_name"] == "李四"
    assert item["plan_date"] == TODAY.isoformat()
    assert isinstance(item["created_at"], str)
    assert item["read_at"] is None
    assert item["is_read"] is False

    for query in ("filter=bad", "limit=0", "limit=101", "offset=-1"):
        assert alice_client.get(f"/api/reminders?{query}").status_code == 422
    assert bob_client.get("/api/reminders?filter=unread").json() == {
        "items": [],
        "total": 0,
        "has_more": False,
    }
    assert bob_client.get("/api/reminders").json()["total"] == 0

    # 只读 GET 不写提醒
    after_gets = _rows(settings)
    assert after_gets == before

    target = body["items"][0]["id"]
    read = alice_client.post(f"/api/reminders/{target}/read")
    assert read.status_code == 200
    read_body = read.json()
    assert read_body["unread_count"] == 51
    assert read_body["reminder"]["id"] == target
    assert read_body["reminder"]["is_read"] is True
    read_at = read_body["reminder"]["read_at"]
    assert read_at is not None
    assert set(read_body["reminder"]) == ITEM_KEYS

    again = alice_client.post(f"/api/reminders/{target}/read")
    assert again.status_code == 200
    assert again.json()["unread_count"] == 51
    assert again.json()["reminder"]["read_at"] == read_at

    denied = bob_client.post(f"/api/reminders/{target}/read")
    assert denied.status_code == 404
    assert denied.json() == {"detail": "reminder_not_found"}
    assert bob_client.post("/api/reminders/999999/read").status_code == 404
    assert alice_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 51
    }

    read_all = alice_client.post("/api/reminders/read-all")
    assert read_all.status_code == 200
    assert read_all.json() == {"updated": 51, "unread_count": 0}
    again_all = alice_client.post("/api/reminders/read-all")
    assert again_all.json() == {"updated": 0, "unread_count": 0}
    assert bob_client.post("/api/reminders/read-all").json() == {
        "updated": 0,
        "unread_count": 0,
    }
    assert alice_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 0
    }
    assert alice_client.get("/api/reminders?filter=unread").json() == {
        "items": [],
        "total": 0,
        "has_more": False,
    }
    history = alice_client.get("/api/reminders?filter=all").json()
    assert history["total"] == 52
    assert all(it["is_read"] for it in history["items"])
    assert alice_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 0
    }


def test_api_hides_invalid_unread_read_only_and_mark_all_valid_only(
    app, settings, ready_client
):
    alice_client, alice = _make_member(
        ready_client, app, "alice", "李四", "结构工程师"
    )
    _, node_ids = _add_project(
        settings,
        "INV-1",
        [
            {
                "node_no": node_no,
                "plan_date": TODAY,
                "owner_account_id": alice["id"],
                "owner_name": "李四",
                "owner_role": "结构工程师",
            }
            for node_no in (1, 2, 3)
        ],
    )
    assert _run(settings)["created"] == 3
    rows = {row["node_no"]: row for row in _rows(settings)}

    read = alice_client.post(f"/api/reminders/{rows[1]['id']}/read")
    assert read.status_code == 200
    assert read.json()["unread_count"] == 2

    _update(settings, ProjectNode, node_ids[2], status="已完成")
    assert alice_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 1
    }
    unread = alice_client.get("/api/reminders?filter=unread").json()
    assert unread["total"] == 1
    assert unread["items"][0]["id"] == rows[3]["id"]
    all_body = alice_client.get("/api/reminders?filter=all").json()
    assert all_body["total"] == 2
    assert {it["id"] for it in all_body["items"]} == {
        rows[1]["id"],
        rows[3]["id"],
    }

    before = _rows(settings)
    invalid = next(row for row in before if row["id"] == rows[2]["id"])
    assert invalid["read_at"] is None
    assert invalid["invalidated_at"] is None

    read_all = alice_client.post("/api/reminders/read-all").json()
    assert read_all == {"updated": 1, "unread_count": 0}
    after = {row["id"]: row for row in _rows(settings)}
    assert after[rows[2]["id"]]["read_at"] is None
    assert after[rows[2]["id"]]["invalidated_at"] is None
    assert after[rows[3]["id"]]["read_at"] is not None

    result = _run(settings)
    assert result["invalidated"] == 1
    final = {row["id"]: row for row in _rows(settings)}
    assert final[rows[2]["id"]]["invalidated_at"] is not None
    assert final[rows[2]["id"]]["read_at"] is None
    assert final[rows[1]["id"]]["invalidated_at"] is None
    assert final[rows[3]["id"]]["invalidated_at"] is None
    assert alice_client.get("/api/reminders?filter=all").json()["total"] == 2
    assert alice_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 0
    }


def test_reminder_settings_api_defaults_patch_validation_and_isolation(
    app, settings, ready_client
):
    alice_client, alice = _make_member(
        ready_client, app, "alice", "李四", "结构工程师"
    )
    bob_client, _ = _make_member(ready_client, app, "bob", "王五", "项目经理")

    assert alice_client.get("/api/reminders/settings").json() == {
        "advance_days": 3,
        "in_app_enabled": True,
    }
    engine, db = _open(settings)
    try:
        assert db.scalars(select(ReminderSetting)).all() == []
    finally:
        db.close()
        engine.dispose()

    assert alice_client.patch(
        "/api/reminders/settings", json={"advance_days": 1}
    ).json() == {"advance_days": 1, "in_app_enabled": True}
    assert alice_client.patch(
        "/api/reminders/settings", json={"in_app_enabled": False}
    ).json() == {"advance_days": 1, "in_app_enabled": False}
    assert alice_client.get("/api/reminders/settings").json() == {
        "advance_days": 1,
        "in_app_enabled": False,
    }

    for payload in (
        {"advance_days": 2},
        {"advance_days": 0},
        {"advance_days": 5},
        {"advance_days": "3"},
        {"in_app_enabled": "no"},
        {"advance_days": 3, "extra": 1},
    ):
        assert (
            alice_client.patch(
                "/api/reminders/settings", json=payload
            ).status_code
            == 422
        )
    assert alice_client.get("/api/reminders/settings").json() == {
        "advance_days": 1,
        "in_app_enabled": False,
    }
    assert alice_client.patch("/api/reminders/settings", json={}).json() == {
        "advance_days": 1,
        "in_app_enabled": False,
    }

    assert bob_client.get("/api/reminders/settings").json() == {
        "advance_days": 3,
        "in_app_enabled": True,
    }
    assert ready_client.patch(
        "/api/reminders/settings",
        json={"advance_days": 7, "in_app_enabled": False},
    ).json() == {"advance_days": 7, "in_app_enabled": False}
    assert alice_client.get("/api/reminders/settings").json() == {
        "advance_days": 1,
        "in_app_enabled": False,
    }
    assert bob_client.get("/api/reminders/settings").json() == {
        "advance_days": 3,
        "in_app_enabled": True,
    }

    anon = TestClient(app)
    assert anon.get("/api/reminders/settings").status_code == 401
    assert (
        anon.patch(
            "/api/reminders/settings", json={"advance_days": 3}
        ).status_code
        == 401
    )

    created = _create_account(
        ready_client, "newbie", "新人", "品质主管"
    )
    assert created.status_code == 201
    newbie = TestClient(app)
    assert _login(
        newbie, "newbie", created.json()["initial_password"]
    ).status_code == 200
    assert newbie.get("/api/reminders/unread-count").status_code == 403
    assert newbie.get("/api/reminders").status_code == 403
    assert newbie.post("/api/reminders/read-all").status_code == 403
    assert newbie.get("/api/reminders/settings").status_code == 403
    assert (
        newbie.patch(
            "/api/reminders/settings", json={"advance_days": 1}
        ).status_code
        == 403
    )

    # 关闭开关不生成、未读计数 0；调整提前天数影响次日生成
    _add_project(
        settings,
        "SET-1",
        [{"node_no": 1, "plan_date": TODAY, "owner_account_id": alice["id"]}],
    )
    assert _run(settings)["created"] == 0
    assert alice_client.patch(
        "/api/reminders/settings", json={"in_app_enabled": True}
    ).json() == {"advance_days": 1, "in_app_enabled": True}
    assert _run(settings)["created"] == 1
    assert alice_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 1
    }
    assert alice_client.patch(
        "/api/reminders/settings", json={"in_app_enabled": False}
    ).json() == {"advance_days": 1, "in_app_enabled": False}
    assert alice_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 0
    }
    assert alice_client.patch(
        "/api/reminders/settings",
        json={"advance_days": 7, "in_app_enabled": True},
    ).json() == {"advance_days": 7, "in_app_enabled": True}
    assert alice_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 1
    }
    _add_project(
        settings,
        "SET-2",
        [
            {
                "node_no": 1,
                "plan_date": TODAY + timedelta(days=7),
                "owner_account_id": alice["id"],
            }
        ],
    )
    assert _run(settings)["created"] == 1
    latest = [row for row in _rows(settings) if row["project_no"] == "SET-2"]
    assert len(latest) == 1
    assert latest[0]["type"] == "due_soon"
    assert latest[0]["days"] == 7
