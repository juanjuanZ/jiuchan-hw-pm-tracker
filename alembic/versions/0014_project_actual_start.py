"""project actual_start_date

Revision ID: 0014_project_actual_start
Revises: 0013_staff_directory
Create Date: 2026-12-23
"""

import sqlalchemy as sa

from alembic import op

revision = "0014_project_actual_start"
down_revision = "0013_staff_directory"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("projects") as batch_op:
        batch_op.add_column(sa.Column("actual_start_date", sa.Date(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("projects") as batch_op:
        batch_op.drop_column("actual_start_date")
