"""自动口径纯函数：全部读时从 28 节点计算，today 由调用方注入。"""

from datetime import date, datetime, timedelta, timezone
from fractions import Fraction
from zoneinfo import ZoneInfo

from app.nodes import NODE_STATUS_DONE, NODE_STATUS_NA, NODE_TEMPLATE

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
PHASE_WEIGHTS = {"立项": 10, "EVT": 50, "DVT": 40}


def today_shanghai() -> date:
    return datetime.now(SHANGHAI_TZ).date()


def is_pending(status: str) -> bool:
    return status not in (NODE_STATUS_DONE, NODE_STATUS_NA)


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


def node_progress_pct(node) -> int | None:
    """单节点进度：不适用→None；已完成=100；其余取 node_progress，空按 0。"""
    if node.status == NODE_STATUS_NA:
        return None
    if node.status == NODE_STATUS_DONE:
        return 100
    return node.node_progress or 0


def average_pct(pcts) -> int | None:
    """适用节点进度平均（首页节点平均进度），half-up 四舍五入；无适用节点→None。"""
    values = [pct for pct in pcts if pct is not None]
    if not values:
        return None
    count = len(values)
    # 四舍五入（half-up）：floor(sum/count + 0.5)
    return (2 * sum(values) + count) // (2 * count)


def progress_pct(nodes) -> int | None:
    """项目进度：阶段加权（立项 10% / EVT 50% / DVT 40%），空阶段权重归一，half-up。"""
    by_no = {node.node_no: node for node in nodes if node.node_no in ALL_NODE_NOS}
    weighted = Fraction(0)
    total_weight = 0
    for phase in PHASES:
        values = []
        for node_no in PHASE_NODES[phase]:
            node = by_no.get(node_no)
            pct = node_progress_pct(node) if node is not None else 0
            if pct is not None:
                values.append(max(0, min(100, pct)))
        if not values:
            continue
        weight = PHASE_WEIGHTS[phase]
        weighted += Fraction(weight * sum(values), len(values))
        total_weight += weight
    if total_weight == 0:
        return None
    score = weighted / total_weight
    rounded = (2 * score.numerator + score.denominator) // (2 * score.denominator)
    return max(0, min(100, rounded))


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
            "completed": sum(1 for status in phase_statuses if status == NODE_STATUS_DONE),
            "applicable": sum(1 for status in phase_statuses if status != NODE_STATUS_NA),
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
