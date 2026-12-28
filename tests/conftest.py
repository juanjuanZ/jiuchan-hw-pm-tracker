import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("SESSION_SECRET", "test-session-secret")

from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parent.parent


def run_alembic(db_path: str, action: str, target: str = "head") -> None:
    cfg = Config(str(REPO_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(REPO_ROOT / "alembic"))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_path}")
    if action == "upgrade":
        command.upgrade(cfg, target)
    else:
        command.downgrade(cfg, target)


@pytest.fixture
def settings(tmp_path):
    from app.config import Settings

    s = Settings(
        session_secret="test-secret",
        tracker_db_path=str(tmp_path / "tracker.db"),
        tracker_attachments_dir=str(tmp_path / "attachments"),
        tracker_cookie_secure=False,
        tracker_cookie_path="/",
    )
    run_alembic(s.tracker_db_path, "upgrade")
    return s


@pytest.fixture
def app(settings):
    from app.main import create_app

    return create_app(settings)


@pytest.fixture
def client(app):
    return TestClient(app)


@pytest.fixture
def initial_password(settings):
    from sqlalchemy.orm import sessionmaker

    from app.auth import create_admin
    from app.db import create_engine_for

    engine = create_engine_for(settings.tracker_db_path)
    try:
        with sessionmaker(bind=engine)() as db:
            return create_admin(db)
    finally:
        engine.dispose()


@pytest.fixture
def ready_client(app, initial_password):
    client = TestClient(app)
    resp = client.post(
        "/api/auth/login", json={"username": "admin", "password": initial_password}
    )
    assert resp.status_code == 200
    resp = client.post(
        "/api/auth/change-password",
        json={"current_password": initial_password, "new_password": "Admin-Pass-123"},
    )
    assert resp.status_code == 200
    return client


@pytest.fixture
def seed_project(settings):
    from sqlalchemy.orm import sessionmaker

    from app.db import create_engine_for, utcnow
    from app.models import OperationLog, Project, ProjectNode
    from app.nodes import NODE_TEMPLATE

    engine = create_engine_for(settings.tracker_db_path)
    db = sessionmaker(bind=engine)()

    def seed(
        *,
        project_no="DEMO-001",
        model="M-100",
        name=None,
        owner="张三",
        status="进行中",
        plan_start_date=None,
        plan_finish_date=None,
        actual_start_date=None,
        actual_finish_date=None,
        risk_note=None,
        next_follow_up=None,
        node_status="未开始",
        nodes=None,
        logs=None,
    ):
        now = utcnow()
        project = Project(
            project_no=project_no,
            model=model,
            name=name if name is not None else f"示例项目{project_no}",
            owner=owner,
            status=status,
            plan_start_date=plan_start_date,
            plan_finish_date=plan_finish_date,
            actual_start_date=actual_start_date,
            actual_finish_date=actual_finish_date,
            risk_note=risk_note,
            next_follow_up=next_follow_up,
            created_at=now,
            updated_at=now,
        )
        db.add(project)
        db.flush()
        overrides = nodes or {}
        for template in NODE_TEMPLATE:
            spec = overrides.get(template.node_no, {})
            db.add(
                ProjectNode(
                    project_id=project.id,
                    node_no=template.node_no,
                    name=template.name,
                    owner_role=spec.get("owner_role", template.role),
                    owner_name=spec.get("owner_name", ""),
                    status=spec.get("status", node_status),
                    plan_start_date=spec.get("plan_start_date"),
                    plan_date=spec.get("plan_date"),
                    actual_start_date=spec.get("actual_start_date"),
                    actual_date=spec.get("actual_date"),
                    node_progress=spec.get("node_progress"),
                )
            )
        for old_status, new_status, operator, created_at in logs or []:
            db.add(
                OperationLog(
                    project_id=project.id,
                    target_id=project.id,
                    target_type="project",
                    target_name=project.name,
                    module="项目",
                    action="状态变更",
                    field="状态",
                    old_value=old_status,
                    new_value=new_status,
                    operator_name=operator,
                    operator_account_id=None,
                    source="导入" if operator.startswith("导入（") else "手动",
                    created_at=created_at,
                )
            )
        db.commit()
        return project.id

    yield seed
    db.close()
    engine.dispose()
