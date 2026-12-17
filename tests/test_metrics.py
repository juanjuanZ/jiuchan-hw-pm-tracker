from datetime import date, timedelta
from types import SimpleNamespace

from app.nodes import NODE_TEMPLATE
from app.services import metrics

TODAY = date(2026, 12, 17)


def _nodes(default_status="未开始", overrides=None):
    overrides = overrides or {}
    result = []
    for template in NODE_TEMPLATE:
        spec = overrides.get(template.node_no, {})
        result.append(
            SimpleNamespace(
                node_no=template.node_no,
                status=spec.get("status", default_status),
                plan_date=spec.get("plan_date"),
                actual_date=None,
            )
        )
    return result


def _applicable_nodes(completed: int, total: int):
    overrides = {
        node_no: {"status": "已完成" if node_no <= completed else "未开始"}
        for node_no in range(1, total + 1)
    }
    return _nodes("不适用", overrides)


def test_current_stage_earliest_gap_and_all_done():
    assert metrics.current_stage(_nodes()) == "立项"

    overrides = {node_no: {"status": "已完成"} for node_no in (1, 2, 3)}
    assert metrics.current_stage(_nodes(overrides=overrides)) == "EVT"

    overrides = {node_no: {"status": "已完成"} for node_no in range(1, 21)}
    assert metrics.current_stage(_nodes(overrides=overrides)) == "DVT"

    overrides = {node_no: {"status": "已完成"} for node_no in range(1, 29)}
    assert metrics.current_stage(_nodes(overrides=overrides)) == "全部阶段完成"

    assert metrics.current_stage(_nodes("不适用")) == "全部阶段完成"

    # 不适用不算缺口
    overrides = {
        1: {"status": "已完成"},
        2: {"status": "不适用"},
        3: {"status": "未开始"},
    }
    assert metrics.current_stage(_nodes(overrides=overrides)) == "立项"

    overrides = {
        1: {"status": "已完成"},
        2: {"status": "已完成"},
        3: {"status": "不适用"},
        4: {"status": "未开始"},
    }
    assert metrics.current_stage(_nodes(overrides=overrides)) == "EVT"

    # EVT 段全部已完成或不适用时跳过 EVT
    overrides = {node_no: {"status": "已完成"} for node_no in (1, 2, 3)}
    for node_no in range(4, 21):
        overrides[node_no] = {"status": "不适用" if node_no % 2 == 0 else "已完成"}
    assert metrics.current_stage(_nodes(overrides=overrides)) == "DVT"


def test_progress_pct_half_up_and_zero_denominator():
    assert metrics.progress_pct(_applicable_nodes(1, 8)) == 13
    assert metrics.progress_pct(_applicable_nodes(5, 8)) == 63
    assert metrics.progress_pct(_applicable_nodes(2, 8)) == 25
    assert metrics.progress_pct(_applicable_nodes(0, 8)) == 0
    assert metrics.progress_pct(_applicable_nodes(8, 8)) == 100
    assert metrics.progress_pct(_applicable_nodes(0, 0)) is None
    assert metrics.progress_pct(_nodes("已完成")) == 100


def test_lagging_nodes_rules():
    overrides = {
        1: {"status": "未开始", "plan_date": TODAY - timedelta(days=1)},
        2: {"status": "进行中", "plan_date": TODAY},
        3: {"status": "未开始", "plan_date": TODAY + timedelta(days=1)},
        4: {"status": "未开始", "plan_date": None},
        5: {"status": "已完成", "plan_date": TODAY - timedelta(days=1)},
        6: {"status": "不适用", "plan_date": TODAY - timedelta(days=1)},
        7: {"status": "进行中", "plan_date": TODAY - timedelta(days=1)},
    }
    assert metrics.lagging_nodes(_nodes(overrides=overrides), TODAY) == 2
    assert metrics.lagging_nodes(_nodes("已完成"), TODAY) == 0


def test_phase_progress_counts_completed_and_applicable():
    overrides = {
        1: {"status": "已完成"},
        2: {"status": "不适用"},
        3: {"status": "未开始"},
        4: {"status": "已完成"},
        5: {"status": "已完成"},
        6: {"status": "不适用"},
    }
    for node_no in range(21, 29):
        overrides[node_no] = {"status": "不适用"}
    assert metrics.phase_progress(_nodes(overrides=overrides)) == {
        "立项": {"completed": 1, "applicable": 2},
        "EVT": {"completed": 2, "applicable": 16},
        "DVT": {"completed": 0, "applicable": 0},
    }


def test_has_due_soon_node_window_and_statuses():
    def only(node_status, plan_date):
        return _nodes(
            "不适用",
            {4: {"status": node_status, "plan_date": plan_date}},
        )

    assert metrics.has_due_soon_node(only("未开始", TODAY), TODAY) is True
    assert metrics.has_due_soon_node(only("进行中", TODAY + timedelta(days=7)), TODAY) is True
    assert metrics.has_due_soon_node(only("未开始", TODAY - timedelta(days=1)), TODAY) is False
    assert metrics.has_due_soon_node(only("未开始", TODAY + timedelta(days=8)), TODAY) is False
    assert metrics.has_due_soon_node(only("未开始", None), TODAY) is False
    assert metrics.has_due_soon_node(only("已完成", TODAY), TODAY) is False
    assert metrics.has_due_soon_node(only("不适用", TODAY), TODAY) is False


def test_project_flags_boundaries():
    def flags(status, plan_finish_date, lagging_count=0):
        return metrics.project_flags(status, plan_finish_date, lagging_count, TODAY)

    assert flags("进行中", None, 1) == {
        "is_lagging": True,
        "is_overdue": False,
        "is_due_soon": False,
    }
    assert flags("进行中", TODAY - timedelta(days=1)) == {
        "is_lagging": False,
        "is_overdue": True,
        "is_due_soon": False,
    }
    assert flags("进行中", TODAY)["is_due_soon"] is True
    assert flags("进行中", TODAY)["is_overdue"] is False
    assert flags("进行中", TODAY + timedelta(days=7))["is_due_soon"] is True
    assert flags("进行中", TODAY + timedelta(days=8)) == {
        "is_lagging": False,
        "is_overdue": False,
        "is_due_soon": False,
    }
    # 后续工作仍算未完成；已完成／停止不算逾期或临期
    assert flags("后续工作", TODAY - timedelta(days=1))["is_overdue"] is True
    assert flags("暂停中", TODAY)["is_due_soon"] is True
    assert flags("已完成", TODAY - timedelta(days=1))["is_overdue"] is False
    assert flags("已完成", TODAY)["is_due_soon"] is False
    assert flags("停止", TODAY - timedelta(days=1))["is_overdue"] is False
    assert flags("停止", TODAY)["is_due_soon"] is False
