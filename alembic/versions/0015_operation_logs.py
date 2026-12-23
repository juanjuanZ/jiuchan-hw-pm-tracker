"""平台操作日志

Revision ID: 0015_operation_logs
Revises: 0014_project_actual_start
Create Date: 2026-12-23
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0015_operation_logs"
down_revision = "0014_project_actual_start"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "operation_logs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("operator_account_id", sa.Integer(), nullable=True),
        sa.Column("operator_name", sa.String(length=128), nullable=False),
        sa.Column("module", sa.String(length=16), nullable=False),
        sa.Column("action", sa.String(length=16), nullable=False),
        sa.Column("target_type", sa.String(length=16), nullable=False),
        sa.Column("target_id", sa.Integer(), nullable=True),
        sa.Column("project_id", sa.Integer(), nullable=True),
        sa.Column("node_no", sa.Integer(), nullable=True),
        sa.Column("target_name", sa.String(length=255), nullable=False),
        sa.Column("field", sa.String(length=64), nullable=True),
        sa.Column("old_value", sa.String(length=255), nullable=True),
        sa.Column("new_value", sa.String(length=255), nullable=True),
        sa.Column("detail", sa.String(length=512), nullable=True),
        sa.Column("source", sa.String(length=16), nullable=True),
        sa.CheckConstraint(
            "module IN ('登录','账号','人员','项目','节点','导入','导出','提醒与工作台')",
            name="ck_operation_logs_module",
        ),
        sa.CheckConstraint(
            "action IN ('登录成功','登录失败','登出','改密','重置口令','新增','编辑',"
            "'删除','状态变更','导入','导出','其他')",
            name="ck_operation_logs_action",
        ),
    )
    op.create_index(
        "ix_operation_logs_created_id",
        "operation_logs",
        [sa.text("created_at DESC"), sa.text("id DESC")],
    )
    op.create_index(
        "ix_operation_logs_project_created_id",
        "operation_logs",
        ["project_id", sa.text("created_at DESC"), sa.text("id DESC")],
    )
    op.create_index("ix_operation_logs_module", "operation_logs", ["module"])
    op.create_index("ix_operation_logs_action", "operation_logs", ["action"])
    op.create_index(
        "ix_operation_logs_operator_account_id",
        "operation_logs",
        ["operator_account_id"],
    )

    op.execute(
        """
        INSERT INTO operation_logs (
            created_at, operator_account_id, operator_name, module, action,
            target_type, target_id, project_id, node_no, target_name,
            field, old_value, new_value, detail, source
        )
        SELECT sl.created_at, NULL, sl.operator, '项目', '状态变更',
               'project', sl.project_id, sl.project_id, NULL,
               COALESCE(p.name, '项目 #' || sl.project_id),
               '状态', sl.old_status, sl.new_status, NULL,
               CASE WHEN sl.operator LIKE '导入（%' THEN '导入' ELSE '手动' END
        FROM status_logs sl
        LEFT JOIN projects p ON p.id = sl.project_id
        ORDER BY sl.id
        """
    )
    op.execute(
        """
        INSERT INTO operation_logs (
            created_at, operator_account_id, operator_name, module, action,
            target_type, target_id, project_id, node_no, target_name,
            field, old_value, new_value, detail, source
        )
        SELECT ncl.created_at, ncl.operator_account_id, ncl.operator, '节点', '编辑',
               'node', NULL, ncl.project_id, ncl.node_no,
               '#' || ncl.node_no || ' ' || ncl.node_name,
               ncl.field, ncl.old_value, ncl.new_value, NULL, ncl.source
        FROM node_change_logs ncl
        ORDER BY ncl.id
        """
    )
    op.execute(
        """
        INSERT INTO operation_logs (
            created_at, operator_account_id, operator_name, module, action,
            target_type, target_id, project_id, node_no, target_name,
            field, old_value, new_value, detail, source
        )
        SELECT al.created_at, al.actor_id, al.actor_name, '账号',
               CASE al.action
                   WHEN 'create' THEN '新增'
                   WHEN 'reset_password' THEN '重置口令'
                   ELSE '编辑'
               END,
               'account', al.target_id, NULL, NULL,
               CASE
                   WHEN a.display_name IS NOT NULL AND a.display_name != ''
                        AND a.display_name != al.target_username
                   THEN al.target_username || ' ' || a.display_name
                   ELSE al.target_username
               END,
               NULL, NULL, NULL,
               CASE WHEN al.detail != '' THEN al.detail ELSE NULL END,
               NULL
        FROM account_logs al
        LEFT JOIN admin a ON a.id = al.target_id
        ORDER BY al.id
        """
    )


def downgrade() -> None:
    op.drop_index("ix_operation_logs_operator_account_id", table_name="operation_logs")
    op.drop_index("ix_operation_logs_action", table_name="operation_logs")
    op.drop_index("ix_operation_logs_module", table_name="operation_logs")
    op.drop_index("ix_operation_logs_project_created_id", table_name="operation_logs")
    op.drop_index("ix_operation_logs_created_id", table_name="operation_logs")
    op.drop_table("operation_logs")
