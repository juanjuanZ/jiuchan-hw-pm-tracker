"""节点字段变更留痕：逐字段一条，与业务写入同事务。"""

from datetime import date, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Admin, Project

NODE_CHANGE_FIELDS: tuple[tuple[str, str], ...] = (
    ("status", "状态"),
    ("owner_name", "节点负责人"),
    ("owner_role", "岗位"),
    ("owner_account_id", "关联账号"),
    ("node_progress", "节点进度%"),
    ("plan_start_date", "计划开始日"),
    ("plan_date", "计划完成日"),
    ("actual_start_date", "实际开始日"),
    ("actual_date", "实际完成日"),
    ("material_url", "输出资料链接"),
    ("reviewer_name", "审核人"),
    ("reviewer_account_id", "审核人账号"),
)
FIELD_LABELS = dict(NODE_CHANGE_FIELDS)
FIELD_KEYS = {label: key for key, label in NODE_CHANGE_FIELDS}
_DATE_FIELDS = {"plan_start_date", "plan_date", "actual_start_date", "actual_date"}


def normalize_value(key: str, value: Any) -> str | None:
    if value is None:
        return None
    if key in _DATE_FIELDS:
        text = value.isoformat() if isinstance(value, (date, datetime)) else str(value)
        return text or None
    if key == "node_progress":
        return str(value)
    text = str(value)
    return text if text != "" else None


def snapshot_node(node: Any) -> dict[str, Any]:
    return {key: getattr(node, key) for key, _ in NODE_CHANGE_FIELDS}


def _account_text(db: Session, value: Any) -> str | None:
    if value is None or value == "":
        return None
    try:
        account_id = int(value)
    except (TypeError, ValueError):
        return str(value)
    account = db.get(Admin, account_id)
    if account is None:
        return f"账号 #{account_id}"
    display = (account.display_name or "").strip()
    if not display:
        return account.username
    shared = any(
        other.id != account.id
        and (other.display_name or "").strip() == display
        for other in db.scalars(select(Admin)).all()
    )
    return f"{display}（{account.username}）" if shared else display


def record_node_changes(
    db: Session,
    project: Project,
    node_no: int,
    node_name: str,
    before: dict[str, Any],
    after: dict[str, Any],
    *,
    operator: str,
    operator_account_id: int | None,
    source: str,
    now: datetime,
):
    from app.services.operation_logs import record_operation

    created = []
    for key, label in NODE_CHANGE_FIELDS:
        old_value = normalize_value(key, before.get(key))
        new_value = normalize_value(key, after.get(key))
        if old_value == new_value:
            continue
        if key in ("owner_account_id", "reviewer_account_id"):
            old_value = _account_text(db, before.get(key))
            new_value = _account_text(db, after.get(key))
        created.append(
            record_operation(
                db,
                module="节点",
                action="编辑",
                target_type="node",
                target_name=f"#{node_no} {node_name}",
                operator=operator,
                operator_account_id=operator_account_id,
                project_id=project.id,
                node_no=node_no,
                field=label,
                old_value=old_value,
                new_value=new_value,
                source=source,
                created_at=now,
            )
        )
    return created
