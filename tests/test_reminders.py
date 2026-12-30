from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app import cli
from app.db import create_engine_for, utcnow
from app.models import Admin, Project, ProjectNode, Reminder, ReminderSetting
from app.nodes import NODE_TEMPLATE
from app.services import reminders as reminder_service

TEMPLATES = {template.node_no: template for template in NODE_TEMPLATE}
TODAY = date(2026, 12, 20)  # 周日


def _open(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


def _add_account(
    settings,
    username,
    display_name=None,
    job_role="产品经理",
    *,
    role="member",
    is_active=True,
):
    engine, db = _open(settings)
    try:
        account = Admin(
            username=username,
            password_hash="x",
            must_change_password=False,
            onboarding_completed=True,
            display_name=username if display_name is None else display_name,
            job_role=job_role,
            role=role,
            is_active=is_active,
            updated_at=utcnow(),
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
            node_no = spec["node_no"]
            template = TEMPLATES.get(node_no)
            node = ProjectNode(
                project_id=project.id,
                node_no=node_no,
                name=spec.get(
                    "name",
                    template.name if template is not None else f"节点{node_no}",
                ),
                owner_role=spec.get(
                    "owner_role",
                    template.role if template is not None else "品质主管",
                ),
                owner_name=spec.get("owner_name", ""),
                status=spec.get("status", "未开始"),
                plan_date=spec.get("plan_date"),
                owner_account_id=spec.get("owner_account_id"),
            )
            db.add(node)
            db.flush()
            node_ids[node_no] = node.id
        db.commit()
        return project.id, node_ids
    finally:
        db.close()
        engine.dispose()


def _update(settings, model, object_id, **fields):
    engine, db = _open(settings)
    try:
        row = db.get(model, object_id)
        assert row is not None
        for field, value in fields.items():
            setattr(row, field, value)
        db.commit()
    finally:
        db.close()
        engine.dispose()


def _run(settings, today=TODAY):
    engine, db = _open(settings)
    try:
        return reminder_service.run_reminders(db, today=today)
    finally:
        db.close()
        engine.dispose()


def _rows(settings):
    engine, db = _open(settings)
    try:
        rows = db.scalars(select(Reminder).order_by(Reminder.id)).all()
        return [
            {
                "id": row.id,
                "account_id": row.account_id,
                "node_id": row.node_id,
                "type": row.reminder_type,
                "plan_date": row.plan_date,
                "period_key": row.period_key,
                "days": row.days,
                "project_no": row.project_no,
                "project_name": row.project_name,
                "project_model": row.project_model,
                "node_no": row.node_no,
                "node_name": row.node_name,
                "phase": row.phase,
                "owner_role": row.owner_role,
                "owner_name": row.owner_name,
                "created_at": row.created_at,
                "read_at": row.read_at,
                "invalidated_at": row.invalidated_at,
            }
            for row in rows
        ]
    finally:
        db.close()
        engine.dispose()


def _settings_count(settings):
    engine, db = _open(settings)
    try:
        return len(db.scalars(select(ReminderSetting)).all())
    finally:
        db.close()
        engine.dispose()


def _view(settings, account_id, *, filter="all", today=TODAY):
    engine, db = _open(settings)
    try:
        return {
            "count": reminder_service.unread_count(
                db, account_id, today=today
            ),
            "list": reminder_service.list_reminders(
                db, account_id, filter=filter, today=today
            ),
        }
    finally:
        db.close()
        engine.dispose()


def test_cli_generates_three_types_and_is_idempotent(settings, monkeypatch, capsys):
    alice = _add_account(settings, "alice", "李四", "结构工程师")
    bob = _add_account(settings, "bob", "王五", "项目经理")
    _add_project(
        settings,
        "P-1",
        [
            {"node_no": 1, "plan_date": date(2026, 12, 23), "owner_account_id": alice,
             "owner_name": "李四", "owner_role": "结构工程师"},
            {"node_no": 2, "plan_date": TODAY, "status": "进行中",
             "owner_account_id": alice, "owner_name": "李四", "owner_role": "结构工程师"},
            {"node_no": 3, "plan_date": date(2026, 12, 19), "owner_account_id": alice,
             "owner_name": "李四", "owner_role": "结构工程师"},
            {"node_no": 4, "plan_date": TODAY, "status": "已完成",
             "owner_account_id": alice, "owner_name": "李四", "owner_role": "结构工程师"},
        ],
        name="旧例项目",
        model="SCC-800",
        owner_account_id=bob,
    )
    _add_project(
        settings,
        "P-2",
        [{"node_no": 1, "plan_date": TODAY, "owner_account_id": alice}],
        status="暂停中",
    )

    monkeypatch.setenv("SESSION_SECRET", "test-secret")
    monkeypatch.setenv("TRACKER_DB_PATH", settings.tracker_db_path)
    monkeypatch.setattr(
        "app.services.metrics.today_shanghai", lambda: TODAY
    )

    assert cli.main(["run-reminders"]) == 0
    out = capsys.readouterr().out
    assert "生成 6 条，已存在 0 条，失效 0 条" in out

    rows = _rows(settings)
    assert len(rows) == 7
    alice_rows = {row["type"]: row for row in rows if row["account_id"] == alice}
    bob_rows = {row["type"]: row for row in rows if row["account_id"] == bob}
    assert set(alice_rows) == {"due_soon", "today", "overdue"}
    assert set(bob_rows) == {"due_soon", "today", "overdue", "fill_actual"}
    assert bob_rows["fill_actual"]["days"] == 1
    assert bob_rows["fill_actual"]["node_no"] == 4

    due = alice_rows["due_soon"]
    assert due["days"] == 3
    assert due["plan_date"] == date(2026, 12, 23)
    assert due["period_key"] == ""
    assert due["project_no"] == "P-1"
    assert due["project_name"] == "旧例项目"
    assert due["project_model"] == "SCC-800"
    assert due["node_no"] == 1
    assert due["node_name"] == TEMPLATES[1].name
    assert due["phase"] == TEMPLATES[1].phase
    assert due["owner_role"] == "结构工程师"
    assert due["owner_name"] == "李四"
    assert due["created_at"] is not None
    assert due["read_at"] is None
    assert due["invalidated_at"] is None

    today_row = alice_rows["today"]
    assert today_row["days"] == 0 and today_row["period_key"] == ""
    overdue = alice_rows["overdue"]
    assert overdue["days"] == 1
    assert overdue["period_key"] == "first"

    assert cli.main(["run-reminders"]) == 0
    out = capsys.readouterr().out
    assert "生成 0 条，已存在 6 条，失效 0 条" in out
    assert "补录实际完成日提醒：生成 0 条" in out
    assert len(_rows(settings)) == 7


def test_account_settings_advance_days_and_disabled_switch(settings):
    alice = _add_account(settings, "alice")
    carol = _add_account(settings, "carol")
    dave = _add_account(settings, "dave")
    erin = _add_account(settings, "erin")
    engine, db = _open(settings)
    try:
        reminder_service.update_account_settings(
            db, alice, advance_days=1, operator="管理员"
        )
        reminder_service.update_account_settings(
            db, carol, advance_days=7, operator="管理员"
        )
        reminder_service.update_account_settings(
            db, dave, in_app_enabled=False, operator="管理员"
        )
    finally:
        db.close()
        engine.dispose()

    _add_project(
        settings,
        "P-1",
        [
            {"node_no": 1, "plan_date": date(2026, 12, 21), "owner_account_id": alice},
            {"node_no": 2, "plan_date": date(2026, 12, 23), "owner_account_id": alice},
            {"node_no": 3, "plan_date": date(2026, 12, 27), "owner_account_id": carol},
            {"node_no": 4, "plan_date": date(2026, 12, 23), "owner_account_id": carol},
            {"node_no": 5, "plan_date": date(2026, 12, 23), "owner_account_id": dave},
            {"node_no": 6, "plan_date": date(2026, 12, 23), "owner_account_id": erin},
            {"node_no": 7, "plan_date": TODAY, "owner_account_id": alice},
            {"node_no": 8, "plan_date": date(2026, 12, 19), "owner_account_id": carol},
        ],
    )

    result = _run(settings)
    assert result["created"] == 5
    rows = _rows(settings)
    got = sorted(
        (row["account_id"], row["node_no"], row["type"], row["days"])
        for row in rows
    )
    assert got == sorted(
        [
            (alice, 1, "due_soon", 1),
            (carol, 3, "due_soon", 7),
            (erin, 6, "due_soon", 3),
            (alice, 7, "today", 0),
            (carol, 8, "overdue", 1),
        ]
    )
    assert _view(settings, dave)["count"] == 0

    # 关闭开关：不生成新提醒，未读计数为 0；重新打开后计数恢复
    engine, db = _open(settings)
    try:
        assert reminder_service.unread_count(db, alice, today=TODAY) == 2
        reminder_service.update_account_settings(db, alice, in_app_enabled=False, operator="管理员")
        assert reminder_service.unread_count(db, alice, today=TODAY) == 0
        _add_project(
            settings,
            "P-2",
            [{"node_no": 1, "plan_date": TODAY, "owner_account_id": alice}],
        )
    finally:
        db.close()
        engine.dispose()
    result = _run(settings)
    assert result["created"] == 0
    assert len(_rows(settings)) == 5
    engine, db = _open(settings)
    try:
        assert reminder_service.unread_count(db, alice, today=TODAY) == 0
        reminder_service.update_account_settings(db, alice, in_app_enabled=True, operator="管理员")
        assert reminder_service.unread_count(db, alice, today=TODAY) == 2
    finally:
        db.close()
        engine.dispose()


def test_recipients_dedupe_fallback_external_and_inactive(settings):
    admin = _add_account(settings, "admin", "管理员", "产品经理", role="admin")
    alice = _add_account(settings, "alice")
    bob = _add_account(settings, "bob")
    inactive = _add_account(settings, "inactive", is_active=False)

    _add_project(
        settings,
        "P-1",
        [
            {"node_no": 1, "plan_date": TODAY, "owner_account_id": alice,
             "owner_name": "内外"},
            {"node_no": 2, "plan_date": TODAY, "owner_account_id": bob},
            {"node_no": 3, "plan_date": TODAY, "owner_account_id": None,
             "owner_name": "外部手写"},
        ],
        owner_account_id=bob,
    )
    _add_project(
        settings,
        "P-2",
        [
            {"node_no": 1, "plan_date": TODAY, "owner_account_id": None},
            {"node_no": 2, "plan_date": TODAY, "owner_account_id": None,
             "owner_role": "结构工程师", "owner_name": "手写负责"},
        ],
        owner_account_id=None,
        model="M-2",
    )
    _add_project(
        settings,
        "P-3",
        [{"node_no": 1, "plan_date": TODAY, "owner_account_id": inactive}],
        owner_account_id=inactive,
        model="M-3",
    )
    _add_project(
        settings,
        "P-4",
        [{"node_no": 1, "plan_date": TODAY, "owner_account_id": alice}],
        owner_account_id=inactive,
        model="M-4",
    )
    _add_project(
        settings,
        "P-5",
        [{"node_no": 1, "plan_date": TODAY, "owner_account_id": inactive}],
        owner_account_id=None,
        model="M-5",
    )

    result = _run(settings)
    assert result["created"] == 9
    rows = _rows(settings)
    counts = {}
    for row in rows:
        counts[row["account_id"]] = counts.get(row["account_id"], 0) + 1
    assert counts.get(alice) == 2
    assert counts.get(bob) == 3
    assert counts.get(admin) == 4
    assert inactive not in counts
    assert len(rows) == 9

    # 同一账号既是节点负责人又是项目负责人时只生成一条
    bob_nodes = sorted(row["node_no"] for row in rows if row["account_id"] == bob)
    assert bob_nodes == [1, 2, 3]
    admin_projects = sorted(
        row["project_no"] for row in rows if row["account_id"] == admin
    )
    assert admin_projects == ["P-2", "P-2", "P-3", "P-5"]
    external = next(
        row for row in rows if row["project_no"] == "P-2" and row["node_no"] == 2
    )
    assert external["owner_name"] == "手写负责"
    assert external["owner_role"] == "结构工程师"


def test_overdue_first_then_weekly_monday_across_year(settings):
    alice = _add_account(settings, "alice")
    _add_project(
        settings,
        "YEAR",
        [{"node_no": 1, "plan_date": date(2026, 12, 31),
          "owner_account_id": alice}],
    )

    assert _run(settings, date(2026, 12, 31))["created"] == 1
    assert _run(settings, date(2027, 1, 1))["created"] == 1
    result = _run(settings, date(2027, 1, 1))
    assert result["created"] == 0
    assert result["existing"] == 1
    assert _run(settings, date(2027, 1, 2))["created"] == 0
    assert _run(settings, date(2027, 1, 3))["created"] == 0
    assert _run(settings, date(2027, 1, 4))["created"] == 1
    assert _run(settings, date(2027, 1, 4))["created"] == 0
    assert _run(settings, date(2027, 1, 11))["created"] == 1

    engine, db = _open(settings)
    try:
        project = db.scalar(select(Project).where(Project.project_no == "YEAR"))
        year_rows = db.scalars(
            select(Reminder)
            .where(Reminder.project_id == project.id)
            .order_by(Reminder.id)
        ).all()
        year = [
            (row.reminder_type, row.plan_date, row.period_key, row.days)
            for row in year_rows
        ]
    finally:
        db.close()
        engine.dispose()
    assert year == [
        ("today", date(2026, 12, 31), "", 0),
        ("overdue", date(2026, 12, 31), "first", 1),
        ("overdue", date(2026, 12, 31), "2027-01-04", 4),
        ("overdue", date(2026, 12, 31), "2027-01-11", 11),
    ]


def test_first_overdue_on_monday_generates_only_first(settings):
    alice = _add_account(settings, "alice")
    _add_project(
        settings,
        "MONDAY",
        [{"node_no": 1, "plan_date": date(2026, 12, 20),
          "owner_account_id": alice}],
    )
    assert _run(settings, date(2026, 12, 20))["created"] == 1
    assert _run(settings, date(2026, 12, 21))["created"] == 1
    assert _run(settings, date(2026, 12, 21))["created"] == 0
    assert _run(settings, date(2026, 12, 28))["created"] == 1
    engine, db = _open(settings)
    try:
        rows = db.scalars(select(Reminder).order_by(Reminder.id)).all()
        got = [
            (row.reminder_type, row.period_key, row.days) for row in rows
        ]
    finally:
        db.close()
        engine.dispose()
    assert got == [
        ("today", "", 0),
        ("overdue", "first", 1),
        ("overdue", "2026-12-28", 8),
    ]


def test_invalidation_read_only_filter_cli_invalidation_and_reactivation(settings):
    alice = _add_account(settings, "alice", "李四")
    project_id, node_ids = _add_project(
        settings,
        "P-1",
        [
            {"node_no": 1, "plan_date": date(2026, 12, 23),
             "owner_account_id": alice, "owner_name": "李四"},
            {"node_no": 2, "plan_date": TODAY, "owner_account_id": alice,
             "owner_name": "李四"},
            {"node_no": 3, "plan_date": date(2026, 12, 19),
             "owner_account_id": alice, "owner_name": "李四"},
        ],
    )
    assert _run(settings)["created"] == 3
    rows = _rows(settings)
    today_id = next(row["id"] for row in rows if row["type"] == "today")

    engine, db = _open(settings)
    try:
        assert reminder_service.mark_read(db, alice, today_id) is not None
    finally:
        db.close()
        engine.dispose()

    _update(settings, ProjectNode, node_ids[1], status="已完成")
    _update(settings, ProjectNode, node_ids[3], plan_date=date(2026, 12, 25))
    _update(settings, Project, project_id, status="暂停中")

    view = _view(settings, alice, filter="unread")
    assert view["count"] == 0
    assert view["list"]["total"] == 0
    all_view = _view(settings, alice, filter="all")
    assert all_view["list"]["total"] == 1
    assert all_view["list"]["items"][0]["type"] == "today"
    assert all_view["list"]["items"][0]["is_read"] is True

    # GET/只读查询不写库：未读失效记录 invalidated_at 仍为空
    before_cli = _rows(settings)
    assert all(
        row["invalidated_at"] is None
        for row in before_cli
        if row["type"] != "today"
    )

    result = _run(settings)
    assert result["created"] == 0
    assert result["invalidated"] == 2
    after_cli = _rows(settings)
    by_type = {}
    for row in after_cli:
        by_type.setdefault(row["type"], []).append(row)
    assert by_type["today"][0]["invalidated_at"] is None
    for row in by_type["due_soon"] + by_type["overdue"]:
        assert row["invalidated_at"] is not None
    assert all(
        row["invalidated_at"] is None for row in after_cli if row["read_at"]
    )

    # 恢复进行中与节点状态后，同键失效未读可重新生成
    _update(settings, Project, project_id, status="进行中")
    _update(settings, ProjectNode, node_ids[1], status="未开始")
    result = _run(settings)
    assert result["created"] == 1
    assert result["invalidated"] == 0
    view = _view(settings, alice, filter="unread")
    assert view["count"] == 1
    assert view["list"]["total"] == 1
    assert _view(settings, alice, filter="all")["list"]["total"] == 2
    reactivated = next(
        row for row in _rows(settings)
        if row["type"] == "due_soon" and row["node_id"] == node_ids[1]
    )
    assert reactivated["invalidated_at"] is None


def test_snapshot_display_names_remain_after_rename(settings):
    alice = _add_account(settings, "alice", "旧显示名", "结构工程师")
    project_id, node_ids = _add_project(
        settings,
        "P-1",
        [{"node_no": 1, "plan_date": TODAY, "owner_account_id": alice,
          "owner_role": "结构工程师", "owner_name": "旧显示名"}],
        name="旧项目名",
        model="M-1",
    )
    assert _run(settings)["created"] == 1

    _update(settings, Admin, alice, display_name="新显示名")
    _update(settings, Project, project_id, name="新项目名")
    _update(settings, ProjectNode, node_ids[1], name="改名节点",
            owner_name="新负责人", owner_role="软件")

    # 同一天重跑仍幂等，不刷新已有快照
    repeat = _run(settings)
    assert repeat["created"] == 0
    assert repeat["existing"] == 1
    rows = _rows(settings)
    assert len(rows) == 1
    row = rows[0]
    assert row["owner_name"] == "旧显示名"
    assert row["owner_role"] == "结构工程师"
    assert row["project_name"] == "旧项目名"
    assert row["node_name"] == TEMPLATES[1].name
    assert _settings_count(settings) == 0
