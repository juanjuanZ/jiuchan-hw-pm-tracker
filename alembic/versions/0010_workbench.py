"""个人工作台：个人待办与项目关注

Revision ID: 0010_workbench
Revises: 0009_reminders
Create Date: 2026-12-21
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0010_workbench"
down_revision = "0009_reminders"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "personal_todos",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "account_id",
            sa.Integer(),
            sa.ForeignKey("admin.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("due_date", sa.Date(), nullable=True),
        sa.Column("due_time", sa.String(length=5), nullable=True),
        sa.Column(
            "project_id",
            sa.Integer(),
            sa.ForeignKey("projects.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("node_no", sa.Integer(), nullable=True),
        sa.Column("completed_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(
            "due_time IS NULL OR due_date IS NOT NULL",
            name="ck_personal_todos_due_time_requires_date",
        ),
        sa.CheckConstraint(
            "node_no IS NULL OR project_id IS NOT NULL",
            name="ck_personal_todos_node_requires_project",
        ),
    )
    op.create_index("ix_personal_todos_account_id", "personal_todos", ["account_id"])

    op.create_table(
        "project_follows",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "account_id",
            sa.Integer(),
            sa.ForeignKey("admin.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "project_id",
            sa.Integer(),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("pinned", sa.Boolean(), nullable=False, server_default=sa.text("0")),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint(
            "account_id", "project_id", name="uq_project_follows_account_project"
        ),
    )
    op.create_index("ix_project_follows_account_id", "project_follows", ["account_id"])

    # FK SET NULL only clears project_id; clear node_no in the same row so the
    # check constraint (node_no IS NULL OR project_id IS NOT NULL) stays valid.
    op.execute(
        "CREATE TRIGGER trg_personal_todos_clear_project "
        "BEFORE DELETE ON projects FOR EACH ROW BEGIN "
        "UPDATE personal_todos SET project_id = NULL, node_no = NULL "
        "WHERE project_id = OLD.id; END"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_personal_todos_clear_project")
    op.drop_index("ix_project_follows_account_id", table_name="project_follows")
    op.drop_table("project_follows")
    op.drop_index("ix_personal_todos_account_id", table_name="personal_todos")
    op.drop_table("personal_todos")
