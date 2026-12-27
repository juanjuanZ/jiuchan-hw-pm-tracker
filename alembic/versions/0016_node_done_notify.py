"""节点完成联动通知：节点审核人/资料链接、人员邮箱、提醒内容快照

Revision ID: 0016_node_done_notify
Revises: 0015_operation_logs
Create Date: 2026-12-27
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0016_node_done_notify"
down_revision = "0015_operation_logs"
branch_labels = None
depends_on = None

OLD_TYPES = "reminder_type IN ('due_soon','today','overdue')"
NEW_TYPES = "reminder_type IN ('due_soon','today','overdue','node_done')"


def upgrade() -> None:
    with op.batch_alter_table("project_nodes") as batch_op:
        batch_op.add_column(sa.Column("material_url", sa.String(length=500), nullable=True))
        batch_op.add_column(
            sa.Column(
                "reviewer_account_id",
                sa.Integer(),
                sa.ForeignKey(
                    "admin.id",
                    ondelete="SET NULL",
                    name="fk_project_nodes_reviewer_account_id",
                ),
                nullable=True,
            )
        )
        batch_op.add_column(sa.Column("reviewer_name", sa.String(length=64), nullable=True))
    with op.batch_alter_table("staff") as batch_op:
        batch_op.add_column(sa.Column("email", sa.String(length=254), nullable=True))
    with op.batch_alter_table("reminders") as batch_op:
        batch_op.add_column(sa.Column("material_url", sa.String(length=500), nullable=True))
        batch_op.add_column(sa.Column("operator_name", sa.String(length=128), nullable=True))
        batch_op.drop_constraint("ck_reminders_type", type_="check")
        batch_op.create_check_constraint("ck_reminders_type", NEW_TYPES)


def downgrade() -> None:
    op.execute(sa.text("DELETE FROM reminders WHERE reminder_type = 'node_done'"))
    with op.batch_alter_table("reminders") as batch_op:
        batch_op.drop_constraint("ck_reminders_type", type_="check")
        batch_op.create_check_constraint("ck_reminders_type", OLD_TYPES)
        batch_op.drop_column("operator_name")
        batch_op.drop_column("material_url")
    with op.batch_alter_table("staff") as batch_op:
        batch_op.drop_column("email")
    with op.batch_alter_table("project_nodes") as batch_op:
        batch_op.drop_constraint("fk_project_nodes_reviewer_account_id", type_="foreignkey")
        batch_op.drop_column("reviewer_name")
        batch_op.drop_column("reviewer_account_id")
        batch_op.drop_column("material_url")
