import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ApiError,
  apiErrorMessage,
  createStaff,
  createStaffAccount,
  errorDetail,
  getStaffImportTemplate,
  importStaff,
  linkStaffAccount,
  listAccounts,
  listStaff,
  previewStaffImport,
  updateStaff,
} from '../api/client';
import type {
  Account,
  Staff,
  StaffCreate,
  StaffFilters,
  StaffImportInvalid,
  StaffImportPreview,
  StaffImportResult,
  StaffListResponse,
  StaffPatch,
  StaffStatus,
} from '../api/types';
import { roleLabel } from '../auth/logic';
import Field, { FormFields } from '../components/Field';
import Select from '../components/Select';
import SuccessTick from '../components/SuccessTick';
import {
  displayNameError,
  emailError,
  firstErrorKey,
  focusFirstInvalid,
} from '../components/formValidation';
import { copyText } from './AccountsPage';
import { triggerBlobDownload } from './ReportPage';
import './StaffPage.css';

export const STAFF_PAGE_SIZE = 20;
export const STAFF_SEARCH_DEBOUNCE_MS = 250;
export const STAFF_IMPORT_ACCEPT = '.xlsx,.xlsm,.csv';
export const STAFF_SYNC_HINT = '钉钉接口待接入，请用导入名单文件';
export const STAFF_REVEAL_NOTE = '一次性初始口令请通过二妹私线 0600 交本人，登录后必须修改';
export const STAFF_DISABLE_ACCOUNT_TOAST = '已停用；账号未自动停用，需到账号管理处理';
export const STAFF_ROW_ACCOUNT_HINT = '账号需到账号管理处理';
export const STAFF_LINK_CHANGE_NOTE = '旧账号只会解除关联，不会停用；如需停用账号请到账号管理处理。';
export const STAFF_IMPORT_NOTE =
  '本版导入的是钉钉运营总监拉取的 3 部门在职名单（列：姓名/部门/岗位/在职状态/钉钉 userid）。';

export const STAFF_STATUS_LABELS: Record<StaffStatus, string> = {
  active: '在职',
  left: '离职',
  disabled: '停用',
};

export const STAFF_STATUS_BADGES: Record<StaffStatus, string> = {
  active: 'st-run',
  left: 'st-stop',
  disabled: 'st-pause',
};

export function staffStatusLabel(status: StaffStatus): string {
  return STAFF_STATUS_LABELS[status] ?? status;
}

export function staffStatusBadgeClass(status: StaffStatus): string {
  return STAFF_STATUS_BADGES[status] ?? 'st-stop';
}

export function staffErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return '登录已失效，请重新登录';
    const mapped = apiErrorMessage(err, '');
    if (mapped) return mapped;
    const detail = errorDetail(err);
    if (detail && err.status < 500) return detail;
    if ((err.status === 400 || err.status === 422) && err.message && !/^HTTP \d+$/.test(err.message)) {
      return err.message;
    }
  }
  return fallback;
}

export type StaffFilterValues = {
  q: string;
  department: string;
  job_role: string;
  status: '' | StaffStatus;
  page: number;
};

export const EMPTY_STAFF_FILTERS: StaffFilterValues = {
  q: '',
  department: '',
  job_role: '',
  status: '',
  page: 1,
};

export function hasActiveStaffFilters(
  filters: StaffFilterValues,
  pendingQ: string = filters.q,
): boolean {
  return Boolean(
    pendingQ.trim() || filters.department || filters.job_role || filters.status,
  );
}

export function changeStaffFilters(
  filters: StaffFilterValues,
  patch: Partial<Omit<StaffFilterValues, 'page'>>,
): StaffFilterValues {
  return { ...filters, ...patch, page: 1 };
}

export function buildStaffQuery(filters: StaffFilterValues): StaffFilters {
  const q = filters.q.trim();
  return {
    ...(q ? { q } : {}),
    ...(filters.department ? { department: filters.department } : {}),
    ...(filters.job_role ? { job_role: filters.job_role } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    page: filters.page,
    page_size: STAFF_PAGE_SIZE,
  };
}

export function staffCountText(total: number): string {
  return `共 ${total} 名人员`;
}

export function staffPageCount(total: number, pageSize: number = STAFF_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

export type StaffFormValues = {
  name: string;
  department: string;
  job_role: string;
  status: StaffStatus;
  email: string;
};

export type StaffFieldKey = keyof StaffFormValues;

export const EMPTY_STAFF_FORM: StaffFormValues = {
  name: '',
  department: '',
  job_role: '',
  status: 'active',
  email: '',
};

export const STAFF_FIELD_IDS: Record<StaffFieldKey, string> = {
  name: 'staff-name',
  department: 'staff-department',
  job_role: 'staff-job',
  status: 'staff-status',
  email: 'staff-email',
};

export const STAFF_FIELD_ORDER: StaffFieldKey[] = [
  'name',
  'department',
  'job_role',
  'email',
  'status',
];

export function staffFormFrom(staff: Staff): StaffFormValues {
  return {
    name: staff.name,
    department: staff.department,
    job_role: staff.job_role,
    status: staff.status,
    email: staff.email ?? '',
  };
}

export function validateStaffForm(
  form: StaffFormValues,
): Partial<Record<StaffFieldKey, string>> {
  const errors: Partial<Record<StaffFieldKey, string>> = {};
  const nameErr = displayNameError(form.name);
  if (nameErr) errors.name = nameErr;
  const emailErr = emailError(form.email ?? '');
  if (emailErr) errors.email = emailErr;
  if (!(form.status in STAFF_STATUS_LABELS)) {
    errors.status = '在职状态无效，请重新选择';
  }
  return errors;
}

export function buildStaffCreate(
  form: StaffFormValues,
): { body?: StaffCreate; error?: string } {
  const errors = validateStaffForm(form);
  const first = firstErrorKey(errors, STAFF_FIELD_ORDER);
  if (first) return { error: errors[first as StaffFieldKey] };
  const email = (form.email ?? '').trim();
  return {
    body: {
      name: form.name.trim(),
      ...(form.department.trim() ? { department: form.department.trim() } : {}),
      ...(form.job_role.trim() ? { job_role: form.job_role.trim() } : {}),
      ...(email ? { email } : {}),
      status: form.status,
    },
  };
}

export function buildStaffUpdate(
  form: StaffFormValues,
): { body?: StaffPatch; error?: string } {
  const errors = validateStaffForm(form);
  const first = firstErrorKey(errors, STAFF_FIELD_ORDER);
  if (first) return { error: errors[first as StaffFieldKey] };
  return {
    body: {
      name: form.name.trim(),
      department: form.department.trim(),
      job_role: form.job_role.trim(),
      status: form.status,
      email: (form.email ?? '').trim() || null,
    },
  };
}

export async function saveStaffAction(
  mode: 'create' | 'edit',
  staff: Staff | null,
  form: StaffFormValues,
): Promise<{ ok: true; staff: Staff; message: string } | { ok: false; error: string }> {
  if (mode === 'edit' && !staff) return { ok: false, error: '人员不存在' };
  const built = mode === 'create' ? buildStaffCreate(form) : buildStaffUpdate(form);
  if (!built.body) {
    return {
      ok: false,
      error: built.error ?? (mode === 'create' ? '新增人员失败，请重试' : '保存失败，请重试'),
    };
  }
  try {
    const result =
      mode === 'create'
        ? await createStaff(built.body as StaffCreate)
        : await updateStaff(staff!.id, built.body as StaffPatch);
    return {
      ok: true,
      staff: result.staff,
      message: mode === 'create' ? '已新增人员' : '已保存',
    };
  } catch (err) {
    return {
      ok: false,
      error: staffErrorMessage(
        err,
        mode === 'create' ? '新增人员失败，请重试' : '保存失败，请重试',
      ),
    };
  }
}

export async function setStaffStatusAction(
  staff: Staff,
  nextStatus: 'active' | 'disabled',
): Promise<{ ok: true; staff: Staff; message: string } | { ok: false; error: string }> {
  try {
    const result = await updateStaff(staff.id, { status: nextStatus });
    const disabling = nextStatus === 'disabled';
    const bareMessage = disabling ? '已停用' : '已启用';
    const message =
      disabling && staff.account_id !== null
        ? `${bareMessage}；账号未自动停用，需到账号管理处理`
        : bareMessage;
    return { ok: true, staff: result.staff, message };
  } catch (err) {
    return {
      ok: false,
      error: staffErrorMessage(err, nextStatus === 'disabled' ? '停用失败，请重试' : '启用失败，请重试'),
    };
  }
}

export async function openStaffAccountAction(
  staff: Staff,
): Promise<
  | { ok: true; account: Account; initialPassword: string; staff: Staff }
  | { ok: false; error: string }
> {
  try {
    const result = await createStaffAccount(staff.id);
    return {
      ok: true,
      account: result.account,
      initialPassword: result.initial_password,
      staff: result.staff,
    };
  } catch (err) {
    return { ok: false, error: staffErrorMessage(err, '开通账号失败，请重试') };
  }
}

export async function linkStaffAccountAction(
  staffId: number,
  accountId: number | null,
): Promise<{ ok: true; staff: Staff; message: string } | { ok: false; error: string }> {
  if (accountId === null || !Number.isFinite(accountId) || accountId <= 0) {
    return { ok: false, error: '请选择要关联的账号' };
  }
  try {
    const result = await linkStaffAccount(staffId, accountId);
    return { ok: true, staff: result.staff, message: '已关联账号' };
  } catch (err) {
    return { ok: false, error: staffErrorMessage(err, '关联账号失败，请重试') };
  }
}

export function isStaffImportFile(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  return ['.xlsx', '.xlsm', '.csv'].some(
    (ext) => lower.length > ext.length && lower.endsWith(ext),
  );
}

export async function previewStaffImportAction(
  file: File,
): Promise<{ ok: true; preview: StaffImportPreview } | { ok: false; error: string }> {
  try {
    const preview = await previewStaffImport(file);
    return { ok: true, preview };
  } catch (err) {
    return { ok: false, error: staffErrorMessage(err, '名单校验失败，请检查文件后重试') };
  }
}

export async function importStaffAction(
  file: File,
): Promise<{ ok: true; result: StaffImportResult } | { ok: false; error: string }> {
  try {
    const result = await importStaff(file);
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: staffErrorMessage(err, '导入失败，请重试') };
  }
}

export async function downloadStaffTemplateAction(
  download: typeof triggerBlobDownload = triggerBlobDownload,
): Promise<{ ok: true; filename: string } | { ok: false; error: string }> {
  try {
    const file = await getStaffImportTemplate();
    const filename = file.filename ?? 'staff-import-template.xlsx';
    download(file.blob, filename);
    return { ok: true, filename };
  } catch (err) {
    return { ok: false, error: staffErrorMessage(err, '模板下载失败，请重试') };
  }
}

export function staffImportValidRows(preview: StaffImportPreview): number {
  return Math.max(0, preview.total - preview.invalid.length);
}

export function staffImportInvalidRows(
  invalid: StaffImportInvalid[],
): { label: string; reason: string; row: number }[] {
  return invalid.map((item) => ({
    label: `第 ${item.row} 行`,
    reason: item.reason,
    row: item.row,
  }));
}

export function StaffTable({
  staff,
  statusBusyId = null,
  onEdit,
  onToggleStatus,
  onOpenAccount,
  onViewAccount,
}: {
  staff: Staff[];
  statusBusyId?: number | null;
  onEdit?: (item: Staff) => void;
  onToggleStatus?: (item: Staff) => void;
  onOpenAccount?: (item: Staff) => void;
  onViewAccount?: (item: Staff) => void;
}) {
  return (
    <div className="table-wrap">
      <table className="data-table staff-table" aria-label="人员列表">
        <colgroup>
          <col style={{ width: 140 }} />
          <col style={{ width: 140 }} />
          <col style={{ width: 160 }} />
          <col style={{ width: 200 }} />
          <col style={{ width: 96 }} />
          <col style={{ width: 190 }} />
          <col style={{ width: 220 }} />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">显示名</th>
            <th scope="col">部门</th>
            <th scope="col">岗位</th>
            <th scope="col">邮箱</th>
            <th scope="col">在职状态</th>
            <th scope="col">关联账号</th>
            <th scope="col">操作</th>
          </tr>
        </thead>
        <tbody>
          {staff.map((item) => {
            const linked = item.account_id !== null;
            return (
              <tr key={item.id}>
                <td>{item.name}</td>
                <td>{item.department || '—'}</td>
                <td
                  title={item.system_role ? `系统角色：${item.system_role}` : undefined}
                >
                  {item.job_role || '—'}
                </td>
                <td>{item.email || '—'}</td>
                <td>
                  <span className={`badge ${staffStatusBadgeClass(item.status)}`}>
                    {staffStatusLabel(item.status)}
                  </span>
                </td>
                <td>
                  <div className="staff-account-cell">
                    {linked ? (
                      <button
                        type="button"
                        className="linkbtn"
                        onClick={() => onViewAccount?.(item)}
                      >
                        {item.account_username ?? '查看账号'}
                      </button>
                    ) : (
                      <span className="staff-unopened">未开通</span>
                    )}
                    {item.status !== 'active' && linked && (
                      <span className="staff-account-hint">{STAFF_ROW_ACCOUNT_HINT}</span>
                    )}
                  </div>
                </td>
                <td>
                  <div className="staff-row-ops">
                    <button
                      type="button"
                      className="linkbtn"
                      onClick={() => onEdit?.(item)}
                    >
                      编辑
                    </button>
                    {item.status === 'active' ? (
                      <button
                        type="button"
                        className="linkbtn row-del"
                        disabled={statusBusyId === item.id}
                        onClick={() => onToggleStatus?.(item)}
                      >
                        停用
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="linkbtn"
                        disabled={statusBusyId === item.id}
                        onClick={() => onToggleStatus?.(item)}
                      >
                        启用
                      </button>
                    )}
                    {linked ? (
                      <button
                        type="button"
                        className="linkbtn"
                        onClick={() => onViewAccount?.(item)}
                      >
                        查看账号
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="linkbtn"
                        onClick={() => onOpenAccount?.(item)}
                      >
                        开通账号
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function StaffFormDialog({
  mode,
  staff,
  values,
  saving = false,
  error = null,
  onChange,
  onCancel,
  onSubmit,
}: {
  mode: 'create' | 'edit';
  staff?: Staff;
  values: StaffFormValues;
  saving?: boolean;
  error?: string | null;
  onChange: (next: StaffFormValues) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pendingFocusRef = useRef(false);
  const [touched, setTouched] = useState<Partial<Record<StaffFieldKey, boolean>>>({});
  const [attempted, setAttempted] = useState(false);
  const [focusTick, setFocusTick] = useState(0);

  const allErrors = validateStaffForm(values);
  const formError = error;

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    focusFirstInvalid(formRef.current, STAFF_FIELD_ORDER.map((key) => STAFF_FIELD_IDS[key]));
  }, [focusTick]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !saving) {
        event.preventDefault();
        onCancel();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [saving, onCancel]);

  function fieldError(field: StaffFieldKey): string {
    return attempted || touched[field] ? allErrors[field] ?? '' : '';
  }

  function markTouched(field: StaffFieldKey) {
    setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  }

  function update(field: StaffFieldKey, value: string) {
    onChange({ ...values, [field]: value } as StaffFormValues);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setAttempted(true);
    if (Object.keys(allErrors).length > 0) {
      pendingFocusRef.current = true;
      setFocusTick((tick) => tick + 1);
      return;
    }
    onSubmit();
  }

  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'create' ? '新增人员' : '编辑人员'}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onCancel();
      }}
    >
      <div className="dialog dialog-sm staff-dialog">
        <div className="dlg-hd">
          <h2>{mode === 'create' ? '新增人员' : '编辑人员'}</h2>
          <button
            ref={closeRef}
            type="button"
            className="icon-btn"
            aria-label="关闭"
            onClick={onCancel}
            disabled={saving}
          >
            ×
          </button>
        </div>
        <form ref={formRef} onSubmit={handleSubmit} noValidate>
          <div className="dlg-bd">
            <FormFields>
              <Field label="显示名" htmlFor="staff-name" required error={fieldError('name')}>
                <input
                  id={STAFF_FIELD_IDS.name}
                  type="text"
                  value={values.name}
                  disabled={saving}
                  onBlur={() => markTouched('name')}
                  onChange={(event) => update('name', event.target.value)}
                />
              </Field>
              <Field label="部门" htmlFor="staff-department" optional>
                <input
                  id={STAFF_FIELD_IDS.department}
                  type="text"
                  value={values.department}
                  disabled={saving}
                  onChange={(event) => update('department', event.target.value)}
                />
              </Field>
              <Field
                label="岗位"
                htmlFor="staff-job"
                optional
                hint="按钉钉原始岗位名称填写"
              >
                <input
                  id={STAFF_FIELD_IDS.job_role}
                  type="text"
                  value={values.job_role}
                  disabled={saving}
                  onChange={(event) => update('job_role', event.target.value)}
                />
              </Field>
              <Field label="邮箱" htmlFor="staff-email" optional error={fieldError('email')}>
                <input
                  id={STAFF_FIELD_IDS.email}
                  type="text"
                  inputMode="email"
                  value={values.email ?? ''}
                  disabled={saving}
                  onBlur={() => markTouched('email')}
                  onChange={(event) => update('email', event.target.value)}
                />
              </Field>
              <Field label="在职状态" htmlFor="staff-status">
                <Select
                  id={STAFF_FIELD_IDS.status}
                  value={values.status}
                  disabled={saving}
                  options={[
                    { value: 'active', label: '在职' },
                    { value: 'left', label: '离职' },
                    { value: 'disabled', label: '停用' },
                  ]}
                  onChange={(next) => update('status', next)}
                />
              </Field>
            </FormFields>
            {formError && (
              <p className="form-err staff-form-err" role="alert">
                {formError}
              </p>
            )}
          </div>
          <div className="dlg-ft">
            <button type="button" className="btn" onClick={onCancel} disabled={saving}>
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? '保存中…' : mode === 'create' ? '新增人员' : '保存修改'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export type LinkedStaffInfo = { id: number; name: string };

export function staffAccountOptions(
  accounts: Account[],
  staff: Staff,
  linkedByAccount: ReadonlyMap<number, LinkedStaffInfo>,
  search: string,
): { value: string; label: string; disabled?: boolean; title?: string }[] {
  const keyword = search.trim().toLowerCase();
  const filtered = accounts.filter(
    (account) =>
      !keyword ||
      account.username.toLowerCase().includes(keyword) ||
      account.display_name.toLowerCase().includes(keyword),
  );
  const rank = (account: Account): number => {
    const link = linkedByAccount.get(account.id);
    if (link && link.id === staff.id) return 0;
    return link ? 2 : 1;
  };
  const sorted = [...filtered].sort((a, b) => rank(a) - rank(b) || a.id - b.id);
  return [
    { value: '', label: '请选择账号' },
    ...sorted.map((account) => {
      const link = linkedByAccount.get(account.id);
      const linkedOther = Boolean(link && link.id !== staff.id);
      const linkedCurrent = Boolean(link && link.id === staff.id);
      const suffix = linkedCurrent
        ? ' · 当前关联'
        : linkedOther
          ? ` · 已关联：${link!.name}`
          : '';
      return {
        value: String(account.id),
        label: `${account.username}（${account.display_name}）${suffix}`,
        disabled: linkedOther,
        title: linkedOther ? '该账号已关联其他人员' : undefined,
      };
    }),
  ];
}

export function StaffAccountDialog({
  staff,
  accounts = [],
  linkedByAccount = new Map(),
  accountsLoading = false,
  accountsError = null,
  onRetryAccounts,
  onClose,
  onChanged,
  onToast,
  onNavigateAccounts,
}: {
  staff: Staff;
  accounts?: Account[];
  linkedByAccount?: ReadonlyMap<number, LinkedStaffInfo>;
  accountsLoading?: boolean;
  accountsError?: string | null;
  onRetryAccounts?: () => void;
  onClose: () => void;
  onChanged?: (message: string) => void;
  onToast?: (message: string) => void;
  onNavigateAccounts?: () => void;
}) {
  const [mode, setMode] = useState<'new' | 'link' | 'view'>(
    staff.account_id === null ? 'new' : 'view',
  );
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{
    username: string;
    password: string;
  } | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !saving) {
        event.preventDefault();
        onClose();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [saving, onClose]);

  const account =
    accounts.find((item) => item.id === staff.account_id) ?? null;
  const options = staffAccountOptions(accounts, staff, linkedByAccount, search);
  const hasAccounts = options.length > 1;
  const title =
    mode === 'view'
      ? '查看账号'
      : mode === 'link'
        ? staff.account_id === null
          ? '开通账号'
          : '改关联账号'
        : '开通账号';

  async function handleCreate() {
    if (saving) return;
    setSaving(true);
    setError(null);
    const res = await openStaffAccountAction(staff);
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setResult({
      username: res.account.username || res.staff.account_username || '',
      password: res.initialPassword,
    });
    onChanged?.('已开通账号');
  }

  async function handleLink() {
    if (saving) return;
    const parsed = selectedAccountId ? Number(selectedAccountId) : null;
    setSaving(true);
    setError(null);
    const res = await linkStaffAccountAction(staff.id, parsed);
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onChanged?.(res.message);
    onClose();
  }

  async function handleCopy() {
    if (!result) return;
    const ok = await copyText(result.password);
    onToast?.(ok ? '已复制初始口令' : '复制失败，请手动复制');
  }

  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div className="dialog dialog-sm staff-dialog">
        <div className="dlg-hd">
          <h2>{title}</h2>
          <button
            ref={closeRef}
            type="button"
            className="icon-btn"
            aria-label="关闭"
            onClick={onClose}
            disabled={saving}
          >
            ×
          </button>
        </div>
        <div className="dlg-bd">
          {result ? (
            <div className="pwd-reveal" role="region" aria-label="初始口令" data-autodismiss="false">
              <div className="pwd-hd">
                <SuccessTick />
                <span>账号已开通</span>
              </div>
              <div className="pwd-row">
                <span className="staff-cred-k">用户名</span>
                <code className="pwd-code" id="staff-acct-username">
                  {result.username}
                </code>
              </div>
              <div className="pwd-row">
                <span className="staff-cred-k">初始口令</span>
                <code className="pwd-code" id="init-pwd" aria-label={`${result.username} 的初始口令`}>
                  {result.password}
                </code>
                <button type="button" className="btn btn-sm" onClick={() => void handleCopy()}>
                  复制
                </button>
              </div>
              <p className="pwd-note">{STAFF_REVEAL_NOTE}</p>
              <p className="pwd-note">初始口令仅显示这一次，关闭后不可再查看。</p>
            </div>
          ) : mode === 'view' ? (
            <>
              <p className="staff-note">人员「{staff.name}」已关联账号。</p>
              {accountsLoading ? (
                <p className="loading-text" role="status">
                  加载账号信息…
                </p>
              ) : accountsError ? (
                <div className="imp-banner err" role="alert">
                  {accountsError}
                  {onRetryAccounts && (
                    <button type="button" className="linkbtn" onClick={onRetryAccounts}>
                      重试
                    </button>
                  )}
                </div>
              ) : (
                <div className="staff-kv">
                  <div className="fld">
                    <label>用户名</label>
                    <div className="ro">{account?.username ?? staff.account_username ?? '—'}</div>
                  </div>
                  <div className="fld">
                    <label>显示名</label>
                    <div className="ro">{account?.display_name ?? '—'}</div>
                  </div>
                  <div className="fld">
                    <label>角色</label>
                    <div className="ro">
                      {account ? roleLabel(account.role) : '—'}
                    </div>
                  </div>
                  <div className="fld">
                    <label>账号状态</label>
                    <div className="ro">
                      {account ? (account.is_active ? '启用' : '停用') : '—'}
                    </div>
                  </div>
                  <div className="fld">
                    <label>首次登录需改密</label>
                    <div className="ro">
                      {account ? (account.must_change_password ? '是' : '否') : '—'}
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : mode === 'link' ? (
            <>
              {staff.account_id === null ? (
                <div className="staff-tabs" role="group" aria-label="开通方式">
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={false}
                    disabled={saving}
                    onClick={() => {
                      setMode('new');
                      setError(null);
                    }}
                  >
                    新建账号
                  </button>
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={true}
                    disabled={saving}
                    onClick={() => setMode('link')}
                  >
                    关联已有账号
                  </button>
                </div>
              ) : (
                <p className="staff-note">{STAFF_LINK_CHANGE_NOTE}</p>
              )}
              {staff.account_id === null && (
                <p className="staff-note">选择已有账号关联到「{staff.name}」。</p>
              )}
              <FormFields>
                <Field label="搜索账号" htmlFor="staff-account-search" optional>
                  <input
                    id="staff-account-search"
                    type="text"
                    placeholder="用户名 / 显示名"
                    value={search}
                    disabled={saving}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </Field>
                <Field label="选择账号" htmlFor="staff-account-select">
                  <Select
                    id="staff-account-select"
                    value={selectedAccountId}
                    disabled={saving || accountsLoading || Boolean(accountsError)}
                    placeholder="请选择账号"
                    options={options}
                    onChange={(next) => {
                      setSelectedAccountId(next);
                      if (error) setError(null);
                    }}
                  />
                </Field>
              </FormFields>
              {accountsLoading && (
                <p className="loading-text" role="status">
                  加载账号列表…
                </p>
              )}
              {accountsError && (
                <div className="imp-banner err" role="alert">
                  {accountsError}
                  {onRetryAccounts && (
                    <button type="button" className="linkbtn" onClick={onRetryAccounts}>
                      重试
                    </button>
                  )}
                </div>
              )}
              {!accountsLoading && !accountsError && !hasAccounts && (
                <p className="staff-note">暂无可关联账号，请先到账号管理新建账号。</p>
              )}
              {error && (
                <p className="form-err staff-form-err" role="alert">
                  {error}
                </p>
              )}
            </>
          ) : (
            <>
              <div className="staff-tabs" role="group" aria-label="开通方式">
                <button
                  type="button"
                  className="chip"
                  aria-pressed={true}
                  disabled={saving}
                  onClick={() => setMode('new')}
                >
                  新建账号
                </button>
                <button
                  type="button"
                  className="chip"
                  aria-pressed={false}
                  disabled={saving}
                  onClick={() => {
                    setMode('link');
                    setError(null);
                  }}
                >
                  关联已有账号
                </button>
              </div>
              <p className="staff-note">
                系统将自动生成用户名和一次性初始口令；账号角色为成员（member），首次登录必须修改密码。
              </p>
              <p className="staff-note">开通对象：{staff.name}</p>
              {error && (
                <p className="form-err staff-form-err" role="alert">
                  {error}
                </p>
              )}
            </>
          )}
        </div>
        <div className="dlg-ft">
          {result ? (
            <button type="button" className="btn btn-primary" onClick={onClose}>
              我已保存，关闭
            </button>
          ) : mode === 'view' ? (
            <>
              {staff.account_id !== null && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setMode('link');
                    setError(null);
                    setSelectedAccountId('');
                  }}
                >
                  改关联
                </button>
              )}
              <button
                type="button"
                className="btn"
                disabled={!onNavigateAccounts}
                onClick={() => {
                  onNavigateAccounts?.();
                  onClose();
                }}
              >
                到账号管理
              </button>
              <button type="button" className="btn btn-primary" onClick={onClose}>
                关闭
              </button>
            </>
          ) : mode === 'link' ? (
            <>
              {staff.account_id !== null && (
                <button
                  type="button"
                  className="btn"
                  disabled={saving}
                  onClick={() => {
                    setMode('view');
                    setError(null);
                  }}
                >
                  返回查看
                </button>
              )}
              <button type="button" className="btn" onClick={onClose} disabled={saving}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving || !selectedAccountId || accountsLoading || Boolean(accountsError)}
                onClick={() => void handleLink()}
              >
                {saving ? '关联中…' : '关联账号'}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn" onClick={onClose} disabled={saving}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving}
                onClick={() => void handleCreate()}
              >
                {saving ? '开通中…' : '确认开通'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function StaffImportInvalidTable({
  invalid,
  title = '无效行明细',
}: {
  invalid: StaffImportInvalid[];
  title?: string;
}) {
  if (invalid.length === 0) return null;
  return (
    <div className="imp-err-block">
      <h3 className="imp-err-title">{title}</h3>
      <table className="mini-table" aria-label="无效行明细">
        <colgroup>
          <col style={{ width: 96 }} />
          <col />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">行号</th>
            <th scope="col">原因</th>
          </tr>
        </thead>
        <tbody>
          {staffImportInvalidRows(invalid).map((item, index) => (
            <tr key={`${item.row}-${index}`}>
              <td className="c-num">{item.label}</td>
              <td>{item.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StaffImportDialog({
  onClose,
  onImported,
  onToast,
  downloadTemplate = triggerBlobDownload,
}: {
  onClose: () => void;
  onImported?: () => void;
  onToast?: (message: string) => void;
  downloadTemplate?: (blob: Blob, filename: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<StaffImportPreview | null>(null);
  const [result, setResult] = useState<StaffImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'preview' | 'import' | 'template' | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && busy === null) {
        event.preventDefault();
        onClose();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  async function handleTemplate() {
    if (busy !== null) return;
    setBusy('template');
    setError(null);
    const res = await (async () => {
      try {
        const fileRes = await getStaffImportTemplate();
        const filename = fileRes.filename ?? 'staff-import-template.xlsx';
        downloadTemplate(fileRes.blob, filename);
        return { ok: true as const, filename };
      } catch (err) {
        return { ok: false as const, error: staffErrorMessage(err, '模板下载失败，请重试') };
      }
    })();
    setBusy(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onToast?.(`已下载模板 ${res.filename}`);
  }

  async function runPreview(next: File) {
    setBusy('preview');
    const res = await previewStaffImportAction(next);
    setBusy(null);
    if (!res.ok) {
      setPreview(null);
      setError(res.error);
      return;
    }
    setPreview(res.preview);
    setError(null);
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const next = input.files?.[0] ?? null;
    input.value = '';
    if (busy !== null) return;
    setResult(null);
    setPreview(null);
    setError(null);
    if (!next) return;
    if (!isStaffImportFile(next.name)) {
      setFile(null);
      setFileName(null);
      setError('请选择 .xlsx、.xlsm 或 .csv 文件');
      return;
    }
    setFile(next);
    setFileName(next.name);
    void runPreview(next);
  }

  async function handleConfirm() {
    if (!file || !preview || busy !== null) return;
    setBusy('import');
    const res = await importStaffAction(file);
    setBusy(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setResult(res.result);
    setError(null);
    onImported?.();
    onToast?.('名单导入完成');
  }

  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-label="导入名单"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && busy === null) onClose();
      }}
    >
      <div className="dialog staff-dialog staff-import-dialog">
        <div className="dlg-hd">
          <h2>导入名单</h2>
          <button
            ref={closeRef}
            type="button"
            className="icon-btn"
            aria-label="关闭"
            onClick={onClose}
            disabled={busy !== null}
          >
            ×
          </button>
        </div>
        <div className="dlg-bd">
          <p className="staff-note">{STAFF_IMPORT_NOTE}</p>
          <div className="staff-import-toolbar">
            <button
              type="button"
              className="btn"
              onClick={() => void handleTemplate()}
              disabled={busy !== null}
            >
              {busy === 'template' ? '下载中…' : '下载导入模板'}
            </button>
          </div>
          <div className="imp-upload">
            <input
              id="staff-import-file"
              className="sr-only"
              type="file"
              accept={STAFF_IMPORT_ACCEPT}
              aria-label="选择名单文件"
              onChange={handleFileChange}
              disabled={busy !== null}
            />
            <label htmlFor="staff-import-file" className="btn btn-primary">
              选择名单文件
            </label>
            <span className="imp-filename" title={fileName ?? undefined}>
              {fileName ?? '未选择文件'}
            </span>
          </div>
          {busy === 'preview' && (
            <div className="imp-progress" role="status">
              正在校验名单…
            </div>
          )}
          {busy === 'import' && (
            <div className="imp-progress" role="status">
              正在导入名单…
            </div>
          )}
          {error && (
            <p className="imp-banner err" role="alert">
              {error}
            </p>
          )}
          {preview && !result && (
            <section className="imp-result" aria-live="polite">
              <p className="staff-note">
                校验完成（尚未写入）：有效行 {staffImportValidRows(preview)} 行，共 {preview.total} 行。
              </p>
              <div className="imp-stats staff-imp-stats">
                <div className="imp-stat">
                  <div className="k">有效行</div>
                  <div className="v">{staffImportValidRows(preview)}</div>
                </div>
                <div className="imp-stat">
                  <div className="k">新增</div>
                  <div className="v">{preview.to_create}</div>
                </div>
                <div className="imp-stat">
                  <div className="k">更新</div>
                  <div className="v">{preview.to_update}</div>
                </div>
                <div className="imp-stat">
                  <div className="k">转离职</div>
                  <div className="v">{preview.to_left}</div>
                </div>
                <div className={preview.invalid.length > 0 ? 'imp-stat has-err' : 'imp-stat'}>
                  <div className="k">无效行</div>
                  <div className="v">{preview.invalid.length}</div>
                </div>
              </div>
              <StaffImportInvalidTable
                invalid={preview.invalid}
                title="无效行（导入时将跳过）"
              />
            </section>
          )}
          {result && (
            <section className="imp-result" aria-live="polite">
              <div className="imp-banner ok" role="status">
                <SuccessTick />
                <span>
                  导入完成
                  {result.invalid.length > 0
                    ? `，已跳过 ${result.invalid.length} 行无效数据`
                    : ''}
                </span>
              </div>
              <div className="imp-stats staff-imp-stats">
                <div className="imp-stat">
                  <div className="k">新增</div>
                  <div className="v">{result.created}</div>
                </div>
                <div className="imp-stat">
                  <div className="k">更新</div>
                  <div className="v">{result.updated}</div>
                </div>
                <div className="imp-stat">
                  <div className="k">转离职</div>
                  <div className="v">{result.left}</div>
                </div>
                <div className="imp-stat">
                  <div className="k">未变化</div>
                  <div className="v">{result.unchanged}</div>
                </div>
                <div className={result.invalid.length > 0 ? 'imp-stat has-err' : 'imp-stat'}>
                  <div className="k">无效跳过</div>
                  <div className="v">{result.invalid.length}</div>
                </div>
              </div>
              <StaffImportInvalidTable invalid={result.invalid} />
            </section>
          )}
        </div>
        <div className="dlg-ft">
          {result ? (
            <button type="button" className="btn btn-primary" onClick={onClose}>
              关闭
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn"
                onClick={onClose}
                disabled={busy !== null}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!file || !preview || busy !== null}
                onClick={() => void handleConfirm()}
              >
                {busy === 'import' ? '导入中…' : '确认导入'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const LINKED_STAFF_PAGE_SIZE = 100;

export default function StaffPage({
  onToast,
  onNavigateAccounts,
}: {
  onToast?: (message: string) => void;
  onNavigateAccounts?: () => void;
}) {
  const [qInput, setQInput] = useState('');
  const [filters, setFilters] = useState<StaffFilterValues>(EMPTY_STAFF_FILTERS);
  const [rows, setRows] = useState<Staff[]>([]);
  const [total, setTotal] = useState(0);
  const [departments, setDepartments] = useState<string[]>([]);
  const [jobRoles, setJobRoles] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [statusBusyId, setStatusBusyId] = useState<number | null>(null);
  const [formDialog, setFormDialog] = useState<
    { mode: 'create' } | { mode: 'edit'; staff: Staff } | null
  >(null);
  const [form, setForm] = useState<StaffFormValues>(EMPTY_STAFF_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSaving, setFormSaving] = useState(false);
  const [accountStaff, setAccountStaff] = useState<Staff | null>(null);
  const [accountChoices, setAccountChoices] = useState<Account[]>([]);
  const [linkedByAccount, setLinkedByAccount] = useState<Map<number, LinkedStaffInfo>>(
    () => new Map(),
  );
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const requestId = useRef(0);
  const accountRequestId = useRef(0);

  useEffect(() => {
    const nextQ = qInput.trim();
    if (nextQ === filters.q) return;
    const timer = setTimeout(() => {
      setFilters((prev) =>
        prev.q === nextQ ? prev : { ...prev, q: nextQ, page: 1 },
      );
    }, STAFF_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [qInput, filters.q]);

  useEffect(() => {
    const currentId = ++requestId.current;
    let active = true;
    setLoading(true);
    setError(null);
    listStaff(buildStaffQuery(filters))
      .then((response: StaffListResponse) => {
        if (!active || currentId !== requestId.current) return;
        setRows(response.items);
        setTotal(response.total);
        setDepartments(response.departments ?? []);
        setJobRoles(response.job_roles ?? []);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active || currentId !== requestId.current) return;
        setError(staffErrorMessage(err, '人员列表加载失败，请重试'));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters, reloadToken]);

  async function loadAccountChoices() {
    const currentId = ++accountRequestId.current;
    setAccountsLoading(true);
    setAccountsError(null);
    try {
      const [accountRes, staffItems] = await Promise.all([
        listAccounts(),
        (async () => {
          const items: Staff[] = [];
          let page = 1;
          for (;;) {
            const res = await listStaff({
              page,
              page_size: LINKED_STAFF_PAGE_SIZE,
            });
            items.push(...res.items);
            if (
              res.items.length < LINKED_STAFF_PAGE_SIZE ||
              items.length >= res.total
            ) {
              return items;
            }
            page += 1;
          }
        })(),
      ]);
      if (currentId !== accountRequestId.current) return;
      const map = new Map<number, LinkedStaffInfo>();
      for (const item of staffItems) {
        if (item.account_id !== null) {
          map.set(item.account_id, { id: item.id, name: item.name });
        }
      }
      setAccountChoices(accountRes.items);
      setLinkedByAccount(map);
    } catch (err) {
      if (currentId !== accountRequestId.current) return;
      setAccountsError(staffErrorMessage(err, '账号列表加载失败，请重试'));
    } finally {
      if (currentId === accountRequestId.current) setAccountsLoading(false);
    }
  }

  function openCreate() {
    setForm(EMPTY_STAFF_FORM);
    setFormError(null);
    setFormDialog({ mode: 'create' });
  }

  function openEdit(item: Staff) {
    setForm(staffFormFrom(item));
    setFormError(null);
    setFormDialog({ mode: 'edit', staff: item });
  }

  function closeFormDialog() {
    if (formSaving) return;
    setFormDialog(null);
    setFormError(null);
  }

  async function submitForm() {
    if (!formDialog || formSaving) return;
    setFormSaving(true);
    const result = await saveStaffAction(
      formDialog.mode,
      formDialog.mode === 'edit' ? formDialog.staff : null,
      form,
    );
    setFormSaving(false);
    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    setFormDialog(null);
    setFormError(null);
    setReloadToken((n) => n + 1);
    onToast?.(result.message);
  }

  async function handleToggleStatus(item: Staff) {
    if (statusBusyId !== null) return;
    const nextStatus = item.status === 'active' ? 'disabled' : 'active';
    setStatusBusyId(item.id);
    const result = await setStaffStatusAction(item, nextStatus);
    setStatusBusyId(null);
    if (!result.ok) {
      onToast?.(result.error);
      return;
    }
    setReloadToken((n) => n + 1);
    onToast?.(result.message);
  }

  function openAccountDialog(item: Staff) {
    setAccountStaff(item);
    void loadAccountChoices();
  }

  function handleAccountChanged(message: string) {
    setReloadToken((n) => n + 1);
    onToast?.(message);
  }

  function clearFilters() {
    setQInput('');
    setFilters(EMPTY_STAFF_FILTERS);
  }

  const active = hasActiveStaffFilters(filters, qInput);
  const totalPages = staffPageCount(total);
  const departmentOptions = [
    { value: '', label: '全部部门' },
    ...departments.map((department) => ({ value: department, label: department })),
  ];
  const jobRoleOptions = [
    { value: '', label: '全部岗位' },
    ...jobRoles.map((jobRole) => ({ value: jobRole, label: jobRole })),
  ];
  const statusOptions = [
    { value: '', label: '全部状态' },
    { value: 'active', label: '在职' },
    { value: 'left', label: '离职' },
    { value: 'disabled', label: '停用' },
  ];

  return (
    <section id="v-staff" className="view staff-page" aria-label="人员管理">
      <div className="page-head">
        <div className="ph-left">
          <h1 className="page-title">人员管理</h1>
          {!loading && !error && (
            <span id="staff-count" className="page-sub">
              {staffCountText(total)}
            </span>
          )}
        </div>
        <div className="ph-right staff-head-actions">
          <button
            type="button"
            className="btn"
            disabled
            title={STAFF_SYNC_HINT}
            aria-label={`从钉钉同步（${STAFF_SYNC_HINT}）`}
          >
            从钉钉同步
          </button>
          <button type="button" className="btn" onClick={() => setImportOpen(true)}>
            导入名单
          </button>
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            新增人员
          </button>
        </div>
      </div>

      <div className="filter-row staff-filters" role="group" aria-label="人员筛选">
        <div className="filter-field">
          <label className="filter-label" htmlFor="staff-search">
            搜索
          </label>
          <input
            id="staff-search"
            className="staff-search"
            type="text"
            placeholder="姓名 / 部门 / 岗位"
            value={qInput}
            onChange={(event) => setQInput(event.target.value)}
          />
        </div>
        <div className="filter-field">
          <label className="filter-label" htmlFor="staff-filter-department">
            部门
          </label>
          <Select
            id="staff-filter-department"
            value={filters.department}
            options={departmentOptions}
            placeholder="全部部门"
            ariaLabel="按部门筛选"
            onChange={(value) =>
              setFilters((prev) => changeStaffFilters(prev, { department: value }))
            }
          />
        </div>
        <div className="filter-field">
          <label className="filter-label" htmlFor="staff-filter-job">
            岗位
          </label>
          <Select
            id="staff-filter-job"
            value={filters.job_role}
            options={jobRoleOptions}
            placeholder="全部岗位"
            ariaLabel="按岗位筛选"
            onChange={(value) =>
              setFilters((prev) => changeStaffFilters(prev, { job_role: value }))
            }
          />
        </div>
        <div className="filter-field">
          <label className="filter-label" htmlFor="staff-filter-status">
            在职状态
          </label>
          <Select
            id="staff-filter-status"
            value={filters.status}
            options={statusOptions}
            placeholder="全部状态"
            ariaLabel="按在职状态筛选"
            onChange={(value) =>
              setFilters((prev) =>
                changeStaffFilters(prev, { status: value as '' | StaffStatus }),
              )
            }
          />
        </div>
        <button
          type="button"
          className="linkbtn f-clear"
          disabled={!active}
          onClick={clearFilters}
        >
          清空
        </button>
      </div>

      {error ? (
        <div className="state-box err" role="alert">
          <p className="state-title">{error}</p>
          <button
            type="button"
            className="btn"
            onClick={() => setReloadToken((n) => n + 1)}
          >
            重试
          </button>
        </div>
      ) : loading ? (
        <div className="state-box" role="status">
          <p className="loading-text">加载中…</p>
          <div className="skel-row" />
          <div className="skel-row" />
          <div className="skel-row" />
        </div>
      ) : rows.length === 0 ? (
        <div className="state-box">
          <p className="state-title">
            {active ? '没有符合筛选条件的人员' : '暂无人员'}
          </p>
          {active && (
            <button type="button" className="linkbtn" onClick={clearFilters}>
              清空筛选
            </button>
          )}
        </div>
      ) : (
        <>
          <StaffTable
            staff={rows}
            statusBusyId={statusBusyId}
            onEdit={openEdit}
            onToggleStatus={(item) => void handleToggleStatus(item)}
            onOpenAccount={openAccountDialog}
            onViewAccount={openAccountDialog}
          />
          {total > STAFF_PAGE_SIZE && (
            <div className="staff-pager" role="navigation" aria-label="人员分页">
              <button
                type="button"
                className="btn"
                disabled={filters.page <= 1}
                onClick={() =>
                  setFilters((prev) => ({ ...prev, page: Math.max(1, prev.page - 1) }))
                }
              >
                上一页
              </button>
              <span className="staff-page-info">
                第 {filters.page} / {totalPages} 页
              </span>
              <button
                type="button"
                className="btn"
                disabled={filters.page >= totalPages}
                onClick={() =>
                  setFilters((prev) => ({
                    ...prev,
                    page: Math.min(totalPages, prev.page + 1),
                  }))
                }
              >
                下一页
              </button>
            </div>
          )}
        </>
      )}

      {formDialog && (
        <StaffFormDialog
          key={formDialog.mode === 'edit' ? `edit-${formDialog.staff.id}` : 'create'}
          mode={formDialog.mode}
          staff={formDialog.mode === 'edit' ? formDialog.staff : undefined}
          values={form}
          saving={formSaving}
          error={formError}
          onChange={(next) => {
            setForm(next);
            if (formError) setFormError(null);
          }}
          onCancel={closeFormDialog}
          onSubmit={() => void submitForm()}
        />
      )}

      {accountStaff && (
        <StaffAccountDialog
          key={`${accountStaff.id}-${accountStaff.account_id ?? 'none'}`}
          staff={accountStaff}
          accounts={accountChoices}
          linkedByAccount={linkedByAccount}
          accountsLoading={accountsLoading}
          accountsError={accountsError}
          onRetryAccounts={() => void loadAccountChoices()}
          onClose={() => setAccountStaff(null)}
          onChanged={handleAccountChanged}
          onToast={onToast}
          onNavigateAccounts={onNavigateAccounts}
        />
      )}

      {importOpen && (
        <StaffImportDialog
          onClose={() => setImportOpen(false)}
          onImported={() => setReloadToken((n) => n + 1)}
          onToast={onToast}
        />
      )}
    </section>
  );
}
