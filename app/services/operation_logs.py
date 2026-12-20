"""项目详情操作记录：读时合并 StatusLog 与 NodeChangeLog。"""

from datetime import datetime
from typing import Any

from fastapi import HTTPException
from sqlalchemy import Integer, String, case, cast, func, literal, select, union_all
from sqlalchemy.orm import Session

from app.models import NodeChangeLog, Project, StatusLog
from app.services.change_logs import FIELD_KEYS


def _iso_time(value: Any) -> str:
    if isinstance(value, datetime):
        return value.isoformat()
    return datetime.fromisoformat(str(value)).isoformat()


def get_operation_logs(
    db: Session, project_id: int, *, limit: int = 50, offset: int = 0
) -> dict[str, Any]:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="project_not_found")

    node_query = select(
        (literal("node-") + cast(NodeChangeLog.id, String)).label("id"),
        literal("node_field").label("kind"),
        NodeChangeLog.created_at.label("created_at"),
        NodeChangeLog.operator.label("operator"),
        NodeChangeLog.operator_account_id.label("operator_account_id"),
        NodeChangeLog.source.label("source"),
        literal("node").label("target_type"),
        NodeChangeLog.node_no.label("node_no"),
        (
            literal("节点 #")
            + cast(NodeChangeLog.node_no, String)
            + literal(" ")
            + NodeChangeLog.node_name
        ).label("target"),
        NodeChangeLog.field.label("field"),
        NodeChangeLog.old_value.label("old_value"),
        NodeChangeLog.new_value.label("new_value"),
    ).where(NodeChangeLog.project_id == project_id)
    status_query = select(
        (literal("status-") + cast(StatusLog.id, String)).label("id"),
        literal("project_status").label("kind"),
        StatusLog.created_at.label("created_at"),
        StatusLog.operator.label("operator"),
        cast(literal(None), Integer).label("operator_account_id"),
        case(
            (StatusLog.operator.like("导入（%"), "导入"), else_="手动"
        ).label("source"),
        literal("project").label("target_type"),
        cast(literal(None), Integer).label("node_no"),
        literal("项目").label("target"),
        literal("状态").label("field"),
        StatusLog.old_status.label("old_value"),
        StatusLog.new_status.label("new_value"),
    ).where(StatusLog.project_id == project_id)

    merged = union_all(node_query, status_query).subquery("logs")
    rows = db.execute(
        select(merged)
        .order_by(
            merged.c.created_at.desc(),
            # 同一时间戳：node 在前、status 在后，各自按数值序号倒序（数字 id 不按字符串排）
            merged.c.kind.asc(),
            cast(
                func.substr(merged.c.id, func.instr(merged.c.id, "-") + 1), Integer
            ).desc(),
        )
        .limit(limit)
        .offset(offset)
    ).mappings().all()
    items = [
        {
            "id": row["id"],
            "kind": row["kind"],
            "created_at": _iso_time(row["created_at"]),
            "operator": row["operator"],
            "operator_account_id": row["operator_account_id"],
            "source": row["source"],
            "target_type": row["target_type"],
            "node_no": row["node_no"],
            "target": row["target"],
            "field": row["field"],
            "field_key": FIELD_KEYS.get(row["field"], row["field"]),
            "old_value": row["old_value"],
            "new_value": row["new_value"],
        }
        for row in rows
    ]
    total = int(
        db.scalar(
            select(func.count())
            .select_from(NodeChangeLog)
            .where(NodeChangeLog.project_id == project_id)
        )
        or 0
    ) + int(
        db.scalar(
            select(func.count())
            .select_from(StatusLog)
            .where(StatusLog.project_id == project_id)
        )
        or 0
    )
    return {
        "items": items,
        "total": total,
        "limit": limit,
        "offset": offset,
        "has_more": offset + len(items) < total,
    }
