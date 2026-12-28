import os
import stat
from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import ensure_attachments_dir
from app.db import create_engine_for, utcnow
from app.models import NodeAttachment, OperationLog, Project, ProjectNode
from app.services import node_notifications
from tests.xlsx_factory import build_workbook

MAX = 50 * 1024 * 1024
TODAY = "2026-12-20"


def _db(settings):
    from sqlalchemy.orm import sessionmaker

    engine = create_engine_for(settings.tracker_db_path)
    return engine, sessionmaker(bind=engine)()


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
        json={"current_password": initial_password, "new_password": "Member-Pass-123"},
    )
    assert changed.status_code == 200, changed.text
    return member, created


def _upload(
    client,
    project_id,
    node_no,
    name="资料.pdf",
    data=b"%PDF-1.4 demo",
    mime="application/pdf",
):
    return client.post(
        f"/api/projects/{project_id}/nodes/{node_no}/attachments",
        files={"file": (name, data, mime)},
    )


def _node(client, project_id, node_no):
    detail = client.get(f"/api/projects/{project_id}").json()
    return next(item for item in detail["nodes"] if item["node_no"] == node_no)


def _attachments_dir(settings):
    return Path(settings.tracker_attachments_dir)


def test_upload_readback_download_headers_and_storage(ready_client, settings, seed_project):
    project_id = seed_project(project_no="ATT-001", model="M-1")
    data = b"%PDF-1.4 demo bytes"
    resp = _upload(
        ready_client, project_id, 7, "设计 图纸（终版）.pdf", data, "application/pdf"
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert set(body) == {"attachment"}
    att = body["attachment"]
    assert set(att) == {"id", "name", "size", "mime", "uploaded_by", "created_at"}
    assert att["name"] == "设计 图纸（终版）.pdf"
    assert att["size"] == len(data)
    assert att["mime"] == "application/pdf"
    assert att["uploaded_by"] == "admin"

    engine, db = _db(settings)
    try:
        row = db.get(NodeAttachment, att["id"])
        assert row is not None
        assert len(row.stored_name) == 32
        int(row.stored_name, 16)
        assert row.original_name == "设计 图纸（终版）.pdf"
    finally:
        db.close()
        engine.dispose()
    files = [p.name for p in _attachments_dir(settings).iterdir()]

    node = _node(ready_client, project_id, 7)
    assert node["attachments"] == [att]
    # update_node 返回值也带 attachments
    patched = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"owner_name": "张三"}
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["attachments"] == [att]

    # pdf 浏览器直接打开：inline + 原文件名 filename* + ASCII 回退 + nosniff
    download = ready_client.get(
        f"/api/projects/{project_id}/nodes/7/attachments/{att['id']}/download"
    )
    assert download.status_code == 200
    assert download.content == data
    assert download.headers["content-type"] == "application/pdf"
    disposition = download.headers["content-disposition"]
    assert disposition.startswith("inline;")
    assert 'filename="attachment%d.pdf"' % att["id"] in disposition
    assert "filename*=UTF-8''" in disposition
    assert "%E8%AE%BE%E8%AE%A1%20%E5%9B%BE%E7%BA%B8" in disposition
    assert download.headers["x-content-type-options"] == "nosniff"

    # 文件落盘用随机存储名，不含原名
    assert row is not None and row.stored_name in files

    # 图片 inline；txt/zip 等 attachment
    png = _upload(ready_client, project_id, 7, "图.png", b"\x89PNG\r\n", "image/png")
    assert png.status_code == 201
    png_dl = ready_client.get(
        f"/api/projects/{project_id}/nodes/7/attachments/{png.json()['attachment']['id']}/download"
    )
    assert png_dl.headers["content-disposition"].startswith("inline;")
    assert png_dl.headers["content-type"] == "image/png"

    txt = _upload(ready_client, project_id, 7, "说明.txt", b"hello", "text/plain")
    assert txt.status_code == 201
    txt_dl = ready_client.get(
        f"/api/projects/{project_id}/nodes/7/attachments/{txt.json()['attachment']['id']}/download"
    )
    assert txt_dl.headers["content-disposition"].startswith("attachment;")
    assert txt_dl.headers["content-type"].startswith("text/plain")
    assert txt_dl.text == "hello"


def test_upload_limits_types_empty_and_filename(ready_client, settings, seed_project):
    project_id = seed_project(project_no="ATT-002", model="M-1")
    for index in range(5):
        resp = _upload(ready_client, project_id, 7, f"f{index}.txt", b"x", "text/plain")
        assert resp.status_code == 201, resp.text
    sixth = _upload(ready_client, project_id, 7, "f6.txt", b"x", "text/plain")
    assert sixth.status_code == 422
    assert sixth.json()["detail"] == "每个节点最多 5 个附件"

    other_project = seed_project(project_no="ATT-002B", model="M-1")
    for name, mime in [
        ("evil.exe", "application/x-msdownload"),
        ("run.bat", "application/octet-stream"),
        ("script.sh", "text/plain"),
        ("fake.pdf", "application/x-msdownload"),
        ("noext", "application/pdf"),
        ("weird.html", "text/html"),
        ("empty.png", ""),
        ("octet.pdf", "application/octet-stream"),
    ]:
        resp = _upload(ready_client, other_project, 7, name, b"data", mime)
        assert resp.status_code == 422, name
        assert resp.json()["detail"] == f"不支持的文件类型：{name}"

    empty = _upload(ready_client, other_project, 7, "空.txt", b"", "text/plain")
    assert empty.status_code == 422
    assert empty.json()["detail"] == "不能上传空文件"
    blank = _upload(ready_client, other_project, 7, "   ", b"x", "text/plain")
    assert blank.status_code == 422
    assert blank.json()["detail"] == "文件名不能为空"

    # 超 50MB 即停并删临时文件
    before_files = sorted(os.listdir(_attachments_dir(settings)))
    big = _upload(
        ready_client, other_project, 7, "big.zip", b"0" * (MAX + 1), "application/zip"
    )
    assert big.status_code == 422
    detail = big.json()["detail"]
    assert detail == "文件不能超过 50MB（当前 50.0 MB）"
    assert sorted(os.listdir(_attachments_dir(settings))) == before_files
    # 50MB 整可以传
    ok = _upload(
        ready_client, other_project, 7, "exact.zip", b"0" * MAX, "application/zip"
    )
    assert ok.status_code == 201, ok.text
    assert ok.json()["attachment"]["size"] == MAX


def test_upload_permissions_and_download_auth(app, ready_client, settings, seed_project):
    member_client, member = _member(ready_client, "alice", "爱丽丝")
    other_client, other = _member(ready_client, "bob", "鲍勃")
    project_id = seed_project(project_no="ATT-003", model="M-1")
    owner_resp = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"owner_account_id": member["id"]}
    )
    assert owner_resp.status_code == 200

    # 负责人成员可上传/删除自己的节点
    own = _upload(member_client, project_id, 7, "a.txt", b"hi", "text/plain")
    assert own.status_code == 201, own.text
    att_id = own.json()["attachment"]["id"]

    # 普通成员对他人节点上传/删除 403
    denied_upload = _upload(other_client, project_id, 7, "b.txt", b"hi", "text/plain")
    assert denied_upload.status_code == 403
    assert denied_upload.json()["detail"] == "forbidden"
    denied_delete = other_client.delete(
        f"/api/projects/{project_id}/nodes/7/attachments/{att_id}"
    )
    assert denied_delete.status_code == 403
    assert denied_delete.json()["detail"] == "forbidden"

    # 登录成员均可下载；未登录 401
    assert other_client.get(
        f"/api/projects/{project_id}/nodes/7/attachments/{att_id}/download"
    ).status_code == 200
    anon = TestClient(app)
    assert (
        anon.get(
            f"/api/projects/{project_id}/nodes/7/attachments/{att_id}/download"
        ).status_code
        == 401
    )
    assert _upload(anon, project_id, 7, "c.txt", b"hi", "text/plain").status_code == 401

    # admin 可删任意节点附件
    deleted = ready_client.delete(
        f"/api/projects/{project_id}/nodes/7/attachments/{att_id}"
    )
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": 1}

    # 项目停止后上传/删除 409
    stopped_id = seed_project(project_no="ATT-003S", model="M-1", status="停止")
    stopped_upload = _upload(ready_client, stopped_id, 7, "d.txt", b"x", "text/plain")
    assert stopped_upload.status_code == 409
    assert stopped_upload.json()["detail"] == "project_stopped"

    # 项目/节点不存在
    assert _upload(ready_client, 99999, 7, "e.txt", b"x", "text/plain").status_code == 404
    assert (
        _upload(ready_client, project_id, 999, "e.txt", b"x", "text/plain").status_code
        == 404
    )


def test_delete_removes_row_and_file_and_logs(ready_client, settings, seed_project):
    project_id = seed_project(project_no="ATT-004", model="M-1")
    first = _upload(ready_client, project_id, 7, "甲.txt", b"one", "text/plain")
    second = _upload(ready_client, project_id, 7, "乙.txt", b"two", "text/plain")
    assert first.status_code == 201 and second.status_code == 201
    att_id = first.json()["attachment"]["id"]

    engine, db = _db(settings)
    try:
        stored = db.get(NodeAttachment, att_id).stored_name
    finally:
        db.close()
        engine.dispose()
    target = _attachments_dir(settings) / stored
    assert target.is_file()

    resp = ready_client.delete(
        f"/api/projects/{project_id}/nodes/7/attachments/{att_id}"
    )
    assert resp.status_code == 200
    assert resp.json() == {"deleted": 1}
    assert not target.exists()
    again = ready_client.delete(
        f"/api/projects/{project_id}/nodes/7/attachments/{att_id}"
    )
    assert again.status_code == 404
    assert again.json()["detail"] == "attachment_not_found"
    # 别的节点找不到该附件
    wrong_node = ready_client.delete(
        f"/api/projects/{project_id}/nodes/8/attachments/{second.json()['attachment']['id']}"
    )
    assert wrong_node.status_code == 404
    assert wrong_node.json()["detail"] == "attachment_not_found"

    nodes = ready_client.get(f"/api/projects/{project_id}").json()["nodes"]
    remaining = next(n for n in nodes if n["node_no"] == 7)["attachments"]
    assert [a["name"] for a in remaining] == ["乙.txt"]

    engine, db = _db(settings)
    try:
        logs = db.scalars(
            select(OperationLog)
            .where(
                OperationLog.project_id == project_id,
                OperationLog.module == "节点",
                OperationLog.field == "资料附件",
            )
            .order_by(OperationLog.id)
        ).all()
        assert len(logs) == 3
        upload_log, second_upload_log, delete_log = logs
        assert upload_log.action == "新增"
        assert upload_log.target_type == "node"
        assert upload_log.node_no == 7
        assert upload_log.target_name == "#7 设计图纸"
        assert upload_log.field == "资料附件"
        assert upload_log.new_value == "甲.txt"
        assert upload_log.detail == "大小 3 字节"
        assert delete_log.action == "删除"
        assert delete_log.target_type == "node"
        assert delete_log.node_no == 7
        assert delete_log.field == "资料附件"
        assert delete_log.old_value == "甲.txt"
    finally:
        db.close()
        engine.dispose()


def test_download_missing_file_and_path_traversal(ready_client, settings, seed_project):
    project_id = seed_project(project_no="ATT-005", model="M-1")
    resp = _upload(
        ready_client, project_id, 7, "../../etc/evil 报告.pdf", b"%PDF-x", "application/pdf"
    )
    assert resp.status_code == 201, resp.text
    att = resp.json()["attachment"]
    assert att["name"] == "evil 报告.pdf"
    stored = _attachments_dir(settings)
    files = [p.name for p in stored.iterdir()]
    assert len(files) == 1
    assert len(files[0]) == 32
    assert "evil" not in files[0]

    download = ready_client.get(
        f"/api/projects/{project_id}/nodes/7/attachments/{att['id']}/download"
    )
    assert download.status_code == 200
    disposition = download.headers["content-disposition"]
    assert 'filename="attachment%d.pdf"' % att["id"] in disposition
    assert "evil%20%E6%8A%A5%E5%91%8A.pdf" in disposition

    # 磁盘文件丢失 → 404 attachment_file_missing
    (stored / files[0]).unlink()
    missing = ready_client.get(
        f"/api/projects/{project_id}/nodes/7/attachments/{att['id']}/download"
    )
    assert missing.status_code == 404
    assert missing.json()["detail"] == "attachment_file_missing"

    # 存量节点无附件 attachments: []
    assert _node(ready_client, project_id, 8)["attachments"] == []


def test_material_url_and_attachment_coexist(ready_client, seed_project):
    project_id = seed_project(project_no="ATT-006", model="M-1")
    link = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7",
        json={"material_url": "https://example.com/doc"},
    )
    assert link.status_code == 200
    docx_mime = (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    up = _upload(ready_client, project_id, 7, "方案.docx", b"doc", docx_mime)
    assert up.status_code == 201
    node = _node(ready_client, project_id, 7)
    assert node["material_url"] == "https://example.com/doc"
    assert [a["name"] for a in node["attachments"]] == ["方案.docx"]
    bad = ready_client.patch(
        f"/api/projects/{project_id}/nodes/7", json={"material_url": "javascript:alert(1)"}
    )
    assert bad.status_code == 422


def test_project_delete_cleans_attachment_rows_and_files(
    ready_client, settings, seed_project
):
    project_id = seed_project(project_no="ATT-007", model="M-1")
    other_id = seed_project(project_no="ATT-007B", model="M-1")
    att = _upload(ready_client, project_id, 7, "a.txt", b"a", "text/plain").json()[
        "attachment"
    ]
    keep = _upload(ready_client, other_id, 7, "b.txt", b"b", "text/plain").json()[
        "attachment"
    ]
    engine, db = _db(settings)
    try:
        stored = db.get(NodeAttachment, att["id"]).stored_name
        keep_stored = db.get(NodeAttachment, keep["id"]).stored_name
    finally:
        db.close()
        engine.dispose()
    path = _attachments_dir(settings) / stored
    assert path.is_file()

    resp = ready_client.delete(f"/api/projects/{project_id}")
    assert resp.status_code == 200, resp.text
    assert not path.exists()
    assert (_attachments_dir(settings) / keep_stored).is_file()
    engine, db = _db(settings)
    try:
        assert db.get(NodeAttachment, att["id"]) is None
        assert db.get(NodeAttachment, keep["id"]) is not None
    finally:
        db.close()
        engine.dispose()


def test_reimport_keeps_attachments_and_export_omits_them(ready_client, settings, seed_project):
    project_id = seed_project(project_no="ATT-008", model="M-1", name="导入保留")
    uploaded = _upload(
        ready_client, project_id, 7, "唯一附件名.txt", b"keep", "text/plain"
    )
    assert uploaded.status_code == 201
    data = build_workbook(
        [
            {
                "project_no": "ATT-008",
                "name": "导入保留",
                "model": "M-1",
                "status_text": "进行中",
                "owner": "张三",
                "role_names": {},
                "nodes": {7: {"value": "12-18"}},
            }
        ]
    )
    resp = ready_client.post(
        "/api/import",
        files={
            "file": (
                "demo.xlsx",
                data,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert resp.status_code == 200, resp.text
    node = _node(ready_client, project_id, 7)
    assert [a["name"] for a in node["attachments"]] == ["唯一附件名.txt"]

    export = ready_client.get("/api/report/export?format=csv")
    assert export.status_code == 200
    assert "唯一附件名" not in export.text


def test_ensure_attachments_dir_creates_private_and_keeps_existing(tmp_path):
    target = tmp_path / "nested" / "attachments"
    created = ensure_attachments_dir(str(target))
    assert created == target
    assert target.is_dir()
    assert stat.S_IMODE(target.stat().st_mode) == 0o700

    existing = tmp_path / "existing"
    existing.mkdir(mode=0o755)
    os.chmod(existing, 0o755)
    ensure_attachments_dir(str(existing))
    assert stat.S_IMODE(existing.stat().st_mode) == 0o755

    not_dir = tmp_path / "file.txt"
    not_dir.write_text("x")
    try:
        ensure_attachments_dir(str(not_dir))
    except RuntimeError as exc:
        assert "不是目录" in str(exc)
    else:
        raise AssertionError("expected RuntimeError")


def test_attachment_event_counts_and_message_without_link(
    ready_client, settings, seed_project
):
    project_id = seed_project(project_no="ATT-009", model="M-1")
    assert _upload(ready_client, project_id, 7, "a.txt", b"x", "text/plain").status_code == 201
    assert _upload(ready_client, project_id, 7, "b.txt", b"y", "text/plain").status_code == 201
    engine, db = _db(settings)
    try:
        project = db.get(Project, project_id)
        node = db.scalar(
            select(ProjectNode).where(
                ProjectNode.project_id == project_id, ProjectNode.node_no == 7
            )
        )
        event = node_notifications.build_event(
            db=db,
            project=project,
            node=node,
            before={},
            operator="admin",
            operator_account_id=1,
            source="手动",
            occurred_at=utcnow(),
            actual_date=date.fromisoformat(TODAY),
        )
        assert event["attachment_count"] == 2
        assert node_notifications.message_lines(event) == [
            "示例项目ATT-009 · 节点 #7 设计图纸",
            f"完成日期：{TODAY} ｜ 操作人：admin",
            "资料附件：2 个（到项目详情查看）",
        ]
        assert node_notifications.message_text(event) == (
            "示例项目ATT-009 · 节点 #7 设计图纸\n"
            f"完成日期：{TODAY} ｜ 操作人：admin\n"
            "资料附件：2 个（到项目详情查看）"
        )
        assert node_notifications.message_html(event) == (
            "<p>示例项目ATT-009 · 节点 #7 设计图纸</p>"
            f"<p>完成日期：{TODAY} ｜ 操作人：admin</p>"
            "<p>资料附件：2 个（到项目详情查看）</p>"
        )
        assert (
            node_notifications.message_title(event)
            == "【项目跟踪】设计图纸 已完成｜示例项目ATT-009"
        )
    finally:
        db.close()
        engine.dispose()


def test_batch_delete_projects_cleans_attachment_rows_and_files(
    ready_client, settings, seed_project
):
    p1 = seed_project(project_no="ATT-010A", model="M-1")
    p2 = seed_project(project_no="ATT-010B", model="M-1")
    p3 = seed_project(project_no="ATT-010C", model="M-1")
    ids = []
    for project_id, name in [(p1, "a.txt"), (p2, "b.txt"), (p3, "c.txt")]:
        resp = _upload(ready_client, project_id, 7, name, b"x", "text/plain")
        assert resp.status_code == 201, resp.text
        ids.append(resp.json()["attachment"]["id"])
    engine, db = _db(settings)
    try:
        stored = [db.get(NodeAttachment, att_id).stored_name for att_id in ids]
    finally:
        db.close()
        engine.dispose()
    base = _attachments_dir(settings)
    assert all((base / name).is_file() for name in stored)

    resp = ready_client.post("/api/projects/batch-delete", json={"ids": [p1, p2]})
    assert resp.status_code == 200, resp.text
    assert resp.json()["deleted_projects"] == 2
    assert not (base / stored[0]).exists()
    assert not (base / stored[1]).exists()
    assert (base / stored[2]).is_file()

    engine, db = _db(settings)
    try:
        assert db.get(NodeAttachment, ids[0]) is None
        assert db.get(NodeAttachment, ids[1]) is None
        assert db.get(NodeAttachment, ids[2]) is not None
    finally:
        db.close()
        engine.dispose()


def test_delete_attachment_on_stopped_project_returns_409(
    ready_client, settings, seed_project
):
    project_id = seed_project(
        project_no="ATT-011",
        model="M-1",
        plan_start_date=date(2026, 12, 1),
        plan_finish_date=date(2026, 12, 20),
    )
    up = _upload(ready_client, project_id, 7, "a.txt", b"x", "text/plain")
    assert up.status_code == 201, up.text
    att_id = up.json()["attachment"]["id"]
    stopped = ready_client.patch(
        f"/api/projects/{project_id}",
        params={"confirm": "true"},
        json={"status": "停止"},
    )
    assert stopped.status_code == 200, stopped.text
    resp = ready_client.delete(
        f"/api/projects/{project_id}/nodes/7/attachments/{att_id}"
    )
    assert resp.status_code == 409
    assert resp.json()["detail"] == "project_stopped"
    assert _node(ready_client, project_id, 7)["attachments"][0]["id"] == att_id


def test_ensure_attachments_dir_rejects_file_and_unwritable(tmp_path, monkeypatch):
    not_dir = tmp_path / "file.txt"
    not_dir.write_text("x")
    with pytest.raises(RuntimeError) as exc:
        ensure_attachments_dir(str(not_dir))
    assert "不是目录" in str(exc.value)

    target = tmp_path / "attachments"
    target.mkdir()
    monkeypatch.setattr("app.config.os.access", lambda *args: False)
    with pytest.raises(RuntimeError) as exc2:
        ensure_attachments_dir(str(target))
    assert "不可写" in str(exc2.value)


def test_create_app_lifespan_creates_attachments_dir(tmp_path):
    from app.config import Settings
    from app.main import create_app

    attachments = tmp_path / "data" / "attachments"
    settings = Settings(
        session_secret="lifespan-secret",
        tracker_db_path=str(tmp_path / "tracker.db"),
        tracker_attachments_dir=str(attachments),
    )
    app = create_app(settings)
    with TestClient(app) as client:
        assert attachments.is_dir()
        assert stat.S_IMODE(attachments.stat().st_mode) == 0o700
        assert client.get("/api/health").status_code == 200
