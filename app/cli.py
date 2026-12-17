import argparse
import sys
from pathlib import Path

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker

from app.auth import ADMIN_USERNAME, create_admin, reset_admin_password
from app.config import Settings
from app.db import create_engine_for
from app.models import Admin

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


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("init-admin", help="创建 admin 账号并打印一次性初始口令")
    sub.add_parser("reset-password", help="重置 admin 口令并吊销现有会话")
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
        return _cmd_reset_password(db)
    except OperationalError:
        print(UNINITIALIZED_MSG, file=sys.stderr)
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
