import io
import sqlite3

import openpyxl
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.db import create_engine_for
from app.models import Admin, OperationLog, Staff
from tests.test_migrations import _columns, _run_alembic, _tables


def _db(settings):
    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


def _create_account(client, username, display_name, job_role="产品经理", **extra):
    return client.post(
        "/api/accounts",
        json={
            "username": username,
            "display_name": display_name,
            "job_role": job_role,
            **extra,
        },
    )


def _make_member(ready_client, app, username="alice", display_name="Alice", **extra):
    created = _create_account(ready_client, username, display_name, **extra)
    assert created.status_code == 201, created.text
    body = created.json()
    member = TestClient(app)
    login = member.post(
        "/api/auth/login",
        json={"username": username, "password": body["initial_password"]},
    )
    assert login.status_code == 200
    changed = member.post(
        "/api/auth/change-password",
        json={
            "current_password": body["initial_password"],
            "new_password": "Member-Pass-123",
        },
    )
    assert changed.status_code == 200, changed.text
    return member, body["account"]


def _create_staff(client, **payload):
    return client.post("/api/staff", json=payload)


def _xlsx(headers, rows):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(headers)
    for row in rows:
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _upload(client, data, filename="staff.xlsx", url="/api/staff/import"):
    return client.post(
        url,
        files={"file": (filename, data, "application/octet-stream")},
    )


def test_staff_admin_only_permissions(app, settings, ready_client):
    anonymous = TestClient(app)
    assert anonymous.get("/api/staff").status_code == 401
    assert anonymous.get("/api/staff/options").status_code == 401
    assert anonymous.get("/api/staff/import-template").status_code == 401

    created = _create_account(ready_client, "fresh", "新账号")
    assert created.status_code == 201
    pending = TestClient(app)
    login = pending.post(
        "/api/auth/login",
        json={
            "username": "fresh",
            "password": created.json()["initial_password"],
        },
    )
    assert login.status_code == 200
    blocked = pending.get("/api/staff")
    assert blocked.status_code == 403
    assert blocked.json() == {"detail": "password_change_required"}
    assert pending.get("/api/staff/options").status_code == 403

    member, _ = _make_member(ready_client, app, "alice", "Alice")
    for method, url in (
        ("get", "/api/staff"),
        ("post", "/api/staff"),
        ("get", "/api/staff/import-template"),
        ("post", "/api/staff/import/preview"),
        ("post", "/api/staff/import"),
    ):
        resp = getattr(member, method)(url)
        assert resp.status_code == 403, url
        assert resp.json() == {"detail": "admin_required"}, url
    assert member.post("/api/staff/1/account", json={}).status_code == 403
    assert member.post(
        "/api/staff/1/link-account", json={"account_id": 1}
    ).status_code == 403
    assert member.patch("/api/staff/1", json={"name": "x"}).status_code == 403


def test_staff_crud_list_filters_facets_pagination(ready_client):
    one = _create_staff(
        ready_client,
        name=" 张三 ",
        department="硬件研发部",
        job_role="硬件工程师",
        dingtalk_userid="u1",
    )
    assert one.status_code == 201, one.text
    body = one.json()["staff"]
    assert body["name"] == "张三"
    assert body["system_role"] == "硬件开发工程师"
    assert body["job_role"] == "硬件工程师"
    assert body["status"] == "active"
    assert body["dingtalk_userid"] == "u1"
    assert body["account_id"] is None
    assert body["account_username"] is None
    assert set(body) == {
        "id",
        "name",
        "department",
        "job_role",
        "system_role",
        "status",
        "dingtalk_userid",
        "email",
        "account_id",
        "account_username",
        "created_at",
        "updated_at",
    }

    two = _create_staff(
        ready_client,
        name="李四",
        department="软件部",
        job_role="Python开发",
        dingtalk_userid="",
    )
    assert two.status_code == 201, two.text
    assert two.json()["staff"]["system_role"] is None
    assert two.json()["staff"]["dingtalk_userid"] is None

    three = _create_staff(
        ready_client,
        name="王五",
        department="硬件研发部",
        job_role="结构设计工程师",
        status="left",
    )
    assert three.status_code == 201, three.text
    assert three.json()["staff"]["system_role"] == "结构工程师"

    dup = _create_staff(ready_client, name="重复", dingtalk_userid="u1")
    assert dup.status_code == 409
    assert dup.json() == {"detail": "dingtalk_userid_exists"}

    for payload in (
        {"name": "  "},
        {"name": "a" * 65},
        {"name": "x", "department": "d" * 129},
        {"name": "x", "job_role": "r" * 65},
        {"name": "x", "dingtalk_userid": "u" * 65},
        {"name": "x", "status": "unknown"},
        {"name": "x", "extra": 1},
    ):
        resp = _create_staff(ready_client, **payload)
        assert resp.status_code == 422, payload

    listing = ready_client.get("/api/staff").json()
    assert listing["total"] == 3
    assert [item["id"] for item in listing["items"]] == [
        body["id"],
        two.json()["staff"]["id"],
        three.json()["staff"]["id"],
    ]
    assert listing["departments"] == ["硬件研发部", "软件部"]
    assert listing["job_roles"] == ["Python开发", "硬件工程师", "结构设计工程师"]

    searched = ready_client.get("/api/staff", params={"q": "硬件"}).json()
    assert searched["total"] == 2
    assert [item["name"] for item in searched["items"]] == ["张三", "王五"]

    by_dept = ready_client.get(
        "/api/staff", params={"department": "软件部"}
    ).json()
    assert by_dept["total"] == 1
    assert by_dept["items"][0]["name"] == "李四"
    assert by_dept["departments"] == ["硬件研发部", "软件部"]

    by_role = ready_client.get(
        "/api/staff", params={"job_role": "硬件工程师"}
    ).json()
    assert [item["name"] for item in by_role["items"]] == ["张三"]

    by_status = ready_client.get("/api/staff", params={"status": "left"}).json()
    assert [item["name"] for item in by_status["items"]] == ["王五"]
    assert ready_client.get("/api/staff", params={"status": "bad"}).status_code == 422

    paged = ready_client.get(
        "/api/staff", params={"page": 2, "page_size": 2}
    ).json()
    assert paged["total"] == 3
    assert paged["page"] == 2
    assert paged["page_size"] == 2
    assert [item["name"] for item in paged["items"]] == ["王五"]
    assert ready_client.get("/api/staff", params={"page_size": 101}).status_code == 422
    assert ready_client.get("/api/staff", params={"page": 0}).status_code == 422

    staff_id = body["id"]
    patched = ready_client.patch(
        f"/api/staff/{staff_id}",
        json={"job_role": "嵌入式工程师", "status": "disabled"},
    )
    assert patched.status_code == 200, patched.text
    updated = patched.json()["staff"]
    assert updated["job_role"] == "嵌入式工程师"
    assert updated["system_role"] == "嵌入式开发工程师"
    assert updated["status"] == "disabled"

    same_role = ready_client.patch(
        f"/api/staff/{staff_id}", json={"job_role": "产品经理"}
    )
    assert same_role.json()["staff"]["system_role"] == "产品经理"
    exact = ready_client.patch(
        f"/api/staff/{staff_id}", json={"job_role": "嵌入式开发工程师"}
    )
    assert exact.json()["staff"]["system_role"] == "嵌入式开发工程师"

    for resp in (
        ready_client.patch(f"/api/staff/{staff_id}", json={}),
        ready_client.patch(f"/api/staff/{staff_id}", json={"name": " "}),
        ready_client.patch(f"/api/staff/{staff_id}", json={"dingtalk_userid": "u2"}),
        ready_client.patch(f"/api/staff/{staff_id}", json={"status": "bad"}),
    ):
        assert resp.status_code == 422, resp.text
    missing = ready_client.patch("/api/staff/99999", json={"name": "x"})
    assert missing.status_code == 404
    assert missing.json() == {"detail": "staff_not_found"}


def test_staff_account_creation_username_and_logs(app, settings, ready_client):
    staff = _create_staff(
        ready_client,
        name="张三",
        department="硬件研发部",
        job_role="硬件开发工程师",
        dingtalk_userid="U-123.ABC!",
    ).json()["staff"]
    assert staff["dingtalk_userid"] == "U-123.ABC!"

    created = ready_client.post(f"/api/staff/{staff['id']}/account", json={})
    assert created.status_code == 201, created.text
    body = created.json()
    account = body["account"]
    assert account["username"] == "u-123.abc"
    assert account["display_name"] == "张三"
    assert account["job_role"] == "硬件开发工程师"
    assert account["role"] == "member"
    assert account["is_active"] is True
    assert account["must_change_password"] is True
    assert account["staff_id"] == staff["id"]
    assert body["initial_password"]
    assert body["staff"]["account_id"] == account["id"]
    assert body["staff"]["account_username"] == "u-123.abc"

    member = TestClient(app)
    login = member.post(
        "/api/auth/login",
        json={"username": "u-123.abc", "password": body["initial_password"]},
    )
    assert login.status_code == 200
    assert login.json()["must_change_password"] is True
    assert member.get("/api/auth/me").status_code == 403

    again = ready_client.post(f"/api/staff/{staff['id']}/account", json={})
    assert again.status_code == 409
    assert again.json() == {"detail": "staff_already_has_account"}
    assert ready_client.post("/api/staff/999/account", json={}).status_code == 404
    assert (
        ready_client.post(
            f"/api/staff/{staff['id']}/account", json={"extra": 1}
        ).status_code
        == 422
    )

    engine, db = _db(settings)
    try:
        row = db.get(Admin, account["id"])
        assert row.staff_id == staff["id"]
        assert row.onboarding_completed is False
        logs = db.scalars(
            select(OperationLog).where(
                OperationLog.module == "账号",
                OperationLog.target_id == account["id"],
            )
        ).all()
        assert [(log.action, log.detail) for log in logs] == [
            ("新增", "人员管理开通")
        ]
    finally:
        db.close()
        engine.dispose()

    _create_account(ready_client, "u2", "占用")
    _create_account(ready_client, "u2-2", "再占用")
    for username in ("u-123.abc", "u-123.abc-2"):
        _create_account(ready_client, username, "占用")
    other = _create_staff(ready_client, name="李四", dingtalk_userid="u2").json()[
        "staff"
    ]
    second = ready_client.post(f"/api/staff/{other['id']}/account", json={})
    assert second.status_code == 201, second.text
    assert second.json()["account"]["username"] == "u2-3"

    no_userid = _create_staff(ready_client, name="王五", job_role="未知岗位").json()[
        "staff"
    ]
    third = ready_client.post(f"/api/staff/{no_userid['id']}/account", json={})
    assert third.status_code == 201, third.text
    assert third.json()["account"]["username"] == f"staff{no_userid['id']}"
    assert third.json()["account"]["job_role"] == "产品经理"


def test_staff_link_account_and_relink(settings, ready_client):
    first_staff = _create_staff(ready_client, name="张三").json()["staff"]
    second_staff = _create_staff(ready_client, name="李四").json()["staff"]
    alice = _create_account(ready_client, "alice", "Alice").json()["account"]
    bob = _create_account(ready_client, "bob", "Bob").json()["account"]

    linked = ready_client.post(
        f"/api/staff/{first_staff['id']}/link-account",
        json={"account_id": alice["id"]},
    )
    assert linked.status_code == 200, linked.text
    assert linked.json()["staff"]["account_id"] == alice["id"]
    assert linked.json()["staff"]["account_username"] == "alice"

    assert ready_client.post(
        "/api/staff/999/link-account", json={"account_id": alice["id"]}
    ).json() == {"detail": "staff_not_found"}
    assert ready_client.post(
        f"/api/staff/{first_staff['id']}/link-account", json={"account_id": 999}
    ).json() == {"detail": "account_not_found"}
    conflict = ready_client.post(
        f"/api/staff/{second_staff['id']}/link-account",
        json={"account_id": alice["id"]},
    )
    assert conflict.status_code == 409
    assert conflict.json() == {"detail": "account_linked_other"}
    assert (
        ready_client.post(
            f"/api/staff/{first_staff['id']}/link-account",
            json={"account_id": alice["id"], "x": 1},
        ).status_code
        == 422
    )

    relinked = ready_client.post(
        f"/api/staff/{first_staff['id']}/link-account",
        json={"account_id": bob["id"]},
    )
    assert relinked.status_code == 200, relinked.text
    assert relinked.json()["staff"]["account_id"] == bob["id"]

    engine, db = _db(settings)
    try:
        old = db.get(Admin, alice["id"])
        new = db.get(Admin, bob["id"])
        assert old.staff_id is None
        assert old.is_active is True
        assert new.staff_id == first_staff["id"]
        assert new.is_active is True
        logs = db.scalars(
            select(OperationLog).where(
                OperationLog.module == "人员",
                OperationLog.target_type == "staff",
                OperationLog.target_id == first_staff["id"],
            )
        ).all()
        assert [
            (log.action, log.field, log.old_value, log.new_value) for log in logs
        ] == [
            ("新增", None, None, None),
            ("编辑", "关联账号", None, "alice Alice"),
            ("编辑", "关联账号", "alice Alice", None),
            ("编辑", "关联账号", None, "bob Bob"),
        ]
    finally:
        db.close()
        engine.dispose()


def test_staff_relink_to_lower_account_id(settings, ready_client):
    staff = _create_staff(ready_client, name="张三").json()["staff"]
    low = _create_account(ready_client, "low", "Low").json()["account"]
    high = _create_account(ready_client, "high", "High").json()["account"]
    assert low["id"] < high["id"]

    linked = ready_client.post(
        f"/api/staff/{staff['id']}/link-account",
        json={"account_id": high["id"]},
    )
    assert linked.status_code == 200, linked.text

    relinked = ready_client.post(
        f"/api/staff/{staff['id']}/link-account",
        json={"account_id": low["id"]},
    )
    assert relinked.status_code == 200, relinked.text
    assert relinked.json()["staff"]["account_id"] == low["id"]

    engine, db = _db(settings)
    try:
        old = db.get(Admin, high["id"])
        new = db.get(Admin, low["id"])
        assert old.staff_id is None
        assert old.is_active is True
        assert new.staff_id == staff["id"]
        assert new.is_active is True
    finally:
        db.close()
        engine.dispose()


def test_staff_options_active_only_and_member_readable(app, ready_client):
    active = _create_staff(ready_client, name="张三", job_role="产品经理").json()[
        "staff"
    ]
    _create_staff(ready_client, name="李四", status="left")
    _create_staff(ready_client, name="王五", status="disabled")
    account = ready_client.post(
        f"/api/staff/{active['id']}/account", json={}
    ).json()["account"]

    member, _ = _make_member(ready_client, app, "alice", "Alice")
    resp = member.get("/api/staff/options")
    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "items": [
            {
                "id": active["id"],
                "name": "张三",
                "job_role": "产品经理",
                "system_role": "产品经理",
                "department": "",
                "account_id": account["id"],
            }
        ]
    }


def test_staff_import_template_download(app, ready_client):
    member, _ = _make_member(ready_client, app, "alice", "Alice")
    assert member.get("/api/staff/import-template").status_code == 403

    resp = ready_client.get("/api/staff/import-template")
    assert resp.status_code == 200
    assert (
        resp.headers["content-disposition"]
        == 'attachment; filename="staff-import-template.xlsx"'
    )
    wb = openpyxl.load_workbook(io.BytesIO(resp.content))
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    assert rows == [("姓名", "部门", "岗位", "在职状态", "钉钉 userid")]


def test_staff_import_xlsx_preview_import_mark_left_and_idempotent(
    settings, ready_client
):
    u1 = _create_staff(
        ready_client,
        name="张三",
        department="硬件研发部",
        job_role="产品经理",
        dingtalk_userid="u1",
    ).json()["staff"]
    u2 = _create_staff(
        ready_client,
        name="老员工",
        department="软件部",
        job_role="产品经理",
        status="disabled",
        dingtalk_userid="u2",
    ).json()["staff"]
    u3 = _create_staff(
        ready_client,
        name="将离职",
        department="生产部",
        job_role="生产经理",
        dingtalk_userid="u3",
    ).json()["staff"]
    manual = _create_staff(
        ready_client, name="手工", department="手工部", job_role="产品经理"
    ).json()["staff"]

    data = _xlsx(
        [" 姓名 ", "部门", "岗位", "在职状态", "钉钉userid", "手机号"],
        [
            ["张三", "硬件研发部", "硬件工程师", "在职", "u1", "13800000000"],
            ["新员工", "软件部", "Python开发", "在职", "u100", "13900000000"],
            ["老员工", "软件部", "产品经理", "离职", "u2", ""],
            ["手工", "手工部", "产品经理", "在职", "u999", ""],
            ["", "软件部", "产品经理", "在职", "u101", ""],
            ["状态未知", "软件部", "产品经理", "试用", "u102", ""],
            ["重复", "软件部", "产品经理", "在职", "u100", ""],
        ],
    )
    expected_invalid = [
        {"row": 6, "reason": "姓名不能为空"},
        {"row": 7, "reason": "在职状态只能为在职或离职"},
        {"row": 8, "reason": "钉钉 userid 重复"},
    ]

    preview = _upload(
        ready_client, data, url="/api/staff/import/preview"
    )
    assert preview.status_code == 200, preview.text
    preview_body = preview.json()
    assert preview_body == {
        "total": 7,
        "to_create": 1,
        "to_update": 2,
        "to_left": 1,
        "invalid": expected_invalid,
    }

    engine, db = _db(settings)
    try:
        assert db.scalar(select(Staff).where(Staff.dingtalk_userid == "u100")) is None
        assert db.get(Staff, u3["id"]).status == "active"
        assert db.get(Staff, manual["id"]).dingtalk_userid is None
    finally:
        db.close()
        engine.dispose()

    imported = _upload(ready_client, data)
    assert imported.status_code == 200, imported.text
    body = imported.json()
    assert body == {
        "created": 1,
        "updated": 2,
        "left": 1,
        "unchanged": 1,
        "total": 7,
        "invalid": expected_invalid,
    }

    engine, db = _db(settings)
    try:
        u1_row = db.get(Staff, u1["id"])
        assert u1_row.job_role == "硬件工程师"
        assert u1_row.system_role == "硬件开发工程师"
        assert u1_row.status == "active"
        created = db.scalar(select(Staff).where(Staff.dingtalk_userid == "u100"))
        assert created is not None
        assert created.name == "新员工"
        assert created.system_role is None
        assert created.status == "active"
        assert db.get(Staff, u2["id"]).status == "disabled"
        assert db.get(Staff, u3["id"]).status == "left"
        manual_row = db.get(Staff, manual["id"])
        assert manual_row.dingtalk_userid == "u999"
        assert manual_row.status == "active"
        assert not hasattr(Staff, "phone")
    finally:
        db.close()
        engine.dispose()

    engine, db = _db(settings)
    try:
        count_before = len(db.scalars(select(Staff)).all())
        left_before = db.get(Staff, u3["id"]).status
    finally:
        db.close()
        engine.dispose()

    second = _upload(ready_client, data)
    assert second.status_code == 200, second.text
    assert second.json() == {
        "created": 0,
        "updated": 0,
        "left": 0,
        "unchanged": 4,
        "total": 7,
        "invalid": expected_invalid,
    }
    engine, db = _db(settings)
    try:
        assert len(db.scalars(select(Staff)).all()) == count_before
        assert db.get(Staff, u3["id"]).status == left_before == "left"

        preview2 = _upload(
            ready_client, data, url="/api/staff/import/preview"
        ).json()
        assert preview2 == {
            "total": 7,
            "to_create": 0,
            "to_update": 0,
            "to_left": 0,
            "invalid": expected_invalid,
        }
    finally:
        db.close()
        engine.dispose()


def test_staff_import_csv_gb18030_and_ambiguous_name_match(ready_client):
    _create_staff(ready_client, name="张三", department="硬件研发部", job_role="产品经理")
    csv_text = (
        "姓名,部门,岗位,在职状态\n"
        "张三,硬件研发部,硬件工程师,在职\n"
        "李四,软件部,嵌入式工程师,在职\n"
    )
    data = csv_text.encode("gb18030")
    preview = _upload(
        ready_client, data, filename="名单.csv", url="/api/staff/import/preview"
    )
    assert preview.status_code == 200, preview.text
    assert preview.json() == {
        "total": 2,
        "to_create": 1,
        "to_update": 1,
        "to_left": 0,
        "invalid": [],
    }
    imported = _upload(ready_client, data, filename="名单.csv")
    assert imported.status_code == 200, imported.text
    assert imported.json() == {
        "created": 1,
        "updated": 1,
        "left": 0,
        "unchanged": 0,
        "total": 2,
        "invalid": [],
    }

    _create_staff(ready_client, name="重名", department="研发部", job_role="产品经理")
    _create_staff(ready_client, name="重名", department="研发部", job_role="产品经理")
    ambiguous = _xlsx(
        ["姓名", "部门", "岗位", "在职状态"],
        [["重名", "研发部", "产品经理", "在职"]],
    )
    no_valid = _upload(ready_client, ambiguous)
    assert no_valid.status_code == 400
    assert no_valid.json() == {"detail": "文件中没有有效数据行"}


def test_staff_import_file_errors(ready_client):
    bad_ext = _upload(ready_client, b"x", filename="staff.txt")
    assert bad_ext.status_code == 400
    assert isinstance(bad_ext.json()["detail"], str)

    bad_xlsx = _upload(ready_client, b"not-xlsx", filename="staff.xlsx")
    assert bad_xlsx.status_code == 400

    missing_header = _xlsx(["姓名", "部门"], [["张三", "硬件部"]])
    resp = _upload(ready_client, missing_header)
    assert resp.status_code == 400
    assert "表头缺少必填列" in resp.json()["detail"]

    empty = _xlsx(["姓名", "部门", "岗位", "在职状态"], [])
    empty_resp = _upload(ready_client, empty)
    assert empty_resp.status_code == 400
    assert empty_resp.json() == {"detail": "文件中没有有效数据行"}

    only_blank = _xlsx(
        ["姓名", "部门", "岗位", "在职状态"], [["", "", "", ""]]
    )
    blank_resp = _upload(ready_client, only_blank)
    assert blank_resp.status_code == 400
    assert blank_resp.json() == {"detail": "文件中没有有效数据行"}


def test_staff_migration_0013_up_down_up_preserves_data(tmp_path):
    db_path = tmp_path / "staff_migration.db"
    assert _run_alembic(db_path, "upgrade", "0012_node_actual_start").returncode == 0
    assert "staff" not in _tables(db_path)
    assert "staff_id" not in _columns(db_path, "admin")

    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "INSERT INTO admin (id, username, password_hash, must_change_password, "
            "onboarding_completed, display_name, job_role, role, is_active, updated_at) "
            "VALUES (1, 'admin', 'hash', 0, 1, '管理员', '产品经理', 'admin', 1, "
            "'2026-12-23 00:00:00')"
        )
        conn.execute(
            "INSERT INTO projects (id, project_no, model, name, owner, owner_role, status, "
            "created_at, updated_at) VALUES (1, 'HW-001', 'SCC-800', '旧项目', '张三', "
            "'产品经理', '进行中', '2026-12-23 00:00:00', '2026-12-23 00:00:00')"
        )
        conn.execute(
            "INSERT INTO project_nodes (id, project_id, node_no, name, owner_role, "
            "owner_name, status) VALUES (1, 1, 1, 'PRD/MRD', '产品经理', '张三', '未开始')"
        )
        conn.commit()
    finally:
        conn.close()

    up = _run_alembic(db_path, "upgrade", "0013_staff_directory")
    assert up.returncode == 0, up.stderr
    assert "staff" in _tables(db_path)
    assert "staff_id" in _columns(db_path, "admin")
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute("SELECT staff_id FROM admin WHERE id = 1").fetchone() == (
            None,
        )
        assert conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM project_nodes").fetchone()[0] == 1
        fks = conn.execute("PRAGMA foreign_key_list(admin)").fetchall()
        staff_fk = next(row for row in fks if row[2] == "staff")
        assert staff_fk[3] == "staff_id"
        assert staff_fk[6] == "SET NULL"
        conn.execute(
            "INSERT INTO staff (id, name, department, job_role, system_role, status, "
            "dingtalk_userid, created_at, updated_at) VALUES (1, '张三', '硬件研发部', "
            "'硬件工程师', '硬件开发工程师', 'active', 'u1', '2026-12-23 00:00:00', "
            "'2026-12-23 00:00:00')"
        )
        conn.execute("UPDATE admin SET staff_id = 1 WHERE id = 1")
        conn.commit()
        schema = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='admin'"
        ).fetchone()[0]
        assert "fk_admin_staff_id" in schema
        assert "uq_admin_staff_id" in schema
    finally:
        conn.close()

    down = _run_alembic(db_path, "downgrade", "0012_node_actual_start")
    assert down.returncode == 0, down.stderr
    assert "staff" not in _tables(db_path)
    assert "staff_id" not in _columns(db_path, "admin")
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute("SELECT COUNT(*) FROM admin").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM project_nodes").fetchone()[0] == 1
    finally:
        conn.close()

    again = _run_alembic(db_path, "upgrade", "0013_staff_directory")
    assert again.returncode == 0, again.stderr
    assert "staff" in _tables(db_path)
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute("SELECT COUNT(*) FROM admin").fetchone()[0] == 1
        assert conn.execute("SELECT staff_id FROM admin WHERE id = 1").fetchone() == (
            None,
        )
        assert conn.execute("SELECT COUNT(*) FROM staff").fetchone()[0] == 0
    finally:
        conn.close()
