"""节点固定岗位与节点负责人

Revision ID: 0002_project_node_owner
Revises: 0001_initial
Create Date: 2026-12-17
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0002_project_node_owner"
down_revision = "0001_initial"
branch_labels = None
depends_on = None

ROLE_BY_NODE_NO = {
    1: "产品经理",
    2: "研发经理",
    3: "PM",
    4: "产品经理",
    5: "ID",
    6: "产品经理",
    7: "结构",
    8: "结构",
    9: "结构",
    10: "结构",
    11: "硬件",
    12: "研发经理",
    13: "硬件",
    14: "硬件",
    15: "嵌入式",
    16: "嵌入式",
    17: "测试",
    18: "嵌入式",
    19: "PM",
    20: "研发经理",
    21: "PM",
    22: "生产总监",
    23: "研发经理",
    24: "嵌入式",
    25: "PM",
    26: "软件PM",
    27: "测试",
    28: "研发经理",
}


def upgrade() -> None:
    with op.batch_alter_table("project_nodes") as batch_op:
        batch_op.add_column(
            sa.Column("owner_role", sa.String(length=32), nullable=False, server_default="")
        )
        batch_op.add_column(
            sa.Column("owner_name", sa.String(length=64), nullable=False, server_default="")
        )
    bind = op.get_bind()
    for node_no, role in ROLE_BY_NODE_NO.items():
        bind.execute(
            sa.text("UPDATE project_nodes SET owner_role = :role WHERE node_no = :node_no"),
            {"role": role, "node_no": node_no},
        )


def downgrade() -> None:
    with op.batch_alter_table("project_nodes") as batch_op:
        batch_op.drop_column("owner_name")
        batch_op.drop_column("owner_role")
