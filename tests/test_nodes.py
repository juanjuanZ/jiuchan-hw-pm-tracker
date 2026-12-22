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
    assert NODE_TEMPLATE[27].role == "部门经理"


EXPECTED_TEMPLATE_28 = [
    (1, "PRD/MRD", "产品经理"),
    (2, "方案论证", "部门经理"),
    (3, "项目计划", "项目经理"),
    (4, "设计需求文档", "产品经理"),
    (5, "设计提案", "产品经理"),
    (6, "验收报告", "产品经理"),
    (7, "设计图纸", "结构工程师"),
    (8, "设计评审", "结构工程师"),
    (9, "结构手板", "结构工程师"),
    (10, "正式生产资料", "结构工程师"),
    (11, "原理图/layout", "硬件开发工程师"),
    (12, "设计评审", "部门经理"),
    (13, "硬件样片", "硬件开发工程师"),
    (14, "正式生产资料", "硬件开发工程师"),
    (15, "硬件验证程序", "嵌入式软件工程师"),
    (16, "正式生产资料", "嵌入式软件工程师"),
    (17, "验收报告", "品质主管"),
    (18, "交互协议对接", "嵌入式软件工程师"),
    (19, "联调寄样测试环境", "项目经理"),
    (20, "评审/封样/归档", "部门经理"),
    (21, "小批物料采购", "项目经理"),
    (22, "试产/报告", "生产总监"),
    (23, "测试验收改善", "部门经理"),
    (24, "OTA升级固件", "嵌入式软件工程师"),
    (25, "联调寄样正式环境", "项目经理"),
    (26, "测试验收要求", "项目经理"),
    (27, "SAAS回归测试", "品质主管"),
    (28, "验收/封样/归档", "部门经理"),
]


def test_node_template_matches_28_node_checklist():
    assert [(n.node_no, n.name, n.role) for n in NODE_TEMPLATE] == EXPECTED_TEMPLATE_28


def test_status_enums():
    assert PROJECT_STATUSES == ("进行中", "后续工作", "暂停中", "已完成", "停止")
    assert NODE_STATUSES == ("未开始", "进行中", "已完成", "不适用")
