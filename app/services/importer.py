import io
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.utils import get_column_letter
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import utcnow
from app.models import Project, ProjectNode
from app.nodes import NODE_ROLES, NODE_TEMPLATE
from app.services import node_notifications
from app.services.change_logs import record_node_changes, snapshot_node
from app.services.metrics import today_shanghai
from app.services.operation_logs import record_operation
from app.services.projects import fill_completed_actual_date

SHEET_NAME = "Sheet1"
HEADER_ROW = 9
NODE_HEADER_ROW = 8
FIRST_DATA_ROW = 10
NODE_START_COL = 12
NODE_END_COL = 39
MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_DATA_ROWS = 5000
SOURCE_DATE_YEAR = 2026
YEAR_SHIFT_DAYS = 180

PROJECT_HEADERS = {
    3: "项目编号",
    4: "项目名称",
    5: "型号",
    6: "总览",
    7: "产品经理",
    8: "结构工程师",
    9: "硬件开发工程师",
    10: "嵌入式软件工程师",
    11: "品质主管",
}

# 旧模板表头兼容（G–K 每列位接受新旧名字，L–AM 节点名不变）
PROJECT_HEADER_ALIASES = {
    8: ("结构",),
    9: ("硬件",),
    10: ("嵌入式",),
    11: ("测试",),
}

ROLE_OWNER_COLUMNS = {
    "产品经理": 7,
    "结构工程师": 8,
    "硬件开发工程师": 9,
    "嵌入式软件工程师": 10,
    "品质主管": 11,
}

NODE_FILL_STATUS = {
    "rgb:FF92D050": "已完成",
    "rgb:FFFFC000": "进行中",
    "rgb:FFFFFF00": "未开始",
    "rgb:FFFF0000": "进行中",
}
PROJECT_FILL_STATUS = {
    "rgb:FF92D050": "已完成",
    "rgb:FFFFC000": "进行中",
    "rgb:FFFF0000": "停止",
}
NO_FILL_SIGNATURES = {"none", "theme:0:tint=0"}
NA_VALUES = {"不适用", "不適用", "N/A", "NA"}


@dataclass
class ImportErrorItem:
    row: int | None
    column: str | None
    field: str | None
    message: str


@dataclass
class ParsedNode:
    node_no: int
    status: str
    plan_date: date | None
    actual_date: date | None
    owner_name: str


@dataclass
class ParsedProject:
    row: int
    project_no: str
    name: str
    model: str
    owner: str
    status: str
    nodes: list[ParsedNode]


@dataclass
class ParseResult:
    projects: list[ParsedProject] = field(default_factory=list)
    errors: list[ImportErrorItem] = field(default_factory=list)


def normalize_text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (datetime, date)):
        return value.strftime("%Y-%m-%d")
    return str(value).strip()


def normalize_owner(value: Any) -> str:
    text = normalize_text(value)
    if text in {"", "/", "-", "—", "无"} or text.upper() in {"N/A", "NA"}:
        return ""
    return text


def normalize_header(value: Any) -> str:
    return re.sub(r"\s+", "", normalize_text(value))


def is_date_like(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, (datetime, date)):
        return True
    text = str(value).strip()
    return bool(re.fullmatch(r"\d{1,4}[-/.]\d{1,2}([-/.]\d{1,2})?", text))


def interpret_date_text(value: Any, import_date: date) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value).strip()
    full = re.fullmatch(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})", text)
    if full:
        year, month, day = (int(part) for part in full.groups())
        try:
            return date(year, month, day)
        except ValueError:
            return None
    short = re.fullmatch(r"(\d{1,2})[-/.](\d{1,2})", text)
    if short is None:
        return None
    month, day = (int(part) for part in short.groups())
    try:
        base = date(SOURCE_DATE_YEAR, month, day)
    except ValueError:
        return None
    threshold = import_date - timedelta(days=YEAR_SHIFT_DAYS)
    if base < threshold:
        try:
            return base.replace(year=base.year + 1)
        except ValueError:
            return None
    return base


def fill_signature(cell: Any) -> str:
    fill = cell.fill
    if fill is None or fill.patternType in (None, "none"):
        return "none"
    color = fill.fgColor
    if color.type == "rgb":
        return f"rgb:{color.rgb}"
    if color.type == "theme":
        tint = color.tint or 0
        return f"theme:{color.theme}:tint={tint:g}"
    if color.type == "indexed":
        return f"indexed:{color.indexed}"
    return str(color.type)


def _project_status(text: str, signature: str) -> str | None:
    if "暂停中" in text:
        return "暂停中"
    if "终止" in text or "停止" in text:
        return "停止"
    if "后续工作" in text:
        return "后续工作"
    if "进行中" in text:
        return "进行中"
    if "已完成" in text:
        return "已完成"
    return PROJECT_FILL_STATUS.get(signature)


def _node_status_from_fill(signature: str) -> str | None:
    if signature in NO_FILL_SIGNATURES:
        return "未开始"
    return NODE_FILL_STATUS.get(signature)


def _node_from_text_status(text: str) -> str | None:
    if "暂停中" in text:
        return "进行中"
    if "后续工作" in text:
        return "未开始"
    if "进行中" in text:
        return "进行中"
    if "已完成" in text:
        return "已完成"
    if "未开始" in text:
        return "未开始"
    return None


def _is_na(text: str) -> bool:
    return text in NA_VALUES or text.upper() in {"N/A", "NA"}


def _merged_value_map(ws: Any) -> dict[tuple[int, int], Any]:
    values: dict[tuple[int, int], Any] = {}
    for merged in ws.merged_cells.ranges:
        top_left = ws.cell(merged.min_row, merged.min_col).value
        for row in range(merged.min_row, merged.max_row + 1):
            for col in range(merged.min_col, merged.max_col + 1):
                values[(row, col)] = top_left
    return values


def _note_cells(ws: Any) -> set[tuple[int, int]]:
    cells: set[tuple[int, int]] = set()
    for merged in ws.merged_cells.ranges:
        if merged.max_row < FIRST_DATA_ROW:
            continue
        if merged.max_col < NODE_START_COL or merged.min_col > NODE_END_COL:
            continue
        if merged.max_col == merged.min_col:
            continue
        for row in range(merged.min_row, merged.max_row + 1):
            for col in range(
                max(merged.min_col, NODE_START_COL), min(merged.max_col, NODE_END_COL) + 1
            ):
                cells.add((row, col))
    return cells


def _cell_value(
    ws: Any, merged: dict[tuple[int, int], Any], row: int, col: int
) -> Any:
    return merged.get((row, col), ws.cell(row, col).value)


def _parse_node(
    ws: Any,
    merged: dict[tuple[int, int], Any],
    *,
    row: int,
    index: int,
    is_note: bool,
    import_date: date,
) -> tuple[ParsedNode | None, ImportErrorItem | None]:
    col = NODE_START_COL + index - 1
    column = get_column_letter(col)
    field_name = f"节点#{index}"
    owner_col = ROLE_OWNER_COLUMNS.get(NODE_TEMPLATE[index - 1].role)
    owner_name = (
        normalize_owner(_cell_value(ws, merged, row, owner_col))
        if owner_col is not None
        else ""
    )
    if is_note:
        return ParsedNode(index, "未开始", None, None, owner_name), None

    cell = ws.cell(row, col)
    raw = _cell_value(ws, merged, row, col)
    text = normalize_text(raw)
    signature = fill_signature(cell)

    if text and _is_na(text):
        return ParsedNode(index, "不适用", None, None, owner_name), None

    status = _node_from_text_status(text) if text else None
    if status is not None:
        return ParsedNode(index, status, None, None, owner_name), None

    if raw is not None and is_date_like(raw):
        parsed = interpret_date_text(raw, import_date)
        if parsed is None:
            return None, ImportErrorItem(
                row, column, field_name, "节点日期无法解析"
            )
        status = _node_status_from_fill(signature)
        if status is None:
            return None, ImportErrorItem(
                row, column, field_name, f"无法识别的填充色：{signature}"
            )
        if status == "已完成":
            return ParsedNode(index, status, None, parsed, owner_name), None
        return ParsedNode(index, status, parsed, None, owner_name), None

    if text:
        return None, ImportErrorItem(
            row, column, field_name, "节点状态无法识别（非状态、日期或不适用）"
        )

    status = _node_status_from_fill(signature)
    if status is None:
        return None, ImportErrorItem(
            row, column, field_name, f"无法识别的填充色：{signature}"
        )
    return ParsedNode(index, status, None, None, owner_name), None


def parse_import(
    data: bytes,
    filename: str,
    *,
    import_date: date | None = None,
) -> ParseResult:
    if Path(filename or "").suffix.lower() != ".xlsx":
        return ParseResult(errors=[ImportErrorItem(None, None, "file", "仅支持 .xlsx 文件")])
    if len(data) > MAX_FILE_BYTES:
        return ParseResult(
            errors=[ImportErrorItem(None, None, "file", "文件大小超过 10 MB 上限")]
        )
    try:
        workbook = openpyxl.load_workbook(io.BytesIO(data), data_only=True)
    except Exception as exc:  # noqa: BLE001 - 统一转成可读错误
        message = f"无法读取 Excel 文件：{type(exc).__name__}: {str(exc)[:200]}"
        return ParseResult(errors=[ImportErrorItem(None, None, "file", message)])
    if SHEET_NAME not in workbook.sheetnames:
        actual = "、".join(workbook.sheetnames) or "无"
        return ParseResult(
            errors=[
                ImportErrorItem(
                    None, None, "file", f"缺少工作表：{SHEET_NAME}（实际：{actual}）"
                )
            ]
        )

    ws = workbook[SHEET_NAME]
    merged = _merged_value_map(ws)
    errors: list[ImportErrorItem] = []

    for col, expected in PROJECT_HEADERS.items():
        actual = normalize_header(_cell_value(ws, merged, HEADER_ROW, col))
        accepted = {
            normalize_header(value)
            for value in (expected, *PROJECT_HEADER_ALIASES.get(col, ()))
        }
        if actual not in accepted:
            errors.append(
                ImportErrorItem(
                    HEADER_ROW,
                    get_column_letter(col),
                    expected,
                    f"表头应为「{expected}」，实际为「{actual or '空'}」",
                )
            )
    for template in NODE_TEMPLATE:
        col = NODE_START_COL + template.node_no - 1
        actual = normalize_header(_cell_value(ws, merged, NODE_HEADER_ROW, col))
        expected = normalize_header(template.name)
        if actual != expected:
            errors.append(
                ImportErrorItem(
                    NODE_HEADER_ROW,
                    get_column_letter(col),
                    f"节点#{template.node_no}",
                    f"节点表头应为「{template.name}」，实际为「{actual or '空'}」",
                )
            )
    if errors:
        return ParseResult(errors=errors)

    note_cells = _note_cells(ws)
    check_columns = [*PROJECT_HEADERS.keys(), *range(NODE_START_COL, NODE_END_COL + 1)]
    data_rows = [
        row
        for row in range(FIRST_DATA_ROW, ws.max_row + 1)
        if any(
            normalize_text(_cell_value(ws, merged, row, col)) for col in check_columns
        )
    ]
    if not data_rows:
        return ParseResult(
            errors=[
                ImportErrorItem(None, None, "file", "表里没有项目数据行（第 10 行起为空）")
            ]
        )
    if len(data_rows) > MAX_DATA_ROWS:
        return ParseResult(
            errors=[
                ImportErrorItem(None, None, "file", "数据行超过 5000 行上限")
            ]
        )

    if import_date is None:
        import_date = today_shanghai()

    projects: list[ParsedProject] = []
    seen_keys: dict[tuple[str, str], int] = {}

    for row in data_rows:
        row_errors: list[ImportErrorItem] = []
        project_no = normalize_text(_cell_value(ws, merged, row, 3))
        name = normalize_text(_cell_value(ws, merged, row, 4))
        model = normalize_text(_cell_value(ws, merged, row, 5))
        if model == "/":
            model = ""
        status_text = normalize_text(_cell_value(ws, merged, row, 6))
        status_cell = ws.cell(row, 6)
        signature = fill_signature(status_cell)
        status = _project_status(status_text, signature)
        owner = normalize_owner(_cell_value(ws, merged, row, 7)) or "—"

        if not project_no:
            row_errors.append(
                ImportErrorItem(row, "C", "项目编号", "缺少必填项「项目编号」")
            )
        if not name:
            row_errors.append(
                ImportErrorItem(row, "D", "项目名称", "缺少必填项「项目名称」")
            )
        if status is None:
            row_errors.append(
                ImportErrorItem(
                    row,
                    "F",
                    "总览",
                    f"项目状态无法识别（文字：『{status_text or '空'}』，填充：{signature}）",
                )
            )
        if project_no:
            key = (project_no, model)
            if key in seen_keys:
                row_errors.append(
                    ImportErrorItem(
                        row,
                        "C",
                        "项目编号+型号",
                        f"项目编号与型号在文件内重复（首次出现于第 {seen_keys[key]} 行）",
                    )
                )
            else:
                seen_keys[key] = row

        nodes: list[ParsedNode] = []
        for template in NODE_TEMPLATE:
            col = NODE_START_COL + template.node_no - 1
            node, node_error = _parse_node(
                ws,
                merged,
                row=row,
                index=template.node_no,
                is_note=(row, col) in note_cells,
                import_date=import_date,
            )
            if node_error is not None:
                row_errors.append(node_error)
            else:
                assert node is not None
                nodes.append(node)

        if row_errors:
            errors.extend(row_errors)
        else:
            assert status is not None
            projects.append(
                ParsedProject(
                    row=row,
                    project_no=project_no,
                    name=name,
                    model=model,
                    owner=owner,
                    status=status,
                    nodes=nodes,
                )
            )

    if errors:
        return ParseResult(errors=errors)
    return ParseResult(projects=projects)


@dataclass
class ImportResult:
    inserted: int = 0
    updated: int = 0
    skipped: int = 0
    error_rows: int = 0
    errors: list[ImportErrorItem] = field(default_factory=list)


def result_to_dict(result: ImportResult) -> dict[str, Any]:
    error_rows = len({item.row for item in result.errors if item.row is not None})
    return {
        "inserted": result.inserted,
        "updated": result.updated,
        "skipped": result.skipped,
        "error_rows": error_rows,
        "errors": [
            {
                "row": item.row,
                "column": item.column,
                "field": item.field,
                "message": item.message,
            }
            for item in result.errors
        ],
    }


def _project_unchanged(
    project: Project,
    parsed: ParsedProject,
    nodes_by_no: dict[int, ProjectNode],
) -> bool:
    if (
        project.name != parsed.name
        or project.owner != parsed.owner
        or project.status != parsed.status
    ):
        return False
    for node in parsed.nodes:
        row = nodes_by_no.get(node.node_no)
        if row is None:
            return False
        template = NODE_TEMPLATE[node.node_no - 1]
        if (
            row.status != node.status
            or row.plan_date != node.plan_date
            or row.actual_date != (
                row.actual_date
                if node.status == "已完成" and node.actual_date is None
                else node.actual_date
            )
            or row.owner_role not in NODE_ROLES
        ):
            return False
        if template.role in ROLE_OWNER_COLUMNS and row.owner_name != node.owner_name:
            return False
    return True


def apply_import(
    db: Session,
    projects: list[ParsedProject],
    actor: str = "admin",
    *,
    operator_account_id: int | None = None,
    filename: str = "",
    now: datetime | None = None,
    pending_notifications: list | None = None,
) -> ImportResult:
    now = now or utcnow()
    today = today_shanghai()
    operator_label = f"导入（{actor}）"
    result = ImportResult()
    try:
        for parsed in projects:
            project = db.scalar(
                select(Project).where(
                    Project.project_no == parsed.project_no,
                    Project.model == parsed.model,
                )
            )
            if project is None:
                project = Project(
                    project_no=parsed.project_no,
                    model=parsed.model,
                    name=parsed.name,
                    owner=parsed.owner,
                    owner_role="产品经理",
                    owner_account_id=None,
                    status=parsed.status,
                    plan_finish_date=None,
                    actual_finish_date=None,
                    risk_note=None,
                    next_follow_up=None,
                    created_at=now,
                    updated_at=now,
                )
                db.add(project)
                db.flush()
                for node in parsed.nodes:
                    template = NODE_TEMPLATE[node.node_no - 1]
                    actual_date = fill_completed_actual_date(
                        node.status, node.actual_date, today
                    )
                    row = ProjectNode(
                        project_id=project.id,
                        node_no=node.node_no,
                        name=template.name,
                        owner_role=template.role,
                        owner_name=node.owner_name,
                        owner_account_id=None,
                        status=node.status,
                        plan_date=node.plan_date,
                        actual_date=actual_date,
                    )
                    db.add(row)
                    db.flush()
                    record_node_changes(
                        db,
                        project,
                        node.node_no,
                        template.name,
                        {},
                        {
                            "status": node.status,
                            "owner_role": template.role,
                            "owner_name": node.owner_name,
                            "plan_date": node.plan_date,
                            "actual_date": actual_date,
                        },
                        operator=operator_label,
                        operator_account_id=operator_account_id,
                        source="导入",
                        now=now,
                    )
                    if node.status == "已完成":
                        event = node_notifications.build_event(
                            db=db,
                            project=project,
                            node=row,
                            before={},
                            operator=operator_label,
                            operator_account_id=operator_account_id,
                            source="导入",
                            occurred_at=now,
                        )
                        node_notifications.notify_node_done(
                            db, event, pending_notifications
                        )
                record_operation(
                    db,
                    module="项目",
                    action="新增",
                    target_type="project",
                    target_name=project.name,
                    operator=operator_label,
                    operator_account_id=operator_account_id,
                    target_id=project.id,
                    project_id=project.id,
                    detail=f"编号：{project.project_no}；型号：{project.model}",
                    created_at=now,
                )
                result.inserted += 1
                continue

            existing_nodes = db.scalars(
                select(ProjectNode).where(ProjectNode.project_id == project.id)
            ).all()
            nodes_by_no = {node.node_no: node for node in existing_nodes}
            if _project_unchanged(project, parsed, nodes_by_no):
                result.skipped += 1
                continue

            old_status = project.status
            old_name = project.name
            old_owner = project.owner
            project.name = parsed.name
            project.owner = parsed.owner
            project.owner_account_id = None
            project.status = parsed.status
            project.updated_at = now
            for label, old_value, new_value in (
                ("名称", old_name, project.name),
                ("负责人", old_owner, project.owner),
            ):
                if old_value != new_value:
                    record_operation(
                        db,
                        module="项目",
                        action="编辑",
                        target_type="project",
                        target_name=project.name,
                        operator=operator_label,
                        operator_account_id=operator_account_id,
                        target_id=project.id,
                        project_id=project.id,
                        field=label,
                        old_value=old_value,
                        new_value=new_value,
                        created_at=now,
                    )
            for node in parsed.nodes:
                template = NODE_TEMPLATE[node.node_no - 1]
                row = nodes_by_no.get(node.node_no)
                before = snapshot_node(row) if row is not None else {}
                if row is None:
                    row = ProjectNode(
                        project_id=project.id,
                        node_no=node.node_no,
                        name=template.name,
                        owner_role=template.role,
                        owner_name=node.owner_name,
                        owner_account_id=None,
                        status=node.status,
                    )
                    db.add(row)
                    db.flush()
                row.name = template.name
                if row.owner_role not in NODE_ROLES:
                    row.owner_role = template.role
                if template.role in ROLE_OWNER_COLUMNS:
                    row.owner_name = node.owner_name
                row.owner_account_id = None
                row.status = node.status
                row.plan_date = node.plan_date
                # 导入表未给日期时保留已有实际完成日，不覆盖
                keep_actual = (
                    node.actual_date is None
                    and node.status == "已完成"
                    and row.actual_date is not None
                )
                if not keep_actual:
                    row.actual_date = node.actual_date
                if (
                    before.get("status") != "已完成"
                    and row.status == "已完成"
                    and row.actual_date is None
                ):
                    row.actual_date = today
                record_node_changes(
                    db,
                    project,
                    node.node_no,
                    template.name,
                    before,
                    snapshot_node(row),
                    operator=operator_label,
                    operator_account_id=operator_account_id,
                    source="导入",
                    now=now,
                )
                if row.status == "已完成" and before.get("status") != "已完成":
                    event = node_notifications.build_event(
                        db=db,
                        project=project,
                        node=row,
                        before=before,
                        operator=operator_label,
                        operator_account_id=operator_account_id,
                        source="导入",
                        occurred_at=now,
                    )
                    node_notifications.notify_node_done(db, event, pending_notifications)
            if old_status != parsed.status:
                record_operation(
                    db,
                    module="项目",
                    action="状态变更",
                    target_type="project",
                    target_name=project.name,
                    operator=operator_label,
                    operator_account_id=operator_account_id,
                    target_id=project.id,
                    project_id=project.id,
                    field="状态",
                    old_value=old_status,
                    new_value=parsed.status,
                    source="导入",
                    created_at=now,
                )
            result.updated += 1
        error_rows = len(
            {item.row for item in result.errors if item.row is not None}
        ) or result.error_rows
        record_operation(
            db,
            module="导入",
            action="导入",
            target_type="import",
            target_name=filename or "项目导入",
            operator=operator_label,
            operator_account_id=operator_account_id,
            detail=(
                f"文件：{filename or '—'}；行数：{len(projects)}；"
                f"新增：{result.inserted}；更新：{result.updated}；失败：{error_rows}"
            ),
            created_at=now,
        )
        db.commit()
    except Exception:
        db.rollback()
        raise
    return result
