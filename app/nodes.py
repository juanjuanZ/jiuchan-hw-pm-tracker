"""28 节点模板（产品核对表，单一只读常量）与状态枚举。"""

from dataclasses import dataclass

PROJECT_STATUSES = ("进行中", "后续工作", "暂停中", "已完成", "停止")
NODE_STATUSES = ("未开始", "进行中", "已完成", "不适用")
NODE_STATUS_DONE = "已完成"
NODE_STATUS_NA = "不适用"
NODE_COUNT = 28
NODE_ROLES: tuple[str, ...] = (
    "产品经理",
    "研发经理",
    "PM",
    "ID",
    "结构",
    "硬件",
    "嵌入式",
    "测试",
    "生产总监",
    "软件PM",
)


@dataclass(frozen=True)
class NodeTemplate:
    node_no: int
    name: str
    role: str
    phase: str


NODE_TEMPLATE: tuple[NodeTemplate, ...] = (
    NodeTemplate(1, "PRD/MRD", "产品经理", "立项"),
    NodeTemplate(2, "方案论证", "研发经理", "立项"),
    NodeTemplate(3, "项目计划", "PM", "立项"),
    NodeTemplate(4, "设计需求文档", "产品经理", "EVT"),
    NodeTemplate(5, "设计提案", "ID", "EVT"),
    NodeTemplate(6, "验收报告", "产品经理", "EVT"),
    NodeTemplate(7, "设计图纸", "结构", "EVT"),
    NodeTemplate(8, "设计评审", "结构", "EVT"),
    NodeTemplate(9, "结构手板", "结构", "EVT"),
    NodeTemplate(10, "正式生产资料", "结构", "EVT"),
    NodeTemplate(11, "原理图/layout", "硬件", "EVT"),
    NodeTemplate(12, "设计评审", "研发经理", "EVT"),
    NodeTemplate(13, "硬件样片", "硬件", "EVT"),
    NodeTemplate(14, "正式生产资料", "硬件", "EVT"),
    NodeTemplate(15, "硬件验证程序", "嵌入式", "EVT"),
    NodeTemplate(16, "正式生产资料", "嵌入式", "EVT"),
    NodeTemplate(17, "验收报告", "测试", "EVT"),
    NodeTemplate(18, "交互协议对接", "嵌入式", "EVT"),
    NodeTemplate(19, "联调寄样测试环境", "PM", "EVT"),
    NodeTemplate(20, "评审/封样/归档", "研发经理", "EVT"),
    NodeTemplate(21, "小批物料采购", "PM", "DVT"),
    NodeTemplate(22, "试产/报告", "生产总监", "DVT"),
    NodeTemplate(23, "测试验收改善", "研发经理", "DVT"),
    NodeTemplate(24, "OTA升级固件", "嵌入式", "DVT"),
    NodeTemplate(25, "联调寄样正式环境", "PM", "DVT"),
    NodeTemplate(26, "测试验收要求", "软件PM", "DVT"),
    NodeTemplate(27, "SAAS回归测试", "测试", "DVT"),
    NodeTemplate(28, "验收/封样/归档", "研发经理", "DVT"),
)

NODE_NAMES: tuple[str, ...] = tuple(node.name for node in NODE_TEMPLATE)
