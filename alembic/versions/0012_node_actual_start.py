"""node actual_start_date

Revision ID: 0012_node_actual_start
Revises: 0011_role_template_v15
Create Date: 2026-12-23
"""

import sqlalchemy as sa

from alembic import op

revision = "0012_node_actual_start"
down_revision = "0011_role_template_v15"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("project_nodes") as batch_op:
        batch_op.add_column(sa.Column("actual_start_date", sa.Date(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("project_nodes") as batch_op:
        batch_op.drop_column("actual_start_date")
