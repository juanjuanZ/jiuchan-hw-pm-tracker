import io
import smtplib
import socket
import urllib.error
import urllib.request
from datetime import date
from email.message import EmailMessage

import openpyxl
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.db import create_engine_for, utcnow
from app.models import OperationLog, Reminder, ReminderSetting
from app.services import node_notifications, reminders
from app.services import projects as project_service
from tests.xlsx_factory import GREEN, build_workbook

TODAY = date(2026, 12, 20)
BAD_URL_MSG = (
    "输出资料链接需以 http:// 或 https:// 开头且是有效地址（如 https://example.com/doc）"
)


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(project_service, "today_shanghai", lambda: TODAY)
    monkeypatch.setattr(node_notifications.metrics, "today_shanghai", lambda: TODAY)


def _db(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


def _account(client, username, display_name, job_role="产品经理"):
    resp = client.post(
        "/api/accounts",
        json={"username": username, "display_name": display_name, "job_role": job_role},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["account"]


def _staff(client, name, *, email=None, dingtalk_userid=None, **extra):
    payload = {"name": name, **extra}
    if email is not None:
        payload["email"] = email
    if dingtalk_userid is not None:
        payload["dingtalk_userid"] = dingtalk_userid
    resp = client.post("/api/staff", json=payload)
    assert resp.status_code == 201, resp.text
    return resp.json()["staff"]


def _link(client, staff_id, account_id):
    resp = client.post(
        f"/api/staff/{staff_id}/link-account", json={"account_id": account_id}
    )
    assert resp.status_code == 200, resp.text


def _member(client, username, display_name, job_role="产品经理"):
    resp = client.post(
        "/api/accounts",
        json={"username": username, "display_name": display_name, "job_role": job_role},
    )
    assert resp.status_code == 201, resp.text
    created = resp.json()["account"]
    initial_password = resp.json()["initial_password"]
    member = TestClient(client.app)
    login = member.post(
        "/api/auth/login",
        json={"username": username, "password": initial_password},
    )
    assert login.status_code == 200, login.text
    changed = member.post(
        "/api/auth/change-password",
        json={
            "current_password": initial_password,
            "new_password": "Member-Pass-123",
        },
    )
    assert changed.status_code == 200, changed.text
    return member, created


def _patch(client, project_id, node_no, body):
    return client.patch(f"/api/projects/{project_id}/nodes/{node_no}", json=body)


def _node(client, project_id, node_no):
    detail = client.get(f"/api/projects/{project_id}").json()
    return next(item for item in detail["nodes"] if item["node_no"] == node_no)


def _uploads(client, data, filename="demo.xlsx"):
    return client.post(
        "/api/import",
        files={
            "file": (
                filename,
                data,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )


def _staff_xlsx(headers, rows):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(headers)
    for row in rows:
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _reminders(settings, **filters):
    engine, db = _db(settings)
    try:
        query = select(Reminder).order_by(Reminder.id)
        for key, value in filters.items():
            query = query.where(getattr(Reminder, key) == value)
        return db.scalars(query).all()
    finally:
        db.close()
        engine.dispose()


def _summary_logs(settings):
    engine, db = _db(settings)
    try:
        return db.scalars(
            select(OperationLog)
            .where(
                OperationLog.module == "提醒与工作台",
                OperationLog.action == "其他",
            )
            .order_by(OperationLog.id)
        ).all()
    finally:
        db.close()
        engine.dispose()


@pytest.mark.parametrize("raw", ["", "   ", None])
def test_material_url_clear_and_empty(ready_client, seed_project, raw):
    project_id = seed_project(project_no="ND-URL-0", model="M-1")
    resp = _patch(ready_client, project_id, 7, {"material_url": raw})
    assert resp.status_code == 200, resp.text
    assert resp.json()["material_url"] is None
    assert _node(ready_client, project_id, 7)["material_url"] is None


@pytest.mark.parametrize(
    "raw",
    [
        "https://example.com/doc",
        " http://example.com/a?b=1 ",
        "https://example.com/" + "a" * 480,
    ],
)
def test_material_url_valid_values_saved_trimmed(ready_client, seed_project, raw):
    project_id = seed_project(project_no="ND-URL-1", model="M-1")
    resp = _patch(ready_client, project_id, 7, {"material_url": raw})
    assert resp.status_code == 200, resp.text
    expected = raw.strip()
    assert resp.json()["material_url"] == expected
    assert _node(ready_client, project_id, 7)["material_url"] == expected
    cleared = _patch(ready_client, project_id, 7, {"material_url": ""})
    assert cleared.json()["material_url"] is None


@pytest.mark.parametrize(
    ("raw", "message"),
    [
        ("https://example.com/" + "a" * 481, "输出资料链接不能超过 500 字（当前 501 字）"),
        ("javascript:alert(1)", BAD_URL_MSG),
        ("ftp://example.com/a", BAD_URL_MSG),
        ("纯文本没有协议", BAD_URL_MSG),
        ("http://", BAD_URL_MSG),
        ("https://exa mple.com/a", BAD_URL_MSG),
        ("http:///nohost", BAD_URL_MSG),
        ("https://[::1", BAD_URL_MSG),
        ("http://[::1", BAD_URL_MSG),
    ],
)
def test_material_url_invalid_rejected_with_chinese_detail(
    ready_client, seed_project, raw, message
):
    project_id = seed_project(project_no="ND-URL-2", model="M-1")
    resp = _patch(ready_client, project_id, 7, {"material_url": raw})
    assert resp.status_code == 422, resp.text
    assert resp.json()["detail"] == message
    assert _node(ready_client, project_id, 7)["material_url"] is None


def test_member_can_edit_own_material_url_but_not_reviewer(app, ready_client, seed_project):
    member, account = _member(ready_client, "alice", "爱丽丝")
    project_id = seed_project(project_no="ND-PERM", model="M-1")
    owned = _patch(ready_client, project_id, 7, {"owner_account_id": account["id"]})
    assert owned.status_code == 200

    ok = _patch(member, project_id, 7, {"material_url": " https://example.com/m "})
    assert ok.status_code == 200, ok.text
    assert ok.json()["material_url"] == "https://example.com/m"

    for body in (
        {"reviewer_name": "外部审核"},
        {"reviewer_account_id": account["id"]},
        {
            "reviewer_account_id": account["id"],
            "reviewer_name": "外部审核",
        },
    ):
        resp = _patch(member, project_id, 7, body)
        assert resp.status_code == 403, resp.text
        assert resp.json() == {"detail": "forbidden_fields"}

    other = _patch(member, project_id, 8, {"material_url": "https://example.com/x"})
    assert other.status_code == 403
    assert other.json() == {"detail": "forbidden"}


def test_reviewer_account_manual_clear_and_validation(ready_client, settings, seed_project):
    active = _account(ready_client, "rev1", "审核甲", "品质主管")
    inactive = _account(ready_client, "rev2", "审核乙", "品质主管")
    ready_client.patch(f"/api/accounts/{inactive['id']}", json={"is_active": False})
    project_id = seed_project(project_no="ND-REV", model="M-1")

    selected = _patch(ready_client, project_id, 7, {"reviewer_account_id": active["id"]})
    assert selected.status_code == 200, selected.text
    assert selected.json()["reviewer_account_id"] == active["id"]
    assert selected.json()["reviewer_name"] == "审核甲"

    # 两者同送以 reviewer_account_id 为准
    both = _patch(
        ready_client,
        project_id,
        7,
        {"reviewer_account_id": active["id"], "reviewer_name": "随便写"},
    )
    assert both.status_code == 200, both.text
    assert both.json()["reviewer_name"] == "审核甲"

    manual = _patch(ready_client, project_id, 7, {"reviewer_name": " 外部王工 "})
    assert manual.status_code == 200, manual.text
    assert manual.json()["reviewer_account_id"] is None
    assert manual.json()["reviewer_name"] == "外部王工"

    cleared = _patch(
        ready_client, project_id, 7, {"reviewer_account_id": None, "reviewer_name": None}
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["reviewer_account_id"] is None
    assert cleared.json()["reviewer_name"] is None

    for bad in (inactive["id"], 99999):
        resp = _patch(ready_client, project_id, 7, {"reviewer_account_id": bad})
        assert resp.status_code == 422, resp.text
        assert resp.json()["detail"] == "审核人账号不存在或已停用"

    too_long = _patch(ready_client, project_id, 7, {"reviewer_name": "甲" * 65})
    assert too_long.status_code == 422, too_long.text
    assert too_long.json()["detail"] == "审核人不能超过 64 个字符"

    # 旧数据为空不报错
    assert _node(ready_client, project_id, 1)["reviewer_account_id"] is None
    assert _node(ready_client, project_id, 1)["reviewer_name"] is None


def test_reviewer_account_takes_precedence_over_long_manual_name(
    ready_client, seed_project
):
    first = _account(ready_client, "rev1", "审核甲", "品质主管")
    second = _account(ready_client, "rev3", "审核丙", "品质主管")
    project_id = seed_project(project_no="ND-REV-LONG", model="M-1")
    _patch(ready_client, project_id, 7, {"reviewer_account_id": first["id"]})

    same = _patch(
        ready_client,
        project_id,
        7,
        {"reviewer_account_id": first["id"], "reviewer_name": "甲" * 65},
    )
    assert same.status_code == 200, same.text
    assert same.json()["reviewer_name"] == "审核甲"

    changed = _patch(
        ready_client,
        project_id,
        7,
        {"reviewer_account_id": second["id"], "reviewer_name": "甲" * 65},
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["reviewer_account_id"] == second["id"]
    assert changed.json()["reviewer_name"] == "审核丙"


def test_inactive_reviewer_unchanged_saves_and_notification_skips(
    ready_client, settings, seed_project
):
    owner = _account(ready_client, "owner1", "负责人甲")
    reviewer = _account(ready_client, "rev1", "审核甲", "品质主管")
    other = _account(ready_client, "rev2", "审核乙", "品质主管")
    project_id = seed_project(project_no="ND-REV-OFF", model="M-1")
    selected = _patch(
        ready_client,
        project_id,
        7,
        {
            "owner_account_id": owner["id"],
            "reviewer_account_id": reviewer["id"],
            "material_url": "https://example.com/a",
        },
    )
    assert selected.status_code == 200, selected.text
    ready_client.patch(f"/api/accounts/{reviewer['id']}", json={"is_active": False})
    ready_client.patch(f"/api/accounts/{other['id']}", json={"is_active": False})

    # 模拟弹窗保存：原审核人已停用但选择未变，不应 422
    saved = _patch(
        ready_client,
        project_id,
        7,
        {
            "status": "已完成",
            "material_url": "https://example.com/b",
            "reviewer_account_id": reviewer["id"],
            "reviewer_name": "审核甲",
        },
    )
    assert saved.status_code == 200, saved.text
    node = _node(ready_client, project_id, 7)
    assert node["status"] == "已完成"
    assert node["material_url"] == "https://example.com/b"
    assert node["reviewer_account_id"] == reviewer["id"]
    assert node["reviewer_name"] == "审核甲"

    # 通知：负责人收到站内，停用审核人跳过并记因
    rows = _reminders(settings, reminder_type="node_done")
    assert [r.account_id for r in rows] == [owner["id"]]
    assert _summary_logs(settings)[-1].detail == (
        "节点完成通知：收件人 1（负责人甲）；跳过账号：审核甲（账号停用）；"
        "站内 成功 1；钉钉 跳过 1（未配置）；邮件 跳过 1（未配置）"
    )

    # 改成另一个停用账号仍 422
    switched = _patch(
        ready_client, project_id, 7, {"reviewer_account_id": other["id"]}
    )
    assert switched.status_code == 422, switched.text
    assert switched.json()["detail"] == "审核人账号不存在或已停用"


def test_node_patch_require_any_field_message_lists_new_fields(ready_client, seed_project):
    project_id = seed_project(project_no="ND-REQ", model="M-1")
    resp = _patch(ready_client, project_id, 7, {})
    assert resp.status_code == 422
    message = resp.json()["detail"][0]["msg"]
    assert "material_url" in message
    assert "reviewer_account_id" in message
    assert "reviewer_name" in message


def test_staff_email_validation_readback_and_log(ready_client, settings):
    created = _staff(ready_client, "邮箱甲", email=" name@example.com ")
    assert created["email"] == "name@example.com"

    patched = ready_client.patch(
        f"/api/staff/{created['id']}", json={"email": "new@example.org"}
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["staff"]["email"] == "new@example.org"
    listed = ready_client.get("/api/staff").json()["items"]
    row = next(item for item in listed if item["id"] == created["id"])
    assert row["email"] == "new@example.org"

    for bad in ("a@b", "not-an-email", "a@b..c", "a b@c.com"):
        resp = ready_client.post(
            "/api/staff", json={"name": "坏邮箱", "email": bad}
        )
        assert resp.status_code == 422, (bad, resp.text)
        messages = [item["msg"] for item in resp.json()["detail"]]
        assert any("邮箱格式不正确，例如 name@example.com" in msg for msg in messages)

    for empty in ("", None):
        resp = ready_client.patch(f"/api/staff/{created['id']}", json={"email": empty})
        assert resp.status_code == 200, resp.text
        assert resp.json()["staff"]["email"] is None

    engine, db = _db(settings)
    try:
        logs = db.scalars(
            select(OperationLog)
            .where(OperationLog.module == "人员", OperationLog.field == "邮箱")
            .order_by(OperationLog.id)
        ).all()
        assert [(row.old_value, row.new_value) for row in logs] == [
            ("name@example.com", "new@example.org"),
            ("new@example.org", None),
        ]
    finally:
        db.close()
        engine.dispose()


def test_staff_import_does_not_clear_email(ready_client):
    created = _staff(
        ready_client, "保留邮箱", department="研发部", job_role="产品经理", email="keep@example.com"
    )
    data = _staff_xlsx(
        ["姓名", "部门", "岗位", "在职状态", "钉钉userid"],
        [["保留邮箱", "研发部", "产品经理", "在职", "u-keep"]],
    )
    resp = ready_client.post(
        "/api/staff/import",
        files={"file": ("staff.xlsx", data, "application/octet-stream")},
    )
    assert resp.status_code == 200, resp.text
    items = ready_client.get("/api/staff").json()["items"]
    row = next(item for item in items if item["id"] == created["id"])
    assert row["email"] == "keep@example.com"
    assert row["dingtalk_userid"] == "u-keep"


def test_node_done_manual_trigger_creates_in_app_and_summary(
    ready_client, settings, seed_project
):
    owner_account = _account(ready_client, "owner1", "负责人甲")
    reviewer_account = _account(ready_client, "rev1", "审核人乙", "品质主管")
    owner_staff = _staff(ready_client, "负责人甲", email="owner@example.com")
    _link(ready_client, owner_staff["id"], owner_account["id"])
    reviewer_staff = _staff(ready_client, "审核人乙")
    _link(ready_client, reviewer_staff["id"], reviewer_account["id"])

    project_id = seed_project(project_no="ND-TRIG", model="M-1")
    assert _patch(
        ready_client,
        project_id,
        7,
        {
            "owner_account_id": owner_account["id"],
            "reviewer_account_id": reviewer_account["id"],
            "material_url": "https://example.com/report",
        },
    ).status_code == 200

    resp = _patch(ready_client, project_id, 7, {"status": "已完成"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "已完成"
    assert resp.json()["actual_date"] == TODAY.isoformat()

    rows = _reminders(settings, reminder_type="node_done")
    assert [(r.account_id, r.plan_date) for r in rows] == [
        (owner_account["id"], TODAY),
        (reviewer_account["id"], TODAY),
    ]
    for row in rows:
        assert row.days == 0
        assert row.material_url == "https://example.com/report"
        assert row.operator_name == "admin"
        assert row.attachment_count == 0
        assert row.project_no == "ND-TRIG"
        assert row.node_no == 7
        assert row.node_name == "设计图纸"
        assert row.phase == "EVT"
        assert row.owner_name == "负责人甲"
        assert 0 < len(row.period_key) <= 16
        assert row.read_at is None and row.invalidated_at is None

    logs = _summary_logs(settings)
    assert len(logs) == 1
    assert logs[0].target_name == "#7 设计图纸"
    assert logs[0].operator_name == "admin"
    assert logs[0].project_id == project_id
    assert logs[0].node_no == 7
    assert logs[0].source == "手动"
    assert logs[0].detail == (
        "节点完成通知：收件人 2（负责人甲、审核人乙）；站内 成功 2；"
        "钉钉 跳过 2（未配置）；邮件 跳过 2（未配置）"
    )

    # 已完成再保存不重发
    assert _patch(ready_client, project_id, 7, {"status": "已完成"}).status_code == 200
    updated = _patch(
        ready_client, project_id, 7, {"material_url": "https://example.com/v2"}
    )
    assert updated.status_code == 200
    assert len(_reminders(settings, reminder_type="node_done")) == 2
    assert len(_summary_logs(settings)) == 1

    # 已完成→进行中→已完成再发一次（period_key 不撞唯一键）
    assert _patch(ready_client, project_id, 7, {"status": "进行中"}).status_code == 200
    assert _patch(ready_client, project_id, 7, {"status": "已完成"}).status_code == 200
    again = _reminders(settings, reminder_type="node_done")
    assert len(again) == 4
    assert len({(r.account_id, r.period_key) for r in again}) == 4
    assert len(_summary_logs(settings)) == 2


def test_not_completed_status_change_does_not_trigger(ready_client, settings, seed_project):
    owner_account = _account(ready_client, "owner1", "负责人甲")
    project_id = seed_project(project_no="ND-NONE", model="M-1")
    _patch(ready_client, project_id, 7, {"owner_account_id": owner_account["id"]})
    _patch(ready_client, project_id, 7, {"status": "进行中"})
    _patch(ready_client, project_id, 7, {"status": "不适用"})
    assert _reminders(settings, reminder_type="node_done") == []
    assert _summary_logs(settings) == []


def test_recipient_rules_dedupe_manual_inactive_and_empty(ready_client, settings, seed_project):
    owner_account = _account(ready_client, "owner1", "负责人甲")
    project_id = seed_project(project_no="ND-RCP", model="M-1")

    # 未填审核人：只发负责人
    _patch(ready_client, project_id, 7, {"owner_account_id": owner_account["id"]})
    _patch(ready_client, project_id, 7, {"status": "已完成"})
    rows = _reminders(settings, reminder_type="node_done")
    assert [r.account_id for r in rows] == [owner_account["id"]]

    # 手填审核人（无账号）：不通知、不报错
    _patch(
        ready_client,
        project_id,
        7,
        {"reviewer_account_id": None, "reviewer_name": "外部审核"},
    )
    _patch(ready_client, project_id, 7, {"status": "进行中"})
    resp = _patch(ready_client, project_id, 7, {"status": "已完成"})
    assert resp.status_code == 200, resp.text
    rows = _reminders(settings, reminder_type="node_done", node_no=7)
    assert [r.account_id for r in rows] == [
        owner_account["id"],
        owner_account["id"],
    ]

    # 负责人＝审核人：去重一份
    _patch(
        ready_client,
        project_id,
        8,
        {"owner_account_id": owner_account["id"], "reviewer_account_id": owner_account["id"]},
    )
    _patch(ready_client, project_id, 8, {"status": "已完成"})
    node8 = _reminders(settings, reminder_type="node_done", node_no=8)
    assert [r.account_id for r in node8] == [owner_account["id"]]
    detail = _summary_logs(settings)[-1].detail
    assert "收件人 1（负责人甲）" in detail

    # 停用账号跳过并记原因
    inactive = _account(ready_client, "old", "停用甲")
    _patch(ready_client, project_id, 9, {"owner_account_id": inactive["id"]})
    _patch(ready_client, project_id, 9, {"status": "已完成"})
    ready_client.patch(f"/api/accounts/{inactive['id']}", json={"is_active": False})
    _patch(ready_client, project_id, 9, {"status": "进行中"})
    _patch(ready_client, project_id, 9, {"status": "已完成"})
    latest = _summary_logs(settings)[-1]
    assert latest.detail == (
        "节点完成通知：收件人 0（无收件账号）；跳过账号：停用甲（账号停用）；"
        "站内 跳过；钉钉 跳过；邮件 跳过"
    )

    # 完全没有收件人
    _patch(ready_client, project_id, 10, {"status": "已完成"})
    latest = _summary_logs(settings)[-1]
    assert latest.detail == (
        "节点完成通知：收件人 0（无收件账号）；站内 跳过；钉钉 跳过；邮件 跳过"
    )


def test_direct_service_call_without_pending_list_still_creates_in_app(
    ready_client, settings, seed_project
):
    account = _account(ready_client, "direct", "直接调用")
    project_id = seed_project(project_no="ND-DIRECT", model="M-1")
    engine, db = _db(settings)
    try:
        project_service.update_node(
            db,
            project_id,
            7,
            {"owner_account_id": account["id"]},
            actor_role="admin",
            updated_by="admin",
            now=utcnow(),
            today=TODAY,
        )
        result = project_service.update_node(
            db,
            project_id,
            7,
            {"status": "已完成"},
            actor_role="admin",
            updated_by="admin",
            now=utcnow(),
            today=TODAY,
        )
        assert result["status"] == "已完成"
    finally:
        db.close()
        engine.dispose()
    rows = _reminders(settings, reminder_type="node_done")
    assert [r.account_id for r in rows] == [account["id"]]


def test_node_done_unread_switch_and_run_reminders_skip(ready_client, settings, seed_project):
    account = _account(ready_client, "reader", "读者甲")
    project_id = seed_project(project_no="ND-UNREAD", model="M-1")
    _patch(ready_client, project_id, 7, {"owner_account_id": account["id"]})
    _patch(ready_client, project_id, 7, {"status": "已完成"})

    engine, db = _db(settings)
    try:
        assert reminders.unread_count(db, account["id"], today=TODAY) == 1
        items = reminders.list_reminders(db, account["id"], filter="unread", today=TODAY)
        assert items["total"] == 1
        item = items["items"][0]
        assert item["type"] == "node_done"
        assert item["material_url"] is None
        assert item["operator_name"] == "admin"
        assert item["attachment_count"] == 0

        # run_reminders 不失效 node_done（节点已完成 / 项目进行中）
        result = reminders.run_reminders(db, today=TODAY)
        assert result["invalidated"] == 0
        row = db.scalars(
            select(Reminder).where(Reminder.reminder_type == "node_done")
        ).one()
        assert row.invalidated_at is None

        # 关闭站内提醒：到期/逾期不计，node_done 仍计未读
        db.add(
            ReminderSetting(
                account_id=account["id"],
                advance_days=3,
                in_app_enabled=False,
                updated_at=utcnow(),
            )
        )
        db.add(
            Reminder(
                account_id=account["id"],
                project_id=project_id,
                node_id=row.node_id,
                reminder_type="due_soon",
                plan_date=TODAY,
                period_key="p1",
                days=3,
                project_no="ND-UNREAD",
                project_name="示例项目ND-UNREAD",
                project_model="M-1",
                node_no=7,
                node_name="设计图纸",
                phase="EVT",
                owner_role="结构工程师",
                owner_name="",
                created_at=utcnow(),
            )
        )
        db.commit()
    finally:
        db.close()
        engine.dispose()

    engine, db = _db(settings)
    try:
        assert reminders.unread_count(db, account["id"], today=TODAY) == 1
        marked = reminders.mark_all_read(db, account["id"], today=TODAY)
        assert marked == 1
        assert reminders.unread_count(db, account["id"], today=TODAY) == 0
        all_items = reminders.list_reminders(db, account["id"], filter="all", today=TODAY)
        types = [item["type"] for item in all_items["items"]]
        assert "node_done" in types
    finally:
        db.close()
        engine.dispose()


def test_dingtalk_and_email_content_and_failure_isolation(
    ready_client, settings, seed_project, monkeypatch
):
    owner_account = _account(ready_client, "owner1", "负责人甲")
    owner_staff = _staff(
        ready_client,
        "负责人甲",
        email="owner@example.com",
        dingtalk_userid="ding-owner",
    )
    _link(ready_client, owner_staff["id"], owner_account["id"])

    monkeypatch.setattr(settings, "dingtalk_mode", "relay")
    monkeypatch.setattr(settings, "dingtalk_relay_url", "https://relay.example.test/notify")
    monkeypatch.setattr(settings, "dingtalk_relay_token", "secret-token-value")
    monkeypatch.setattr(settings, "smtp_host", "127.0.0.1")
    monkeypatch.setattr(settings, "smtp_port", 1025)
    monkeypatch.setattr(settings, "smtp_security", "none")
    monkeypatch.setattr(settings, "smtp_from", "pm-tracker@test-tracker.local")

    dingtalk_calls = []
    email_calls = []

    def fake_dingtalk(cfg, userid, title, content):
        dingtalk_calls.append((userid, title, content))

    def fake_email(cfg, to_addr, title, text, html_body):
        email_calls.append((to_addr, title, text, html_body))

    monkeypatch.setattr(node_notifications, "send_dingtalk", fake_dingtalk)
    monkeypatch.setattr(node_notifications, "send_email", fake_email)

    project_id = seed_project(project_no="ND-SEND", model="M-1")
    _patch(
        ready_client,
        project_id,
        7,
        {
            "owner_account_id": owner_account["id"],
            "material_url": "https://example.com/doc?a=1&b=2",
        },
    )
    resp = _patch(ready_client, project_id, 7, {"status": "已完成"})
    assert resp.status_code == 200, resp.text

    assert len(dingtalk_calls) == 1
    userid, title, content = dingtalk_calls[0]
    assert userid == "ding-owner"
    assert title == "【项目跟踪】设计图纸 已完成｜示例项目ND-SEND"
    lines = content.split("\n")
    assert lines == [
        "示例项目ND-SEND · 节点 #7 设计图纸",
        f"完成日期：{TODAY.isoformat()} ｜ 操作人：admin",
        "资料：[查看资料](https://example.com/doc?a=1&b=2)",
    ]
    for redundant in ["状态：已完成", "项目：", "节点：", "时间：", "Asia/Shanghai"]:
        assert redundant not in content
    assert "资料附件：" not in content

    assert len(email_calls) == 1
    to_addr, subject, text, html_body = email_calls[0]
    assert to_addr == "owner@example.com"
    assert subject == title
    assert text == content
    assert html_body == (
        "<p>示例项目ND-SEND · 节点 #7 设计图纸</p>"
        f"<p>完成日期：{TODAY.isoformat()} ｜ 操作人：admin</p>"
        '<p>资料：<a href="https://example.com/doc?a=1&amp;b=2" '
        'target="_blank" rel="noopener">查看资料</a></p>'
    )

    logs = _summary_logs(settings)
    assert logs[-1].detail == (
        "节点完成通知：收件人 1（负责人甲）；站内 成功 1；钉钉 成功 1；邮件 成功 1"
    )
    assert "secret-token-value" not in logs[-1].detail

    # 失败隔离：钉钉超时、邮件失败 → 节点保存仍 200，摘要记录失败原因
    def timeout_dingtalk(cfg, userid, title, content):
        raise TimeoutError("timed out")

    def smtp_fail(cfg, to_addr, title, text, html_body):
        raise smtplib.SMTPException("auth failed")

    monkeypatch.setattr(node_notifications, "send_dingtalk", timeout_dingtalk)
    monkeypatch.setattr(node_notifications, "send_email", smtp_fail)
    _patch(ready_client, project_id, 8, {"owner_account_id": owner_account["id"]})
    resp = _patch(ready_client, project_id, 8, {"status": "已完成"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "已完成"
    detail = _summary_logs(settings)[-1].detail
    assert "钉钉 失败 1（超时）" in detail
    assert "邮件 失败 1（SMTP）" in detail


def test_missing_contact_skip_reasons(ready_client, settings, seed_project, monkeypatch):
    account = _account(ready_client, "lonely", "无档案")
    monkeypatch.setattr(settings, "dingtalk_mode", "relay")
    monkeypatch.setattr(settings, "dingtalk_relay_url", "https://relay.example.test/notify")
    monkeypatch.setattr(settings, "smtp_host", "127.0.0.1")
    monkeypatch.setattr(settings, "smtp_port", 1025)
    monkeypatch.setattr(settings, "smtp_security", "none")
    monkeypatch.setattr(settings, "smtp_from", "pm@test.local")
    monkeypatch.setattr(node_notifications, "send_dingtalk", lambda *a: None)
    monkeypatch.setattr(node_notifications, "send_email", lambda *a: None)

    project_id = seed_project(project_no="ND-SKIP", model="M-1")
    # 未关联人员
    _patch(ready_client, project_id, 7, {"owner_account_id": account["id"]})
    _patch(ready_client, project_id, 7, {"status": "已完成"})
    detail = _summary_logs(settings)[-1].detail
    assert "钉钉 跳过 1（未关联人员）" in detail
    assert "邮件 跳过 1（未关联人员）" in detail

    # 关联人员但无钉钉 userid、无邮箱
    staff = _staff(ready_client, "空联系方式")
    _link(ready_client, staff["id"], account["id"])
    _patch(ready_client, project_id, 7, {"status": "进行中"})
    _patch(ready_client, project_id, 7, {"status": "已完成"})
    detail = _summary_logs(settings)[-1].detail
    assert "钉钉 跳过 1（无钉钉 UserID）" in detail
    assert "邮件 跳过 1（无邮箱）" in detail


def test_relay_userid_override_sends_to_test_user(
    ready_client, settings, seed_project, monkeypatch
):
    account = _account(ready_client, "override", "测试甲")
    staff = _staff(ready_client, "测试甲", dingtalk_userid="real-user")
    _link(ready_client, staff["id"], account["id"])
    monkeypatch.setattr(settings, "dingtalk_mode", "relay")
    monkeypatch.setattr(settings, "dingtalk_relay_url", "https://relay.example.test/notify")
    monkeypatch.setattr(settings, "dingtalk_relay_userid", "test-user-1")
    calls = []
    monkeypatch.setattr(
        node_notifications,
        "send_dingtalk",
        lambda cfg, userid, title, content: calls.append(userid),
    )
    project_id = seed_project(project_no="ND-OVR", model="M-1")
    _patch(ready_client, project_id, 7, {"owner_account_id": account["id"]})
    _patch(ready_client, project_id, 7, {"status": "已完成"})
    assert calls == ["test-user-1"]


def test_smtp_transport_modes_and_timeout_cap(monkeypatch):
    class FakeSMTP:
        instances = []

        def __init__(self, host, port, timeout=None):
            self.host = host
            self.port = port
            self.timeout = timeout
            self.calls = []
            self.sent = None
            FakeSMTP.instances.append(self)

        def ehlo(self):
            self.calls.append("ehlo")

        def starttls(self):
            self.calls.append("starttls")

        def login(self, username, password):
            self.calls.append(("login", username))

        def send_message(self, message):
            self.calls.append("send")
            self.sent = message

        def quit(self):
            self.calls.append("quit")

    class FakeSSL(FakeSMTP):
        pass

    monkeypatch.setattr(node_notifications.smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(node_notifications.smtplib, "SMTP_SSL", FakeSSL)
    from app.config import Settings

    cfg = Settings(
        session_secret="s",
        smtp_host="smtp.test",
        smtp_port=587,
        smtp_security="starttls",
        smtp_username="user",
        smtp_password="pass",
        smtp_from="pm@test.local",
        smtp_timeout_seconds=99,
    )
    node_notifications.send_email(
        cfg, "to@test.local", "【项目跟踪】节点完成通知：项目 #1 节点", "正文", "<p>正文</p>"
    )
    client = FakeSMTP.instances[-1]
    assert client.timeout == 5
    assert client.calls[:3] == ["ehlo", "starttls", "ehlo"]
    assert ("login", "user") in client.calls
    assert "send" in client.calls and client.calls[-1] == "quit"
    sent = client.sent
    assert isinstance(sent, EmailMessage)
    assert sent["To"] == "to@test.local"
    assert sent["From"] == "pm@test.local"
    raw_subject = sent.as_bytes().decode("ascii", "ignore")
    assert "=?utf-8?" in raw_subject.lower()
    assert sent.is_multipart()
    assert sent.get_body(("plain",)).get_content().strip() == "正文"
    html_part = sent.get_body(("html",)).get_content().strip()
    assert "<p>正文</p>" in html_part

    ssl_cfg = Settings(
        session_secret="s",
        smtp_host="smtp.test",
        smtp_port=465,
        smtp_security="ssl",
        smtp_from="pm@test.local",
        smtp_timeout_seconds=2,
    )
    node_notifications.send_email(ssl_cfg, "to@test.local", "主题", "正文", "<p>正文</p>")
    ssl_client = FakeSSL.instances[-1]
    assert ssl_client.timeout == 2
    assert "starttls" not in ssl_client.calls
    assert not any(isinstance(c, tuple) for c in ssl_client.calls)

    none_cfg = Settings(
        session_secret="s",
        smtp_host="smtp.test",
        smtp_port=1025,
        smtp_security="none",
        smtp_from="pm@test.local",
    )
    node_notifications.send_email(none_cfg, "to@test.local", "主题", "正文", "<p>正文</p>")
    none_client = FakeSMTP.instances[-1]
    assert "starttls" not in none_client.calls


def test_dingtalk_relay_and_app_http_payload(monkeypatch):
    from app.config import Settings

    requests = []

    class FakeResponse:
        status = 202

        def __init__(self, payload):
            self.payload = payload

        def read(self):
            return self.payload.encode("utf-8")

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def fake_urlopen(req, timeout=None):
        requests.append((req, timeout))
        if "oauth2/accessToken" in req.full_url:
            return FakeResponse('{"accessToken":"tok-1","expireIn":7200}')
        return FakeResponse("{}")

    monkeypatch.setattr(node_notifications.urllib.request, "urlopen", fake_urlopen)
    relay = Settings(
        session_secret="s",
        dingtalk_mode="relay",
        dingtalk_relay_url="https://relay.example.test/notify",
        dingtalk_relay_token="relay-secret",
        dingtalk_timeout_seconds=99,
    )
    node_notifications.send_dingtalk(relay, "u1", "标题", "正文")
    req, timeout = requests[-1]
    assert req.full_url == "https://relay.example.test/notify"
    assert timeout == 5
    assert req.get_header("Authorization") == "Bearer relay-secret"
    body = req.data.decode("utf-8")
    assert '"userid": "u1"' in body
    assert '"title": "标题"' in body
    assert '"content": "正文"' in body

    requests.clear()
    node_notifications._TOKEN_CACHE.clear()
    app_cfg = Settings(
        session_secret="s",
        dingtalk_mode="app",
        dingtalk_client_id="cid",
        dingtalk_client_secret="csecret",
        dingtalk_agent_id="42",
        dingtalk_timeout_seconds=5,
    )
    node_notifications.send_dingtalk(app_cfg, "u2", "标题", "正文")
    assert len(requests) == 2
    assert requests[0][0].full_url == node_notifications.DINGTOKEN_URL
    assert '"appKey": "cid"' in requests[0][0].data.decode("utf-8")
    send_url = requests[1][0].full_url
    assert send_url.startswith(node_notifications.DINGTALK_SEND_URL)
    assert "access_token=tok-1" in send_url
    send_body = requests[1][0].data.decode("utf-8")
    assert '"agent_id": "42"' in send_body
    assert '"userid_list": "u2"' in send_body

    def http_500(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 500, "err", {}, None)

    monkeypatch.setattr(node_notifications.urllib.request, "urlopen", http_500)
    with pytest.raises(urllib.error.HTTPError) as exc_info:
        node_notifications.send_dingtalk(relay, "u1", "标题", "正文")
    assert node_notifications._error_reason(exc_info.value) == "HTTP 500"


def test_import_completion_triggers_and_preserves_new_fields(
    ready_client, settings, seed_project
):
    owner_account = _account(ready_client, "owner1", "张三")
    reviewer_account = _account(ready_client, "rev1", "李四", "品质主管")
    project_id = seed_project(project_no="ND-IMP", model="M-1", name="导入项目")
    _patch(
        ready_client,
        project_id,
        7,
        {
            "owner_account_id": owner_account["id"],
            "reviewer_account_id": reviewer_account["id"],
            "material_url": "https://example.com/keep",
        },
    )
    data = build_workbook(
        [
            {
                "project_no": "ND-IMP",
                "name": "导入项目",
                "model": "M-1",
                "status_text": "进行中",
                "owner": "张三",
                "role_names": {8: "张三"},
                "nodes": {
                    7: {"value": "12-18", "fill": GREEN},
                    8: {"value": "12-19", "fill": GREEN},
                },
            }
        ]
    )
    resp = _uploads(ready_client, data)
    assert resp.status_code == 200, resp.text
    assert resp.json()["updated"] == 1

    node = _node(ready_client, project_id, 7)
    assert node["status"] == "已完成"
    assert node["material_url"] == "https://example.com/keep"
    assert node["reviewer_account_id"] == reviewer_account["id"]
    assert node["reviewer_name"] == "李四"

    rows = _reminders(settings, reminder_type="node_done")
    node7 = [r for r in rows if r.node_no == 7]
    # 导入把 owner_account_id 置空：本次通知用导入前账号（姓名未变），审核人照发
    assert sorted(r.account_id for r in node7) == sorted(
        [owner_account["id"], reviewer_account["id"]]
    )
    for row in node7:
        assert row.plan_date == date(2026, 12, 18)
        assert row.material_url == "https://example.com/keep"
        assert row.operator_name == "导入（admin）"
    # 同批其它已完成节点各自 1 次（该节点无负责人账号，仅审核人无→0 收件人）
    node8 = [r for r in rows if r.node_no == 8]
    assert node8 == []
    logs = _summary_logs(settings)
    assert len(logs) == 2
    assert logs[0].operator_name == "导入（admin）"
    assert logs[0].source == "导入"
    assert "收件人 2（张三、李四）" in logs[0].detail
    assert logs[1].detail == (
        "节点完成通知：收件人 0（无收件账号）；"
        "负责人跳过（导入更改姓名无账号）；站内 跳过；钉钉 跳过；邮件 跳过"
    )

    # 重导同一文件：全部 skip，不重发、不清空新字段
    again = _uploads(ready_client, data)
    assert again.status_code == 200, again.text
    assert again.json()["skipped"] == 1
    assert len(_reminders(settings, reminder_type="node_done")) == 2
    assert len(_summary_logs(settings)) == 2
    node = _node(ready_client, project_id, 7)
    assert node["material_url"] == "https://example.com/keep"
    assert node["reviewer_name"] == "李四"


def test_import_new_project_completed_node_triggers_once(ready_client, settings):
    data = build_workbook(
        [
            {
                "project_no": "ND-NEW",
                "name": "新导入项目",
                "model": "M-2",
                "status_text": "进行中",
                "owner": "—",
                "nodes": {1: {"value": "12-18", "fill": GREEN}},
            }
        ]
    )
    resp = _uploads(ready_client, data)
    assert resp.status_code == 200, resp.text
    assert resp.json()["inserted"] == 1
    logs = _summary_logs(settings)
    assert len(logs) == 1
    assert logs[0].detail == (
        "节点完成通知：收件人 0（无收件账号）；"
        "负责人跳过（导入前无账号）；站内 跳过；钉钉 跳过；邮件 跳过"
    )
    assert logs[0].operator_name == "导入（admin）"


def test_import_owner_name_changed_does_not_fallback(ready_client, settings, seed_project):
    owner_account = _account(ready_client, "owner1", "张三")
    project_id = seed_project(project_no="ND-IMP2", model="M-1")
    _patch(ready_client, project_id, 7, {"owner_account_id": owner_account["id"]})
    data = build_workbook(
        [
            {
                "project_no": "ND-IMP2",
                "name": "示例项目ND-IMP2",
                "model": "M-1",
                "status_text": "进行中",
                "owner": "—",
                "role_names": {8: "李四"},
                "nodes": {7: {"value": "12-18", "fill": GREEN}},
            }
        ]
    )
    resp = _uploads(ready_client, data)
    assert resp.status_code == 200, resp.text
    assert _reminders(settings, reminder_type="node_done") == []
    logs = _summary_logs(settings)
    assert len(logs) == 1
    assert logs[0].detail == (
        "节点完成通知：收件人 0（无收件账号）；"
        "负责人跳过（导入更改姓名无账号）；站内 跳过；钉钉 跳过；邮件 跳过"
    )


def test_import_owner_same_name_no_account_skip_reason_with_reviewer(
    ready_client, settings, seed_project
):
    reviewer = _account(ready_client, "rev1", "审核乙", "品质主管")
    project_id = seed_project(
        project_no="ND-IMP3",
        model="M-1",
        nodes={7: {"owner_name": "张三"}},
    )
    _patch(ready_client, project_id, 7, {"reviewer_account_id": reviewer["id"]})
    data = build_workbook(
        [
            {
                "project_no": "ND-IMP3",
                "name": "示例项目ND-IMP3",
                "model": "M-1",
                "status_text": "进行中",
                "owner": "—",
                "role_names": {8: "张三"},
                "nodes": {7: {"value": "12-18", "fill": GREEN}},
            }
        ]
    )
    resp = _uploads(ready_client, data)
    assert resp.status_code == 200, resp.text
    rows = _reminders(settings, reminder_type="node_done")
    assert [r.account_id for r in rows] == [reviewer["id"]]
    detail = _summary_logs(settings)[-1].detail
    assert "收件人 1（审核乙）" in detail
    assert "负责人跳过（导入前无账号）" in detail


def test_import_template_keeps_original_headers(ready_client, settings):
    # 导入模板不新增列：旧模板（无资料链接/审核人列）仍可正常导入
    data = build_workbook(
        [
            {
                "project_no": "ND-TPL",
                "name": "模板项目",
                "model": "M-3",
                "status_text": "进行中",
                "owner": "—",
                "nodes": {1: {"value": "未开始", "fill": GREEN}},
            }
        ]
    )
    resp = _uploads(ready_client, data)
    assert resp.status_code == 200, resp.text
    assert resp.json()["inserted"] == 1


def test_node_patch_logs_new_fields(ready_client, settings, seed_project):
    account = _account(ready_client, "rev", "审核甲", "品质主管")
    project_id = seed_project(project_no="ND-LOG", model="M-1")
    _patch(
        ready_client,
        project_id,
        7,
        {
            "material_url": "https://example.com/a",
            "reviewer_account_id": account["id"],
        },
    )
    engine, db = _db(settings)
    try:
        logs = db.scalars(
            select(OperationLog)
            .where(
                OperationLog.project_id == project_id,
                OperationLog.module == "节点",
            )
            .order_by(OperationLog.id)
        ).all()
        pairs = [(row.field, row.old_value, row.new_value) for row in logs]
        assert ("输出资料链接", None, "https://example.com/a") in pairs
        assert ("审核人", None, "审核甲") in pairs
        assert ("审核人账号", None, "审核甲") in pairs
    finally:
        db.close()
        engine.dispose()


def test_node_done_notification_format_a_without_link_and_with_attachments(
    ready_client, settings, seed_project, monkeypatch
):
    owner_account = _account(ready_client, "owner1", "负责人甲")
    owner_staff = _staff(
        ready_client,
        "负责人甲",
        email="owner@example.com",
        dingtalk_userid="ding-owner",
    )
    _link(ready_client, owner_staff["id"], owner_account["id"])
    monkeypatch.setattr(settings, "dingtalk_mode", "relay")
    monkeypatch.setattr(settings, "dingtalk_relay_url", "https://relay.example.test/notify")
    monkeypatch.setattr(node_notifications, "send_dingtalk", lambda *a: None)
    monkeypatch.setattr(node_notifications, "send_email", lambda *a: None)

    project_id = seed_project(project_no="ND-ATT", model="M-1")
    _patch(ready_client, project_id, 7, {"owner_account_id": owner_account["id"]})

    # 无链接：正文 2 行（无资料行、无附件行）
    event = {
        "project_name": "示例项目ND-ATT",
        "node_no": 7,
        "node_name": "设计图纸",
        "actual_date": TODAY.isoformat(),
        "operator": "admin",
        "material_url": None,
        "attachment_count": 0,
    }
    assert node_notifications.message_title(event) == "【项目跟踪】设计图纸 已完成｜示例项目ND-ATT"
    assert node_notifications.message_lines(event) == [
        "示例项目ND-ATT · 节点 #7 设计图纸",
        f"完成日期：{TODAY.isoformat()} ｜ 操作人：admin",
    ]
    assert node_notifications.message_html(event) == (
        "<p>示例项目ND-ATT · 节点 #7 设计图纸</p>"
        f"<p>完成日期：{TODAY.isoformat()} ｜ 操作人：admin</p>"
    )

    # 上传 1 个附件后置已完成：第 4 行带附件数，站内快照 attachment_count=1
    upload = ready_client.post(
        f"/api/projects/{project_id}/nodes/7/attachments",
        files={"file": ("报告.pdf", b"%PDF-1.4 demo", "application/pdf")},
    )
    assert upload.status_code == 201, upload.text
    assert _patch(ready_client, project_id, 7, {"status": "已完成"}).status_code == 200

    event_att = {
        **event,
        "material_url": "https://example.com/doc",
        "attachment_count": 1,
    }
    lines = node_notifications.message_lines(event_att)
    assert lines == [
        "示例项目ND-ATT · 节点 #7 设计图纸",
        f"完成日期：{TODAY.isoformat()} ｜ 操作人：admin",
        "资料：[查看资料](https://example.com/doc)",
        "资料附件：1 个（到项目详情查看）",
    ]
    assert node_notifications.message_html(event_att) == (
        "<p>示例项目ND-ATT · 节点 #7 设计图纸</p>"
        f"<p>完成日期：{TODAY.isoformat()} ｜ 操作人：admin</p>"
        '<p>资料：<a href="https://example.com/doc" target="_blank" rel="noopener">查看资料</a></p>'
        "<p>资料附件：1 个（到项目详情查看）</p>"
    )
    rows = _reminders(settings, reminder_type="node_done")
    assert len(rows) == 1
    assert rows[0].attachment_count == 1
    engine, db = _db(settings)
    try:
        items = reminders.list_reminders(
            db, owner_account["id"], filter="all", today=TODAY
        )
        assert items["items"][0]["attachment_count"] == 1
    finally:
        db.close()
        engine.dispose()


def test_health_version_is_0_21_0(ready_client):
    assert ready_client.get("/api/health").json()["version"] == "0.21.0"


def test_http_post_json_non_2xx_records_http_status(monkeypatch):
    class FakeResponse:
        status = 502

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr(
        node_notifications.urllib.request,
        "urlopen",
        lambda req, timeout=None: FakeResponse(),
    )
    with pytest.raises(RuntimeError) as exc_info:
        node_notifications._http_post_json("https://relay.example.test/notify", {}, 1)
    assert node_notifications._error_reason(exc_info.value) == "HTTP 502"


def test_smtp_timeout_error_returns_short_reason():
    assert node_notifications._error_reason(TimeoutError()) == "超时"
    assert node_notifications._error_reason(socket.timeout()) == "超时"
    assert node_notifications._error_reason(ValueError("x")) == "ValueError"
    assert node_notifications._error_reason(RuntimeError("HTTP 503")) == "HTTP 503"
    assert node_notifications._timeout(0.01) == 0.1
    assert node_notifications._timeout(99) == 5
