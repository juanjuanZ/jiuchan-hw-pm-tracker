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
                node_progress=spec.get("node_progress"),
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


def test_progress_pct_phase_weighted_zero_denominator_and_missing_nodes():
    # 仅节点 1–8 适用，其余不适用；DVT 剔除后按 10:50 归一
    assert metrics.progress_pct(_applicable_nodes(1, 8)) == 6  # (10×100/3)/60
    assert metrics.progress_pct(_applicable_nodes(5, 8)) == 50  # (10×100+50×40)/60
    assert metrics.progress_pct(_applicable_nodes(2, 8)) == 11  # (10×200/3)/60
    assert metrics.progress_pct(_applicable_nodes(0, 8)) == 0
    assert metrics.progress_pct(_applicable_nodes(8, 8)) == 100
    assert metrics.progress_pct(_applicable_nodes(0, 0)) is None
    assert metrics.progress_pct(_nodes("已完成")) == 100
    # 模板节点全缺失按 0 计入各阶段分母 → 0
    assert metrics.progress_pct([]) == 0


def test_progress_pct_defaults_unstarted_null_to_zero():
    assert metrics.progress_pct(_nodes()) == 0


def test_progress_pct_done_is_100_and_uses_node_progress():
    overrides = {
        1: {"status": "已完成", "node_progress": None},
        2: {"status": "进行中", "node_progress": 50},
        3: {"status": "进行中", "node_progress": None},
    }
    # (100 + 50 + 0) / 3 = 50；已完成无视 node_progress 固定 100
    assert metrics.progress_pct(_nodes("不适用", overrides)) == 50
    assert metrics.progress_pct(
        _nodes("不适用", {1: {"status": "已完成", "node_progress": 30}})
    ) == 100


def test_progress_pct_excludes_na_and_all_na_is_none():
    overrides = {
        1: {"status": "进行中", "node_progress": 99},
        2: {"status": "进行中", "node_progress": 30},
    }
    assert metrics.progress_pct(_nodes("不适用", overrides)) == 65
    assert metrics.progress_pct(_nodes("不适用")) is None


def test_progress_pct_clamps_single_node_values():
    overrides = {
        1: {"status": "进行中", "node_progress": 150},
        2: {"status": "进行中", "node_progress": -5},
        3: {"status": "进行中", "node_progress": None},
    }
    # 单节点值截 0–100 → 100、0、0；仅立项适用 → 100/3 = 33.33 → 33
    assert metrics.progress_pct(_nodes("不适用", overrides)) == 33


def test_progress_pct_phase_weighted_examples():
    evt_two = {
        4: {"status": "进行中", "node_progress": 99},
        5: {"status": "进行中", "node_progress": 30},
    }
    # EVT (99+30)/17 = 7.588；50%×7.588 = 3.794 → 4
    assert metrics.progress_pct(_nodes(overrides=evt_two)) == 4

    initiation_done = {
        1: {"status": "已完成"},
        2: {"status": "已完成"},
        3: {"status": "已完成"},
        **evt_two,
    }
    # 立项 100%×10% + 3.794 = 13.794 → 14
    assert metrics.progress_pct(_nodes(overrides=initiation_done)) == 14


def test_progress_pct_renormalizes_when_phase_all_na():
    initiation_na = {
        **{node_no: {"status": "不适用"} for node_no in (1, 2, 3)},
        **{node_no: {"status": "已完成"} for node_no in range(4, 21)},
    }
    # 立项无适用节点：EVT 100%、DVT 0%，权重 50/(50+40) → 55.56 → 56
    assert metrics.progress_pct(_nodes(overrides=initiation_na)) == 56

    evt_na = {
        **{node_no: {"status": "已完成"} for node_no in (1, 2, 3)},
        **{node_no: {"status": "不适用"} for node_no in range(4, 21)},
    }
    # EVT 无适用节点：立项 100%、DVT 0%，权重 10/(10+40) → 20
    assert metrics.progress_pct(_nodes(overrides=evt_na)) == 20


def test_progress_pct_ignores_extra_nodes_outside_template():
    overrides = {
        4: {"status": "进行中", "node_progress": 99},
        5: {"status": "进行中", "node_progress": 30},
    }
    extra = SimpleNamespace(
        node_no=99,
        status="已完成",
        plan_date=None,
        actual_date=None,
        node_progress=100,
    )
    assert metrics.progress_pct(_nodes(overrides=overrides)) == 4
    assert metrics.progress_pct(_nodes(overrides=overrides) + [extra]) == 4


def test_progress_pct_half_up_boundaries():
    # DVT 单阶段适用：36/8 = 4.5，half-up 进位 5（Python round 会得 4）
    dvt_45 = {
        node_no: {"status": "进行中", "node_progress": 4 if node_no < 25 else 5}
        for node_no in range(21, 29)
    }
    assert metrics.progress_pct(_nodes("不适用", dvt_45)) == 5
    # 35/8 = 4.375 → 4
    dvt_below = {**dvt_45, 28: {"status": "进行中", "node_progress": 4}}
    assert metrics.progress_pct(_nodes("不适用", dvt_below)) == 4

    # 立项 3 节点合计 9 → 3%；EVT 17 节点各 60 → 60%；DVT 全不适用
    # (10×3 + 50×60) / 60 = 50.5 → 51
    weighted_half = {
        1: {"status": "进行中", "node_progress": 9},
        2: {"status": "进行中", "node_progress": 0},
        3: {"status": "进行中", "node_progress": 0},
        **{
            node_no: {"status": "进行中", "node_progress": 60}
            for node_no in range(4, 21)
        },
    }
    assert metrics.progress_pct(_nodes("不适用", weighted_half)) == 51
    weighted_below = {**weighted_half, 1: {"status": "进行中", "node_progress": 8}}
    assert metrics.progress_pct(_nodes("不适用", weighted_below)) == 50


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
