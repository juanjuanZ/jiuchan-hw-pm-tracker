import io
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import PatternFill
from openpyxl.worksheet.worksheet import Worksheet

from app.nodes import NODE_TEMPLATE

GREEN = "FF92D050"
ORANGE = "FFFFC000"
YELLOW = "FFFFFF00"
RED = "FFFF0000"
BLUE = "FF0000FF"

_DEFAULT_HEADERS = {
    3: "项目编号",
    4: "项目名称",
    5: "型号",
    6: "总览",
    7: "产品\n经理",
    8: "结构",
    9: "硬件 ",
    10: "嵌入式",
    11: "测试",
}


def _apply_fill(cell: Any, color: str | None) -> None:
    if color in (None, "none"):
        return
    cell.fill = PatternFill(fill_type="solid", start_color=color, end_color=color)


def _node_col(index: int) -> int:
    return 11 + int(index)


def build_workbook(
    rows: list[dict[str, Any]],
    *,
    sheet_name: str = "Sheet1",
    header_row: int = 9,
    project_headers: dict[int, Any] | None = None,
    node_names: dict[int, Any] | None = None,
    merges: list[str] | None = None,
    extra_sheets: list[str] | None = None,
) -> bytes:
    """Build an anonymized fixture workbook isomorphic to the import template."""
    wb = Workbook()
    ws: Worksheet = wb.active
    ws.title = sheet_name
    for name in extra_sheets or []:
        wb.create_sheet(name)

    node_header_row = header_row - 1
    headers = dict(_DEFAULT_HEADERS)
    if project_headers:
        headers.update(project_headers)
    for col, value in headers.items():
        ws.cell(header_row, col, value)
    for template in NODE_TEMPLATE:
        col = _node_col(template.node_no)
        ws.cell(node_header_row, col, template.name)
        ws.cell(header_row, col, template.role)
    if node_names:
        for index, value in node_names.items():
            ws.cell(node_header_row, _node_col(index), value)

    data_start = header_row + 1
    for offset, spec in enumerate(rows):
        row = spec.get("row", data_start + offset)
        for key, col in (
            ("project_no", 3),
            ("name", 4),
            ("model", 5),
            ("status_text", 6),
            ("owner", 7),
        ):
            value = spec.get(key)
            if value is not None:
                ws.cell(row, col, value)
        _apply_fill(ws.cell(row, 6), spec.get("status_fill"))
        for col, value in (spec.get("role_names") or {}).items():
            ws.cell(row, col, value)

        nodes = spec.get("nodes")
        if isinstance(nodes, dict):
            items = nodes.items()
        elif isinstance(nodes, list):
            items = list(enumerate(nodes, start=1))
        else:
            items = []
        for index, node_spec in items:
            if node_spec is None or node_spec == "default":
                continue
            cell = ws.cell(row, _node_col(index))
            if isinstance(node_spec, dict):
                if node_spec.get("value") is not None:
                    cell.value = node_spec["value"]
                _apply_fill(cell, node_spec.get("fill"))
            else:
                cell.value = node_spec

    for merged_range in merges or []:
        ws.merge_cells(merged_range)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
