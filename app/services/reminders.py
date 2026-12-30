"""站内提醒：每日生成、失效与查询（日期均为 Asia/Shanghai 日历日）。"""

from datetime import date
from typing import Any

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.auth import ADMIN_USERNAME
from app.db import utcnow
from app.models import Admin, Project, ProjectNode, Reminder, ReminderSetting
from app.nodes import NODE_TEMPLATE
from app.services import metrics
from app.services.operation_logs import record_field_changes

ADVANCE_DAYS = (1, 3, 7)
DEFAULT_ADVANCE_DAYS = 3
PENDING_NODE_STATUSES = ("未开始", "进行中")
PHASE_BY_NODE_NO = {template.node_no: template.phase for template in NODE_TEMPLATE}


def get_account_settings(db: Session, account_id: int) -> tuple[int, bool]:
    row = db.scalar(
        select(ReminderSetting).where(ReminderSetting.account_id == account_id)
    )
    if row is None:
        return DEFAULT_ADVANCE_DAYS, True
    return row.advance_days, row.in_app_enabled


def update_account_settings(
    db: Session,
    account_id: int,
    *,
    advance_days: int | None = None,
    in_app_enabled: bool | None = None,
    operator: str,
    operator_account_id: int | None = None,
) -> tuple[int, bool]:
    row = db.scalar(
        select(ReminderSetting).where(ReminderSetting.account_id == account_id)
    )
    now = utcnow()
    if row is None:
        old_advance = DEFAULT_ADVANCE_DAYS
        old_enabled = True
        row = ReminderSetting(
            account_id=account_id,
            advance_days=(
                advance_days if advance_days is not None else DEFAULT_ADVANCE_DAYS
            ),
            in_app_enabled=in_app_enabled if in_app_enabled is not None else True,
            updated_at=now,
        )
        db.add(row)
    else:
        old_advance = row.advance_days
        old_enabled = row.in_app_enabled
        if advance_days is not None:
            row.advance_days = advance_days
        if in_app_enabled is not None:
            row.in_app_enabled = in_app_enabled
        row.updated_at = now
    record_field_changes(
        db,
        module="提醒与工作台",
        action="编辑",
        target_type="reminder_settings",
        target_name="提醒设置",
        target_id=account_id,
        changes=[
            ("提前天数", f"{old_advance} 天", f"{row.advance_days} 天"),
            ("站内提醒开关", old_enabled, row.in_app_enabled),
        ],
        operator=operator,
        operator_account_id=operator_account_id,
        created_at=now,
    )
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    return row.advance_days, row.in_app_enabled


def _node_done_unread_condition():
    return and_(
        Reminder.read_at.is_(None),
        Reminder.invalidated_at.is_(None),
        Reminder.reminder_type.in_(("node_done", "ding")),
    )


def _valid_unread_condition(today: date):
    return and_(
        Reminder.read_at.is_(None),
        Reminder.invalidated_at.is_(None),
        or_(
            Reminder.reminder_type.in_(("node_done", "ding")),
            and_(
                Project.status == "进行中",
                ProjectNode.status.in_(PENDING_NODE_STATUSES),
                ProjectNode.plan_date == Reminder.plan_date,
                or_(
                    and_(Reminder.reminder_type == "due_soon", Reminder.plan_date > today),
                    and_(Reminder.reminder_type == "today", Reminder.plan_date == today),
                    and_(Reminder.reminder_type == "overdue", Reminder.plan_date < today),
                ),
            ),
        ),
    )


def _valid_for_node(
    reminder: Reminder,
    project: Project | None,
    node: ProjectNode | None,
    today: date,
) -> bool:
    if project is None or project.status != "进行中":
        return False
    if node is None or node.status not in PENDING_NODE_STATUSES:
        return False
    if node.plan_date != reminder.plan_date:
        return False
    if reminder.reminder_type == "due_soon":
        return today < reminder.plan_date
    if reminder.reminder_type == "today":
        return today == reminder.plan_date
    return today > reminder.plan_date


def item_payload(reminder: Reminder) -> dict[str, Any]:
    return {
        "id": reminder.id,
        "type": reminder.reminder_type,
        "days": reminder.days,
        "project_id": reminder.project_id,
        "project_no": reminder.project_no,
        "project_name": reminder.project_name,
        "project_model": reminder.project_model,
        "node_id": reminder.node_id,
        "node_no": reminder.node_no,
        "node_name": reminder.node_name,
        "phase": reminder.phase,
        "owner_role": reminder.owner_role,
        "owner_name": reminder.owner_name,
        "plan_date": reminder.plan_date.isoformat(),
        "created_at": reminder.created_at.isoformat(),
        "read_at": (
            reminder.read_at.isoformat() if reminder.read_at is not None else None
        ),
        "is_read": reminder.read_at is not None,
        "material_url": reminder.material_url,
        "operator_name": reminder.operator_name,
        "attachment_count": reminder.attachment_count,
        "message": reminder.message,
    }


def unread_count(db: Session, account_id: int, *, today: date | None = None) -> int:
    today = today or metrics.today_shanghai()
    _, enabled = get_account_settings(db, account_id)
    # 站内提醒开关只管到期/逾期；节点完成通知与叮一下始终计未读
    condition = _valid_unread_condition(today) if enabled else _node_done_unread_condition()
    count = db.scalar(
        select(func.count(Reminder.id))
        .select_from(Reminder)
        .join(Project, Project.id == Reminder.project_id)
        .join(ProjectNode, ProjectNode.id == Reminder.node_id)
        .where(Reminder.account_id == account_id, condition)
    )
    return int(count or 0)


def list_reminders(
    db: Session,
    account_id: int,
    *,
    filter: str = "all",
    limit: int = 50,
    offset: int = 0,
    today: date | None = None,
) -> dict[str, Any]:
    today = today or metrics.today_shanghai()
    condition = _valid_unread_condition(today)
    query = (
        select(Reminder)
        .join(Project, Project.id == Reminder.project_id)
        .join(ProjectNode, ProjectNode.id == Reminder.node_id)
        .where(Reminder.account_id == account_id)
    )
    if filter == "unread":
        query = query.where(condition)
    else:
        query = query.where(or_(Reminder.read_at.is_not(None), condition))
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    total = int(total or 0)
    rows = db.scalars(
        query.order_by(Reminder.created_at.desc(), Reminder.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return {
        "items": [item_payload(row) for row in rows],
        "total": total,
        "has_more": offset + len(rows) < total,
    }


def mark_read(db: Session, account_id: int, reminder_id: int) -> Reminder | None:
    reminder = db.scalar(
        select(Reminder).where(
            Reminder.id == reminder_id, Reminder.account_id == account_id
        )
    )
    if reminder is None:
        return None
    if reminder.read_at is None:
        reminder.read_at = utcnow()
        try:
            db.commit()
        except Exception:
            db.rollback()
            raise
    return reminder


def mark_all_read(db: Session, account_id: int, *, today: date | None = None) -> int:
    today = today or metrics.today_shanghai()
    rows = db.scalars(
        select(Reminder)
        .join(Project, Project.id == Reminder.project_id)
        .join(ProjectNode, ProjectNode.id == Reminder.node_id)
        .where(Reminder.account_id == account_id, _valid_unread_condition(today))
    ).all()
    now = utcnow()
    for row in rows:
        row.read_at = now
    if rows:
        try:
            db.commit()
        except Exception:
            db.rollback()
            raise
    return len(rows)


def _recipients(
    node: ProjectNode,
    project: Project,
    accounts: dict[int, Admin],
    fallback_admin: Admin | None,
) -> list[int]:
    recipients: list[int] = []
    for account_id in (node.owner_account_id, project.owner_account_id):
        account = accounts.get(account_id) if account_id is not None else None
        if account is not None and account.is_active and account.id not in recipients:
            recipients.append(account.id)
    if not recipients and fallback_admin is not None:
        recipients.append(fallback_admin.id)
    return recipients


def _trigger(
    plan_date: date, today: date, advance_days: int
) -> tuple[str, int, str] | None:
    if plan_date > today:
        delta = (plan_date - today).days
        if delta != advance_days:
            return None
        return "due_soon", delta, ""
    if plan_date == today:
        return "today", 0, ""
    overdue_days = (today - plan_date).days
    if overdue_days == 1:
        return "overdue", 1, "first"
    if today.weekday() == 0:
        return "overdue", overdue_days, today.isoformat()
    return None


def run_reminders(db: Session, *, today: date | None = None) -> dict[str, Any]:
    today = today or metrics.today_shanghai()
    now = utcnow()
    accounts = {account.id: account for account in db.scalars(select(Admin)).all()}
    fallback_admin = next(
        (
            account
            for account in accounts.values()
            if account.username == ADMIN_USERNAME and account.is_active
        ),
        None,
    )
    settings = {
        row.account_id: (row.advance_days, row.in_app_enabled)
        for row in db.scalars(select(ReminderSetting)).all()
    }
    projects = {project.id: project for project in db.scalars(select(Project)).all()}
    nodes = {node.id: node for node in db.scalars(select(ProjectNode)).all()}
    existing = {
        (
            row.account_id,
            row.node_id,
            row.reminder_type,
            row.plan_date,
            row.period_key,
        ): row
        for row in db.scalars(select(Reminder)).all()
    }

    invalidated = 0
    for reminder in existing.values():
        if reminder.read_at is not None or reminder.invalidated_at is not None:
            continue
        if reminder.reminder_type in ("node_done", "ding"):
            continue
        if not _valid_for_node(
            reminder,
            projects.get(reminder.project_id),
            nodes.get(reminder.node_id),
            today,
        ):
            reminder.invalidated_at = now
            invalidated += 1

    created = 0
    existing_count = 0
    pending_nodes = sorted(
        (
            (projects[node.project_id], node)
            for node in nodes.values()
            if node.project_id in projects
            and projects[node.project_id].status == "进行中"
            and node.status in PENDING_NODE_STATUSES
            and node.plan_date is not None
        ),
        key=lambda pair: (pair[0].id, pair[1].node_no),
    )
    for project, node in pending_nodes:
        plan_date = node.plan_date
        if plan_date is None:
            continue
        recipients = _recipients(node, project, accounts, fallback_admin)
        for account_id in recipients:
            advance_days, enabled = settings.get(
                account_id, (DEFAULT_ADVANCE_DAYS, True)
            )
            if not enabled:
                continue
            trigger = _trigger(plan_date, today, advance_days)
            if trigger is None:
                continue
            reminder_type, days, period_key = trigger
            key = (account_id, node.id, reminder_type, plan_date, period_key)
            snapshot = {
                "project_no": project.project_no,
                "project_name": project.name,
                "project_model": project.model,
                "node_no": node.node_no,
                "node_name": node.name,
                "phase": PHASE_BY_NODE_NO.get(node.node_no, ""),
                "owner_role": node.owner_role,
                "owner_name": node.owner_name,
            }
            row = existing.get(key)
            if row is not None:
                if row.invalidated_at is not None and row.read_at is None:
                    row.invalidated_at = None
                    row.created_at = now
                    row.days = days
                    for field, value in snapshot.items():
                        setattr(row, field, value)
                    created += 1
                else:
                    existing_count += 1
                continue
            row = Reminder(
                account_id=account_id,
                project_id=project.id,
                node_id=node.id,
                reminder_type=reminder_type,
                plan_date=plan_date,
                period_key=period_key,
                days=days,
                created_at=now,
                **snapshot,
            )
            db.add(row)
            existing[key] = row
            created += 1

    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    return {
        "date": today.isoformat(),
        "created": created,
        "existing": existing_count,
        "invalidated": invalidated,
    }
