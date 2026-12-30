from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.models import (
    DingSend,
    NodeChangeLog,
    OperationLog,
    Project,
    ProjectFollow,
    ProjectNode,
    Reminder,
    ReminderSetting,
    StatusLog,
)
from app.services import ding, metrics, node_notifications
from app.services import reminders as reminder_service
from tests.test_permissions import _make_member
from tests.test_reminders import _add_project, _open

TODAY = date(2026, 12, 30)
NOW = datetime(2026, 12, 30, 2, 0, 0)  # 10:00 Asia/Shanghai
NO_RECIPIENT_MSG = "该节点负责人未关联可用账号，无法叮一下"


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    state = {"now": NOW}
    monkeypatch.setattr(metrics, "today_shanghai", lambda: TODAY)
    monkeypatch.setattr(ding, "utcnow", lambda: state["now"])
    return state


@pytest.fixture
def relay(settings, monkeypatch):
    monkeypatch.setattr(settings, "dingtalk_mode", "relay")
    monkeypatch.setattr(settings, "dingtalk_relay_url", "https://relay.example.test/notify")
    monkeypatch.setattr(settings, "dingtalk_relay_userid", "")
    return settings


def _recipient(
    ready_client,
    username,
    display_name,
    job_role="结构工程师",
    *,
    dingtalk_userid="u-1",
    link=True,
    active=True,
):
    resp = ready_client.post(
        "/api/accounts",
        json={"username": username, "display_name": display_name, "job_role": job_role},
    )
    assert resp.status_code == 201, resp.text
    account = resp.json()["account"]
    if link:
        payload = {"name": display_name, "job_role": job_role}
        if dingtalk_userid is not None:
            payload["dingtalk_userid"] = dingtalk_userid
        staff = ready_client.post("/api/staff", json=payload)
        assert staff.status_code == 201, staff.text
        linked = ready_client.post(
            f"/api/staff/{staff.json()['staff']['id']}/link-account",
            json={"account_id": account["id"]},
        )
        assert linked.status_code == 200, linked.text
    if not active:
        patched = ready_client.patch(
            f"/api/accounts/{account['id']}", json={"is_active": False}
        )
        assert patched.status_code == 200, patched.text
    return account


def _node(node_no, name, owner_account_id, **extra):
    return {
        "node_no": node_no,
        "name": name,
        "status": "进行中",
        "plan_date": TODAY,
        "owner_account_id": owner_account_id,
        "owner_name": "李四",
        "owner_role": "结构工程师",
        **extra,
    }


def _preview(client, items):
    return client.post("/api/ding/preview", json={"items": items})


def _send(client, items):
    return client.post("/api/ding/send", json={"items": items})


def _reminder_rows(settings, **filters):
    engine, db = _open(settings)
    try:
        query = select(Reminder).order_by(Reminder.id)
        for key, value in filters.items():
            query = query.where(getattr(Reminder, key) == value)
        return db.scalars(query).all()
    finally:
        db.close()
        engine.dispose()


def _ding_rows(settings):
    engine, db = _open(settings)
    try:
        return db.scalars(select(DingSend).order_by(DingSend.id)).all()
    finally:
        db.close()
        engine.dispose()


def _logs(settings):
    engine, db = _open(settings)
    try:
        return db.scalars(
            select(OperationLog)
            .where(OperationLog.module == "提醒与工作台")
            .order_by(OperationLog.id)
        ).all()
    finally:
        db.close()
        engine.dispose()


def _seed_sends(settings, sender_id, recipient_id, project_id, node_id, count, created_at):
    engine, db = _open(settings)
    try:
        for _ in range(count):
            db.add(
                DingSend(
                    created_at=created_at,
                    sender_account_id=sender_id,
                    recipient_account_id=recipient_id,
                    project_id=project_id,
                    node_id=node_id,
                    channel="in_app",
                )
            )
        db.commit()
    finally:
        db.close()
        engine.dispose()


def test_preview_templates_five_variants_and_fields(app, relay, settings, ready_client):
    sender_client, sender = _make_member(ready_client, app, "wangwu", "王五")
    recipient = _recipient(ready_client, "lisi", "李四")
    nodes = [
        _node(1, "今天节点", recipient["id"]),
        _node(2, "临期节点", recipient["id"], plan_date=TODAY + timedelta(days=3)),
        _node(3, "一般节点", recipient["id"], plan_date=TODAY + timedelta(days=4)),
        _node(4, "逾期节点", recipient["id"], plan_date=TODAY - timedelta(days=2)),
        _node(5, "无日期节点", recipient["id"], plan_date=None),
    ]
    pid, _ = _add_project(
        settings, "P-1", nodes, name="示例项目", owner_account_id=sender["id"]
    )
    resp = _preview(
        sender_client, [{"project_id": pid, "node_no": n["node_no"]} for n in nodes]
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["sender_name"] == "王五"
    assert body["today"] == "2026-12-30"
    items = body["items"]
    assert [it["state"] for it in items] == [
        "today",
        "due_soon",
        "general",
        "overdue",
        "general",
    ]
    assert [it["state_label"] for it in items] == [
        "今天到期",
        "还剩 3 天",
        "一般提醒",
        "已逾期 2 天",
        "一般提醒",
    ]
    assert [it["days"] for it in items] == [0, 3, None, 2, None]
    assert [it["default_message"] for it in items] == [
        "李四，节点「今天节点」（示例项目 · 节点#1）计划 2026-12-30 完成，"
        "今天到期，请尽快推进并更新进度。—— 王五",
        "李四，节点「临期节点」（示例项目 · 节点#2）计划 2027-01-02 完成，"
        "还剩 3 天，请尽快推进并更新进度。—— 王五",
        "李四，节点「一般节点」（示例项目 · 节点#3）计划 2027-01-03 完成，"
        "请关注进展。—— 王五",
        "李四，节点「逾期节点」（示例项目 · 节点#4）计划 2026-12-28 完成，"
        "已逾期 2 天，请尽快跟进处理。—— 王五",
        "李四，节点「无日期节点」（示例项目 · 节点#5）尚未填计划完成日，"
        "请尽快补充。—— 王五",
    ]
    first = items[0]
    assert first["project_id"] == pid
    assert first["project_no"] == "P-1"
    assert first["project_name"] == "示例项目"
    assert first["project_model"] == "M-1"
    assert first["node_name"] == "今天节点"
    assert first["phase"] == "立项"
    assert first["node_status"] == "进行中"
    assert first["plan_date"] == "2026-12-30"
    assert first["recipient"] == {
        "account_id": recipient["id"],
        "name": "李四",
        "job_role": "结构工程师",
        "display": "李四 · 结构工程师",
    }
    assert first["allowed"] is True
    assert first["reason"] is None
    assert first["blocked_message"] is None
    assert first["deliverable"] == "both"
    assert first["cooldown_minutes"] == 0
    assert items[4]["plan_date"] is None


def test_preview_validation_and_auth(app, settings):
    anon = TestClient(app)
    body = {"items": [{"project_id": 1, "node_no": 1}]}
    assert anon.post("/api/ding/preview", json=body).status_code == 401
    send_body = {"items": [{**body["items"][0], "message": "x"}]}
    assert anon.post("/api/ding/send", json=send_body).status_code == 401


def test_permission_matrix_preview_and_send(app, relay, settings, ready_client):
    owner_client, owner = _make_member(ready_client, app, "owner", "负责人甲")
    follower_client, follower = _make_member(ready_client, app, "follower", "关注丙")
    stranger_client, _ = _make_member(ready_client, app, "stranger", "路人乙")
    recipient = _recipient(ready_client, "lisi", "李四")
    pid, _ = _add_project(
        settings,
        "PERM-1",
        [
            _node(1, "正常节点", recipient["id"]),
            _node(2, "已完成节点", recipient["id"], status="已完成"),
            _node(3, "不适用节点", recipient["id"], status="不适用"),
            _node(4, "无账号节点", None),
            _node(5, "自己节点", owner["id"], status="未开始"),
        ],
        name="权限项目",
        owner_account_id=owner["id"],
    )
    engine, db = _open(settings)
    try:
        now = ding.utcnow()
        db.add(
            ProjectFollow(
                account_id=follower["id"],
                project_id=pid,
                pinned=False,
                created_at=now,
                updated_at=now,
            )
        )
        db.commit()
    finally:
        db.close()
        engine.dispose()

    all_items = [{"project_id": pid, "node_no": n} for n in (1, 2, 3, 4, 5)]
    admin_items = _preview(ready_client, all_items).json()["items"]
    assert [(it["allowed"], it["reason"]) for it in admin_items] == [
        (True, None),
        (False, "node_done"),
        (False, "node_done"),
        (False, "no_recipient"),
        (True, None),
    ]
    assert admin_items[3]["deliverable"] == "blocked"
    assert admin_items[3]["blocked_message"] == NO_RECIPIENT_MSG
    assert admin_items[3]["default_message"] == ""
    assert admin_items[1]["blocked_message"] is None
    assert admin_items[1]["default_message"] == ""

    owner_items = _preview(owner_client, all_items).json()["items"]
    assert [(it["allowed"], it["reason"]) for it in owner_items] == [
        (True, None),
        (False, "node_done"),
        (False, "node_done"),
        (False, "no_recipient"),
        (False, "self"),
    ]
    assert owner_items[4]["default_message"] == ""

    follower_items = _preview(follower_client, all_items).json()["items"]
    assert follower_items[0]["allowed"] is True
    assert follower_items[1]["reason"] == "node_done"

    stranger_items = _preview(stranger_client, all_items).json()["items"]
    assert all(it["allowed"] is False and it["reason"] == "forbidden" for it in stranger_items)
    assert all(it["project_name"] == "" and it["recipient"] is None for it in stranger_items)

    missing = _preview(stranger_client, [{"project_id": 9999, "node_no": 1}]).json()["items"][0]
    assert missing["allowed"] is False and missing["reason"] == "forbidden"
    missing_owner = _preview(owner_client, [{"project_id": pid, "node_no": 99}]).json()["items"][0]
    assert missing_owner["reason"] == "forbidden"

    def send_as(client, node_no, message="请尽快推进"):
        return _send(client, [{"project_id": pid, "node_no": node_no, "message": message}])

    assert send_as(stranger_client, 1).status_code == 403
    assert send_as(stranger_client, 1).json()["detail"] == "forbidden"
    assert send_as(owner_client, 5).status_code == 403
    done = send_as(ready_client, 2)
    assert done.status_code == 400
    assert done.json()["detail"] == "该节点已完成，无需叮一下"
    no_rec = send_as(ready_client, 4)
    assert no_rec.status_code == 400
    assert no_rec.json()["detail"] == NO_RECIPIENT_MSG
    missing_send = _send(ready_client, [{"project_id": 9999, "node_no": 1, "message": "x"}])
    assert missing_send.status_code == 403


def test_project_status_and_inactive_recipient(app, relay, settings, ready_client):
    sender_client, sender = _make_member(ready_client, app, "wangwu", "王五")
    recipient = _recipient(ready_client, "lisi", "李四")
    inactive = _recipient(ready_client, "zhaoliu", "赵六", active=False, dingtalk_userid="u-6")
    for index, status in enumerate(("后续工作", "已完成", "停止"), start=1):
        pid, _ = _add_project(
            settings,
            f"CLOSED-{index}",
            [_node(1, "节点一", recipient["id"])],
            status=status,
            owner_account_id=sender["id"],
        )
        item = _preview(sender_client, [{"project_id": pid, "node_no": 1}]).json()["items"][0]
        assert item["allowed"] is False
        assert item["reason"] == "project_closed"
        assert item["deliverable"] == "blocked"
        assert item["blocked_message"] is None
        resp = _send(
            sender_client,
            [{"project_id": pid, "node_no": 1, "message": "请尽快推进"}],
        )
        assert resp.status_code == 400
        assert resp.json()["detail"] == "项目当前状态不可叮一下"
    paused_id, _ = _add_project(
        settings,
        "PAUSED-1",
        [_node(1, "节点一", recipient["id"])],
        status="暂停中",
        owner_account_id=sender["id"],
    )
    paused = _preview(sender_client, [{"project_id": paused_id, "node_no": 1}]).json()["items"][0]
    assert paused["allowed"] is True

    inactive_pid, _ = _add_project(
        settings,
        "INACTIVE-1",
        [_node(1, "节点一", inactive["id"])],
        owner_account_id=sender["id"],
    )
    item = _preview(sender_client, [{"project_id": inactive_pid, "node_no": 1}]).json()["items"][0]
    assert item["allowed"] is False
    assert item["reason"] == "recipient_inactive"
    assert item["deliverable"] == "blocked"
    assert item["blocked_message"] == NO_RECIPIENT_MSG
    resp = _send(
        sender_client,
        [{"project_id": inactive_pid, "node_no": 1, "message": "请尽快推进"}],
    )
    assert resp.status_code == 400
    assert resp.json()["detail"] == NO_RECIPIENT_MSG


def test_deliverable_fallback_and_config(app, relay, settings, monkeypatch, ready_client):
    sender_client, sender = _make_member(ready_client, app, "wangwu", "王五")
    linked = _recipient(ready_client, "li1", "李四", dingtalk_userid="u-1")
    no_staff = _recipient(ready_client, "li2", "王五", link=False)
    no_userid = _recipient(ready_client, "li3", "赵六", dingtalk_userid=None)
    pid, _ = _add_project(
        settings,
        "FB-1",
        [
            _node(1, "有钉钉", linked["id"]),
            _node(2, "未关联人员", no_staff["id"]),
            _node(3, "无钉钉ID", no_userid["id"]),
        ],
        name="兜底项目",
        owner_account_id=sender["id"],
    )
    calls = []
    monkeypatch.setattr(
        ding, "send_dingtalk", lambda *args: calls.append(args)
    )

    items = _preview(
        sender_client, [{"project_id": pid, "node_no": n} for n in (1, 2, 3)]
    ).json()["items"]
    assert [it["deliverable"] for it in items] == ["both", "in_app_only", "in_app_only"]
    assert all(it["allowed"] for it in items)

    resp = _send(
        sender_client,
        [{"project_id": pid, "node_no": 2, "message": "请尽快推进"}],
    )
    assert resp.status_code == 200
    result = resp.json()["results"][0]
    assert result["outcome"] == "in_app_only"
    assert result["message"] == "已叮 王五（未关联钉钉账号，已发站内提醒）"
    assert calls == []

    resp = _send(
        sender_client,
        [{"project_id": pid, "node_no": 3, "message": "请尽快推进"}],
    )
    assert resp.json()["results"][0]["outcome"] == "in_app_only"
    assert resp.json()["results"][0]["message"] == "已叮 赵六（未关联钉钉账号，已发站内提醒）"
    assert calls == []

    monkeypatch.setattr(settings, "dingtalk_mode", "")
    item = _preview(sender_client, [{"project_id": pid, "node_no": 1}]).json()["items"][0]
    assert item["deliverable"] == "in_app_only"
    resp = _send(
        sender_client,
        [{"project_id": pid, "node_no": 1, "message": "请尽快推进"}],
    )
    result = resp.json()["results"][0]
    assert result["outcome"] == "in_app_only"
    assert result["message"] == "已叮 李四（钉钉未配置，已发站内提醒）"
    assert calls == []

    rows = _ding_rows(settings)
    assert [row.channel for row in rows] == ["in_app", "in_app", "in_app"]
    details = [log.detail for log in _logs(settings)]
    assert details == [
        "叮一下 → 王五（站内降级：未关联钉钉账号）",
        "叮一下 → 赵六（站内降级：未关联钉钉账号）",
        "叮一下 → 李四（站内降级：钉钉未配置）",
    ]


def test_send_both_success_and_no_side_effects(app, relay, settings, monkeypatch, ready_client):
    sender_client, sender = _make_member(ready_client, app, "wangwu", "王五")
    recipient = _recipient(ready_client, "lisi", "李四")
    pid, node_ids = _add_project(
        settings,
        "OK-1",
        [_node(1, "方案评审", recipient["id"], status="进行中")],
        name="成功项目",
        owner_account_id=sender["id"],
    )
    sent = []

    def fake_send(settings_arg, userid, title, content):
        sent.append((settings_arg.dingtalk_relay_url, userid, title, content))

    monkeypatch.setattr(node_notifications, "send_dingtalk", fake_send)
    content = "自定义内容\n第二行"
    resp = _send(
        sender_client,
        [{"project_id": pid, "node_no": 1, "message": content}],
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["sender_today_count"] == 1
    assert body["results"] == [
        {
            "project_id": pid,
            "node_no": 1,
            "outcome": "sent",
            "message": "已叮 李四",
            "recipient_name": "李四",
        }
    ]
    assert sent == [
        (
            "https://relay.example.test/notify",
            "u-1",
            "【项目跟踪】叮一下：方案评审｜成功项目",
            content,
        )
    ]

    rows = _ding_rows(settings)
    assert len(rows) == 1
    assert rows[0].channel == "dingtalk"
    assert rows[0].sender_account_id == sender["id"]
    assert rows[0].recipient_account_id == recipient["id"]
    assert rows[0].project_id == pid
    assert rows[0].node_id == node_ids[1]
    assert rows[0].created_at == NOW

    reminders = _reminder_rows(settings, reminder_type="ding")
    assert len(reminders) == 1
    row = reminders[0]
    assert row.account_id == recipient["id"]
    assert row.project_id == pid
    assert row.node_id == node_ids[1]
    assert row.plan_date == TODAY
    assert row.days == 0
    assert 1 <= len(row.period_key) <= 16
    assert row.project_no == "OK-1"
    assert row.project_name == "成功项目"
    assert row.project_model == "M-1"
    assert row.node_no == 1
    assert row.node_name == "方案评审"
    assert row.phase == "立项"
    assert row.owner_name == "李四"
    assert row.owner_role == "结构工程师"
    assert row.operator_name == "王五"
    assert row.message == content
    assert row.created_at == NOW
    assert row.read_at is None and row.invalidated_at is None
    assert _reminder_rows(settings, reminder_type="node_done") == []

    logs = _logs(settings)
    assert len(logs) == 1
    log = logs[0]
    assert log.module == "提醒与工作台"
    assert log.action == "其他"
    assert log.target_type == "node"
    assert log.target_id == node_ids[1]
    assert log.project_id == pid
    assert log.node_no == 1
    assert log.target_name == "#1 方案评审（成功项目）"
    assert log.operator_name == "王五"
    assert log.operator_account_id == sender["id"]
    assert log.detail == "叮一下 → 李四（钉钉成功＋站内）"

    engine, db = _open(settings)
    try:
        node = db.get(ProjectNode, node_ids[1])
        project = db.get(Project, pid)
        assert node.status == "进行中"
        assert node.plan_date == TODAY
        assert node.owner_account_id == recipient["id"]
        assert node.node_progress is None
        assert project.status == "进行中"
        assert project.name == "成功项目"
        assert db.scalars(select(StatusLog)).all() == []
        assert db.scalars(select(NodeChangeLog)).all() == []
        assert db.scalars(select(ReminderSetting)).all() == []
    finally:
        db.close()
        engine.dispose()


def test_send_dingtalk_failure_and_timeout_not_counted(
    app, relay, settings, monkeypatch, ready_client
):
    sender_client, sender = _make_member(ready_client, app, "wangwu", "王五")
    recipient = _recipient(ready_client, "lisi", "李四")
    pid, _ = _add_project(
        settings,
        "FAIL-1",
        [_node(1, "失败节点", recipient["id"])],
        owner_account_id=sender["id"],
    )

    def timeout(*args):
        raise TimeoutError()

    monkeypatch.setattr(ding, "send_dingtalk", timeout)
    resp = _send(
        sender_client,
        [{"project_id": pid, "node_no": 1, "message": "请尽快推进"}],
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["sender_today_count"] == 0
    assert body["results"][0]["outcome"] == "failed"
    assert body["results"][0]["message"] == "钉钉发送失败：超时（已发站内提醒）"
    assert _ding_rows(settings) == []
    assert len(_reminder_rows(settings, reminder_type="ding")) == 1
    assert _logs(settings)[0].detail == "叮一下 → 李四（钉钉失败：超时，已发站内提醒）"

    def server_error(*args):
        raise RuntimeError("HTTP 502")

    monkeypatch.setattr(ding, "send_dingtalk", server_error)
    resp = _send(
        sender_client,
        [{"project_id": pid, "node_no": 1, "message": "请尽快推进"}],
    )
    assert resp.json()["results"][0]["message"] == "钉钉发送失败：HTTP 502（已发站内提醒）"
    assert _ding_rows(settings) == []

    monkeypatch.setattr(ding, "send_dingtalk", lambda *args: None)
    resp = _send(
        sender_client,
        [{"project_id": pid, "node_no": 1, "message": "请尽快推进"}],
    )
    assert resp.json()["results"][0]["outcome"] == "sent"
    assert len(_ding_rows(settings)) == 1


def test_cooldown_30_minutes_shared_and_fallback_counts(
    app, settings, monkeypatch, clock, ready_client
):
    owner_client, owner = _make_member(ready_client, app, "owner", "负责人甲")
    recipient = _recipient(ready_client, "lisi", "李四")
    pid, _ = _add_project(
        settings,
        "COOL-1",
        [
            _node(1, "冷却节点", recipient["id"]),
            _node(2, "别的节点", recipient["id"]),
        ],
        owner_account_id=owner["id"],
    )
    monkeypatch.setattr(settings, "dingtalk_mode", "")
    first = _send(
        owner_client,
        [{"project_id": pid, "node_no": 1, "message": "请尽快推进"}],
    )
    assert first.json()["results"][0]["outcome"] == "in_app_only"

    second = _send(
        ready_client,
        [{"project_id": pid, "node_no": 1, "message": "请尽快推进"}],
    )
    assert second.status_code == 200
    result = second.json()["results"][0]
    assert result["outcome"] == "cooldown"
    assert result["message"] == "该节点刚叮过，约 30 分钟后再试"
    assert result["remaining_minutes"] == 30
    assert len(_ding_rows(settings)) == 1
    assert len(_reminder_rows(settings, reminder_type="ding")) == 1
    assert len(_logs(settings)) == 1

    clock["now"] = NOW + timedelta(minutes=10)
    third = _send(
        ready_client,
        [{"project_id": pid, "node_no": 1, "message": "请尽快推进"}],
    )
    assert third.json()["results"][0]["remaining_minutes"] == 20
    assert third.json()["results"][0]["message"] == "该节点刚叮过，约 20 分钟后再试"

    other = _send(
        ready_client,
        [{"project_id": pid, "node_no": 2, "message": "请尽快推进"}],
    )
    assert other.json()["results"][0]["outcome"] == "in_app_only"

    clock["now"] = NOW + timedelta(minutes=30)
    again = _send(
        ready_client,
        [{"project_id": pid, "node_no": 1, "message": "再叮一次"}],
    )
    assert again.json()["results"][0]["outcome"] == "in_app_only"
    assert len(_ding_rows(settings)) == 3


def test_daily_limit_shanghai_boundary_and_batch_quota(
    app, relay, settings, monkeypatch, clock, ready_client
):
    monkeypatch.setattr(settings, "dingtalk_mode", "")
    sender_client, sender = _make_member(ready_client, app, "wangwu", "王五")
    recipient = _recipient(ready_client, "lisi", "李四")
    pid, node_ids = _add_project(
        settings,
        "DAY-1",
        [_node(n, f"节点{n}", recipient["id"]) for n in range(1, 13)],
        owner_account_id=sender["id"],
    )
    day_start = datetime(2026, 12, 29, 16, 0, 0)  # 2026-12-30 00:00 上海
    _seed_sends(
        settings,
        sender["id"],
        recipient["id"],
        pid,
        node_ids[1],
        2,
        day_start - timedelta(seconds=1),
    )
    _seed_sends(settings, sender["id"], recipient["id"], pid, node_ids[1], 49, day_start)
    resp = _send(
        sender_client,
        [{"project_id": pid, "node_no": 1, "message": "请尽快推进"}],
    )
    assert resp.json()["results"][0]["outcome"] == "in_app_only"
    assert resp.json()["sender_today_count"] == 50

    blocked = _send(
        sender_client,
        [{"project_id": pid, "node_no": 2, "message": "请尽快推进"}],
    )
    result = blocked.json()["results"][0]
    assert result["outcome"] == "limit"
    assert result["message"] == "今日叮一下已达上限（50 条），请明天再试"
    assert blocked.json()["sender_today_count"] == 50
    assert len(_reminder_rows(settings, reminder_type="ding")) == 1

    # 换个发送人不共享每日上限，但冷却按节点 × 收件人共享
    owner_client, owner = _make_member(ready_client, app, "owner", "负责人甲")
    engine, db = _open(settings)
    try:
        project = db.get(Project, pid)
        project.owner_account_id = owner["id"]
        db.commit()
    finally:
        db.close()
        engine.dispose()
    owner_send = _send(
        owner_client,
        [{"project_id": pid, "node_no": 2, "message": "请尽快推进"}],
    )
    assert owner_send.json()["results"][0]["outcome"] == "in_app_only"
    assert owner_send.json()["sender_today_count"] == 1


def test_batch_daily_limit_counts_reserved_but_not_failures(
    app, relay, settings, monkeypatch, ready_client
):
    monkeypatch.setattr(settings, "dingtalk_mode", "")
    sender_client, sender = _make_member(ready_client, app, "wangwu", "王五")
    recipient = _recipient(ready_client, "lisi", "李四")
    pid, node_ids = _add_project(
        settings,
        "DAY-2",
        [_node(n, f"节点{n}", recipient["id"]) for n in range(1, 5)],
        owner_account_id=sender["id"],
    )
    day_start = datetime(2026, 12, 29, 16, 0, 0)
    _seed_sends(settings, sender["id"], recipient["id"], pid, node_ids[1], 49, day_start)
    items = [
        {"project_id": pid, "node_no": n, "message": "请尽快推进"} for n in (1, 2, 3)
    ]
    resp = _send(sender_client, items)
    assert [r["outcome"] for r in resp.json()["results"]] == [
        "in_app_only",
        "limit",
        "limit",
    ]
    assert resp.json()["sender_today_count"] == 50

    # 新的一天：失败不占名额，批量内后续条目可用
    clock_day = datetime(2026, 12, 30, 16, 0, 0)  # 2026-12-31 00:00 上海
    monkeypatch.setattr(metrics, "today_shanghai", lambda: date(2026, 12, 31))
    monkeypatch.setattr(ding, "utcnow", lambda: clock_day)
    _seed_sends(settings, sender["id"], recipient["id"], pid, node_ids[4], 49, clock_day)
    no_staff = _recipient(ready_client, "noli", "钱七", link=False)
    engine, db = _open(settings)
    try:
        db.get(ProjectNode, node_ids[2]).owner_account_id = no_staff["id"]
        db.commit()
    finally:
        db.close()
        engine.dispose()
    monkeypatch.setattr(settings, "dingtalk_mode", "relay")
    monkeypatch.setattr(
        ding, "send_dingtalk", lambda *args: (_ for _ in ()).throw(TimeoutError())
    )
    resp = _send(
        sender_client,
        [{"project_id": pid, "node_no": 1, "message": "请尽快推进"}],
    )
    assert resp.json()["results"][0]["outcome"] == "failed"
    assert resp.json()["sender_today_count"] == 49
    resp = _send(
        sender_client,
        [{"project_id": pid, "node_no": 2, "message": "请尽快推进"}],
    )
    assert resp.json()["results"][0]["outcome"] == "in_app_only"
    assert resp.json()["sender_today_count"] == 50


def test_batch_mixed_outcomes_order_and_validation(
    app, relay, settings, monkeypatch, ready_client
):
    sender_client, sender = _make_member(ready_client, app, "wangwu", "王五")
    no_staff = _recipient(ready_client, "noli", "钱七", link=False)
    pid, _ = _add_project(
        settings,
        "BATCH-1",
        [
            _node(1, "站内节点", no_staff["id"]),
            _node(2, "已完成节点", no_staff["id"], status="已完成"),
            _node(3, "冷却节点", no_staff["id"]),
            _node(4, "无账号节点", None),
            _node(5, "站内节点二", no_staff["id"]),
            _node(6, "自己节点", sender["id"]),
        ],
        name="批量项目",
        owner_account_id=sender["id"],
    )
    monkeypatch.setattr(settings, "dingtalk_mode", "")
    assert _send(
        sender_client, [{"project_id": pid, "node_no": 3, "message": "先叮一次"}]
    ).status_code == 200

    items = [
        {"project_id": pid, "node_no": n, "message": "请尽快推进"}
        for n in (1, 2, 3, 4, 5)
    ]
    resp = _send(sender_client, items)
    assert resp.status_code == 200, resp.text
    results = resp.json()["results"]
    assert [(r["node_no"], r["outcome"]) for r in results] == [
        (1, "in_app_only"),
        (2, "blocked"),
        (3, "cooldown"),
        (4, "blocked"),
        (5, "in_app_only"),
    ]
    assert results[1]["message"] == "该节点已完成，无需叮一下"
    assert results[2]["remaining_minutes"] == 30
    assert results[3]["message"] == NO_RECIPIENT_MSG
    assert results[3]["recipient_name"] is None
    assert all(r["project_id"] == pid for r in results)

    logs = _logs(settings)
    assert len(logs) == 3  # 先叮一次 + 批量两条

    # 批量含自己（self）或无权条目 → 整个请求 403
    before = len(_ding_rows(settings))
    denied = _send(
        sender_client,
        [
            {"project_id": pid, "node_no": 1, "message": "请尽快推进"},
            {"project_id": pid, "node_no": 6, "message": "请尽快推进"},
        ],
    )
    assert denied.status_code == 403
    assert len(_ding_rows(settings)) == before

    stranger_client, _ = _make_member(ready_client, app, "stranger", "路人乙")
    denied2 = _send(
        stranger_client,
        [{"project_id": pid, "node_no": n, "message": "请尽快推进"} for n in (1, 5)],
    )
    assert denied2.status_code == 403

    assert _send(sender_client, []).status_code == 422
    assert _preview(sender_client, []).status_code == 422
    assert _preview(
        sender_client,
        [{"project_id": pid, "node_no": 1}] * 101,
    ).status_code == 422

    too_many = _send(
        sender_client,
        [{"project_id": pid, "node_no": 1, "message": "请尽快推进"}] * 21,
    )
    assert too_many.status_code == 400
    assert too_many.json()["detail"] == "单次最多叮 20 条，请减少勾选后重试"

    empty = _send(sender_client, [{"project_id": pid, "node_no": 1, "message": ""}])
    assert empty.status_code == 400
    assert empty.json()["detail"] == "消息内容不能为空"
    blank = _send(sender_client, [{"project_id": pid, "node_no": 1, "message": "   "}])
    assert blank.status_code == 400
    assert blank.json()["detail"] == "消息内容不能为空"
    too_long = _send(
        sender_client, [{"project_id": pid, "node_no": 1, "message": "字" * 201}]
    )
    assert too_long.status_code == 400
    assert too_long.json()["detail"] == "消息内容不能超过 200 字"


def test_batch_twenty_items_succeeds_and_limit_twenty_one(app, settings, monkeypatch, ready_client):
    sender_client, sender = _make_member(ready_client, app, "wangwu", "王五")
    no_staff = _recipient(ready_client, "noli", "钱七", link=False)
    pid, _ = _add_project(
        settings,
        "BATCH-20",
        [_node(n, f"节点{n}", no_staff["id"]) for n in range(1, 22)],
        owner_account_id=sender["id"],
    )
    monkeypatch.setattr(settings, "dingtalk_mode", "")
    resp = _send(
        sender_client,
        [{"project_id": pid, "node_no": n, "message": f"消息{n}"} for n in range(1, 21)],
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert len(body["results"]) == 20
    assert all(r["outcome"] == "in_app_only" for r in body["results"])
    assert body["sender_today_count"] == 20
    reminders = _reminder_rows(settings, reminder_type="ding")
    assert len(reminders) == 20
    assert len({r.period_key for r in reminders}) == 20
    assert {r.message for r in reminders} == {f"消息{n}" for n in range(1, 21)}
    assert len(_logs(settings)) == 20

    denied = _send(
        sender_client,
        [{"project_id": pid, "node_no": n, "message": "x"} for n in range(1, 22)],
    )
    assert denied.status_code == 400
    assert denied.json()["detail"] == "单次最多叮 20 条，请减少勾选后重试"


def test_ding_reminder_unread_ignores_in_app_switch_and_stays_valid(
    app, settings, monkeypatch, ready_client
):
    sender_client, sender = _make_member(ready_client, app, "wangwu", "王五")
    (recipient_client, recipient) = _make_member(
        ready_client, app, "lisi", "李四", "结构工程师"
    )
    staff = ready_client.post(
        "/api/staff",
        json={"name": "李四", "job_role": "结构工程师", "dingtalk_userid": "u-li"},
    )
    assert staff.status_code == 201, staff.text
    linked = ready_client.post(
        f"/api/staff/{staff.json()['staff']['id']}/link-account",
        json={"account_id": recipient["id"]},
    )
    assert linked.status_code == 200, linked.text
    pid, node_ids = _add_project(
        settings,
        "REM-1",
        [_node(1, "铃铛节点", recipient["id"])],
        name="铃铛项目",
        owner_account_id=sender["id"],
    )
    monkeypatch.setattr(settings, "dingtalk_mode", "")
    patched = recipient_client.patch(
        "/api/reminders/settings", json={"in_app_enabled": False}
    )
    assert patched.status_code == 200
    assert patched.json()["in_app_enabled"] is False

    content = "李四，请尽快更新进度\n第二行"
    resp = _send(
        sender_client,
        [{"project_id": pid, "node_no": 1, "message": content}],
    )
    assert resp.json()["results"][0]["outcome"] == "in_app_only"
    assert recipient_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 1
    }
    listed = recipient_client.get("/api/reminders?filter=unread").json()
    assert listed["total"] == 1
    item = listed["items"][0]
    assert item["type"] == "ding"
    assert item["message"] == content
    assert item["operator_name"] == "王五"
    assert item["project_name"] == "铃铛项目"
    assert item["node_no"] == 1
    assert item["node_name"] == "铃铛节点"
    assert item["phase"] == "立项"
    assert item["owner_name"] == "李四"
    assert item["plan_date"] == "2026-12-30"
    assert item["is_read"] is False

    # 项目关闭/节点完成后 ding 提醒仍有效
    engine, db = _open(settings)
    try:
        project = db.get(Project, pid)
        node = db.get(ProjectNode, node_ids[1])
        project.status = "已完成"
        node.status = "已完成"
        db.commit()
        monkeypatch.setattr(metrics, "today_shanghai", lambda: date(2027, 1, 5))
        reminder_service.run_reminders(db, today=date(2027, 1, 5))
        ding_row = db.scalar(select(Reminder).where(Reminder.reminder_type == "ding"))
        assert ding_row.invalidated_at is None
    finally:
        db.close()
        engine.dispose()
    assert recipient_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 1
    }
    read = recipient_client.post(f"/api/reminders/{item['id']}/read")
    assert read.status_code == 200
    assert read.json()["reminder"]["message"] == content
    assert read.json()["unread_count"] == 0
    assert recipient_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 0
    }
    assert recipient_client.get("/api/reminders?filter=unread").json()["total"] == 0
    all_items = recipient_client.get("/api/reminders?filter=all").json()["items"]
    assert any(it["type"] == "ding" and it["is_read"] for it in all_items)


def test_item_payload_message_none_for_regular_reminders(app, settings, monkeypatch, ready_client):
    _, recipient = _make_member(ready_client, app, "lisi", "李四", "结构工程师")
    pid, _ = _add_project(
        settings,
        "PL-1",
        [_node(1, "到期节点", recipient["id"], plan_date=TODAY, owner_name="李四")],
        owner_account_id=recipient["id"],
    )
    engine, db = _open(settings)
    try:
        result = reminder_service.run_reminders(db, today=TODAY)
        assert result["created"] == 1
        due = db.scalar(select(Reminder).where(Reminder.reminder_type == "today"))
        payload = reminder_service.item_payload(due)
        assert payload["message"] is None
        assert payload["project_id"] == pid
    finally:
        db.close()
        engine.dispose()


def test_same_batch_duplicate_second_is_cooldown(
    app, settings, monkeypatch, ready_client
):
    sender_client, sender = _make_member(ready_client, app, "wangwu", "王五")
    recipient = _recipient(ready_client, "lisi", "李四")
    pid, _ = _add_project(
        settings,
        "DUP-1",
        [_node(1, "重复节点", recipient["id"])],
        name="重复项目",
        owner_account_id=sender["id"],
    )
    monkeypatch.setattr(settings, "dingtalk_mode", "")
    item = {"project_id": pid, "node_no": 1, "message": "同批重复"}
    resp = _send(sender_client, [item, item])
    assert resp.status_code == 200, resp.text
    results = resp.json()["results"]
    assert [r["outcome"] for r in results] == ["in_app_only", "cooldown"]
    assert results[1]["remaining_minutes"] == 30
    assert results[1]["message"] == "该节点刚叮过，约 30 分钟后再试"
    assert len(_ding_rows(settings)) == 1
    assert len(_reminder_rows(settings, reminder_type="ding")) == 1
    assert len(_logs(settings)) == 1


def test_mark_all_read_marks_ding_when_in_app_disabled(
    app, settings, monkeypatch, ready_client
):
    sender_client, sender = _make_member(ready_client, app, "wangwu", "王五")
    recipient_client, recipient = _make_member(
        ready_client, app, "lisi", "李四", "结构工程师"
    )
    pid, _ = _add_project(
        settings,
        "ALL-1",
        [_node(1, "全读节点", recipient["id"])],
        name="全读项目",
        owner_account_id=sender["id"],
    )
    monkeypatch.setattr(settings, "dingtalk_mode", "")
    patched = recipient_client.patch(
        "/api/reminders/settings", json={"in_app_enabled": False}
    )
    assert patched.status_code == 200
    resp = _send(
        sender_client,
        [{"project_id": pid, "node_no": 1, "message": "关闭开关也要可标已读"}],
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["results"][0]["outcome"] == "in_app_only"
    assert recipient_client.get("/api/reminders/unread-count").json() == {
        "unread_count": 1
    }
    read_all = recipient_client.post("/api/reminders/read-all")
    assert read_all.status_code == 200
    assert read_all.json() == {"updated": 1, "unread_count": 0}
    rows = _reminder_rows(settings, reminder_type="ding")
    assert len(rows) == 1 and rows[0].read_at is not None
    all_items = recipient_client.get("/api/reminders?filter=all").json()["items"]
    assert any(it["type"] == "ding" and it["is_read"] for it in all_items)


def test_message_limit_counts_emoji_code_points(
    app, settings, monkeypatch, ready_client
):
    sender_client, sender = _make_member(ready_client, app, "wangwu", "王五")
    recipient = _recipient(ready_client, "lisi", "李四")
    pid, _ = _add_project(
        settings,
        "EMOJI-1",
        [_node(1, "表情节点", recipient["id"])],
        name="表情项目",
        owner_account_id=sender["id"],
    )
    monkeypatch.setattr(settings, "dingtalk_mode", "")
    ok = _send(
        sender_client,
        [{"project_id": pid, "node_no": 1, "message": "😀" * 200}],
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["results"][0]["outcome"] == "in_app_only"
    too_long = _send(
        sender_client,
        [{"project_id": pid, "node_no": 1, "message": "😀" * 201}],
    )
    assert too_long.status_code == 400
    assert too_long.json()["detail"] == "消息内容不能超过 200 字"
