"""节点「叮一下」催办：ding_sends 计数表与 reminders 新增 ding 类型

Revision ID: 0018_node_ding
Revises: 0017_node_attachments
Create Date: 2026-12-30
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0018_node_ding"
down_revision = "0017_node_attachments"
branch_labels = None
depends_on = None

OLD_TYPES = "reminder_type IN ('due_soon','today','overdue','node_done')"
NEW_TYPES = "reminder_type IN ('due_soon','today','overdue','node_done','ding')"


def upgrade() -> None:
    op.create_table(
        "ding_sends",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("sender_account_id", sa.Integer(), nullable=False),
        sa.Column("recipient_account_id", sa.Integer(), nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=False),
        sa.Column("node_id", sa.Integer(), nullable=False),
        sa.Column("channel", sa.String(length=16), nullable=False),
    )
    op.create_index(
        "ix_ding_sends_node_recipient_created",
        "ding_sends",
        ["node_id", "recipient_account_id", "created_at"],
    )
    op.create_index(
        "ix_ding_sends_sender_created",
        "ding_sends",
        ["sender_account_id", "created_at"],
    )
    with op.batch_alter_table("reminders", recreate="always") as batch_op:
        batch_op.add_column(sa.Column("message", sa.Text(), nullable=True))
        batch_op.drop_constraint("ck_reminders_type", type_="check")
        batch_op.create_check_constraint("ck_reminders_type", NEW_TYPES)


def downgrade() -> None:
    op.execute(sa.text("DELETE FROM reminders WHERE reminder_type = 'ding'"))
    with op.batch_alter_table("reminders", recreate="always") as batch_op:
        batch_op.drop_constraint("ck_reminders_type", type_="check")
        batch_op.create_check_constraint("ck_reminders_type", OLD_TYPES)
        batch_op.drop_column("message")
    op.drop_index("ix_ding_sends_sender_created", table_name="ding_sends")
    op.drop_index("ix_ding_sends_node_recipient_created", table_name="ding_sends")
    op.drop_table("ding_sends")
