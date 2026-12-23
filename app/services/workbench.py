"""个人工作台：我的待办、我关注的项目与今天的事（只操作本人数据）。"""

from datetime import date, datetime
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import utcnow
from app.models import PersonalTodo, Project, ProjectFollow, ProjectNode
from app.services import metrics
from app.services.operation_logs import record_field_changes, record_operation
from app.services.projects import (
    PHASE_BY_NODE_NO,
    _load_nodes_by_project,
    build_row,
)

RUNNING_PROJECT_STATUSES = ("进行中", "暂停中")
DONE_NODE_STATUSES = ("已完成", "不适用")


def _project_log_text(project: Project | None, project_id: int | None) -> str | None:
    if project is not None:
        return f"{project.project_no} {project.name}"
    if project_id is not None:
        return f"项目 #{project_id}"
    return None


def _node_log_text(node: ProjectNode | None, node_no: int | None) -> str | None:
    if node is None:
        return f"#{node_no}" if node_no is not None else None
    return f"#{node.node_no} {node.name}"


def _todo_detail(
    due_date: Any,
    due_time: Any,
    project_text: str | None,
    node_text: str | None,
) -> str | None:
    parts: list[str] = []
    if due_date is not None:
        due = due_date.isoformat() if isinstance(due_date, date) else str(due_date)
        if due_time:
            due = f"{due} {due_time}"
        parts.append(f"截止：{due}")
    if project_text:
        parts.append(f"关联项目：{project_text}")
    if node_text:
        parts.append(f"关联节点：{node_text}")
    return "；".join(parts) or None


def _iso_date(value: date | None) -> str | None:
    return value.isoformat() if value is not None else None


def _iso_time(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _load_projects(db: Session) -> dict[int, Project]:
    return {project.id: project for project in db.scalars(select(Project)).all()}


def _todo_payload(
    todo: PersonalTodo, project: Project | None, node_name: str | None
) -> dict[str, Any]:
    return {
        "id": todo.id,
        "title": todo.title,
        "due_date": _iso_date(todo.due_date),
        "due_time": todo.due_time,
        "project_id": todo.project_id,
        "project_no": project.project_no if project is not None else None,
        "project_name": project.name if project is not None else None,
        "project_model": project.model if project is not None else None,
        "node_no": todo.node_no,
        "node_name": node_name,
        "completed": todo.completed_at is not None,
        "completed_at": _iso_time(todo.completed_at),
        "created_at": todo.created_at.isoformat(),
        "updated_at": todo.updated_at.isoformat(),
    }


def _todo_refs(
    todo: PersonalTodo,
    projects: dict[int, Project],
    nodes_by_project: dict[int, list[ProjectNode]],
) -> tuple[Project | None, str | None]:
    project = projects.get(todo.project_id) if todo.project_id is not None else None
    node_name = None
    if project is not None and todo.node_no is not None:
        node_name = next(
            (
                node.name
                for node in nodes_by_project.get(project.id, [])
                if node.node_no == todo.node_no
            ),
            None,
        )
    return project, node_name


def _payload_for_todo(
    todo: PersonalTodo,
    projects: dict[int, Project],
    nodes_by_project: dict[int, list[ProjectNode]],
) -> dict[str, Any]:
    project, node_name = _todo_refs(todo, projects, nodes_by_project)
    return _todo_payload(todo, project, node_name)


def _today_todo_item(
    todo: PersonalTodo,
    projects: dict[int, Project],
    nodes_by_project: dict[int, list[ProjectNode]],
) -> dict[str, Any]:
    project, node_name = _todo_refs(todo, projects, nodes_by_project)
    return {
        "kind": "todo",
        "key": f"todo-{todo.id}",
        "todo_id": todo.id,
        "time": todo.due_time,
        "title": todo.title,
        "project_id": todo.project_id,
        "project_no": project.project_no if project is not None else None,
        "project_name": project.name if project is not None else None,
        "project_model": project.model if project is not None else None,
        "node_no": todo.node_no,
        "node_name": node_name,
        "completed": todo.completed_at is not None,
    }


def _overdue_todo_item(
    todo: PersonalTodo,
    projects: dict[int, Project],
    nodes_by_project: dict[int, list[ProjectNode]],
    today: date,
) -> dict[str, Any]:
    return {
        **_today_todo_item(todo, projects, nodes_by_project),
        "due_date": _iso_date(todo.due_date),
        "overdue_days": (today - todo.due_date).days,
    }


def _sort_todos(todos: list[PersonalTodo]) -> list[PersonalTodo]:
    open_todos = [todo for todo in todos if todo.completed_at is None]
    open_todos.sort(
        key=lambda todo: (
            todo.due_date is None,
            todo.due_date or date.max,
            todo.due_time is None,
            todo.due_time or "",
            todo.id,
        )
    )
    done_todos = [todo for todo in todos if todo.completed_at is not None]
    done_todos.sort(key=lambda todo: (todo.completed_at, todo.id), reverse=True)
    return open_todos + done_todos


def build_workbench(
    db: Session, account_id: int, *, today: date | None = None
) -> dict[str, Any]:
    today = today or metrics.today_shanghai()
    projects = _load_projects(db)
    nodes_by_project = _load_nodes_by_project(db)
    follows = db.scalars(
        select(ProjectFollow).where(ProjectFollow.account_id == account_id)
    ).all()
    follow_by_project = {
        follow.project_id: follow
        for follow in follows
        if follow.project_id in projects
    }
    visible_ids = {
        project_id
        for project_id, project in projects.items()
        if project.owner_account_id == account_id
    }
    visible_ids.update(follow_by_project)
    visible_projects = [projects[project_id] for project_id in sorted(visible_ids)]

    todos = list(
        db.scalars(
            select(PersonalTodo).where(PersonalTodo.account_id == account_id)
        ).all()
    )

    untimed_today = sorted(
        (todo for todo in todos if todo.due_date == today and todo.due_time is None),
        key=lambda todo: todo.id,
    )
    timed_today = sorted(
        (todo for todo in todos if todo.due_date == today and todo.due_time is not None),
        key=lambda todo: (todo.due_time, todo.id),
    )
    today_follow_projects = [
        project
        for project in visible_projects
        if project.status in RUNNING_PROJECT_STATUSES
        and (project.next_follow_up == today or project.plan_finish_date == today)
    ]
    today_nodes: list[tuple[Project, ProjectNode]] = []
    for project in visible_projects:
        if project.status not in RUNNING_PROJECT_STATUSES:
            continue
        for node in sorted(
            nodes_by_project.get(project.id, []), key=lambda node: node.node_no
        ):
            if node.plan_date == today and node.status not in DONE_NODE_STATUSES:
                today_nodes.append((project, node))

    today_items: list[dict[str, Any]] = []
    for todo in untimed_today:
        today_items.append(_today_todo_item(todo, projects, nodes_by_project))
    for project in today_follow_projects:
        today_items.append(
            {
                "kind": "project_follow",
                "key": f"project-{project.id}",
                "project_id": project.id,
                "project_no": project.project_no,
                "project_name": project.name,
                "project_model": project.model,
                "next_follow_up": _iso_date(project.next_follow_up),
                "plan_finish_date": _iso_date(project.plan_finish_date),
            }
        )
    for project, node in today_nodes:
        today_items.append(
            {
                "kind": "node",
                "key": f"node-{project.id}-{node.node_no}",
                "project_id": project.id,
                "project_no": project.project_no,
                "project_name": project.name,
                "project_model": project.model,
                "node_no": node.node_no,
                "node_name": node.name,
                "phase": PHASE_BY_NODE_NO.get(node.node_no, ""),
                "status": node.status,
            }
        )
    for todo in timed_today:
        today_items.append(_today_todo_item(todo, projects, nodes_by_project))

    overdue: list[tuple[tuple[Any, ...], dict[str, Any]]] = []
    for project in visible_projects:
        if project.status not in RUNNING_PROJECT_STATUSES:
            continue
        for node in nodes_by_project.get(project.id, []):
            if (
                node.plan_date is None
                or node.plan_date >= today
                or node.status in DONE_NODE_STATUSES
            ):
                continue
            days = (today - node.plan_date).days
            overdue.append(
                (
                    (-days, 0, (project.created_at, project.id, node.node_no)),
                    {
                        "kind": "node",
                        "key": f"node-{project.id}-{node.node_no}",
                        "project_id": project.id,
                        "project_no": project.project_no,
                        "project_name": project.name,
                        "project_model": project.model,
                        "node_no": node.node_no,
                        "node_name": node.name,
                        "phase": PHASE_BY_NODE_NO.get(node.node_no, ""),
                        "status": node.status,
                        "plan_date": _iso_date(node.plan_date),
                        "overdue_days": days,
                    },
                )
            )
        if project.next_follow_up is not None and project.next_follow_up < today:
            days = (today - project.next_follow_up).days
            overdue.append(
                (
                    (-days, 1, (project.created_at, project.id)),
                    {
                        "kind": "project_follow",
                        "key": f"project-{project.id}",
                        "project_id": project.id,
                        "project_no": project.project_no,
                        "project_name": project.name,
                        "project_model": project.model,
                        "next_follow_up": _iso_date(project.next_follow_up),
                        "plan_finish_date": _iso_date(project.plan_finish_date),
                        "overdue_days": days,
                    },
                )
            )
    for todo in todos:
        if (
            todo.due_date is None
            or todo.due_date >= today
            or todo.completed_at is not None
        ):
            continue
        days = (today - todo.due_date).days
        overdue.append(
            (
                (-days, 2, (todo.created_at, todo.id)),
                _overdue_todo_item(todo, projects, nodes_by_project, today),
            )
        )
    overdue.sort(key=lambda row: row[0])
    overdue_items = [item for _, item in overdue]

    followed_rows = []
    for follow in follow_by_project.values():
        project = projects[follow.project_id]
        followed_rows.append(
            (
                (
                    not follow.pinned,
                    project.plan_finish_date is None,
                    project.plan_finish_date or date.max,
                    project.id,
                ),
                project,
                follow.pinned,
            )
        )
    followed_rows.sort(key=lambda row: row[0])
    followed_projects = [
        {
            **build_row(project, nodes_by_project.get(project.id, []), today),
            "pinned": pinned,
        }
        for _, project, pinned in followed_rows
    ]

    counts = {
        "today": len(today_items),
        "todos": sum(
            1
            for todo in todos
            if todo.completed_at is None
            and (todo.due_date is None or todo.due_date != today)
        ),
        "followed_projects": len(followed_projects),
        "overdue": len(overdue_items),
    }
    return {
        "today": today.isoformat(),
        "counts": counts,
        "today_items": today_items,
        "overdue_items": overdue_items,
        "todos": [
            _payload_for_todo(todo, projects, nodes_by_project)
            for todo in _sort_todos(todos)
        ],
        "followed_projects": followed_projects,
    }


def list_follows(db: Session, account_id: int) -> dict[str, Any]:
    rows = db.scalars(
        select(ProjectFollow)
        .join(Project, Project.id == ProjectFollow.project_id)
        .where(ProjectFollow.account_id == account_id)
        .order_by(ProjectFollow.project_id)
    ).all()
    return {
        "items": [
            {"project_id": row.project_id, "pinned": row.pinned} for row in rows
        ]
    }


def follow_project(
    db: Session,
    account_id: int,
    project_id: int,
    *,
    operator: str,
    operator_account_id: int | None = None,
) -> dict[str, Any]:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="project_not_found")
    row = db.scalar(
        select(ProjectFollow).where(
            ProjectFollow.account_id == account_id,
            ProjectFollow.project_id == project_id,
        )
    )
    if row is not None:
        return {"project_id": project_id, "followed": True, "pinned": row.pinned}
    now = utcnow()
    row = ProjectFollow(
        account_id=account_id,
        project_id=project_id,
        pinned=False,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    record_operation(
        db,
        module="项目",
        action="其他",
        target_type="project",
        target_id=project.id,
        project_id=project.id,
        target_name=project.name,
        operator=operator,
        operator_account_id=operator_account_id,
        detail="关注项目",
        created_at=now,
    )
    db.commit()
    return {"project_id": project_id, "followed": True, "pinned": False}


def unfollow_project(
    db: Session,
    account_id: int,
    project_id: int,
    *,
    operator: str,
    operator_account_id: int | None = None,
) -> dict[str, Any]:
    row = db.scalar(
        select(ProjectFollow).where(
            ProjectFollow.account_id == account_id,
            ProjectFollow.project_id == project_id,
        )
    )
    if row is not None:
        project = db.get(Project, project_id)
        now = utcnow()
        record_operation(
            db,
            module="项目",
            action="其他",
            target_type="project",
            target_id=project_id,
            project_id=project_id,
            target_name=project.name if project is not None else f"项目 #{project_id}",
            operator=operator,
            operator_account_id=operator_account_id,
            detail="取消关注",
            created_at=now,
        )
        db.delete(row)
        db.commit()
    return {"project_id": project_id, "followed": False, "pinned": False}


def pin_follow(
    db: Session,
    account_id: int,
    project_id: int,
    pinned: bool,
    *,
    operator: str,
    operator_account_id: int | None = None,
) -> dict[str, Any]:
    row = db.scalar(
        select(ProjectFollow)
        .join(Project, Project.id == ProjectFollow.project_id)
        .where(
            ProjectFollow.account_id == account_id,
            ProjectFollow.project_id == project_id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="follow_not_found")
    now = utcnow()
    if row.pinned != pinned:
        project = db.get(Project, project_id)
        record_operation(
            db,
            module="项目",
            action="其他",
            target_type="project",
            target_id=project_id,
            project_id=project_id,
            target_name=project.name if project is not None else f"项目 #{project_id}",
            operator=operator,
            operator_account_id=operator_account_id,
            detail="置顶项目" if pinned else "取消置顶",
            created_at=now,
        )
    row.pinned = pinned
    row.updated_at = now
    db.commit()
    return {"project_id": project_id, "followed": True, "pinned": pinned}


def _load_todo_refs(
    db: Session, project_id: int | None, node_no: int | None
) -> tuple[Project | None, ProjectNode | None]:
    project = None
    node = None
    if project_id is not None:
        project = db.get(Project, project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="project_not_found")
    if node_no is not None:
        node = db.scalar(
            select(ProjectNode).where(
                ProjectNode.project_id == project_id,
                ProjectNode.node_no == node_no,
            )
        )
        if node is None:
            raise HTTPException(status_code=404, detail="node_not_found")
    return project, node


def create_todo(
    db: Session,
    account_id: int,
    data: dict[str, Any],
    *,
    operator: str,
    operator_account_id: int | None = None,
) -> dict[str, Any]:
    due_date = data.get("due_date")
    due_time = data.get("due_time")
    project_id = data.get("project_id")
    node_no = data.get("node_no")
    if due_time is not None and due_date is None:
        raise HTTPException(status_code=422, detail="due_time_requires_due_date")
    if node_no is not None and project_id is None:
        raise HTTPException(status_code=422, detail="node_requires_project")
    project, node = _load_todo_refs(db, project_id, node_no)
    now = utcnow()
    todo = PersonalTodo(
        account_id=account_id,
        title=data["title"],
        due_date=due_date,
        due_time=due_time,
        project_id=project_id,
        node_no=node_no,
        completed_at=None,
        created_at=now,
        updated_at=now,
    )
    db.add(todo)
    db.flush()
    record_operation(
        db,
        module="提醒与工作台",
        action="新增",
        target_type="todo",
        target_id=todo.id,
        target_name=todo.title,
        operator=operator,
        operator_account_id=operator_account_id,
        detail=_todo_detail(
            due_date,
            due_time,
            _project_log_text(project, project_id),
            _node_log_text(node, node_no),
        ),
        created_at=now,
    )
    db.commit()
    return {"todo": _todo_payload(todo, project, node.name if node else None)}


def update_todo(
    db: Session,
    account_id: int,
    todo_id: int,
    changes: dict[str, Any],
    *,
    operator: str,
    operator_account_id: int | None = None,
) -> dict[str, Any]:
    todo = db.scalar(
        select(PersonalTodo).where(
            PersonalTodo.id == todo_id,
            PersonalTodo.account_id == account_id,
        )
    )
    if todo is None:
        raise HTTPException(status_code=404, detail="todo_not_found")
    effective_due_date = (
        changes["due_date"] if "due_date" in changes else todo.due_date
    )
    effective_due_time = (
        changes["due_time"] if "due_time" in changes else todo.due_time
    )
    effective_project_id = (
        changes["project_id"] if "project_id" in changes else todo.project_id
    )
    if "project_id" in changes:
        # 换项目（或清项目）而未同时给节点时，旧节点不能留在原项目上。
        effective_node_no = changes.get("node_no")
    else:
        effective_node_no = (
            changes["node_no"] if "node_no" in changes else todo.node_no
        )
    if effective_due_time is not None and effective_due_date is None:
        raise HTTPException(status_code=422, detail="due_time_requires_due_date")
    if effective_node_no is not None and effective_project_id is None:
        raise HTTPException(status_code=422, detail="node_requires_project")
    project, node = _load_todo_refs(db, effective_project_id, effective_node_no)
    old_project = db.get(Project, todo.project_id) if todo.project_id is not None else None
    old_node = None
    if todo.project_id is not None and todo.node_no is not None:
        old_node = db.scalar(
            select(ProjectNode).where(
                ProjectNode.project_id == todo.project_id,
                ProjectNode.node_no == todo.node_no,
            )
        )
    old_title = todo.title
    old_due_date = todo.due_date
    old_due_time = todo.due_time
    old_project_id = todo.project_id
    old_node_no = todo.node_no
    old_completed = todo.completed_at is not None
    now = utcnow()
    if "title" in changes:
        todo.title = changes["title"]
    if "due_date" in changes:
        todo.due_date = changes["due_date"]
    if "due_time" in changes:
        todo.due_time = changes["due_time"]
    if "project_id" in changes:
        todo.project_id = changes["project_id"]
    if "project_id" in changes or "node_no" in changes:
        todo.node_no = effective_node_no
    if "completed" in changes:
        if changes["completed"]:
            if todo.completed_at is None:
                todo.completed_at = now
        else:
            todo.completed_at = None
    todo.updated_at = now
    record_field_changes(
        db,
        module="提醒与工作台",
        action="编辑",
        target_type="todo",
        target_id=todo.id,
        target_name=todo.title,
        changes=[
            ("标题", old_title, todo.title),
            ("截止日期", old_due_date, todo.due_date),
            ("截止时间", old_due_time, todo.due_time),
            (
                "关联项目",
                _project_log_text(old_project, old_project_id),
                _project_log_text(project, todo.project_id),
            ),
            (
                "关联节点",
                _node_log_text(old_node, old_node_no),
                _node_log_text(node, todo.node_no),
            ),
            ("完成状态", old_completed, todo.completed_at is not None),
        ],
        operator=operator,
        operator_account_id=operator_account_id,
        created_at=now,
    )
    db.commit()
    return {"todo": _todo_payload(todo, project, node.name if node else None)}


def delete_todo(
    db: Session,
    account_id: int,
    todo_id: int,
    *,
    operator: str,
    operator_account_id: int | None = None,
) -> dict[str, Any]:
    todo = db.scalar(
        select(PersonalTodo).where(
            PersonalTodo.id == todo_id,
            PersonalTodo.account_id == account_id,
        )
    )
    if todo is None:
        raise HTTPException(status_code=404, detail="todo_not_found")
    project = db.get(Project, todo.project_id) if todo.project_id is not None else None
    node = None
    if todo.project_id is not None and todo.node_no is not None:
        node = db.scalar(
            select(ProjectNode).where(
                ProjectNode.project_id == todo.project_id,
                ProjectNode.node_no == todo.node_no,
            )
        )
    now = utcnow()
    detail = _todo_detail(
        todo.due_date,
        todo.due_time,
        _project_log_text(project, todo.project_id),
        _node_log_text(node, todo.node_no),
    )
    completed = "已完成" if todo.completed_at is not None else "未完成"
    detail = f"{detail}；完成状态：{completed}" if detail else f"完成状态：{completed}"
    record_operation(
        db,
        module="提醒与工作台",
        action="删除",
        target_type="todo",
        target_id=todo.id,
        target_name=todo.title,
        operator=operator,
        operator_account_id=operator_account_id,
        detail=detail,
        created_at=now,
    )
    db.delete(todo)
    db.commit()
    return {"ok": True}
