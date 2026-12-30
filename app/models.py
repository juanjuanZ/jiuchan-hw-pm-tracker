from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    desc,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class Staff(Base):
    __tablename__ = "staff"
    __table_args__ = (
        UniqueConstraint("dingtalk_userid", name="uq_staff_dingtalk_userid"),
        CheckConstraint(
            "status IN ('active','left','disabled')", name="ck_staff_status"
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    department: Mapped[str] = mapped_column(
        String(128), nullable=False, default="", server_default=""
    )
    job_role: Mapped[str] = mapped_column(
        String(64), nullable=False, default="", server_default=""
    )
    system_role: Mapped[str | None] = mapped_column(String(32), nullable=True)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="active", server_default="active"
    )
    dingtalk_userid: Mapped[str | None] = mapped_column(String(64), nullable=True)
    email: Mapped[str | None] = mapped_column(String(254), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class Admin(Base):
    __tablename__ = "admin"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    must_change_password: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("1")
    )
    onboarding_completed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("0")
    )
    display_name: Mapped[str] = mapped_column(
        String(64), nullable=False, default="", server_default=""
    )
    job_role: Mapped[str] = mapped_column(
        String(32), nullable=False, default="产品经理", server_default="产品经理"
    )
    role: Mapped[str] = mapped_column(
        String(16), nullable=False, default="member", server_default="member"
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("1")
    )
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    staff_id: Mapped[int | None] = mapped_column(
        ForeignKey("staff.id", ondelete="SET NULL"), nullable=True, unique=True
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class Project(Base):
    __tablename__ = "projects"
    __table_args__ = (
        UniqueConstraint("project_no", "model", name="uq_projects_project_no_model"),
        CheckConstraint(
            "status IN ('进行中','后续工作','暂停中','已完成','停止')",
            name="ck_projects_status",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_no: Mapped[str] = mapped_column(String(128), nullable=False)
    model: Mapped[str] = mapped_column(String(128), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    owner: Mapped[str] = mapped_column(String(128), nullable=False, default="—")
    owner_role: Mapped[str] = mapped_column(String(32), nullable=False, default="产品经理")
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    plan_start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    plan_finish_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    actual_start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    actual_finish_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    risk_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    next_follow_up: Mapped[date | None] = mapped_column(Date, nullable=True)
    owner_account_id: Mapped[int | None] = mapped_column(
        ForeignKey("admin.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class ProjectNode(Base):
    __tablename__ = "project_nodes"
    __table_args__ = (
        UniqueConstraint("project_id", "node_no", name="uq_project_nodes_project_node"),
        CheckConstraint(
            "status IN ('未开始','进行中','已完成','不适用')",
            name="ck_project_nodes_status",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    node_no: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    owner_role: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    owner_name: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    plan_start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    plan_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    actual_start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    actual_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    node_progress: Mapped[int | None] = mapped_column(Integer, nullable=True)
    owner_account_id: Mapped[int | None] = mapped_column(
        ForeignKey("admin.id", ondelete="SET NULL"), nullable=True
    )
    material_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    reviewer_account_id: Mapped[int | None] = mapped_column(
        ForeignKey(
            "admin.id",
            ondelete="SET NULL",
            name="fk_project_nodes_reviewer_account_id",
        ),
        nullable=True,
    )
    reviewer_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    updated_by: Mapped[str | None] = mapped_column(String(64), nullable=True)


class NodeAttachment(Base):
    __tablename__ = "node_attachments"
    __table_args__ = (
        UniqueConstraint("stored_name", name="uq_node_attachments_stored_name"),
        Index("ix_node_attachments_node_id", "node_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    node_id: Mapped[int] = mapped_column(
        ForeignKey(
            "project_nodes.id",
            ondelete="CASCADE",
            name="fk_node_attachments_node_id",
        ),
        nullable=False,
    )
    original_name: Mapped[str] = mapped_column(String(255), nullable=False)
    stored_name: Mapped[str] = mapped_column(String(64), nullable=False)
    size: Mapped[int] = mapped_column(Integer, nullable=False)
    mime: Mapped[str] = mapped_column(String(128), nullable=False)
    uploaded_by: Mapped[str] = mapped_column(String(64), nullable=False)
    uploaded_by_account_id: Mapped[int | None] = mapped_column(
        ForeignKey(
            "admin.id",
            ondelete="SET NULL",
            name="fk_node_attachments_uploaded_by_account_id",
        ),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class StatusLog(Base):
    __tablename__ = "status_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    old_status: Mapped[str] = mapped_column(String(16), nullable=False)
    new_status: Mapped[str] = mapped_column(String(16), nullable=False)
    operator: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class AuthSession(Base):
    __tablename__ = "sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    admin_id: Mapped[int] = mapped_column(
        ForeignKey("admin.id", ondelete="CASCADE"), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class AccountLog(Base):
    __tablename__ = "account_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    actor_id: Mapped[int] = mapped_column(ForeignKey("admin.id"), nullable=False)
    actor_name: Mapped[str] = mapped_column(String(64), nullable=False)
    target_id: Mapped[int] = mapped_column(ForeignKey("admin.id"), nullable=False)
    target_username: Mapped[str] = mapped_column(String(64), nullable=False)
    action: Mapped[str] = mapped_column(String(32), nullable=False)
    detail: Mapped[str] = mapped_column(String(255), nullable=False, default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class NodeChangeLog(Base):
    __tablename__ = "node_change_logs"
    __table_args__ = (
        CheckConstraint("source IN ('手动','导入')", name="ck_node_change_logs_source"),
        Index(
            "ix_node_change_logs_project_created",
            "project_id",
            desc("created_at"),
            desc("id"),
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    node_no: Mapped[int] = mapped_column(Integer, nullable=False)
    node_name: Mapped[str] = mapped_column(String(128), nullable=False)
    field: Mapped[str] = mapped_column(String(32), nullable=False)
    old_value: Mapped[str | None] = mapped_column(String(255), nullable=True)
    new_value: Mapped[str | None] = mapped_column(String(255), nullable=True)
    source: Mapped[str] = mapped_column(String(16), nullable=False)
    operator: Mapped[str] = mapped_column(String(128), nullable=False)
    operator_account_id: Mapped[int | None] = mapped_column(
        ForeignKey("admin.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class OverdueSnapshot(Base):
    __tablename__ = "overdue_snapshots"
    __table_args__ = (
        UniqueConstraint(
            "snapshot_date", "node_id", name="uq_overdue_snapshots_snapshot_node"
        ),
        Index("ix_overdue_snapshots_plan_date", "plan_finish_date", "snapshot_date"),
        Index("ix_overdue_snapshots_project", "project_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    snapshot_date: Mapped[date] = mapped_column(Date, nullable=False)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    node_id: Mapped[int] = mapped_column(
        ForeignKey("project_nodes.id", ondelete="CASCADE"), nullable=False
    )
    node_no: Mapped[int] = mapped_column(Integer, nullable=False)
    node_name: Mapped[str] = mapped_column(String(128), nullable=False)
    phase: Mapped[str] = mapped_column(String(16), nullable=False)
    owner_role: Mapped[str] = mapped_column(String(32), nullable=False)
    owner_name: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    plan_finish_date: Mapped[date] = mapped_column(Date, nullable=False)
    overdue_days: Mapped[int] = mapped_column(Integer, nullable=False)


class OverdueBackfill(Base):
    __tablename__ = "overdue_backfills"
    __table_args__ = (
        UniqueConstraint(
            "node_id", "plan_finish_date", name="uq_overdue_backfills_node_plan"
        ),
        Index("ix_overdue_backfills_plan_date", "plan_finish_date"),
        Index("ix_overdue_backfills_project", "project_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    node_id: Mapped[int] = mapped_column(
        ForeignKey("project_nodes.id", ondelete="CASCADE"), nullable=False
    )
    node_no: Mapped[int] = mapped_column(Integer, nullable=False)
    node_name: Mapped[str] = mapped_column(String(128), nullable=False)
    phase: Mapped[str] = mapped_column(String(16), nullable=False)
    owner_role: Mapped[str] = mapped_column(String(32), nullable=False)
    owner_name: Mapped[str] = mapped_column(String(64), nullable=False)
    plan_finish_date: Mapped[date] = mapped_column(Date, nullable=False)
    actual_finish_date: Mapped[date] = mapped_column(Date, nullable=False)
    overdue_days: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class OverdueSnapshotRun(Base):
    __tablename__ = "overdue_snapshot_runs"
    __table_args__ = (
        UniqueConstraint(
            "snapshot_date", name="uq_overdue_snapshot_runs_snapshot_date"
        ),
        CheckConstraint(
            "state IN ('ok','no_snapshot')", name="ck_overdue_snapshot_runs_state"
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    snapshot_date: Mapped[date] = mapped_column(Date, nullable=False)
    state: Mapped[str] = mapped_column(String(16), nullable=False)
    node_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    generated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class Reminder(Base):
    __tablename__ = "reminders"
    __table_args__ = (
        UniqueConstraint(
            "account_id",
            "node_id",
            "reminder_type",
            "plan_date",
            "period_key",
            name="uq_reminders_account_node_type_plan_period",
        ),
        CheckConstraint(
            "reminder_type IN ('due_soon','today','overdue','node_done','ding','fill_actual')",
            name="ck_reminders_type",
        ),
        Index(
            "ix_reminders_account_created",
            "account_id",
            desc("created_at"),
            desc("id"),
        ),
        Index(
            "ix_reminders_account_unread",
            "account_id",
            "read_at",
            "invalidated_at",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("admin.id"), nullable=False)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    node_id: Mapped[int] = mapped_column(
        ForeignKey("project_nodes.id", ondelete="CASCADE"), nullable=False
    )
    reminder_type: Mapped[str] = mapped_column(String(16), nullable=False)
    plan_date: Mapped[date] = mapped_column(Date, nullable=False)
    period_key: Mapped[str] = mapped_column(
        String(16), nullable=False, default="", server_default=""
    )
    days: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    project_no: Mapped[str] = mapped_column(String(128), nullable=False)
    project_name: Mapped[str] = mapped_column(String(255), nullable=False)
    project_model: Mapped[str] = mapped_column(String(128), nullable=False)
    node_no: Mapped[int] = mapped_column(Integer, nullable=False)
    node_name: Mapped[str] = mapped_column(String(128), nullable=False)
    phase: Mapped[str] = mapped_column(
        String(16), nullable=False, default="", server_default=""
    )
    owner_role: Mapped[str] = mapped_column(
        String(32), nullable=False, default="", server_default=""
    )
    owner_name: Mapped[str] = mapped_column(
        String(64), nullable=False, default="", server_default=""
    )
    material_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    operator_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    attachment_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    read_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    invalidated_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class ReminderSetting(Base):
    __tablename__ = "reminder_settings"
    __table_args__ = (
        UniqueConstraint("account_id", name="uq_reminder_settings_account"),
        CheckConstraint(
            "advance_days IN (1,3,7)", name="ck_reminder_settings_advance_days"
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    account_id: Mapped[int] = mapped_column(
        ForeignKey("admin.id", ondelete="CASCADE"), nullable=False
    )
    advance_days: Mapped[int] = mapped_column(
        Integer, nullable=False, default=3, server_default=text("3")
    )
    in_app_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("1")
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class PersonalTodo(Base):
    __tablename__ = "personal_todos"
    __table_args__ = (
        CheckConstraint(
            "due_time IS NULL OR due_date IS NOT NULL",
            name="ck_personal_todos_due_time_requires_date",
        ),
        CheckConstraint(
            "node_no IS NULL OR project_id IS NOT NULL",
            name="ck_personal_todos_node_requires_project",
        ),
        Index("ix_personal_todos_account_id", "account_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    account_id: Mapped[int] = mapped_column(
        ForeignKey("admin.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    due_time: Mapped[str | None] = mapped_column(String(5), nullable=True)
    project_id: Mapped[int | None] = mapped_column(
        ForeignKey("projects.id", ondelete="SET NULL"), nullable=True
    )
    node_no: Mapped[int | None] = mapped_column(Integer, nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class ProjectFollow(Base):
    __tablename__ = "project_follows"
    __table_args__ = (
        UniqueConstraint(
            "account_id", "project_id", name="uq_project_follows_account_project"
        ),
        Index("ix_project_follows_account_id", "account_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    account_id: Mapped[int] = mapped_column(
        ForeignKey("admin.id", ondelete="CASCADE"), nullable=False
    )
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    pinned: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("0")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class OperationLog(Base):
    __tablename__ = "operation_logs"
    __table_args__ = (
        CheckConstraint(
            "module IN ('登录','账号','人员','项目','节点','导入','导出','提醒与工作台')",
            name="ck_operation_logs_module",
        ),
        CheckConstraint(
            "action IN ('登录成功','登录失败','登出','改密','重置口令','新增','编辑',"
            "'删除','状态变更','导入','导出','其他')",
            name="ck_operation_logs_action",
        ),
        Index("ix_operation_logs_created_id", desc("created_at"), desc("id")),
        Index("ix_operation_logs_project_created_id", "project_id", desc("created_at"), desc("id")),
        Index("ix_operation_logs_module", "module"),
        Index("ix_operation_logs_action", "action"),
        Index("ix_operation_logs_operator_account_id", "operator_account_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    operator_account_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    operator_name: Mapped[str] = mapped_column(String(128), nullable=False)
    module: Mapped[str] = mapped_column(String(16), nullable=False)
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    target_type: Mapped[str] = mapped_column(String(16), nullable=False)
    target_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    project_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    node_no: Mapped[int | None] = mapped_column(Integer, nullable=True)
    target_name: Mapped[str] = mapped_column(String(255), nullable=False)
    field: Mapped[str | None] = mapped_column(String(64), nullable=True)
    old_value: Mapped[str | None] = mapped_column(String(255), nullable=True)
    new_value: Mapped[str | None] = mapped_column(String(255), nullable=True)
    detail: Mapped[str | None] = mapped_column(String(512), nullable=True)
    source: Mapped[str | None] = mapped_column(String(16), nullable=True)


class DingSend(Base):
    __tablename__ = "ding_sends"
    __table_args__ = (
        Index(
            "ix_ding_sends_node_recipient_created",
            "node_id",
            "recipient_account_id",
            "created_at",
        ),
        Index("ix_ding_sends_sender_created", "sender_account_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    sender_account_id: Mapped[int] = mapped_column(Integer, nullable=False)
    recipient_account_id: Mapped[int] = mapped_column(Integer, nullable=False)
    project_id: Mapped[int] = mapped_column(Integer, nullable=False)
    node_id: Mapped[int] = mapped_column(Integer, nullable=False)
    channel: Mapped[str] = mapped_column(String(16), nullable=False)
