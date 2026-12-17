"""自动口径纯函数：全部读时从 28 节点计算，today 由调用方注入。"""

from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from app.nodes import NODE_TEMPLATE

try:
    SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")
except Exception:  # noqa: BLE001 - 缺 tzdata 时退回固定 UTC+8
    SHANGHAI_TZ = timezone(timedelta(hours=8))

PHASES = ("立项", "EVT", "DVT")
RUNNING_STATUSES = ("进行中", "暂停中")
PHASE_NODES = {
    phase: tuple(node.node_no for node in NODE_TEMPLATE if node.phase == phase)
    for phase in PHASES
}
ALL_NODE_NOS = tuple(node.node_no for node in NODE_TEMPLATE)


def today_shanghai() -> date:
    return datetime.now(SHANGHAI_TZ).date()


def is_pending(status: str) -> bool:
    return status not in ("已完成", "不适用")


def is_running(status: str) -> bool:
    return status in RUNNING_STATUSES


def _status_map(nodes) -> dict[int, str]:
    statuses = {node_no: "未开始" for node_no in ALL_NODE_NOS}
    for node in nodes:
        if node.node_no in statuses:
            statuses[node.node_no] = node.status
    return statuses


def current_stage(nodes) -> str:
    statuses = _status_map(nodes)
    for phase in PHASES:
        if any(is_pending(statuses[node_no]) for node_no in PHASE_NODES[phase]):
            return phase
    return "全部阶段完成"


def progress_pct(nodes) -> int | None:
    statuses = _status_map(nodes)
    completed = sum(1 for status in statuses.values() if status == "已完成")
    applicable = sum(1 for status in statuses.values() if status != "不适用")
    if applicable == 0:
        return None
    # 四舍五入（half-up）：floor(completed*100/applicable + 0.5)
    return (completed * 200 + applicable) // (2 * applicable)


def lagging_nodes(nodes, today: date) -> int:
    return sum(
        1
        for node in nodes
        if is_pending(node.status) and node.plan_date is not None and node.plan_date < today
    )


def phase_progress(nodes) -> dict[str, dict[str, int]]:
    statuses = _status_map(nodes)
    result: dict[str, dict[str, int]] = {}
    for phase in PHASES:
        phase_statuses = [statuses[node_no] for node_no in PHASE_NODES[phase]]
        result[phase] = {
            "completed": sum(1 for status in phase_statuses if status == "已完成"),
            "applicable": sum(1 for status in phase_statuses if status != "不适用"),
        }
    return result


def has_due_soon_node(nodes, today: date) -> bool:
    window_end = today + timedelta(days=7)
    return any(
        is_pending(node.status)
        and node.plan_date is not None
        and today <= node.plan_date <= window_end
        for node in nodes
    )


def project_flags(
    status: str, plan_finish_date: date | None, lagging_count: int, today: date
) -> dict[str, bool]:
    unfinished = status not in ("已完成", "停止")
    return {
        "is_lagging": lagging_count > 0,
        "is_overdue": (
            plan_finish_date is not None
            and plan_finish_date < today
            and unfinished
        ),
        "is_due_soon": (
            plan_finish_date is not None
            and today <= plan_finish_date <= today + timedelta(days=7)
            and unfinished
        ),
    }
