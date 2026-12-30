import argparse
import sys
from datetime import date as date_type
from pathlib import Path

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker

from app.auth import ADMIN_USERNAME, create_admin, reset_admin_password
from app.config import Settings
from app.db import create_engine_for
from app.models import Admin
from app.services import overdue as overdue_service
from app.services import reminders as reminder_service

UNINITIALIZED_MSG = "数据库未初始化，请先执行：python -m alembic upgrade head"


def _open_session(settings: Settings) -> Session | None:
    db_path = settings.tracker_db_path
    if db_path != ":memory:" and not Path(db_path).exists():
        print(UNINITIALIZED_MSG, file=sys.stderr)
        return None
    engine = create_engine_for(db_path)
    return sessionmaker(bind=engine)()


def _cmd_init_admin(db: Session) -> int:
    if db.scalar(select(Admin).limit(1)) is not None:
        print(
            "admin 已存在，如需重置口令请执行：python -m app.cli reset-password",
            file=sys.stderr,
        )
        return 1
    password = create_admin(db)
    print("已创建 admin 账号：admin")
    print("一次性初始口令（仅本次显示，请立即保存并在首次登录后修改）：")
    print(password)
    return 0


def _cmd_reset_password(db: Session) -> int:
    admin = db.scalar(select(Admin).where(Admin.username == ADMIN_USERNAME))
    if admin is None:
        print(
            "admin 不存在，请先执行：python -m app.cli init-admin",
            file=sys.stderr,
        )
        return 1
    password = reset_admin_password(db, admin)
    print("已重置 admin 口令并吊销该账号现有会话")
    print("一次性初始口令（仅本次显示，请立即保存并在首次登录后修改）：")
    print(password)
    return 0


def _cmd_snapshot_overdue(db: Session, raw_date: str | None) -> int:
    if raw_date is None:
        target = None
    else:
        try:
            target = date_type.fromisoformat(raw_date)
        except ValueError:
            print(f"日期格式无效，应为 YYYY-MM-DD：{raw_date}", file=sys.stderr)
            return 1
    try:
        result = overdue_service.run_snapshot(db, target)
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    if result["skipped"]:
        print(
            f"{result['date']} 已存在快照（{result['state']}），跳过"
        )
        return 0
    for missed in result["missed_dates"]:
        print(f"补跑 {missed['date']}：{missed['state']}")
    print(f"已生成逾期快照 {result['date']}：{result['node_count']} 条")
    return 0


def _cmd_backfill_overdue(db: Session) -> int:
    result = overdue_service.run_backfill(db)
    print(f"已回填曾逾期记录：{result['inserted']} 条")
    return 0


def _cmd_run_reminders(db: Session, settings: Settings) -> int:
    result = reminder_service.run_reminders(db, settings=settings)
    print(
        f"生成 {result['created']} 条，已存在 {result['existing']} 条，"
        f"失效 {result['invalidated']} 条"
    )
    print(
        f"补录实际完成日提醒：生成 {result['fill_actual_created']} 条，"
        f"钉钉成功 {result['fill_actual_ding_sent']} 条，"
        f"钉钉失败 {result['fill_actual_ding_failed']} 条"
    )
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("init-admin", help="创建 admin 账号并打印一次性初始口令")
    sub.add_parser("reset-password", help="重置 admin 口令并吊销现有会话")
    snapshot = sub.add_parser(
        "snapshot-overdue", help="生成每日逾期快照（默认当天，可补跑指定日期）"
    )
    snapshot.add_argument("--date", dest="date", help="YYYY-MM-DD，默认今天（Asia/Shanghai）")
    sub.add_parser("backfill-overdue-history", help="回填历史已完成且曾逾期节点")
    sub.add_parser("run-reminders", help="生成站内提醒并失效过期未读提醒")
    args = parser.parse_args(argv)

    try:
        settings = Settings()
    except ValidationError:
        print("缺少必需环境变量：SESSION_SECRET", file=sys.stderr)
        return 1

    db = _open_session(settings)
    if db is None:
        return 1
    try:
        if args.command == "init-admin":
            return _cmd_init_admin(db)
        if args.command == "reset-password":
            return _cmd_reset_password(db)
        if args.command == "snapshot-overdue":
            return _cmd_snapshot_overdue(db, args.date)
        if args.command == "run-reminders":
            return _cmd_run_reminders(db, settings)
        return _cmd_backfill_overdue(db)
    except OperationalError:
        print(UNINITIALIZED_MSG, file=sys.stderr)
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
