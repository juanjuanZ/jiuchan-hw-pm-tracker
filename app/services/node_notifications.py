"""节点完成联动通知：校验、站内提醒写入、钉钉/邮件外发与操作日志摘要。

凭据只读环境配置，绝不打印/记录；外发失败只记异常简类名，不影响节点保存。
"""

from __future__ import annotations

import html
import json
import re
import smtplib
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from datetime import date, datetime, timezone
from email.message import EmailMessage
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.db import utcnow
from app.models import Admin, NodeAttachment, Project, ProjectNode, Reminder, Staff
from app.services import metrics
from app.services.operation_logs import actor_name, record_operation

NODE_DONE_TYPE = "node_done"
TIMEOUT_CAP_SECONDS = 5
DINGTOKEN_URL = "https://api.dingtalk.com/v1.0/oauth2/accessToken"
DINGTALK_SEND_URL = (
    "https://oapi.dingtalk.com/topapi/message/corpconversation/asyncsend_v2"
)
_EMAIL_RE = re.compile(
    r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$"
)
_TOKEN_CACHE: dict[str, tuple[str, float]] = {}


def normalize_material_url(value: str | None) -> str | None:
    text = (value or "").strip()
    if not text:
        return None
    if len(text) > 500:
        raise ValueError(f"输出资料链接不能超过 500 字（当前 {len(text)} 字）")
    try:
        parts = urllib.parse.urlsplit(text)
    except ValueError as exc:
        raise ValueError(
            "输出资料链接需以 http:// 或 https:// 开头且是有效地址（如 https://example.com/doc）"
        ) from exc
    if (
        any(ch.isspace() for ch in text)
        or parts.scheme not in ("http", "https")
        or not parts.netloc
    ):
        raise ValueError(
            "输出资料链接需以 http:// 或 https:// 开头且是有效地址（如 https://example.com/doc）"
        )
    return text


def validate_email(value: str | None) -> str | None:
    text = (value or "").strip()
    if not text:
        return None
    if len(text) > 254 or not _EMAIL_RE.fullmatch(text):
        raise ValueError("邮箱格式不正确，例如 name@example.com")
    return text


def build_event(
    *,
    db: Session,
    project: Project,
    node: ProjectNode,
    before: dict[str, Any],
    operator: str,
    operator_account_id: int | None,
    source: str,
    occurred_at: datetime,
    actual_date: date | None = None,
) -> dict[str, Any]:
    resolved_date = actual_date or node.actual_date or metrics.today_shanghai()
    attachment_count = db.scalar(
        select(func.count())
        .select_from(NodeAttachment)
        .where(NodeAttachment.node_id == node.id)
    )
    return {
        "project_id": project.id,
        "project_no": project.project_no,
        "project_name": project.name,
        "project_model": project.model,
        "node_id": node.id,
        "node_no": node.node_no,
        "node_name": node.name,
        "phase": node_phase(node.node_no),
        "owner_role": node.owner_role,
        "owner_name": node.owner_name,
        "owner_account_id": node.owner_account_id,
        "owner_account_id_before": before.get("owner_account_id"),
        "owner_name_before": before.get("owner_name"),
        "reviewer_account_id": node.reviewer_account_id,
        "reviewer_name": node.reviewer_name,
        "material_url": node.material_url,
        "attachment_count": int(attachment_count or 0),
        "actual_date": resolved_date.isoformat(),
        "operator": operator,
        "operator_account_id": operator_account_id,
        "source": source,
        "occurred_at": occurred_at.isoformat(),
    }


def node_phase(node_no: int) -> str:
    from app.services.reminders import PHASE_BY_NODE_NO

    return PHASE_BY_NODE_NO.get(node_no, "")


def _resolve_recipients(
    db: Session, event: dict[str, Any]
) -> tuple[list[dict[str, Any]], list[dict[str, str]], str | None]:
    candidates: list[int | None] = [event.get("owner_account_id")]
    owner_skip_reason: str | None = None
    if event.get("source") == "导入" and event.get("owner_account_id") is None:
        same_name = (event.get("owner_name") or "") == (event.get("owner_name_before") or "")
        before_name = event.get("owner_name_before")
        if same_name and event.get("owner_account_id_before") is not None:
            # 导入会把节点 owner_account_id 置空；仅本次通知沿用导入前账号，不回写
            candidates[0] = event.get("owner_account_id_before")
        elif before_name is None or same_name:
            owner_skip_reason = "导入前无账号"
        else:
            owner_skip_reason = "导入更改姓名无账号"
    candidates.append(event.get("reviewer_account_id"))
    recipients: list[dict[str, Any]] = []
    skipped: list[dict[str, str]] = []
    seen: set[int] = set()
    for account_id in candidates:
        if account_id is None:
            continue
        account = db.get(Admin, account_id)
        if account is None:
            skipped.append({"name": f"账号 #{account_id}", "reason": "账号不存在"})
            continue
        if not account.is_active:
            skipped.append({"name": actor_name(account), "reason": "账号停用"})
            continue
        if account.id in seen:
            continue
        seen.add(account.id)
        recipients.append({"account_id": account.id, "name": actor_name(account)})
    return recipients, skipped, owner_skip_reason


def create_in_app(db: Session, event: dict[str, Any]) -> dict[str, Any]:
    """与节点保存同事务写入站内通知；返回收件人清单写回 event 供后台外发使用。"""
    recipients, skipped, owner_skip_reason = _resolve_recipients(db, event)
    event["recipients"] = recipients
    event["skipped_accounts"] = skipped
    event["owner_skip_reason"] = owner_skip_reason
    now = utcnow()
    # shortcut: 微秒十六进制做 period_key（≤16 字符），避免同秒重复完成撞唯一键
    period_key = f"d{int(now.replace(tzinfo=timezone.utc).timestamp() * 1_000_000):x}"
    plan_date = date.fromisoformat(event["actual_date"])
    for recipient in recipients:
        db.add(
            Reminder(
                account_id=recipient["account_id"],
                project_id=event["project_id"],
                node_id=event["node_id"],
                reminder_type=NODE_DONE_TYPE,
                plan_date=plan_date,
                period_key=period_key,
                days=0,
                project_no=event["project_no"],
                project_name=event["project_name"],
                project_model=event["project_model"],
                node_no=event["node_no"],
                node_name=event["node_name"],
                phase=event["phase"],
                owner_role=event["owner_role"],
                owner_name=event["owner_name"],
                material_url=event["material_url"],
                operator_name=event["operator"],
                attachment_count=event.get("attachment_count"),
                created_at=now,
            )
        )
    return event


def notify_node_done(
    db: Session, event: dict[str, Any], pending_notifications: list | None = None
) -> dict[str, Any]:
    create_in_app(db, event)
    if pending_notifications is not None:
        pending_notifications.append(event)
    return event


def message_title(event: dict[str, Any]) -> str:
    return f"【项目跟踪】{event['node_name']} 已完成｜{event['project_name']}"


def message_lines(event: dict[str, Any]) -> list[str]:
    lines = [
        f"{event['project_name']} · 节点 #{event['node_no']} {event['node_name']}",
        f"完成日期：{event['actual_date']} ｜ 操作人：{event['operator']}",
    ]
    if event.get("material_url"):
        lines.append(f"资料：[查看资料]({event['material_url']})")
    count = event.get("attachment_count") or 0
    if count > 0:
        lines.append(f"资料附件：{count} 个（到项目详情查看）")
    return lines


def message_text(event: dict[str, Any]) -> str:
    return "\n".join(message_lines(event))


def message_html(event: dict[str, Any]) -> str:
    lines = message_lines(event)
    rows = [f"<p>{html.escape(lines[0])}</p>", f"<p>{html.escape(lines[1])}</p>"]
    if event.get("material_url"):
        escaped = html.escape(event["material_url"], quote=True)
        rows.append(
            f'<p>资料：<a href="{escaped}" target="_blank" rel="noopener">查看资料</a></p>'
        )
    count = event.get("attachment_count") or 0
    if count > 0:
        rows.append(f"<p>资料附件：{count} 个（到项目详情查看）</p>")
    return "".join(rows)


def _timeout(value: Any) -> float:
    try:
        seconds = float(value)
    except (TypeError, ValueError):
        seconds = TIMEOUT_CAP_SECONDS
    return min(max(seconds, 0.1), float(TIMEOUT_CAP_SECONDS))


def _error_reason(exc: Exception) -> str:
    if isinstance(exc, (TimeoutError, socket.timeout)):
        return "超时"
    if isinstance(exc, urllib.error.HTTPError):
        return f"HTTP {exc.code}"
    if isinstance(exc, urllib.error.URLError):
        if isinstance(exc.reason, (TimeoutError, socket.timeout)):
            return "超时"
        return "URLError"
    if isinstance(exc, RuntimeError) and re.fullmatch(r"HTTP \d+", str(exc)):
        return str(exc)
    if isinstance(exc, smtplib.SMTPException):
        return "SMTP"
    return type(exc).__name__


def _http_post_json(url: str, payload: dict[str, Any], timeout: float, headers=None) -> dict:
    request = urllib.request.Request(
        url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json", **(headers or {})},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        status = getattr(response, "status", 200)
        if not 200 <= status < 300:
            raise RuntimeError(f"HTTP {status}")
        body = response.read().decode("utf-8") or "{}"
        try:
            return json.loads(body)
        except ValueError:
            return {}


def _dingtalk_access_token(settings: Settings, timeout: float) -> str:
    key = settings.dingtalk_client_id.strip()
    cached = _TOKEN_CACHE.get(key)
    if cached and cached[1] > time.time():
        return cached[0]
    data = _http_post_json(
        DINGTOKEN_URL,
        {
            "appKey": settings.dingtalk_client_id.strip(),
            "appSecret": settings.dingtalk_client_secret.strip(),
        },
        timeout,
    )
    token = str(data.get("accessToken") or data.get("access_token") or "")
    if not token:
        raise RuntimeError("no_token")
    expire = int(data.get("expireIn") or data.get("expires_in") or 7200)
    _TOKEN_CACHE[key] = (token, time.time() + max(expire - 60, 60))
    return token


def send_dingtalk(settings: Settings, userid: str, title: str, content: str) -> None:
    mode = settings.dingtalk_mode.strip().lower()
    timeout = _timeout(settings.dingtalk_timeout_seconds)
    if mode == "relay":
        headers = {}
        token = settings.dingtalk_relay_token.strip()
        if token:
            headers["Authorization"] = f"Bearer {token}"
        _http_post_json(
            settings.dingtalk_relay_url.strip(),
            {"userid": userid, "title": title, "content": content},
            timeout,
            headers,
        )
        return
    token = _dingtalk_access_token(settings, timeout)
    url = f"{DINGTALK_SEND_URL}?access_token={urllib.parse.quote(token)}"
    _http_post_json(
        url,
        {
            "agent_id": settings.dingtalk_agent_id.strip(),
            "userid_list": userid,
            "msg": json.dumps(
                {"msgtype": "text", "text": {"content": f"{title}\n{content}"}},
                ensure_ascii=False,
            ),
        },
        timeout,
    )


def send_email(
    settings: Settings, to_addr: str, title: str, body_text: str, body_html: str
) -> None:
    host = settings.smtp_host.strip()
    port = int(settings.smtp_port)
    security = (settings.smtp_security or "starttls").strip().lower()
    timeout = _timeout(settings.smtp_timeout_seconds)
    from_addr = settings.smtp_from.strip() or settings.smtp_username.strip()
    message = EmailMessage()
    message["Subject"] = title
    message["From"] = from_addr
    message["To"] = to_addr
    message.set_content(body_text)
    message.add_alternative(body_html, subtype="html")
    if security == "ssl":
        client: smtplib.SMTP = smtplib.SMTP_SSL(host, port, timeout=timeout)
    else:
        client = smtplib.SMTP(host, port, timeout=timeout)
    try:
        if security == "starttls":
            client.ehlo()
            client.starttls()
            client.ehlo()
        username = settings.smtp_username.strip()
        if username:
            client.login(username, settings.smtp_password)
        client.send_message(message)
    finally:
        try:
            client.quit()
        except Exception:
            pass


def _dingtalk_skip_or_target(
    settings: Settings, staff: Staff | None
) -> tuple[str | None, str | None]:
    mode = settings.dingtalk_mode.strip().lower()
    if mode not in ("relay", "app"):
        return None, "未配置"
    if mode == "relay":
        if not settings.dingtalk_relay_url.strip():
            return None, "未配置"
        override = settings.dingtalk_relay_userid.strip()
        if override:
            return override, None
    elif not (
        settings.dingtalk_client_id.strip()
        and settings.dingtalk_client_secret.strip()
        and settings.dingtalk_agent_id.strip()
    ):
        return None, "未配置"
    if staff is None:
        return None, "未关联人员"
    userid = (staff.dingtalk_userid or "").strip()
    if not userid:
        return None, "无钉钉 UserID"
    return userid, None


def _email_config_error(settings: Settings) -> str | None:
    if not settings.smtp_host.strip():
        return "未配置"
    if not (settings.smtp_from.strip() or settings.smtp_username.strip()):
        return "未配置发件人"
    return None


def _contact_for(db: Session, account_id: int) -> Staff | None:
    account = db.get(Admin, account_id)
    if account is None or account.staff_id is None:
        return None
    return db.get(Staff, account.staff_id)


def _channel_summary(label: str, results: list[tuple[str, str, str | None]]) -> str:
    if not results:
        return f"{label} 跳过"
    success = sum(1 for _, status, _ in results if status == "success")
    failed = Counter(reason or "" for _, status, reason in results if status == "failed")
    skipped = Counter(reason or "" for _, status, reason in results if status == "skip")
    parts: list[str] = []
    if success:
        parts.append(f"成功 {success}")
    if failed:
        parts.append(f"失败 {sum(failed.values())}（{'、'.join(failed)}）")
    if skipped:
        parts.append(f"跳过 {sum(skipped.values())}（{'、'.join(skipped)}）")
    return f"{label} {'／'.join(parts)}" if parts else f"{label} 跳过"


def summary_detail(
    event: dict[str, Any],
    dingtalk_results: list[tuple[str, str, str | None]],
    email_results: list[tuple[str, str, str | None]],
) -> str:
    recipients = event.get("recipients") or []
    names = "、".join(item["name"] for item in recipients)
    head = f"节点完成通知：收件人 {len(recipients)}（{names or '无收件账号'}）"
    skipped = event.get("skipped_accounts") or []
    if skipped:
        head += "；跳过账号：" + "、".join(
            f"{item['name']}（{item['reason']}）" for item in skipped
        )
    if event.get("owner_skip_reason"):
        head += f"；负责人跳过（{event['owner_skip_reason']}）"
    in_app = f"站内 成功 {len(recipients)}" if recipients else "站内 跳过"
    return "；".join(
        [
            head,
            in_app,
            _channel_summary("钉钉", dingtalk_results),
            _channel_summary("邮件", email_results),
        ]
    )


def _deliver(db: Session, settings: Settings, event: dict[str, Any]) -> None:
    recipients = event.get("recipients") or []
    title = message_title(event)
    text = message_text(event)
    html_body = message_html(event)
    dingtalk_results: list[tuple[str, str, str | None]] = []
    email_results: list[tuple[str, str, str | None]] = []
    email_config_error = _email_config_error(settings)
    for recipient in recipients:
        name = recipient["name"]
        staff = _contact_for(db, recipient["account_id"])
        target, skip_reason = _dingtalk_skip_or_target(settings, staff)
        if target is None:
            dingtalk_results.append((name, "skip", skip_reason))
        else:
            try:
                send_dingtalk(settings, target, title, text)
                dingtalk_results.append((name, "success", None))
            except Exception as exc:  # noqa: BLE001 - 单次外发失败隔离
                dingtalk_results.append((name, "failed", _error_reason(exc)))
        if email_config_error is not None:
            email_results.append((name, "skip", email_config_error))
        elif staff is None:
            email_results.append((name, "skip", "未关联人员"))
        elif not (staff.email or "").strip():
            email_results.append((name, "skip", "无邮箱"))
        else:
            try:
                send_email(settings, staff.email.strip(), title, text, html_body)
                email_results.append((name, "success", None))
            except Exception as exc:  # noqa: BLE001 - 单次外发失败隔离
                email_results.append((name, "failed", _error_reason(exc)))
    detail = summary_detail(event, dingtalk_results, email_results)
    record_operation(
        db,
        module="提醒与工作台",
        action="其他",
        target_type="node",
        target_name=f"#{event['node_no']} {event['node_name']}",
        operator=event["operator"],
        operator_account_id=event["operator_account_id"],
        project_id=event["project_id"],
        node_no=event["node_no"],
        detail=detail,
        source=event["source"],
        created_at=utcnow(),
    )
    db.commit()


def deliver_external(
    bind: Any, event: dict[str, Any], settings: Settings | None = None
) -> None:
    """响应后的后台任务：发送钉钉/邮件并写摘要；任何异常不冒泡。"""
    from sqlalchemy.orm import Session as OrmSession

    try:
        resolved = settings or get_settings()
        with OrmSession(bind=bind) as db:
            try:
                _deliver(db, resolved, event)
            except Exception:  # noqa: BLE001 - 外发失败不影响节点保存
                db.rollback()
    except Exception:  # noqa: BLE001 - 后台任务不外抛
        pass
