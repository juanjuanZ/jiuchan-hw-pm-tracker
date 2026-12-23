import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, apiErrorMessage, createProject } from '../api/client';
import { OWNER_ROLES, statusLabel } from '../api/types';
import type { Account, ApiErrorBody, ProjectCreate, ProjectStatus, StaffOption } from '../api/types';
import DateField, { isValidIsoDate } from '../components/DateField';
import Field, { FieldPair, FormFields } from '../components/Field';
import {
  dateFormatError,
  focusFirstInvalid,
  planDateRangeError,
  readableValidationMessages,
  requiredError,
} from '../components/formValidation';
import OwnerPicker, { type OwnerFields } from '../components/OwnerPicker';
import Select from '../components/Select';
import { ImportPanel } from './ImportPage';
import { STATUS_OPTIONS } from './ProjectListPage';
import './CreateProjectDialog.css';

export type CreateTab = 'single' | 'import';
export type CreateStep = 1 | 2 | 3;
export type CreateFieldKey = keyof CreateFormValues;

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

export const CREATE_SUCCESS_TOAST = '已创建，可继续维护节点';

export const CREATE_STEPS: { step: CreateStep; name: string }[] = [
  { step: 1, name: '基本信息' },
  { step: 2, name: '负责人与计划' },
  { step: 3, name: '收尾选填' },
];

const STEP_FIELDS: Record<CreateStep, CreateFieldKey[]> = {
  1: ['project_no', 'name', 'model'],
  2: ['owner_account_id', 'owner', 'owner_role', 'status', 'plan_start_date', 'plan_finish_date'],
  3: ['actual_finish_date', 'next_follow_up', 'risk_note'],
};

const FIELD_IDS: Record<CreateFieldKey, string> = {
  project_no: 'c-project-no',
  name: 'c-name',
  model: 'c-model',
  owner_account_id: 'c-owner-account',
  owner: 'c-owner',
  owner_role: 'c-owner-role',
  status: 'c-status',
  plan_start_date: 'c-plan-start',
  plan_finish_date: 'c-plan-finish',
  actual_finish_date: 'c-actual-finish',
  next_follow_up: 'c-next-follow',
  risk_note: 'c-risk',
};

function trimmedOrNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function createStepIndicator(step: CreateStep): string {
  const def = CREATE_STEPS.find((item) => item.step === step) ?? CREATE_STEPS[0];
  return `${step}/3 ${def.name}`;
}

export function createFieldIdsForStep(step: CreateStep): string[] {
  return STEP_FIELDS[step].map((key) => FIELD_IDS[key]);
}

function stepForField(field: CreateFieldKey): CreateStep {
  if (field === 'plan_start_date' || field === 'plan_finish_date') return 2;
  for (const { step } of CREATE_STEPS) {
    if (STEP_FIELDS[step].includes(field)) return step;
  }
  return 1;
}

export function validateCreateStep(
  step: CreateStep,
  form: CreateFormValues,
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (step === 1) {
    const projectNoError = requiredError('项目编号', form.project_no.trim());
    if (projectNoError) errors.project_no = projectNoError;
    const nameError = requiredError('项目名称', form.name.trim());
    if (nameError) errors.name = nameError;
  }
  if (step === 2) {
    for (const key of ['plan_start_date', 'plan_finish_date'] as const) {
      const trimmed = form[key].trim();
      if (trimmed && !isValidIsoDate(trimmed)) {
        errors[key] = dateFormatError(trimmed);
      }
    }
    if (!errors.plan_start_date && !errors.plan_finish_date) {
      const pairError = planDateRangeError(form.plan_start_date, form.plan_finish_date);
      if (pairError) errors.plan_finish_date = pairError;
    }
  }
  if (step === 3) {
    for (const key of ['actual_finish_date', 'next_follow_up'] as const) {
      const trimmed = form[key].trim();
      if (trimmed && !isValidIsoDate(trimmed)) {
        errors[key] = dateFormatError(trimmed);
      }
    }
  }
  return errors;
}

export function validateCreateForm(form: CreateFormValues): Record<string, string> {
  return {
    ...validateCreateStep(1, form),
    ...validateCreateStep(2, form),
    ...validateCreateStep(3, form),
  };
}

export function firstCreateErrorStep(errors: Record<string, string>): CreateStep | null {
  for (const { step } of CREATE_STEPS) {
    if (STEP_FIELDS[step].some((key) => errors[key])) return step;
  }
  return null;
}

export function buildCreatePayload(
  form: CreateFormValues,
): { body?: ProjectCreate; errors: Record<string, string> } {
  const errors = validateCreateForm(form);
  if (Object.keys(errors).length > 0) return { errors };
  const risk = form.risk_note.trim();
  const body: ProjectCreate = {
    project_no: form.project_no.trim(),
    name: form.name.trim(),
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
    if (err.status === 422) {
      const messages = readableValidationMessages(err.body);
      if (messages.length > 0) return messages.join('；');
    }
  }
  if (err instanceof TypeError) return '无法连接服务器，请检查网络后重试';
  return apiErrorMessage(err, '创建项目失败，请稍后重试');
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
  staffOptions = [],
  onRetryAccounts,
}: {
  initialTab?: CreateTab;
  onClose: () => void;
  onChanged: () => void;
  onCreated: () => void;
  accounts?: Account[];
  accountsError?: string | null;
  staffOptions?: StaffOption[];
  onRetryAccounts?: () => void;
}) {
  const [tab, setTab] = useState<CreateTab>(initialTab);
  const [step, setStep] = useState<CreateStep>(1);
  const [form, setForm] = useState<CreateFormValues>(EMPTY_CREATE_FORM);
  const formRef = useRef<CreateFormValues>(EMPTY_CREATE_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const formElRef = useRef<HTMLFormElement>(null);
  const pendingFocusRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    closeRef.current?.focus();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    focusFirstInvalid(formElRef.current, createFieldIdsForStep(step));
  }, [errors, step]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (!saving) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [saving, onClose]);

  function storeForm(next: CreateFormValues) {
    formRef.current = next;
    setForm(next);
  }

  function updateField<K extends keyof CreateFormValues>(
    field: K,
    value: CreateFormValues[K],
    immediate = false,
  ) {
    const next = { ...formRef.current, [field]: value };
    storeForm(next);
    setFormError(null);
    setErrors((prev) => {
      const keys: CreateFieldKey[] =
        field === 'plan_start_date' || field === 'plan_finish_date'
          ? ['plan_start_date', 'plan_finish_date']
          : [field];
      const hadError = keys.some((key) => prev[key]);
      if (!immediate && !hadError) return prev;
      const nextErrors = { ...prev };
      for (const key of keys) delete nextErrors[key];
      const stepErrors = validateCreateStep(stepForField(field as CreateFieldKey), next);
      for (const key of keys) {
        if (stepErrors[key]) nextErrors[key] = stepErrors[key];
      }
      return nextErrors;
    });
  }

  function updateOwner(next: OwnerFields) {
    storeForm({
      ...formRef.current,
      owner: next.owner,
      owner_role: next.owner_role,
      owner_account_id: next.owner_account_id,
    });
    setFormError(null);
  }

  function validateOnBlur(field: CreateFieldKey) {
    const next = formRef.current;
    setErrors((prev) => {
      const stepErrors = validateCreateStep(stepForField(field), next);
      const keys: CreateFieldKey[] =
        field === 'plan_start_date' || field === 'plan_finish_date'
          ? ['plan_start_date', 'plan_finish_date']
          : [field];
      const nextErrors = { ...prev };
      for (const key of keys) delete nextErrors[key];
      for (const key of keys) {
        if (stepErrors[key]) nextErrors[key] = stepErrors[key];
      }
      return nextErrors;
    });
  }

  function requestFocus() {
    pendingFocusRef.current = true;
  }

  function handleNext() {
    if (saving) return;
    const stepErrors = validateCreateStep(step, formRef.current);
    if (Object.keys(stepErrors).length > 0) {
      setErrors((prev) => ({ ...prev, ...stepErrors }));
      requestFocus();
      return;
    }
    if (step < 3) setStep((step + 1) as CreateStep);
  }

  function handlePrev() {
    if (saving) return;
    if (step > 1) setStep((step - 1) as CreateStep);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (step < 3) {
      handleNext();
      return;
    }
    const allErrors = validateCreateForm(formRef.current);
    if (Object.keys(allErrors).length > 0) {
      const firstStep = firstCreateErrorStep(allErrors) ?? step;
      setErrors(allErrors);
      if (firstStep !== step) setStep(firstStep);
      requestFocus();
      return;
    }
    setSaving(true);
    setFormError(null);
    const result = await submitCreateProject(formRef.current);
    if (!mountedRef.current) return;
    if (result.ok) {
      onCreated();
      onClose();
      return;
    }
    if ('fieldErrors' in result) {
      const firstStep = firstCreateErrorStep(result.fieldErrors) ?? step;
      setErrors(result.fieldErrors);
      if (firstStep !== step) setStep(firstStep);
      requestFocus();
    } else if (result.error.startsWith('计划完成日不能早于计划开始日')) {
      setErrors({ plan_finish_date: result.error });
      if (step !== 2) setStep(2);
      requestFocus();
    } else {
      setErrors({});
      setFormError(result.error);
    }
    setSaving(false);
  }

  const progressWidth = `${((step * 100) / 3).toFixed(2)}%`;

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
        <div className="dlg-hd create-hd">
          <h2 id="create-title">创建项目</h2>
          {tab === 'single' && (
            <span className="step-ind" id="create-ind" aria-live="polite">
              {createStepIndicator(step)}
            </span>
          )}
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
              <ol className="steps" aria-label="创建项目步骤">
                {CREATE_STEPS.map((item) => {
                  const state = item.step === step ? 'is-on' : item.step < step ? 'is-done' : '';
                  return (
                    <li
                      key={item.step}
                      className={state ? `step ${state}` : 'step'}
                      data-step={item.step}
                      aria-current={item.step === step ? 'step' : undefined}
                    >
                      <span className="step-no">{item.step}</span>
                      <span className="step-name">{item.name}</span>
                    </li>
                  );
                })}
              </ol>
              <div className="progress" aria-hidden="true">
                <span className="progress-fill" id="create-progress" style={{ width: progressWidth }} />
              </div>
              <form
                id="create-form"
                className="create-form"
                ref={formElRef}
                onSubmit={handleSubmit}
                noValidate
              >
                <div className="step-pane" data-pane="1" hidden={step !== 1}>
                  <FormFields>
                    <Field label="项目编号" htmlFor="c-project-no" required error={errors.project_no}>
                      <input
                        id="c-project-no"
                        type="text"
                        autoComplete="off"
                        value={form.project_no}
                        disabled={saving}
                        onChange={(event) => updateField('project_no', event.target.value)}
                        onBlur={() => validateOnBlur('project_no')}
                      />
                    </Field>
                    <Field label="项目名称" htmlFor="c-name" required error={errors.name}>
                      <input
                        id="c-name"
                        type="text"
                        maxLength={60}
                        autoComplete="off"
                        value={form.name}
                        disabled={saving}
                        onChange={(event) => updateField('name', event.target.value)}
                        onBlur={() => validateOnBlur('name')}
                      />
                    </Field>
                    <Field label="型号" htmlFor="c-model" optional error={errors.model}>
                      <input
                        id="c-model"
                        type="text"
                        autoComplete="off"
                        value={form.model}
                        disabled={saving}
                        onChange={(event) => updateField('model', event.target.value)}
                        onBlur={() => validateOnBlur('model')}
                      />
                    </Field>
                  </FormFields>
                </div>
                <div className="step-pane" data-pane="2" hidden={step !== 2}>
                  <FormFields>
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
                      staffOptions={staffOptions}
                      onRetryAccounts={onRetryAccounts}
                      disabled={saving}
                      ownerLabel="负责人"
                      defaultRole="产品经理"
                      onChange={updateOwner}
                    />
                    <Field label="状态" htmlFor="c-status" optional error={errors.status}>
                      <Select
                        id="c-status"
                        value={form.status}
                        disabled={saving}
                        options={STATUS_OPTIONS.map((status) => ({
                          value: status,
                          label: statusLabel(status),
                        }))}
                        onChange={(next) => updateField('status', next as ProjectStatus)}
                      />
                    </Field>
                    <FieldPair>
                      <Field
                        label="计划开始日"
                        htmlFor="c-plan-start"
                        optional
                        errorRenderedByChild
                      >
                        <DateField
                          id="c-plan-start"
                          value={form.plan_start_date}
                          disabled={saving}
                          error={errors.plan_start_date}
                          onChange={(value) => updateField('plan_start_date', value, true)}
                          onBlur={() => validateOnBlur('plan_start_date')}
                        />
                      </Field>
                      <Field
                        label="计划完成日"
                        htmlFor="c-plan-finish"
                        optional
                        errorRenderedByChild
                      >
                        <DateField
                          id="c-plan-finish"
                          value={form.plan_finish_date}
                          disabled={saving}
                          error={errors.plan_finish_date}
                          onChange={(value) => updateField('plan_finish_date', value, true)}
                          onBlur={() => validateOnBlur('plan_finish_date')}
                        />
                      </Field>
                    </FieldPair>
                  </FormFields>
                </div>
                <div className="step-pane" data-pane="3" hidden={step !== 3}>
                  <FormFields>
                    <Field
                      label="实际完成日"
                      htmlFor="c-actual-finish"
                      optional
                      errorRenderedByChild
                    >
                      <DateField
                        id="c-actual-finish"
                        value={form.actual_finish_date}
                        disabled={saving}
                        error={errors.actual_finish_date}
                        onChange={(value) => updateField('actual_finish_date', value, true)}
                        onBlur={() => validateOnBlur('actual_finish_date')}
                      />
                    </Field>
                    <Field
                      label="下次跟进"
                      htmlFor="c-next-follow"
                      optional
                      errorRenderedByChild
                    >
                      <DateField
                        id="c-next-follow"
                        value={form.next_follow_up}
                        disabled={saving}
                        error={errors.next_follow_up}
                        onChange={(value) => updateField('next_follow_up', value, true)}
                        onBlur={() => validateOnBlur('next_follow_up')}
                      />
                    </Field>
                    <Field label="风险备注" htmlFor="c-risk" optional error={errors.risk_note}>
                      <textarea
                        id="c-risk"
                        className="risk-note"
                        rows={2}
                        maxLength={120}
                        placeholder="需要关注的交付风险"
                        value={form.risk_note}
                        disabled={saving}
                        onChange={(event) => updateField('risk_note', event.target.value)}
                        onBlur={() => validateOnBlur('risk_note')}
                      />
                    </Field>
                  </FormFields>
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
          <div className="dlg-ft create-ft">
            <button
              type="button"
              className="btn"
              id="create-prev"
              hidden={step === 1}
              onClick={handlePrev}
              disabled={saving}
            >
              上一步
            </button>
            <span className="ft-gap" />
            <button type="button" className="btn" id="create-cancel" onClick={() => onClose()} disabled={saving}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              id="create-next"
              hidden={step === 3}
              onClick={handleNext}
              disabled={saving}
            >
              下一步
            </button>
            <button
              type="submit"
              form="create-form"
              className="btn btn-primary"
              id="create-submit"
              hidden={step !== 3}
              disabled={saving}
            >
              {saving ? '创建中…' : '创建项目'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
