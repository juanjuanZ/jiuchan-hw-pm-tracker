import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  apiErrorMessage,
  createAccount,
  resetAccountPassword,
  updateAccount,
} from '../api/client';
import { OWNER_ROLES } from '../api/types';
import type { Account, AccountCreate, AccountPatch, AuthUser, Role } from '../api/types';
import { roleLabel } from '../auth/logic';
import Field, { FormFields } from '../components/Field';
import SuccessTick from '../components/SuccessTick';
import {
  displayNameError,
  firstErrorKey,
  focusFirstInvalid,
  postError,
  usernameError,
} from '../components/formValidation';
import './AccountsPage.css';

export const ACCOUNT_TOASTS = {
  created: '已新增账号，请复制初始口令',
  saved: '已保存',
  reset: '口令已重置，请复制新初始口令',
  disabled: '已停用',
  enabled: '已启用',
} as const;

export type AccountFormValues = {
  username: string;
  display_name: string;
  job_role: string;
  role: Role;
  is_active: boolean;
};

export type AccountFieldKey = keyof AccountFormValues;

export const EMPTY_ACCOUNT_FORM: AccountFormValues = {
  username: '',
  display_name: '',
  job_role: '产品经理',
  role: 'member',
  is_active: true,
};

export function accountFormFrom(account: Account): AccountFormValues {
  return {
    username: account.username,
    display_name: account.display_name,
    job_role: account.job_role,
    role: account.role,
    is_active: account.is_active,
  };
}

export const ACCOUNT_FIELD_IDS: Record<AccountFieldKey, string> = {
  username: 'acct-username',
  display_name: 'acct-display',
  job_role: 'acct-job',
  role: 'acct-role',
  is_active: 'acct-status',
};

export function accountFieldOrder(mode: 'create' | 'edit'): AccountFieldKey[] {
  return mode === 'create'
    ? ['username', 'display_name', 'job_role', 'role']
    : ['username', 'display_name', 'job_role', 'role', 'is_active'];
}

export function accountFocusIds(mode: 'create' | 'edit'): string[] {
  return accountFieldOrder(mode).map((key) =>
    mode === 'edit' && key === 'username' ? 'acct-username-ro' : ACCOUNT_FIELD_IDS[key],
  );
}

export function validateAccountForm(
  form: AccountFormValues,
  mode: 'create' | 'edit',
  isSelf = false,
): Partial<Record<AccountFieldKey, string>> {
  const errors: Partial<Record<AccountFieldKey, string>> = {};
  if (mode === 'create') {
    const usernameErr = usernameError(form.username);
    if (usernameErr) errors.username = usernameErr;
  }
  const displayErr = displayNameError(form.display_name);
  if (displayErr) errors.display_name = displayErr;
  const jobErr = postError(form.job_role);
  if (jobErr) errors.job_role = jobErr;
  if (mode === 'edit' && isSelf && form.role === 'member') {
    errors.role = '不能把自己降级为成员，请保留管理员角色（当前选择成员）';
  }
  if (mode === 'edit' && isSelf && !form.is_active) {
    errors.is_active = '不能停用自己，请保留启用状态（当前选择停用）';
  }
  return errors;
}

export function formatLastLogin(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function buildAccountCreate(form: AccountFormValues): {
  body?: AccountCreate;
  error?: string;
} {
  const errors = validateAccountForm(form, 'create');
  const first = firstErrorKey(errors, accountFieldOrder('create'));
  if (first) return { error: errors[first as AccountFieldKey] };
  return {
    body: {
      username: form.username.trim(),
      display_name: form.display_name.trim(),
      job_role: form.job_role.trim(),
      role: form.role,
    },
  };
}

export function buildAccountUpdate(
  form: AccountFormValues,
  isSelf: boolean,
): { body?: AccountPatch; error?: string } {
  const errors = validateAccountForm(form, 'edit', isSelf);
  const first = firstErrorKey(errors, accountFieldOrder('edit'));
  if (first) return { error: errors[first as AccountFieldKey] };
  return {
    body: {
      display_name: form.display_name.trim(),
      job_role: form.job_role.trim(),
      role: form.role,
      is_active: form.is_active,
    },
  };
}

export async function createAccountAction(
  form: AccountFormValues,
): Promise<
  { ok: true; username: string; initialPassword: string } | { ok: false; error: string }
> {
  const built = buildAccountCreate(form);
  if (!built.body) return { ok: false, error: built.error ?? '新增账号失败，请重试' };
  try {
    const result = await createAccount(built.body);
    return {
      ok: true,
      username: result.account.username,
      initialPassword: result.initial_password,
    };
  } catch (err) {
    return { ok: false, error: apiErrorMessage(err, '新增账号失败，请重试') };
  }
}

export async function updateAccountAction(
  account: Account,
  form: AccountFormValues,
  isSelf: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const built = buildAccountUpdate(form, isSelf);
  if (!built.body) return { ok: false, error: built.error ?? '保存失败，请重试' };
  try {
    await updateAccount(account.id, built.body);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: apiErrorMessage(err, '保存失败，请重试') };
  }
}

export async function resetAccountPasswordAction(
  account: Account,
): Promise<
  { ok: true; username: string; initialPassword: string } | { ok: false; error: string }
> {
  try {
    const result = await resetAccountPassword(account.id);
    return {
      ok: true,
      username: result.account.username,
      initialPassword: result.initial_password,
    };
  } catch (err) {
    return { ok: false, error: apiErrorMessage(err, '重置口令失败，请重试') };
  }
}

export async function setAccountActiveAction(
  account: Account,
  active: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await updateAccount(account.id, { is_active: active });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: apiErrorMessage(err, active ? '启用失败，请重试' : '停用失败，请重试'),
    };
  }
}

export async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

export function disableConfirmMessage(account: Account): string {
  return `停用后「${account.display_name}」将立即退出登录并无法登录，确定停用吗？`;
}

export function resetConfirmMessage(account: Account): string {
  return `确定重置「${account.display_name}」的口令？重置后旧口令失效。`;
}

export function AccountsTable({
  accounts,
  currentUserId,
  enableBusyId = null,
  onEdit,
  onReset,
  onDisable,
  onEnable,
}: {
  accounts: Account[];
  currentUserId: number;
  enableBusyId?: number | null;
  onEdit?: (account: Account) => void;
  onReset?: (account: Account) => void;
  onDisable?: (account: Account) => void;
  onEnable?: (account: Account) => void;
}) {
  const enabledAdminCount = accounts.filter((a) => a.role === 'admin' && a.is_active).length;
  return (
    <div className="table-wrap">
      <table className="data-table accounts-table" aria-label="账号列表">
        <colgroup>
          <col style={{ width: 130 }} />
          <col style={{ width: 120 }} />
          <col style={{ width: 110 }} />
          <col style={{ width: 80 }} />
          <col style={{ width: 72 }} />
          <col style={{ width: 150 }} />
          <col style={{ width: 210 }} />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">用户名</th>
            <th scope="col">显示名</th>
            <th scope="col">岗位</th>
            <th scope="col">角色</th>
            <th scope="col">状态</th>
            <th scope="col">最近登录</th>
            <th scope="col">操作</th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((account) => {
            const isSelf = account.id === currentUserId;
            const selfIsLastAdmin =
              isSelf && account.role === 'admin' && account.is_active && enabledAdminCount <= 1;
            return (
              <tr key={account.id}>
                <td>{account.username}</td>
                <td>{account.display_name}</td>
                <td>{account.job_role}</td>
                <td>{roleLabel(account.role)}</td>
                <td>
                  <span className={`badge ${account.is_active ? 'st-run' : 'st-stop'}`}>
                    {account.is_active ? '启用' : '停用'}
                  </span>
                </td>
                <td>{formatLastLogin(account.last_login_at)}</td>
                <td>
                  <div className="acct-row-ops">
                    <button
                      type="button"
                      className="linkbtn"
                      onClick={() => onEdit?.(account)}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className="linkbtn"
                      disabled={isSelf}
                      title={isSelf ? '修改自己的口令请用修改密码' : undefined}
                      aria-label={isSelf ? '修改自己的口令请用修改密码' : undefined}
                      onClick={() => {
                        if (isSelf) return;
                        onReset?.(account);
                      }}
                    >
                      重置口令
                    </button>
                    {account.is_active ? (
                      <button
                        type="button"
                        className="linkbtn row-del"
                        disabled={isSelf}
                        title={
                          isSelf
                            ? selfIsLastAdmin
                              ? '至少保留一名启用的管理员'
                              : '不能停用自己'
                            : undefined
                        }
                        onClick={() => {
                          if (isSelf) return;
                          onDisable?.(account);
                        }}
                      >
                        停用
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="linkbtn"
                        disabled={enableBusyId === account.id}
                        onClick={() => onEnable?.(account)}
                      >
                        启用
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

export function AccountFormDialog({
  mode,
  account,
  values,
  isSelf = false,
  selfIsLastAdmin = false,
  saving = false,
  error,
  onChange,
  onCancel,
  onSubmit,
}: {
  mode: 'create' | 'edit';
  account?: Account;
  values: AccountFormValues;
  isSelf?: boolean;
  selfIsLastAdmin?: boolean;
  saving?: boolean;
  error?: string | null;
  onChange: (next: AccountFormValues) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pendingFocusRef = useRef(false);
  const [touched, setTouched] = useState<Partial<Record<AccountFieldKey, boolean>>>({});
  const [attempted, setAttempted] = useState(false);
  const [focusTick, setFocusTick] = useState(0);

  const order = accountFieldOrder(mode);
  const allErrors = validateAccountForm(values, mode, isSelf);
  const serverErrors: Partial<Record<AccountFieldKey, string>> = {};
  if (error) {
    if (mode === 'create' && error === '用户名已存在') serverErrors.username = error;
    else if (mode === 'edit' && error === '不能把自己降级为成员') serverErrors.role = error;
    else if (mode === 'edit' && error === '不能停用自己') serverErrors.is_active = error;
  }
  const mappedServerError = Object.values(serverErrors).includes(error ?? '');
  const formError = error && !mappedServerError ? error : null;

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    focusFirstInvalid(formRef.current, accountFocusIds(mode));
  }, [focusTick, mode]);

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

  function fieldError(field: AccountFieldKey): string {
    const local = attempted || touched[field] ? allErrors[field] ?? '' : '';
    return local || serverErrors[field] || '';
  }

  function markTouched(field: AccountFieldKey, immediate = false) {
    if (!immediate && !attempted && touched[field]) return;
    setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  }

  function update(field: AccountFieldKey, value: string | boolean, immediate = false) {
    onChange({ ...values, [field]: value });
    if (immediate) markTouched(field, true);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setAttempted(true);
    if (Object.keys(allErrors).length > 0) {
      pendingFocusRef.current = true;
      setFocusTick((t) => t + 1);
      return;
    }
    onSubmit();
  }

  const jobOptions: string[] = OWNER_ROLES.includes(values.job_role as (typeof OWNER_ROLES)[number])
    ? [...OWNER_ROLES]
    : values.job_role
      ? [values.job_role, ...OWNER_ROLES]
      : [...OWNER_ROLES];

  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'create' ? '新增账号' : '编辑账号'}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onCancel();
      }}
    >
      <div className="dialog dialog-sm">
        <div className="dlg-hd">
          <h2>{mode === 'create' ? '新增账号' : '编辑账号'}</h2>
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
              {mode === 'create' ? (
                <Field label="用户名" htmlFor="acct-username" required error={fieldError('username')}>
                  <input
                    id="acct-username"
                    type="text"
                    autoComplete="off"
                    placeholder="小写字母、数字或 . _ -"
                    value={values.username}
                    disabled={saving}
                    onBlur={() => markTouched('username')}
                    onChange={(event) => update('username', event.target.value)}
                  />
                </Field>
              ) : (
                <Field label="用户名" htmlFor="acct-username-ro">
                  <div className="ro" id="acct-username-ro">
                    {account?.username}
                  </div>
                </Field>
              )}
              <Field label="显示名" htmlFor="acct-display" required error={fieldError('display_name')}>
                <input
                  id="acct-display"
                  type="text"
                  value={values.display_name}
                  disabled={saving}
                  onBlur={() => markTouched('display_name')}
                  onChange={(event) => update('display_name', event.target.value)}
                />
              </Field>
              <Field label="岗位" htmlFor="acct-job" required error={fieldError('job_role')}>
                <select
                  id="acct-job"
                  value={values.job_role}
                  disabled={saving}
                  onBlur={() => markTouched('job_role')}
                  onChange={(event) => update('job_role', event.target.value, true)}
                >
                  <option value="">请选择岗位</option>
                  {jobOptions.map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="角色" htmlFor="acct-role" optional error={fieldError('role')}>
                <select
                  id="acct-role"
                  value={values.role}
                  disabled={saving}
                  onBlur={() => markTouched('role')}
                  onChange={(event) => update('role', event.target.value as Role, true)}
                >
                  <option
                    value="member"
                    disabled={mode === 'edit' && isSelf}
                    title={
                      mode === 'edit' && isSelf
                        ? selfIsLastAdmin
                          ? '至少保留一名启用的管理员'
                          : '不能把自己降级为成员'
                        : undefined
                    }
                  >
                    成员
                  </option>
                  <option value="admin">管理员</option>
                </select>
              </Field>
              {mode === 'edit' && (
                <Field label="状态" htmlFor="acct-status" optional error={fieldError('is_active')}>
                  <select
                    id="acct-status"
                    value={values.is_active ? 'active' : 'inactive'}
                    disabled={saving}
                    onBlur={() => markTouched('is_active')}
                    onChange={(event) =>
                      update('is_active', event.target.value === 'active', true)
                    }
                  >
                    <option value="active">启用</option>
                    <option
                      value="inactive"
                      disabled={isSelf}
                      title={
                        isSelf
                          ? selfIsLastAdmin
                            ? '至少保留一名启用的管理员'
                            : '不能停用自己'
                          : undefined
                      }
                    >
                      停用
                    </option>
                  </select>
                </Field>
              )}
            </FormFields>
            {formError && (
              <p className="form-err acct-form-err" role="alert">
                {formError}
              </p>
            )}
          </div>
          <div className="dlg-ft">
            <button type="button" className="btn" onClick={onCancel} disabled={saving}>
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? '保存中…' : mode === 'create' ? '新增账号' : '保存修改'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function AccountsConfirmDialog({
  title,
  message,
  confirmLabel,
  danger = false,
  saving = false,
  error,
  onCancel,
  onConfirm,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  saving?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);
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

  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onCancel();
      }}
    >
      <div className="dialog dialog-sm">
        <div className="dlg-hd">
          <h2>{title}</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭"
            onClick={onCancel}
            disabled={saving}
          >
            ×
          </button>
        </div>
        <div className="dlg-bd">
          <p className="acct-confirm-msg">{message}</p>
          {error && (
            <p className="form-err acct-form-err" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="dlg-ft">
          <button
            ref={cancelRef}
            type="button"
            className="btn"
            onClick={onCancel}
            disabled={saving}
          >
            取消
          </button>
          <button
            type="button"
            className={danger ? 'btn btn-danger' : 'btn btn-primary'}
            onClick={onConfirm}
            disabled={saving}
          >
            {saving ? '处理中…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function InitialPasswordReveal({
  username,
  password,
  message = ACCOUNT_TOASTS.created,
  onCopy,
  onClose,
}: {
  username: string;
  password: string;
  message?: string;
  onCopy: () => void;
  onClose: () => void;
}) {
  return (
    <div
      className="pwd-reveal"
      role="region"
      aria-label="初始口令"
      data-autodismiss="false"
    >
      <div className="pwd-hd">
        <SuccessTick />
        <span>{message}</span>
      </div>
      <div className="pwd-row">
        <code className="pwd-code" id="init-pwd" aria-label={`${username} 的初始口令`}>
          {password}
        </code>
        <button type="button" className="btn btn-sm" onClick={onCopy}>
          复制
        </button>
        <button type="button" className="btn btn-sm" onClick={onClose}>
          我已保存，关闭
        </button>
      </div>
      <p className="pwd-note">
        初始口令仅显示这一次；离开或刷新本页、或点击「我已保存，关闭」后即清空，不再显示、不可再查看或重开，成员首登需修改密码。
      </p>
    </div>
  );
}

export const InitialPasswordDialog = InitialPasswordReveal;

export default function AccountsPage({
  user,
  accounts,
  accountsError = null,
  onRetryAccounts,
  onAccountsChanged,
  onToast,
}: {
  user: AuthUser;
  accounts: Account[];
  accountsError?: string | null;
  onRetryAccounts?: () => void;
  onAccountsChanged?: () => void;
  onToast?: (message: string) => void;
}) {
  const [dialog, setDialog] = useState<
    { mode: 'create' } | { mode: 'edit'; account: Account } | null
  >(null);
  const [form, setForm] = useState<AccountFormValues>(EMPTY_ACCOUNT_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSaving, setFormSaving] = useState(false);
  const [confirm, setConfirm] = useState<
    { kind: 'reset' | 'disable'; account: Account } | null
  >(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmSaving, setConfirmSaving] = useState(false);
  const [enableBusyId, setEnableBusyId] = useState<number | null>(null);
  const [initialPwd, setInitialPwd] = useState<{
    username: string;
    password: string;
    message: string;
  } | null>(null);

  function openCreate() {
    setForm(EMPTY_ACCOUNT_FORM);
    setFormError(null);
    setDialog({ mode: 'create' });
  }

  function openEdit(account: Account) {
    setForm(accountFormFrom(account));
    setFormError(null);
    setDialog({ mode: 'edit', account });
  }

  function closeFormDialog() {
    if (formSaving) return;
    setDialog(null);
    setFormError(null);
  }

  async function submitForm() {
    if (!dialog || formSaving) return;
    setFormError(null);
    setFormSaving(true);
    if (dialog.mode === 'create') {
      const result = await createAccountAction(form);
      setFormSaving(false);
      if (!result.ok) {
        setFormError(result.error);
        return;
      }
      setDialog(null);
      setForm(EMPTY_ACCOUNT_FORM);
      setInitialPwd({
        username: result.username,
        password: result.initialPassword,
        message: ACCOUNT_TOASTS.created,
      });
      onAccountsChanged?.();
      onToast?.(ACCOUNT_TOASTS.created);
    } else {
      const isSelf = dialog.account.id === user.id;
      const result = await updateAccountAction(dialog.account, form, isSelf);
      setFormSaving(false);
      if (!result.ok) {
        setFormError(result.error);
        return;
      }
      setDialog(null);
      onAccountsChanged?.();
      onToast?.(ACCOUNT_TOASTS.saved);
    }
  }

  function askReset(account: Account) {
    setConfirmError(null);
    setConfirm({ kind: 'reset', account });
  }

  function askDisable(account: Account) {
    if (account.id === user.id) return;
    setConfirmError(null);
    setConfirm({ kind: 'disable', account });
  }

  function closeConfirm() {
    if (confirmSaving) return;
    setConfirm(null);
    setConfirmError(null);
  }

  async function confirmReset() {
    if (!confirm || confirm.kind !== 'reset' || confirmSaving) return;
    setConfirmError(null);
    setConfirmSaving(true);
    const result = await resetAccountPasswordAction(confirm.account);
    setConfirmSaving(false);
    if (!result.ok) {
      setConfirmError(result.error);
      return;
    }
    setConfirm(null);
    setInitialPwd({
      username: result.username,
      password: result.initialPassword,
      message: ACCOUNT_TOASTS.reset,
    });
    onAccountsChanged?.();
    onToast?.(ACCOUNT_TOASTS.reset);
  }

  async function confirmDisable() {
    if (!confirm || confirm.kind !== 'disable' || confirmSaving) return;
    if (confirm.account.id === user.id) {
      setConfirmError('不能停用自己');
      return;
    }
    setConfirmError(null);
    setConfirmSaving(true);
    const result = await setAccountActiveAction(confirm.account, false);
    setConfirmSaving(false);
    if (!result.ok) {
      setConfirmError(result.error);
      return;
    }
    setConfirm(null);
    onAccountsChanged?.();
    onToast?.(ACCOUNT_TOASTS.disabled);
  }

  async function handleEnable(account: Account) {
    if (enableBusyId !== null) return;
    setEnableBusyId(account.id);
    const result = await setAccountActiveAction(account, true);
    setEnableBusyId(null);
    if (!result.ok) {
      onToast?.(result.error);
      return;
    }
    onAccountsChanged?.();
    onToast?.(ACCOUNT_TOASTS.enabled);
  }

  async function handleCopy() {
    if (!initialPwd) return;
    const ok = await copyText(initialPwd.password);
    onToast?.(ok ? '已复制初始口令' : '复制失败，请手动复制');
  }

  return (
    <section id="v-accounts" className="view accounts-page" aria-label="账号管理">
      <div className="page-head">
        <div className="ph-left">
          <h1 className="page-title">账号管理</h1>
        </div>
        <div className="ph-right">
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            新增账号
          </button>
        </div>
      </div>

      {accountsError && (
        <div className="state-box err accounts-error" role="alert">
          <p className="state-title">{accountsError}</p>
          {onRetryAccounts && (
            <button type="button" className="btn" onClick={onRetryAccounts}>
              重试
            </button>
          )}
        </div>
      )}

      {!accountsError && accounts.length === 0 ? (
        <div className="state-box">
          <p className="state-title">暂无账号</p>
        </div>
      ) : accounts.length > 0 ? (
        <AccountsTable
          accounts={accounts}
          currentUserId={user.id}
          enableBusyId={enableBusyId}
          onEdit={openEdit}
          onReset={askReset}
          onDisable={askDisable}
          onEnable={(account) => void handleEnable(account)}
        />
      ) : null}

      {dialog && (
        <AccountFormDialog
          key={dialog.mode === 'edit' ? `edit-${dialog.account.id}` : 'create'}
          mode={dialog.mode}
          account={dialog.mode === 'edit' ? dialog.account : undefined}
          values={form}
          isSelf={dialog.mode === 'edit' && dialog.account.id === user.id}
          selfIsLastAdmin={
            dialog.mode === 'edit' &&
            dialog.account.id === user.id &&
            dialog.account.role === 'admin' &&
            dialog.account.is_active &&
            accounts.filter((a) => a.role === 'admin' && a.is_active).length <= 1
          }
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

      {confirm && (
        <AccountsConfirmDialog
          title={confirm.kind === 'reset' ? '重置口令' : '停用账号'}
          message={
            confirm.kind === 'reset'
              ? resetConfirmMessage(confirm.account)
              : disableConfirmMessage(confirm.account)
          }
          confirmLabel={confirm.kind === 'reset' ? '确认重置' : '确认停用'}
          danger={confirm.kind === 'disable'}
          saving={confirmSaving}
          error={confirmError}
          onCancel={closeConfirm}
          onConfirm={() =>
            void (confirm.kind === 'reset' ? confirmReset() : confirmDisable())
          }
        />
      )}

      {initialPwd && (
        <InitialPasswordReveal
          username={initialPwd.username}
          password={initialPwd.password}
          message={initialPwd.message}
          onCopy={() => void handleCopy()}
          onClose={() => setInitialPwd(null)}
        />
      )}
    </section>
  );
}
