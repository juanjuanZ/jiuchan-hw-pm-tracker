"""节点资料附件：附件表与提醒附件数快照

Revision ID: 0017_node_attachments
Revises: 0016_node_done_notify
Create Date: 2026-12-28
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0017_node_attachments"
down_revision = "0016_node_done_notify"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "node_attachments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "node_id",
            sa.Integer(),
            sa.ForeignKey(
                "project_nodes.id",
                ondelete="CASCADE",
                name="fk_node_attachments_node_id",
            ),
            nullable=False,
        ),
        sa.Column("original_name", sa.String(length=255), nullable=False),
        sa.Column("stored_name", sa.String(length=64), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("mime", sa.String(length=128), nullable=False),
        sa.Column("uploaded_by", sa.String(length=64), nullable=False),
        sa.Column(
            "uploaded_by_account_id",
            sa.Integer(),
            sa.ForeignKey(
                "admin.id",
                ondelete="SET NULL",
                name="fk_node_attachments_uploaded_by_account_id",
            ),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("stored_name", name="uq_node_attachments_stored_name"),
    )
    op.create_index("ix_node_attachments_node_id", "node_attachments", ["node_id"])
    with op.batch_alter_table("reminders") as batch_op:
        batch_op.add_column(sa.Column("attachment_count", sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("reminders") as batch_op:
        batch_op.drop_column("attachment_count")
    op.drop_index("ix_node_attachments_node_id", table_name="node_attachments")
    op.drop_table("node_attachments")
