import sqlite3
from datetime import date, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.db import create_engine_for, utcnow
from app.models import (
    AccountLog,
    Admin,
    NodeChangeLog,
    PersonalTodo,
    Project,
    ProjectFollow,
    ProjectNode,
    Reminder,
    ReminderSetting,
    StatusLog,
)
from app.nodes import NODE_TEMPLATE
from app.services import metrics
from app.services import reminders as reminder_service
from app.services import workbench as workbench_service
from tests.test_permissions import _create_account, _login, _make_member

TEMPLATES = {template.node_no: template for template in NODE_TEMPLATE}
TODAY = date(2026, 12, 20)

TODO_KEYS = {
    "id",
    "title",
    "due_date",
    "due_time",
    "project_id",
    "project_no",
    "project_name",
    "project_model",
    "node_no",
    "node_name",
    "completed",
    "completed_at",
    "created_at",
    "updated_at",
}

TODAY_TODO_KEYS = {
    "kind",
    "key",
    "todo_id",
    "time",
    "title",
    "project_id",
    "project_no",
    "project_name",
    "project_model",
    "node_no",
    "node_name",
    "completed",
}

PROJECT_FOLLOW_KEYS = {
    "kind",
    "key",
    "project_id",
    "project_no",
    "project_name",
    "project_model",
    "next_follow_up",
    "plan_finish_date",
}

NODE_ITEM_KEYS = {
    "kind",
    "key",
    "project_id",
    "project_no",
    "project_name",
    "project_model",
    "node_no",
    "node_name",
    "phase",
    "status",
}


def _open(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


def _add_account(settings, username):
    engine, db = _open(settings)
    try:
        account = Admin(
            username=username,
            password_hash="x",
            must_change_password=False,
            onboarding_completed=True,
            display_name=username,
            job_role="产品经理",
            role="member",
            is_active=True,
            updated_at=utcnow(),
        )
        db.add(account)
        db.commit()
        db.refresh(account)
        return account.id
    finally:
        db.close()
        engine.dispose()


def _make_user(
    ready_client,
    app,
    username,
    display_name,
    *,
    role="member",
    job_role="产品经理",
    password="Member-Pass-123",
):
    created = _create_account(
        ready_client,
        username=username,
        display_name=display_name,
        job_role=job_role,
        role=role,
    )
    assert created.status_code == 201, created.text
    body = created.json()
    client = TestClient(app)
    assert _login(client, username, body["initial_password"]).status_code == 200
    changed = client.post(
        "/api/auth/change-password",
        json={
            "current_password": body["initial_password"],
            "new_password": password,
        },
    )
    assert changed.status_code == 200, changed.text
    return client, body["account"]


def _add_project(
    settings,
    project_no,
    *,
    model="M-1",
    name=None,
    status="进行中",
    owner_account_id=None,
    plan_finish_date=None,
    next_follow_up=None,
    nodes=(),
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
            plan_finish_date=plan_finish_date,
            next_follow_up=next_follow_up,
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
                    "name", template.name if template is not None else f"节点{node_no}"
                ),
                owner_role=spec.get(
                    "owner_role", template.role if template is not None else "品质主管"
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


def _add_todo(
    settings,
    account_id,
    title,
    *,
    due_date=None,
    due_time=None,
    project_id=None,
    node_no=None,
    completed_at=None,
):
    engine, db = _open(settings)
    try:
        now = utcnow()
        todo = PersonalTodo(
            account_id=account_id,
            title=title,
            due_date=due_date,
            due_time=due_time,
            project_id=project_id,
            node_no=node_no,
            completed_at=completed_at,
            created_at=now,
            updated_at=now,
        )
        db.add(todo)
        db.commit()
        db.refresh(todo)
        return todo.id
    finally:
        db.close()
        engine.dispose()


def _add_follow(settings, account_id, project_id, *, pinned=False):
    engine, db = _open(settings)
    try:
        now = utcnow()
        db.add(
            ProjectFollow(
                account_id=account_id,
                project_id=project_id,
                pinned=pinned,
                created_at=now,
                updated_at=now,
            )
        )
        db.commit()
    finally:
        db.close()
        engine.dispose()


def _workbench(settings, account_id, today=TODAY):
    engine, db = _open(settings)
    try:
        return workbench_service.build_workbench(db, account_id, today=today)
    finally:
        db.close()
        engine.dispose()


def _create_project(client, project_no, **extra):
    payload = {
        "project_no": project_no,
        "name": f"项目{project_no}",
        "plan_start_date": "2026-12-01",
        "plan_finish_date": "2026-12-20",
        **extra,
    }
    resp = client.post("/api/projects", json=payload)
    assert resp.status_code == 201, resp.text
    return resp.json()["project"]["id"]


def test_workbench_requires_auth_and_todo_crud_lifecycle(app, settings, ready_client):
    anon = TestClient(app)
    calls = [
        ("get", "/api/workbench", None),
        ("post", "/api/workbench/todos", {"title": "x"}),
        ("patch", "/api/workbench/todos/1", {"title": "x"}),
        ("delete", "/api/workbench/todos/1", None),
        ("get", "/api/workbench/follows", None),
        ("put", "/api/workbench/follows/1", None),
        ("patch", "/api/workbench/follows/1", {"pinned": True}),
        ("delete", "/api/workbench/follows/1", None),
    ]
    for method, path, body in calls:
        resp = (
            getattr(anon, method)(path, json=body)
            if body is not None
            else getattr(anon, method)(path)
        )
        assert resp.status_code == 401, (method, path, resp.text)

    project_id = _create_project(
        ready_client, "WB-1", model="M-500", name="工作台项目"
    )

    initial = ready_client.get("/api/workbench")
    assert initial.status_code == 200, initial.text
    initial_body = initial.json()
    assert set(initial_body) == {
        "today",
        "counts",
        "today_items",
        "overdue_items",
        "todos",
        "followed_projects",
    }
    assert initial_body["today"] == metrics.today_shanghai().isoformat()
    assert initial_body["counts"] == {
        "today": 0,
        "todos": 0,
        "followed_projects": 0,
        "overdue": 0,
    }
    assert initial_body["today_items"] == []
    assert initial_body["overdue_items"] == []
    assert initial_body["todos"] == []
    assert initial_body["followed_projects"] == []

    minimal = ready_client.post("/api/workbench/todos", json={"title": "  写周报  "})
    assert minimal.status_code == 201, minimal.text
    assert set(minimal.json()) == {"todo"}
    minimal_todo = minimal.json()["todo"]
    assert set(minimal_todo) == TODO_KEYS
    assert minimal_todo["title"] == "写周报"
    assert minimal_todo["due_date"] is None
    assert minimal_todo["due_time"] is None
    assert minimal_todo["project_id"] is None
    assert minimal_todo["project_no"] is None
    assert minimal_todo["project_name"] is None
    assert minimal_todo["project_model"] is None
    assert minimal_todo["node_no"] is None
    assert minimal_todo["node_name"] is None
    assert minimal_todo["completed"] is False
    assert minimal_todo["completed_at"] is None
    assert minimal_todo["created_at"]
    assert minimal_todo["updated_at"]

    overview = ready_client.get("/api/workbench").json()
    assert [todo["id"] for todo in overview["todos"]] == [minimal_todo["id"]]
    assert overview["counts"]["todos"] == 1
    assert overview["today_items"] == []

    created = ready_client.post(
        "/api/workbench/todos",
        json={
            "title": "评审 PRD",
            "due_date": "2026-12-20",
            "due_time": "09:30",
            "project_id": project_id,
            "node_no": 1,
        },
    )
    assert created.status_code == 201, created.text
    todo = created.json()["todo"]
    todo_id = todo["id"]
    assert set(todo) == TODO_KEYS
    assert todo["title"] == "评审 PRD"
    assert todo["due_date"] == "2026-12-20"
    assert todo["due_time"] == "09:30"
    assert todo["project_id"] == project_id
    assert todo["project_no"] == "WB-1"
    assert todo["project_name"] == "工作台项目"
    assert todo["project_model"] == "M-500"
    assert todo["node_no"] == 1
    assert todo["node_name"] == "PRD/MRD"
    assert todo["completed"] is False
    assert todo["completed_at"] is None

    renamed = ready_client.patch(
        f"/api/workbench/todos/{todo_id}",
        json={"title": "  改成评审  ", "due_date": "2026-12-21", "due_time": "18:30"},
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["todo"]["title"] == "改成评审"
    assert renamed.json()["todo"]["due_date"] == "2026-12-21"
    assert renamed.json()["todo"]["due_time"] == "18:30"

    completed = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"completed": True}
    )
    assert completed.status_code == 200, completed.text
    completed_todo = completed.json()["todo"]
    assert completed_todo["completed"] is True
    completed_at = completed_todo["completed_at"]
    assert completed_at is not None
    again = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"completed": True}
    )
    assert again.json()["todo"]["completed_at"] == completed_at
    reopened = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"completed": False}
    )
    assert reopened.json()["todo"]["completed"] is False
    assert reopened.json()["todo"]["completed_at"] is None

    no_node = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"node_no": None}
    )
    assert no_node.status_code == 200, no_node.text
    assert no_node.json()["todo"]["project_id"] == project_id
    assert no_node.json()["todo"]["node_no"] is None
    assert no_node.json()["todo"]["node_name"] is None
    new_node = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"node_no": 2}
    )
    assert new_node.status_code == 200, new_node.text
    assert new_node.json()["todo"]["node_no"] == 2
    assert new_node.json()["todo"]["node_name"] == "方案论证"

    cleared_project = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"project_id": None}
    )
    assert cleared_project.status_code == 200, cleared_project.text
    cleared = cleared_project.json()["todo"]
    assert cleared["project_id"] is None
    assert cleared["project_no"] is None
    assert cleared["project_name"] is None
    assert cleared["project_model"] is None
    assert cleared["node_no"] is None
    assert cleared["node_name"] is None

    cleared_time = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"due_time": None}
    )
    assert cleared_time.status_code == 200, cleared_time.text
    assert cleared_time.json()["todo"]["due_date"] == "2026-12-21"
    assert cleared_time.json()["todo"]["due_time"] is None
    cleared_date = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"due_date": None}
    )
    assert cleared_date.status_code == 200, cleared_date.text
    assert cleared_date.json()["todo"]["due_date"] is None

    deleted = ready_client.delete(f"/api/workbench/todos/{todo_id}")
    assert deleted.status_code == 200
    assert deleted.json() == {"ok": True}
    missing = ready_client.delete(f"/api/workbench/todos/{todo_id}")
    assert missing.status_code == 404
    assert missing.json() == {"detail": "todo_not_found"}
    missing_patch = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"title": "不存在"}
    )
    assert missing_patch.status_code == 404
    assert missing_patch.json() == {"detail": "todo_not_found"}

    engine, db = _open(settings)
    try:
        assert db.get(PersonalTodo, todo_id) is None
        assert db.scalars(select(PersonalTodo)).all() != []
    finally:
        db.close()
        engine.dispose()


def test_todo_validation_and_reference_errors(settings, ready_client):
    project_id = _create_project(ready_client, "VAL-1")
    other_project_id = _create_project(ready_client, "VAL-2")

    bad_posts = [
        {},
        {"title": ""},
        {"title": "   "},
        {"title": "x" * 256},
        {"title": None},
        {"title": 123},
        {"title": "ok", "due_time": "09:00"},
        {"title": "ok", "due_date": "2026-12-20", "due_time": "9:00"},
        {"title": "ok", "due_date": "2026-12-20", "due_time": "24:00"},
        {"title": "ok", "due_date": "2026-12-20", "due_time": "12:60"},
        {"title": "ok", "due_date": "2026-12-20", "due_time": "12:00:00"},
        {"title": "ok", "due_date": "2026-12-20", "due_time": ""},
        {"title": "ok", "due_date": "bad"},
        {"title": "ok", "node_no": 1},
        {"title": "ok", "note": "备注"},
        {"title": "ok", "project_id": "abc"},
    ]
    for body in bad_posts:
        resp = ready_client.post("/api/workbench/todos", json=body)
        assert resp.status_code == 422, (body, resp.text)

    for due_time in ("00:00", "23:59"):
        ok = ready_client.post(
            "/api/workbench/todos",
            json={"title": "边界时间", "due_date": "2026-12-20", "due_time": due_time},
        )
        assert ok.status_code == 201, ok.text

    missing_project = ready_client.post(
        "/api/workbench/todos", json={"title": "x", "project_id": 99999}
    )
    assert missing_project.status_code == 404
    assert missing_project.json() == {"detail": "project_not_found"}
    missing_node = ready_client.post(
        "/api/workbench/todos",
        json={"title": "x", "project_id": project_id, "node_no": 999},
    )
    assert missing_node.status_code == 404
    assert missing_node.json() == {"detail": "node_not_found"}

    created = ready_client.post("/api/workbench/todos", json={"title": "基础待办"})
    assert created.status_code == 201, created.text
    todo_id = created.json()["todo"]["id"]

    bad_patches = [
        {"title": None},
        {"title": ""},
        {"title": "   "},
        {"title": "x" * 256},
        {"completed": None},
        {"completed": "not-a-bool"},
        {"due_date": "bad"},
        {"due_time": "25:00"},
        {"note": "备注"},
    ]
    for body in bad_patches:
        resp = ready_client.patch(f"/api/workbench/todos/{todo_id}", json=body)
        assert resp.status_code == 422, (body, resp.text)

    no_date_time = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"due_time": "09:00"}
    )
    assert no_date_time.status_code == 422
    assert no_date_time.json() == {"detail": "due_time_requires_due_date"}
    no_project_node = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"node_no": 1}
    )
    assert no_project_node.status_code == 422
    assert no_project_node.json() == {"detail": "node_requires_project"}
    missing_patch_project = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"project_id": 99999}
    )
    assert missing_patch_project.status_code == 404
    assert missing_patch_project.json() == {"detail": "project_not_found"}
    missing_patch_node = ready_client.patch(
        f"/api/workbench/todos/{todo_id}",
        json={"project_id": project_id, "node_no": 999},
    )
    assert missing_patch_node.status_code == 404
    assert missing_patch_node.json() == {"detail": "node_not_found"}

    dated = ready_client.patch(
        f"/api/workbench/todos/{todo_id}",
        json={"due_date": "2026-12-20", "due_time": "10:00"},
    )
    assert dated.status_code == 200, dated.text
    clear_date = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"due_date": None}
    )
    assert clear_date.status_code == 422
    assert clear_date.json() == {"detail": "due_time_requires_due_date"}
    clear_both = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"due_date": None, "due_time": None}
    )
    assert clear_both.status_code == 200, clear_both.text

    linked = ready_client.patch(
        f"/api/workbench/todos/{todo_id}",
        json={"project_id": project_id, "node_no": 1},
    )
    assert linked.status_code == 200, linked.text
    switched = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"project_id": other_project_id}
    )
    assert switched.status_code == 200, switched.text
    assert switched.json()["todo"]["project_id"] == other_project_id
    assert switched.json()["todo"]["node_no"] is None

    for method in ("patch", "delete"):
        if method == "patch":
            resp = ready_client.patch(
                "/api/workbench/todos/99999", json={"title": "不存在"}
            )
        else:
            resp = ready_client.delete("/api/workbench/todos/99999")
        assert resp.status_code == 404
        assert resp.json() == {"detail": "todo_not_found"}


def test_workbench_today_aggregation_order_counts_and_running_filter(settings):
    alice_id = _add_account(settings, "alice")
    other_id = _add_account(settings, "other")

    p_run, _ = _add_project(
        settings,
        "P-RUN",
        name="在跑项目",
        model="M-RUN",
        status="进行中",
        owner_account_id=alice_id,
        plan_finish_date=TODAY,
        next_follow_up=TODAY,
        nodes=[
            {"node_no": 1, "status": "未开始", "plan_date": TODAY},
            {"node_no": 2, "status": "进行中", "plan_date": TODAY},
            {"node_no": 3, "status": "已完成", "plan_date": TODAY},
            {"node_no": 4, "status": "不适用", "plan_date": TODAY},
            {"node_no": 5, "status": "未开始", "plan_date": TODAY - timedelta(days=3)},
            {"node_no": 6, "status": "未开始", "plan_date": None},
        ],
    )
    p_pause, _ = _add_project(
        settings,
        "P-PAUSE",
        name="暂停项目",
        model="M-PAUSE",
        status="暂停中",
        owner_account_id=other_id,
        plan_finish_date=TODAY,
        next_follow_up=None,
        nodes=[
            {"node_no": 1, "status": "未开始", "plan_date": TODAY},
            {"node_no": 2, "status": "已完成", "plan_date": TODAY},
        ],
    )
    p_later, _ = _add_project(
        settings,
        "P-LATER",
        name="后续项目",
        status="后续工作",
        owner_account_id=alice_id,
        plan_finish_date=TODAY,
        next_follow_up=TODAY,
        nodes=[{"node_no": 1, "status": "未开始", "plan_date": TODAY}],
    )
    _add_project(
        settings,
        "P-DONE",
        status="已完成",
        owner_account_id=alice_id,
        plan_finish_date=TODAY,
        next_follow_up=TODAY,
        nodes=[{"node_no": 1, "status": "未开始", "plan_date": TODAY}],
    )
    _add_project(
        settings,
        "P-STOP",
        status="停止",
        owner_account_id=alice_id,
        plan_finish_date=TODAY,
        next_follow_up=TODAY,
        nodes=[{"node_no": 1, "status": "未开始", "plan_date": TODAY}],
    )
    _add_project(
        settings,
        "P-HIDDEN",
        status="进行中",
        owner_account_id=other_id,
        plan_finish_date=TODAY,
        next_follow_up=TODAY,
        nodes=[{"node_no": 1, "status": "未开始", "plan_date": TODAY}],
    )
    p_other_archived, _ = _add_project(
        settings,
        "P-OTHER",
        name="别人项目",
        model="M-OTHER",
        status="后续工作",
        owner_account_id=other_id,
        plan_finish_date=TODAY,
        next_follow_up=TODAY,
        nodes=[{"node_no": 1, "status": "未开始", "plan_date": TODAY}],
    )

    _add_follow(settings, alice_id, p_run)
    _add_follow(settings, alice_id, p_pause)
    _add_follow(settings, alice_id, p_later)

    t1 = _add_todo(
        settings,
        alice_id,
        "今天全天开放",
        due_date=TODAY,
        project_id=p_other_archived,
        node_no=1,
    )
    t2 = _add_todo(
        settings,
        alice_id,
        "今天全天已完成",
        due_date=TODAY,
        completed_at=datetime(2026, 12, 20, 1, 0, 0),
    )
    t3 = _add_todo(
        settings, alice_id, "今天09点", due_date=TODAY, due_time="09:00"
    )
    t4 = _add_todo(
        settings, alice_id, "今天08点A", due_date=TODAY, due_time="08:00"
    )
    t5 = _add_todo(
        settings, alice_id, "今天08点B", due_date=TODAY, due_time="08:00"
    )
    t6 = _add_todo(
        settings, alice_id, "逾期未完成", due_date=TODAY - timedelta(days=2)
    )
    t7 = _add_todo(
        settings, alice_id, "未来未完成", due_date=TODAY + timedelta(days=1)
    )
    t8 = _add_todo(settings, alice_id, "无截止未完成")
    t9 = _add_todo(
        settings,
        alice_id,
        "昨天已完成",
        due_date=TODAY - timedelta(days=1),
        completed_at=datetime(2026, 12, 19, 3, 0, 0),
    )
    other_today = _add_todo(settings, other_id, "别人的今天", due_date=TODAY)

    data = _workbench(settings, alice_id)

    assert data["today"] == "2026-12-20"
    assert set(data) == {
        "today",
        "counts",
        "today_items",
        "overdue_items",
        "todos",
        "followed_projects",
    }
    assert data["counts"] == {
        "today": 10,
        "todos": 3,
        "followed_projects": 3,
        "overdue": 2,
    }

    items = data["today_items"]
    assert [item["key"] for item in items] == [
        f"todo-{t1}",
        f"todo-{t2}",
        f"project-{p_run}",
        f"project-{p_pause}",
        f"node-{p_run}-1",
        f"node-{p_run}-2",
        f"node-{p_pause}-1",
        f"todo-{t4}",
        f"todo-{t5}",
        f"todo-{t3}",
    ]
    assert [item["kind"] for item in items] == [
        "todo",
        "todo",
        "project_follow",
        "project_follow",
        "node",
        "node",
        "node",
        "todo",
        "todo",
        "todo",
    ]
    assert other_today not in {item.get("todo_id") for item in items}

    untimed_open = items[0]
    assert set(untimed_open) == TODAY_TODO_KEYS
    assert untimed_open == {
        "kind": "todo",
        "key": f"todo-{t1}",
        "todo_id": t1,
        "time": None,
        "title": "今天全天开放",
        "project_id": p_other_archived,
        "project_no": "P-OTHER",
        "project_name": "别人项目",
        "project_model": "M-OTHER",
        "node_no": 1,
        "node_name": "PRD/MRD",
        "completed": False,
    }
    untimed_done = items[1]
    assert set(untimed_done) == TODAY_TODO_KEYS
    assert untimed_done["completed"] is True
    assert untimed_done["time"] is None
    assert untimed_done["title"] == "今天全天已完成"

    follow_run = items[2]
    assert set(follow_run) == PROJECT_FOLLOW_KEYS
    assert follow_run == {
        "kind": "project_follow",
        "key": f"project-{p_run}",
        "project_id": p_run,
        "project_no": "P-RUN",
        "project_name": "在跑项目",
        "project_model": "M-RUN",
        "next_follow_up": "2026-12-20",
        "plan_finish_date": "2026-12-20",
    }
    follow_pause = items[3]
    assert follow_pause["project_id"] == p_pause
    assert follow_pause["next_follow_up"] is None
    assert follow_pause["plan_finish_date"] == "2026-12-20"

    node_items = items[4:7]
    for node_item in node_items:
        assert set(node_item) == NODE_ITEM_KEYS
    assert node_items[0] == {
        "kind": "node",
        "key": f"node-{p_run}-1",
        "project_id": p_run,
        "project_no": "P-RUN",
        "project_name": "在跑项目",
        "project_model": "M-RUN",
        "node_no": 1,
        "node_name": "PRD/MRD",
        "phase": "立项",
        "status": "未开始",
    }
    assert node_items[1]["node_no"] == 2
    assert node_items[1]["node_name"] == "方案论证"
    assert node_items[1]["status"] == "进行中"
    assert node_items[2]["project_id"] == p_pause
    assert node_items[2]["node_no"] == 1

    assert [items[i]["time"] for i in (7, 8, 9)] == ["08:00", "08:00", "09:00"]
    assert [items[i]["todo_id"] for i in (7, 8, 9)] == [t4, t5, t3]
    for timed in items[7:]:
        assert set(timed) == TODAY_TODO_KEYS

    item_keys = {item["key"] for item in items}
    assert f"project-{p_later}" not in item_keys
    assert all(f"project-{pid}" not in item_keys for pid in (4, 5, 6, p_other_archived))
    assert all(
        not key.startswith(f"node-{pid}-")
        for key in item_keys
        for pid in (p_later, 4, 5, 6, p_other_archived)
    )
    assert f"node-{p_pause}-2" not in item_keys
    assert f"node-{p_run}-3" not in item_keys
    assert f"node-{p_run}-4" not in item_keys
    assert f"node-{p_run}-5" not in item_keys
    assert f"node-{p_run}-6" not in item_keys

    todos = data["todos"]
    for todo in todos:
        assert set(todo) == TODO_KEYS
    assert [todo["id"] for todo in todos] == [t6, t4, t5, t3, t1, t7, t8, t2, t9]
    by_id = {todo["id"]: todo for todo in todos}
    assert by_id[t1]["project_no"] == "P-OTHER"
    assert by_id[t1]["node_name"] == "PRD/MRD"
    assert by_id[t2]["completed"] is True
    assert by_id[t2]["completed_at"] == "2026-12-20T01:00:00"
    assert by_id[t9]["completed"] is True
    assert by_id[t9]["due_date"] == "2026-12-19"
    assert by_id[t8]["due_date"] is None
    assert by_id[t8]["due_time"] is None
    assert other_today not in by_id

    followed = data["followed_projects"]
    assert [row["id"] for row in followed] == [p_run, p_pause, p_later]
    assert [row["status"] for row in followed] == ["进行中", "暂停中", "后续工作"]
    for row in followed:
        assert row["pinned"] is False
        assert "id" in row and "progress_pct" in row and "pinned" in row


def test_follows_api_idempotent_pin_sort_and_project_delete(app, settings, ready_client):
    p1 = _create_project(ready_client, "F-1", name="关注一")
    p2 = _create_project(
        ready_client, "F-2", name="关注二", plan_finish_date="2026-12-25"
    )
    p3 = _create_project(
        ready_client, "F-3", name="关注三", plan_finish_date="2026-12-22"
    )
    p4 = _create_project(
        ready_client, "F-4", name="关注四", plan_finish_date="2026-12-21"
    )

    assert ready_client.get("/api/workbench/follows").json() == {"items": []}

    missing = ready_client.put("/api/workbench/follows/99999")
    assert missing.status_code == 404
    assert missing.json() == {"detail": "project_not_found"}
    missing_delete = ready_client.delete("/api/workbench/follows/99999")
    assert missing_delete.status_code == 200
    assert missing_delete.json() == {
        "project_id": 99999,
        "followed": False,
        "pinned": False,
    }

    first = ready_client.put(f"/api/workbench/follows/{p1}")
    assert first.status_code == 200
    assert first.json() == {"project_id": p1, "followed": True, "pinned": False}
    repeat = ready_client.put(f"/api/workbench/follows/{p1}")
    assert repeat.status_code == 200
    assert repeat.json() == {"project_id": p1, "followed": True, "pinned": False}
    assert ready_client.get("/api/workbench/follows").json() == {
        "items": [{"project_id": p1, "pinned": False}]
    }

    wrong_body = ready_client.patch(
        f"/api/workbench/follows/{p1}", json={"pinned": "x"}
    )
    assert wrong_body.status_code == 422
    missing_field = ready_client.patch(f"/api/workbench/follows/{p1}", json={})
    assert missing_field.status_code == 422
    extra_field = ready_client.patch(
        f"/api/workbench/follows/{p1}", json={"pinned": True, "extra": 1}
    )
    assert extra_field.status_code == 422

    pinned = ready_client.patch(
        f"/api/workbench/follows/{p1}", json={"pinned": True}
    )
    assert pinned.status_code == 200
    assert pinned.json() == {"project_id": p1, "followed": True, "pinned": True}
    repeat_put = ready_client.put(f"/api/workbench/follows/{p1}")
    assert repeat_put.json() == {"project_id": p1, "followed": True, "pinned": True}

    not_followed = ready_client.patch(
        f"/api/workbench/follows/{p2}", json={"pinned": True}
    )
    assert not_followed.status_code == 404
    assert not_followed.json() == {"detail": "follow_not_found"}
    missing_pin = ready_client.patch(
        "/api/workbench/follows/99999", json={"pinned": True}
    )
    assert missing_pin.status_code == 404
    assert missing_pin.json() == {"detail": "follow_not_found"}

    assert ready_client.put(f"/api/workbench/follows/{p2}").status_code == 200
    assert ready_client.put(f"/api/workbench/follows/{p3}").status_code == 200
    assert ready_client.put(f"/api/workbench/follows/{p4}").status_code == 200
    assert ready_client.patch(
        f"/api/workbench/follows/{p2}", json={"pinned": True}
    ).status_code == 200
    assert ready_client.patch(
        f"/api/workbench/follows/{p3}", json={"pinned": True}
    ).status_code == 200
    assert ready_client.get("/api/workbench/follows").json() == {
        "items": [
            {"project_id": p1, "pinned": True},
            {"project_id": p2, "pinned": True},
            {"project_id": p3, "pinned": True},
            {"project_id": p4, "pinned": False},
        ]
    }

    followed = ready_client.get("/api/workbench").json()["followed_projects"]
    assert [row["id"] for row in followed] == [p1, p3, p2, p4]
    assert [row["pinned"] for row in followed] == [True, True, True, False]
    assert len({row["id"] for row in followed}) == 4
    assert followed[0]["plan_finish_date"] == "2026-12-20"

    unpinned = ready_client.patch(
        f"/api/workbench/follows/{p1}", json={"pinned": False}
    )
    assert unpinned.json() == {"project_id": p1, "followed": True, "pinned": False}
    followed = ready_client.get("/api/workbench").json()["followed_projects"]
    assert [row["id"] for row in followed] == [p3, p2, p1, p4]

    deleted = ready_client.delete(f"/api/workbench/follows/{p1}")
    assert deleted.status_code == 200
    assert deleted.json() == {"project_id": p1, "followed": False, "pinned": False}
    again_deleted = ready_client.delete(f"/api/workbench/follows/{p1}")
    assert again_deleted.json() == {
        "project_id": p1,
        "followed": False,
        "pinned": False,
    }
    assert ready_client.get("/api/workbench/follows").json() == {
        "items": [
            {"project_id": p2, "pinned": True},
            {"project_id": p3, "pinned": True},
            {"project_id": p4, "pinned": False},
        ]
    }

    p5 = _create_project(ready_client, "F-5", name="将被删除", plan_finish_date="2026-12-20")
    assert ready_client.put(f"/api/workbench/follows/{p5}").status_code == 200
    linked = ready_client.post(
        "/api/workbench/todos",
        json={
            "title": "挂项目待办",
            "due_date": "2026-12-20",
            "project_id": p5,
            "node_no": 1,
        },
    )
    assert linked.status_code == 201, linked.text
    linked_id = linked.json()["todo"]["id"]
    removal = ready_client.delete(f"/api/projects/{p5}")
    assert removal.status_code == 200, removal.text

    overview = ready_client.get("/api/workbench").json()
    assert p5 not in [row["id"] for row in overview["followed_projects"]]
    assert overview["counts"]["followed_projects"] == 3
    todo_row = next(todo for todo in overview["todos"] if todo["id"] == linked_id)
    assert todo_row["project_id"] is None
    assert todo_row["project_no"] is None
    assert todo_row["project_name"] is None
    assert todo_row["project_model"] is None
    assert todo_row["node_no"] is None
    assert todo_row["node_name"] is None
    assert all(
        row["project_id"] != p5
        for row in ready_client.get("/api/workbench/follows").json()["items"]
    )
    engine, db = _open(settings)
    try:
        rows = db.scalars(
            select(ProjectFollow).where(ProjectFollow.project_id == p5)
        ).all()
        assert rows == []
        todo = db.get(PersonalTodo, linked_id)
        assert todo.project_id is None
        assert todo.node_no is None
    finally:
        db.close()
        engine.dispose()


def test_workbench_privacy_across_members_and_admin_role(app, settings, ready_client):
    alice_client, alice = _make_user(ready_client, app, "alice", "李四", job_role="结构工程师")
    bob_client, bob = _make_user(ready_client, app, "bob", "王五", job_role="品质主管")
    admin_client, admin_account = _make_user(
        ready_client, app, "root2", "二号管理员", role="admin"
    )
    assert admin_account["role"] == "admin"

    project_id = _create_project(
        ready_client, "PRIV-1", name="隐私项目", owner_account_id=bob["id"]
    )
    alice_todo = alice_client.post(
        "/api/workbench/todos",
        json={"title": "alice 私事", "due_date": metrics.today_shanghai().isoformat()},
    )
    assert alice_todo.status_code == 201, alice_todo.text
    alice_todo_id = alice_todo.json()["todo"]["id"]
    assert alice_client.put(f"/api/workbench/follows/{project_id}").status_code == 200
    assert alice_client.patch(
        f"/api/workbench/follows/{project_id}", json={"pinned": True}
    ).status_code == 200

    for client in (bob_client, admin_client):
        wb = client.get("/api/workbench")
        assert wb.status_code == 200
        body = wb.json()
        assert body["today"] == metrics.today_shanghai().isoformat()
        assert body["today_items"] == []
        assert body["todos"] == []
        assert body["followed_projects"] == []
        assert body["counts"] == {
            "today": 0,
            "todos": 0,
            "followed_projects": 0,
            "overdue": 0,
        }
        assert body["overdue_items"] == []
        assert client.get("/api/workbench/follows").json() == {"items": []}
        assert client.patch(
            f"/api/workbench/todos/{alice_todo_id}", json={"title": "越权"}
        ).status_code == 404
        assert client.patch(
            f"/api/workbench/todos/{alice_todo_id}", json={"title": "越权"}
        ).json() == {"detail": "todo_not_found"}
        assert client.delete(f"/api/workbench/todos/{alice_todo_id}").status_code == 404
        assert client.delete(f"/api/workbench/todos/{alice_todo_id}").json() == {
            "detail": "todo_not_found"
        }
        assert client.patch(
            f"/api/workbench/follows/{project_id}", json={"pinned": False}
        ).status_code == 404
        assert client.patch(
            f"/api/workbench/follows/{project_id}", json={"pinned": False}
        ).json() == {"detail": "follow_not_found"}

    bob_follow = bob_client.put(f"/api/workbench/follows/{project_id}")
    assert bob_follow.status_code == 200
    assert bob_follow.json() == {
        "project_id": project_id,
        "followed": True,
        "pinned": False,
    }
    alice_list = alice_client.get("/api/workbench/follows").json()["items"]
    assert alice_list == [{"project_id": project_id, "pinned": True}]
    bob_pin = bob_client.patch(
        f"/api/workbench/follows/{project_id}", json={"pinned": True}
    )
    assert bob_pin.json() == {"project_id": project_id, "followed": True, "pinned": True}
    assert alice_client.get("/api/workbench/follows").json()["items"] == [
        {"project_id": project_id, "pinned": True}
    ]
    assert alice_client.patch(
        f"/api/workbench/follows/{project_id}", json={"pinned": False}
    ).status_code == 200
    assert alice_client.get("/api/workbench/follows").json()["items"] == [
        {"project_id": project_id, "pinned": False}
    ]
    assert bob_client.get("/api/workbench/follows").json()["items"] == [
        {"project_id": project_id, "pinned": True}
    ]

    bob_deleted = bob_client.delete(f"/api/workbench/follows/{project_id}")
    assert bob_deleted.json() == {
        "project_id": project_id,
        "followed": False,
        "pinned": False,
    }
    assert alice_client.get("/api/workbench/follows").json()["items"] == [
        {"project_id": project_id, "pinned": False}
    ]
    engine, db = _open(settings)
    try:
        follows = db.scalars(
            select(ProjectFollow).where(ProjectFollow.project_id == project_id)
        ).all()
        assert [(row.account_id, row.pinned) for row in follows] == [(alice["id"], False)]
    finally:
        db.close()
        engine.dispose()

    assert ready_client.patch(
        f"/api/accounts/{alice['id']}", json={"is_active": False}
    ).status_code == 200
    assert ready_client.patch(
        f"/api/accounts/{alice['id']}", json={"is_active": True}
    ).status_code == 200
    new_device = TestClient(app)
    assert _login(new_device, "alice", "Member-Pass-123").status_code == 200
    restored = new_device.get("/api/workbench").json()
    assert [todo["id"] for todo in restored["todos"]] == [alice_todo_id]
    assert [row["id"] for row in restored["followed_projects"]] == [project_id]
    assert restored["counts"] == {
        "today": 1,
        "todos": 0,
        "followed_projects": 1,
        "overdue": 0,
    }
    assert new_device.get("/api/workbench/follows").json()["items"] == [
        {"project_id": project_id, "pinned": False}
    ]


def test_make_member_helper_still_works(app, ready_client):
    member, account = _make_member(ready_client, app, "carol", "赵六", "结构工程师")
    assert member.get("/api/workbench").status_code == 200
    assert account["role"] == "member"


def _admin_id(settings):
    engine, db = _open(settings)
    try:
        return db.scalar(select(Admin.id).where(Admin.username == "admin"))
    finally:
        db.close()
        engine.dispose()


def _run_reminders(settings, today=TODAY):
    engine, db = _open(settings)
    try:
        return reminder_service.run_reminders(db, today=today)
    finally:
        db.close()
        engine.dispose()


def _model_rows(settings, model):
    engine, db = _open(settings)
    try:
        columns = list(model.__table__.columns)
        return [
            tuple(getattr(row, column.name) for column in columns)
            for row in db.scalars(select(model).order_by(model.id)).all()
        ]
    finally:
        db.close()
        engine.dispose()


def _audit_counts(settings):
    return {
        "status_logs": len(_model_rows(settings, StatusLog)),
        "node_change_logs": len(_model_rows(settings, NodeChangeLog)),
        "account_logs": len(_model_rows(settings, AccountLog)),
    }


def _table_counts(settings):
    conn = sqlite3.connect(settings.tracker_db_path)
    try:
        tables = [
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' "
                "AND name NOT LIKE 'sqlite_%' AND name != 'alembic_version'"
            ).fetchall()
        ]
        return {
            table: conn.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
            for table in tables
        }
    finally:
        conn.close()


def _rows(settings, table):
    conn = sqlite3.connect(settings.tracker_db_path)
    try:
        return conn.execute(f'SELECT * FROM "{table}" ORDER BY 1').fetchall()
    finally:
        conn.close()


def test_today_items_boundary_triggers_and_dedupe(settings):
    alice_id = _add_account(settings, "alice")
    other_id = _add_account(settings, "other")
    p_a, _ = _add_project(
        settings,
        "D-1",
        status="进行中",
        owner_account_id=alice_id,
        plan_finish_date=TODAY + timedelta(days=10),
        next_follow_up=TODAY,
        nodes=[{"node_no": 1, "status": "未开始", "plan_date": TODAY}],
    )
    _add_follow(settings, alice_id, p_a)
    p_b, _ = _add_project(
        settings,
        "D-2",
        status="暂停中",
        owner_account_id=other_id,
        plan_finish_date=TODAY + timedelta(days=5),
        next_follow_up=TODAY,
        nodes=[{"node_no": 1, "status": "未开始", "plan_date": TODAY + timedelta(days=1)}],
    )
    _add_follow(settings, alice_id, p_b)
    p_c, _ = _add_project(
        settings,
        "D-3",
        status="进行中",
        owner_account_id=other_id,
        plan_finish_date=TODAY,
        next_follow_up=TODAY + timedelta(days=1),
        nodes=[{"node_no": 1, "status": "未开始", "plan_date": TODAY + timedelta(days=1)}],
    )
    _add_follow(settings, alice_id, p_c)
    p_d, _ = _add_project(
        settings,
        "D-4",
        status="后续工作",
        owner_account_id=alice_id,
        plan_finish_date=TODAY,
        next_follow_up=TODAY,
        nodes=[{"node_no": 1, "status": "未开始", "plan_date": TODAY}],
    )
    p_e, _ = _add_project(
        settings,
        "D-5",
        status="进行中",
        owner_account_id=alice_id,
        plan_finish_date=TODAY + timedelta(days=10),
        next_follow_up=TODAY + timedelta(days=2),
        nodes=[{"node_no": 1, "status": "未开始", "plan_date": TODAY}],
    )
    t_linked = _add_todo(
        settings,
        alice_id,
        "挂后续项目今日待办",
        due_date=TODAY,
        project_id=p_d,
        node_no=1,
    )

    data = _workbench(settings, alice_id)
    assert [item["key"] for item in data["today_items"]] == [
        f"todo-{t_linked}",
        f"project-{p_a}",
        f"project-{p_b}",
        f"project-{p_c}",
        f"node-{p_a}-1",
        f"node-{p_e}-1",
    ]
    assert len({item["key"] for item in data["today_items"]}) == 6
    assert data["counts"] == {
        "today": 6,
        "todos": 0,
        "followed_projects": 3,
        "overdue": 0,
    }
    assert [row["id"] for row in data["followed_projects"]] == [p_c, p_b, p_a]
    todo_item = data["today_items"][0]
    assert todo_item["project_id"] == p_d
    assert todo_item["project_no"] == "D-4"
    assert todo_item["node_name"] == "PRD/MRD"


def test_workbench_operations_are_side_effect_isolated(settings, ready_client):
    admin_id = _admin_id(settings)
    engine, db = _open(settings)
    try:
        db.add(
            ReminderSetting(
                account_id=admin_id,
                advance_days=7,
                in_app_enabled=True,
                updated_at=datetime(2026, 12, 1, 0, 0, 0),
            )
        )
        db.commit()
    finally:
        db.close()
        engine.dispose()

    project_id, _ = _add_project(
        settings,
        "ISO-1",
        name="隔离项目",
        status="进行中",
        owner_account_id=admin_id,
        plan_finish_date=TODAY,
        next_follow_up=TODAY,
        nodes=[
            {
                "node_no": 1,
                "status": "进行中",
                "plan_date": TODAY,
                "owner_account_id": admin_id,
            }
        ],
    )
    baseline_run = _run_reminders(settings)
    assert baseline_run == {
        "date": "2026-12-20",
        "created": 1,
        "existing": 0,
        "invalidated": 0,
        "fill_actual_created": 0,
        "fill_actual_ding_sent": 0,
        "fill_actual_ding_failed": 0,
    }

    reminders_before = _model_rows(settings, Reminder)
    reminder_settings_before = _model_rows(settings, ReminderSetting)
    audit_before = _audit_counts(settings)
    project_rows_before = _rows(settings, "projects")
    node_rows_before = _rows(settings, "project_nodes")
    summary_before = ready_client.get("/api/report/summary")
    assert summary_before.status_code == 200
    summary_payload_before = summary_before.json()
    csv_before = ready_client.get("/api/report/export", params={"format": "csv"})
    assert csv_before.status_code == 200
    csv_bytes_before = csv_before.content

    assert ready_client.put(f"/api/workbench/follows/{project_id}").status_code == 200
    assert ready_client.patch(
        f"/api/workbench/follows/{project_id}", json={"pinned": True}
    ).status_code == 200
    created = ready_client.post(
        "/api/workbench/todos",
        json={
            "title": "隔离待办",
            "due_date": TODAY.isoformat(),
            "due_time": "10:00",
            "project_id": project_id,
            "node_no": 1,
        },
    )
    assert created.status_code == 201, created.text
    todo_id = created.json()["todo"]["id"]
    assert ready_client.patch(
        f"/api/workbench/todos/{todo_id}",
        json={"title": "改标题", "completed": True},
    ).status_code == 200
    assert ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"completed": False, "due_time": None}
    ).status_code == 200
    assert ready_client.delete(f"/api/workbench/todos/{todo_id}").status_code == 200
    assert ready_client.patch(
        f"/api/workbench/follows/{project_id}", json={"pinned": False}
    ).status_code == 200
    assert ready_client.delete(f"/api/workbench/follows/{project_id}").status_code == 200

    assert _audit_counts(settings) == audit_before
    assert _model_rows(settings, Reminder) == reminders_before
    assert _model_rows(settings, ReminderSetting) == reminder_settings_before
    assert _rows(settings, "projects") == project_rows_before
    assert _rows(settings, "project_nodes") == node_rows_before
    summary_after = ready_client.get("/api/report/summary")
    assert summary_after.status_code == 200
    assert summary_after.json() == summary_payload_before
    csv_after = ready_client.get("/api/report/export", params={"format": "csv"})
    assert csv_after.status_code == 200
    assert csv_after.content == csv_bytes_before
    second_run = _run_reminders(settings)
    assert second_run == {
        "date": "2026-12-20",
        "created": 0,
        "existing": 1,
        "invalidated": 0,
        "fill_actual_created": 0,
        "fill_actual_ding_sent": 0,
        "fill_actual_ding_failed": 0,
    }
    assert _model_rows(settings, Reminder) == reminders_before
    assert _model_rows(settings, ReminderSetting) == reminder_settings_before


def test_readonly_workbench_endpoints_do_not_write(settings, ready_client):
    admin_id = _admin_id(settings)
    project_id = _create_project(
        ready_client, "RO-1", plan_finish_date=TODAY.isoformat()
    )
    assert ready_client.put(f"/api/workbench/follows/{project_id}").status_code == 200
    created = ready_client.post(
        "/api/workbench/todos",
        json={
            "title": "只读待办",
            "due_date": TODAY.isoformat(),
            "project_id": project_id,
            "node_no": 1,
        },
    )
    assert created.status_code == 201, created.text

    counts_before = _table_counts(settings)
    todo_rows_before = _rows(settings, "personal_todos")
    follow_rows_before = _rows(settings, "project_follows")
    project_rows_before = _rows(settings, "projects")
    node_rows_before = _rows(settings, "project_nodes")

    assert ready_client.get("/api/workbench").status_code == 200
    assert ready_client.get("/api/workbench/follows").status_code == 200

    assert _table_counts(settings) == counts_before
    assert _rows(settings, "personal_todos") == todo_rows_before
    assert _rows(settings, "project_follows") == follow_rows_before
    assert _rows(settings, "projects") == project_rows_before
    assert _rows(settings, "project_nodes") == node_rows_before

    engine, db = _open(settings)
    try:
        workbench_service.build_workbench(
            db, admin_id, today=metrics.today_shanghai()
        )
        assert not db.new
        assert not db.dirty
        assert not db.deleted
        db.rollback()
    finally:
        db.close()
        engine.dispose()


def test_overdue_items_sources_boundaries_dedupe_and_sort(settings):
    alice_id = _add_account(settings, "alice")
    other_id = _add_account(settings, "other")
    admin_id = _admin_id(settings)
    p1, _ = _add_project(
        settings,
        "OV-1",
        owner_account_id=alice_id,
        next_follow_up=TODAY - timedelta(days=3),
        nodes=[
            {"node_no": 1, "status": "进行中", "plan_date": TODAY - timedelta(days=3)},
            {"node_no": 2, "status": "未开始", "plan_date": TODAY - timedelta(days=1)},
            {"node_no": 3, "status": "未开始", "plan_date": TODAY},
            {"node_no": 4, "status": "已完成", "plan_date": TODAY - timedelta(days=2)},
            {"node_no": 5, "status": "不适用", "plan_date": TODAY - timedelta(days=2)},
            {"node_no": 6, "status": "未开始", "plan_date": None},
        ],
    )
    _add_follow(settings, alice_id, p1)
    p2, _ = _add_project(
        settings,
        "OV-2",
        status="暂停中",
        owner_account_id=other_id,
        next_follow_up=TODAY - timedelta(days=3),
        nodes=[
            {"node_no": 1, "status": "未开始", "plan_date": TODAY - timedelta(days=3)}
        ],
    )
    _add_follow(settings, alice_id, p2)
    p3, _ = _add_project(
        settings,
        "OV-3",
        owner_account_id=alice_id,
        next_follow_up=TODAY,
        nodes=[
            {"node_no": 1, "status": "未开始", "plan_date": TODAY + timedelta(days=2)}
        ],
    )
    _add_project(
        settings,
        "OV-4",
        status="后续工作",
        owner_account_id=alice_id,
        next_follow_up=TODAY - timedelta(days=2),
        nodes=[
            {"node_no": 1, "status": "未开始", "plan_date": TODAY - timedelta(days=2)}
        ],
    )
    p5, _ = _add_project(
        settings,
        "OV-5",
        status="已完成",
        owner_account_id=other_id,
        next_follow_up=TODAY - timedelta(days=2),
        nodes=[
            {"node_no": 1, "status": "未开始", "plan_date": TODAY - timedelta(days=2)}
        ],
    )
    _add_follow(settings, alice_id, p5)
    _add_project(
        settings,
        "OV-6",
        owner_account_id=other_id,
        next_follow_up=TODAY - timedelta(days=2),
        nodes=[
            {"node_no": 1, "status": "未开始", "plan_date": TODAY - timedelta(days=2)}
        ],
    )
    t5 = _add_todo(
        settings, alice_id, "五天前待办", due_date=TODAY - timedelta(days=5)
    )
    t3 = _add_todo(
        settings, alice_id, "三天前待办", due_date=TODAY - timedelta(days=3)
    )
    t1a = _add_todo(
        settings, alice_id, "一天前待办甲", due_date=TODAY - timedelta(days=1)
    )
    t1b = _add_todo(
        settings, alice_id, "一天前待办乙", due_date=TODAY - timedelta(days=1)
    )
    t_today = _add_todo(settings, alice_id, "今天待办", due_date=TODAY)
    _add_todo(
        settings,
        alice_id,
        "昨天已完成待办",
        due_date=TODAY - timedelta(days=1),
        completed_at=datetime(2026, 12, 19, 3, 0, 0),
    )
    _add_todo(settings, alice_id, "无截止日", due_date=None)
    _add_todo(
        settings, other_id, "别人的逾期待办", due_date=TODAY - timedelta(days=4)
    )

    data = _workbench(settings, alice_id)
    items = data["overdue_items"]
    assert [item["key"] for item in items] == [
        f"todo-{t5}",
        f"node-{p1}-1",
        f"node-{p2}-1",
        f"project-{p1}",
        f"project-{p2}",
        f"todo-{t3}",
        f"node-{p1}-2",
        f"todo-{t1a}",
        f"todo-{t1b}",
    ]
    assert len({item["key"] for item in items}) == 9
    assert data["counts"]["overdue"] == 9

    assert items[0] == {
        "kind": "todo",
        "key": f"todo-{t5}",
        "todo_id": t5,
        "time": None,
        "title": "五天前待办",
        "project_id": None,
        "project_no": None,
        "project_name": None,
        "project_model": None,
        "node_no": None,
        "node_name": None,
        "completed": False,
        "due_date": "2026-12-15",
        "overdue_days": 5,
    }
    node_item = items[1]
    assert node_item["kind"] == "node"
    assert node_item["project_id"] == p1
    assert node_item["project_no"] == "OV-1"
    assert node_item["project_name"] == "项目OV-1"
    assert node_item["project_model"] == "M-1"
    assert node_item["node_no"] == 1
    assert node_item["node_name"] == TEMPLATES[1].name
    assert node_item["phase"] == "立项"
    assert node_item["status"] == "进行中"
    assert node_item["plan_date"] == "2026-12-17"
    assert node_item["overdue_days"] == 3
    follow_item = items[3]
    assert follow_item["kind"] == "project_follow"
    assert follow_item["project_no"] == "OV-1"
    assert follow_item["next_follow_up"] == "2026-12-17"
    assert follow_item["overdue_days"] == 3
    assert items[6]["overdue_days"] == 1

    # 原三块口径不变：今天到期/今天跟进仍在今天的事，逾期待办仍留在我的待办
    assert [item["key"] for item in data["today_items"]] == [
        f"todo-{t_today}",
        f"project-{p3}",
        f"node-{p1}-3",
    ]
    assert {row["id"] for row in data["todos"]} >= {t5, t3, t1a, t1b}
    assert data["counts"]["today"] == 3

    # 管理员也只看到自己的范围
    admin_data = _workbench(settings, admin_id)
    assert admin_data["overdue_items"] == []
    assert admin_data["counts"]["overdue"] == 0


def test_overdue_todo_patch_and_readonly_get(settings, ready_client):
    today = metrics.today_shanghai()
    yesterday = today - timedelta(days=1)
    admin_id = _admin_id(settings)
    project_id, _ = _add_project(
        settings,
        "OV-API",
        owner_account_id=admin_id,
        next_follow_up=yesterday,
        nodes=[{"node_no": 1, "status": "进行中", "plan_date": yesterday}],
    )
    assert ready_client.put(f"/api/workbench/follows/{project_id}").status_code == 200
    created = ready_client.post(
        "/api/workbench/todos",
        json={
            "title": "逾期待办完成",
            "due_date": yesterday.isoformat(),
            "project_id": project_id,
            "node_no": 1,
        },
    )
    assert created.status_code == 201, created.text
    todo_id = created.json()["todo"]["id"]
    todo_key = f"todo-{todo_id}"

    audit_before = _audit_counts(settings)
    tables_before = _table_counts(settings)
    reminders_before = _model_rows(settings, Reminder)
    first = ready_client.get("/api/workbench")
    assert first.status_code == 200, first.text
    body = first.json()
    assert [item["key"] for item in body["overdue_items"]] == [
        f"node-{project_id}-1",
        f"project-{project_id}",
        todo_key,
    ]
    assert body["overdue_items"][2]["project_no"] == "OV-API"
    assert body["overdue_items"][2]["overdue_days"] == 1
    assert body["counts"]["overdue"] == 3
    assert body["counts"]["todos"] == 1
    assert _audit_counts(settings) == audit_before
    assert _table_counts(settings) == tables_before
    assert _model_rows(settings, Reminder) == reminders_before

    patched = ready_client.patch(
        f"/api/workbench/todos/{todo_id}", json={"completed": True}
    )
    assert patched.status_code == 200, patched.text
    after = ready_client.get("/api/workbench").json()
    assert [item["key"] for item in after["overdue_items"]] == [
        f"node-{project_id}-1",
        f"project-{project_id}",
    ]
    assert after["counts"]["overdue"] == 2
    assert after["counts"]["todos"] == 0
    assert next(row for row in after["todos"] if row["id"] == todo_id)["completed"] is True
