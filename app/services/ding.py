"""节点「叮一下」催办：权限判定、默认模板、通道、冷却/每日上限、站内提醒与操作日志。"""

from __future__ import annotations

import math
import secrets
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import Settings
from app.db import utcnow
from app.models import Admin, DingSend, Project, ProjectFollow, ProjectNode, Reminder, Staff
from app.services import metrics, node_notifications
from app.services.operation_logs import actor_name, record_operation
from app.services.reminders import PHASE_BY_NODE_NO

DING_TYPE = "ding"
COOLDOWN_MINUTES = 30
DAILY_LIMIT = 50
BATCH_LIMIT = 20
MESSAGE_MAX_LEN = 200
PENDING_NODE_STATUSES = ("未开始", "进行中")
RUNNING_PROJECT_STATUSES = ("进行中", "暂停中")
NO_RECIPIENT_MSG = "该节点负责人未关联可用账号，无法叮一下"
NODE_DONE_MSG = "该节点已完成，无需叮一下"
PROJECT_CLOSED_MSG = "项目当前状态不可叮一下"
BATCH_LIMIT_MSG = "单次最多叮 20 条，请减少勾选后重试"
DAILY_LIMIT_MSG = "今日叮一下已达上限（50 条），请明天再试"


def send_dingtalk(settings: Settings, userid: str, title: str, content: str) -> None:
    node_notifications.send_dingtalk(settings, userid, title, content)


def _load(db: Session, project_id: int, node_no: int) -> tuple[Project | None, ProjectNode | None]:
    project = db.get(Project, project_id)
    if project is None:
        return None, None
    node = db.scalar(
        select(ProjectNode).where(
            ProjectNode.project_id == project_id, ProjectNode.node_no == node_no
        )
    )
    return project, node


def _can_manage(db: Session, sender: Admin, project: Project) -> bool:
    if sender.role == "admin" or project.owner_account_id == sender.id:
        return True
    return (
        db.scalar(
            select(ProjectFollow.id).where(
                ProjectFollow.account_id == sender.id,
                ProjectFollow.project_id == project.id,
            )
        )
        is not None
    )


def _template(
    *, who: str, node_name: str, project_name: str, node_no: int,
    plan: date | None, sender: str, today: date,
) -> tuple[str, int | None, str]:
    head = f"{who}，节点「{node_name}」（{project_name} · 节点#{node_no}）"
    if plan is None:
        return "general", None, f"{head}尚未填计划完成日，请尽快补充。—— {sender}"
    delta = (plan - today).days
    plan_text = plan.isoformat()
    if delta == 0:
        return (
            "today", 0,
            f"{head}计划 {plan_text} 完成，今天到期，请尽快推进并更新进度。—— {sender}",
        )
    if delta < 0:
        days = -delta
        return (
            "overdue", days,
            f"{head}计划 {plan_text} 完成，已逾期 {days} 天，请尽快跟进处理。—— {sender}",
        )
    if delta <= 3:
        return (
            "due_soon", delta,
            f"{head}计划 {plan_text} 完成，还剩 {delta} 天，请尽快推进并更新进度。—— {sender}",
        )
    return (
        "general", None,
        f"{head}计划 {plan_text} 完成，请关注进展。—— {sender}",
    )


def _state_label(state: str, days: int | None) -> str:
    if state == "overdue":
        return f"已逾期 {days} 天"
    if state == "today":
        return "今天到期"
    if state == "due_soon":
        return f"还剩 {days} 天"
    return "一般提醒"


def _cooldown_minutes(db: Session, node_id: int, recipient_id: int, now: datetime) -> int:
    last = db.scalar(
        select(func.max(DingSend.created_at)).where(
            DingSend.node_id == node_id,
            DingSend.recipient_account_id == recipient_id,
        )
    )
    if last is None:
        return 0
    elapsed = (now - last).total_seconds()
    remaining = COOLDOWN_MINUTES * 60 - elapsed
    if remaining <= 0:
        return 0
    return max(1, math.ceil(remaining / 60))


def _evaluate(
    db: Session,
    sender: Admin,
    sender_name: str,
    project_id: int,
    node_no: int,
    settings: Settings,
    today: date,
    now: datetime,
) -> dict[str, Any]:
    project, node = _load(db, project_id, node_no)
    ev: dict[str, Any] = {
        "project_id": project_id,
        "node_no": node_no,
        "project": project,
        "node": node,
        "recipient_admin": None,
        "recipient": None,
        "name": "",
        "reason": "forbidden",
        "deliverable": "blocked",
        "target": None,
        "skip_reason": None,
        "state": "",
        "state_label": "",
        "days": None,
        "default_message": "",
        "cooldown_minutes": 0,
        "plan_date": None,
        "phase": "",
    }
    if project is None or node is None:
        return ev
    if not _can_manage(db, sender, project):
        return ev

    recipient: Admin | None = None
    staff: Staff | None = None
    if node.owner_account_id is not None:
        recipient = db.get(Admin, node.owner_account_id)
        if recipient is not None and recipient.staff_id is not None:
            staff = db.get(Staff, recipient.staff_id)
    name = ""
    job_role = ""
    if recipient is not None:
        if staff is not None:
            name = staff.name
            job_role = staff.job_role or recipient.job_role
        else:
            name = (recipient.display_name or "").strip() or recipient.username
            job_role = recipient.job_role
    payload = (
        {
            "account_id": recipient.id,
            "name": name,
            "job_role": job_role,
            "display": f"{name} · {job_role or '—'}",
        }
        if recipient is not None
        else None
    )

    state, days, message = _template(
        who=name,
        node_name=node.name,
        project_name=project.name,
        node_no=node.node_no,
        plan=node.plan_date,
        sender=sender_name,
        today=today,
    )

    if node.owner_account_id is not None and node.owner_account_id == sender.id:
        reason = "self"
    elif node.status not in PENDING_NODE_STATUSES:
        reason = "node_done"
    elif project.status not in RUNNING_PROJECT_STATUSES:
        reason = "project_closed"
    elif node.owner_account_id is None:
        reason = "no_recipient"
    elif recipient is None or not recipient.is_active:
        reason = "recipient_inactive"
    else:
        reason = None

    ev.update(
        {
            "recipient_admin": recipient,
            "recipient": payload,
            "name": name,
            "reason": reason,
            "state": state,
            "state_label": _state_label(state, days),
            "days": days,
            "plan_date": node.plan_date,
            "phase": PHASE_BY_NODE_NO.get(node.node_no, ""),
        }
    )
    if reason is None:
        target, skip_reason = node_notifications._dingtalk_skip_or_target(settings, staff)
        ev["deliverable"] = "both" if target else "in_app_only"
        ev["target"] = target
        ev["skip_reason"] = skip_reason
        ev["default_message"] = message
        ev["cooldown_minutes"] = _cooldown_minutes(db, node.id, recipient.id, now)
    return ev


def preview(
    db: Session,
    sender: Admin,
    items: list[dict[str, Any]],
    settings: Settings,
) -> dict[str, Any]:
    today = metrics.today_shanghai()
    now = utcnow()
    sender_name = actor_name(sender)
    result: list[dict[str, Any]] = []
    for item in items:
        ev = _evaluate(
            db, sender, sender_name, item["project_id"], item["node_no"], settings, today, now
        )
        project, node = ev["project"], ev["node"]
        blocked_message = (
            NO_RECIPIENT_MSG
            if ev["reason"] in ("no_recipient", "recipient_inactive")
            else None
        )
        if ev["reason"] == "forbidden" or project is None or node is None:
            result.append(
                {
                    "project_id": item["project_id"],
                    "node_no": item["node_no"],
                    "project_no": "",
                    "project_name": "",
                    "project_model": "",
                    "node_id": None,
                    "node_name": "",
                    "phase": "",
                    "node_status": "",
                    "plan_date": None,
                    "state": "",
                    "state_label": "",
                    "days": None,
                    "recipient": None,
                    "allowed": False,
                    "reason": "forbidden",
                    "blocked_message": None,
                    "deliverable": "blocked",
                    "default_message": "",
                    "cooldown_minutes": 0,
                }
            )
            continue
        result.append(
            {
                "project_id": project.id,
                "node_no": node.node_no,
                "project_no": project.project_no,
                "project_name": project.name,
                "project_model": project.model,
                "node_id": node.id,
                "node_name": node.name,
                "phase": ev["phase"],
                "node_status": node.status,
                "plan_date": ev["plan_date"].isoformat() if ev["plan_date"] else None,
                "state": ev["state"],
                "state_label": ev["state_label"],
                "days": ev["days"],
                "recipient": ev["recipient"],
                "allowed": ev["reason"] is None,
                "reason": ev["reason"],
                "blocked_message": blocked_message,
                "deliverable": ev["deliverable"],
                "default_message": ev["default_message"],
                "cooldown_minutes": ev["cooldown_minutes"],
            }
        )
    return {"sender_name": sender_name, "today": today.isoformat(), "items": result}


def _blocked_message(reason: str | None) -> str:
    if reason == "node_done":
        return NODE_DONE_MSG
    if reason == "project_closed":
        return PROJECT_CLOSED_MSG
    return NO_RECIPIENT_MSG


def _in_app_message(name: str, skip_reason: str | None) -> str:
    if skip_reason == "未配置":
        return f"已叮 {name}（钉钉未配置，已发站内提醒）"
    return f"已叮 {name}（未关联钉钉账号，已发站内提醒）"


def _in_app_detail(name: str, skip_reason: str | None) -> str:
    if skip_reason == "未配置":
        return f"叮一下 → {name}（站内降级：钉钉未配置）"
    return f"叮一下 → {name}（站内降级：未关联钉钉账号）"


def _add_reminder(
    db: Session, ev: dict[str, Any], content: str, sender_name: str,
    today: date, index: int, now: datetime,
) -> None:
    node: ProjectNode = ev["node"]
    project: Project = ev["project"]
    db.add(
        Reminder(
            account_id=ev["recipient_admin"].id,
            project_id=project.id,
            node_id=node.id,
            reminder_type=DING_TYPE,
            plan_date=ev["plan_date"] or today,
            period_key=f"g{secrets.token_hex(4)}{index:x}",
            days=0,
            project_no=project.project_no,
            project_name=project.name,
            project_model=project.model,
            node_no=node.node_no,
            node_name=node.name,
            phase=PHASE_BY_NODE_NO.get(node.node_no, ""),
            owner_role=node.owner_role,
            owner_name=node.owner_name,
            material_url=node.material_url,
            operator_name=sender_name,
            attachment_count=None,
            message=content,
            created_at=now,
            read_at=None,
            invalidated_at=None,
        )
    )


def _log(
    db: Session, ev: dict[str, Any], sender: Admin, sender_name: str,
    detail: str, now: datetime,
) -> None:
    node: ProjectNode = ev["node"]
    record_operation(
        db,
        module="提醒与工作台",
        action="其他",
        target_type="node",
        target_id=node.id,
        project_id=ev["project"].id,
        node_no=node.node_no,
        target_name=f"#{node.node_no} {node.name}（{ev['project'].name}）",
        operator=sender_name,
        operator_account_id=sender.id,
        detail=detail,
        created_at=now,
    )


def _call_send(
    settings: Settings, target: str, title: str, content: str
) -> tuple[bool, str | None]:
    try:
        send_dingtalk(settings, target, title, content)
        return True, None
    except Exception as exc:  # noqa: BLE001 - 单条外发失败隔离
        return False, node_notifications._error_reason(exc)


def send(
    db: Session,
    sender: Admin,
    items: list[dict[str, Any]],
    settings: Settings,
) -> dict[str, Any]:
    for item in items:
        if not item["message"].strip():
            raise HTTPException(status_code=400, detail="消息内容不能为空")
    for item in items:
        if len(item["message"]) > MESSAGE_MAX_LEN:
            raise HTTPException(status_code=400, detail="消息内容不能超过 200 字")

    today = metrics.today_shanghai()
    now = utcnow()
    sender_name = actor_name(sender)
    day_start = datetime(today.year, today.month, today.day) - timedelta(hours=8)

    evals: list[dict[str, Any]] = []
    for item in items:
        ev = _evaluate(
            db, sender, sender_name, item["project_id"], item["node_no"], settings, today, now
        )
        if ev["reason"] in ("forbidden", "self"):
            raise HTTPException(status_code=403, detail="forbidden")
        evals.append(ev)

    if len(evals) == 1:
        reason = evals[0]["reason"]
        if reason == "node_done":
            raise HTTPException(status_code=400, detail=NODE_DONE_MSG)
        if reason == "project_closed":
            raise HTTPException(status_code=400, detail=PROJECT_CLOSED_MSG)
        if reason in ("no_recipient", "recipient_inactive"):
            raise HTTPException(status_code=400, detail=NO_RECIPIENT_MSG)

    results: dict[int, dict[str, Any]] = {}
    pending: list[dict[str, Any]] = []
    try:
        for index, (item, ev) in enumerate(zip(items, evals)):
            project, node = ev["project"], ev["node"]
            if ev["reason"] is not None:
                results[index] = {
                    "project_id": ev["project_id"],
                    "node_no": ev["node_no"],
                    "outcome": "blocked",
                    "message": _blocked_message(ev["reason"]),
                    "recipient_name": ev["name"] or None,
                }
                continue
            recipient: Admin = ev["recipient_admin"]
            name = ev["name"]
            cooldown = _cooldown_minutes(db, node.id, recipient.id, now)
            if cooldown > 0:
                results[index] = {
                    "project_id": project.id,
                    "node_no": node.node_no,
                    "outcome": "cooldown",
                    "message": f"该节点刚叮过，约 {cooldown} 分钟后再试",
                    "recipient_name": name,
                    "remaining_minutes": cooldown,
                }
                continue
            used = db.scalar(
                select(func.count(DingSend.id)).where(
                    DingSend.sender_account_id == sender.id,
                    DingSend.created_at >= day_start,
                )
            )
            if int(used or 0) >= DAILY_LIMIT:
                results[index] = {
                    "project_id": project.id,
                    "node_no": node.node_no,
                    "outcome": "limit",
                    "message": DAILY_LIMIT_MSG,
                    "recipient_name": name,
                }
                continue
            channel = "dingtalk" if ev["deliverable"] == "both" else "in_app"
            row = DingSend(
                created_at=now,
                sender_account_id=sender.id,
                recipient_account_id=recipient.id,
                project_id=project.id,
                node_id=node.id,
                channel=channel,
            )
            db.add(row)
            db.flush()
            if channel == "in_app":
                _add_reminder(db, ev, item["message"], sender_name, today, index, now)
                _log(db, ev, sender, sender_name, _in_app_detail(name, ev["skip_reason"]), now)
                results[index] = {
                    "project_id": project.id,
                    "node_no": node.node_no,
                    "outcome": "in_app_only",
                    "message": _in_app_message(name, ev["skip_reason"]),
                    "recipient_name": name,
                }
            pending.append(
                {
                    "index": index,
                    "ev": ev,
                    "content": item["message"],
                    "row": row,
                    "channel": channel,
                }
            )
        db.commit()
    except Exception:
        db.rollback()
        raise

    to_send = [p for p in pending if p["channel"] == "dingtalk"]
    sent: dict[int, tuple[bool, str | None]] = {}
    if to_send:
        def task(p: dict[str, Any]) -> tuple[int, tuple[bool, str | None]]:
            node = p["ev"]["node"]
            project = p["ev"]["project"]
            title = f"【项目跟踪】叮一下：{node.name}｜{project.name}"
            return p["index"], _call_send(settings, p["ev"]["target"], title, p["content"])

        if len(to_send) == 1:
            index, outcome = task(to_send[0])
            sent[index] = outcome
        else:
            with ThreadPoolExecutor(max_workers=5) as pool:
                for index, outcome in pool.map(task, to_send):
                    sent[index] = outcome

    try:
        done_at = utcnow()
        for p in to_send:
            index = p["index"]
            ev = p["ev"]
            node, project = ev["node"], ev["project"]
            name = ev["name"]
            ok, reason = sent[index]
            if ok:
                _add_reminder(db, ev, p["content"], sender_name, today, index, done_at)
                _log(db, ev, sender, sender_name, f"叮一下 → {name}（钉钉成功＋站内）", done_at)
                results[index] = {
                    "project_id": project.id,
                    "node_no": node.node_no,
                    "outcome": "sent",
                    "message": f"已叮 {name}",
                    "recipient_name": name,
                }
            else:
                db.delete(p["row"])
                _add_reminder(db, ev, p["content"], sender_name, today, index, done_at)
                _log(
                    db, ev, sender, sender_name,
                    f"叮一下 → {name}（钉钉失败：{reason}，已发站内提醒）", done_at,
                )
                results[index] = {
                    "project_id": project.id,
                    "node_no": node.node_no,
                    "outcome": "failed",
                    "message": f"钉钉发送失败：{reason}（已发站内提醒）",
                    "recipient_name": name,
                }
        db.commit()
    except Exception:
        db.rollback()
        raise

    sender_today_count = db.scalar(
        select(func.count(DingSend.id)).where(
            DingSend.sender_account_id == sender.id,
            DingSend.created_at >= day_start,
        )
    )
    return {
        "results": [results[i] for i in range(len(items))],
        "sender_today_count": int(sender_today_count or 0),
    }
