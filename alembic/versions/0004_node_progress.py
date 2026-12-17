"""节点进度%

Revision ID: 0004_node_progress
Revises: 0003_plan_start_date
Create Date: 2026-12-18
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0004_node_progress"
down_revision = "0003_plan_start_date"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("project_nodes") as batch_op:
        batch_op.add_column(sa.Column("node_progress", sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("project_nodes") as batch_op:
        batch_op.drop_column("node_progress")
