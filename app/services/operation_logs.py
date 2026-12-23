"""平台操作日志：统一写入、管理端查询与项目详情同源读取。"""

from datetime import date, datetime, time, timedelta, timezone
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.db import utcnow
from app.models import Admin, OperationLog, Project, ProjectNode
from app.services import metrics
from app.services.change_logs import FIELD_KEYS

MODULES = ("登录", "账号", "人员", "项目", "节点", "导入", "导出", "提醒与工作台")
ACTIONS = (
    "登录成功",
    "登录失败",
    "登出",
    "改密",
    "重置口令",
    "新增",
    "编辑",
    "删除",
    "状态变更",
    "导入",
    "导出",
    "其他",
)


def _clip(value: Any, size: int) -> str | None:
    if value is None:
        return None
    text = str(value)
    return text[:size]


def format_value(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, bool):
        return "是" if value else "否"
    return str(value)


def account_label(db: Session, account_id: int) -> str | None:
    account = db.get(Admin, account_id)
    if account is None:
        return None
    return actor_name(account)


def actor_name(account: Admin) -> str:
    display = (account.display_name or "").strip()
    return display or account.username


def record_operation(
    db: Session,
    *,
    module: str,
    action: str,
    target_type: str,
    target_name: str,
    operator: str,
    operator_account_id: int | None = None,
    target_id: int | None = None,
    project_id: int | None = None,
    node_no: int | None = None,
    field: str | None = None,
    old_value: Any = None,
    new_value: Any = None,
    detail: str | None = None,
    source: str | None = None,
    created_at: datetime | None = None,
) -> OperationLog:
    row = OperationLog(
        created_at=created_at or utcnow(),
        operator_account_id=operator_account_id,
        operator_name=_clip(operator, 128) or "",
        module=module,
        action=action,
        target_type=target_type,
        target_id=target_id,
        project_id=project_id,
        node_no=node_no,
        target_name=_clip(target_name, 255) or "",
        field=_clip(field, 64),
        old_value=_clip(format_value(old_value), 255),
        new_value=_clip(format_value(new_value), 255),
        detail=_clip(detail, 512),
        source=_clip(source, 16),
    )
    db.add(row)
    return row


def record_field_changes(
    db: Session,
    *,
    module: str,
    action: str,
    target_type: str,
    target_name: str,
    changes: list[tuple[str, Any, Any]],
    operator: str,
    operator_account_id: int | None = None,
    target_id: int | None = None,
    project_id: int | None = None,
    node_no: int | None = None,
    source: str | None = None,
    created_at: datetime | None = None,
) -> list[OperationLog]:
    rows: list[OperationLog] = []
    for field, old, new in changes:
        if format_value(old) == format_value(new):
            continue
        rows.append(
            record_operation(
                db,
                module=module,
                action=action,
                target_type=target_type,
                target_name=target_name,
                operator=operator,
                operator_account_id=operator_account_id,
                target_id=target_id,
                project_id=project_id,
                node_no=node_no,
                field=field,
                old_value=old,
                new_value=new,
                source=source,
                created_at=created_at,
            )
        )
    return rows


def _utc_day_start(day: date) -> datetime:
    local = datetime.combine(day, time.min, tzinfo=metrics.SHANGHAI_TZ)
    return local.astimezone(timezone.utc).replace(tzinfo=None)


def _apply_filters(
    stmt,
    *,
    start_date: date | None,
    end_date: date | None,
    module: str | None,
    action: str | None,
    operator: str | None,
    q: str | None,
):
    if start_date is not None:
        stmt = stmt.where(OperationLog.created_at >= _utc_day_start(start_date))
    if end_date is not None:
        stmt = stmt.where(
            OperationLog.created_at
            < _utc_day_start(end_date + timedelta(days=1))
        )
    if module:
        stmt = stmt.where(OperationLog.module == module)
    if action:
        stmt = stmt.where(OperationLog.action == action)
    if operator:
        if operator.isdigit():
            stmt = stmt.where(OperationLog.operator_account_id == int(operator))
        else:
            stmt = stmt.where(OperationLog.operator_name == operator)
    keyword = (q or "").strip()
    if keyword:
        pattern = "%" + keyword.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        stmt = stmt.where(
            or_(
                OperationLog.target_name.ilike(pattern, escape="\\"),
                OperationLog.detail.ilike(pattern, escape="\\"),
                OperationLog.field.ilike(pattern, escape="\\"),
                OperationLog.old_value.ilike(pattern, escape="\\"),
                OperationLog.new_value.ilike(pattern, escape="\\"),
            )
        )
    return stmt


def _jump_targets(
    db: Session, rows: list[OperationLog]
) -> tuple[set[int], set[tuple[int, int]]]:
    project_ids = {
        row.project_id
        for row in rows
        if row.project_id is not None and row.target_type in ("project", "node")
    }
    if not project_ids:
        return set(), set()
    existing_projects = set(
        db.scalars(select(Project.id).where(Project.id.in_(project_ids))).all()
    )
    node_rows = [
        row
        for row in rows
        if row.project_id in existing_projects
        and row.target_type == "node"
        and row.node_no is not None
    ]
    existing_nodes: set[tuple[int, int]] = set()
    if node_rows:
        node_project_ids = {row.project_id for row in node_rows}
        existing_nodes = set(
            db.execute(
                select(ProjectNode.project_id, ProjectNode.node_no).where(
                    ProjectNode.project_id.in_(node_project_ids)
                )
            ).all()
        )
    return existing_projects, existing_nodes


def _global_item(
    row: OperationLog,
    existing_projects: set[int],
    existing_nodes: set[tuple[int, int]],
) -> dict[str, Any]:
    node_row = row.target_type == "node"
    can_jump = (
        row.project_id is not None
        and row.project_id in existing_projects
        and (not node_row or (row.project_id, row.node_no) in existing_nodes)
        and row.target_type in ("project", "node")
    )
    return {
        "id": row.id,
        "created_at": row.created_at.isoformat(),
        "operator_name": row.operator_name,
        "operator_account_id": row.operator_account_id,
        "module": row.module,
        "action": row.action,
        "target_type": row.target_type,
        "target_name": row.target_name,
        "field": row.field,
        "old_value": row.old_value,
        "new_value": row.new_value,
        "detail": row.detail,
        "source": row.source,
        "project_id": row.project_id,
        "node_no": row.node_no,
        "can_jump": bool(can_jump),
        "jump_project_id": row.project_id if can_jump else None,
        "jump_node_no": row.node_no if can_jump and node_row else None,
    }


def list_operation_logs(
    db: Session,
    *,
    start_date: date | None = None,
    end_date: date | None = None,
    module: str | None = None,
    action: str | None = None,
    operator: str | None = None,
    q: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    filters = {
        "start_date": start_date,
        "end_date": end_date,
        "module": module,
        "action": action,
        "operator": operator,
        "q": q,
    }
    total = int(
        db.scalar(
            _apply_filters(
                select(func.count()).select_from(OperationLog), **filters
            )
        )
        or 0
    )
    rows = list(
        db.scalars(
            _apply_filters(select(OperationLog), **filters)
            .order_by(OperationLog.created_at.desc(), OperationLog.id.desc())
            .limit(limit)
            .offset(offset)
        ).all()
    )
    existing_projects, existing_nodes = _jump_targets(db, rows)
    items = [_global_item(row, existing_projects, existing_nodes) for row in rows]
    return {
        "items": items,
        "total": total,
        "limit": limit,
        "offset": offset,
        "has_more": offset + len(items) < total,
    }


def list_operators(db: Session) -> dict[str, Any]:
    rows = db.execute(
        select(
            OperationLog.operator_account_id,
            OperationLog.operator_name,
        )
        .order_by(OperationLog.id.desc())
    ).all()
    by_id: dict[int, str] = {}
    names: list[str] = []
    for account_id, name in rows:
        if account_id is not None:
            if account_id not in by_id:
                by_id[account_id] = name
        elif name not in names:
            names.append(name)
    items = [
        {"operator_account_id": account_id, "operator_name": name}
        for account_id, name in sorted(by_id.items(), key=lambda pair: pair[1])
    ]
    items.extend(
        {"operator_account_id": None, "operator_name": name}
        for name in sorted(names)
    )
    return {"items": items}


def get_operation_logs(
    db: Session, project_id: int, *, limit: int = 50, offset: int = 0
) -> dict[str, Any]:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="project_not_found")
    base = select(OperationLog).where(OperationLog.project_id == project_id)
    total = int(
        db.scalar(
            select(func.count())
            .select_from(OperationLog)
            .where(OperationLog.project_id == project_id)
        )
        or 0
    )
    rows = list(
        db.scalars(
            base.order_by(OperationLog.created_at.desc(), OperationLog.id.desc())
            .limit(limit)
            .offset(offset)
        ).all()
    )
    items = []
    for row in rows:
        if row.module == "节点":
            items.append(
                {
                    "id": f"node-{row.id}",
                    "kind": "node_field",
                    "created_at": row.created_at.isoformat(),
                    "operator": row.operator_name,
                    "operator_account_id": row.operator_account_id,
                    "source": row.source or "手动",
                    "target_type": "node",
                    "node_no": row.node_no,
                    "target": f"节点 {row.target_name}",
                    "field": row.field,
                    "field_key": FIELD_KEYS.get(row.field or "", row.field or ""),
                    "old_value": row.old_value,
                    "new_value": row.new_value,
                    "detail": row.detail,
                }
            )
        else:
            items.append(
                {
                    "id": f"status-{row.id}",
                    "kind": "project_status",
                    "created_at": row.created_at.isoformat(),
                    "operator": row.operator_name,
                    "operator_account_id": row.operator_account_id,
                    "source": row.source or "手动",
                    "target_type": "project",
                    "node_no": None,
                    "target": "项目",
                    "field": row.field or "",
                    "field_key": FIELD_KEYS.get(row.field or "", row.field or ""),
                    "old_value": row.old_value,
                    "new_value": row.new_value,
                    "detail": row.detail,
                }
            )
    return {
        "items": items,
        "total": total,
        "limit": limit,
        "offset": offset,
        "has_more": offset + len(items) < total,
    }
