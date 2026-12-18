"""首次登录引导已完成标记

Revision ID: 0005_onboarding_completed
Revises: 0004_node_progress
Create Date: 2026-12-18
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0005_onboarding_completed"
down_revision = "0004_node_progress"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("admin") as batch_op:
        batch_op.add_column(
            sa.Column(
                "onboarding_completed",
                sa.Boolean(),
                nullable=False,
                server_default=sa.text("0"),
            )
        )


def downgrade() -> None:
    with op.batch_alter_table("admin") as batch_op:
        batch_op.drop_column("onboarding_completed")
