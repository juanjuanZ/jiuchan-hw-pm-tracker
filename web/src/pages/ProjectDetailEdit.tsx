import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import { ApiError, apiErrorMessage, patchProject } from '../api/client';
import type {
  Account,
  AuthUser,
  ProjectDetail,
  ProjectPatch,
  ProjectRow,
  ProjectStatus,
  StaffOption,
} from '../api/types';
import { OWNER_ROLES, stageLabel, statusLabel } from '../api/types';
import DateBox, { parseLoose } from '../components/DateBox';
import DateRangeField from '../components/DateRangeField';
import { parseDateText } from '../components/DateField';
import InlineDateRange from '../components/InlineDateRange';
import OwnerCombo, { ownerPickRole } from '../components/OwnerCombo';
import Select from '../components/Select';
import { dateFormatError, readableValidationMessages } from '../components/formValidation';
import { saveFailureMessage } from '../components/nodeValidation';
import { placePop } from '../components/popPosition';
import './ProjectDetailPage.css';

export type ProjectEditFieldKey =
  | 'name'
  | 'owner'
  | 'role'
  | 'status'
  | 'planStart'
  | 'planEnd'
  | 'actualStart'
  | 'actualEnd'
  | 'risk'
  | 'follow';

export const EDIT_FIELD_LABELS: Record<ProjectEditFieldKey, string> = {
  name: '项目名称',
  owner: '项目负责人',
  role: '岗位',
  status: '项目状态',
  planStart: '计划开始日',
  planEnd: '计划完成日',
  actualStart: '实际开始日',
  actualEnd: '实际完成日',
  risk: '风险备注',
  follow: '下次跟进日期',
};

const DASH = <span className="empty-v">—</span>;

const STATUS_CLASS: Record<ProjectStatus, string> = {
  进行中: 'st-run',
  后续工作: 'st-follow',
  暂停中: 'st-pause',
  已完成: 'st-done',
  停止: 'st-stop',
};

const PROJECT_STATUSES: ProjectStatus[] = ['进行中', '后续工作', '暂停中', '已完成', '停止'];
const RISK_MAX = 200;
const FOCUSABLE_SELECTOR =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function partAStatusLabel(status: ProjectStatus): string {
  return status === '停止' ? '已终止' : statusLabel(status);
}

export function focusDialogInitial(
  root: Element | null,
  preferredSelector = '#e-name',
): boolean {
  if (!root) return false;
  const target =
    (preferredSelector ? root.querySelector(preferredSelector) : null) ??
    root.querySelectorAll(FOCUSABLE_SELECTOR)[0] ??
    null;
  if (!target || typeof (target as HTMLElement).focus !== 'function') return false;
  (target as HTMLElement).focus();
  return true;
}

export function trapDialogFocus(
  root: Element | null,
  activeElement: Element | null,
  shiftKey: boolean,
): boolean {
  if (!root) return false;
  const nodes = Array.from(root.querySelectorAll(FOCUSABLE_SELECTOR));
  if (nodes.length === 0) return false;
  const index = activeElement ? nodes.indexOf(activeElement) : -1;
  let next: Element | null = null;
  if (shiftKey) {
    if (index <= 0) next = nodes[nodes.length - 1];
  } else if (index === -1 || index === nodes.length - 1) {
    next = nodes[0];
  }
  if (!next) return false;
  (next as HTMLElement).focus();
  return true;
}

function stopDialogKeyDown(
  event: ReactKeyboardEvent<HTMLDivElement>,
  root: Element | null,
  onCancel: () => void,
) {
  if (event.key === 'Tab') {
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    if (trapDialogFocus(root, active, event.shiftKey)) event.preventDefault();
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  }
}
const MEMBER_EDIT_FIELDS: ProjectEditFieldKey[] = ['planStart', 'planEnd', 'risk', 'follow'];
const DATE_KEYS = ['planStart', 'planEnd'] as const;
type DateKey = (typeof DATE_KEYS)[number];

function parseModalDate(raw: string): string | null {
  const parsed = parseDateText(raw, true);
  return parsed.ok ? parsed.value : null;
}

function PencilIcon({ staticStyle = false }: { staticStyle?: boolean }) {
  return (
    <svg
      className="pencil"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={staticStyle ? { position: 'static', opacity: 1, margin: 0, width: 13, height: 13 } : undefined}
    >
      <path d="M11.5 2.5l2 2L5 13H3v-2l8.5-8.5z" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      className="chk"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 8.5l3 3 7-7" />
    </svg>
  );
}

function detailCode(body: unknown): string | undefined {
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return undefined;
    }
  }
  if (!body || typeof body !== 'object') return undefined;
  const detail = (body as { detail?: unknown }).detail;
  if (detail && typeof detail === 'object' && 'code' in detail) {
    return String((detail as { code: unknown }).code);
  }
  if (typeof detail === 'string') return detail;
  if ('code' in body) return String((body as { code: unknown }).code);
  return undefined;
}

export function isConfirmRequiredError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 422 && detailCode(err.body) === 'confirm_required';
}

export function projectEditErrorMessage(err: unknown, currentInput = ''): string {
  let reason = '操作失败';
  if (err instanceof ApiError) {
    const mapped = apiErrorMessage(err, '');
    const code = detailCode(err.body);
    if (mapped) reason = mapped;
    else if (err.status === 409 || code === 'project_stopped') reason = '项目已终止，不能再修改';
    else if (err.status === 404) reason = '项目不存在';
    else if (err.status === 401) reason = '登录已失效，请重新登录';
    else if (err.status === 422) {
      const messages = readableValidationMessages(err.body);
      if (messages.length > 0) return messages.join('；');
      reason = '填写内容未通过校验，请按提示修改';
    }
  }
  return saveFailureMessage(reason, currentInput);
}

export function projectNameInlineError(raw: string): string {
  const v = raw.trim();
  if (!v) return '项目名称不能为空：请填写项目名称（当前为空）';
  if (v.length > 60) return `项目名称最多 60 个字：请删减后保存（当前 ${v.length} 字）`;
  return '';
}

export function projectNameModalError(raw: string): string {
  const v = raw.trim();
  if (!v) return '项目名称不能为空：请填写项目名称（当前为空）';
  if (v.length > 60) return `项目名称最多 60 个字：请删减后再保存（当前 ${v.length} 字）`;
  return '';
}

export function projectRiskInlineError(raw: string): string {
  const v = raw.trim();
  if (v.length > RISK_MAX) return `风险备注最多 ${RISK_MAX} 个字：请删减后保存（当前 ${v.length} 字）`;
  return '';
}

export function projectRiskModalError(raw: string): string {
  const v = raw.trim();
  if (v.length > RISK_MAX) return `风险备注最多 ${RISK_MAX} 个字：请删减后再保存（当前 ${v.length} 字）`;
  return '';
}

export function projectDatePairError(
  field: DateKey,
  value: string,
  dates: { planStart: string; planEnd: string },
): string {
  if (!value) return '';
  if (field === 'planEnd' && dates.planStart && value < dates.planStart) {
    return `计划完成日不能早于计划开始日：请改到 ${dates.planStart} 或之后（当前输入 ${value}）`;
  }
  if (field === 'planStart' && dates.planEnd && value > dates.planEnd) {
    return `计划开始日不能晚于计划完成日：请改到 ${dates.planEnd} 或之前（当前输入 ${value}）`;
  }
  return '';
}

function projectDateValue(project: ProjectRow, field: ProjectEditFieldKey): string {
  if (field === 'planStart') return project.plan_start_date ?? '';
  if (field === 'planEnd') return project.plan_finish_date ?? '';
  if (field === 'actualStart') return project.actual_start_date ?? '';
  if (field === 'actualEnd') return project.actual_finish_date ?? '';
  if (field === 'follow') return project.next_follow_up ?? '';
  return '';
}

function accountIdFor(
  accounts: Account[],
  name: string,
  role: string | null,
  isAccount: boolean,
): number | null {
  if (!isAccount) return null;
  const exact = accounts.find((a) => a.display_name === name && (!role || a.job_role === role));
  const any = exact ?? accounts.find((a) => a.display_name === name);
  return any ? any.id : null;
}

export function canEditProjectField(
  project: ProjectRow,
  user: AuthUser | null,
  field: ProjectEditFieldKey,
): boolean {
  if (!user || project.status === '停止') return false;
  if (field === 'actualStart' || field === 'actualEnd') return false;
  if (user.role === 'admin') return true;
  if (user.role !== 'member') return false;
  if (project.owner_account_id !== user.id) return false;
  return MEMBER_EDIT_FIELDS.includes(field);
}

export type ProjectDetailHeaderProps = {
  project: ProjectRow;
  user: AuthUser | null;
  accounts?: Account[];
  staffOptions?: StaffOption[];
  onSaved?: (detail: ProjectDetail) => void;
  showToast?: (message: string) => void;
};

type StopConfirmState = { from: 'inline' | 'modal' } | null;

export default function ProjectDetailHeader({
  project,
  user,
  accounts = [],
  staffOptions = [],
  onSaved,
  showToast,
}: ProjectDetailHeaderProps) {
  const [localDetail, setLocalDetail] = useState<ProjectDetail | null>(null);
  const current = localDetail?.project ?? project;
  const [inline, setInline] = useState<ProjectEditFieldKey | null>(null);
  const inlineRef = useRef<ProjectEditFieldKey | null>(null);
  inlineRef.current = inline;
  const [inlineText, setInlineText] = useState('');
  const [rangeDraft, setRangeDraft] = useState<{ start: string; end: string } | null>(null);
  const rangeDraftRef = useRef({ start: '', end: '' });
  const [activeIdx, setActiveIdx] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ProjectEditFieldKey, string>>>({});
  const [saving, setSaving] = useState(false);
  const [stopConfirm, setStopConfirm] = useState<StopConfirmState>(null);
  const [stopError, setStopError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [ownerDraft, setOwnerDraft] = useState<string | null>(null);
  const [ownerNonce, setOwnerNonce] = useState(0);
  const popRef = useRef<HTMLDivElement>(null);
  const stopRef = useRef<HTMLDivElement>(null);
  const savingRef = useRef(false);

  useEffect(() => {
    if (stopConfirm) focusDialogInitial(stopRef.current, '#stop-cancel');
  }, [stopConfirm]);

  useEffect(() => {
    if (!inline || (inline !== 'status' && inline !== 'role')) return;
    const place = () => {
      if (!popRef.current || typeof document === 'undefined') return;
      const trigger = document.getElementById(`f-${inline}`);
      if (trigger) placePop(popRef.current, trigger);
    };
    place();
    if (typeof window === 'undefined') return;
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [inline]);

  useEffect(() => {
    if (
      !inline ||
      inline === 'owner' ||
      inline === 'name' ||
      inline === 'risk' ||
      inline === 'planStart' ||
      inline === 'planEnd'
    ) {
      return;
    }
    if (typeof document === 'undefined') return;
    const onDoc = (event: MouseEvent) => {
      const fld = document.querySelector(`.fld[data-field="${inline}"]`);
      const inPanel = (event.target as Element | null)?.closest?.(
        '.df-panel, .date-range-cal, .inline-range-pop',
      );
      if (fld && !fld.contains(event.target as Node) && !inPanel) closeInline(true);
    };
    document.addEventListener('mousedown', onDoc, true);
    return () => document.removeEventListener('mousedown', onDoc, true);
  }, [inline]);

  function setFieldErr(field: ProjectEditFieldKey, message: string) {
    setFieldErrors((prev) => ({ ...prev, [field]: message }));
  }

  function focusField(field: ProjectEditFieldKey) {
    if (typeof document === 'undefined') return;
    const id = field === 'name' ? 'name-ctl' : `f-${field}`;
    const el = document.getElementById(id);
    if (el && typeof (el as HTMLElement).focus === 'function') (el as HTMLElement).focus();
  }

  function setRangeDraftValues(next: { start: string; end: string }) {
    rangeDraftRef.current = next;
    setRangeDraft(next);
  }

  function updateRangeDraft(which: 'start' | 'end', value: string) {
    setRangeDraftValues({ ...rangeDraftRef.current, [which]: value });
    setFieldErr(which === 'start' ? 'planStart' : 'planEnd', '');
  }

  function closeInline(cancel: boolean) {
    const cur = inline;
    if (!cur) return;
    setInline(null);
    if (cur === 'planStart' || cur === 'planEnd') {
      setFieldErr('planStart', '');
      setFieldErr('planEnd', '');
      setRangeDraftValues({ start: '', end: '' });
    } else {
      setFieldErr(cur, '');
    }
    if (cancel) focusField(cur);
  }

  function closeInlineAfterSave(field: ProjectEditFieldKey) {
    const cur = inlineRef.current;
    const pair = field === 'planStart' || field === 'planEnd';
    if (!cur || (pair ? cur !== 'planStart' && cur !== 'planEnd' : cur !== field)) {
      return;
    }
    if (pair) {
      setFieldErr('planStart', '');
      setFieldErr('planEnd', '');
      setRangeDraftValues({ start: '', end: '' });
    } else {
      setFieldErr(field, '');
    }
    setInline((prev) => {
      if (!prev) return prev;
      const match = pair
        ? prev === 'planStart' || prev === 'planEnd'
        : prev === field;
      return match ? null : prev;
    });
  }

  function toggleInline(field: ProjectEditFieldKey) {
    if (!canEditProjectField(current, user, field)) return;
    if (inline === field) {
      closeInline(true);
      return;
    }
    if (inline) closeInline(false);
    setFieldErrors((prev) => ({ ...prev, [field]: '' }));
    if (field === 'name') setInlineText(current.name);
    else if (field === 'risk') setInlineText(current.risk_note ?? '');
    else if (field === 'status' || field === 'role') {
      const options = field === 'status' ? PROJECT_STATUSES : OWNER_ROLES;
      const cur = field === 'status' ? current.status : current.owner_role;
      setActiveIdx(Math.max(0, options.indexOf(cur as never)));
    } else if (field === 'owner') {
      setOwnerDraft(null);
      setOwnerNonce((n) => n + 1);
    } else if (field === 'planStart' || field === 'planEnd') {
      setFieldErrors((prev) => ({ ...prev, planStart: '', planEnd: '' }));
      setRangeDraftValues({
        start: current.plan_start_date ?? '',
        end: current.plan_finish_date ?? '',
      });
    }
    setInline(field);
  }

  async function patchAndApply(
    patch: ProjectPatch,
    options?: { confirm?: boolean },
    errorField?: ProjectEditFieldKey,
    toast = '已保存',
    currentInput = '',
  ): Promise<{ ok: boolean; confirmRequired?: boolean; error?: string }> {
    if (savingRef.current) return { ok: false };
    savingRef.current = true;
    setSaving(true);
    try {
      const detail = await patchProject(current.id, patch, options);
      setLocalDetail(detail);
      onSaved?.(detail);
      if (errorField) setFieldErr(errorField, '');
      showToast?.(toast);
      return { ok: true };
    } catch (err: unknown) {
      if (isConfirmRequiredError(err)) {
        return {
          ok: false,
          confirmRequired: true,
          error: projectEditErrorMessage(err, currentInput),
        };
      }
      const message = projectEditErrorMessage(err, currentInput);
      if (errorField) setFieldErr(errorField, message);
      return { ok: false, error: message };
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function commitName(save: boolean) {
    if (!save) {
      closeInline(true);
      return;
    }
    const msg = projectNameInlineError(inlineText);
    if (msg) {
      setFieldErr('name', msg);
      return;
    }
    if (savingRef.current) return;
    const v = inlineText.trim();
    if (v === current.name) {
      closeInlineAfterSave('name');
      return;
    }
    const result = await patchAndApply({ name: v }, undefined, 'name', '已保存', v);
    if (result.ok) closeInlineAfterSave('name');
  }

  async function commitRisk(save: boolean) {
    if (!save) {
      closeInline(true);
      return;
    }
    const msg = projectRiskInlineError(inlineText);
    if (msg) {
      setFieldErr('risk', msg);
      return;
    }
    if (savingRef.current) return;
    const v = inlineText.trim();
    if (v === (current.risk_note ?? '').trim()) {
      closeInlineAfterSave('risk');
      return;
    }
    const result = await patchAndApply({ risk_note: v }, undefined, 'risk', '已保存', v);
    if (result.ok) closeInlineAfterSave('risk');
  }

  function triggerKeyDown(field: ProjectEditFieldKey, event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (field !== 'status' && field !== 'role') return;
    if (inline !== field) return;
    const options: readonly string[] = field === 'status' ? PROJECT_STATUSES : OWNER_ROLES;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIdx((prev) => (prev + 1) % options.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIdx((prev) => (prev - 1 + options.length) % options.length);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      chooseList(field, options[activeIdx]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeInline(true);
    } else if (event.key === 'Tab') {
      closeInline(false);
    }
  }

  async function chooseList(field: 'status' | 'role', value: string) {
    if (savingRef.current) return;
    const options: readonly string[] = field === 'status' ? PROJECT_STATUSES : OWNER_ROLES;
    const attemptedIdx = Math.max(0, options.indexOf(value));
    if (field === 'role') {
      if (value === current.owner_role) {
        closeInlineAfterSave('role');
        return;
      }
      const result = await patchAndApply(
        { owner_role: value },
        undefined,
        'role',
        '已保存',
        value,
      );
      if (result.ok) closeInlineAfterSave('role');
      else setActiveIdx(attemptedIdx);
      return;
    }
    const status = value as ProjectStatus;
    if (status === current.status) {
      closeInlineAfterSave('status');
      return;
    }
    if (status === '停止' && current.status !== '停止') {
      closeInline(false);
      setStopError('');
      setStopConfirm({ from: 'inline' });
      return;
    }
    const result = await patchAndApply(
      { status },
      undefined,
      'status',
      '已保存',
      partAStatusLabel(status),
    );
    if (result.ok) closeInlineAfterSave('status');
    else setActiveIdx(attemptedIdx);
  }

  async function handleOwnerPick(
    name: string,
    role: string | null,
    isAccount: boolean,
    pickedAccountId?: number | null,
  ) {
    if (savingRef.current) return;
    const nextRole = ownerPickRole(role, current.owner_role, '产品经理');
    const accountId =
      pickedAccountId !== undefined
        ? pickedAccountId
        : accountIdFor(accounts, name, role, isAccount);
    const result = await patchAndApply(
      { owner: name, owner_role: nextRole, owner_account_id: accountId },
      undefined,
      'owner',
      '已保存',
      name,
    );
    if (result.ok) closeInlineAfterSave('owner');
    else {
      setOwnerDraft(name);
      setOwnerNonce((n) => n + 1);
    }
  }

  async function handleOwnerClear() {
    if (savingRef.current) return;
    const result = await patchAndApply(
      { owner: '', owner_role: '产品经理', owner_account_id: null },
      undefined,
      'owner',
      '已保存',
      '',
    );
    if (result.ok) closeInlineAfterSave('owner');
    else {
      setOwnerDraft('');
      setOwnerNonce((n) => n + 1);
    }
  }

  function commitInlineDatePair(clickedField: DateKey, startValue: string, endValue: string) {
    if (savingRef.current) return;
    const startText = startValue.trim();
    const endText = endValue.trim();
    const startParsed = parseDateText(startText, false);
    const endParsed = parseDateText(endText, false);
    const startErr = !startText
      ? '计划开始日不能为空'
      : startParsed.ok
        ? ''
        : startParsed.error;
    const endErr = !endText
      ? '计划完成日不能为空'
      : endParsed.ok
        ? ''
        : endParsed.error;
    setFieldErr('planStart', startErr);
    setFieldErr('planEnd', endErr);
    if (startErr || endErr) return;
    const start = startParsed.ok ? startParsed.value : startText;
    const end = endParsed.ok ? endParsed.value : endText;
    const pairStartErr = projectDatePairError('planStart', start, {
      planStart: start,
      planEnd: end,
    });
    const pairEndErr = projectDatePairError('planEnd', end, {
      planStart: start,
      planEnd: end,
    });
    setFieldErr('planStart', pairStartErr);
    setFieldErr('planEnd', pairEndErr);
    if (pairStartErr || pairEndErr) return;
    if (
      start === (current.plan_start_date ?? '') &&
      end === (current.plan_finish_date ?? '')
    ) {
      closeInlineAfterSave(clickedField);
      return;
    }
    void (async () => {
      const result = await patchAndApply(
        { plan_start_date: start, plan_finish_date: end },
        undefined,
        clickedField,
        '已保存',
        `${start} ~ ${end}`,
      );
      if (result.ok) closeInlineAfterSave(clickedField);
    })();
  }

  function handleInlineDateCommit(value: string): string | null {
    if (savingRef.current) return null;
    const field = 'follow';
    const currentRaw = projectDateValue(current, field);
    setFieldErr(field, '');
    if (value === currentRaw) {
      closeInlineAfterSave(field);
      return null;
    }
    void (async () => {
      const result = await patchAndApply(
        { next_follow_up: value || null },
        undefined,
        field,
        '已保存',
        value || '空',
      );
      if (result.ok) closeInlineAfterSave(field);
    })();
    return null;
  }

  async function confirmStop() {
    if (savingRef.current || !stopConfirm) return;
    if (stopConfirm.from === 'modal') {
      // Modal's own confirmation is handled by saveEditedProject below.
      setStopConfirm(null);
      return;
    }
    setStopError('');
    const result = await patchAndApply(
      { status: '停止' },
      { confirm: true },
      'status',
      '已保存',
      partAStatusLabel('停止'),
    );
    if (result.ok) {
      setStopConfirm(null);
      setStopError('');
      focusField('status');
    } else {
      setStopError(result.error ?? '');
    }
  }

  function cancelStop() {
    if (saving) return;
    const from = stopConfirm?.from;
    setStopConfirm(null);
    setStopError('');
    if (from === 'modal') {
      if (typeof document !== 'undefined') {
        const btn = document.getElementById('e-status-btn');
        if (btn && typeof (btn as HTMLElement).focus === 'function') (btn as HTMLElement).focus();
      }
    } else {
      focusField('status');
    }
  }

  function renderFieldTrigger(field: ProjectEditFieldKey, inner: React.ReactNode) {
    const editable = canEditProjectField(current, user, field);
    const editing = inline === field;
    if (!editable) {
      return (
        <div className="fld-v ro" id={`f-${field}`} data-field={field}>
          <span className="v-txt">{inner}</span>
        </div>
      );
    }
    const extra: Record<string, unknown> = {};
    if (field === 'status' || field === 'role') {
      extra['aria-haspopup'] = 'listbox';
      extra['aria-controls'] = `pop-${field}`;
    } else if (field === 'owner') {
      extra['aria-haspopup'] = 'listbox';
    } else if (DATE_KEYS.includes(field as DateKey) || field === 'follow') {
      extra['aria-haspopup'] = 'dialog';
    }
    const focusable = !editing || field === 'status' || field === 'role';
    return (
      <button
        type="button"
        className={`fld-v edit${editing ? ' is-editing' : ''}`}
        id={`f-${field}`}
        data-field={field}
        aria-expanded={editing}
        aria-activedescendant={
          field === 'status' || field === 'role'
            ? editing
              ? `pop-${field}-o${activeIdx}`
              : undefined
            : undefined
        }
        tabIndex={focusable ? undefined : -1}
        onClick={() => toggleInline(field)}
        onKeyDown={(event) => triggerKeyDown(field, event)}
        {...extra}
      >
        <span className="v-txt">{inner}</span>
        <PencilIcon />
      </button>
    );
  }

  function renderFieldCell(field: ProjectEditFieldKey, inner: React.ReactNode, opts?: { spanAll?: boolean; wide?: boolean }) {
    const editable = canEditProjectField(current, user, field);
    const editing = inline === field;
    const risky = field === 'risk';
    let inlineNode: React.ReactNode = null;
    if (editing) {
      if (field === 'owner') {
        inlineNode = (
          <div className="inline-ctl">
            <OwnerCombo
              key={`inline-owner:${ownerNonce}`}
              mode="inline"
              inputId="inline-owner"
              ariaLabel="项目负责人"
              accounts={accounts}
              staffOptions={staffOptions}
              query={ownerDraft}
              selected={{
                name: current.owner || '',
                role: current.owner_role || '产品经理',
                isAccount: accounts.some((a) => a.display_name === current.owner),
              }}
              defaultRole="产品经理"
              onPick={handleOwnerPick}
              onClear={handleOwnerClear}
              onCancel={() => closeInline(true)}
            />
          </div>
        );
      } else if (field === 'status' || field === 'role') {
        const options: readonly string[] = field === 'status' ? PROJECT_STATUSES : OWNER_ROLES;
        const cur = field === 'status' ? current.status : current.owner_role;
        inlineNode = (
          <div
            ref={popRef}
            className="pop"
            id={`pop-${field}`}
            role="listbox"
            aria-label={EDIT_FIELD_LABELS[field]}
          >
            {options.map((option, index) => (
              <div
                key={option}
                id={`pop-${field}-o${index}`}
                className={`pop-opt${index === activeIdx ? ' is-active' : ''}`}
                role="option"
                data-val={option}
                aria-selected={option === cur}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIdx(index)}
                onClick={() => chooseList(field as 'status' | 'role', option)}
              >
                {field === 'status' ? (
                  <span className={`badge ${STATUS_CLASS[option as ProjectStatus]}`}>
                    {partAStatusLabel(option as ProjectStatus)}
                  </span>
                ) : (
                  option
                )}
                <CheckIcon />
              </div>
            ))}
          </div>
        );
      } else if (field === 'planStart' || field === 'planEnd') {
        inlineNode = rangeDraft ? (
          <InlineDateRange
            id={`df-inline-${field}`}
            anchorId={`f-${field}`}
            startLabel={EDIT_FIELD_LABELS.planStart}
            endLabel={EDIT_FIELD_LABELS.planEnd}
            startId="inline-range-planStart"
            endId="inline-range-planEnd"
            start={rangeDraft.start}
            end={rangeDraft.end}
            requiredStart
            requiredEnd
            errorStart={fieldErrors.planStart}
            errorEnd={fieldErrors.planEnd}
            initialFocus={field === 'planStart' ? 'start' : 'end'}
            onChangeStart={(value) => updateRangeDraft('start', value)}
            onChangeEnd={(value) => updateRangeDraft('end', value)}
            onRangeCommit={(startValue, endValue) => {
              setRangeDraftValues({ start: startValue, end: endValue });
              commitInlineDatePair(field, startValue, endValue);
            }}
            onFieldCommit={(which, value) => {
              const next =
                which === 'start'
                  ? { start: value, end: rangeDraftRef.current.end }
                  : { start: rangeDraftRef.current.start, end: value };
              setRangeDraftValues(next);
              commitInlineDatePair(field, next.start, next.end);
            }}
            onClose={() => closeInline(true)}
          />
        ) : null;
      } else if (field === 'follow') {
        inlineNode = (
          <div className="inline-ctl">
            <DateBox
              id={`df-inline-${field}`}
              ariaLabel={EDIT_FIELD_LABELS[field]}
              value={projectDateValue(current, field)}
              inline
              inputClass="df-input inline-input"
              error={fieldErrors[field]}
              errorClass="none"
              onErrorChange={(msg) => setFieldErr(field, msg)}
              onCommit={(value) => handleInlineDateCommit(value)}
              onCancel={() => closeInline(true)}
            />
          </div>
        );
      }
    }
    return (
      <div
        className={`fld${opts?.spanAll ? ' span-all' : opts?.wide ? ' wide' : ''}`}
        data-field={field}
      >
        <div className="fld-k" id={`lb-${field}`}>
          {EDIT_FIELD_LABELS[field]}
        </div>
        <div className={`fld-ctl${risky ? ' risk' : ''}`} data-ctl={field}>
          {renderFieldTrigger(field, inner)}
          {field === 'risk' && editing && (
            <div className="inline-ctl risk">
              <textarea
                className={`inline-input${fieldErrors.risk ? ' invalid' : ''}`}
                id="risk-inline"
                rows={2}
                maxLength={240}
                aria-label="风险备注"
                autoFocus
                aria-invalid={fieldErrors.risk ? 'true' : undefined}
                value={inlineText}
                onChange={(event) => {
                  const next = event.target.value;
                  setInlineText(next);
                  if (projectRiskInlineError(next) === '') setFieldErr('risk', '');
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    commitRisk(true);
                  } else if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    commitRisk(false);
                  }
                }}
                onBlur={() => {
                  if (inline === 'risk') commitRisk(true);
                }}
              />
            </div>
          )}
          {inlineNode}
        </div>
        {field !== 'name' && field !== 'planStart' && field !== 'planEnd' && (
          <div className="fld-err" role="alert" hidden={!fieldErrors[field]}>
            {fieldErrors[field] ?? ''}
          </div>
        )}
        {!editable && !fieldErrors[field] ? null : null}
      </div>
    );
  }

  const locked = current.status === '停止';
  const progress = current.progress_pct ?? 0;
  const nameEditable = canEditProjectField(current, user, 'name');
  const canOpenEdit = !!user && (user.role === 'admin' || (user.role === 'member' && current.owner_account_id === user.id));
  const nameEditing = inline === 'name';
  const ownerText = current.owner ? `${current.owner} · ${current.owner_role}` : null;
  const dateInner = (field: ProjectEditFieldKey) => {
    const v = projectDateValue(current, field);
    return v || DASH;
  };

  return (
    <>
      <div className="detail-head" id="project-top">
        <div className="fld-grid">
          <div className="fld span-all" data-field="name">
            <div className="fld-k" id="lb-name">
              项目名称
            </div>
            <div className="fld-ctl" data-ctl="name">
              <h1 className="dh-name">
                <div className="name-wrap">
                  {nameEditable ? (
                    <button
                      type="button"
                      className={`name-ctl edit${nameEditing ? ' is-editing' : ''}`}
                      id="name-ctl"
                      data-field="name"
                      aria-expanded={nameEditing}
                      onClick={() => toggleInline('name')}
                    >
                      <span className="v-txt">{current.name}</span>
                      <PencilIcon />
                    </button>
                  ) : (
                    <span className="dh-name-txt" id="name-ctl">
                      {current.name}
                    </span>
                  )}
                  {nameEditing && (
                    <>
                      <input
                        className={`name-input${fieldErrors.name ? ' invalid' : ''}`}
                        id="name-inline"
                        type="text"
                        aria-label="项目名称"
                        autoFocus
                        aria-invalid={fieldErrors.name ? 'true' : undefined}
                        autoComplete="off"
                        value={inlineText}
                        onChange={(event) => {
                          const next = event.target.value;
                          setInlineText(next);
                          if (projectNameInlineError(next) === '') setFieldErr('name', '');
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            commitName(true);
                          } else if (event.key === 'Escape') {
                            event.preventDefault();
                            event.stopPropagation();
                            commitName(false);
                          }
                        }}
                        onBlur={() => {
                          if (inline === 'name') commitName(true);
                        }}
                      />
                      <div className="fld-err" role="alert" hidden={!fieldErrors.name}>
                        {fieldErrors.name ?? ''}
                      </div>
                    </>
                  )}
                </div>
              </h1>
              <div className="dh-actions">
                {locked && <span className="locked-tag">已终止 · 只读</span>}
                {(locked || canOpenEdit) && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    id="btn-edit"
                    disabled={locked}
                    aria-disabled={locked ? 'true' : undefined}
                    onClick={() => {
                      if (!locked) setModalOpen(true);
                    }}
                  >
                    <PencilIcon staticStyle />
                    编辑
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="dh-meta-row">
            <span className="dh-meta">
              项目编号 <b>{current.project_no}</b>
              <span className="sep">·</span>型号 <b>{current.model}</b>
            </span>
            <span className="dh-auto">
              进度 <b>{progress}%</b>
              <span
                className="bar"
                role="progressbar"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="项目进度"
              >
                <i style={{ width: `${progress}%` }} />
              </span>
              <span className="auto-k">当前阶段</span> <b>{stageLabel(current.current_stage)}</b>
            </span>
          </div>
          {renderFieldCell(
            'owner',
            ownerText ? ownerText : <span className="empty-v">未指派</span>,
          )}
          {renderFieldCell('role', current.owner_role)}
          {renderFieldCell(
            'status',
            <span className={`badge ${STATUS_CLASS[current.status]}`}>
              {partAStatusLabel(current.status)}
            </span>,
          )}
          {renderFieldCell('planStart', dateInner('planStart'))}
          {renderFieldCell('planEnd', dateInner('planEnd'))}
          {renderFieldCell('actualStart', dateInner('actualStart'))}
          {renderFieldCell('actualEnd', dateInner('actualEnd'))}
          {renderFieldCell('risk', current.risk_note ? current.risk_note : DASH, { spanAll: true })}
          {renderFieldCell('follow', dateInner('follow'))}
        </div>
      </div>

      {modalOpen && !locked && (
        <ProjectEditModal
          project={current}
          user={user}
          accounts={accounts}
          staffOptions={staffOptions}
          onClose={() => {
            setModalOpen(false);
            setStopConfirm(null);
            if (typeof document !== 'undefined') {
              const btn = document.getElementById('btn-edit');
              if (btn && typeof (btn as HTMLElement).focus === 'function') (btn as HTMLElement).focus();
            }
          }}
          onSaved={(detail) => {
            setLocalDetail(detail);
            onSaved?.(detail);
            showToast?.('已保存');
          }}
          showToast={showToast}
        />
      )}

      {stopConfirm && (
        <div
          className="modal-backdrop confirm-backdrop"
          data-dlg="stop"
          onMouseDown={(event: ReactMouseEvent<HTMLDivElement>) => {
            if (event.target === event.currentTarget) cancelStop();
          }}
        >
          <div
            ref={stopRef}
            className="modal modal-sm"
            id="dlg-stop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="stop-title"
            onKeyDown={(event) => stopDialogKeyDown(event, stopRef.current, cancelStop)}
          >
            <div className="modal-hd">
              <h3 id="stop-title">确认将项目改为「已终止」？</h3>
            </div>
            <div className="stop-body">
              「已终止」为终态：确认后该项目只读、不可再编辑，并记入一条状态变更记录。
            </div>
            {stopError && (
              <div className="stop-body">
                <div className="mf-err" role="alert">
                  {stopError}
                </div>
              </div>
            )}
            <div className="modal-ft">
              <button type="button" className="btn" id="stop-cancel" disabled={saving} onClick={cancelStop}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-danger"
                id="stop-confirm"
                disabled={saving}
                onClick={() => void confirmStop()}
              >
                确认终止
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

type EditDraft = {
  name: string;
  owner: string;
  ownerRole: string;
  ownerAccountId: number | null;
  ownerIsAccount: boolean;
  status: ProjectStatus;
  risk: string;
  planStart: string;
  planEnd: string;
  follow: string;
};

export type ProjectEditModalProps = {
  project: ProjectRow;
  user: AuthUser | null;
  accounts?: Account[];
  staffOptions?: StaffOption[];
  onClose: (focusTrigger?: boolean) => void;
  onSaved: (detail: ProjectDetail) => void;
  showToast?: (message: string) => void;
};

export function ProjectEditModal({
  project,
  user,
  accounts = [],
  staffOptions = [],
  onClose,
  onSaved,
  showToast,
}: ProjectEditModalProps) {
  const isAdmin = user?.role === 'admin';
  const [draft, setDraft] = useState<EditDraft>(() => ({
    name: project.name,
    owner: project.owner ?? '',
    ownerRole: project.owner_role || '产品经理',
    ownerAccountId: project.owner_account_id ?? null,
    ownerIsAccount: accounts.some((a) => a.display_name === project.owner),
    status: project.status,
    risk: project.risk_note ?? '',
    planStart: project.plan_start_date ?? '',
    planEnd: project.plan_finish_date ?? '',
    follow: project.next_follow_up ?? '',
  }));
  const [rawDates, setRawDates] = useState({
    planStart: project.plan_start_date ?? '',
    planEnd: project.plan_finish_date ?? '',
    follow: project.next_follow_up ?? '',
  });
  const rawDatesRef = useRef(rawDates);
  rawDatesRef.current = rawDates;
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [stopOpen, setStopOpen] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [datePanelOpen, setDatePanelOpen] = useState(false);
  const dlgRef = useRef<HTMLDivElement>(null);
  const stopRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    focusDialogInitial(dlgRef.current);
  }, []);

  useEffect(() => {
    if (stopOpen) focusDialogInitial(stopRef.current, '#stop-cancel');
  }, [stopOpen]);

  function setErr(key: string, message: string) {
    setFieldErrors((prev) => ({ ...prev, [key]: message }));
  }

  function setRawDate(key: 'planStart' | 'planEnd' | 'follow', value: string) {
    rawDatesRef.current = { ...rawDatesRef.current, [key]: value };
    setRawDates((prev) => ({ ...prev, [key]: value }));
  }

  function setRangeDate(key: 'planStart' | 'planEnd', value: string) {
    setRawDate(key, value);
    const text = value.trim();
    if (!text) {
      setErr(key, '');
      return;
    }
    const parsed = parseDateText(text, true);
    if (!parsed.ok) {
      setErr(key, parsed.error);
      return;
    }
    setDraft((prev) => ({ ...prev, [key]: parsed.value }));
    setErr(key, '');
  }

  function validateRangeDateOnBlur(key: 'planStart' | 'planEnd') {
    const raw = rawDatesRef.current[key] ?? '';
    const text = raw.trim();
    if (!text) {
      setErr(key, key === 'planStart' ? '计划开始日不能为空' : '计划完成日不能为空');
      return;
    }
    const parsed = parseDateText(text, true);
    if (!parsed.ok) setErr(key, parsed.error);
  }

  function close(focusTrigger: boolean) {
    if (saving) return;
    onClose(focusTrigger);
  }

  function cancelModal() {
    if (saving) return;
    if (stopOpen) {
      setStopOpen(false);
      setSubmitError('');
      setDraft((prev) => ({ ...prev, status: project.status }));
      if (typeof document !== 'undefined') document.getElementById('e-status-btn')?.focus();
      return;
    }
    close(true);
  }

  function validateAll(): { errors: Record<string, string>; normalized: EditDraft } {
    const errors: Record<string, string> = {};
    const next = { ...draft };
    if (isAdmin) {
      const nameErr = projectNameModalError(draft.name);
      if (nameErr) errors.name = nameErr;
      else next.name = draft.name.trim();
      const riskErr = projectRiskModalError(draft.risk);
      if (riskErr) errors.risk = riskErr;
      else next.risk = draft.risk.trim();
    } else {
      const riskErr = projectRiskModalError(draft.risk);
      if (riskErr) errors.risk = riskErr;
      else next.risk = draft.risk.trim();
    }
    const parsedDates: Record<string, string> = {};
    for (const key of [...DATE_KEYS, 'follow'] as const) {
      const raw = rawDates[key] ?? '';
      if (key !== 'follow' && raw.trim() === '') {
        errors[key] = key === 'planStart' ? '计划开始日不能为空' : '计划完成日不能为空';
        continue;
      }
      const parsed = key === 'follow' ? parseLoose(raw) : parseModalDate(raw);
      if (parsed === null) {
        errors[key] = dateFormatError(raw.trim());
        continue;
      }
      parsedDates[key] = parsed;
      next[key] = parsed;
      if (key !== 'follow') {
        const pairErr = projectDatePairError(key, parsed, {
          planStart: parsedDates.planStart ?? parseModalDate(rawDates.planStart) ?? '',
          planEnd: parsedDates.planEnd ?? parseModalDate(rawDates.planEnd) ?? '',
        });
        if (pairErr) errors[key] = pairErr;
      }
    }
    return { errors, normalized: next };
  }

  function buildPatchFromDraft(normalized: EditDraft): ProjectPatch {
    const patch: ProjectPatch = {};
    if (isAdmin) {
      if (normalized.name !== project.name) patch.name = normalized.name;
      if (normalized.owner !== (project.owner ?? '')) patch.owner = normalized.owner;
      if (normalized.ownerRole !== project.owner_role) patch.owner_role = normalized.ownerRole;
      if (normalized.ownerAccountId !== project.owner_account_id) {
        patch.owner_account_id = normalized.ownerAccountId;
      }
      if (normalized.status !== project.status) patch.status = normalized.status;
      if (normalized.risk !== (project.risk_note ?? '')) patch.risk_note = normalized.risk;
    } else {
      if (normalized.risk !== (project.risk_note ?? '')) patch.risk_note = normalized.risk;
    }
    if (normalized.planStart !== (project.plan_start_date ?? '')) {
      patch.plan_start_date = normalized.planStart || null;
    }
    if (normalized.planEnd !== (project.plan_finish_date ?? '')) {
      patch.plan_finish_date = normalized.planEnd || null;
    }
    if (normalized.follow !== (project.next_follow_up ?? '')) {
      patch.next_follow_up = normalized.follow || null;
    }
    return patch;
  }

  function modalInputSummary(normalized: EditDraft): string {
    const parts: string[] = [];
    if (normalized.name !== project.name) parts.push(`项目名称 ${normalized.name}`);
    if (normalized.owner !== (project.owner ?? '')) {
      parts.push(`负责人 ${normalized.owner || '空'}`);
    }
    if (normalized.ownerRole !== project.owner_role) parts.push(`岗位 ${normalized.ownerRole}`);
    if (normalized.status !== project.status) {
      parts.push(`状态 ${partAStatusLabel(normalized.status)}`);
    }
    if (normalized.planStart !== (project.plan_start_date ?? '')) {
      parts.push(`计划开始日 ${normalized.planStart || '空'}`);
    }
    if (normalized.planEnd !== (project.plan_finish_date ?? '')) {
      parts.push(`计划完成日 ${normalized.planEnd || '空'}`);
    }
    if (normalized.risk !== (project.risk_note ?? '')) {
      parts.push(`风险备注 ${normalized.risk || '空'}`);
    }
    if (normalized.follow !== (project.next_follow_up ?? '')) {
      parts.push(`下次跟进日期 ${normalized.follow || '空'}`);
    }
    return parts.join('；') || '未修改';
  }

  async function save(normalized: EditDraft, confirmStop: boolean) {
    const patch = buildPatchFromDraft(normalized);
    if (Object.keys(patch).length === 0) {
      if (typeof document !== 'undefined') document.getElementById('e-status-btn')?.focus();
      onClose(false);
      showToast?.('已保存');
      return;
    }
    setSubmitError('');
    setSaving(true);
    try {
      const detail = await patchProject(project.id, patch, confirmStop ? { confirm: true } : undefined);
      setSaving(false);
      setStopOpen(false);
      setSubmitError('');
      onSaved(detail);
      onClose(false);
    } catch (err: unknown) {
      setSaving(false);
      if (isConfirmRequiredError(err) && normalized.status === '停止' && project.status !== '停止') {
        setStopOpen(true);
        return;
      }
      const message = projectEditErrorMessage(err, modalInputSummary(normalized));
      setSubmitError(message);
      showToast?.(message);
    }
  }

  function handleSave() {
    if (saving) return;
    const { errors, normalized } = validateAll();
    setFieldErrors(errors);
    const order = isAdmin
      ? ['name', 'risk', 'planStart', 'planEnd', 'follow']
      : ['risk', 'planStart', 'planEnd', 'follow'];
    const first = order.find((key) => errors[key]);
    if (first) {
      if (typeof document !== 'undefined') {
        const fieldKey = first;
        const el = document.getElementById(
          fieldKey === 'name'
            ? 'e-name'
            : fieldKey === 'risk'
              ? 'e-risk'
              : `e-${fieldKey}`,
        );
        if (el && typeof (el as HTMLElement).focus === 'function') (el as HTMLElement).focus();
      }
      return;
    }
    if (isAdmin && normalized.status === '停止' && project.status !== '停止') {
      setSubmitError('');
      setStopOpen(true);
      return;
    }
    void save(normalized, false);
  }

  function handleConfirmStop() {
    if (saving) return;
    const { errors, normalized } = validateAll();
    if (Object.keys(errors).length > 0) {
      setStopOpen(false);
      setFieldErrors(errors);
      return;
    }
    void save(normalized, true);
  }

  function modalKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Tab') {
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      const root = stopOpen ? stopRef.current : dlgRef.current;
      if (trapDialogFocus(root, active, event.shiftKey)) {
        event.preventDefault();
      }
      return;
    }
    if (event.key === 'Escape') {
      if (datePanelOpen) return;
      event.preventDefault();
      event.stopPropagation();
      if (stopOpen) cancelModal();
      else if (!saving) close(true);
    }
  }

  function dateField(key: 'follow') {
    return (
      <div className="mf" data-mfield={key} key={key}>
        <label className="mf-k" htmlFor={`e-${key}`}>
          {EDIT_FIELD_LABELS[key]}
          <span className="opt">选填</span>
        </label>
        <DateBox
          id={`e-${key}`}
          ariaLabel={EDIT_FIELD_LABELS[key]}
          value={draft[key]}
          error={fieldErrors[key]}
          errorClass="none"
          onErrorChange={(msg) => setErr(key, msg)}
          onInputChange={(raw) => {
            setRawDate(key, raw);
            const parsed = parseLoose(raw);
            if (parsed !== null) {
              if (fieldErrors[key]) setErr(key, '');
            }
          }}
          onCommit={(value) => {
            setRawDate(key, value);
            setDraft((prev) => ({ ...prev, [key]: value }));
            setErr(key, '');
            return null;
          }}
        />
        <div className="mf-err" role="alert" hidden={!fieldErrors[key]}>
          {fieldErrors[key] ?? ''}
        </div>
      </div>
    );
  }

  const roStrip = isAdmin ? (
    <>
      项目编号 <b>{project.project_no}</b>
      <span className="sep">·</span>型号 <b>{project.model}</b>
      <span className="ro-tag">只读</span>
    </>
  ) : (
    <>
      项目名称 <b>{project.name}</b>
      <span className="sep">·</span>项目编号 <b>{project.project_no}</b>
      <span className="sep">·</span>型号 <b>{project.model}</b>
      <span className="ro-tag">只读</span>
    </>
  );

  return (
    <>
      <div
        className="modal-backdrop"
        data-dlg="edit"
        onMouseDown={(event: ReactMouseEvent<HTMLDivElement>) => {
          if (datePanelOpen) return;
          if (event.target === event.currentTarget) cancelModal();
        }}
      >
        <div
          ref={dlgRef}
          className="modal modal-edit"
          id="dlg-edit"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-title"
          onKeyDown={modalKeyDown}
        >
          <div className="modal-hd">
            <h3 id="edit-title">编辑项目</h3>
            <button
              type="button"
              className="modal-x"
              id="e-x"
              aria-label="关闭"
              onClick={() => cancelModal()}
            >
              ×
            </button>
          </div>
          <div className="modal-bd">
            <div className="modal-ro">{roStrip}</div>
            {submitError && (
              <div className="detail-form-err">
                <div className="mf-err" role="alert">
                  {submitError}
                </div>
              </div>
            )}
            <div className="mf-grid">
              {isAdmin && (
                <>
                  <div className="mf span-all" data-mfield="name">
                    <label className="mf-k" htmlFor="e-name">
                      项目名称<span className="req">*</span>
                    </label>
                    <input
                      className={`ctl${fieldErrors.name ? ' invalid' : ''}`}
                      id="e-name"
                      type="text"
                      maxLength={80}
                      autoComplete="off"
                      aria-required="true"
                      aria-invalid={fieldErrors.name ? 'true' : undefined}
                      value={draft.name}
                      onChange={(event) => {
                        const next = event.target.value;
                        setDraft((prev) => ({ ...prev, name: next }));
                        if (projectNameModalError(next) === '') setErr('name', '');
                      }}
                      onBlur={() => setErr('name', projectNameModalError(draft.name))}
                    />
                    <div className="mf-err" role="alert" hidden={!fieldErrors.name}>
                      {fieldErrors.name ?? ''}
                    </div>
                  </div>
                  <div className="mf" data-mfield="owner">
                    <label className="mf-k" htmlFor="e-owner">
                      项目负责人<span className="opt">选填</span>
                    </label>
                    <div className="op-mount" id="e-owner-mount">
                      <OwnerCombo
                        mode="draft"
                        inputId="e-owner"
                        ariaLabel="项目负责人"
                        accounts={accounts}
                        staffOptions={staffOptions}
                        selected={{
                          name: draft.owner,
                          role: draft.ownerRole,
                          isAccount: draft.ownerIsAccount,
                        }}
                        defaultRole="产品经理"
                        onPick={(name, role, isAccount, pickedAccountId) => {
                          const nextRole = ownerPickRole(role, draft.ownerRole, '产品经理');
                          setDraft((prev) => ({
                            ...prev,
                            owner: name,
                            ownerRole: nextRole,
                            ownerIsAccount: isAccount,
                            ownerAccountId:
                              pickedAccountId !== undefined
                                ? pickedAccountId
                                : accountIdFor(accounts, name, role, isAccount),
                          }));
                        }}
                        onClear={() => {
                          setDraft((prev) => ({
                            ...prev,
                            owner: '',
                            ownerRole: '产品经理',
                            ownerIsAccount: false,
                            ownerAccountId: null,
                          }));
                        }}
                      />
                    </div>
                    <div className="mf-err" role="alert" hidden={!fieldErrors.owner}>
                      {fieldErrors.owner ?? ''}
                    </div>
                  </div>
                  <div className="mf" data-mfield="role">
                    <label className="mf-k" htmlFor="e-role-btn">
                      岗位<span className="opt">选填</span>
                    </label>
                    <div id="e-role-mount">
                      <Select
                        id="e-role"
                        inputId="e-role"
                        buttonId="e-role-btn"
                        listId="e-role-list"
                        ariaLabel="岗位"
                        value={draft.ownerRole}
                        options={OWNER_ROLES.map((role) => ({ value: role, label: role }))}
                        onChange={(value) => setDraft((prev) => ({ ...prev, ownerRole: value }))}
                      />
                    </div>
                    <div className="mf-err" role="alert" hidden={!fieldErrors.role}>
                      {fieldErrors.role ?? ''}
                    </div>
                  </div>
                  <div className="mf" data-mfield="status">
                    <label className="mf-k" htmlFor="e-status-btn">
                      项目状态<span className="opt">选填</span>
                    </label>
                    <div id="e-status-mount">
                      <Select
                        id="e-status"
                        inputId="e-status"
                        buttonId="e-status-btn"
                        listId="e-status-list"
                        ariaLabel="项目状态"
                        value={draft.status}
                        options={PROJECT_STATUSES.map((status) => ({
                          value: status,
                          label: partAStatusLabel(status),
                        }))}
                        onChange={(value) =>
                          setDraft((prev) => ({ ...prev, status: value as ProjectStatus }))
                        }
                      />
                    </div>
                    <div className="mf-err" role="alert" hidden={!fieldErrors.status}>
                      {fieldErrors.status ?? ''}
                    </div>
                  </div>
                </>
              )}
              <DateRangeField
                startLabel={EDIT_FIELD_LABELS.planStart}
                endLabel={EDIT_FIELD_LABELS.planEnd}
                startId="e-planStart"
                endId="e-planEnd"
                startAriaLabel={EDIT_FIELD_LABELS.planStart}
                endAriaLabel={EDIT_FIELD_LABELS.planEnd}
                requiredStart
                requiredEnd
                start={draft.planStart}
                end={draft.planEnd}
                disabled={saving}
                errorStart={fieldErrors.planStart}
                errorEnd={fieldErrors.planEnd}
                onRawChangeStart={(raw) => setRawDate('planStart', raw)}
                onRawChangeEnd={(raw) => setRawDate('planEnd', raw)}
                onBlurStart={() => validateRangeDateOnBlur('planStart')}
                onBlurEnd={() => validateRangeDateOnBlur('planEnd')}
                onChangeStart={(value) => setRangeDate('planStart', value)}
                onChangeEnd={(value) => setRangeDate('planEnd', value)}
                onOpenChange={setDatePanelOpen}
              />
              <div className="mf" data-mfield="actualStart">
                <div className="mf-k">
                  实际开始日
                  <span className="ro-tag">只读</span>
                </div>
                <div className="ro" title={project.actual_start_date ?? ''}>
                  {project.actual_start_date ? project.actual_start_date : DASH}
                </div>
              </div>
              <div className="mf" data-mfield="actualEnd">
                <div className="mf-k">
                  实际完成日
                  <span className="ro-tag">只读</span>
                </div>
                <div className="ro" title={project.actual_finish_date ?? ''}>
                  {project.actual_finish_date ? project.actual_finish_date : DASH}
                </div>
              </div>
              <div className="mf span-all" data-mfield="risk">
                <label className="mf-k" htmlFor="e-risk">
                  风险备注<span className="opt">选填</span>
                </label>
                <textarea
                  className={`ctl${fieldErrors.risk ? ' invalid' : ''}`}
                  id="e-risk"
                  rows={2}
                  maxLength={240}
                  aria-invalid={fieldErrors.risk ? 'true' : undefined}
                  value={draft.risk}
                  onChange={(event) => {
                    const next = event.target.value;
                    setDraft((prev) => ({ ...prev, risk: next }));
                    if (projectRiskModalError(next) === '') setErr('risk', '');
                  }}
                  onBlur={() => setErr('risk', projectRiskModalError(draft.risk))}
                />
                <div className="mf-err" role="alert" hidden={!fieldErrors.risk}>
                  {fieldErrors.risk ?? ''}
                </div>
              </div>
              {dateField('follow')}
            </div>
          </div>
          <div className="modal-ft">
            <button type="button" className="btn" id="e-cancel" disabled={saving} onClick={cancelModal}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              id="e-save"
              disabled={saving}
              onClick={handleSave}
            >
              保存修改
            </button>
          </div>
        </div>
      </div>
      {stopOpen && (
        <div
          className="modal-backdrop confirm-backdrop"
          data-dlg="stop"
          onMouseDown={(event: ReactMouseEvent<HTMLDivElement>) => {
            if (event.target === event.currentTarget && !saving) cancelModal();
          }}
        >
          <div
            ref={stopRef}
            className="modal modal-sm"
            id="dlg-stop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="stop-title"
            onKeyDown={(event) => stopDialogKeyDown(event, stopRef.current, cancelModal)}
          >
            <div className="modal-hd">
              <h3 id="stop-title">确认将项目改为「已终止」？</h3>
            </div>
            <div className="stop-body">
              「已终止」为终态：确认后该项目只读、不可再编辑，并记入一条状态变更记录。
            </div>
            {submitError && (
              <div className="stop-body">
                <div className="mf-err" role="alert">
                  {submitError}
                </div>
              </div>
            )}
            <div className="modal-ft">
              <button type="button" className="btn" id="stop-cancel" disabled={saving} onClick={cancelModal}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-danger"
                id="stop-confirm"
                disabled={saving}
                onClick={handleConfirmStop}
              >
                确认终止
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
