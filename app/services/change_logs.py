"""节点字段变更留痕：逐字段一条，与业务写入同事务。"""

from datetime import date, datetime
from typing import Any

from sqlalchemy.orm import Session

from app.models import NodeChangeLog, Project

NODE_CHANGE_FIELDS: tuple[tuple[str, str], ...] = (
    ("status", "状态"),
    ("owner_name", "节点负责人"),
    ("owner_role", "岗位"),
    ("node_progress", "节点进度%"),
    ("plan_start_date", "计划开始日"),
    ("plan_date", "计划完成日"),
    ("actual_start_date", "实际开始日"),
    ("actual_date", "实际完成日"),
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
) -> list[NodeChangeLog]:
    created: list[NodeChangeLog] = []
    for key, label in NODE_CHANGE_FIELDS:
        old_value = normalize_value(key, before.get(key))
        new_value = normalize_value(key, after.get(key))
        if old_value == new_value:
            continue
        log = NodeChangeLog(
            project_id=project.id,
            node_no=node_no,
            node_name=node_name,
            field=label,
            old_value=old_value,
            new_value=new_value,
            source=source,
            operator=operator,
            operator_account_id=operator_account_id,
            created_at=now,
        )
        db.add(log)
        created.append(log)
    return created
