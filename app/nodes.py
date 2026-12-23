"""28 节点模板（产品核对表，单一只读常量）与状态枚举。"""

from dataclasses import dataclass

PROJECT_STATUSES = ("进行中", "后续工作", "暂停中", "已完成", "停止")
NODE_STATUSES = ("未开始", "进行中", "已完成", "不适用")
NODE_STATUS_DONE = "已完成"
NODE_STATUS_NA = "不适用"
NODE_COUNT = 28
NODE_ROLES: tuple[str, ...] = (
    "产品经理",
    "产品总监",
    "项目经理",
    "项目经理助理",
    "交付经理",
    "部门经理",
    "结构工程师",
    "硬件开发工程师",
    "嵌入式软件工程师",
    "嵌入式开发工程师",
    "PCB工程师",
    "生产总监",
    "生产经理",
    "品质主管",
    "仓库主管",
)

# 旧岗位 → 新岗位（迁移 0011 与导入/测试共用同一套口径）
ROLE_MIGRATION: dict[str, str] = {
    "产品经理": "产品经理",
    "研发经理": "部门经理",
    "PM": "项目经理",
    "软件PM": "项目经理",
    "ID": "产品经理",
    "结构": "结构工程师",
    "硬件": "硬件开发工程师",
    "嵌入式": "嵌入式软件工程师",
    "测试": "品质主管",
    "生产总监": "生产总监",
}

# 个人岗位 → 系统 15 岗位（仅明确同义别名）
ROLE_ALIASES: dict[str, str] = {
    "硬件工程师": "硬件开发工程师",
    "硬件研发工程师": "硬件开发工程师",
    "嵌入式工程师": "嵌入式开发工程师",
    "结构设计工程师": "结构工程师",
}


def normalize_system_role(text: str | None) -> str | None:
    cleaned = (text or "").strip()
    if cleaned in NODE_ROLES:
        return cleaned
    return ROLE_ALIASES.get(cleaned)


@dataclass(frozen=True)
class NodeTemplate:
    node_no: int
    name: str
    role: str
    phase: str


NODE_TEMPLATE: tuple[NodeTemplate, ...] = (
    NodeTemplate(1, "PRD/MRD", "产品经理", "立项"),
    NodeTemplate(2, "方案论证", "部门经理", "立项"),
    NodeTemplate(3, "项目计划", "项目经理", "立项"),
    NodeTemplate(4, "设计需求文档", "产品经理", "EVT"),
    NodeTemplate(5, "设计提案", "产品经理", "EVT"),
    NodeTemplate(6, "验收报告", "产品经理", "EVT"),
    NodeTemplate(7, "设计图纸", "结构工程师", "EVT"),
    NodeTemplate(8, "设计评审", "结构工程师", "EVT"),
    NodeTemplate(9, "结构手板", "结构工程师", "EVT"),
    NodeTemplate(10, "正式生产资料", "结构工程师", "EVT"),
    NodeTemplate(11, "原理图/layout", "硬件开发工程师", "EVT"),
    NodeTemplate(12, "设计评审", "部门经理", "EVT"),
    NodeTemplate(13, "硬件样片", "硬件开发工程师", "EVT"),
    NodeTemplate(14, "正式生产资料", "硬件开发工程师", "EVT"),
    NodeTemplate(15, "硬件验证程序", "嵌入式软件工程师", "EVT"),
    NodeTemplate(16, "正式生产资料", "嵌入式软件工程师", "EVT"),
    NodeTemplate(17, "验收报告", "品质主管", "EVT"),
    NodeTemplate(18, "交互协议对接", "嵌入式软件工程师", "EVT"),
    NodeTemplate(19, "联调寄样测试环境", "项目经理", "EVT"),
    NodeTemplate(20, "评审/封样/归档", "部门经理", "EVT"),
    NodeTemplate(21, "小批物料采购", "项目经理", "DVT"),
    NodeTemplate(22, "试产/报告", "生产总监", "DVT"),
    NodeTemplate(23, "测试验收改善", "部门经理", "DVT"),
    NodeTemplate(24, "OTA升级固件", "嵌入式软件工程师", "DVT"),
    NodeTemplate(25, "联调寄样正式环境", "项目经理", "DVT"),
    NodeTemplate(26, "测试验收要求", "项目经理", "DVT"),
    NodeTemplate(27, "SAAS回归测试", "品质主管", "DVT"),
    NodeTemplate(28, "验收/封样/归档", "部门经理", "DVT"),
)

NODE_NAMES: tuple[str, ...] = tuple(node.name for node in NODE_TEMPLATE)
