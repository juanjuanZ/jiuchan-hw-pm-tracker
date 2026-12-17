from app.nodes import NODE_COUNT, NODE_STATUSES, NODE_TEMPLATE, PROJECT_STATUSES


def test_node_template_shape():
    assert NODE_COUNT == 28
    assert len(NODE_TEMPLATE) == 28
    assert [node.node_no for node in NODE_TEMPLATE] == list(range(1, 29))
    assert {node.phase for node in NODE_TEMPLATE} == {"立项", "EVT", "DVT"}
    assert [node.node_no for node in NODE_TEMPLATE if node.phase == "立项"] == [1, 2, 3]
    assert [node.node_no for node in NODE_TEMPLATE if node.phase == "EVT"] == list(range(4, 21))
    assert [node.node_no for node in NODE_TEMPLATE if node.phase == "DVT"] == list(range(21, 29))


def test_node_template_names_and_roles():
    assert NODE_TEMPLATE[0].name == "PRD/MRD"
    assert NODE_TEMPLATE[0].role == "产品经理"
    # 同名节点按列位区分
    assert NODE_TEMPLATE[7].name == "设计评审"
    assert NODE_TEMPLATE[11].name == "设计评审"
    assert NODE_TEMPLATE[9].name == "正式生产资料"
    assert NODE_TEMPLATE[13].name == "正式生产资料"
    assert NODE_TEMPLATE[15].name == "正式生产资料"
    assert NODE_TEMPLATE[27].name == "验收/封样/归档"
    assert NODE_TEMPLATE[27].role == "研发经理"


def test_status_enums():
    assert PROJECT_STATUSES == ("进行中", "后续工作", "暂停中", "已完成", "停止")
    assert NODE_STATUSES == ("未开始", "进行中", "已完成", "不适用")
