"""人员名单与账号关联

Revision ID: 0013_staff_directory
Revises: 0012_node_actual_start
Create Date: 2026-12-23
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0013_staff_directory"
down_revision = "0012_node_actual_start"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "staff",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=64), nullable=False),
        sa.Column(
            "department", sa.String(length=128), nullable=False, server_default=""
        ),
        sa.Column("job_role", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("system_role", sa.String(length=32), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="active"),
        sa.Column("dingtalk_userid", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("dingtalk_userid", name="uq_staff_dingtalk_userid"),
        sa.CheckConstraint(
            "status IN ('active','left','disabled')", name="ck_staff_status"
        ),
    )
    with op.batch_alter_table("admin") as batch_op:
        batch_op.add_column(sa.Column("staff_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            "fk_admin_staff_id",
            "staff",
            ["staff_id"],
            ["id"],
            ondelete="SET NULL",
        )
        batch_op.create_unique_constraint("uq_admin_staff_id", ["staff_id"])


def downgrade() -> None:
    with op.batch_alter_table("admin") as batch_op:
        batch_op.drop_constraint("uq_admin_staff_id", type_="unique")
        batch_op.drop_constraint("fk_admin_staff_id", type_="foreignkey")
        batch_op.drop_column("staff_id")
    op.drop_table("staff")
