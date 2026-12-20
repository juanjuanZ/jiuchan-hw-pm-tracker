"""逾期留痕与节点变更记录

Revision ID: 0008_overdue_history
Revises: 0007_accounts_roles
Create Date: 2026-12-18
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0008_overdue_history"
down_revision = "0007_accounts_roles"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "node_change_logs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "project_id",
            sa.Integer(),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("node_no", sa.Integer(), nullable=False),
        sa.Column("node_name", sa.String(length=128), nullable=False),
        sa.Column("field", sa.String(length=32), nullable=False),
        sa.Column("old_value", sa.String(length=255), nullable=True),
        sa.Column("new_value", sa.String(length=255), nullable=True),
        sa.Column("source", sa.String(length=16), nullable=False),
        sa.Column("operator", sa.String(length=128), nullable=False),
        sa.Column(
            "operator_account_id",
            sa.Integer(),
            sa.ForeignKey("admin.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(
            "source IN ('手动','导入')", name="ck_node_change_logs_source"
        ),
    )
    op.create_index(
        "ix_node_change_logs_project_created",
        "node_change_logs",
        ["project_id", sa.text("created_at DESC"), sa.text("id DESC")],
    )

    op.create_table(
        "overdue_snapshots",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("snapshot_date", sa.Date(), nullable=False),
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
        sa.Column("node_no", sa.Integer(), nullable=False),
        sa.Column("node_name", sa.String(length=128), nullable=False),
        sa.Column("phase", sa.String(length=16), nullable=False),
        sa.Column("owner_role", sa.String(length=32), nullable=False),
        sa.Column("owner_name", sa.String(length=64), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("plan_finish_date", sa.Date(), nullable=False),
        sa.Column("overdue_days", sa.Integer(), nullable=False),
        sa.UniqueConstraint(
            "snapshot_date", "node_id", name="uq_overdue_snapshots_snapshot_node"
        ),
    )
    op.create_index(
        "ix_overdue_snapshots_plan_date",
        "overdue_snapshots",
        ["plan_finish_date", "snapshot_date"],
    )
    op.create_index("ix_overdue_snapshots_project", "overdue_snapshots", ["project_id"])

    op.create_table(
        "overdue_backfills",
        sa.Column("id", sa.Integer(), primary_key=True),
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
        sa.Column("node_no", sa.Integer(), nullable=False),
        sa.Column("node_name", sa.String(length=128), nullable=False),
        sa.Column("phase", sa.String(length=16), nullable=False),
        sa.Column("owner_role", sa.String(length=32), nullable=False),
        sa.Column("owner_name", sa.String(length=64), nullable=False),
        sa.Column("plan_finish_date", sa.Date(), nullable=False),
        sa.Column("actual_finish_date", sa.Date(), nullable=False),
        sa.Column("overdue_days", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint(
            "node_id", "plan_finish_date", name="uq_overdue_backfills_node_plan"
        ),
    )
    op.create_index(
        "ix_overdue_backfills_plan_date", "overdue_backfills", ["plan_finish_date"]
    )
    op.create_index("ix_overdue_backfills_project", "overdue_backfills", ["project_id"])

    op.create_table(
        "overdue_snapshot_runs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("snapshot_date", sa.Date(), nullable=False),
        sa.Column("state", sa.String(length=16), nullable=False),
        sa.Column(
            "node_count", sa.Integer(), nullable=False, server_default=sa.text("0")
        ),
        sa.Column("generated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint(
            "snapshot_date", name="uq_overdue_snapshot_runs_snapshot_date"
        ),
        sa.CheckConstraint(
            "state IN ('ok','no_snapshot')", name="ck_overdue_snapshot_runs_state"
        ),
    )


def downgrade() -> None:
    op.drop_table("overdue_snapshot_runs")
    op.drop_table("overdue_backfills")
    op.drop_table("overdue_snapshots")
    op.drop_table("node_change_logs")
