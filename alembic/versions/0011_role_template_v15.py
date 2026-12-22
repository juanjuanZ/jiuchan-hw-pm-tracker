"""岗位模板 15 新岗位：旧岗位数据迁移

Revision ID: 0011_role_template_v15
Revises: 0010_workbench
Create Date: 2026-12-21
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0011_role_template_v15"
down_revision = "0010_workbench"
branch_labels = None
depends_on = None

# 与 app.nodes.ROLE_MIGRATION 同表（迁移自包含，不 import 应用代码）
ROLE_MIGRATION = {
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

# 近似回滚：PM＋软件PM 合并不完全可逆，仅还原到 PM；其余新岗位与产品经理/品质主管/生产总监不变
DOWNGRADE_MAPPING = {
    "部门经理": "研发经理",
    "项目经理": "PM",
    "结构工程师": "结构",
    "硬件开发工程师": "硬件",
    "嵌入式软件工程师": "嵌入式",
}

ROLE_COLUMNS = (
    ("admin", "job_role"),
    ("projects", "owner_role"),
    ("project_nodes", "owner_role"),
    ("overdue_snapshots", "owner_role"),
    ("overdue_backfills", "owner_role"),
    ("reminders", "owner_role"),
)


def _remap(mapping: dict[str, str]) -> None:
    bind = op.get_bind()
    for table, column in ROLE_COLUMNS:
        for old, new in mapping.items():
            bind.execute(
                sa.text(f"UPDATE {table} SET {column} = :new WHERE {column} = :old"),
                {"new": new, "old": old},
            )


def upgrade() -> None:
    _remap(ROLE_MIGRATION)


def downgrade() -> None:
    _remap(DOWNGRADE_MAPPING)
