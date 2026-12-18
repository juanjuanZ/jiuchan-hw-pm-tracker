"""项目负责人岗位

Revision ID: 0006_project_owner_role
Revises: 0005_onboarding_completed
Create Date: 2026-12-18
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0006_project_owner_role"
down_revision = "0005_onboarding_completed"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("projects") as batch_op:
        batch_op.add_column(
            sa.Column(
                "owner_role",
                sa.String(length=32),
                nullable=False,
                server_default="产品经理",
            )
        )


def downgrade() -> None:
    with op.batch_alter_table("projects") as batch_op:
        batch_op.drop_column("owner_role")
