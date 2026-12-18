import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, apiErrorMessage, createProject } from '../api/client';
import { OWNER_ROLES, statusLabel } from '../api/types';
import type { Account, ApiErrorBody, ProjectCreate, ProjectStatus } from '../api/types';
import DateField, { isValidIsoDate } from '../components/DateField';
import OwnerPicker from '../components/OwnerPicker';
import { ImportPanel } from './ImportPage';
import { STATUS_OPTIONS } from './ProjectListPage';
import './CreateProjectDialog.css';

export type CreateTab = 'single' | 'import';

export type CreateFormValues = {
  project_no: string;
  name: string;
  model: string;
  owner: string;
  owner_role: string;
  owner_account_id: number | null;
  status: ProjectStatus;
  plan_start_date: string;
  plan_finish_date: string;
  actual_finish_date: string;
  next_follow_up: string;
  risk_note: string;
};

export const EMPTY_CREATE_FORM: CreateFormValues = {
  project_no: '',
  name: '',
  model: '',
  owner: '',
  owner_role: '产品经理',
  owner_account_id: null,
  status: '进行中',
  plan_start_date: '',
  plan_finish_date: '',
  actual_finish_date: '',
  next_follow_up: '',
  risk_note: '',
};

type DateFieldKey =
  | 'plan_start_date'
  | 'plan_finish_date'
  | 'actual_finish_date'
  | 'next_follow_up';

const DATE_FIELDS: { key: DateFieldKey; label: string }[] = [
  { key: 'plan_start_date', label: '计划开始日' },
  { key: 'plan_finish_date', label: '计划完成日' },
  { key: 'actual_finish_date', label: '实际完成日' },
  { key: 'next_follow_up', label: '下次跟进日期' },
];

function trimmedOrNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function buildCreatePayload(
  form: CreateFormValues,
): { body?: ProjectCreate; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const projectNo = form.project_no.trim();
  if (!projectNo) errors.project_no = '请填写项目编号';
  const name = form.name.trim();
  if (!name) errors.name = '请填写项目名称';
  for (const { key, label } of DATE_FIELDS) {
    const trimmed = form[key].trim();
    if (trimmed && !isValidIsoDate(trimmed)) {
      errors[key] = `${label}格式应为 YYYY-MM-DD`;
    }
  }
  if (Object.keys(errors).length > 0) return { errors };
  const risk = form.risk_note.trim();
  const body: ProjectCreate = {
    project_no: projectNo,
    name,
    model: form.model.trim(),
    owner: form.owner.trim(),
    owner_role: form.owner_role,
    owner_account_id: form.owner_account_id,
    status: form.status,
    plan_start_date: trimmedOrNull(form.plan_start_date),
    plan_finish_date: trimmedOrNull(form.plan_finish_date),
    actual_finish_date: trimmedOrNull(form.actual_finish_date),
    next_follow_up: trimmedOrNull(form.next_follow_up),
    risk_note: risk ? risk : null,
  };
  return { body, errors };
}

function detailCode(body: ApiErrorBody): string | null {
  if (!body || typeof body !== 'object' || !('detail' in body)) return null;
  const detail = (body as { detail: unknown }).detail;
  return typeof detail === 'string' ? detail : null;
}

export function createErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409 && detailCode(err.body) === 'duplicate_project') {
      return '该项目编号与型号已存在';
    }
    if (err.status === 401) return '登录已失效，请重新登录';
  }
  return apiErrorMessage(err, '保存失败，请检查填写内容');
}

export type CreateSubmitResult =
  | { ok: true }
  | { ok: false; fieldErrors: Record<string, string> }
  | { ok: false; error: string };

export async function submitCreateProject(
  form: CreateFormValues,
): Promise<CreateSubmitResult> {
  const built = buildCreatePayload(form);
  if (!built.body) return { ok: false, fieldErrors: built.errors };
  try {
    await createProject(built.body);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: createErrorMessage(err) };
  }
}

export default function CreateProjectDialog({
  initialTab = 'single',
  onClose,
  onChanged,
  onCreated,
  accounts = [],
  accountsError = null,
  onRetryAccounts,
}: {
  initialTab?: CreateTab;
  onClose: () => void;
  onChanged: () => void;
  onCreated: () => void;
  accounts?: Account[];
  accountsError?: string | null;
  onRetryAccounts?: () => void;
}) {
  const [tab, setTab] = useState<CreateTab>(initialTab);
  const [form, setForm] = useState<CreateFormValues>(EMPTY_CREATE_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    closeRef.current?.focus();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (!saving) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [saving, onClose]);

  function updateField<K extends keyof CreateFormValues>(field: K, value: CreateFormValues[K]) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setFormError(null);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFormError(null);
    const result = await submitCreateProject(form);
    if (!mountedRef.current) return;
    if (result.ok) {
      onCreated();
      onClose();
      return;
    }
    if ('fieldErrors' in result) {
      setErrors(result.fieldErrors);
    } else {
      setErrors({});
      setFormError(result.error);
    }
    setSaving(false);
  }

  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div className="dialog create-dialog dialog-centered">
        <div className="dlg-hd">
          <h2 id="create-title">创建项目</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭创建项目弹层"
            ref={closeRef}
            onClick={() => onClose()}
            disabled={saving}
          >
            ×
          </button>
        </div>
        <div className="dlg-bd">
          <div className="create-tabs" role="tablist" aria-label="创建方式">
            <button
              type="button"
              role="tab"
              id="create-tab-single"
              aria-selected={tab === 'single'}
              aria-controls="create-panel-single"
              className="create-tab"
              onClick={() => setTab('single')}
              disabled={saving}
            >
              单个创建
            </button>
            <button
              type="button"
              role="tab"
              id="create-tab-import"
              aria-selected={tab === 'import'}
              aria-controls="create-panel-import"
              className="create-tab"
              onClick={() => setTab('import')}
              disabled={saving}
            >
              批量导入
            </button>
          </div>
          {tab === 'single' ? (
            <div
              role="tabpanel"
              id="create-panel-single"
              aria-labelledby="create-tab-single"
              data-tour="create-single"
            >
              <form id="create-form" className="create-form" onSubmit={handleSubmit} noValidate>
                <div className="fields-grid create-fields">
                  <div className="fld">
                    <label htmlFor="c-project-no">项目编号*</label>
                    <input
                      id="c-project-no"
                      type="text"
                      value={form.project_no}
                      disabled={saving}
                      onChange={(event) => updateField('project_no', event.target.value)}
                    />
                    {errors.project_no && (
                      <p className="field-err" role="alert">
                        {errors.project_no}
                      </p>
                    )}
                  </div>
                  <div className="fld">
                    <label htmlFor="c-name">项目名称*</label>
                    <input
                      id="c-name"
                      type="text"
                      maxLength={60}
                      value={form.name}
                      disabled={saving}
                      onChange={(event) => updateField('name', event.target.value)}
                    />
                    {errors.name && (
                      <p className="field-err" role="alert">
                        {errors.name}
                      </p>
                    )}
                  </div>
                  <div className="fld">
                    <label htmlFor="c-model">型号</label>
                    <input
                      id="c-model"
                      type="text"
                      value={form.model}
                      disabled={saving}
                      onChange={(event) => updateField('model', event.target.value)}
                    />
                  </div>
                  <OwnerPicker
                    accountId="c-owner-account"
                    ownerId="c-owner"
                    roleId="c-owner-role"
                    value={{
                      owner: form.owner,
                      owner_role: form.owner_role,
                      owner_account_id: form.owner_account_id,
                    }}
                    accounts={accounts}
                    accountsError={accountsError}
                    onRetryAccounts={onRetryAccounts}
                    disabled={saving}
                    onChange={(next) =>
                      setForm((prev) => ({
                        ...prev,
                        owner: next.owner,
                        owner_role: next.owner_role,
                        owner_account_id: next.owner_account_id,
                      }))
                    }
                  />
                  <div className="fld">
                    <label htmlFor="c-status">项目状态</label>
                    <select
                      id="c-status"
                      value={form.status}
                      disabled={saving}
                      onChange={(event) =>
                        updateField('status', event.target.value as ProjectStatus)
                      }
                    >
                      {STATUS_OPTIONS.map((status) => (
                        <option key={status} value={status}>
                          {statusLabel(status)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="fld">
                    <label htmlFor="c-plan-start">计划开始日</label>
                    <DateField
                      id="c-plan-start"
                      value={form.plan_start_date}
                      disabled={saving}
                      onChange={(value) => updateField('plan_start_date', value)}
                    />
                    {errors.plan_start_date && (
                      <p className="field-err" role="alert">
                        {errors.plan_start_date}
                      </p>
                    )}
                  </div>
                  <div className="fld">
                    <label htmlFor="c-plan-finish">计划完成日</label>
                    <DateField
                      id="c-plan-finish"
                      value={form.plan_finish_date}
                      disabled={saving}
                      onChange={(value) => updateField('plan_finish_date', value)}
                    />
                    {errors.plan_finish_date && (
                      <p className="field-err" role="alert">
                        {errors.plan_finish_date}
                      </p>
                    )}
                  </div>
                  <div className="fld">
                    <label htmlFor="c-actual-finish">实际完成日</label>
                    <DateField
                      id="c-actual-finish"
                      value={form.actual_finish_date}
                      disabled={saving}
                      onChange={(value) => updateField('actual_finish_date', value)}
                    />
                    {errors.actual_finish_date && (
                      <p className="field-err" role="alert">
                        {errors.actual_finish_date}
                      </p>
                    )}
                  </div>
                  <div className="fld">
                    <label htmlFor="c-next-follow">下次跟进日期</label>
                    <DateField
                      id="c-next-follow"
                      value={form.next_follow_up}
                      disabled={saving}
                      onChange={(value) => updateField('next_follow_up', value)}
                    />
                    {errors.next_follow_up && (
                      <p className="field-err" role="alert">
                        {errors.next_follow_up}
                      </p>
                    )}
                  </div>
                  <div className="fld span3">
                    <label htmlFor="c-risk">风险备注</label>
                    <input
                      id="c-risk"
                      type="text"
                      maxLength={120}
                      value={form.risk_note}
                      disabled={saving}
                      onChange={(event) => updateField('risk_note', event.target.value)}
                    />
                  </div>
                </div>
                {formError && (
                  <p className="form-err" role="alert">
                    {formError}
                  </p>
                )}
              </form>
            </div>
          ) : (
            <div
              role="tabpanel"
              id="create-panel-import"
              aria-labelledby="create-tab-import"
              data-tour="create-import"
            >
              <ImportPanel onImported={onChanged} />
            </div>
          )}
        </div>
        {tab === 'single' && (
          <div className="dlg-ft">
            <button type="button" className="btn" onClick={() => onClose()} disabled={saving}>
              取消
            </button>
            <button
              type="submit"
              form="create-form"
              className="btn btn-primary"
              disabled={saving}
            >
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
