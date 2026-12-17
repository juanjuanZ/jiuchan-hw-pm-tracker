"""项目与节点新增计划开始日

Revision ID: 0003_plan_start_date
Revises: 0002_project_node_owner
Create Date: 2026-12-17
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0003_plan_start_date"
down_revision = "0002_project_node_owner"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("projects") as batch_op:
        batch_op.add_column(sa.Column("plan_start_date", sa.Date(), nullable=True))
    with op.batch_alter_table("project_nodes") as batch_op:
        batch_op.add_column(sa.Column("plan_start_date", sa.Date(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("project_nodes") as batch_op:
        batch_op.drop_column("plan_start_date")
    with op.batch_alter_table("projects") as batch_op:
        batch_op.drop_column("plan_start_date")
