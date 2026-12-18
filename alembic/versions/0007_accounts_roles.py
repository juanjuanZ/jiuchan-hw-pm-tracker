"""账号角色、归属关联与账号操作日志

Revision ID: 0007_accounts_roles
Revises: 0006_project_owner_role
Create Date: 2026-12-18
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0007_accounts_roles"
down_revision = "0006_project_owner_role"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("admin") as batch_op:
        batch_op.add_column(
            sa.Column("display_name", sa.String(length=64), nullable=False, server_default="")
        )
        batch_op.add_column(
            sa.Column(
                "job_role", sa.String(length=32), nullable=False, server_default="产品经理"
            )
        )
        batch_op.add_column(
            sa.Column("role", sa.String(length=16), nullable=False, server_default="member")
        )
        batch_op.add_column(
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("1"))
        )
        batch_op.add_column(sa.Column("last_login_at", sa.DateTime(), nullable=True))
    bind = op.get_bind()
    bind.execute(sa.text("UPDATE admin SET display_name = username, role = 'admin'"))

    with op.batch_alter_table("projects") as batch_op:
        batch_op.add_column(
            sa.Column(
                "owner_account_id",
                sa.Integer(),
                sa.ForeignKey("admin.id", ondelete="SET NULL", name="fk_projects_owner_account_id"),
                nullable=True,
            )
        )
    with op.batch_alter_table("project_nodes") as batch_op:
        batch_op.add_column(
            sa.Column(
                "owner_account_id",
                sa.Integer(),
                sa.ForeignKey(
                    "admin.id",
                    ondelete="SET NULL",
                    name="fk_project_nodes_owner_account_id",
                ),
                nullable=True,
            )
        )
        batch_op.add_column(sa.Column("updated_by", sa.String(length=64), nullable=True))

    op.create_table(
        "account_logs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "actor_id",
            sa.Integer(),
            sa.ForeignKey("admin.id"),
            nullable=False,
        ),
        sa.Column("actor_name", sa.String(length=64), nullable=False),
        sa.Column(
            "target_id",
            sa.Integer(),
            sa.ForeignKey("admin.id"),
            nullable=False,
        ),
        sa.Column("target_username", sa.String(length=64), nullable=False),
        sa.Column("action", sa.String(length=32), nullable=False),
        sa.Column(
            "detail", sa.String(length=255), nullable=False, server_default=""
        ),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("account_logs")
    with op.batch_alter_table("project_nodes") as batch_op:
        batch_op.drop_column("updated_by")
        batch_op.drop_column("owner_account_id")
    with op.batch_alter_table("projects") as batch_op:
        batch_op.drop_column("owner_account_id")
    with op.batch_alter_table("admin") as batch_op:
        batch_op.drop_column("last_login_at")
        batch_op.drop_column("is_active")
        batch_op.drop_column("role")
        batch_op.drop_column("job_role")
        batch_op.drop_column("display_name")
