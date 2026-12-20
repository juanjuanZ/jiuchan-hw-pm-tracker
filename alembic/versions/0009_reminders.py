"""站内提醒与每人提醒设置

Revision ID: 0009_reminders
Revises: 0008_overdue_history
Create Date: 2026-12-20
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0009_reminders"
down_revision = "0008_overdue_history"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "reminders",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "account_id",
            sa.Integer(),
            sa.ForeignKey("admin.id"),
            nullable=False,
        ),
        sa.Column(
            "project_id",
            sa.Integer(),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "node_id",
            sa.Integer(),
            sa.ForeignKey("project_nodes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("reminder_type", sa.String(length=16), nullable=False),
        sa.Column("plan_date", sa.Date(), nullable=False),
        sa.Column(
            "period_key", sa.String(length=16), nullable=False, server_default=""
        ),
        sa.Column("days", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("project_no", sa.String(length=128), nullable=False),
        sa.Column("project_name", sa.String(length=255), nullable=False),
        sa.Column("project_model", sa.String(length=128), nullable=False),
        sa.Column("node_no", sa.Integer(), nullable=False),
        sa.Column("node_name", sa.String(length=128), nullable=False),
        sa.Column("phase", sa.String(length=16), nullable=False, server_default=""),
        sa.Column("owner_role", sa.String(length=32), nullable=False, server_default=""),
        sa.Column("owner_name", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("read_at", sa.DateTime(), nullable=True),
        sa.Column("invalidated_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint(
            "account_id",
            "node_id",
            "reminder_type",
            "plan_date",
            "period_key",
            name="uq_reminders_account_node_type_plan_period",
        ),
        sa.CheckConstraint(
            "reminder_type IN ('due_soon','today','overdue')",
            name="ck_reminders_type",
        ),
    )
    op.create_index(
        "ix_reminders_account_created",
        "reminders",
        ["account_id", sa.text("created_at DESC"), sa.text("id DESC")],
    )
    op.create_index(
        "ix_reminders_account_unread",
        "reminders",
        ["account_id", "read_at", "invalidated_at"],
    )

    op.create_table(
        "reminder_settings",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "account_id",
            sa.Integer(),
            sa.ForeignKey("admin.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("advance_days", sa.Integer(), nullable=False, server_default=sa.text("3")),
        sa.Column(
            "in_app_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("1"),
        ),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("account_id", name="uq_reminder_settings_account"),
        sa.CheckConstraint(
            "advance_days IN (1,3,7)", name="ck_reminder_settings_advance_days"
        ),
    )


def downgrade() -> None:
    op.drop_table("reminder_settings")
    op.drop_index("ix_reminders_account_unread", table_name="reminders")
    op.drop_index("ix_reminders_account_created", table_name="reminders")
    op.drop_table("reminders")
