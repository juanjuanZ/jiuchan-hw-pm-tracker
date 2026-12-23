import time
from datetime import datetime

from fastapi.testclient import TestClient
from sqlalchemy import delete, func, insert, select
from sqlalchemy.orm import sessionmaker

from app.db import create_engine_for
from app.models import Admin, OperationLog, ProjectNode
from app.services.metrics import today_shanghai
from tests.xlsx_factory import build_workbook


def _db(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


def _clear_logs(settings):
    engine, db = _db(settings)
    try:
        db.execute(delete(OperationLog))
        db.commit()
    finally:
        db.close()
        engine.dispose()


def _log(
    module="项目",
    action="编辑",
    target_type="project",
    target_name="日志项目",
    operator="admin",
    operator_account_id=None,
    project_id=None,
    node_no=None,
    field=None,
    old_value=None,
    new_value=None,
    detail=None,
    source=None,
    created_at=None,
):
    return OperationLog(
        created_at=created_at or datetime(2026, 12, 18, 0, 0, 0),
        operator_name=operator,
        operator_account_id=operator_account_id,
        module=module,
        action=action,
        target_type=target_type,
        target_name=target_name,
        project_id=project_id,
        node_no=node_no,
        field=field,
        old_value=old_value,
        new_value=new_value,
        detail=detail,
        source=source,
    )


def _create_project(client, project_no="OP-001", name="日志项目", **extra):
    return client.post(
        "/api/projects",
        json={
            "project_no": project_no,
            "name": name,
            "plan_start_date": "2026-12-01",
            "plan_finish_date": "2026-12-20",
            **extra,
        },
    )


def _make_member(ready_client, app, username="alice", display_name="李四"):
    created = ready_client.post(
        "/api/accounts",
        json={"username": username, "display_name": display_name, "job_role": "产品经理"},
    )
    assert created.status_code == 201, created.text
    body = created.json()
    member = TestClient(app)
    login = member.post(
        "/api/auth/login",
        json={"username": username, "password": body["initial_password"]},
    )
    assert login.status_code == 200, login.text
    changed = member.post(
        "/api/auth/change-password",
        json={
            "current_password": body["initial_password"],
            "new_password": "Member-Pass-123",
        },
    )
    assert changed.status_code == 200, changed.text
    return member, body["account"]


def test_global_logs_envelope_jump_and_project_detail_same_source(
    ready_client, seed_project, settings
):
    _clear_logs(settings)
    project_id = seed_project(
        project_no="OP-001",
        logs=[
            ("进行中", "暂停中", "导入（admin）", datetime(2026, 12, 18, 1, 0, 0)),
            ("暂停中", "进行中", "admin", datetime(2026, 12, 17, 0, 0, 0)),
        ],
    )
    engine, db = _db(settings)
    try:
        admin_id = db.scalar(select(Admin.id).where(Admin.username == "admin"))
        node_row = _log(
            module="节点",
            action="编辑",
            target_type="node",
            target_name="#4 设计需求文档",
            operator="显示名",
            operator_account_id=admin_id,
            project_id=project_id,
            node_no=4,
            field="计划完成日",
            old_value="2026-12-20",
            new_value="2026-12-22",
            source="手动",
            created_at=datetime(2026, 12, 18, 2, 3, 4),
        )
        link_row = _log(
            module="节点",
            action="编辑",
            target_type="node",
            target_name="#5 设计提案",
            operator="显示名",
            operator_account_id=admin_id,
            project_id=project_id,
            node_no=5,
            field="关联账号",
            old_value=None,
            new_value="显示名",
            source="手动",
            created_at=datetime(2026, 12, 18, 2, 3, 5),
        )
        db.add_all([node_row, link_row])
        db.commit()
        node_id = node_row.id
        link_id = link_row.id
    finally:
        db.close()
        engine.dispose()

    resp = ready_client.get("/api/operation-logs")
    assert resp.status_code == 200
    body = resp.json()
    assert set(body) == {"items", "total", "limit", "offset", "has_more"}
    assert body["total"] == 4
    assert body["limit"] == 50
    assert body["offset"] == 0
    assert body["has_more"] is False
    items = body["items"]
    assert set(items[0]) == {
        "id",
        "created_at",
        "operator_name",
        "operator_account_id",
        "module",
        "action",
        "target_type",
        "target_name",
        "field",
        "old_value",
        "new_value",
        "detail",
        "source",
        "project_id",
        "node_no",
        "can_jump",
        "jump_project_id",
        "jump_node_no",
    }
    assert items[0]["id"] == link_id
    assert items[0]["can_jump"] is True
    assert items[0]["jump_project_id"] == project_id
    assert items[0]["jump_node_no"] == 5
    assert items[1]["id"] == node_id
    assert items[1]["jump_node_no"] == 4
    assert items[2]["module"] == "项目"
    assert items[2]["can_jump"] is True
    assert items[2]["jump_project_id"] == project_id
    assert items[2]["jump_node_no"] is None
    assert items[3]["source"] == "手动"

    detail = ready_client.get(f"/api/projects/{project_id}/operation-logs")
    assert detail.status_code == 200
    detail_body = detail.json()
    assert detail_body["total"] == 4
    detail_items = detail_body["items"]
    assert detail_items[0]["id"] == f"node-{link_id}"
    assert detail_items[0]["kind"] == "node_field"
    assert detail_items[0]["target"] == "节点 #5 设计提案"
    assert detail_items[0]["field"] == "关联账号"
    assert detail_items[0]["field_key"] == "owner_account_id"
    assert detail_items[1]["id"] == f"node-{node_id}"
    assert detail_items[1]["field_key"] == "plan_date"
    assert detail_items[2]["id"].startswith("status-")
    assert detail_items[2]["kind"] == "project_status"
    assert detail_items[2]["target"] == "项目"
    assert detail_items[2]["source"] == "导入"
    assert detail_items[2]["field"] == "状态"
    assert detail_items[2]["field_key"] == "status"

    project_detail = ready_client.get(f"/api/projects/{project_id}").json()
    assert [log["new_status"] for log in project_detail["status_logs"]] == [
        "暂停中",
        "进行中",
    ]


def test_global_logs_filters_timezone_operator_q_and_operators(
    ready_client, seed_project, settings
):
    _clear_logs(settings)
    project_id = seed_project(project_no="OP-FILTER")
    engine, db = _db(settings)
    try:
        db.add_all(
            [
                _log(
                    module="项目",
                    action="状态变更",
                    field="状态",
                    old_value="进行中",
                    new_value="已完成",
                    operator="管理员甲",
                    operator_account_id=1,
                    project_id=project_id,
                    target_name="筛选项目_100%",
                    created_at=datetime(2026, 12, 17, 16, 30, 0),
                ),
                _log(
                    module="登录",
                    action="登录失败",
                    target_type="login",
                    target_name="ghost",
                    operator="管理员甲",
                    operator_account_id=1,
                    detail="账号不存在",
                    created_at=datetime(2026, 12, 17, 15, 59, 59),
                ),
                _log(
                    module="导出",
                    action="导出",
                    target_type="export",
                    target_name="项目总表",
                    operator="导入（admin）",
                    operator_account_id=None,
                    detail="行数：1",
                    created_at=datetime(2026, 12, 18, 10, 0, 0),
                ),
            ]
        )
        db.commit()
    finally:
        db.close()
        engine.dispose()

    def get(**params):
        resp = ready_client.get("/api/operation-logs", params=params)
        assert resp.status_code == 200, resp.text
        return resp.json()

    # 2026-12-17 16:30 UTC is 2026-12-18 00:30 Asia/Shanghai.
    day18 = get(start="2026-12-18", end="2026-12-18")
    assert [item["target_name"] for item in day18["items"]] == [
        "项目总表",
        "筛选项目_100%",
    ]
    day17 = get(start="2026-12-17", end="2026-12-17")
    assert [item["target_name"] for item in day17["items"]] == ["ghost"]

    assert get(module="登录")["total"] == 1
    assert get(action="导出")["total"] == 1
    assert get(module="项目", action="状态变更")["total"] == 1
    assert get(operator="1")["total"] == 2
    assert get(operator="管理员甲")["total"] == 2
    assert get(operator="导入（admin）")["total"] == 1
    # LIKE wildcards in q are escaped.
    assert [item["target_name"] for item in get(q="100%")["items"]] == [
        "筛选项目_100%"
    ]
    assert get(q="_")["total"] == 1
    assert get(q="账号不存在")["total"] == 1
    assert get(q="不存在的关键字")["total"] == 0
    # q matches target/change content only, not operator_name (use operator filter).
    assert get(q="管理员甲")["total"] == 0
    assert get(limit=1, offset=1)["items"][0]["module"] == "项目"

    operators = ready_client.get("/api/operation-logs/operators")
    assert operators.status_code == 200
    assert operators.json() == {
        "items": [
            {"operator_account_id": 1, "operator_name": "管理员甲"},
            {"operator_account_id": None, "operator_name": "导入（admin）"},
        ]
    }


def test_global_logs_pagination_auth_validation_and_no_mutation_routes(
    ready_client, app, seed_project, settings
):
    _clear_logs(settings)
    member, _ = _make_member(ready_client, app)
    project_id = seed_project(project_no="OP-PAGE")
    engine, db = _db(settings)
    try:
        for index in range(5):
            db.add(
                _log(
                    module="节点",
                    action="编辑",
                    target_type="node",
                    target_name=f"#1 节点{index}",
                    project_id=project_id,
                    node_no=1,
                    field="状态",
                    created_at=datetime(2026, 12, 18, 0, index, 0),
                )
            )
        db.commit()
    finally:
        db.close()
        engine.dispose()

    page1 = ready_client.get(
        "/api/operation-logs", params={"module": "节点", "limit": 2, "offset": 0}
    ).json()
    assert page1["total"] == 5
    assert page1["limit"] == 2
    assert page1["offset"] == 0
    assert page1["has_more"] is True
    assert [item["target_name"] for item in page1["items"]] == [
        "#1 节点4",
        "#1 节点3",
    ]
    last = ready_client.get(
        "/api/operation-logs", params={"module": "节点", "limit": 2, "offset": 4}
    ).json()
    assert last["has_more"] is False
    assert [item["target_name"] for item in last["items"]] == ["#1 节点0"]

    for params in (
        {"limit": 0},
        {"limit": 201},
        {"offset": -1},
        {"start": "not-a-date"},
    ):
        assert ready_client.get("/api/operation-logs", params=params).status_code == 422

    anon = TestClient(app)
    for path in ("/api/operation-logs", "/api/operation-logs/operators"):
        assert anon.get(path).status_code == 401
        forbidden = member.get(path)
        assert forbidden.status_code == 403
        assert forbidden.json() == {"detail": "admin_required"}

    for method in ("put", "patch", "delete"):
        resp = getattr(ready_client, method)("/api/operation-logs")
        assert resp.status_code == 405
        resp = getattr(ready_client, method)("/api/operation-logs/1")
        assert resp.status_code in (404, 405)

    beacon = member.post(
        "/api/operation-logs/export",
        json={"target_name": "项目总表", "detail": "筛选：全部；行数：1；格式：csv"},
    )
    assert beacon.status_code == 200
    assert beacon.json() == {"ok": True}
    added = ready_client.get(
        "/api/operation-logs", params={"module": "导出"}
    ).json()
    assert added["total"] == 1
    assert added["items"][0]["operator_name"] == "李四"
    assert added["items"][0]["operator_account_id"] is not None
    assert added["items"][0]["target_name"] == "项目总表"
    assert added["items"][0]["can_jump"] is False
    assert ready_client.post(
        "/api/operation-logs/export", json={"target_name": "  "}
    ).status_code == 422
    assert ready_client.post(
        "/api/operation-logs/export", json={"target_name": "x", "extra": 1}
    ).status_code == 422


def test_deleted_project_keeps_logs_disables_jump_and_detail_404(
    ready_client, seed_project, settings
):
    _clear_logs(settings)
    project_id = seed_project(
        project_no="OP-DEL",
        name="待删项目",
        logs=[("进行中", "暂停中", "admin", datetime(2026, 12, 17, 0, 0, 0))],
    )
    engine, db = _db(settings)
    try:
        db.add(
            _log(
                module="节点",
                action="编辑",
                target_type="node",
                target_name="#1 立项",
                project_id=project_id,
                node_no=1,
                field="状态",
                old_value="未开始",
                new_value="进行中",
                source="手动",
                created_at=datetime(2026, 12, 18, 0, 0, 0),
            )
        )
        db.commit()
    finally:
        db.close()
        engine.dispose()

    before = ready_client.get("/api/operation-logs", params={"q": "待删项目"})
    assert before.json()["total"] >= 1
    created = _create_project(ready_client, project_no="OP-DEL2", name="删除目标")
    target_id = created.json()["project"]["id"]
    ready_client.patch(f"/api/projects/{target_id}", json={"status": "暂停中"})
    count_before = ready_client.get("/api/operation-logs").json()["total"]

    deleted = ready_client.delete(f"/api/projects/{target_id}")
    assert deleted.status_code == 200
    body = ready_client.get(
        "/api/operation-logs", params={"q": "删除目标", "limit": 200}
    ).json()
    assert body["total"] == 3
    assert {item["action"] for item in body["items"]} == {
        "新增",
        "状态变更",
        "删除",
    }
    assert all(item["can_jump"] is False for item in body["items"])
    assert all(item["jump_project_id"] is None for item in body["items"])
    snapshots = [item for item in body["items"] if item["module"] == "项目"]
    assert all(item["can_jump"] is False for item in snapshots)
    delete_row = next(item for item in body["items"] if item["action"] == "删除")
    assert delete_row["target_name"] == "删除目标"
    assert "编号：OP-DEL2" in delete_row["detail"]
    after_count = ready_client.get("/api/operation-logs").json()["total"]
    assert after_count > count_before

    assert ready_client.get(f"/api/projects/{target_id}").status_code == 404
    gone = ready_client.get(f"/api/projects/{target_id}/operation-logs")
    assert gone.status_code == 404
    assert gone.json() == {"detail": "project_not_found"}

    # Deleting a node makes only node rows non-jumpable; project rows stay jumpable.
    engine, db = _db(settings)
    try:
        action_row = db.scalar(
            select(OperationLog).where(
                OperationLog.project_id == project_id,
                OperationLog.module == "节点",
            )
        )
        db.delete(
            db.scalar(
                select(ProjectNode).where(
                    ProjectNode.project_id == project_id, ProjectNode.node_no == 1
                )
            )
        )
        db.add(
            _log(
                module="项目",
                action="编辑",
                target_type="project",
                target_name="待删项目",
                project_id=project_id,
                field="名称",
                old_value="旧",
                new_value="新",
            )
        )
        db.commit()
        assert action_row is not None
    finally:
        db.close()
        engine.dispose()
    node_item = ready_client.get(
        "/api/operation-logs", params={"q": "立项"}
    ).json()["items"][0]
    rows = ready_client.get(
        "/api/operation-logs", params={"q": "待删项目"}
    ).json()["items"]
    project_item = next(item for item in rows if item["module"] == "项目")
    assert node_item["can_jump"] is False
    assert project_item["can_jump"] is True
    assert project_item["jump_project_id"] == project_id


def test_project_edit_status_node_and_delete_semantics(ready_client, settings):
    _clear_logs(settings)
    created = _create_project(ready_client)
    project_id = created.json()["project"]["id"]
    ready_client.patch(
        f"/api/projects/{project_id}",
        json={
            "name": "改名项目",
            "owner": "王五",
            "plan_start_date": "2026-12-02",
            "plan_finish_date": "2026-12-21",
            "risk_note": "注意交期",
            "next_follow_up": "2026-12-19",
        },
    )
    ready_client.patch(f"/api/projects/{project_id}", json={"status": "已完成"})
    ready_client.patch(
        f"/api/projects/{project_id}/nodes/2",
        json={"status": "进行中", "owner_name": "李工", "node_progress": 40},
    )
    engine, db = _db(settings)
    try:
        logs = db.scalars(
            select(OperationLog)
            .where(OperationLog.project_id == project_id)
            .order_by(OperationLog.id)
        ).all()
        project_fields = {
            row.field: (row.old_value, row.new_value)
            for row in logs
            if row.module == "项目" and row.action == "编辑"
        }
        assert project_fields["名称"] == ("日志项目", "改名项目")
        assert project_fields["负责人"] == ("—", "王五")
        assert project_fields["计划开始日"] == ("2026-12-01", "2026-12-02")
        assert project_fields["计划完成日"] == ("2026-12-20", "2026-12-21")
        assert project_fields["风险备注"] == (None, "注意交期")
        assert project_fields["下次跟进日"] == (None, "2026-12-19")
        status_row = next(
            row
            for row in logs
            if row.module == "项目" and row.action == "状态变更"
        )
        assert (status_row.old_value, status_row.new_value) == ("进行中", "已完成")
        assert status_row.source == "手动"
        assert "实际完成日" in (status_row.detail or "")
        node_rows = [
            row
            for row in logs
            if row.module == "节点" and row.node_no == 2
        ]
        node_fields = {row.field: (row.old_value, row.new_value) for row in node_rows}
        assert node_fields["状态"] == ("未开始", "进行中")
        assert node_fields["节点负责人"] == (None, "李工")
        assert node_fields["节点进度%"] == (None, "40")
        auto_rows = [row for row in node_rows if row.source == "自动"]
        assert [(row.field, row.source) for row in auto_rows] == [("实际开始日", "自动")]
        assert all(
            row.source == "手动"
            for row in node_rows
            if row.field in ("状态", "节点负责人", "节点进度%")
        )
        assert all(row.action == "编辑" for row in node_rows)
    finally:
        db.close()
        engine.dispose()


def test_node_auto_actual_date_source_semantics(ready_client, settings):
    _clear_logs(settings)
    created = _create_project(ready_client, project_no="OP-AUTO", name="自动来源项目")
    project_id = created.json()["project"]["id"]
    explicit_date = today_shanghai().isoformat()
    explicit = ready_client.patch(
        f"/api/projects/{project_id}/nodes/4",
        json={"status": "进行中", "actual_start_date": explicit_date},
    )
    assert explicit.status_code == 200, explicit.text
    started = ready_client.patch(
        f"/api/projects/{project_id}/nodes/3", json={"status": "进行中"}
    )
    assert started.status_code == 200, started.text
    finished = ready_client.patch(
        f"/api/projects/{project_id}/nodes/3", json={"status": "已完成"}
    )
    assert finished.status_code == 200, finished.text

    engine, db = _db(settings)
    try:
        node3 = db.scalars(
            select(OperationLog)
            .where(
                OperationLog.project_id == project_id,
                OperationLog.node_no == 3,
            )
            .order_by(OperationLog.id)
        ).all()
        status_rows = [row for row in node3 if row.field == "状态"]
        assert [(row.old_value, row.new_value, row.source) for row in status_rows] == [
            ("未开始", "进行中", "手动"),
            ("进行中", "已完成", "手动"),
        ]
        assert [(row.field, row.source) for row in node3 if row.field == "实际开始日"] == [
            ("实际开始日", "自动")
        ]
        assert [(row.field, row.source) for row in node3 if row.field == "实际完成日"] == [
            ("实际完成日", "自动")
        ]
        assert all(
            row.source == "手动"
            for row in node3
            if row.field not in ("实际开始日", "实际完成日")
        )
        node4 = db.scalars(
            select(OperationLog)
            .where(
                OperationLog.project_id == project_id,
                OperationLog.node_no == 4,
            )
            .order_by(OperationLog.id)
        ).all()
        assert {(row.field, row.source) for row in node4} == {
            ("状态", "手动"),
            ("实际开始日", "手动"),
        }
        start_row = next(row for row in node4 if row.field == "实际开始日")
        assert (start_row.old_value, start_row.new_value) == (None, explicit_date)
        assert not [row for row in node4 if row.source == "自动"]
        count_before = len(node4)
        same = ready_client.patch(
            f"/api/projects/{project_id}/nodes/4", json={"status": "进行中"}
        )
        assert same.status_code == 200, same.text
        assert (
            len(
                db.scalars(
                    select(OperationLog).where(
                        OperationLog.project_id == project_id,
                        OperationLog.node_no == 4,
                    )
                ).all()
            )
            == count_before
        )
    finally:
        db.close()
        engine.dispose()


def test_login_account_staff_and_unlogged_reads(
    ready_client, app, settings, initial_password
):
    created = ready_client.post(
        "/api/accounts",
        json={"username": "alice", "display_name": "爱丽丝", "job_role": "产品经理"},
    )
    assert created.status_code == 201
    body = created.json()
    account_id = body["account"]["id"]
    password = body["initial_password"]
    client = TestClient(app)

    bad_user = client.post(
        "/api/auth/login", json={"username": "nobody", "password": "whatever1"}
    )
    assert bad_user.status_code == 401
    bad_pass = client.post(
        "/api/auth/login", json={"username": "alice", "password": "wrong-pass"}
    )
    assert bad_pass.status_code == 401
    assert ready_client.patch(
        f"/api/accounts/{account_id}", json={"is_active": False}
    ).status_code == 200
    disabled = client.post(
        "/api/auth/login", json={"username": "alice", "password": password}
    )
    assert disabled.status_code == 403
    assert ready_client.patch(
        f"/api/accounts/{account_id}", json={"is_active": True}
    ).status_code == 200
    ok = client.post(
        "/api/auth/login", json={"username": "alice", "password": password}
    )
    assert ok.status_code == 200
    changed = client.post(
        "/api/auth/change-password",
        json={"current_password": password, "new_password": "Alice-Pass-123"},
    )
    assert changed.status_code == 200
    onboarding = client.post("/api/auth/onboarding/complete")
    assert onboarding.status_code == 200
    assert client.post("/api/auth/logout").status_code == 200

    # Read endpoints do not log.
    count_before = ready_client.get("/api/operation-logs").json()["total"]
    assert ready_client.get("/api/accounts").status_code == 200
    assert ready_client.get("/api/staff").status_code == 200
    assert ready_client.get("/api/workbench").status_code == 200
    assert ready_client.get("/api/reminders").status_code == 200
    assert ready_client.get("/api/operation-logs").status_code == 200
    assert ready_client.get("/api/operation-logs/operators").status_code == 200
    assert ready_client.get("/api/health").status_code == 200
    assert ready_client.get("/api/operation-logs").json()["total"] == count_before

    engine, db = _db(settings)
    try:
        login_logs = db.scalars(
            select(OperationLog)
            .where(OperationLog.module == "登录")
            .order_by(OperationLog.id)
        ).all()
        combos = [(row.action, row.detail, row.target_name) for row in login_logs]
        assert ("登录失败", "账号不存在", "nobody") in combos
        assert ("登录失败", "密码错误", "alice") in combos
        assert ("登录失败", "账号已停用", "alice") in combos
        assert any(
            action == "登录成功" and target == "alice"
            for action, _, target in combos
        )
        assert ("改密", "首次登录改密", "alice") in combos
        assert ("其他", "完成首次登录引导", "alice") in combos
        assert ("登出", None, "alice") in combos
        columns = set(OperationLog.__table__.columns.keys())
        assert "ip" not in columns and "user_agent" not in columns
        assert all(
            row.operator_account_id is None
            for row in login_logs
            if row.target_name == "nobody"
        )

        account_logs = db.scalars(
            select(OperationLog)
            .where(OperationLog.module == "账号", OperationLog.target_id == account_id)
            .order_by(OperationLog.id)
        ).all()
        assert [row.action for row in account_logs] == ["新增", "编辑", "编辑"]
        assert account_logs[1].field == "启用状态"
        assert (account_logs[1].old_value, account_logs[1].new_value) == (
            "启用",
            "停用",
        )
        assert (account_logs[2].old_value, account_logs[2].new_value) == (
            "停用",
            "启用",
        )
    finally:
        db.close()
        engine.dispose()


def test_staff_import_preview_unlogged_and_import_summary_with_details(
    ready_client, settings
):
    preview = ready_client.post(
        "/api/staff/import/preview",
        files={
            "file": (
                "staff.xlsx",
                build_workbook(
                    [
                        {
                            "project_no": "X",
                            "name": "x",
                        }
                    ]
                ),
                "application/octet-stream",
            )
        },
    )
    assert preview.status_code in (400, 422)
    assert ready_client.post(
        "/api/staff",
        json={"name": "张三", "department": "研发", "job_role": "结构工程师"},
    ).status_code == 201
    assert ready_client.get("/api/staff/import-template").status_code == 200
    engine, db = _db(settings)
    try:
        assert (
            db.scalar(
                select(func.count())
                .select_from(OperationLog)
                .where(OperationLog.module == "导入")
            )
            == 0
        )
    finally:
        db.close()
        engine.dispose()

    staff_csv = (
        "姓名,部门,岗位,在职状态\n"
        "张三,研发,硬件工程师,在职\n"
        "李四,软件部,嵌入式工程师,在职\n"
    ).encode("gb18030")
    staff_resp = ready_client.post(
        "/api/staff/import",
        files={"file": ("staff.csv", staff_csv, "application/octet-stream")},
    )
    assert staff_resp.status_code == 200, staff_resp.text
    assert (staff_resp.json()["created"], staff_resp.json()["updated"]) == (1, 1)
    project_resp = ready_client.post(
        "/api/import",
        files={
            "file": (
                "proj.xlsx",
                build_workbook(
                    [
                        {
                            "project_no": "IMP-001",
                            "name": "导入项目",
                            "model": "M-1",
                            "owner": "张三",
                            "status_text": "进行中",
                        }
                    ]
                ),
                "application/octet-stream",
            )
        },
    )
    assert project_resp.status_code == 200, project_resp.text
    assert project_resp.json()["inserted"] == 1
    engine, db = _db(settings)
    try:
        imports = db.scalars(
            select(OperationLog)
            .where(OperationLog.module == "导入")
            .order_by(OperationLog.id)
        ).all()
        assert [
            (row.action, row.target_type, row.target_name, row.detail)
            for row in imports
        ] == [
            (
                "导入",
                "import",
                "staff.csv",
                "文件：staff.csv；行数：2；新增：1；更新：1；失败：0",
            ),
            (
                "导入",
                "import",
                "proj.xlsx",
                "文件：proj.xlsx；行数：1；新增：1；更新：0；失败：0",
            ),
        ]
        staff_rows = db.scalars(
            select(OperationLog)
            .where(OperationLog.module == "人员")
            .order_by(OperationLog.id)
        ).all()
        created_staff = [row.target_name for row in staff_rows if row.action == "新增"]
        assert created_staff == ["张三", "李四"]
        edited_staff = [
            (row.target_name, row.field, row.old_value, row.new_value)
            for row in staff_rows
            if row.action == "编辑"
        ]
        assert edited_staff == [
            ("张三", "岗位", "结构工程师", "硬件工程师")
        ]
        project_rows = db.scalars(
            select(OperationLog).where(
                OperationLog.module == "项目",
                OperationLog.action == "新增",
            )
        ).all()
        assert [row.target_name for row in project_rows] == ["导入项目"]
    finally:
        db.close()
        engine.dispose()


def test_report_export_logs_summary_and_human_readable_rows(ready_client, settings):
    _create_project(ready_client, project_no="EXP-001", name="导出项目")
    resp = ready_client.get("/api/report/export", params={"format": "csv"})
    assert resp.status_code == 200
    xlsx = ready_client.get("/api/report/export", params={"format": "xlsx"})
    assert xlsx.status_code == 200
    engine, db = _db(settings)
    try:
        rows = db.scalars(
            select(OperationLog)
            .where(OperationLog.module == "导出")
            .order_by(OperationLog.id)
        ).all()
        assert len(rows) == 2
        assert rows[0].action == "导出"
        assert rows[0].target_type == "export"
        assert rows[0].target_name == "项目总表"
        assert rows[0].detail == "筛选：全部；行数：1；格式：csv"
        assert rows[1].detail == "筛选：全部；行数：1；格式：xlsx"
        assert rows[0].operator_name == "admin"
        assert rows[0].operator_account_id is not None
    finally:
        db.close()
        engine.dispose()


def test_reminder_settings_and_todo_logging(ready_client, seed_project, settings):
    project_id = seed_project(project_no="RM-001", name="提醒项目")
    assert ready_client.get("/api/reminders").status_code == 200
    assert ready_client.post("/api/reminders/read-all").status_code == 200
    patched = ready_client.patch(
        "/api/reminders/settings",
        json={"advance_days": 7, "in_app_enabled": False},
    )
    assert patched.status_code == 200
    created = ready_client.post(
        "/api/workbench/todos",
        json={
            "title": "跟进项目",
            "due_date": "2026-12-20",
            "due_time": "09:30",
            "project_id": project_id,
        },
    )
    assert created.status_code == 201, created.text
    todo_id = created.json()["todo"]["id"] if "todo" in created.json() else created.json()["id"]
    updated = ready_client.patch(
        f"/api/workbench/todos/{todo_id}",
        json={"title": "跟进项目2", "completed": True},
    )
    assert updated.status_code == 200, updated.text
    assert ready_client.get("/api/reminders").status_code == 200
    assert ready_client.post("/api/reminders/read-all").status_code == 200
    deleted = ready_client.delete(f"/api/workbench/todos/{todo_id}")
    assert deleted.status_code == 200

    engine, db = _db(settings)
    try:
        rows = db.scalars(
            select(OperationLog)
            .where(OperationLog.module == "提醒与工作台")
            .order_by(OperationLog.id)
        ).all()
        assert [(row.action, row.target_type) for row in rows] == [
            ("编辑", "reminder_settings"),
            ("编辑", "reminder_settings"),
            ("新增", "todo"),
            ("编辑", "todo"),
            ("编辑", "todo"),
            ("删除", "todo"),
        ]
        assert all(row.target_name == "提醒设置" for row in rows[:2])
        edits = {
            row.field: (row.old_value, row.new_value) for row in rows[:2]
        }
        assert edits["提前天数"] == ("3 天", "7 天")
        assert edits["站内提醒开关"] == ("是", "否")
        assert rows[2].target_name == "跟进项目"
        assert rows[2].detail and "2026-12-20" in rows[2].detail
        todo_fields = {
            row.field: (row.old_value, row.new_value)
            for row in rows[3:5]
        }
        assert todo_fields["标题"] == ("跟进项目", "跟进项目2")
        assert todo_fields["完成状态"] == ("否", "是")
        assert rows[5].target_name == "跟进项目2"
        assert rows[5].detail and "完成状态：已完成" in rows[5].detail
    finally:
        db.close()
        engine.dispose()


def test_ten_thousand_logs_first_screen_under_one_second(ready_client, settings):
    anchor = datetime(2026, 12, 18, 0, 0, 0)
    rows = [
        {
            "created_at": anchor,
            "operator_name": "admin",
            "operator_account_id": 1,
            "module": "节点",
            "action": "编辑",
            "target_type": "node",
            "target_name": f"#1 节点{index}",
            "field": "状态",
            "old_value": "未开始",
            "new_value": "进行中",
            "source": "手动",
            "project_id": index % 50 + 1,
            "node_no": 1,
        }
        for index in range(10000)
    ]
    engine, db = _db(settings)
    try:
        db.execute(insert(OperationLog), rows)
        db.commit()
    finally:
        db.close()
        engine.dispose()

    started = time.perf_counter()
    resp = ready_client.get(
        "/api/operation-logs",
        params={
            "start": "2026-12-18",
            "end": "2026-12-18",
            "limit": 50,
        },
    )
    elapsed = time.perf_counter() - started
    assert resp.status_code == 200
    body = resp.json()
    assert body["total"] == 10000
    assert len(body["items"]) == 50
    assert body["has_more"] is True
    assert elapsed < 1.0, f"first screen took {elapsed:.3f}s"
    started = time.perf_counter()
    filtered = ready_client.get(
        "/api/operation-logs",
        params={"module": "节点", "q": "节点9999", "limit": 50},
    )
    elapsed_filter = time.perf_counter() - started
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 1
    assert elapsed_filter < 1.0, f"filter took {elapsed_filter:.3f}s"
