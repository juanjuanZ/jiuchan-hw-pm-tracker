"""已完成节点缺实际完成日补录提醒：reminders 新增 fill_actual 类型

Revision ID: 0019_reminder_fill_actual
Revises: 0018_node_ding
Create Date: 2026-12-30
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0019_reminder_fill_actual"
down_revision = "0018_node_ding"
branch_labels = None
depends_on = None

OLD_TYPES = "reminder_type IN ('due_soon','today','overdue','node_done','ding')"
NEW_TYPES = (
    "reminder_type IN "
    "('due_soon','today','overdue','node_done','ding','fill_actual')"
)


def upgrade() -> None:
    with op.batch_alter_table("reminders", recreate="always") as batch_op:
        batch_op.drop_constraint("ck_reminders_type", type_="check")
        batch_op.create_check_constraint("ck_reminders_type", NEW_TYPES)


def downgrade() -> None:
    op.execute(sa.text("DELETE FROM reminders WHERE reminder_type = 'fill_actual'"))
    with op.batch_alter_table("reminders", recreate="always") as batch_op:
        batch_op.drop_constraint("ck_reminders_type", type_="check")
        batch_op.create_check_constraint("ck_reminders_type", OLD_TYPES)
