import csv
import io
import re
from typing import Literal

import openpyxl
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, field_validator, model_validator
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.accounts import _account_out, _account_target_name
from app.auth import (
    AuthContext,
    generate_password,
    get_db,
    hash_password,
    require_active_auth,
    require_admin,
)
from app.db import utcnow
from app.models import Admin, Staff
from app.nodes import NODE_ROLES, normalize_system_role
from app.services import node_notifications
from app.services.operation_logs import actor_name, record_operation

router = APIRouter()

StatusParam = Literal["active", "left", "disabled"]
MAX_IMPORT_BYTES = 10 * 1024 * 1024
TEMPLATE_HEADERS = ["姓名", "部门", "岗位", "在职状态", "钉钉 userid"]
_HEADER_MAP = {
    "姓名": "name",
    "部门": "department",
    "岗位": "job_role",
    "在职状态": "status",
    "钉钉userid": "userid",
    "userid": "userid",
    "user_id": "userid",
}
_REQUIRED_HEADERS = (
    ("姓名", "name"),
    ("部门", "department"),
    ("岗位", "job_role"),
    ("在职状态", "status"),
)


class _FileError(Exception):
    pass


def _staff_out(staff: Staff, account: Admin | None = None) -> dict:
    return {
        "id": staff.id,
        "name": staff.name,
        "department": staff.department,
        "job_role": staff.job_role,
        "system_role": staff.system_role,
        "status": staff.status,
        "dingtalk_userid": staff.dingtalk_userid,
        "email": staff.email,
        "account_id": account.id if account is not None else None,
        "account_username": account.username if account is not None else None,
        "created_at": staff.created_at.isoformat(),
        "updated_at": staff.updated_at.isoformat(),
    }


def _account_for_staff(db: Session, staff_id: int) -> Admin | None:
    return db.scalar(select(Admin).where(Admin.staff_id == staff_id))


_STAFF_STATUS_LABELS = {"active": "在职", "left": "离职", "disabled": "停用"}


def _staff_status_label(value: str) -> str:
    return _STAFF_STATUS_LABELS.get(value, value)


def _validate_name(value: str | None) -> str:
    if value is None:
        raise ValueError("姓名不能为空")
    text = value.strip()
    if not text:
        raise ValueError("姓名不能为空")
    if len(text) > 64:
        raise ValueError("姓名不能超过 64 个字符")
    return text


def _validate_department(value: str | None) -> str:
    if value is None:
        raise ValueError("部门不能为空")
    text = value.strip()
    if len(text) > 128:
        raise ValueError("部门不能超过 128 个字符")
    return text


def _validate_job_role(value: str | None) -> str:
    if value is None:
        raise ValueError("岗位不能为空")
    text = value.strip()
    if len(text) > 64:
        raise ValueError("岗位不能超过 64 个字符")
    return text


def _validate_userid(value: str | None) -> str | None:
    text = (value or "").strip()
    if not text:
        return None
    if len(text) > 64:
        raise ValueError("钉钉 userid 不能超过 64 个字符")
    return text


def _validate_email(value: str | None) -> str | None:
    try:
        return node_notifications.validate_email(value)
    except ValueError as exc:
        raise ValueError(str(exc)) from exc


class StaffCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    department: str | None = ""
    job_role: str | None = ""
    status: StatusParam = "active"
    dingtalk_userid: str | None = None
    email: str | None = None

    @field_validator("name")
    @classmethod
    def _v_name(cls, value: str) -> str:
        return _validate_name(value)

    @field_validator("department")
    @classmethod
    def _v_department(cls, value: str | None) -> str:
        return "" if value is None else _validate_department(value)

    @field_validator("job_role")
    @classmethod
    def _v_job_role(cls, value: str | None) -> str:
        return "" if value is None else _validate_job_role(value)

    @field_validator("dingtalk_userid")
    @classmethod
    def _v_userid(cls, value: str | None) -> str | None:
        return _validate_userid(value)

    @field_validator("email")
    @classmethod
    def _v_email(cls, value: str | None) -> str | None:
        return _validate_email(value)


class StaffPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    department: str | None = None
    job_role: str | None = None
    status: StatusParam | None = None
    email: str | None = None

    @field_validator("name")
    @classmethod
    def _v_name(cls, value: str | None) -> str:
        return _validate_name(value)

    @field_validator("department")
    @classmethod
    def _v_department(cls, value: str | None) -> str:
        return _validate_department(value)

    @field_validator("job_role")
    @classmethod
    def _v_job_role(cls, value: str | None) -> str:
        return _validate_job_role(value)

    @field_validator("status")
    @classmethod
    def _v_status(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("状态不能为空")
        return value

    @field_validator("email")
    @classmethod
    def _v_email(cls, value: str | None) -> str | None:
        return _validate_email(value)

    @model_validator(mode="after")
    def _require_any_field(self) -> "StaffPatch":
        if not self.model_fields_set:
            raise ValueError("至少提供一个可修改字段：name、department、job_role、status、email")
        return self


class EmptyBody(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LinkAccountBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    account_id: int


@router.get("/api/staff")
def list_staff(
    q: str = "",
    department: str = "",
    job_role: str = "",
    status: StatusParam | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    conditions = []
    query = q.strip()
    if query:
        like = f"%{query}%"
        conditions.append(
            or_(
                Staff.name.ilike(like),
                Staff.department.ilike(like),
                Staff.job_role.ilike(like),
            )
        )
    if department:
        conditions.append(Staff.department == department)
    if job_role:
        conditions.append(Staff.job_role == job_role)
    if status is not None:
        conditions.append(Staff.status == status)
    base = select(Staff)
    count_q = select(func.count()).select_from(Staff)
    if conditions:
        base = base.where(*conditions)
        count_q = count_q.where(*conditions)
    total = db.scalar(count_q) or 0
    rows = db.scalars(
        base.order_by(Staff.id).offset((page - 1) * page_size).limit(page_size)
    ).all()
    ids = [row.id for row in rows]
    accounts = {}
    if ids:
        for account in db.scalars(select(Admin).where(Admin.staff_id.in_(ids))).all():
            accounts[account.staff_id] = account
    departments = sorted(
        {value for value in db.scalars(select(Staff.department).distinct()).all() if value}
    )
    job_roles = sorted(
        {value for value in db.scalars(select(Staff.job_role).distinct()).all() if value}
    )
    return {
        "items": [_staff_out(row, accounts.get(row.id)) for row in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
        "departments": departments,
        "job_roles": job_roles,
    }


@router.get("/api/staff/options")
def staff_options(
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_active_auth),
):
    rows = db.scalars(
        select(Staff).where(Staff.status == "active").order_by(Staff.id)
    ).all()
    accounts = {
        account.staff_id: account
        for account in db.scalars(
            select(Admin).where(Admin.staff_id.is_not(None))
        ).all()
    }
    return {
        "items": [
            {
                "id": row.id,
                "name": row.name,
                "job_role": row.job_role,
                "system_role": row.system_role,
                "department": row.department,
                "account_id": accounts[row.id].id if row.id in accounts else None,
            }
            for row in rows
        ]
    }


@router.post("/api/staff", status_code=201)
def create_staff(
    payload: StaffCreate,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    if payload.dingtalk_userid is not None:
        existing = db.scalar(
            select(Staff).where(Staff.dingtalk_userid == payload.dingtalk_userid)
        )
        if existing is not None:
            raise HTTPException(status_code=409, detail="dingtalk_userid_exists")
    now = utcnow()
    staff = Staff(
        name=payload.name,
        department=payload.department,
        job_role=payload.job_role,
        system_role=normalize_system_role(payload.job_role),
        status=payload.status,
        dingtalk_userid=payload.dingtalk_userid,
        email=payload.email,
        created_at=now,
        updated_at=now,
    )
    db.add(staff)
    try:
        db.flush()
        record_operation(
            db,
            module="人员",
            action="新增",
            target_type="staff",
            target_id=staff.id,
            target_name=staff.name,
            operator=actor_name(auth.admin),
            operator_account_id=auth.admin.id,
            created_at=now,
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="dingtalk_userid_exists")
    db.refresh(staff)
    return {"staff": _staff_out(staff)}


@router.patch("/api/staff/{staff_id}")
def patch_staff(
    staff_id: int,
    payload: StaffPatch,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    staff = db.get(Staff, staff_id)
    if staff is None:
        raise HTTPException(status_code=404, detail="staff_not_found")
    changes = payload.model_dump(exclude_unset=True)
    now = utcnow()
    log_changes: list[tuple[str, str | None, str | None]] = []
    changed = False
    labels = (
        ("name", "姓名"),
        ("department", "部门"),
        ("job_role", "岗位"),
        ("status", "状态"),
        ("email", "邮箱"),
    )
    for field, label in labels:
        if field in changes and changes[field] != getattr(staff, field):
            old_value = getattr(staff, field)
            if field == "status":
                old_value = _staff_status_label(old_value)
                new_value = _staff_status_label(changes[field])
            else:
                new_value = changes[field]
            log_changes.append((label, old_value, new_value))
            setattr(staff, field, changes[field])
            changed = True
    if "job_role" in changes:
        system_role = normalize_system_role(changes["job_role"])
        if system_role != staff.system_role:
            staff.system_role = system_role
            changed = True
    if changed:
        staff.updated_at = now
        for field, old_value, new_value in log_changes:
            record_operation(
                db,
                module="人员",
                action="编辑",
                target_type="staff",
                target_id=staff.id,
                target_name=staff.name,
                operator=actor_name(auth.admin),
                operator_account_id=auth.admin.id,
                field=field,
                old_value=old_value,
                new_value=new_value,
                created_at=now,
            )
        try:
            db.commit()
        except Exception:
            db.rollback()
            raise
        db.refresh(staff)
    return {"staff": _staff_out(staff, _account_for_staff(db, staff.id))}


def _unique_username(db: Session, staff: Staff) -> str:
    raw = re.sub(r"[^a-z0-9_.-]", "", (staff.dingtalk_userid or "").lower())[:40]
    base = raw or f"staff{staff.id}"
    candidate = base
    suffix = 2
    while db.scalar(select(Admin.id).where(Admin.username == candidate)) is not None:
        tail = f"-{suffix}"
        candidate = base[: 64 - len(tail)] + tail
        suffix += 1
    return candidate


@router.post("/api/staff/{staff_id}/account", status_code=201)
def create_staff_account(
    staff_id: int,
    payload: EmptyBody,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    staff = db.get(Staff, staff_id)
    if staff is None:
        raise HTTPException(status_code=404, detail="staff_not_found")
    if _account_for_staff(db, staff.id) is not None:
        raise HTTPException(status_code=409, detail="staff_already_has_account")
    now = utcnow()
    password = generate_password()
    job_role = (
        staff.system_role if staff.system_role in NODE_ROLES else "产品经理"
    )
    account = Admin(
        username=_unique_username(db, staff),
        password_hash=hash_password(password),
        must_change_password=True,
        onboarding_completed=False,
        display_name=staff.name,
        job_role=job_role,
        role="member",
        is_active=True,
        staff_id=staff.id,
        updated_at=now,
    )
    db.add(account)
    try:
        db.flush()
        record_operation(
            db,
            module="账号",
            action="新增",
            target_type="account",
            target_id=account.id,
            target_name=_account_target_name(account),
            operator=actor_name(auth.admin),
            operator_account_id=auth.admin.id,
            detail="人员管理开通",
            created_at=now,
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="username_exists")
    except Exception:
        db.rollback()
        raise
    db.refresh(account)
    return {
        "account": {**_account_out(account), "staff_id": account.staff_id},
        "initial_password": password,
        "staff": _staff_out(staff, account),
    }


@router.post("/api/staff/{staff_id}/link-account")
def link_staff_account(
    staff_id: int,
    payload: LinkAccountBody,
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    staff = db.get(Staff, staff_id)
    if staff is None:
        raise HTTPException(status_code=404, detail="staff_not_found")
    target = db.get(Admin, payload.account_id)
    if target is None:
        raise HTTPException(status_code=404, detail="account_not_found")
    if target.staff_id is not None and target.staff_id != staff.id:
        raise HTTPException(status_code=409, detail="account_linked_other")
    now = utcnow()
    old = db.scalar(
        select(Admin).where(Admin.staff_id == staff.id, Admin.id != target.id)
    )
    if old is not None:
        old.staff_id = None
        old.updated_at = now
        record_operation(
            db,
            module="人员",
            action="编辑",
            target_type="staff",
            target_id=staff.id,
            target_name=staff.name,
            operator=actor_name(auth.admin),
            operator_account_id=auth.admin.id,
            field="关联账号",
            old_value=_account_target_name(old),
            new_value=None,
            created_at=now,
        )
        db.flush()
    if target.staff_id != staff.id:
        target.staff_id = staff.id
        target.updated_at = now
        record_operation(
            db,
            module="人员",
            action="编辑",
            target_type="staff",
            target_id=staff.id,
            target_name=staff.name,
            operator=actor_name(auth.admin),
            operator_account_id=auth.admin.id,
            field="关联账号",
            old_value=None,
            new_value=_account_target_name(target),
            created_at=now,
        )
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    return {"staff": _staff_out(staff, target)}


def _norm_header(value: object) -> str:
    return re.sub(r"[ \t\r\n　]+", "", "" if value is None else str(value)).lower()


def _cell_text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def _read_rows(filename: str, data: bytes) -> list[tuple[int, list]]:
    suffix = ""
    if "." in (filename or ""):
        suffix = "." + filename.rsplit(".", 1)[-1].lower()
    if suffix not in {".xlsx", ".xlsm", ".csv"}:
        raise _FileError("仅支持 .xlsx、.xlsm 或 .csv 文件")
    if len(data) > MAX_IMPORT_BYTES:
        raise _FileError("文件不能超过 10MB")
    if suffix == ".csv":
        text = None
        for encoding in ("utf-8-sig", "gb18030"):
            try:
                text = data.decode(encoding)
                break
            except UnicodeDecodeError:
                continue
        if text is None:
            raise _FileError("文件编码无法识别")
        try:
            return [
                (index, list(row))
                for index, row in enumerate(csv.reader(io.StringIO(text)), start=1)
            ]
        except csv.Error:
            raise _FileError("CSV 文件解析失败")
    try:
        workbook = openpyxl.load_workbook(
            io.BytesIO(data), data_only=True, read_only=True
        )
        sheet = workbook.active
        rows = [
            (index, list(row))
            for index, row in enumerate(sheet.iter_rows(values_only=True), start=1)
        ]
        workbook.close()
        return rows
    except Exception:
        raise _FileError("Excel 文件解析失败，请检查文件格式")


def _parse_staff_file(filename: str, data: bytes) -> tuple[list[dict], list[dict]]:
    rows = _read_rows(filename, data)
    if not rows:
        raise _FileError("文件为空或缺少表头")
    columns: dict[str, int] = {}
    for index, cell in enumerate(rows[0][1]):
        key = _HEADER_MAP.get(_norm_header(cell))
        if key and key not in columns:
            columns[key] = index
    missing = [label for label, key in _REQUIRED_HEADERS if key not in columns]
    if missing:
        raise _FileError("表头缺少必填列：" + "、".join(missing))

    parsed: list[dict] = []
    invalid: list[dict] = []
    seen_userids: set[str] = set()
    for rownum, cells in rows[1:]:
        if not any(_cell_text(cell) for cell in cells):
            continue
        values = {
            key: _cell_text(cells[index]) if index < len(cells) else ""
            for key, index in columns.items()
        }
        name = values["name"]
        department = values["department"]
        job_role = values["job_role"]
        status_text = values["status"]
        userid = values.get("userid", "")
        reason = None
        if not name:
            reason = "姓名不能为空"
        elif len(name) > 64:
            reason = "姓名不能超过 64 个字符"
        elif len(department) > 128:
            reason = "部门不能超过 128 个字符"
        elif len(job_role) > 64:
            reason = "岗位不能超过 64 个字符"
        elif len(userid) > 64:
            reason = "钉钉 userid 不能超过 64 个字符"
        elif status_text not in ("在职", "离职"):
            reason = "在职状态只能为在职或离职"
        elif userid and userid in seen_userids:
            reason = "钉钉 userid 重复"
        if reason is not None:
            invalid.append({"row": rownum, "reason": reason})
            continue
        if userid:
            seen_userids.add(userid)
        parsed.append(
            {
                "row": rownum,
                "name": name,
                "department": department,
                "job_role": job_role,
                "status": "active" if status_text == "在职" else "left",
                "userid": userid or None,
            }
        )
    return parsed, invalid


def _plan_import(db: Session, parsed: list[dict], invalid: list[dict]) -> dict:
    staff_rows = db.scalars(select(Staff).order_by(Staff.id)).all()
    entities = [
        {
            "staff": row,
            "name": row.name,
            "department": row.department,
            "job_role": row.job_role,
            "system_role": row.system_role,
            "status": row.status,
            "dingtalk_userid": row.dingtalk_userid,
            "before": {
                "name": row.name,
                "department": row.department,
                "job_role": row.job_role,
                "status": row.status,
                "dingtalk_userid": row.dingtalk_userid,
            },
            "is_new": False,
            "dirty": False,
        }
        for row in staff_rows
    ]
    created = 0
    updated = 0
    unchanged = 0
    valid_userids: set[str] = set()
    valid_count = 0
    for row in parsed:
        userid = row["userid"]
        match = None
        if userid:
            match = next(
                (e for e in entities if e["dingtalk_userid"] == userid), None
            )
        if match is None:
            candidates = [
                e
                for e in entities
                if e["name"] == row["name"]
                and e["department"] == row["department"]
                and (not userid or e["dingtalk_userid"] is None)
            ]
            if len(candidates) > 1:
                invalid.append({"row": row["row"], "reason": "匹配到多名人员"})
                continue
            if candidates:
                match = candidates[0]
        if match is None:
            entities.append(
                {
                    "staff": None,
                    "name": row["name"],
                    "department": row["department"],
                    "job_role": row["job_role"],
                    "system_role": normalize_system_role(row["job_role"]),
                    "status": row["status"],
                    "dingtalk_userid": userid,
                    "is_new": True,
                    "dirty": True,
                }
            )
            created += 1
        else:
            before = (
                match["name"],
                match["department"],
                match["job_role"],
                match["system_role"],
                match["status"],
                match["dingtalk_userid"],
            )
            match["name"] = row["name"]
            match["department"] = row["department"]
            match["job_role"] = row["job_role"]
            match["system_role"] = normalize_system_role(row["job_role"])
            if match["status"] != "disabled":
                match["status"] = row["status"]
            if userid and not match["dingtalk_userid"]:
                match["dingtalk_userid"] = userid
            after = (
                match["name"],
                match["department"],
                match["job_role"],
                match["system_role"],
                match["status"],
                match["dingtalk_userid"],
            )
            if after != before:
                match["dirty"] = True
                updated += 1
            else:
                unchanged += 1
        valid_count += 1
        if userid:
            valid_userids.add(userid)

    left = 0
    for entity in entities:
        if entity["is_new"]:
            continue
        if (
            entity["dingtalk_userid"]
            and entity["status"] == "active"
            and entity["dingtalk_userid"] not in valid_userids
        ):
            entity["status"] = "left"
            entity["dirty"] = True
            left += 1
    return {
        "entities": entities,
        "created": created,
        "updated": updated,
        "unchanged": unchanged,
        "left": left,
        "valid_count": valid_count,
        "invalid": sorted(invalid, key=lambda item: item["row"]),
    }


def _prepare_import(db: Session, filename: str, data: bytes) -> dict:
    parsed, invalid = _parse_staff_file(filename, data)
    plan = _plan_import(db, parsed, invalid)
    plan["total"] = plan["valid_count"] + len(plan["invalid"])
    if plan["valid_count"] == 0:
        raise HTTPException(status_code=400, detail="文件中没有有效数据行")
    return plan


@router.post("/api/staff/import/preview")
async def preview_staff_import(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    data = await file.read()
    try:
        plan = _prepare_import(db, file.filename or "", data)
    except _FileError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {
        "total": plan["total"],
        "to_create": plan["created"],
        "to_update": plan["updated"],
        "to_left": plan["left"],
        "invalid": plan["invalid"],
    }


@router.post("/api/staff/import")
async def import_staff(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    auth: AuthContext = Depends(require_admin),
):
    data = await file.read()
    try:
        plan = _prepare_import(db, file.filename or "", data)
    except _FileError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    now = utcnow()
    operator = actor_name(auth.admin)
    for entity in plan["entities"]:
        if entity["staff"] is None:
            staff_row = Staff(
                name=entity["name"],
                department=entity["department"],
                job_role=entity["job_role"],
                system_role=entity["system_role"],
                status=entity["status"],
                dingtalk_userid=entity["dingtalk_userid"],
                created_at=now,
                updated_at=now,
            )
            db.add(staff_row)
            db.flush()
            record_operation(
                db,
                module="人员",
                action="新增",
                target_type="staff",
                target_id=staff_row.id,
                target_name=staff_row.name,
                operator=operator,
                operator_account_id=auth.admin.id,
                created_at=now,
            )
        elif entity["dirty"]:
            row = entity["staff"]
            before = entity.get("before") or {}
            row.name = entity["name"]
            row.department = entity["department"]
            row.job_role = entity["job_role"]
            row.system_role = entity["system_role"]
            row.status = entity["status"]
            row.dingtalk_userid = entity["dingtalk_userid"]
            row.updated_at = now
            for key, label in (
                ("name", "姓名"),
                ("department", "部门"),
                ("job_role", "岗位"),
                ("status", "状态"),
                ("dingtalk_userid", "钉钉 userid"),
            ):
                old_value = before.get(key)
                new_value = entity[key]
                if key == "status":
                    old_value = _staff_status_label(old_value) if old_value else None
                    new_value = _staff_status_label(new_value) if new_value else None
                if old_value == new_value:
                    continue
                record_operation(
                    db,
                    module="人员",
                    action="编辑",
                    target_type="staff",
                    target_id=row.id,
                    target_name=row.name,
                    operator=operator,
                    operator_account_id=auth.admin.id,
                    field=label,
                    old_value=old_value,
                    new_value=new_value,
                    created_at=now,
                )
    invalid_count = len(plan["invalid"])
    record_operation(
        db,
        module="导入",
        action="导入",
        target_type="import",
        target_name=file.filename or "人员名单导入",
        operator=operator,
        operator_account_id=auth.admin.id,
        detail=(
            f"文件：{file.filename or '—'}；行数：{plan['total']}；"
            f"新增：{plan['created']}；更新：{plan['updated']}；失败：{invalid_count}"
        ),
        created_at=now,
    )
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    return {
        "created": plan["created"],
        "updated": plan["updated"],
        "left": plan["left"],
        "unchanged": plan["unchanged"],
        "total": plan["total"],
        "invalid": plan["invalid"],
    }


@router.get("/api/staff/import-template")
def download_staff_template(
    auth: AuthContext = Depends(require_admin),
):
    workbook = openpyxl.Workbook()
    sheet = workbook.active
    sheet.append(TEMPLATE_HEADERS)
    buffer = io.BytesIO()
    workbook.save(buffer)
    return Response(
        content=buffer.getvalue(),
        media_type=(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        ),
        headers={
            "Content-Disposition": 'attachment; filename="staff-import-template.xlsx"'
        },
    )
