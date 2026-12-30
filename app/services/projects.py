from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import utcnow
from app.models import (
    Admin,
    NodeAttachment,
    OperationLog,
    OverdueBackfill,
    OverdueSnapshot,
    Project,
    ProjectNode,
)
from app.nodes import NODE_TEMPLATE
from app.services import metrics, node_notifications
from app.services.change_logs import record_node_changes, snapshot_node
from app.services.metrics import today_shanghai
from app.services.operation_logs import record_operation

PHASE_BY_NODE_NO = {template.node_no: template.phase for template in NODE_TEMPLATE}


def fill_completed_actual_date(
    status: str, actual_date: date | None, today: date
) -> date | None:
    """节点已完成为空实际完成日时补当天（上海自然日）；已有值不覆盖。"""
    if status == "已完成" and actual_date is None:
        return today
    return actual_date


@dataclass(frozen=True)
class ProjectFilters:
    filter: str | None = None
    stage: str | None = None
    status: str | None = None


def _iso_date(value: date | None) -> str | None:
    return value.isoformat() if value is not None else None


def plan_required_message(start: date | None, finish: date | None) -> str | None:
    if start is None and finish is None:
        return "计划开始日、计划完成日不能为空"
    if start is None:
        return "计划开始日不能为空"
    if finish is None:
        return "计划完成日不能为空"
    return None


def plan_range_message(start: date | None, finish: date | None) -> str | None:
    if start is not None and finish is not None and finish < start:
        return (
            "计划完成日不能早于计划开始日"
            f"（当前：开始 {start.isoformat()}、完成 {finish.isoformat()}）"
        )
    return None


def build_row(project: Project, nodes: list[ProjectNode], today: date) -> dict[str, Any]:
    lagging = metrics.lagging_nodes(nodes, today)
    flags = metrics.project_flags(project.status, project.plan_finish_date, lagging, today)
    return {
        "id": project.id,
        "project_no": project.project_no,
        "name": project.name,
        "model": project.model,
        "status": project.status,
        "owner": project.owner,
        "owner_role": project.owner_role,
        "owner_account_id": project.owner_account_id,
        "plan_start_date": _iso_date(project.plan_start_date),
        "plan_finish_date": _iso_date(project.plan_finish_date),
        "actual_start_date": _iso_date(project.actual_start_date),
        "actual_finish_date": _iso_date(project.actual_finish_date),
        "risk_note": project.risk_note,
        "next_follow_up": _iso_date(project.next_follow_up),
        "current_stage": metrics.current_stage(nodes),
        "progress_pct": metrics.progress_pct(nodes),
        "lagging_nodes": lagging,
        "node_count": len(nodes),
        "phase_progress": metrics.phase_progress(nodes),
        "is_lagging": flags["is_lagging"],
        "is_overdue": flags["is_overdue"],
        "is_due_soon": flags["is_due_soon"],
        "created_at": project.created_at.isoformat(),
        "updated_at": project.updated_at.isoformat(),
    }


def _load_nodes_by_project(db: Session) -> dict[int, list[ProjectNode]]:
    result: dict[int, list[ProjectNode]] = {}
    for node in db.scalars(select(ProjectNode).order_by(ProjectNode.node_no)).all():
        result.setdefault(node.project_id, []).append(node)
    return result


def _matches(
    project: Project,
    row: dict[str, Any],
    nodes: list[ProjectNode],
    filters: ProjectFilters,
    today: date,
) -> bool:
    if filters.status is not None and project.status != filters.status:
        return False
    if filters.stage is not None and row["current_stage"] != filters.stage:
        return False
    if filters.filter is not None:
        if not metrics.is_running(project.status):
            return False
        if filters.filter == "lagging" and row["lagging_nodes"] <= 0:
            return False
        if filters.filter == "due_soon" and not metrics.has_due_soon_node(nodes, today):
            return False
    return True


def query_projects(
    db: Session,
    filters: ProjectFilters | None = None,
    *,
    today: date | None = None,
) -> list[tuple[dict[str, Any], Project, list[ProjectNode]]]:
    filters = filters or ProjectFilters()
    today = today or today_shanghai()
    nodes_by_project = _load_nodes_by_project(db)
    entries: list[tuple[dict[str, Any], Project, list[ProjectNode]]] = []
    for project in db.scalars(select(Project)).all():
        nodes = nodes_by_project.get(project.id, [])
        row = build_row(project, nodes, today)
        if _matches(project, row, nodes, filters, today):
            entries.append((row, project, nodes))
    entries.sort(
        key=lambda entry: (
            -entry[0]["lagging_nodes"],
            (
                entry[1].plan_finish_date is None,
                entry[1].plan_finish_date or date.max,
            ),
            entry[0]["project_no"],
            entry[0]["id"],
        )
    )
    return entries


def list_projects(
    db: Session,
    filters: ProjectFilters | None = None,
    *,
    today: date | None = None,
) -> list[dict[str, Any]]:
    return [row for row, _, _ in query_projects(db, filters, today=today)]


def _nodes_for_project(db: Session, project_id: int) -> list[ProjectNode]:
    return list(
        db.scalars(
            select(ProjectNode)
            .where(ProjectNode.project_id == project_id)
            .order_by(ProjectNode.node_no)
        ).all()
    )


def attachment_payload(attachment: NodeAttachment) -> dict[str, Any]:
    return {
        "id": attachment.id,
        "name": attachment.original_name,
        "size": attachment.size,
        "mime": attachment.mime,
        "uploaded_by": attachment.uploaded_by,
        "created_at": attachment.created_at.isoformat(),
    }


def _node_payload(
    node: ProjectNode, attachments: list[NodeAttachment] | None = None
) -> dict[str, Any]:
    return {
        "node_no": node.node_no,
        "name": node.name,
        "phase": PHASE_BY_NODE_NO.get(node.node_no, ""),
        "owner_role": node.owner_role,
        "owner_name": node.owner_name,
        "owner_account_id": node.owner_account_id,
        "updated_by": node.updated_by,
        "status": node.status,
        "plan_start_date": _iso_date(node.plan_start_date),
        "plan_date": _iso_date(node.plan_date),
        "actual_start_date": _iso_date(node.actual_start_date),
        "actual_date": _iso_date(node.actual_date),
        "node_progress": node.node_progress,
        "material_url": node.material_url,
        "reviewer_account_id": node.reviewer_account_id,
        "reviewer_name": node.reviewer_name,
        "attachments": [
            attachment_payload(item) for item in (attachments or [])
        ],
    }


def _detail_payload(
    db: Session, project: Project, *, today: date | None = None
) -> dict[str, Any]:
    today = today or today_shanghai()
    nodes = _nodes_for_project(db, project.id)
    node_ids = [node.id for node in nodes]
    attachments_by_node: dict[int, list[NodeAttachment]] = {}
    if node_ids:
        for attachment in db.scalars(
            select(NodeAttachment)
            .where(NodeAttachment.node_id.in_(node_ids))
            .order_by(NodeAttachment.id)
        ).all():
            attachments_by_node.setdefault(attachment.node_id, []).append(attachment)
    logs = db.scalars(
        select(OperationLog)
        .where(
            OperationLog.project_id == project.id,
            OperationLog.module == "项目",
            OperationLog.action == "状态变更",
        )
        .order_by(OperationLog.created_at.desc(), OperationLog.id.desc())
    ).all()
    return {
        "project": build_row(project, nodes, today),
        "nodes": [
            _node_payload(node, attachments_by_node.get(node.id, []))
            for node in nodes
        ],
        "status_logs": [
            {
                "id": log.id,
                "old_status": log.old_value or "",
                "new_status": log.new_value or "",
                "operator": log.operator_name,
                "created_at": log.created_at.isoformat(),
            }
            for log in logs
        ],
    }


def get_project_detail(
    db: Session, project_id: int, *, today: date | None = None
) -> dict[str, Any]:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="project_not_found")
    return _detail_payload(db, project, today=today)


def update_node(
    db: Session,
    project_id: int,
    node_no: int,
    changes: dict[str, Any],
    *,
    actor_id: int | None = None,
    actor_role: str = "admin",
    updated_by: str | None = None,
    now: datetime | None = None,
    today: date | None = None,
    pending_notifications: list | None = None,
) -> dict[str, Any]:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="project_not_found")
    if project.status == "停止":
        raise HTTPException(status_code=409, detail="project_stopped")
    node = db.scalar(
        select(ProjectNode).where(
            ProjectNode.project_id == project_id, ProjectNode.node_no == node_no
        )
    )
    if node is None:
        raise HTTPException(status_code=404, detail="node_not_found")
    if actor_role != "admin":
        if (
            actor_id is None
            or node.owner_account_id is None
            or node.owner_account_id != actor_id
        ):
            raise HTTPException(status_code=403, detail="forbidden")
        allowed = {
            "status",
            "node_progress",
            "plan_start_date",
            "plan_date",
            "actual_start_date",
            "actual_date",
            "material_url",
        }
        if set(changes) - allowed:
            raise HTTPException(status_code=403, detail="forbidden_fields")
    final_changes = dict(changes)
    if "material_url" in final_changes:
        try:
            final_changes["material_url"] = node_notifications.normalize_material_url(
                final_changes["material_url"]
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    if actor_role == "admin":
        if "owner_account_id" in final_changes:
            account_id = final_changes["owner_account_id"]
            if account_id is not None:
                account = db.get(Admin, account_id)
                if account is None:
                    raise HTTPException(status_code=422, detail="owner_account_not_found")
                final_changes["owner_name"] = account.display_name
                if "owner_role" not in final_changes:
                    final_changes["owner_role"] = account.job_role
        elif "owner_name" in final_changes or "owner_role" in final_changes:
            final_changes["owner_account_id"] = None
        reviewer_id = final_changes.get("reviewer_account_id")
        if reviewer_id is not None:
            reviewer = db.get(Admin, reviewer_id)
            # 与当前审核人一致视为未变更：不校验启用（该账号可能之后被停用）
            if reviewer_id != node.reviewer_account_id and (
                reviewer is None or not reviewer.is_active
            ):
                raise HTTPException(status_code=422, detail="审核人账号不存在或已停用")
            if reviewer is not None:
                final_changes["reviewer_name"] = reviewer.display_name
            elif reviewer_id == node.reviewer_account_id:
                final_changes["reviewer_name"] = node.reviewer_name
        else:
            if "reviewer_account_id" in final_changes and "reviewer_name" not in final_changes:
                final_changes["reviewer_name"] = None
            if "reviewer_name" in final_changes:
                if final_changes["reviewer_name"] is not None:
                    name = str(final_changes["reviewer_name"]).strip() or None
                    if name is not None and len(name) > 64:
                        raise HTTPException(
                            status_code=422, detail="审核人不能超过 64 个字符"
                        )
                    final_changes["reviewer_name"] = name
                if "reviewer_account_id" not in final_changes:
                    final_changes["reviewer_account_id"] = None
    final = {
        "owner_name": final_changes.get("owner_name", node.owner_name),
        "owner_role": final_changes.get("owner_role", node.owner_role),
        "owner_account_id": final_changes.get("owner_account_id", node.owner_account_id),
        "status": final_changes.get("status", node.status),
        "node_progress": final_changes.get("node_progress", node.node_progress),
        "plan_start_date": final_changes.get("plan_start_date", node.plan_start_date),
        "plan_date": final_changes.get("plan_date", node.plan_date),
        "actual_start_date": final_changes.get("actual_start_date", node.actual_start_date),
        "actual_date": final_changes.get("actual_date", node.actual_date),
        "material_url": final_changes.get("material_url", node.material_url),
        "reviewer_account_id": final_changes.get(
            "reviewer_account_id", node.reviewer_account_id
        ),
        "reviewer_name": final_changes.get("reviewer_name", node.reviewer_name),
    }
    if (
        final["plan_start_date"] is not None
        and final["plan_date"] is not None
        and final["plan_date"] < final["plan_start_date"]
    ):
        raise HTTPException(status_code=422, detail="计划完成日不能早于计划开始日")
    today = today or today_shanghai()
    if final["status"] != node.status:
        if final["status"] == "进行中":
            if final["actual_start_date"] is None:
                auto_date = today
                if final["actual_date"] is not None and final["actual_date"] < auto_date:
                    auto_date = final["actual_date"]
                final["actual_start_date"] = auto_date
        elif final["status"] == "已完成":
            if final["actual_date"] is None:
                final["actual_date"] = today
        elif final["status"] in ("未开始", "不适用"):
            final["actual_start_date"] = None
    elif (
        final["status"] == "已完成"
        and node.actual_date is not None
        and "actual_date" in changes
        and changes["actual_date"] is None
    ):
        final["actual_date"] = today
    if (
        final["actual_start_date"] is not None
        and final["actual_date"] is not None
        and final["actual_date"] < final["actual_start_date"]
    ):
        raise HTTPException(status_code=422, detail="实际完成日不能早于实际开始日")
    if {"status", "actual_start_date", "actual_date"} & set(changes):
        if (
            project.actual_start_date is not None
            and final["actual_start_date"] is not None
            and final["actual_start_date"] < project.actual_start_date
        ):
            raise HTTPException(
                status_code=422,
                detail=(
                    f"实际开始日 {final['actual_start_date'].isoformat()}"
                    f" 不能早于项目实际开始日 {project.actual_start_date.isoformat()}"
                ),
            )
        if (
            project.actual_finish_date is not None
            and final["actual_date"] is not None
            and final["actual_date"] > project.actual_finish_date
        ):
            raise HTTPException(
                status_code=422,
                detail=(
                    f"实际完成日 {final['actual_date'].isoformat()}"
                    f" 不能晚于项目实际完成日 {project.actual_finish_date.isoformat()}"
                ),
            )
    if final["status"] == "已完成":
        final["node_progress"] = 100
    elif final["status"] == "不适用":
        final["node_progress"] = None
    before = snapshot_node(node)
    for field, value in final.items():
        setattr(node, field, value)
    if updated_by is not None:
        node.updated_by = updated_by
    now = now or utcnow()
    auto_fields: set[str] = set()
    if final["status"] != before["status"]:
        auto_fields = {
            key
            for key in ("actual_start_date", "actual_date")
            if key not in changes
        }
    manual_after = {
        key: (before[key] if key in auto_fields else value)
        for key, value in final.items()
    }
    record_node_changes(
        db,
        project,
        node.node_no,
        node.name,
        before,
        manual_after,
        operator=updated_by or "系统",
        operator_account_id=actor_id,
        source="手动",
        now=now,
    )
    if auto_fields:
        record_node_changes(
            db,
            project,
            node.node_no,
            node.name,
            {key: before[key] for key in auto_fields},
            {key: final[key] for key in auto_fields},
            operator=updated_by or "系统",
            operator_account_id=actor_id,
            source="自动",
            now=now,
        )
    if final["status"] == "已完成" and before["status"] != "已完成":
        event = node_notifications.build_event(
            db=db,
            project=project,
            node=node,
            before=before,
            operator=updated_by or "系统",
            operator_account_id=actor_id,
            source="手动",
            occurred_at=now,
        )
        node_notifications.notify_node_done(db, event, pending_notifications)
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    attachments = list(
        db.scalars(
            select(NodeAttachment)
            .where(NodeAttachment.node_id == node.id)
            .order_by(NodeAttachment.id)
        ).all()
    )
    return _node_payload(node, attachments)


def update_project(
    db: Session,
    project_id: int,
    changes: dict[str, Any],
    *,
    operator: str,
    actor_id: int | None = None,
    actor_role: str = "admin",
    confirm: bool = False,
    now: datetime | None = None,
    today: date | None = None,
) -> dict[str, Any]:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="project_not_found")
    if project.status == "停止":
        raise HTTPException(status_code=409, detail="project_stopped")
    if actor_role != "admin":
        if (
            actor_id is None
            or project.owner_account_id is None
            or project.owner_account_id != actor_id
        ):
            raise HTTPException(status_code=403, detail="forbidden")
        allowed = {
            "plan_start_date",
            "plan_finish_date",
            "risk_note",
            "next_follow_up",
        }
        if set(changes) - allowed:
            raise HTTPException(status_code=403, detail="forbidden_fields")
    if changes.get("status") == "停止" and not confirm:
        raise HTTPException(status_code=422, detail="confirm_required")

    final_changes = dict(changes)
    if actor_role == "admin":
        final_changes.pop("actual_finish_date", None)
        final_changes.pop("actual_start_date", None)
    start = final_changes.get("plan_start_date", project.plan_start_date)
    finish = final_changes.get("plan_finish_date", project.plan_finish_date)
    message = plan_required_message(start, finish)
    if message is not None:
        raise HTTPException(status_code=422, detail=message)
    message = plan_range_message(start, finish)
    if message is not None:
        raise HTTPException(status_code=422, detail=message)
    if actor_role == "admin":
        if "owner_account_id" in final_changes:
            account_id = final_changes["owner_account_id"]
            if account_id is not None:
                account = db.get(Admin, account_id)
                if account is None:
                    raise HTTPException(status_code=422, detail="owner_account_not_found")
                final_changes["owner"] = account.display_name
                if "owner_role" not in final_changes:
                    final_changes["owner_role"] = account.job_role
        elif "owner" in final_changes or "owner_role" in final_changes:
            final_changes["owner_account_id"] = None

    now = now or utcnow()
    today = today or today_shanghai()
    old_status = project.status
    status_changed = False
    dirty = False
    logged_fields = (
        ("name", "名称"),
        ("owner", "负责人"),
        ("owner_role", "负责人岗位"),
        ("plan_start_date", "计划开始日"),
        ("plan_finish_date", "计划完成日"),
        ("risk_note", "风险备注"),
        ("next_follow_up", "下次跟进日"),
    )
    before_values = {key: getattr(project, key) for key, _ in logged_fields}
    for field, value in final_changes.items():
        if field == "status":
            if value != project.status:
                project.status = value
                status_changed = True
                dirty = True
        elif getattr(project, field) != value:
            setattr(project, field, value)
            dirty = True
    new_status = project.status
    auto_started = False
    auto_finished = False
    if old_status != "进行中" and new_status == "进行中" and project.actual_start_date is None:
        project.actual_start_date = today
        dirty = True
        auto_started = True
    if old_status != "已完成" and new_status == "已完成" and project.actual_finish_date is None:
        project.actual_finish_date = today
        dirty = True
        auto_finished = True
    if dirty:
        project.updated_at = now
    if dirty:
        for key, label in logged_fields:
            old_value = before_values[key]
            new_value = getattr(project, key)
            if old_value == new_value:
                continue
            record_operation(
                db,
                module="项目",
                action="编辑",
                target_type="project",
                target_name=project.name,
                operator=operator,
                operator_account_id=actor_id,
                target_id=project.id,
                project_id=project.id,
                field=label,
                old_value=old_value,
                new_value=new_value,
                created_at=now,
            )
    if status_changed:
        auto_parts = []
        if auto_started:
            auto_parts.append(f"自动带出实际开始日：{project.actual_start_date.isoformat()}")
        if auto_finished:
            auto_parts.append(f"自动带出实际完成日：{project.actual_finish_date.isoformat()}")
        record_operation(
            db,
            module="项目",
            action="状态变更",
            target_type="project",
            target_name=project.name,
            operator=operator,
            operator_account_id=actor_id,
            target_id=project.id,
            project_id=project.id,
            field="状态",
            old_value=old_status,
            new_value=new_status,
            detail="；".join(auto_parts) or None,
            source="手动",
            created_at=now,
        )
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    return _detail_payload(db, project, today=today)


def create_project(
    db: Session,
    data: dict[str, Any],
    *,
    explicit_fields: set[str] | None = None,
    operator: str | None = None,
    operator_account_id: int | None = None,
    now: datetime | None = None,
    today: date | None = None,
) -> dict[str, Any]:
    start = data.get("plan_start_date")
    finish = data.get("plan_finish_date")
    message = plan_required_message(start, finish)
    if message is not None:
        raise HTTPException(status_code=422, detail=message)
    message = plan_range_message(start, finish)
    if message is not None:
        raise HTTPException(status_code=422, detail=message)
    existing = db.scalar(
        select(Project).where(
            Project.project_no == data["project_no"], Project.model == data["model"]
        )
    )
    if existing is not None:
        raise HTTPException(status_code=409, detail="duplicate_project")
    owner = data["owner"]
    owner_role = data.get("owner_role") or "产品经理"
    owner_account_id = data.get("owner_account_id")
    if owner_account_id is not None:
        account = db.get(Admin, owner_account_id)
        if account is None:
            raise HTTPException(status_code=422, detail="owner_account_not_found")
        owner = account.display_name
        if explicit_fields is None or "owner_role" in explicit_fields:
            owner_role = data.get("owner_role") or "产品经理"
        else:
            owner_role = account.job_role
    now = now or utcnow()
    today = today or today_shanghai()
    status = data["status"]
    project = Project(
        project_no=data["project_no"],
        model=data["model"],
        name=data["name"],
        owner=owner,
        owner_role=owner_role,
        owner_account_id=owner_account_id,
        status=status,
        plan_start_date=start,
        plan_finish_date=finish,
        actual_start_date=today if status == "进行中" else None,
        actual_finish_date=today if status == "已完成" else None,
        risk_note=data["risk_note"],
        next_follow_up=data["next_follow_up"],
        created_at=now,
        updated_at=now,
    )
    db.add(project)
    try:
        db.flush()
        for template in NODE_TEMPLATE:
            db.add(
                ProjectNode(
                    project_id=project.id,
                    node_no=template.node_no,
                    name=template.name,
                    owner_role=template.role,
                    owner_name="",
                    status="未开始",
                    plan_start_date=None,
                    plan_date=None,
                    actual_date=None,
                    node_progress=None,
                )
            )
        record_operation(
            db,
            module="项目",
            action="新增",
            target_type="project",
            target_name=project.name,
            operator=operator or "系统",
            operator_account_id=operator_account_id,
            target_id=project.id,
            project_id=project.id,
            detail=f"编号：{project.project_no}；型号：{project.model}",
            created_at=now,
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="duplicate_project")
    except Exception:
        db.rollback()
        raise
    return _detail_payload(db, project, today=today)


def _delete_projects(
    db: Session,
    projects: list[Project],
    *,
    operator: str | None = None,
    operator_account_id: int | None = None,
    now: datetime | None = None,
    attachments_dir: str | None = None,
) -> dict[str, int]:
    ids = [project.id for project in projects]
    node_count = db.scalar(
        select(func.count()).select_from(ProjectNode).where(ProjectNode.project_id.in_(ids))
    )
    node_ids = select(ProjectNode.id).where(ProjectNode.project_id.in_(ids))
    stored_names = list(
        db.scalars(
            select(NodeAttachment.stored_name).where(
                NodeAttachment.node_id.in_(node_ids)
            )
        ).all()
    )
    now = now or utcnow()
    try:
        for project in projects:
            record_operation(
                db,
                module="项目",
                action="删除",
                target_type="project",
                target_name=project.name,
                operator=operator or "系统",
                operator_account_id=operator_account_id,
                target_id=project.id,
                project_id=project.id,
                detail=(
                    f"编号：{project.project_no}；型号：{project.model}；"
                    f"负责人：{project.owner}；状态：{project.status}"
                ),
                created_at=now,
            )
        db.execute(delete(OverdueSnapshot).where(OverdueSnapshot.project_id.in_(ids)))
        db.execute(delete(OverdueBackfill).where(OverdueBackfill.project_id.in_(ids)))
        db.execute(
            delete(NodeAttachment).where(NodeAttachment.node_id.in_(node_ids))
        )
        db.execute(delete(ProjectNode).where(ProjectNode.project_id.in_(ids)))
        db.execute(delete(Project).where(Project.id.in_(ids)))
        db.commit()
    except Exception:
        db.rollback()
        raise
    if attachments_dir:
        base = Path(attachments_dir)
        for name in stored_names:
            # shortcut: 失败容忍孤儿文件，升级时加清理任务
            try:
                (base / name).unlink(missing_ok=True)
            except OSError:
                pass
    return {"deleted_projects": len(ids), "deleted_nodes": int(node_count or 0)}


def delete_project(
    db: Session,
    project_id: int,
    *,
    operator: str | None = None,
    operator_account_id: int | None = None,
    now: datetime | None = None,
    attachments_dir: str | None = None,
) -> dict[str, int]:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="project_not_found")
    return _delete_projects(
        db,
        [project],
        operator=operator,
        operator_account_id=operator_account_id,
        now=now,
        attachments_dir=attachments_dir,
    )


def delete_projects(
    db: Session,
    ids: list[int],
    *,
    operator: str | None = None,
    operator_account_id: int | None = None,
    now: datetime | None = None,
    attachments_dir: str | None = None,
) -> dict[str, int]:
    unique_ids = list(dict.fromkeys(ids))
    projects = list(db.scalars(select(Project).where(Project.id.in_(unique_ids))).all())
    if len(projects) != len(unique_ids):
        raise HTTPException(status_code=404, detail="project_not_found")
    return _delete_projects(
        db,
        projects,
        operator=operator,
        operator_account_id=operator_account_id,
        now=now,
        attachments_dir=attachments_dir,
    )
