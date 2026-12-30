from datetime import date

import pytest
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app import cli
from app.db import create_engine_for, utcnow
from app.models import Admin, OperationLog, Project, ProjectNode, Reminder, ReminderSetting, Staff
from app.services import ding, importer, metrics, node_notifications
from app.services import projects as project_service
from app.services import reminders as reminder_service
from app.services.importer import ParsedNode, ParsedProject, apply_import

TODAY = date(2026, 12, 30)
TOMORROW = date(2026, 12, 31)
DAY_AFTER = date(2027, 1, 1)
PUBLIC_URL = "https://test-tracker.example/tracker/"


def _open(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(metrics, "today_shanghai", lambda: TODAY)
    monkeypatch.setattr(project_service, "today_shanghai", lambda: TODAY)
    monkeypatch.setattr(importer, "today_shanghai", lambda: TODAY)


@pytest.fixture
def relay(settings, monkeypatch):
    monkeypatch.setattr(settings, "dingtalk_mode", "relay")
    monkeypatch.setattr(settings, "dingtalk_relay_url", "https://relay.example.test/notify")
    monkeypatch.setattr(settings, "dingtalk_relay_userid", "")
    monkeypatch.setattr(settings, "tracker_public_url", PUBLIC_URL)
    return settings


def _add_account(
    settings,
    username,
    display_name=None,
    *,
    is_active=True,
    dingtalk_userid=None,
    link_staff=True,
):
    engine, db = _open(settings)
    try:
        now = utcnow()
        staff_id = None
        if link_staff:
            staff = Staff(
                name=username if display_name is None else display_name,
                department="",
                job_role="产品经理",
                status="active",
                dingtalk_userid=dingtalk_userid,
                created_at=now,
                updated_at=now,
            )
            db.add(staff)
            db.flush()
            staff_id = staff.id
        account = Admin(
            username=username,
            password_hash="x",
            must_change_password=False,
            onboarding_completed=True,
            display_name=username if display_name is None else display_name,
            job_role="产品经理",
            role="member",
            is_active=is_active,
            staff_id=staff_id,
            updated_at=now,
        )
        db.add(account)
        db.commit()
        db.refresh(account)
        return account.id
    finally:
        db.close()
        engine.dispose()


def _add_project(
    settings,
    project_no,
    nodes,
    *,
    model="M-1",
    name=None,
    status="进行中",
    owner_account_id=None,
):
    engine, db = _open(settings)
    try:
        now = utcnow()
        project = Project(
            project_no=project_no,
            model=model,
            name=name if name is not None else f"项目{project_no}",
            owner="—",
            owner_role="产品经理",
            status=status,
            owner_account_id=owner_account_id,
            created_at=now,
            updated_at=now,
        )
        db.add(project)
        db.flush()
        node_ids = {}
        for spec in nodes:
            node = ProjectNode(
                project_id=project.id,
                node_no=spec["node_no"],
                name=spec.get("name", f"节点{spec['node_no']}"),
                owner_role=spec.get("owner_role", "产品经理"),
                owner_name=spec.get("owner_name", ""),
                status=spec.get("status", "未开始"),
                plan_date=spec.get("plan_date"),
                actual_date=spec.get("actual_date"),
                owner_account_id=spec.get("owner_account_id"),
            )
            db.add(node)
            db.flush()
            node_ids[spec["node_no"]] = node.id
        db.commit()
        return project.id, node_ids
    finally:
        db.close()
        engine.dispose()


def _reminders(settings, **filters):
    engine, db = _open(settings)
    try:
        query = select(Reminder).order_by(Reminder.id)
        for key, value in filters.items():
            query = query.where(getattr(Reminder, key) == value)
        return db.scalars(query).all()
    finally:
        db.close()
        engine.dispose()


def _run(settings, *, today=TODAY, cfg=None):
    engine, db = _open(settings)
    try:
        return reminder_service.run_reminders(db, today=today, settings=cfg)
    finally:
        db.close()
        engine.dispose()


def _missing(node_no, name=None, **extra):
    spec = {"node_no": node_no, "status": "已完成", "actual_date": None}
    if name is not None:
        spec["name"] = name
    spec.update(extra)
    return spec


# ---------- 源头修 ----------


def test_patch_completed_fills_today_and_keeps_existing_date(
    ready_client, seed_project, monkeypatch
):
    monkeypatch.setattr(project_service, "today_shanghai", lambda: TODAY)
    project_id = seed_project(
        project_no="FA-P1",
        model="M-1",
        nodes={
            7: {"status": "已完成", "actual_date": None},
            8: {"status": "已完成", "actual_date": date(2026, 12, 1)},
            9: {"status": "进行中"},
            10: {"status": "已完成", "actual_date": date(2026, 12, 5)},
        },
    )
    detail = ready_client.get(f"/api/projects/{project_id}").json()
    before_nodes = {node["node_no"]: node for node in detail["nodes"]}

    # 历史已完成缺日期：PATCH 传 actual_date=null 不自动补，保持为空
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"actual_date": None}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_date"] is None

    # 已有实际完成日不覆盖
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/8", json={"status": "已完成"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_date"] == "2026-12-01"

    # 切到已完成自动填当天
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/9", json={"status": "已完成"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_date"] == TODAY.isoformat()

    # 非已完成状态清空行为不变
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/10",
        json={"status": "进行中", "actual_date": None},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_date"] is None

    after = ready_client.get(f"/api/projects/{project_id}").json()["nodes"]
    after_by_no = {node["node_no"]: node for node in after}
    assert after_by_no[1] == before_nodes[1]
    assert after_by_no[2] == before_nodes[2]


def test_patch_history_missing_completed_on_finished_project_keeps_none(
    ready_client, seed_project
):
    project_id = seed_project(
        project_no="FA-P2",
        status="已完成",
        actual_finish_date=date(2026, 1, 10),
        nodes={1: {"status": "已完成", "actual_date": None}},
    )
    for payload in (
        {"actual_date": None},
        {"status": "已完成", "actual_date": None},
        {"node_progress": 50},
    ):
        resp = ready_client.patch(
            f"/api/projects/{project_id}/nodes/1", json=payload
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["actual_date"] is None


def test_patch_history_missing_completed_with_future_start_keeps_none(
    ready_client, seed_project
):
    project_id = seed_project(
        project_no="FA-P3",
        nodes={
            1: {
                "status": "已完成",
                "actual_date": None,
                "actual_start_date": date(2027, 1, 15),
            }
        },
    )
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/1", json={"node_progress": 50}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_date"] is None
    assert resp.json()["actual_start_date"] == "2027-01-15"


def test_patch_explicit_clear_completed_fills_today_or_rejects_overflow(
    ready_client, seed_project
):
    project_id = seed_project(
        project_no="FA-P4",
        nodes={1: {"status": "已完成", "actual_date": date(2026, 12, 1)}},
    )
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/1", json={"actual_date": None}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_date"] == TODAY.isoformat()

    finished_id = seed_project(
        project_no="FA-P5",
        status="已完成",
        actual_finish_date=date(2026, 1, 10),
        nodes={1: {"status": "已完成", "actual_date": date(2026, 1, 5)}},
    )
    resp = ready_client.patch(
        f"/api/projects/{finished_id}/nodes/1", json={"actual_date": None}
    )
    assert resp.status_code == 422
    assert "不能晚于项目实际完成日" in resp.text
    nodes = ready_client.get(f"/api/projects/{finished_id}").json()["nodes"]
    assert nodes[0]["actual_date"] == "2026-01-05"


def test_patch_status_transition_fills_dates_and_in_progress_start(
    ready_client, seed_project
):
    project_id = seed_project(
        project_no="FA-P6",
        nodes={
            1: {"status": "未开始"},
            2: {"status": "进行中", "actual_start_date": date(2026, 12, 1)},
            3: {"status": "未开始"},
        },
    )
    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/1", json={"status": "已完成"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_date"] == TODAY.isoformat()

    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/2", json={"status": "已完成"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_date"] == TODAY.isoformat()

    resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/3", json={"status": "进行中"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actual_start_date"] == TODAY.isoformat()
    assert resp.json()["actual_date"] is None


def test_import_new_project_fills_today_for_completed_without_date(settings):
    parsed = ParsedProject(
        row=10,
        project_no="IMP-1",
        name="导入项目",
        model="M-1",
        owner="张三",
        status="进行中",
        nodes=[
            ParsedNode(1, "已完成", None, None, ""),
            ParsedNode(2, "已完成", None, date(2026, 12, 1), ""),
            ParsedNode(3, "进行中", date(2027, 1, 5), None, ""),
            ParsedNode(4, "未开始", None, None, ""),
        ],
    )
    engine, db = _open(settings)
    try:
        result = apply_import(db, [parsed])
        assert result.inserted == 1
        project = db.scalar(select(Project).where(Project.project_no == "IMP-1"))
        nodes = {
            node.node_no: node
            for node in db.scalars(
                select(ProjectNode).where(ProjectNode.project_id == project.id)
            )
        }
        assert nodes[1].status == "已完成"
        assert nodes[1].actual_date == TODAY
        assert nodes[2].actual_date == date(2026, 12, 1)
        assert nodes[3].actual_date is None
        assert nodes[4].actual_date is None
    finally:
        db.close()
        engine.dispose()


def test_import_update_preserves_existing_fills_missing_and_is_idempotent(settings):
    engine, db = _open(settings)
    try:
        seeded = ParsedProject(
            row=10,
            project_no="IMP-2",
            name="旧项目",
            model="M-1",
            owner="张三",
            status="进行中",
            nodes=[
                ParsedNode(1, "已完成", None, date(2026, 12, 1), ""),
                ParsedNode(2, "已完成", None, None, ""),
                ParsedNode(3, "进行中", None, None, ""),
            ],
        )
        apply_import(db, [seeded])
        project = db.scalar(select(Project).where(Project.project_no == "IMP-2"))
        nodes = {
            node.node_no: node
            for node in db.scalars(
                select(ProjectNode).where(ProjectNode.project_id == project.id)
            )
        }
        nodes[1].actual_date = date(2026, 12, 1)
        nodes[2].actual_date = None
        nodes[3].status = "进行中"
        nodes[3].actual_date = date(2026, 11, 1)
        nodes[4] = ProjectNode(
            project_id=project.id,
            node_no=4,
            name="节点4",
            owner_role="产品经理",
            owner_name="",
            status="已完成",
            actual_date=date(2026, 12, 2),
        )
        db.add(nodes[4])
        db.commit()

        # 更新：1 已有日期且导入表无日期→保留；2 历史已完成缺日期→保持空不补；
        # 3 非已完成→清空；4 导入表给了新日期→覆盖；5 更新补建 Completed 无日期→补当天
        updated = ParsedProject(
            row=10,
            project_no="IMP-2",
            name="旧项目改",
            model="M-1",
            owner="张三",
            status="进行中",
            nodes=[
                ParsedNode(1, "已完成", None, None, ""),
                ParsedNode(2, "已完成", None, None, ""),
                ParsedNode(3, "进行中", None, None, ""),
                ParsedNode(4, "已完成", None, date(2026, 12, 3), ""),
                ParsedNode(5, "已完成", None, None, ""),
            ],
        )
        result = apply_import(db, [updated])
        assert result.updated == 1
        db.expire_all()
        nodes = {
            node.node_no: node
            for node in db.scalars(
                select(ProjectNode).where(ProjectNode.project_id == project.id)
            )
        }
        assert nodes[1].actual_date == date(2026, 12, 1)
        assert nodes[2].actual_date is None
        assert nodes[3].actual_date is None
        assert nodes[4].actual_date == date(2026, 12, 3)
        assert nodes[5].actual_date == TODAY

        # 同一文件再导：幂等跳过（补填后的日期不视为变更）
        again = apply_import(db, [updated])
        assert again.skipped == 1
        assert again.updated == 0
    finally:
        db.close()
        engine.dispose()


def test_import_skips_history_missing_and_update_transition_fills(
    settings,
):
    engine, db = _open(settings)
    try:
        seeded = ParsedProject(
            row=10,
            project_no="IMP-3",
            name="历史项目",
            model="M-1",
            owner="张三",
            status="进行中",
            nodes=[
                ParsedNode(1, "已完成", None, None, ""),
                ParsedNode(2, "未开始", None, None, ""),
            ],
        )
        apply_import(db, [seeded])
        project = db.scalar(select(Project).where(Project.project_no == "IMP-3"))
        nodes = {
            node.node_no: node
            for node in db.scalars(
                select(ProjectNode).where(ProjectNode.project_id == project.id)
            )
        }
        nodes[1].actual_date = None
        db.commit()

        # 历史已完成缺日期，同表重导无其它变化：skipped 且仍为空
        skipped = apply_import(db, [seeded])
        assert skipped.skipped == 1
        assert skipped.updated == 0
        db.expire_all()
        assert db.scalar(
            select(ProjectNode.actual_date).where(
                ProjectNode.project_id == project.id, ProjectNode.node_no == 1
            )
        ) is None

        updated = ParsedProject(
            row=10,
            project_no="IMP-3",
            name="历史项目",
            model="M-1",
            owner="张三",
            status="进行中",
            nodes=[
                ParsedNode(1, "已完成", None, None, ""),
                ParsedNode(2, "已完成", None, None, ""),
                ParsedNode(3, "已完成", None, None, ""),
                ParsedNode(4, "已完成", None, date(2026, 12, 3), ""),
            ],
        )
        result = apply_import(db, [updated])
        assert result.updated == 1
        db.expire_all()
        nodes = {
            node.node_no: node
            for node in db.scalars(
                select(ProjectNode).where(ProjectNode.project_id == project.id)
            )
        }
        assert nodes[1].actual_date is None
        assert nodes[2].actual_date == TODAY
        assert nodes[3].actual_date == TODAY
        assert nodes[4].actual_date == date(2026, 12, 3)
    finally:
        db.close()
        engine.dispose()


# ---------- 每日补录提醒 ----------


def test_fill_actual_reminder_message_recipient_ding_and_no_side_effects(
    settings, relay, monkeypatch
):
    owner = _add_account(settings, "owner1", "王五", dingtalk_userid="u-owner1")
    pid, node_ids = _add_project(
        settings,
        "FA-1",
        [
            _missing(12, "节点十二", owner_name="王五", owner_role="产品经理"),
            _missing(3, "需求评审", owner_name="王五", owner_role="产品经理"),
            _missing(5, "概要设计", owner_name="王五", owner_role="产品经理"),
            {"node_no": 6, "status": "已完成", "actual_date": date(2026, 12, 1)},
            {"node_no": 7, "status": "进行中"},
        ],
        name="补录项目",
        owner_account_id=owner,
    )
    calls = []
    emails = []
    monkeypatch.setattr(
        ding,
        "send_dingtalk",
        lambda cfg, target, title, content: calls.append((target, title, content)),
    )
    monkeypatch.setattr(
        node_notifications,
        "send_email",
        lambda *args, **kwargs: emails.append(args),
    )

    engine, db = _open(settings)
    try:
        ops_before = len(db.scalars(select(OperationLog)).all())
        result = reminder_service.run_reminders(db, today=TODAY, settings=relay)
        assert result["created"] == 0
        assert result["existing"] == 0
        assert result["invalidated"] == 0
        assert result["fill_actual_created"] == 1
        assert result["fill_actual_ding_sent"] == 1
        assert result["fill_actual_ding_failed"] == 0
        assert len(db.scalars(select(OperationLog)).all()) == ops_before
        node3 = db.get(ProjectNode, node_ids[3])
        assert node3.actual_date is None
        assert db.get(ProjectNode, node_ids[12]).actual_date is None
    finally:
        db.close()
        engine.dispose()

    rows = _reminders(settings, reminder_type="fill_actual")
    assert len(rows) == 1
    row = rows[0]
    expected_message = "\n".join(
        [
            "以下已完成节点缺实际完成日，请到项目详情补充：",
            "节点 #3 需求评审",
            "节点 #5 概要设计",
            "节点 #12 节点十二",
            f"[打开项目详情]({PUBLIC_URL}?project={pid})",
        ]
    )
    expected_title = "【项目跟踪】补录项目 有 3 个已完成节点待补实际完成日"
    assert row.account_id == owner
    assert row.project_id == pid
    assert row.node_id == node_ids[3]
    assert row.plan_date == TODAY
    assert row.period_key == ""
    assert row.days == 3
    assert row.project_no == "FA-1"
    assert row.project_name == "补录项目"
    assert row.project_model == "M-1"
    assert row.node_no == 3
    assert row.node_name == "需求评审"
    assert row.owner_name == "王五"
    assert row.owner_role == "产品经理"
    assert row.message == expected_message
    assert row.invalidated_at is None
    assert row.read_at is None
    assert calls == [("u-owner1", expected_title, expected_message)]
    assert emails == []

    # 站内未读与列表：关闭站内提醒开关仍计未读、可列出
    engine, db = _open(settings)
    try:
        assert reminder_service.unread_count(db, owner, today=TODAY) == 1
        db.add(
            ReminderSetting(
                account_id=owner,
                advance_days=3,
                in_app_enabled=False,
                updated_at=utcnow(),
            )
        )
        db.commit()
        assert reminder_service.unread_count(db, owner, today=TODAY) == 1
        listed = reminder_service.list_reminders(
            db, owner, filter="unread", today=TODAY
        )
        assert listed["total"] == 1
        item = listed["items"][0]
        assert item["type"] == "fill_actual"
        assert item["days"] == 3
        assert item["node_no"] == 3
        assert item["message"] == expected_message
        # 全部标为已读：fill_actual 一并置已读，未读归零
        assert reminder_service.mark_all_read(db, owner, today=TODAY) == 1
        assert reminder_service.unread_count(db, owner, today=TODAY) == 0
        after_read = reminder_service.list_reminders(
            db, owner, filter="all", today=TODAY
        )
        assert after_read["items"][0]["is_read"] is True
    finally:
        db.close()
        engine.dispose()


def test_fill_actual_truncates_after_ten_nodes(settings, relay, monkeypatch):
    owner = _add_account(settings, "owner2", "赵六", dingtalk_userid="u-owner2")
    pid, node_ids = _add_project(
        settings,
        "FA-2",
        [_missing(no) for no in range(1, 13)],
        name="多缺项项目",
        owner_account_id=owner,
    )
    calls = []
    monkeypatch.setattr(
        ding,
        "send_dingtalk",
        lambda cfg, target, title, content: calls.append((target, title, content)),
    )
    result = _run(settings, cfg=relay)
    assert result["fill_actual_created"] == 1
    assert result["fill_actual_ding_sent"] == 1
    row = _reminders(settings, reminder_type="fill_actual")[0]
    lines = row.message.split("\n")
    assert lines[0] == "以下已完成节点缺实际完成日，请到项目详情补充："
    assert lines[1] == "节点 #1 节点1"
    assert lines[10] == "节点 #10 节点10"
    assert lines[11] == "…等共 12 个"
    assert lines[12] == f"[打开项目详情]({PUBLIC_URL}?project={pid})"
    assert len(lines) == 13
    assert row.days == 12
    assert row.node_id == node_ids[1]
    assert len(calls) == 1
    assert calls[0][1] == "【项目跟踪】多缺项项目 有 12 个已完成节点待补实际完成日"
    assert calls[0][2] == row.message

    pid2, _ = _add_project(
        settings,
        "FA-3",
        [_missing(no) for no in range(1, 11)],
        name="十项项目",
        owner_account_id=owner,
    )
    _run(settings, cfg=relay)
    rows = _reminders(settings, project_id=pid2, reminder_type="fill_actual")
    assert len(rows) == 1
    lines2 = rows[0].message.split("\n")
    assert "…等共" not in rows[0].message
    assert lines2[-2] == "节点 #10 节点10"
    assert lines2[-1] == f"[打开项目详情]({PUBLIC_URL}?project={pid2})"


def test_fill_actual_recipient_tiers_and_fallback(settings, relay, monkeypatch):
    calls = []
    monkeypatch.setattr(
        ding,
        "send_dingtalk",
        lambda cfg, target, title, content: calls.append(target),
    )
    admin_id = _add_account(
        settings, "admin", "管理员", dingtalk_userid="u-admin", link_staff=False
    )
    with_ding = _add_account(settings, "with-ding", "有钉钉", dingtalk_userid="u-a")
    no_ding = _add_account(settings, "no-ding", "无钉钉", dingtalk_userid=None)
    no_link = _add_account(
        settings, "no-link", "未关联", dingtalk_userid=None, link_staff=False
    )
    inactive = _add_account(
        settings, "inactive", "停用", is_active=False, dingtalk_userid="u-b"
    )

    p1, _ = _add_project(
        settings, "T-1", [_missing(1)], owner_account_id=with_ding
    )
    p2, _ = _add_project(
        settings, "T-2", [_missing(1)], owner_account_id=no_ding
    )
    p3, _ = _add_project(settings, "T-3", [_missing(1)], owner_account_id=None)
    p4, _ = _add_project(
        settings, "T-4", [_missing(1)], owner_account_id=inactive
    )
    p5, _ = _add_project(
        settings, "T-5", [_missing(1)], owner_account_id=no_link
    )

    result = _run(settings, cfg=relay)
    assert result["fill_actual_created"] == 5
    assert result["fill_actual_ding_sent"] == 1
    assert result["fill_actual_ding_failed"] == 0
    assert calls == ["u-a"]
    by_project = {
        row.project_id: row for row in _reminders(settings, reminder_type="fill_actual")
    }
    assert by_project[p1].account_id == with_ding
    assert by_project[p2].account_id == no_ding
    assert by_project[p3].account_id == admin_id
    assert by_project[p4].account_id == admin_id
    assert by_project[p5].account_id == no_link


def test_fill_actual_without_recipient_or_admin_skips(settings, monkeypatch):
    engine, db = _open(settings)
    try:
        now = utcnow()
        db.add(
            Admin(
                username="inactive-admin",
                password_hash="x",
                must_change_password=False,
                onboarding_completed=True,
                display_name="停用管理员",
                job_role="产品经理",
                role="admin",
                is_active=False,
                updated_at=now,
            )
        )
        db.commit()
    finally:
        db.close()
        engine.dispose()
    pid, _ = _add_project(settings, "T-6", [_missing(1)], owner_account_id=None)
    result = _run(settings, cfg=None)
    assert result["fill_actual_created"] == 0
    assert _reminders(settings, reminder_type="fill_actual") == []
    assert pid


def test_fill_actual_settings_none_only_creates_in_app(settings, relay, monkeypatch):
    owner = _add_account(settings, "owner3", "钱七", dingtalk_userid="u-owner3")
    _add_project(settings, "FA-4", [_missing(2)], owner_account_id=owner)
    calls = []
    monkeypatch.setattr(
        ding,
        "send_dingtalk",
        lambda *args: calls.append(args),
    )
    result = _run(settings, cfg=None)
    assert result["fill_actual_created"] == 1
    assert result["fill_actual_ding_sent"] == 0
    assert result["fill_actual_ding_failed"] == 0
    assert calls == []
    rows = _reminders(settings, reminder_type="fill_actual")
    assert len(rows) == 1
    link = f"[打开项目详情](https://juanai.com.cn/tracker/?project={rows[0].project_id})"
    assert link in rows[0].message


def test_dingtalk_failure_does_not_block_in_app_or_other_projects(
    settings, relay, monkeypatch
):
    owner1 = _add_account(settings, "owner-a", "甲", dingtalk_userid="u-fail")
    owner2 = _add_account(settings, "owner-b", "乙", dingtalk_userid="u-ok")
    p1, _ = _add_project(settings, "FA-5", [_missing(1)], owner_account_id=owner1)
    p2, _ = _add_project(settings, "FA-6", [_missing(1)], owner_account_id=owner2)
    calls = []

    def fake_send(cfg, target, title, content):
        calls.append(target)
        if target == "u-fail":
            raise TimeoutError("boom")

    monkeypatch.setattr(ding, "send_dingtalk", fake_send)
    result = _run(settings, cfg=relay)
    assert result["fill_actual_created"] == 2
    assert result["fill_actual_ding_sent"] == 1
    assert result["fill_actual_ding_failed"] == 1
    assert calls == ["u-fail", "u-ok"]
    rows = {row.project_id: row for row in _reminders(settings, reminder_type="fill_actual")}
    assert set(rows) == {p1, p2}
    assert all(row.invalidated_at is None for row in rows.values())


def test_fill_actual_idempotent_until_fixed_partial_and_history(
    settings, relay, monkeypatch
):
    owner = _add_account(settings, "owner4", "孙八", dingtalk_userid="u-owner4")
    pid, node_ids = _add_project(
        settings,
        "FA-7",
        [_missing(1, "需求评审"), _missing(2, "概要设计")],
        name="幂等项目",
        owner_account_id=owner,
    )
    calls = []
    monkeypatch.setattr(
        ding,
        "send_dingtalk",
        lambda cfg, target, title, content: calls.append((target, title, content)),
    )
    first = _run(settings, today=TODAY, cfg=relay)
    assert first["fill_actual_created"] == 1
    assert first["fill_actual_ding_sent"] == 1
    assert len(calls) == 1

    # 同一天重复运行不重复生成/发送
    second = _run(settings, today=TODAY, cfg=relay)
    assert second["fill_actual_created"] == 0
    assert second["fill_actual_ding_sent"] == 0
    assert len(calls) == 1
    assert len(_reminders(settings, reminder_type="fill_actual")) == 1

    # 当天补录其中一个节点后重跑：当天不重发、不另生成
    engine, db = _open(settings)
    try:
        node1 = db.get(ProjectNode, node_ids[1])
        node1.actual_date = TODAY
        db.commit()
    finally:
        db.close()
        engine.dispose()
    same_day = _run(settings, today=TODAY, cfg=relay)
    assert same_day["fill_actual_created"] == 0
    assert len(calls) == 1
    day1_rows = _reminders(settings, reminder_type="fill_actual", plan_date=TODAY)
    assert len(day1_rows) == 1
    assert day1_rows[0].invalidated_at is None
    assert day1_rows[0].read_at is None

    # 标记已读后次日运行：只列剩余缺项，历史提醒保留可查不被失效
    engine, db = _open(settings)
    try:
        row = db.get(Reminder, day1_rows[0].id)
        reminder_service.mark_read(db, owner, row.id)
    finally:
        db.close()
        engine.dispose()
    next_day = _run(settings, today=TOMORROW, cfg=relay)
    assert next_day["fill_actual_created"] == 1
    assert next_day["fill_actual_ding_sent"] == 1
    assert len(calls) == 2
    rows = _reminders(settings, reminder_type="fill_actual")
    assert len(rows) == 2
    day2 = next(
        row for row in rows if row.plan_date == TOMORROW
    )
    assert day2.days == 1
    assert "节点 #2 概要设计" in day2.message
    assert "节点 #1 需求评审" not in day2.message
    assert day1_rows[0].id in {row.id for row in rows}
    day1 = next(row for row in rows if row.id == day1_rows[0].id)
    assert day1.read_at is not None
    assert day1.invalidated_at is None

    # 全部补齐后次日不再生成
    engine, db = _open(settings)
    try:
        node2 = db.get(ProjectNode, node_ids[2])
        node2.actual_date = TOMORROW
        db.commit()
    finally:
        db.close()
        engine.dispose()
    after_fix = _run(settings, today=DAY_AFTER, cfg=relay)
    assert after_fix["fill_actual_created"] == 0
    assert after_fix["fill_actual_ding_sent"] == 0
    assert len(calls) == 2
    assert len(_reminders(settings, reminder_type="fill_actual")) == 2

    # 历史已读提醒仍可在列表中查询
    engine, db = _open(settings)
    try:
        listed = reminder_service.list_reminders(
            db, owner, filter="all", today=DAY_AFTER
        )
        assert listed["total"] == 2
        assert {item["type"] for item in listed["items"]} == {"fill_actual"}
    finally:
        db.close()
        engine.dispose()


def test_fill_actual_link_falls_back_for_empty_or_invalid_public_url(
    settings, monkeypatch
):
    owner = _add_account(settings, "owner-url", "链接", dingtalk_userid=None)
    p1, _ = _add_project(
        settings, "FA-URL1", [_missing(1)], owner_account_id=owner
    )
    monkeypatch.setattr(settings, "tracker_public_url", "")
    first = _run(settings, cfg=settings)
    assert first["fill_actual_created"] == 1
    row1 = next(
        row
        for row in _reminders(settings, reminder_type="fill_actual")
        if row.project_id == p1
    )
    assert (
        f"[打开项目详情](https://juanai.com.cn/tracker/?project={p1})"
        in row1.message
    )

    p2, _ = _add_project(
        settings, "FA-URL2", [_missing(1)], owner_account_id=owner
    )
    monkeypatch.setattr(
        settings, "tracker_public_url", "ftp://bad.example/tracker/"
    )
    second = _run(settings, cfg=settings)
    assert second["fill_actual_created"] == 1
    row2 = next(
        row
        for row in _reminders(settings, reminder_type="fill_actual")
        if row.project_id == p2
    )
    assert (
        f"[打开项目详情](https://juanai.com.cn/tracker/?project={p2})"
        in row2.message
    )


def test_fill_actual_dedup_even_owner_changed_or_inactive_same_day(
    settings, relay, monkeypatch
):
    owner = _add_account(settings, "owner-d1", "原负责人", dingtalk_userid="u-o1")
    other = _add_account(settings, "owner-d2", "新负责人", dingtalk_userid="u-o2")
    pid, _ = _add_project(
        settings, "FA-D1", [_missing(1)], owner_account_id=owner
    )
    calls = []
    monkeypatch.setattr(
        ding,
        "send_dingtalk",
        lambda cfg, target, title, content: calls.append(target),
    )
    first = _run(settings, cfg=relay)
    assert first["fill_actual_created"] == 1
    assert first["fill_actual_ding_sent"] == 1
    assert calls == ["u-o1"]

    engine, db = _open(settings)
    try:
        project = db.get(Project, pid)
        project.owner_account_id = other
        db.commit()
    finally:
        db.close()
        engine.dispose()
    changed = _run(settings, cfg=relay)
    assert changed["fill_actual_created"] == 0
    assert changed["fill_actual_ding_sent"] == 0
    assert calls == ["u-o1"]

    engine, db = _open(settings)
    try:
        account = db.get(Admin, other)
        account.is_active = False
        db.commit()
    finally:
        db.close()
        engine.dispose()
    inactive = _run(settings, cfg=relay)
    assert inactive["fill_actual_created"] == 0
    assert inactive["fill_actual_ding_sent"] == 0
    assert calls == ["u-o1"]
    assert len(_reminders(settings, reminder_type="fill_actual")) == 1


def test_fill_actual_skips_terminated_project_and_dated_completed(
    settings, relay, monkeypatch
):
    owner = _add_account(settings, "owner5", "周九", dingtalk_userid="u-owner5")
    _add_project(
        settings, "FA-8", [_missing(1)], status="停止", owner_account_id=owner
    )
    _add_project(
        settings,
        "FA-9",
        [{"node_no": 1, "status": "已完成", "actual_date": date(2026, 12, 1)}],
        owner_account_id=owner,
    )
    pid_done, _ = _add_project(
        settings, "FA-10", [_missing(1)], status="已完成", owner_account_id=owner
    )
    result = _run(settings, cfg=relay)
    assert result["fill_actual_created"] == 1
    rows = _reminders(settings, reminder_type="fill_actual")
    assert len(rows) == 1
    assert rows[0].project_id == pid_done


def test_fill_actual_coexists_with_existing_reminders(settings, relay, monkeypatch):
    owner = _add_account(settings, "owner6", "吴十", dingtalk_userid="u-owner6")
    pid, _ = _add_project(
        settings,
        "FA-11",
        [
            _missing(1),
            {
                "node_no": 2,
                "status": "进行中",
                "plan_date": TODAY,
                "owner_account_id": owner,
            },
        ],
        owner_account_id=owner,
    )
    monkeypatch.setattr(ding, "send_dingtalk", lambda *args: None)
    result = _run(settings, today=TODAY, cfg=relay)
    assert result["created"] == 1
    assert result["fill_actual_created"] == 1
    rows = _reminders(settings)
    types = {(row.reminder_type, row.account_id) for row in rows}
    assert types == {("today", owner), ("fill_actual", owner)}
    assert all(row.project_id == pid for row in rows)

    again = _run(settings, today=TODAY, cfg=relay)
    assert again["created"] == 0
    assert again["existing"] == 1
    assert again["fill_actual_created"] == 0
    assert len(_reminders(settings)) == 2


def test_cli_run_reminders_passes_settings_and_prints_summary(
    settings, monkeypatch, capsys
):
    owner = _add_account(settings, "owner7", "郑十一", dingtalk_userid="u-owner7")
    pid, _ = _add_project(settings, "FA-12", [_missing(1)], owner_account_id=owner)
    monkeypatch.setenv("SESSION_SECRET", "test-secret")
    monkeypatch.setenv("TRACKER_DB_PATH", settings.tracker_db_path)
    monkeypatch.setenv("TRACKER_PUBLIC_URL", "https://cli.example/tracker")
    monkeypatch.setattr(metrics, "today_shanghai", lambda: TODAY)
    monkeypatch.setattr(ding, "send_dingtalk", lambda *args: None)

    assert cli.main(["run-reminders"]) == 0
    out = capsys.readouterr().out
    assert "补录实际完成日提醒：生成 1 条" in out
    rows = _reminders(settings, reminder_type="fill_actual")
    assert len(rows) == 1
    assert f"[打开项目详情](https://cli.example/tracker/?project={pid})" in rows[0].message
