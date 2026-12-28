"""节点资料附件：上传、删除、下载。"""

from __future__ import annotations

import os
import re
import secrets
import urllib.parse
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import (
    AuthContext,
    actor_label,
    get_app_settings,
    get_db,
    require_active_auth,
)
from app.config import Settings, ensure_attachments_dir
from app.db import utcnow
from app.models import NodeAttachment, Project, ProjectNode
from app.services.operation_logs import record_operation
from app.services.projects import attachment_payload

router = APIRouter()

MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024
MAX_ATTACHMENTS_PER_NODE = 5
CHUNK_SIZE = 64 * 1024

ALLOWED_MIMES: dict[str, frozenset[str]] = {
    "pdf": frozenset({"application/pdf"}),
    "doc": frozenset({"application/msword"}),
    "docx": frozenset(
        {"application/vnd.openxmlformats-officedocument.wordprocessingml.document"}
    ),
    "xls": frozenset({"application/vnd.ms-excel"}),
    "xlsx": frozenset(
        {"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}
    ),
    "ppt": frozenset({"application/vnd.ms-powerpoint"}),
    "pptx": frozenset(
        {"application/vnd.openxmlformats-officedocument.presentationml.presentation"}
    ),
    "txt": frozenset({"text/plain"}),
    "jpg": frozenset({"image/jpeg"}),
    "jpeg": frozenset({"image/jpeg"}),
    "png": frozenset({"image/png"}),
    "gif": frozenset({"image/gif"}),
    "webp": frozenset({"image/webp"}),
    "zip": frozenset({"application/zip", "application/x-zip-compressed"}),
}


def _clean_filename(raw: str | None) -> str:
    text = (raw or "").replace("\\", "/").rsplit("/", 1)[-1].strip()
    if not text:
        raise HTTPException(status_code=422, detail="文件名不能为空")
    return text[:255]


def _normalize_mime(raw: str | None) -> str:
    return (raw or "").split(";", 1)[0].strip().lower()


def _load_project_node(
    db: Session, project_id: int, node_no: int
) -> tuple[Project, ProjectNode]:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="project_not_found")
    node = db.scalar(
        select(ProjectNode).where(
            ProjectNode.project_id == project_id, ProjectNode.node_no == node_no
        )
    )
    if node is None:
        raise HTTPException(status_code=404, detail="node_not_found")
    return project, node


def _require_manage(node: ProjectNode, auth: AuthContext) -> None:
    if auth.admin.role == "admin":
        return
    if node.owner_account_id is not None and node.owner_account_id == auth.admin.id:
        return
    raise HTTPException(status_code=403, detail="forbidden")


def _load_attachment(
    db: Session, node: ProjectNode, attachment_id: int
) -> NodeAttachment:
    attachment = db.scalar(
        select(NodeAttachment).where(
            NodeAttachment.id == attachment_id, NodeAttachment.node_id == node.id
        )
    )
    if attachment is None:
        raise HTTPException(status_code=404, detail="attachment_not_found")
    return attachment


@router.post(
    "/api/projects/{project_id}/nodes/{node_no}/attachments", status_code=201
)
async def upload_attachment(
    project_id: int,
    node_no: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
    settings: Settings = Depends(get_app_settings),
):
    project, node = _load_project_node(db, project_id, node_no)
    if project.status == "停止":
        raise HTTPException(status_code=409, detail="project_stopped")
    _require_manage(node, auth)

    existing = db.scalar(
        select(func.count())
        .select_from(NodeAttachment)
        .where(NodeAttachment.node_id == node.id)
    )
    if (existing or 0) >= MAX_ATTACHMENTS_PER_NODE:
        raise HTTPException(status_code=422, detail="每个节点最多 5 个附件")

    original_name = _clean_filename(file.filename)
    mime = _normalize_mime(file.content_type)
    ext = (
        original_name.rsplit(".", 1)[-1].lower() if "." in original_name else ""
    )
    allowed = ALLOWED_MIMES.get(ext)
    if allowed is None or mime not in allowed:
        raise HTTPException(
            status_code=422, detail=f"不支持的文件类型：{original_name}"
        )

    directory = ensure_attachments_dir(settings.tracker_attachments_dir)
    stored_name = secrets.token_hex(16)
    final_path = directory / stored_name
    tmp_path = directory / f".{stored_name}.tmp"
    total = 0
    try:
        with tmp_path.open("wb") as out:
            while True:
                chunk = await file.read(CHUNK_SIZE)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_ATTACHMENT_BYTES:
                    over_bytes = max(total, file.size or 0)
                    x = over_bytes / 1024 / 1024
                    raise HTTPException(
                        status_code=422,
                        detail=f"文件不能超过 50MB（当前 {x:.1f} MB）",
                    )
                out.write(chunk)
        if total == 0:
            raise HTTPException(status_code=422, detail="不能上传空文件")
        os.replace(tmp_path, final_path)
    except HTTPException:
        tmp_path.unlink(missing_ok=True)
        raise
    except OSError:
        tmp_path.unlink(missing_ok=True)
        raise

    attachment = NodeAttachment(
        node_id=node.id,
        original_name=original_name,
        stored_name=stored_name,
        size=total,
        mime=mime,
        uploaded_by=actor_label(auth.admin),
        uploaded_by_account_id=auth.admin.id,
        created_at=utcnow(),
    )
    try:
        db.add(attachment)
        db.flush()
        record_operation(
            db,
            module="节点",
            action="新增",
            target_type="node",
            target_id=node.id,
            project_id=project_id,
            node_no=node_no,
            target_name=f"#{node_no} {node.name}",
            field="资料附件",
            new_value=original_name,
            detail=f"大小 {total} 字节",
            operator=actor_label(auth.admin),
            operator_account_id=auth.admin.id,
            source="手动",
        )
        db.commit()
    except Exception:
        db.rollback()
        final_path.unlink(missing_ok=True)
        raise
    return {"attachment": attachment_payload(attachment)}


@router.delete(
    "/api/projects/{project_id}/nodes/{node_no}/attachments/{attachment_id}"
)
def delete_attachment(
    project_id: int,
    node_no: int,
    attachment_id: int,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
    settings: Settings = Depends(get_app_settings),
):
    project, node = _load_project_node(db, project_id, node_no)
    if project.status == "停止":
        raise HTTPException(status_code=409, detail="project_stopped")
    _require_manage(node, auth)
    attachment = _load_attachment(db, node, attachment_id)
    original_name = attachment.original_name
    stored_name = attachment.stored_name
    db.delete(attachment)
    record_operation(
        db,
        module="节点",
        action="删除",
        target_type="node",
        target_id=node.id,
        project_id=project_id,
        node_no=node_no,
        target_name=f"#{node_no} {node.name}",
        field="资料附件",
        old_value=original_name,
        operator=actor_label(auth.admin),
        operator_account_id=auth.admin.id,
        source="手动",
    )
    db.commit()
    # shortcut: unlink 失败不回滚不报错（容忍孤儿文件），升级时加清理任务
    try:
        (Path(settings.tracker_attachments_dir) / stored_name).unlink(missing_ok=True)
    except OSError:
        pass
    return {"deleted": 1}


@router.get(
    "/api/projects/{project_id}/nodes/{node_no}/attachments/{attachment_id}/download"
)
def download_attachment(
    project_id: int,
    node_no: int,
    attachment_id: int,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
    settings: Settings = Depends(get_app_settings),
):
    _project, node = _load_project_node(db, project_id, node_no)
    attachment = _load_attachment(db, node, attachment_id)
    base = Path(settings.tracker_attachments_dir).resolve()
    path = (base / attachment.stored_name).resolve()
    if path.parent != base or not path.is_file():
        raise HTTPException(status_code=404, detail="attachment_file_missing")
    inline = attachment.mime == "application/pdf" or attachment.mime.startswith("image/")
    disposition = "inline" if inline else "attachment"
    suffix = Path(attachment.original_name).suffix.lower()
    ext = suffix if re.fullmatch(r"\.[a-z0-9]+", suffix) else ""
    fallback = f"attachment{attachment.id}{ext}"
    quoted = urllib.parse.quote(attachment.original_name, safe="")
    headers = {
        "Content-Disposition": (
            f'{disposition}; filename="{fallback}"; filename*=UTF-8\'\'{quoted}'
        ),
        "X-Content-Type-Options": "nosniff",
    }
    return FileResponse(path, media_type=attachment.mime, headers=headers)
