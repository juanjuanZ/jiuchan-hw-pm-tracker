import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import StarIcon from '../components/StarIcon';
import {
  ApiError,
  apiErrorMessage,
  attachmentErrorMessage,
  deleteNodeAttachment,
  getOperationLogs,
  getProject,
  patchNode,
  patchProject,
  uploadNodeAttachment,
} from '../api/client';
import type {
  Account,
  ApiErrorBody,
  AuthUser,
  NodeAttachment,
  NodePatch,
  NodeStatus,
  OperationLogItem,
  OperationLogsResponse,
  Phase,
  ProjectDetail,
  ProjectNode,
  ProjectPatch,
  ProjectRow,
  ProjectStatus,
  StaffOption,
} from '../api/types';
import { OWNER_ROLES, stageLabel, statusLabel } from '../api/types';
import Collapse from '../components/Collapse';
import Select from '../components/Select';
import DateField from '../components/DateField';
import DateRangeField from '../components/DateRangeField';
import Field, { FormFields } from '../components/Field';
import Toast from '../components/Toast';
import {
  ATTACHMENT_EXTENSIONS,
  attachmentCountError,
  attachmentSizeError,
  attachmentTypeError,
  dateFormatError,
  focusFirstInvalid,
  materialUrlError,
  planDateRangeError,
  requiredError,
} from '../components/formValidation';
import {
  nodeFormDatePairErrors,
  nodeProgressCheck,
  nodeSaveErrorMessage as sharedNodeSaveErrorMessage,
  nodeStatusProgressValue,
} from '../components/nodeValidation';
import OwnerPicker from '../components/OwnerPicker';
import ProjectDetailHeader from './ProjectDetailEdit';
import ProjectNodeTable from './ProjectNodeTable';
import ProjectTimeline from './ProjectTimeline';
import { formatOwnerDisplay } from '../ownerDisplay';
import type { OwnerFields } from '../components/OwnerPicker';
import {
  firstLaggingNode,
  isLaggingNode,
  phasePlanRange,
  phaseRangeText,
} from './phaseTime';
import './ProjectDetailPage.css';

export type ProjectFieldKey =
  | 'name'
  | 'owner'
  | 'owner_role'
  | 'status'
  | 'plan_start_date'
  | 'plan_finish_date'
  | 'risk_note'
  | 'next_follow_up';

export type ProjectDraft = Record<ProjectFieldKey, string> & {
  owner_account_id: number | null;
};

export const MEMBER_PROJECT_FIELDS: ProjectFieldKey[] = [
  'plan_start_date',
  'plan_finish_date',
  'risk_note',
  'next_follow_up',
];

const PROJECT_STATUSES: ProjectStatus[] = ['进行中', '后续工作', '暂停中', '已完成', '停止'];
const PHASES: Phase[] = ['立项', 'EVT', 'DVT'];
const PHASE_SPAN: Record<Phase, string> = { 立项: '#1–3', EVT: '#4–20', DVT: '#21–28' };
const STATUS_CLASS: Record<ProjectStatus, string> = {
  进行中: 'st-run',
  后续工作: 'st-follow',
  暂停中: 'st-pause',
  已完成: 'st-done',
  停止: 'st-stop',
};
const NODE_CLASS: Record<NodeStatus, string> = {
  已完成: 'nd-done',
  进行中: 'nd-run',
  未开始: 'nd-idle',
  不适用: 'nd-na',
};

export const TOAST_MS = 2600;
export const NODE_SAVED_TOAST = '已保存';

const PROJECT_FIELDS: { key: ProjectFieldKey; label: string }[] = [
  { key: 'name', label: '项目名称' },
  { key: 'owner', label: '项目负责人' },
  { key: 'owner_role', label: '岗位' },
  { key: 'status', label: '项目状态' },
  { key: 'plan_start_date', label: '计划开始日' },
  { key: 'plan_finish_date', label: '计划完成日' },
  { key: 'risk_note', label: '风险备注' },
  { key: 'next_follow_up', label: '下次跟进' },
];

const ALL_PROJECT_FIELDS = PROJECT_FIELDS.map((field) => field.key);

export function editableProjectFields(status: ProjectStatus): ProjectFieldKey[] {
  return status === '停止' ? [] : [...ALL_PROJECT_FIELDS];
}

export function canEditProject(
  project: Pick<ProjectRow, 'status' | 'owner_account_id'>,
  user: AuthUser | null | undefined,
): boolean {
  if (project.status === '停止' || !user) return false;
  if (user.role === 'admin') return true;
  return user.role === 'member' && project.owner_account_id === user.id;
}

export function editableFieldsForUser(
  project: Pick<ProjectRow, 'status' | 'owner_account_id'>,
  user: AuthUser | null | undefined,
): ProjectFieldKey[] {
  if (!canEditProject(project, user)) return [];
  return user?.role === 'admin' ? [...ALL_PROJECT_FIELDS] : [...MEMBER_PROJECT_FIELDS];
}

export function buildProjectSavePatch(
  project: ProjectRow,
  draft: ProjectDraft,
  user: AuthUser | null | undefined,
) {
  if (user?.role !== 'member') return buildDraftPatch(project, draft);
  const ownsProject = project.owner_account_id === user.id;
  return buildDraftPatch(project, draft, {
    allowedFields: ownsProject ? MEMBER_PROJECT_FIELDS : [],
    allowOwnerAccount: false,
  });
}

export function projectSavedToast(_wasStopped: boolean, _status: ProjectStatus): string {
  return '已保存';
}

export function needsStopConfirm(nextStatus: string): boolean {
  return nextStatus === '停止';
}

export function normalizeOwnerInput(raw: string | null | undefined): string {
  return (raw ?? '').trim();
}

export function toDateInputValue(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : '';
}

export function fromDateInputValue(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

export function isValidIsoDate(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const [year, month, day] = raw.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function draftFromProject(project: ProjectRow): ProjectDraft {
  return {
    name: project.name ?? '',
    owner: project.owner === '—' ? '' : (project.owner ?? ''),
    owner_role: project.owner_role || '产品经理',
    owner_account_id: project.owner_account_id ?? null,
    status: project.status,
    plan_start_date: toDateInputValue(project.plan_start_date),
    plan_finish_date: toDateInputValue(project.plan_finish_date),
    risk_note: project.risk_note ?? '',
    next_follow_up: toDateInputValue(project.next_follow_up),
  };
}

function baseFieldValue(project: ProjectRow, field: ProjectFieldKey): string {
  if (field === 'name') return (project.name ?? '').trim();
  if (field === 'owner') {
    return normalizeOwnerInput(project.owner === '—' ? '' : project.owner);
  }
  if (field === 'owner_role') return project.owner_role || '产品经理';
  if (field === 'status') return project.status;
  if (field === 'risk_note') return (project.risk_note ?? '').trim();
  return toDateInputValue(project[field]);
}

export function changedProjectFields(project: ProjectRow, draft: ProjectDraft): ProjectFieldKey[] {
  return ALL_PROJECT_FIELDS.filter(
    (field) => String(draft[field] ?? '').trim() !== baseFieldValue(project, field),
  );
}

export function draftDiffers(project: ProjectRow, draft: ProjectDraft | null | undefined): boolean {
  if (!draft) return false;
  if (changedProjectFields(project, draft).length > 0) return true;
  return (draft.owner_account_id ?? null) !== (project.owner_account_id ?? null);
}

export function groupNodesByPhase(
  nodes: ProjectNode[],
): { phase: Phase; nodes: ProjectNode[] }[] {
  const groups = PHASES.map((phase) => ({
    phase,
    nodes: nodes.filter((node) => node.phase === phase).sort((a, b) => a.node_no - b.node_no),
  }));
  return groups.filter((group) => group.nodes.length > 0);
}

export type PhaseFilterState = { projectId: number; phase: Phase } | null;

export function activePhaseFilter(state: PhaseFilterState, projectId: number): Phase | null {
  return state && state.projectId === projectId ? state.phase : null;
}

export function togglePhaseFilter(
  state: PhaseFilterState,
  projectId: number,
  phase: Phase,
): PhaseFilterState {
  return activePhaseFilter(state, projectId) === phase ? null : { projectId, phase };
}

export type ClosedPhasesState = { projectId: number; phases: Phase[] } | null;

export function activeClosedPhases(state: ClosedPhasesState, projectId: number): Phase[] {
  return state && state.projectId === projectId ? state.phases : [];
}

export function toggleClosedPhase(
  state: ClosedPhasesState,
  projectId: number,
  phase: Phase,
): ClosedPhasesState {
  const closed = activeClosedPhases(state, projectId);
  return {
    projectId,
    phases: closed.includes(phase)
      ? closed.filter((item) => item !== phase)
      : [...closed, phase],
  };
}

export function expandClosedPhase(
  state: ClosedPhasesState,
  projectId: number,
  phase: Phase,
): ClosedPhasesState {
  const closed = activeClosedPhases(state, projectId);
  if (!closed.includes(phase)) return state;
  return { projectId, phases: closed.filter((item) => item !== phase) };
}

export function filterNodeGroups(
  groups: { phase: Phase; nodes: ProjectNode[] }[],
  phaseFilter: Phase | null,
): { phase: Phase; nodes: ProjectNode[] }[] {
  return phaseFilter ? groups.filter((group) => group.phase === phaseFilter) : groups;
}

export function filterOnlyMineGroups(
  groups: { phase: Phase; nodes: ProjectNode[] }[],
  userId: number | null | undefined,
): { phase: Phase; nodes: ProjectNode[] }[] {
  return groups
    .map((group) => ({
      ...group,
      nodes: group.nodes.filter((node) => node.owner_account_id === userId),
    }))
    .filter((group) => group.nodes.length > 0);
}

export function filterLaggingGroups(
  groups: { phase: Phase; nodes: ProjectNode[] }[],
  today: string,
): { phase: Phase; nodes: ProjectNode[] }[] {
  return groups
    .map((group) => ({
      ...group,
      nodes: group.nodes.filter((node) => isLaggingNode(node, today)),
    }))
    .filter((group) => group.nodes.length > 0);
}

export const FOCUS_HIGHLIGHT_MS = 2000;

export type FocusResolution =
  | { status: 'none' }
  | { status: 'found'; node: ProjectNode; clearPhaseFilter: boolean }
  | { status: 'missing' };

export function resolveFocusNode(
  nodes: ProjectNode[],
  phaseFilter: Phase | null,
  focusNodeNo: number | undefined,
): FocusResolution {
  if (focusNodeNo == null) return { status: 'none' };
  const node = nodes.find((item) => item.node_no === focusNodeNo);
  if (!node) return { status: 'missing' };
  return {
    status: 'found',
    node,
    clearPhaseFilter: phaseFilter !== null && phaseFilter !== node.phase,
  };
}

const OPERATION_FIELD_LABELS: Record<string, string> = {
  status: '状态',
  owner_name: '节点负责人',
  owner_role: '岗位',
  node_progress: '节点进度%',
  plan_start_date: '计划开始日',
  plan_date: '计划完成日',
  actual_date: '实际完成日',
  material_url: '输出资料链接',
  reviewer_name: '审核人',
  reviewer_account_id: '审核人账号',
};

export function operationFieldLabel(
  log: Pick<OperationLogItem, 'field' | 'field_key'>,
): string {
  const field = log.field?.trim();
  if (field) return field;
  return OPERATION_FIELD_LABELS[log.field_key] ?? log.field_key;
}

export function operationLogTarget(
  log: Pick<OperationLogItem, 'target_type' | 'target'>,
): string {
  return log.target_type === 'project' ? '项目' : log.target;
}

export function operationLogChange(
  log: Pick<OperationLogItem, 'field' | 'field_key' | 'old_value' | 'new_value' | 'detail'>,
): string {
  const field = (log.field ?? '').trim();
  if (field) return `${field}：${log.old_value ?? '—'} → ${log.new_value ?? '—'}`;
  const label = operationFieldLabel(log);
  if (label) return `${label}：${log.old_value ?? '—'} → ${log.new_value ?? '—'}`;
  const detail = (log.detail ?? '').trim();
  return detail || '—';
}

export function mergeOperationLogs(
  current: OperationLogsResponse,
  next: OperationLogsResponse,
): OperationLogsResponse {
  const seen = new Set(current.items.map((item) => item.id));
  const items = [...current.items];
  for (const item of next.items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return { ...current, items, has_more: next.has_more };
}

export const OPERATION_LOGS_PAGE_SIZE = 50;

export function loadOperationLogsPage(
  projectId: number,
  offset = 0,
): Promise<OperationLogsResponse> {
  return getOperationLogs(projectId, { limit: OPERATION_LOGS_PAGE_SIZE, offset });
}

export function nextOperationLogsTick(tick: number): number {
  return tick + 1;
}

export function isStaleOpLogsRequest(
  requestGen: number,
  currentGen: number,
): boolean {
  return requestGen !== currentGen;
}

export function buildProjectPatch(
  field: ProjectFieldKey,
  raw: string,
): { patch?: ProjectPatch; error?: string } {
  if (field === 'name') {
    const name = raw.trim();
    const nameError = requiredError('项目名称', name);
    if (nameError) return { error: nameError };
    return { patch: { name } };
  }
  if (field === 'owner') return { patch: { owner: normalizeOwnerInput(raw) } };
  if (field === 'owner_role') return { patch: { owner_role: raw || '产品经理' } };
  if (field === 'status') return { patch: { status: raw as ProjectStatus } };
  if (field === 'risk_note') return { patch: { risk_note: raw.trim() } };
  const trimmed = raw.trim();
  if (field === 'plan_start_date' || field === 'plan_finish_date') {
    if (!trimmed) {
      return { error: field === 'plan_start_date' ? '计划开始日不能为空' : '计划完成日不能为空' };
    }
    if (!isValidIsoDate(trimmed)) return { error: dateFormatError(trimmed) };
    return field === 'plan_start_date'
      ? { patch: { plan_start_date: trimmed } }
      : { patch: { plan_finish_date: trimmed } };
  }
  if (trimmed && !isValidIsoDate(trimmed)) {
    return { error: dateFormatError(trimmed) };
  }
  const date = fromDateInputValue(raw);
  return { patch: { next_follow_up: date } };
}

export function buildDraftPatch(
  project: ProjectRow,
  draft: ProjectDraft,
  options?: { allowedFields?: ProjectFieldKey[]; allowOwnerAccount?: boolean },
): { patch?: ProjectPatch; error?: string; empty?: boolean } {
  const allowed = options?.allowedFields ?? ALL_PROJECT_FIELDS;
  const allowOwnerAccount = options?.allowOwnerAccount ?? true;
  const changed = changedProjectFields(project, draft).filter((field) => allowed.includes(field));
  const accountChanged =
    allowOwnerAccount &&
    (draft.owner_account_id ?? null) !== (project.owner_account_id ?? null);
  if (changed.length === 0 && !accountChanged) return { empty: true };
  const patch: ProjectPatch = {};
  for (const field of changed) {
    const built = buildProjectPatch(field, draft[field] ?? '');
    if (built.error || !built.patch) {
      return { error: built.error ?? '填写内容未通过校验，请按提示修改后重试' };
    }
    Object.assign(patch, built.patch);
  }
  if ('plan_start_date' in patch || 'plan_finish_date' in patch) {
    const start = 'plan_start_date' in patch ? (patch.plan_start_date ?? '') : toDateInputValue(project.plan_start_date);
    const finish = 'plan_finish_date' in patch ? (patch.plan_finish_date ?? '') : toDateInputValue(project.plan_finish_date);
    const pairError = planDateRangeError(start, finish);
    if (pairError) return { error: pairError };
  }
  if (accountChanged) {
    patch.owner_account_id = draft.owner_account_id ?? null;
    if (draft.owner_account_id !== null) {
      patch.owner = normalizeOwnerInput(draft.owner);
      patch.owner_role = draft.owner_role || '产品经理';
    }
  }
  return { patch };
}

export type ProjectFieldErrors = Partial<Record<ProjectFieldKey, string>>;

export function projectDraftFieldErrors(
  draft: ProjectDraft,
  allowedFields: ProjectFieldKey[] = ALL_PROJECT_FIELDS,
): ProjectFieldErrors {
  const allowed = new Set(allowedFields);
  const errors: ProjectFieldErrors = {};
  if (allowed.has('name')) {
    const nameError = requiredError('项目名称', draft.name.trim());
    if (nameError) errors.name = nameError;
  }
  for (const field of ['plan_start_date', 'plan_finish_date', 'next_follow_up'] as const) {
    if (!allowed.has(field)) continue;
    const raw = draft[field].trim();
    if ((field === 'plan_start_date' || field === 'plan_finish_date') && !raw) {
      errors[field] = field === 'plan_start_date' ? '计划开始日不能为空' : '计划完成日不能为空';
    } else if (raw && !isValidIsoDate(raw)) {
      errors[field] = dateFormatError(raw);
    }
  }
  if (
    (allowed.has('plan_start_date') || allowed.has('plan_finish_date')) &&
    !errors.plan_start_date &&
    !errors.plan_finish_date
  ) {
    const start = draft.plan_start_date.trim();
    const finish = draft.plan_finish_date.trim();
    const pairError = start && finish ? planDateRangeError(start, finish) : '';
    if (pairError) errors.plan_finish_date = pairError;
  }
  if (allowed.has('risk_note') && draft.risk_note.length > 200) {
    errors.risk_note = `风险备注最多 200 个字：请删减后再保存（当前 ${draft.risk_note.length} 字）`;
  }
  return errors;
}

export function projectPatchErrorDisplay(error: string): {
  fieldErrors: ProjectFieldErrors;
  formError: string | null;
} {
  if (error === '计划开始日、计划完成日不能为空') {
    return {
      fieldErrors: { plan_start_date: error, plan_finish_date: error },
      formError: null,
    };
  }
  if (error === '计划开始日不能为空') {
    return { fieldErrors: { plan_start_date: error }, formError: null };
  }
  if (error === '计划完成日不能为空') {
    return { fieldErrors: { plan_finish_date: error }, formError: null };
  }
  if (error.startsWith('计划完成日不能早于计划开始日')) {
    return { fieldErrors: { plan_finish_date: error }, formError: null };
  }
  return { fieldErrors: {}, formError: error };
}

export const PROJECT_EDIT_FIELD_IDS = [
  'd-name',
  'd-owner-account',
  'd-owner',
  'd-owner-role',
  'd-status',
  'd-plan-start',
  'd-plan',
  'd-risk',
  'd-follow',
];

export const NODE_PLAN_LABEL = '计划开始日';

export const NODE_STATUSES: NodeStatus[] = ['未开始', '进行中', '已完成', '不适用'];

export function nodeProgressDisplay(
  node: Pick<ProjectNode, 'status' | 'node_progress'>,
): string {
  if (node.status === '已完成') return '100%';
  if (node.status === '不适用') return '—';
  return node.node_progress != null ? `${node.node_progress}%` : '—';
}

export type NodeEditForm = {
  status: NodeStatus;
  owner_name: string;
  owner_role: string;
  owner_account_id: number | null;
  node_progress: string;
  plan_start_date: string;
  plan_date: string;
  actual_start_date: string;
  actual_date: string;
  material_url: string;
  reviewer_name: string;
  reviewer_account_id: number | null;
};

export function nodeEditFormFromNode(node: ProjectNode): NodeEditForm {
  const progress =
    node.status === '已完成'
      ? '100'
      : node.status === '不适用'
        ? ''
        : node.node_progress != null
          ? String(node.node_progress)
          : '';
  return {
    status: node.status,
    owner_name: normalizeOwnerInput(node.owner_name === '—' ? '' : node.owner_name),
    owner_role: node.owner_role || '产品经理',
    owner_account_id: node.owner_account_id ?? null,
    node_progress: progress,
    plan_start_date: toDateInputValue(node.plan_start_date),
    plan_date: toDateInputValue(node.plan_date),
    actual_start_date: toDateInputValue(node.actual_start_date),
    actual_date: toDateInputValue(node.actual_date),
    material_url: node.material_url ?? '',
    reviewer_name: node.reviewer_name ?? '',
    reviewer_account_id: node.reviewer_account_id ?? null,
  };
}

export function applyNodeStatus(form: NodeEditForm, status: NodeStatus): NodeEditForm {
  return { ...form, status, node_progress: nodeStatusProgressValue(status, form.node_progress) };
}

export function nodeProgressInputValue(form: Pick<NodeEditForm, 'status' | 'node_progress'>): string {
  if (form.status === '已完成') return '100';
  if (form.status === '不适用') return '—';
  return form.node_progress;
}

export function buildNodePatch(
  form: NodeEditForm,
  options?: { member?: boolean },
): { patch?: NodePatch; error?: string } {
  const planStart = form.plan_start_date.trim();
  const planDate = form.plan_date.trim();
  const actualStart = form.actual_start_date.trim();
  const actualDate = form.actual_date.trim();
  for (const raw of [planStart, planDate, actualStart, actualDate]) {
    if (raw && !isValidIsoDate(raw)) {
      return { error: dateFormatError(raw) };
    }
  }
  const pairErrors = nodeFormDatePairErrors({
    plan_start_date: planStart,
    plan_date: planDate,
    actual_start_date: actualStart,
    actual_date: actualDate,
  });
  const pairError =
    pairErrors.plan_date ??
    pairErrors.actual_start_date ??
    pairErrors.actual_date ??
    pairErrors.plan_start_date;
  if (pairError) return { error: pairError };
  const materialError = materialUrlError(form.material_url);
  if (materialError) return { error: materialError };
  let nodeProgress: number | null;
  if (form.status === '已完成') {
    nodeProgress = 100;
  } else if (form.status === '不适用') {
    nodeProgress = null;
  } else if (form.node_progress.trim() === '') {
    nodeProgress = null;
  } else {
    const check = nodeProgressCheck(form.node_progress);
    if (check.error) return { error: check.error };
    nodeProgress = check.value;
  }
  const base = {
    status: form.status,
    node_progress: nodeProgress,
    plan_start_date: planStart || null,
    plan_date: planDate || null,
    actual_start_date: actualStart || null,
    actual_date: actualDate || null,
    material_url: form.material_url.trim() || null,
  };
  if (options?.member) return { patch: base };
  return {
    patch: {
      ...base,
      owner_name: form.owner_name.trim(),
      owner_role: form.owner_role,
      owner_account_id: form.owner_account_id ?? null,
      reviewer_name: form.reviewer_name.trim() || null,
      reviewer_account_id: form.reviewer_account_id ?? null,
    },
  };
}

export type NodeFieldErrors = Partial<
  Record<
    | 'status'
    | 'owner_name'
    | 'owner_role'
    | 'node_progress'
    | 'plan_start_date'
    | 'plan_date'
    | 'actual_start_date'
    | 'actual_date'
    | 'material_url',
    string
  >
>;

export const NODE_EDIT_FIELD_IDS = [
  'n-status-btn',
  'n-edit-owner-account',
  'n-edit-owner',
  'n-role-btn',
  'n-edit-reviewer-account',
  'n-edit-material',
  'n-edit-progress',
  'n-edit-plan-start',
  'n-edit-plan',
  'n-edit-actual-start',
  'n-edit-actual',
];

export function nodeFormFieldErrors(form: NodeEditForm): NodeFieldErrors {
  const errors: NodeFieldErrors = {};
  for (const field of [
    'plan_start_date',
    'plan_date',
    'actual_start_date',
    'actual_date',
  ] as const) {
    const raw = form[field].trim();
    if (raw && !isValidIsoDate(raw)) errors[field] = dateFormatError(raw);
  }
  const pairErrors = nodeFormDatePairErrors({
    plan_start_date: errors.plan_start_date ? '' : form.plan_start_date.trim(),
    plan_date: errors.plan_date ? '' : form.plan_date.trim(),
    actual_start_date: errors.actual_start_date ? '' : form.actual_start_date.trim(),
    actual_date: errors.actual_date ? '' : form.actual_date.trim(),
  });
  if (!errors.plan_start_date && pairErrors.plan_start_date) {
    errors.plan_start_date = pairErrors.plan_start_date;
  }
  if (!errors.plan_date && pairErrors.plan_date) {
    errors.plan_date = pairErrors.plan_date;
  }
  if (!errors.actual_start_date && pairErrors.actual_start_date) {
    errors.actual_start_date = pairErrors.actual_start_date;
  }
  if (!errors.actual_date && pairErrors.actual_date) {
    errors.actual_date = pairErrors.actual_date;
  }
  if (form.status !== '已完成' && form.status !== '不适用') {
    if (form.node_progress.trim() !== '') {
      const check = nodeProgressCheck(form.node_progress);
      if (check.error) errors.node_progress = check.error;
    }
  }
  const materialError = materialUrlError(form.material_url);
  if (materialError) errors.material_url = materialError;
  return errors;
}

export function nodeSaveErrorMessage(err: unknown, currentInput = ''): string {
  return sharedNodeSaveErrorMessage(err, currentInput);
}

export type NodeEditSubmitResult =
  | { ok: true; detail: ProjectDetail }
  | { ok: false; error: string };

export async function submitNodeEdit(
  projectId: number,
  nodeNo: number,
  form: NodeEditForm,
  options?: { member?: boolean; currentInput?: string },
): Promise<NodeEditSubmitResult> {
  const built = buildNodePatch(form, options);
  if (!built.patch) {
    return { ok: false, error: built.error ?? '操作失败' };
  }
  try {
    await patchNode(projectId, nodeNo, built.patch);
    const detail = await getProject(projectId);
    return { ok: true, detail };
  } catch (err: unknown) {
    return { ok: false, error: nodeSaveErrorMessage(err, options?.currentInput ?? '') };
  }
}

export type ProjectPatchResult =
  | { ok: true; detail: ProjectDetail }
  | { ok: false; confirmRequired: boolean; error: string };

export async function submitProjectPatch(
  projectId: number,
  patch: ProjectPatch,
  confirmStop = false,
): Promise<ProjectPatchResult> {
  try {
    const detail = await patchProject(
      projectId,
      patch,
      confirmStop ? { confirm: true } : undefined,
    );
    return { ok: true, detail };
  } catch (err: unknown) {
    if (isConfirmRequired(err)) {
      return { ok: false, confirmRequired: true, error: friendlyDetailError(err) };
    }
    return { ok: false, confirmRequired: false, error: friendlyDetailError(err) };
  }
}

export function detailEscapeAction(state: {
  stopConfirmOpen: boolean;
  nodeEdit: boolean;
  saving: boolean;
  nodeSaving: boolean;
  editing: boolean;
  nodeAttachConfirm?: boolean;
}): 'cancel-stop' | 'close-node' | 'exit-edit' | 'none' {
  if (state.stopConfirmOpen) return state.saving ? 'none' : 'cancel-stop';
  if (state.nodeEdit) return state.nodeSaving || state.nodeAttachConfirm ? 'none' : 'close-node';
  if (state.saving) return 'none';
  return state.editing ? 'exit-edit' : 'none';
}

export function nodeEditEscapeAction(saving: boolean): 'close' | 'none' {
  return saving ? 'none' : 'close';
}

export function formatAttachmentSize(size: number): string {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${(size / 1024).toFixed(1)} KB`;
}

export function NodeEditDialog({
  node,
  form,
  error,
  saving,
  onChange,
  onCancel,
  onSave,
  user = null,
  accounts = [],
  accountsError = null,
  staffOptions = [],
  onRetryAccounts,
  projectId,
  stopped = false,
  onAttachmentsChanged,
  onConfirmOpenChange,
}: {
  node: Pick<ProjectNode, 'node_no' | 'name' | 'phase' | 'owner_role'> & {
    owner_account_id?: number | null;
    attachments?: NodeAttachment[];
  };
  form: NodeEditForm;
  error: string | null;
  saving: boolean;
  onChange: (next: NodeEditForm) => void;
  onCancel: () => void;
  onSave: () => void;
  user?: AuthUser | null;
  accounts?: Account[];
  accountsError?: string | null;
  staffOptions?: StaffOption[];
  onRetryAccounts?: () => void;
  projectId?: number;
  stopped?: boolean;
  onAttachmentsChanged?: () => void;
  onConfirmOpenChange?: (open: boolean) => void;
}) {
  const nodeNo = node.node_no;
  const member = user?.role === 'member';
  const [attachments, setAttachments] = useState<NodeAttachment[]>(
    () => node.attachments ?? [],
  );
  const [attachError, setAttachError] = useState<string | null>(null);
  const [attachBusy, setAttachBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  function setConfirm(id: number | null) {
    setConfirmDeleteId(id);
    onConfirmOpenChange?.(id !== null);
  }
  const canManageAttachments =
    !stopped &&
    !saving &&
    (user?.role === 'admin' ||
      (user?.role === 'member' &&
        node.owner_account_id != null &&
        node.owner_account_id === user.id));
  const progressDisabled =
    saving || form.status === '已完成' || form.status === '不适用';
  const roleOptions: string[] = [...OWNER_ROLES];
  const [errors, setErrors] = useState<NodeFieldErrors>({});
  const [focusTick, setFocusTick] = useState(0);
  const formRef = useRef(form);
  formRef.current = form;
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (focusTick > 0) focusFirstInvalid(dialogRef.current, NODE_EDIT_FIELD_IDS);
  }, [focusTick]);

  useEffect(() => {
    if (confirmDeleteId !== null) confirmRef.current?.focus();
  }, [confirmDeleteId]);

  function validateFields(
    next: NodeEditForm,
    subject: (keyof NodeFieldErrors)[],
    always: boolean,
  ) {
    const nextErrors = nodeFormFieldErrors(next);
    setErrors((prev) => {
      const merged = { ...prev };
      for (const key of subject) {
        if (!always && prev[key] === undefined) continue;
        if (nextErrors[key]) merged[key] = nextErrors[key];
        else delete merged[key];
      }
      return merged;
    });
  }

  function applyForm(
    next: NodeEditForm,
    subject: (keyof NodeFieldErrors)[] = [],
    always = true,
  ) {
    formRef.current = next;
    onChange(next);
    if (subject.length > 0) validateFields(next, subject, always);
  }

  function validateOnBlur(subject: (keyof NodeFieldErrors)[]) {
    validateFields(formRef.current, subject, true);
  }

  function handleSave() {
    const nextErrors = nodeFormFieldErrors(formRef.current);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setFocusTick((tick) => tick + 1);
      return;
    }
    onSave();
  }

  async function handleFilesPicked(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (projectId == null || !canManageAttachments || attachBusy) return;
    if (files.length === 0) return;
    setAttachError(null);
    setAttachBusy(true);
    const messages: string[] = [];
    let current = attachments;
    let changed = false;
    for (const file of files) {
      const typeErr = attachmentTypeError(file.name);
      if (typeErr) {
        messages.push(typeErr);
        continue;
      }
      const sizeErr = attachmentSizeError(file.size);
      if (sizeErr) {
        messages.push(sizeErr);
        continue;
      }
      const countErr = attachmentCountError(current.length, 1);
      if (countErr) {
        messages.push(countErr);
        break;
      }
      try {
        const result = await uploadNodeAttachment(projectId, node.node_no, file);
        current = [...current, result.attachment];
        setAttachments(current);
        changed = true;
      } catch (err: unknown) {
        messages.push(attachmentErrorMessage(err));
      }
    }
    setAttachBusy(false);
    if (messages.length > 0) setAttachError(messages.join('；'));
    if (changed) onAttachmentsChanged?.();
  }

  async function handleDeleteAttachment(attachmentId: number) {
    if (projectId == null || attachBusy) return;
    setAttachError(null);
    setAttachBusy(true);
    try {
      await deleteNodeAttachment(projectId, node.node_no, attachmentId);
      setAttachments((prev) => prev.filter((item) => item.id !== attachmentId));
      setConfirm(null);
      onAttachmentsChanged?.();
    } catch (err: unknown) {
      setAttachError(attachmentErrorMessage(err));
      setConfirm(null);
    } finally {
      setAttachBusy(false);
    }
  }

  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="node-edit-title"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        if (confirmDeleteId !== null) {
          event.stopPropagation();
          setConfirm(null);
          return;
        }
        if (nodeEditEscapeAction(saving) === 'close') onCancel();
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && nodeEditEscapeAction(saving) === 'close') {
          onCancel();
        }
      }}
    >
      <div className="dialog node-edit-dialog dialog-centered" ref={dialogRef}>
        <div className="dlg-hd">
          <h2 id="node-edit-title">编辑节点</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭编辑节点弹窗"
            disabled={saving}
            onClick={onCancel}
          >
            ×
          </button>
        </div>
        <div className="dlg-bd">
          <p className="node-edit-identity">
            #{node.node_no} {node.name} · {node.phase} · {form.owner_role || '产品经理'}
          </p>
          <FormFields>
            <Field
              label="状态"
              htmlFor="n-status-btn"
              optional
              hint={
                form.status === '已完成'
                  ? '改为『已完成』会将节点进度设为 100%；改为『未开始』设为 0，改为『不适用』清空进度'
                  : undefined
              }
            >
              <Select
                id="n-status"
                inputId="n-status"
                buttonId="n-status-btn"
                listId="n-status-list"
                value={form.status}
                disabled={saving}
                options={NODE_STATUSES.map((status) => ({ value: status, label: status }))}
                onChange={(value) =>
                  applyForm(
                    applyNodeStatus(form, value as NodeStatus),
                    ['node_progress'],
                  )
                }
              />
            </Field>
            {member ? (
              <>
                <Field label="节点负责人" htmlFor="n-edit-owner" optional>
                  <input
                    id="n-edit-owner"
                    type="text"
                    maxLength={64}
                    value={form.owner_name}
                    disabled
                  />
                </Field>
                <Field label="岗位" htmlFor="n-role-btn" optional>
                  <Select
                    id="n-role"
                    inputId="n-role"
                    buttonId="n-role-btn"
                    listId="n-role-list"
                    value={form.owner_role}
                    disabled
                    options={roleOptions.map((role) => ({ value: role, label: role }))}
                    placeholder="请选择岗位"
                    onChange={(value) => applyForm({ ...form, owner_role: value })}
                  />
                </Field>
              </>
            ) : (
              <OwnerPicker
                ownerLabel="节点负责人"
                accountId="n-edit-owner-account"
                ownerId="n-edit-owner"
                roleId="n-role"
                roleInputId="n-role"
                roleButtonId="n-role-btn"
                roleListId="n-role-list"
                value={{
                  owner: form.owner_name,
                  owner_role: form.owner_role,
                  owner_account_id: form.owner_account_id,
                }}
                accounts={accounts}
                accountsError={accountsError}
                staffOptions={staffOptions}
                onRetryAccounts={onRetryAccounts}
                disabled={saving}
                defaultRole={node.owner_role || '产品经理'}
                onChange={(next) =>
                  applyForm({
                    ...form,
                    owner_name: next.owner,
                    owner_role: next.owner_role,
                    owner_account_id: next.owner_account_id,
                  })
                }
              />
            )}
            {member ? (
              <Field label="审核人" htmlFor="n-edit-reviewer" optional>
                <input
                  id="n-edit-reviewer"
                  type="text"
                  value={form.reviewer_name}
                  disabled
                />
              </Field>
            ) : (
              <OwnerPicker
                variant="reviewer"
                ownerLabel="审核人"
                accountId="n-edit-reviewer-account"
                ownerId="n-edit-reviewer"
                roleId="n-edit-reviewer-role"
                value={{
                  owner: form.reviewer_name,
                  owner_role: '',
                  owner_account_id: form.reviewer_account_id,
                }}
                accounts={accounts}
                disabled={saving}
                onChange={(next) =>
                  applyForm({
                    ...form,
                    reviewer_name: next.owner,
                    reviewer_account_id: next.owner_account_id,
                  })
                }
              />
            )}
            <Field
              label="输出资料链接"
              htmlFor="n-edit-material"
              optional
              error={errors.material_url}
            >
              <input
                id="n-edit-material"
                type="text"
                inputMode="url"
                placeholder="https://example.com/doc"
                value={form.material_url}
                disabled={saving}
                onBlur={() => validateOnBlur(['material_url'])}
                onChange={(event) =>
                  applyForm(
                    { ...form, material_url: event.target.value },
                    ['material_url'],
                    false,
                  )
                }
              />
            </Field>
            <Field label="输出资料附件" htmlFor="n-edit-attachments" optional>
              <div className="attach-box">
                {attachments.length > 0 && (
                  <ul className="attach-list">
                    {attachments.map((att) => (
                      <li key={att.id} className="attach-item">
                        <span className="attach-name" title={att.name}>
                          {att.name} · {formatAttachmentSize(att.size)}
                        </span>
                        {canManageAttachments &&
                          (confirmDeleteId === att.id ? (
                            <>
                              <span className="attach-confirm">确认删除？</span>
                              <button
                                type="button"
                                className="btn btn-danger attach-btn"
                                ref={confirmRef}
                                disabled={attachBusy}
                                onClick={() => void handleDeleteAttachment(att.id)}
                              >
                                确认
                              </button>
                              <button
                                type="button"
                                className="btn attach-btn"
                                disabled={attachBusy}
                                onClick={() => setConfirm(null)}
                              >
                                取消
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn attach-btn"
                              disabled={attachBusy}
                              onClick={() => setConfirm(att.id)}
                            >
                              删除
                            </button>
                          ))}
                      </li>
                    ))}
                  </ul>
                )}
                {canManageAttachments && (
                  <div className="attach-upload">
                    <input
                      id="n-edit-attachments"
                      className="attach-file-input"
                      type="file"
                      multiple
                      accept={ATTACHMENT_EXTENSIONS.map((ext) => `.${ext}`).join(',')}
                      aria-label="添加资料附件"
                      disabled={attachBusy}
                      onChange={(event) => void handleFilesPicked(event)}
                    />
                    <label htmlFor="n-edit-attachments" className="btn attach-btn">
                      {attachBusy ? '上传中…' : '添加文件'}
                    </label>
                  </div>
                )}
                {attachError && (
                  <p className="field-err attach-err" role="alert">
                    {attachError}
                  </p>
                )}
              </div>
            </Field>
            <Field
              label="节点进度%"
              htmlFor="n-edit-progress"
              optional
              error={errors.node_progress}
            >
              <input
                id="n-edit-progress"
                type="text"
                inputMode="numeric"
                placeholder="0–100 的整数"
                value={nodeProgressInputValue(form)}
                disabled={progressDisabled}
                onBlur={() => validateOnBlur(['node_progress'])}
                onChange={(event) =>
                  applyForm(
                    { ...form, node_progress: event.target.value },
                    ['node_progress'],
                    false,
                  )
                }
              />
            </Field>
            <DateRangeField
              startLabel={NODE_PLAN_LABEL}
              endLabel="计划完成日"
              startId="n-edit-plan-start"
              endId="n-edit-plan"
              startAriaLabel={`节点 ${nodeNo} 计划开始日`}
              endAriaLabel={`节点 ${nodeNo} 计划完成日`}
              optionalStart
              optionalEnd
              start={form.plan_start_date}
              end={form.plan_date}
              disabled={saving}
              errorStart={errors.plan_start_date}
              errorEnd={errors.plan_date}
              onBlurStart={() => validateOnBlur(['plan_start_date', 'plan_date', 'actual_start_date', 'actual_date'])}
              onBlurEnd={() => validateOnBlur(['plan_start_date', 'plan_date', 'actual_start_date', 'actual_date'])}
              onChangeStart={(value) =>
                applyForm(
                  { ...formRef.current, plan_start_date: value },
                  ['plan_start_date', 'plan_date', 'actual_start_date', 'actual_date'],
                )
              }
              onChangeEnd={(value) =>
                applyForm(
                  { ...formRef.current, plan_date: value },
                  ['plan_start_date', 'plan_date', 'actual_start_date', 'actual_date'],
                )
              }
            />
            <DateRangeField
              startLabel="实际开始日期"
              endLabel="实际完成日"
              startId="n-edit-actual-start"
              endId="n-edit-actual"
              startAriaLabel={`节点 ${nodeNo} 实际开始日期`}
              endAriaLabel={`节点 ${nodeNo} 实际完成日`}
              optionalStart
              optionalEnd
              start={form.actual_start_date}
              end={form.actual_date}
              disabled={saving}
              errorStart={errors.actual_start_date}
              errorEnd={errors.actual_date}
              onBlurStart={() => validateOnBlur(['plan_start_date', 'plan_date', 'actual_start_date', 'actual_date'])}
              onBlurEnd={() => validateOnBlur(['plan_start_date', 'plan_date', 'actual_start_date', 'actual_date'])}
              onChangeStart={(value) =>
                applyForm(
                  { ...formRef.current, actual_start_date: value },
                  ['plan_start_date', 'plan_date', 'actual_start_date', 'actual_date'],
                )
              }
              onChangeEnd={(value) =>
                applyForm(
                  { ...formRef.current, actual_date: value },
                  ['plan_start_date', 'plan_date', 'actual_start_date', 'actual_date'],
                )
              }
            />
          </FormFields>
          {error && (
            <p className="form-err node-edit-err" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="dlg-ft">
          <button type="button" className="btn" disabled={saving} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={handleSave}
          >
            {saving ? '保存中…' : '保存修改'}
          </button>
        </div>
      </div>
    </div>
  );
}

function detailCode(body: ApiErrorBody): string | null {
  if (typeof body === 'string') return body;
  if (body && typeof body === 'object' && 'detail' in body) {
    const detail = (body as { detail: unknown }).detail;
    if (typeof detail === 'string') return detail;
  }
  return null;
}

function readableMessages(body: ApiErrorBody): string[] {
  const candidates: string[] = [];
  if (typeof body === 'string') {
    candidates.push(body);
  } else if (body && typeof body === 'object') {
    if ('detail' in body) {
      const detail = (body as { detail: unknown }).detail;
      if (typeof detail === 'string') candidates.push(detail);
      if (Array.isArray(detail)) {
        for (const item of detail) {
          if (item && typeof item === 'object' && 'msg' in item) {
            candidates.push(String((item as { msg: unknown }).msg));
          } else if (typeof item === 'string') {
            candidates.push(item);
          }
        }
      }
    }
    if ('errors' in body && Array.isArray((body as { errors: unknown }).errors)) {
      for (const item of (body as { errors: unknown[] }).errors) {
        if (item && typeof item === 'object' && 'message' in item) {
          candidates.push(String((item as { message: unknown }).message));
        } else if (typeof item === 'string') {
          candidates.push(item);
        }
      }
    }
  }
  const messages: string[] = [];
  for (const candidate of candidates) {
    const cleaned = candidate.replace(/^Value error,\s*/i, '').trim();
    if (cleaned && /[一-鿿]/.test(cleaned) && !messages.includes(cleaned)) {
      messages.push(cleaned);
    }
  }
  return messages;
}

export function friendlyDetailError(err: unknown): string {
  if (err instanceof ApiError) {
    const code = detailCode(err.body);
    if (code === 'confirm_required') return '请再次确认是否终止项目';
    const mapped = apiErrorMessage(err, '');
    if (mapped) return mapped;
    if (err.status === 409 || code === 'project_stopped') return '项目已终止，不能再修改';
    if (err.status === 404) return '项目不存在';
    if (err.status === 401) return '登录已失效，请重新登录';
    if (err.status === 422) {
      const messages = readableMessages(err.body);
      return messages.length > 0
        ? messages.join('；')
        : '填写内容未通过校验，请按提示修改后重试';
    }
    return '操作失败，请重试';
  }
  return '操作失败，请重试';
}

function isConfirmRequired(err: unknown): boolean {
  return err instanceof ApiError && err.status === 422 && detailCode(err.body) === 'confirm_required';
}

function displayText(value: string | null | undefined): string {
  return value && value.trim() !== '' ? value : '—';
}

function shanghaiParts(date: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const out: Record<string, string> = {};
  for (const part of parts) out[part.type] = part.value;
  return out;
}

export function formatLogTime(raw: string | null | undefined): string {
  const text = (raw ?? '').trim();
  if (!text) return '—';
  const normalized = text.includes('T') ? text : text.replace(' ', 'T');
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized);
  const date = new Date(hasZone ? normalized : `${normalized}Z`);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = shanghaiParts(date);
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day} ${hour}:${parts.minute}`;
}

export function shanghaiToday(now: Date = new Date()): string {
  const parts = shanghaiParts(now);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function isNodeOverdue(node: ProjectNode, today: string): boolean {
  if (!node.plan_date) return false;
  if (node.status === '已完成' || node.status === '不适用') return false;
  return node.plan_date < today;
}

export function NodeTable({
  groups,
  phaseProgress,
  stopped,
  projectStatus,
  projectOwnerAccountId,
  today,
  onEdit,
  canEditNode,
  closedPhases = [],
  onTogglePhase,
  focusedNodeNo = null,
  projectId,
  accounts,
  staffOptions,
  member,
  user,
  ownAccountId,
  currentUserId,
  onSaved,
  showToast,
}: {
  groups: { phase: Phase; nodes: ProjectNode[] }[];
  phaseProgress: Record<Phase, { completed: number; applicable: number }>;
  stopped: boolean;
  projectStatus?: string;
  projectOwnerAccountId?: number | null;
  today: string;
  onEdit?: (node: ProjectNode) => void;
  canEditNode?: (node: ProjectNode) => boolean;
  closedPhases?: Phase[];
  onTogglePhase?: (phase: Phase) => void;
  focusedNodeNo?: number | null;
  projectId?: number;
  accounts?: Account[];
  staffOptions?: StaffOption[];
  member?: boolean;
  user?: AuthUser | null;
  ownAccountId?: number | null;
  currentUserId?: number | null;
  onSaved?: (node: ProjectNode) => void;
  showToast?: (message: string) => void;
}) {
  if (
    projectId !== undefined ||
    accounts !== undefined ||
    staffOptions !== undefined ||
    member !== undefined ||
    user !== undefined ||
    ownAccountId !== undefined ||
    currentUserId !== undefined ||
    onSaved !== undefined ||
    showToast !== undefined
  ) {
    return (
      <ProjectNodeTable
        groups={groups}
        phaseProgress={phaseProgress}
        stopped={stopped}
        projectStatus={projectStatus}
        projectOwnerAccountId={projectOwnerAccountId}
        today={today}
        onEdit={onEdit}
        canEditNode={canEditNode}
        closedPhases={closedPhases}
        onTogglePhase={onTogglePhase}
        focusedNodeNo={focusedNodeNo}
        projectId={projectId}
        accounts={accounts}
        staffOptions={staffOptions}
        member={member}
        user={user}
        ownAccountId={ownAccountId}
        currentUserId={currentUserId}
        onSaved={onSaved}
        showToast={showToast}
      />
    );
  }
  return (
    <div>
      {groups.map((group) => {
        const progress = phaseProgress[group.phase] ?? {
          completed: 0,
          applicable: 0,
        };
        return (
          <Collapse
            key={group.phase}
            label={`${group.phase}节点组`}
            className="node-group"
            title={group.phase}
            meta={
              <>
                {PHASE_SPAN[group.phase]}
                <span className="ng-count">
                  已完成 {progress.completed}／{progress.applicable}
                </span>
              </>
            }
            open={!closedPhases.includes(group.phase)}
            onToggle={() => onTogglePhase?.(group.phase)}
          >
            <div className="node-table-wrap">
            <table className="node-table" aria-label={`${group.phase}节点明细`}>
              <colgroup>
                <col style={{ width: 56 }} />
                <col />
                <col style={{ width: 150 }} />
                <col style={{ width: 100 }} />
                <col style={{ width: 100 }} />
                <col style={{ width: 124 }} />
                <col style={{ width: 124 }} />
                <col style={{ width: 124 }} />
                <col style={{ width: 124 }} />
                <col style={{ width: 72 }} />
              </colgroup>
              <thead>
                <tr>
                  <th>序号</th>
                  <th>节点名称</th>
                  <th>节点负责人</th>
                  <th>节点进度%</th>
                  <th>状态</th>
                  <th>{NODE_PLAN_LABEL}</th>
                  <th>计划完成日</th>
                  <th>实际开始日期</th>
                  <th>实际完成日</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {group.nodes.map((node) => {
                  const display = nodeProgressDisplay(node);
                  const overdue = isNodeOverdue(node, today);
                  const editable = !stopped && (canEditNode ? canEditNode(node) : true);
                  const rowClass = [
                    'node-row',
                    editable ? 'is-clickable' : '',
                    focusedNodeNo === node.node_no ? 'is-focused' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <tr
                      className={rowClass}
                      data-node-no={node.node_no}
                      key={node.node_no}
                      onClick={editable ? () => onEdit?.(node) : undefined}
                    >
                      <td className="n-seq">{node.node_no}</td>
                      <td className="n-name" title={node.name}>
                        {node.name}
                      </td>
                      <td className="n-owner-cell">{formatOwnerDisplay(node.owner_name, node.owner_role)}</td>
                      <td className="n-progress-cell">
                        <span className={display === '—' ? 'muted' : 'n-date'}>{display}</span>
                      </td>
                      <td className="n-status">
                        <span className={`nbadge ${NODE_CLASS[node.status] ?? 'nd-idle'}`}>
                          {node.status}
                        </span>
                      </td>
                      <td>
                        <span className={node.plan_start_date ? 'n-date' : 'muted'}>
                          {displayText(node.plan_start_date)}
                        </span>
                      </td>
                      <td>
                        {node.plan_date ? (
                          <span className={overdue ? 'n-date is-overdue' : 'n-date'}>
                            {node.plan_date}
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        {node.actual_start_date ? (
                          <span className="n-date">{node.actual_start_date}</span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        {node.actual_date ? (
                          <span className="n-date">{node.actual_date}</span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="n-op">
                        <button
                          type="button"
                          className="linkbtn"
                          disabled={!editable}
                          onClick={
                            editable
                              ? (event) => {
                                  event.stopPropagation();
                                  onEdit?.(node);
                                }
                              : undefined
                          }
                        >
                          编辑
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </Collapse>
        );
      })}
    </div>
  );
}

export function FocusMissingNotice() {
  return (
    <div className="focus-missing" role="status">
      该节点已不存在
    </div>
  );
}

export function OperationLogSection({
  total,
  items,
  hasMore,
  open,
  loading = false,
  error = null,
  loadingMore = false,
  moreError = null,
  onToggle,
  onRetry,
  onLoadMore,
}: {
  total: number;
  items: OperationLogItem[];
  hasMore: boolean;
  open: boolean;
  loading?: boolean;
  error?: string | null;
  loadingMore?: boolean;
  moreError?: string | null;
  onToggle: () => void;
  onRetry: () => void;
  onLoadMore: () => void;
}) {
  return (
    <Collapse
      title={`操作记录（${total}）`}
      label="操作记录"
      className="op-log-section"
      open={open}
      onToggle={onToggle}
    >
      {error !== null ? (
        <div className="op-log-error" role="alert">
          <span>{error}</span>
          <button type="button" className="linkbtn" onClick={onRetry}>
            重试
          </button>
        </div>
      ) : loading ? (
        <p className="op-log-empty">加载中…</p>
      ) : items.length === 0 ? (
        <p className="op-log-empty">暂无操作记录</p>
      ) : (
        <>
          <ul className="op-log-list">
            {items.map((log) => (
              <li key={log.id} className="op-log-row">
                <span className="op-log-time">{formatLogTime(log.created_at)}</span>
                <span className="op-log-operator">{log.operator}</span>
                <span className="op-log-target">{operationLogTarget(log)}</span>
                <span className="op-log-change">{operationLogChange(log)}</span>
              </li>
            ))}
          </ul>
          {moreError !== null && (
            <div className="op-log-error" role="alert">
              <span>{moreError}</span>
            </div>
          )}
          {hasMore && (
            <button
              type="button"
              className="btn op-log-more"
              disabled={loadingMore}
              onClick={onLoadMore}
            >
              {loadingMore ? '加载中…' : '加载更多'}
            </button>
          )}
        </>
      )}
    </Collapse>
  );
}

export function AutoStrip({
  project,
  nodes = [],
  phaseFilter,
  onTogglePhase,
  onOpenLagging,
}: {
  project: ProjectRow;
  nodes?: ProjectNode[];
  phaseFilter: Phase | null;
  onTogglePhase: (phase: Phase) => void;
  onOpenLagging?: () => void;
}) {
  return (
    <div className="auto-strip" aria-label="自动口径">
      <div className="auto-item">
        <span className="auto-k">当前阶段（最早未完成）</span>
        <span className="auto-v">{stageLabel(project.current_stage)}</span>
      </div>
      <div className="auto-item">
        <span className="auto-k">进度</span>
        <span className="auto-v">
          {project.progress_pct === null ? '—' : `${project.progress_pct}%`}
        </span>
      </div>
      <div className="auto-item">
        <span className="auto-k">滞后节点数</span>
        {project.lagging_nodes > 0 ? (
          <button
            type="button"
            className="auto-v is-lag auto-lag-btn"
            title="只看滞后节点"
            aria-label={`查看 ${project.project_no} 的滞后节点`}
            onClick={onOpenLagging}
          >
            {project.lagging_nodes}
          </button>
        ) : (
          <span className="auto-v">{project.lagging_nodes}</span>
        )}
      </div>
      <span className="auto-sep" aria-hidden="true" />
      <div className="auto-segs">
        {PHASES.map((phase) => {
          const progress = project.phase_progress[phase] ?? { completed: 0, applicable: 0 };
          const pct =
            progress.applicable > 0
              ? Math.round((progress.completed / progress.applicable) * 100)
              : 0;
          const full = pct === 100 && progress.applicable > 0;
          return (
            <button
              type="button"
              className="auto-seg"
              key={phase}
              aria-pressed={phaseFilter === phase}
              onClick={() => onTogglePhase(phase)}
            >
              <span className="seg-top">
                <span className="seg-name">{phase}</span>
                <span className="seg-bar">
                  <i className={full ? 'is-full' : undefined} style={{ width: `${pct}%` }} />
                </span>
              </span>
              <span className="seg-num">
                {progress.completed}／{progress.applicable}
              </span>
              <span className="seg-range">
                {phaseRangeText(phasePlanRange(nodes, phase))}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ProjectStoppedFields({ project }: { project: ProjectRow }) {
  return (
    <>
      <div className="fld">
        <span className="fld-k">项目编号</span>
        <div className="ro">{displayText(project.project_no)}</div>
      </div>
      <div className="fld">
        <span className="fld-k">型号</span>
        <div className="ro">{displayText(project.model)}</div>
      </div>
      <div className="fld span-full">
        <span className="fld-k">项目名称</span>
        <div className="ro" title={project.name}>
          {displayText(project.name)}
        </div>
      </div>
      <div className="fld">
        <span className="fld-k">项目负责人</span>
        <div className="ro">{formatOwnerDisplay(project.owner, project.owner_role)}</div>
      </div>
      <div className="fld">
        <span className="fld-k">项目状态</span>
        <div className="ro">
          <span className={`badge ${STATUS_CLASS[project.status] ?? 'st-stop'}`}>
            {statusLabel(project.status)}
          </span>
        </div>
      </div>
      <div className="fld">
        <span className="fld-k">{NODE_PLAN_LABEL}</span>
        <div className="ro">{displayText(project.plan_start_date)}</div>
      </div>
      <div className="fld">
        <span className="fld-k">计划完成日</span>
        <div className="ro">{displayText(project.plan_finish_date)}</div>
      </div>
      <div className="fld">
        <span className="fld-k">实际开始日</span>
        <div className="ro">{displayText(project.actual_start_date)}</div>
      </div>
      <div className="fld">
        <span className="fld-k">实际完成日</span>
        <div className="ro">{displayText(project.actual_finish_date)}</div>
      </div>
      <div className="fld span-full">
        <span className="fld-k">风险备注</span>
        <div className="ro" title={project.risk_note ?? ''}>
          {displayText(project.risk_note)}
        </div>
      </div>
      <div className="fld">
        <span className="fld-k">下次跟进</span>
        <div className="ro">{displayText(project.next_follow_up)}</div>
      </div>
    </>
  );
}

export function ProjectHeadActions({
  editing,
  canEdit,
  dirty,
  saving,
  onEdit,
  onCancel,
  onSave,
}: {
  editing: boolean;
  canEdit: boolean;
  dirty: boolean;
  saving: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  return (
    <div className="ph-right">
      {editing && dirty && <span className="dirty-hint">有未保存修改</span>}
      {editing ? (
        <>
          <button type="button" className="btn" onClick={onCancel} disabled={saving}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onSave}
            disabled={saving}
          >
            {saving ? '保存中…' : '保存修改'}
          </button>
        </>
      ) : (
        canEdit && (
          <button type="button" className="btn btn-primary" onClick={onEdit}>
            编辑
          </button>
        )
      )}
    </div>
  );
}

export function ProjectFields({
  project,
  draft,
  editing,
  editableFields,
  saving,
  accounts = [],
  accountsError = null,
  staffOptions = [],
  onRetryAccounts,
  onFieldChange,
  onOwnerChange,
  errors = {},
  onFieldBlur,
}: {
  project: ProjectRow;
  draft: ProjectDraft;
  editing: boolean;
  editableFields: ProjectFieldKey[];
  saving: boolean;
  accounts?: Account[];
  accountsError?: string | null;
  staffOptions?: StaffOption[];
  onRetryAccounts?: () => void;
  onFieldChange: (field: ProjectFieldKey, value: string) => void;
  onOwnerChange: (next: OwnerFields) => void;
  errors?: ProjectFieldErrors;
  onFieldBlur?: (field: ProjectFieldKey) => void;
}) {
  const canEdit = (field: ProjectFieldKey) => editing && editableFields.includes(field);
  const readOnly = (
    label: string,
    value: string | null | undefined,
    title?: string,
    wide = false,
  ) => (
    <div className={wide ? 'field span-full' : 'field'}>
      <span className="field-label">{label}</span>
      <div className="ro" title={title}>
        {displayText(value)}
      </div>
    </div>
  );
  return (
    <>
      {readOnly('项目编号', project.project_no)}
      {readOnly('型号', project.model)}
      {canEdit('name') ? (
        <Field label="项目名称" htmlFor="d-name" required error={errors.name} className="span-full">
          <input
            id="d-name"
            type="text"
            maxLength={60}
            value={draft.name}
            disabled={saving}
            onChange={(event) => onFieldChange('name', event.target.value)}
            onBlur={() => onFieldBlur?.('name')}
          />
        </Field>
      ) : (
        readOnly('项目名称', project.name, project.name, true)
      )}
      {canEdit('owner') || canEdit('owner_role') ? (
        <OwnerPicker
          accountId="d-owner-account"
          ownerId="d-owner"
          roleId="d-owner-role"
          value={{
            owner: draft.owner,
            owner_role: draft.owner_role,
            owner_account_id: draft.owner_account_id,
          }}
          accounts={accounts}
          accountsError={accountsError}
          staffOptions={staffOptions}
          onRetryAccounts={onRetryAccounts}
          disabled={saving}
          defaultRole="产品经理"
          onChange={onOwnerChange}
        />
      ) : (
        readOnly('项目负责人', formatOwnerDisplay(project.owner, project.owner_role))
      )}
      {canEdit('status') ? (
        <Field label="项目状态" htmlFor="d-status" optional>
          <Select
            id="d-status"
            value={draft.status}
            disabled={saving}
            options={PROJECT_STATUSES.map((status) => ({
              value: status,
              label: statusLabel(status),
            }))}
            onChange={(value) => onFieldChange('status', value)}
          />
        </Field>
      ) : (
        <div className="field">
          <span className="field-label">项目状态</span>
          <div className="ro">
            <span className={`badge ${STATUS_CLASS[project.status] ?? 'st-stop'}`}>
              {statusLabel(project.status)}
            </span>
          </div>
        </div>
      )}
      {canEdit('plan_start_date') ? (
        <DateRangeField
          startLabel={NODE_PLAN_LABEL}
          endLabel="计划完成日"
          startId="d-plan-start"
          endId="d-plan"
          requiredStart
          requiredEnd
          start={draft.plan_start_date}
          end={draft.plan_finish_date}
          disabled={saving}
          errorStart={errors.plan_start_date}
          errorEnd={errors.plan_finish_date}
          onBlurStart={() => onFieldBlur?.('plan_start_date')}
          onBlurEnd={() => onFieldBlur?.('plan_finish_date')}
          onChangeStart={(value) => onFieldChange('plan_start_date', value)}
          onChangeEnd={(value) => onFieldChange('plan_finish_date', value)}
        />
      ) : (
        <>
          {readOnly(NODE_PLAN_LABEL, project.plan_start_date)}
          {readOnly('计划完成日', project.plan_finish_date)}
        </>
      )}
      {readOnly('实际开始日', project.actual_start_date)}
      {readOnly('实际完成日', project.actual_finish_date)}
      {canEdit('risk_note') ? (
        <Field label="风险备注" htmlFor="d-risk" optional error={errors.risk_note} className="span-full">
          <textarea
            id="d-risk"
            className="risk-note d-risk-note"
            rows={2}
            maxLength={240}
            value={draft.risk_note}
            disabled={saving}
            onChange={(event) => onFieldChange('risk_note', event.target.value)}
            onBlur={() => onFieldBlur?.('risk_note')}
          />
        </Field>
      ) : (
        <div className="field span-full">
          <span className="field-label">风险备注</span>
          <div className="ro" title={project.risk_note ?? ''}>
            {displayText(project.risk_note)}
          </div>
        </div>
      )}
      {canEdit('next_follow_up') ? (
        <Field
          label="下次跟进"
          htmlFor="d-follow"
          optional
          error={errors.next_follow_up}
          errorRenderedByChild
        >
          <DateField
            id="d-follow"
            value={draft.next_follow_up}
            disabled={saving}
            error={errors.next_follow_up}
            onBlur={() => onFieldBlur?.('next_follow_up')}
            onChange={(value) => onFieldChange('next_follow_up', value)}
          />
        </Field>
      ) : (
        readOnly('下次跟进', project.next_follow_up)
      )}
    </>
  );
}

export default function ProjectDetailPage({
  projectId,
  onBack,
  backLabel,
  focusNodeNo,
  lagOnly,
  onChanged,
  user = null,
  accounts = [],
  accountsError = null,
  staffOptions = [],
  onRetryAccounts,
  followed = false,
  onToggleFollow,
}: {
  projectId: number;
  onBack: () => void;
  backLabel?: string;
  focusNodeNo?: number;
  lagOnly?: boolean;
  onChanged?: () => void;
  user?: AuthUser | null;
  accounts?: Account[];
  accountsError?: string | null;
  staffOptions?: StaffOption[];
  onRetryAccounts?: () => void;
  followed?: boolean;
  onToggleFollow?: (projectId: number, followed: boolean) => void;
}) {
  const backText = backLabel ?? '‹ 返回项目总表';
  const member = user?.role === 'member';
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [draft, setDraft] = useState<ProjectDraft | null>(null);
  const draftRef = useRef<ProjectDraft | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ProjectFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [editFocusTick, setEditFocusTick] = useState(0);
  const editFieldsRef = useRef<HTMLDivElement>(null);
  const [stopConfirmOpen, setStopConfirmOpen] = useState(false);

  const [nodeEdit, setNodeEdit] = useState<{ node: ProjectNode; form: NodeEditForm } | null>(
    null,
  );
  const [nodeError, setNodeError] = useState<string | null>(null);
  const [nodeSaving, setNodeSaving] = useState(false);
  const [attachConfirmOpen, setAttachConfirmOpen] = useState(false);
  const [phaseFilterState, setPhaseFilterState] = useState<PhaseFilterState>(null);
  const phaseFilter = activePhaseFilter(phaseFilterState, projectId);
  const [closedPhasesState, setClosedPhasesState] = useState<ClosedPhasesState>(null);
  const closedPhases = activeClosedPhases(closedPhasesState, projectId);
  const [onlyMine, setOnlyMine] = useState(false);
  const [onlyLag, setOnlyLag] = useState(Boolean(lagOnly));
  const [nodeView, setNodeView] = useState<'table' | 'timeline'>('table');

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const followPendingRef = useRef<Set<number>>(new Set());

  const opLogsGenRef = useRef(0);
  const [opLogs, setOpLogs] = useState<OperationLogsResponse | null>(null);
  const [opLogsError, setOpLogsError] = useState<string | null>(null);
  const [opLogsTick, setOpLogsTick] = useState(0);
  const [opLogOpen, setOpLogOpen] = useState(false);
  const [opLogsLoadingMore, setOpLogsLoadingMore] = useState(false);
  const [opLogsMoreError, setOpLogsMoreError] = useState<string | null>(null);
  const [focusedNodeNo, setFocusedNodeNo] = useState<number | null>(null);
  const [focusMissing, setFocusMissing] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ nodeNo: number; tick: number } | null>(
    null,
  );
  const focusHandledRef = useRef<number | undefined>(undefined);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const closeRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  function assignDraft(next: ProjectDraft | null) {
    draftRef.current = next;
    setDraft(next);
  }

  useEffect(() => {
    if (editFocusTick > 0) {
      focusFirstInvalid(editFieldsRef.current, PROJECT_EDIT_FIELD_IDS);
    }
  }, [editFocusTick]);

  function showToast(message: string) {
    setToast(message);
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), TOAST_MS);
  }

  function handleToggleFollowClick(followed: boolean) {
    if (!onToggleFollow || followPendingRef.current.has(projectId)) return;
    followPendingRef.current.add(projectId);
    void Promise.resolve(onToggleFollow(projectId, followed))
      .catch((err: unknown) => showToast(apiErrorMessage(err, '操作失败')))
      .finally(() => followPendingRef.current.delete(projectId));
  }

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setDetail(null);
    assignDraft(null);
    setFieldErrors({});
    setFormError(null);
    setEditing(false);
    setSaving(false);
    setStopConfirmOpen(false);
    setNodeEdit(null);
    setNodeError(null);
    setNodeSaving(false);
    setClosedPhasesState(null);
    setOnlyMine(false);
    setNodeView('table');
    getProject(projectId)
      .then((data) => {
        if (cancelled) return;
        setDetail(data);
        assignDraft(draftFromProject(data.project));
        setFieldErrors({});
        setFormError(null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(friendlyDetailError(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, reloadTick]);

  useEffect(() => {
    setOpLogOpen(false);
    setFocusedNodeNo(null);
    setFocusMissing(false);
    setFocusRequest(null);
    focusHandledRef.current = undefined;
    setOnlyLag(Boolean(lagOnly));
  }, [projectId, lagOnly]);

  useEffect(() => {
    let cancelled = false;
    opLogsGenRef.current += 1;
    setOpLogs(null);
    setOpLogsError(null);
    setOpLogsMoreError(null);
    setOpLogsLoadingMore(false);
    loadOperationLogsPage(projectId)
      .then((data) => {
        if (cancelled) return;
        setOpLogs(data);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setOpLogsError(apiErrorMessage(err, '操作记录加载失败'));
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, opLogsTick]);

  useEffect(() => {
    const autoLagTarget =
      focusNodeNo == null && lagOnly
        ? firstLaggingNode(detail?.nodes ?? [], shanghaiToday())
        : null;
    const targetNo = focusRequest?.nodeNo ?? focusNodeNo ?? autoLagTarget?.node_no;
    if (targetNo == null) {
      if (focusNodeNo == null && focusRequest == null) {
        focusHandledRef.current = undefined;
        setFocusedNodeNo(null);
        setFocusMissing(false);
      }
      return;
    }
    if (!detail || focusHandledRef.current === targetNo) return;
    focusHandledRef.current = targetNo;
    const resolved = resolveFocusNode(detail.nodes, phaseFilter, targetNo);
    if (resolved.status === 'missing') {
      setFocusedNodeNo(null);
      setFocusMissing(true);
      window.scrollTo({ top: 0 });
      return;
    }
    if (resolved.status === 'found') {
      if (resolved.clearPhaseFilter) setPhaseFilterState(null);
      setClosedPhasesState((prev) =>
        expandClosedPhase(prev, projectId, resolved.node.phase),
      );
      setFocusMissing(false);
      setFocusedNodeNo(resolved.node.node_no);
    }
  }, [detail, focusNodeNo, lagOnly, phaseFilter, projectId, focusRequest]);

  function openLagging() {
    if (!detail) return;
    setOnlyLag(true);
    const first = firstLaggingNode(detail.nodes, shanghaiToday());
    if (!first) return;
    if (phaseFilter !== null && phaseFilter !== first.phase) setPhaseFilterState(null);
    if (onlyMine && first.owner_account_id !== user?.id) setOnlyMine(false);
    focusHandledRef.current = undefined;
    setFocusedNodeNo(null);
    setFocusRequest((prev) => ({ nodeNo: first.node_no, tick: (prev?.tick ?? 0) + 1 }));
  }

  function openTimelineNode(node: ProjectNode) {
    setNodeView('table');
    setOnlyMine(false);
    setOnlyLag(false);
    focusHandledRef.current = undefined;
    setFocusedNodeNo(null);
    setFocusRequest((prev) => ({ nodeNo: node.node_no, tick: (prev?.tick ?? 0) + 1 }));
  }

  useEffect(() => {
    if (focusedNodeNo == null) return;
    const row = document.querySelector(`[data-node-no="${focusedNodeNo}"]`);
    row?.scrollIntoView({ block: 'center' });
    focusTimerRef.current = setTimeout(() => {
      focusTimerRef.current = null;
      setFocusedNodeNo(null);
    }, FOCUS_HIGHLIGHT_MS);
    return () => {
      if (focusTimerRef.current !== null) {
        clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
    };
  }, [focusedNodeNo]);

  async function loadMoreOperationLogs() {
    if (!opLogs || opLogsLoadingMore) return;
    const gen = opLogsGenRef.current;
    const offset = opLogs.items.length;
    setOpLogsLoadingMore(true);
    setOpLogsMoreError(null);
    try {
      const next = await loadOperationLogsPage(projectId, offset);
      if (isStaleOpLogsRequest(gen, opLogsGenRef.current)) return;
      setOpLogs((prev) => (prev ? mergeOperationLogs(prev, next) : next));
    } catch (err: unknown) {
      if (isStaleOpLogsRequest(gen, opLogsGenRef.current)) return;
      setOpLogsMoreError(apiErrorMessage(err, '加载更多失败'));
    } finally {
      if (!isStaleOpLogsRequest(gen, opLogsGenRef.current)) {
        setOpLogsLoadingMore(false);
      }
    }
  }

  useEffect(() => {
    if (!stopConfirmOpen) return;
    cancelRef.current?.focus();
  }, [stopConfirmOpen]);

  useEffect(() => {
    if (!detail) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (stopConfirmOpen || nodeEdit) event.preventDefault();
      const action = detailEscapeAction({
        stopConfirmOpen,
        nodeEdit: nodeEdit !== null,
        saving,
        nodeSaving,
        editing,
        nodeAttachConfirm: attachConfirmOpen,
      });
      if (action === 'cancel-stop') cancelStopConfirm();
      else if (action === 'close-node') closeNodeEdit();
      else if (action === 'exit-edit') cancelEdit();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [detail, stopConfirmOpen, saving, nodeEdit, nodeSaving, editing, attachConfirmOpen]);

  function validateDraftSubjects(
    next: ProjectDraft,
    fields: ProjectFieldKey[],
  ) {
    if (!detail) return;
    const allowed = editableFieldsForUser(detail.project, user);
    const all = projectDraftFieldErrors(next, allowed);
    const subject = new Set(fields);
    if (subject.has('plan_start_date') || subject.has('plan_finish_date')) {
      subject.add('plan_start_date');
      subject.add('plan_finish_date');
    }
    setFieldErrors((prev) => {
      const merged = { ...prev };
      for (const key of subject) {
        if (!allowed.includes(key)) continue;
        if (all[key]) merged[key] = all[key];
        else delete merged[key];
      }
      return merged;
    });
  }

  function updateDraftField(field: ProjectFieldKey, value: string) {
    const base = draftRef.current;
    if (!base) return;
    const next = { ...base, [field]: value };
    assignDraft(next);
    setFormError(null);
    const dateField =
      field === 'plan_start_date' ||
      field === 'plan_finish_date' ||
      field === 'next_follow_up';
    if (dateField || fieldErrors[field] !== undefined) {
      validateDraftSubjects(next, [field]);
    }
  }

  function updateDraftOwner(next: OwnerFields) {
    const base = draftRef.current;
    if (!base) return;
    assignDraft({
      ...base,
      owner: next.owner,
      owner_role: next.owner_role,
      owner_account_id: next.owner_account_id,
    });
    setFormError(null);
  }

  function handleDraftFieldBlur(field: ProjectFieldKey) {
    const current = draftRef.current;
    if (current) validateDraftSubjects(current, [field]);
  }

  function startEdit() {
    if (!detail || saving || !canEditProject(detail.project, user)) return;
    assignDraft(draftFromProject(detail.project));
    setFieldErrors({});
    setFormError(null);
    setEditing(true);
  }

  function cancelEdit() {
    if (!detail || saving) return;
    assignDraft(draftFromProject(detail.project));
    setFieldErrors({});
    setFormError(null);
    setStopConfirmOpen(false);
    setEditing(false);
  }

  async function submitPatch(patch: ProjectPatch, confirmStop: boolean) {
    if (!detail || saving) return;
    const wasStopped = detail.project.status === '停止';
    setSaving(true);
    try {
      const result = await submitProjectPatch(projectId, patch, confirmStop);
      if (result.ok) {
        setDetail(result.detail);
        assignDraft(draftFromProject(result.detail.project));
        setFieldErrors({});
        setFormError(null);
        setEditing(false);
        setStopConfirmOpen(false);
        setNodeEdit(null);
        setNodeError(null);
        setOpLogsTick(nextOperationLogsTick);
        showToast(projectSavedToast(wasStopped, result.detail.project.status));
        onChanged?.();
      } else if (result.confirmRequired) {
        setStopConfirmOpen(true);
      } else {
        setStopConfirmOpen(false);
        const display = projectPatchErrorDisplay(result.error);
        if (Object.keys(display.fieldErrors).length > 0) {
          setFieldErrors((prev) => ({ ...prev, ...display.fieldErrors }));
          setFormError(null);
          setEditFocusTick((tick) => tick + 1);
        } else {
          setFormError(display.formError);
        }
      }
    } finally {
      setSaving(false);
    }
  }

  function handleSave() {
    if (!detail || !draft || saving || !editing) return;
    const allowed = editableFieldsForUser(detail.project, user);
    const errors = projectDraftFieldErrors(draftRef.current ?? draft, allowed);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError(null);
      setEditFocusTick((tick) => tick + 1);
      return;
    }
    setFieldErrors({});
    setFormError(null);
    const built = buildProjectSavePatch(detail.project, draftRef.current ?? draft, user);
    if (built.error) {
      const display = projectPatchErrorDisplay(built.error);
      setFieldErrors(display.fieldErrors);
      setFormError(display.formError);
      if (Object.keys(display.fieldErrors).length > 0) setEditFocusTick((tick) => tick + 1);
      return;
    }
    if (!built.patch) {
      showToast('没有修改需要保存');
      return;
    }
    if (draft.status === '停止' && detail.project.status !== '停止') {
      setStopConfirmOpen(true);
      return;
    }
    void submitPatch(built.patch, false);
  }

  function handleConfirmStop() {
    if (!detail || !draft || saving) return;
    const built = buildProjectSavePatch(detail.project, draftRef.current ?? draft, user);
    if (built.error || !built.patch) {
      setStopConfirmOpen(false);
      if (built.error) setFormError(built.error);
      return;
    }
    void submitPatch(built.patch, true);
  }

  function cancelStopConfirm() {
    if (saving) return;
    setStopConfirmOpen(false);
    const base = draftRef.current;
    assignDraft(
      base && detail ? { ...base, status: detail.project.status } : base,
    );
  }

  function handleDialogKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab') return;
    const focusables = [closeRef.current, cancelRef.current, confirmRef.current].filter(
      (el): el is HTMLButtonElement => el !== null,
    );
    if (focusables.length === 0) return;
    const current = focusables.indexOf(document.activeElement as HTMLButtonElement);
    if (event.shiftKey) {
      if (current <= 0) {
        event.preventDefault();
        focusables[focusables.length - 1].focus();
      }
    } else if (current === focusables.length - 1) {
      event.preventDefault();
      focusables[0].focus();
    }
  }

  function openNodeEdit(node: ProjectNode) {
    if (!detail || detail.project.status === '停止' || saving || nodeSaving) return;
    if (member && node.owner_account_id !== user?.id) return;
    setNodeError(null);
    setAttachConfirmOpen(false);
    setNodeEdit({ node, form: nodeEditFormFromNode(node) });
  }

  function closeNodeEdit() {
    if (nodeSaving) return;
    setNodeEdit(null);
    setNodeError(null);
    setAttachConfirmOpen(false);
  }

  function refreshAfterAttachmentChange() {
    getProject(projectId)
      .then((data) => {
        setDetail(data);
        setOpLogsTick(nextOperationLogsTick);
        onChanged?.();
      })
      .catch(() => undefined);
  }

  function nodeEditInputSummary(original: ProjectNode, form: NodeEditForm): string {
    const parts: string[] = [];
    if (form.status !== original.status) parts.push(`状态 ${form.status}`);
    if (form.owner_name !== (original.owner_name === '—' ? '' : original.owner_name)) {
      parts.push(`负责人 ${form.owner_name || '空'}`);
    }
    if (form.node_progress !== '' && form.node_progress !== String(original.node_progress ?? '')) {
      parts.push(`进度 ${form.node_progress}`);
    }
    if (form.plan_start_date !== toDateInputValue(original.plan_start_date)) {
      parts.push(`计划开始日 ${form.plan_start_date || '空'}`);
    }
    if (form.plan_date !== toDateInputValue(original.plan_date)) {
      parts.push(`计划完成日 ${form.plan_date || '空'}`);
    }
    if (form.actual_start_date !== toDateInputValue(original.actual_start_date)) {
      parts.push(`实际开始日期 ${form.actual_start_date || '空'}`);
    }
    if (form.actual_date !== toDateInputValue(original.actual_date)) {
      parts.push(`实际完成日 ${form.actual_date || '空'}`);
    }
    if (form.material_url !== (original.material_url ?? '')) {
      parts.push(`输出资料链接 ${form.material_url || '空'}`);
    }
    if (
      form.reviewer_name !== (original.reviewer_name ?? '') ||
      (form.reviewer_account_id ?? null) !== (original.reviewer_account_id ?? null)
    ) {
      parts.push(`审核人 ${form.reviewer_name || '空'}`);
    }
    return parts.join('；') || '未修改';
  }

  async function handleNodeSave() {
    if (!detail || !nodeEdit || nodeSaving) return;
    setNodeSaving(true);
    setNodeError(null);
    const result = await submitNodeEdit(projectId, nodeEdit.node.node_no, nodeEdit.form, {
      member,
      currentInput: nodeEditInputSummary(nodeEdit.node, nodeEdit.form),
    });
    if (result.ok) {
      setDetail(result.detail);
      setNodeEdit(null);
      setNodeError(null);
      setOpLogsTick(nextOperationLogsTick);
      showToast(NODE_SAVED_TOAST);
      onChanged?.();
    } else {
      setNodeError(result.error);
    }
    setNodeSaving(false);
  }

  if (loading) {
    return (
      <div className="project-detail view">
        <div className="d-top">
          <button type="button" className="back-btn" onClick={onBack}>
            {backText}
          </button>
        </div>
        <p className="loading-text">加载中…</p>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="project-detail view">
        <div className="d-top">
          <button type="button" className="back-btn" onClick={onBack}>
            {backText}
          </button>
        </div>
        <div className="state-box err" role="alert">
          <p className="state-title">{loadError ?? '操作失败，请重试'}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setReloadTick((tick) => tick + 1)}
          >
            重试
          </button>
        </div>
      </div>
    );
  }

  const { project, nodes, status_logs: statusLogs } = detail;
  const currentDraft: ProjectDraft = draft ?? draftFromProject(project);
  const stopped = project.status === '停止';
  const canEdit = canEditProject(project, user);
  const editableFields = editableFieldsForUser(project, user);
  const dirty = editing && draftDiffers(project, currentDraft);
  const today = shanghaiToday();
  const laggingCount = nodes.filter((node) => isLaggingNode(node, today)).length;
  const showLagOnly = onlyLag && laggingCount > 0;
  const byPhase = filterNodeGroups(groupNodesByPhase(nodes), phaseFilter);
  const lagGroups = showLagOnly ? filterLaggingGroups(byPhase, today) : byPhase;
  const groups = onlyMine ? filterOnlyMineGroups(lagGroups, user?.id) : lagGroups;

  return (
    <div className="project-detail view">
      <div className="d-top">
        <button type="button" className="back-btn" onClick={onBack}>
          {backText}
        </button>
        {onToggleFollow && (
          <button
            type="button"
            className={`btn detail-star${followed ? ' is-on' : ''}`}
            aria-pressed={followed}
            aria-label={followed ? '取消关注' : '关注'}
            onClick={() => handleToggleFollowClick(!followed)}
          >
            <StarIcon filled={followed} size={14} />
            <span>{followed ? '已关注' : '关注'}</span>
          </button>
        )}
      </div>

      {focusMissing && <FocusMissingNotice />}

      <div data-tour="detail-info">
        <ProjectDetailHeader
          project={project}
          user={user}
          accounts={accounts}
          staffOptions={staffOptions}
          showToast={showToast}
          onSaved={(nextDetail) => {
            setDetail(nextDetail);
            setOpLogsTick(nextOperationLogsTick);
            onChanged?.();
          }}
        />
      </div>

      <div data-tour="detail-nodes">
      {nodeView === 'table' && (
        <AutoStrip
          project={project}
          nodes={nodes}
          phaseFilter={phaseFilter}
          onOpenLagging={openLagging}
          onTogglePhase={(phase) =>
            setPhaseFilterState((prev) => togglePhaseFilter(prev, projectId, phase))
          }
        />
      )}

      <div className="log-strip">
        <span className="log-k">状态变更记录</span>
        <ul id="log-list">
          {statusLogs.length === 0 ? (
            <li className="log-empty">暂无状态变更记录</li>
          ) : (
            statusLogs.map((log) => (
              <li key={log.id}>
                <span className="log-t">{formatLogTime(log.created_at)}</span>{' '}
                <span className="log-from">{statusLabel(log.old_status)}</span>
                <span className="log-arrow"> → </span>
                <span className="log-to">{statusLabel(log.new_status)}</span>{' '}
                <span className="log-by">· {log.operator}</span>
              </li>
            ))
          )}
        </ul>
      </div>

      <div className="nodes-head">
        <h2 className="sec-title">28 节点明细</h2>
        <div className="detail-tabs" role="tablist" aria-label="节点视图">
          <button
            type="button"
            role="tab"
            id="detail-tab-table"
            aria-selected={nodeView === 'table'}
            aria-controls="detail-panel-table"
            className="detail-tab"
            onClick={() => setNodeView('table')}
          >
            节点表
          </button>
          <button
            type="button"
            role="tab"
            id="detail-tab-timeline"
            aria-selected={nodeView === 'timeline'}
            aria-controls="detail-panel-timeline"
            className="detail-tab"
            onClick={() => setNodeView('timeline')}
          >
            时间线
          </button>
        </div>
        {nodeView === 'table' && (
          <div className="nodes-toggles">
            <label className="only-mine-toggle">
              <input
                type="checkbox"
                checked={onlyMine}
                onChange={(event) => setOnlyMine(event.target.checked)}
              />
              只看我负责的
            </label>
            <label
              className={`only-mine-toggle only-lag-toggle${laggingCount === 0 ? ' is-disabled' : ''}`}
            >
              <input
                type="checkbox"
                checked={showLagOnly}
                disabled={laggingCount === 0}
                onChange={(event) => setOnlyLag(event.target.checked)}
              />
              只看滞后
            </label>
          </div>
        )}
      </div>

      {nodeView === 'timeline' ? (
        <div
          role="tabpanel"
          id="detail-panel-timeline"
          aria-labelledby="detail-tab-timeline"
        >
          <ProjectTimeline nodes={nodes} onSelect={openTimelineNode} />
        </div>
      ) : (
        <div
          role="tabpanel"
          id="detail-panel-table"
          aria-labelledby="detail-tab-table"
        >
          {groups.length === 0 ? (
            <div className="state-box">
              <p className="state-title">
                {onlyMine && !showLagOnly ? '暂无我负责的节点' : '暂无节点'}
              </p>
            </div>
          ) : (
            <NodeTable
              groups={groups}
              phaseProgress={project.phase_progress}
              stopped={stopped}
              projectStatus={project.status}
              projectOwnerAccountId={project.owner_account_id ?? null}
              today={today}
              onEdit={openNodeEdit}
              canEditNode={member ? (node) => node.owner_account_id === user?.id : undefined}
              closedPhases={closedPhases}
              onTogglePhase={(phase) =>
                setClosedPhasesState((prev) => toggleClosedPhase(prev, projectId, phase))
              }
              focusedNodeNo={focusedNodeNo}
              projectId={project.id}
              accounts={accounts}
              staffOptions={staffOptions}
              member={member}
              user={user}
              onSaved={(node) => {
                setDetail((prev) =>
                  prev
                    ? {
                        ...prev,
                        nodes: prev.nodes.map((item) =>
                          item.node_no === node.node_no ? { ...item, ...node } : item,
                        ),
                      }
                    : prev,
                );
                setOpLogsTick(nextOperationLogsTick);
                onChanged?.();
              }}
              showToast={showToast}
            />
          )}
        </div>
      )}
      </div>

      <OperationLogSection
        total={opLogs?.total ?? 0}
        items={opLogs?.items ?? []}
        hasMore={opLogs?.has_more ?? false}
        open={opLogOpen}
        loading={opLogs === null && opLogsError === null}
        error={opLogsError}
        loadingMore={opLogsLoadingMore}
        moreError={opLogsMoreError}
        onToggle={() => setOpLogOpen((prev) => !prev)}
        onRetry={() => setOpLogsTick(nextOperationLogsTick)}
        onLoadMore={() => void loadMoreOperationLogs()}
      />

      {nodeEdit && (
        <NodeEditDialog
          node={nodeEdit.node}
          form={nodeEdit.form}
          error={nodeError}
          saving={nodeSaving}
          onChange={(form) => {
            setNodeError(null);
            setNodeEdit((prev) => (prev ? { ...prev, form } : prev));
          }}
          onCancel={closeNodeEdit}
          onSave={() => void handleNodeSave()}
          user={user}
          accounts={accounts}
          accountsError={accountsError}
          staffOptions={staffOptions}
          onRetryAccounts={onRetryAccounts}
          projectId={projectId}
          stopped={stopped}
          onAttachmentsChanged={refreshAfterAttachmentChange}
          onConfirmOpenChange={setAttachConfirmOpen}
        />
      )}

      {stopConfirmOpen && (
        <div
          className="overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="stop-title"
          onKeyDown={handleDialogKeyDown}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) cancelStopConfirm();
          }}
        >
          <div className="dialog dialog-sm dialog-centered">
            <div className="dlg-hd">
              <h2 id="stop-title">确认将项目改为「已终止」？</h2>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭确认弹窗"
                ref={closeRef}
                onClick={cancelStopConfirm}
                disabled={saving}
              >
                ×
              </button>
            </div>
            <div className="dlg-bd">
              <p className="stop-desc">
                「已终止」为终态：确认后该项目只读、不可再编辑，并记入一条状态变更记录。
              </p>
            </div>
            <div className="dlg-ft">
              <button
                type="button"
                className="btn"
                ref={cancelRef}
                onClick={cancelStopConfirm}
                disabled={saving}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-danger"
                ref={confirmRef}
                onClick={handleConfirmStop}
                disabled={saving}
              >
                {saving ? '保存中…' : '确认终止'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast !== null && <Toast message={toast} />}
    </div>
  );
}
