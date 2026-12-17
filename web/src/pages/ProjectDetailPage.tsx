import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ApiError, getProject, patchNode, patchNodeOwner, patchProject } from '../api/client';
import type {
  ApiErrorBody,
  NodePatch,
  NodeStatus,
  Phase,
  ProjectDetail,
  ProjectNode,
  ProjectPatch,
  ProjectRow,
  ProjectStatus,
} from '../api/types';
import DateField from '../components/DateField';
import './ProjectDetailPage.css';

export type ProjectFieldKey =
  | 'name'
  | 'owner'
  | 'status'
  | 'plan_start_date'
  | 'plan_finish_date'
  | 'actual_finish_date'
  | 'risk_note'
  | 'next_follow_up';

export type ProjectDraft = Record<ProjectFieldKey, string>;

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

export const TOAST_MS = 3200;

const PROJECT_FIELDS: { key: ProjectFieldKey; label: string }[] = [
  { key: 'name', label: '项目名称' },
  { key: 'owner', label: '项目负责人' },
  { key: 'status', label: '项目状态' },
  { key: 'plan_start_date', label: '计划开始日' },
  { key: 'plan_finish_date', label: '计划完成日' },
  { key: 'actual_finish_date', label: '实际完成日' },
  { key: 'risk_note', label: '风险备注' },
  { key: 'next_follow_up', label: '下次跟进' },
];

const ALL_PROJECT_FIELDS = PROJECT_FIELDS.map((field) => field.key);

export function editableProjectFields(status: ProjectStatus): ProjectFieldKey[] {
  return status === '停止' ? [] : [...ALL_PROJECT_FIELDS];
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
    status: project.status,
    plan_start_date: toDateInputValue(project.plan_start_date),
    plan_finish_date: toDateInputValue(project.plan_finish_date),
    actual_finish_date: toDateInputValue(project.actual_finish_date),
    risk_note: project.risk_note ?? '',
    next_follow_up: toDateInputValue(project.next_follow_up),
  };
}

function baseFieldValue(project: ProjectRow, field: ProjectFieldKey): string {
  if (field === 'name') return (project.name ?? '').trim();
  if (field === 'owner') {
    return normalizeOwnerInput(project.owner === '—' ? '' : project.owner);
  }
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
  return changedProjectFields(project, draft).length > 0;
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

export function buildProjectPatch(
  field: ProjectFieldKey,
  raw: string,
): { patch?: ProjectPatch; error?: string } {
  if (field === 'name') {
    const name = raw.trim();
    if (!name) return { error: '名称不能为空' };
    return { patch: { name } };
  }
  if (field === 'owner') return { patch: { owner: normalizeOwnerInput(raw) } };
  if (field === 'status') return { patch: { status: raw as ProjectStatus } };
  if (field === 'risk_note') return { patch: { risk_note: raw.trim() } };
  const dateLabel =
    field === 'plan_start_date'
      ? '计划开始日'
      : field === 'plan_finish_date'
        ? '计划完成日'
        : field === 'actual_finish_date'
          ? '实际完成日'
          : '下次跟进';
  const trimmed = raw.trim();
  if (trimmed && !isValidIsoDate(trimmed)) {
    return { error: `${dateLabel}格式应为 YYYY-MM-DD` };
  }
  const date = fromDateInputValue(raw);
  if (field === 'plan_start_date') return { patch: { plan_start_date: date } };
  if (field === 'plan_finish_date') return { patch: { plan_finish_date: date } };
  if (field === 'actual_finish_date') return { patch: { actual_finish_date: date } };
  return { patch: { next_follow_up: date } };
}

export function buildDraftPatch(
  project: ProjectRow,
  draft: ProjectDraft,
): { patch?: ProjectPatch; error?: string; empty?: boolean } {
  const changed = changedProjectFields(project, draft);
  if (changed.length === 0) return { empty: true };
  const patch: ProjectPatch = {};
  for (const field of changed) {
    const built = buildProjectPatch(field, draft[field] ?? '');
    if (built.error || !built.patch) return { error: built.error ?? '输入有误，请检查' };
    Object.assign(patch, built.patch);
  }
  return { patch };
}

export const NODE_PLAN_LABEL = '计划开始日';

export function nodePlanAriaLabel(nodeNo: number): string {
  return `节点 ${nodeNo} 计划开始日`;
}

export function nodePlanDisplay(node: ProjectNode): string {
  return displayText(node.plan_start_date);
}

export function buildNodePlanPatch(raw: string): { patch?: NodePatch; error?: string } {
  const trimmed = raw.trim();
  if (trimmed && !isValidIsoDate(trimmed)) {
    return { error: '计划开始日格式应为 YYYY-MM-DD' };
  }
  return { patch: { plan_start_date: fromDateInputValue(raw) } };
}

export function nodeProgressDisplay(
  node: Pick<ProjectNode, 'status' | 'node_progress'>,
): string {
  if (node.status === '已完成') return '100%';
  if (node.status === '不适用') return '—';
  return node.node_progress != null ? `${node.node_progress}%` : '—';
}

export function buildNodeProgressPatch(raw: string): { patch?: NodePatch; error?: string } {
  const trimmed = raw.trim();
  if (trimmed === '') return { patch: { node_progress: null } };
  if (!/^\d+$/.test(trimmed) || Number(trimmed) > 100) {
    return { error: '节点进度需为 0–100 的整数' };
  }
  return { patch: { node_progress: Number(trimmed) } };
}

export function NodeProgressCell({
  node,
  stopped,
  editing,
  inputValue,
  error,
  disabled,
  onStart,
  onChange,
  onBlur,
  onSaveKey,
  onCancelKey,
}: {
  node: ProjectNode;
  stopped: boolean;
  editing: boolean;
  inputValue: string;
  error?: string;
  disabled: boolean;
  onStart: () => void;
  onChange: (value: string) => void;
  onBlur: () => void;
  onSaveKey: () => void;
  onCancelKey: () => void;
}) {
  const display = nodeProgressDisplay(node);
  const readonly = stopped || node.status === '已完成' || node.status === '不适用';
  return (
    <td className="n-progress-cell">
      {editing && !readonly ? (
        <input
          className="n-owner-input"
          type="text"
          inputMode="numeric"
          aria-label={`节点 ${node.node_no} 节点进度%`}
          value={inputValue}
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              onSaveKey();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              onCancelKey();
            }
          }}
        />
      ) : readonly ? (
        <span className={display === '—' ? 'muted' : 'n-date'}>{display}</span>
      ) : (
        <button
          type="button"
          className="n-owner is-edit"
          aria-label={`节点 ${node.node_no} 节点进度%`}
          disabled={disabled}
          onClick={onStart}
        >
          <span className="n-owner-v">{display}</span>
        </button>
      )}
      {error && (
        <span className="node-error" role="alert">
          {error}
        </span>
      )}
    </td>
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
    if (err.status === 409 || code === 'project_stopped') return '项目已停止，不能再修改';
    if (code === 'confirm_required') return '请再次确认是否停止项目';
    if (err.status === 404) return '项目不存在';
    if (err.status === 401) return '登录已失效，请重新登录';
    if (err.status === 422) {
      const messages = readableMessages(err.body);
      return messages.length > 0 ? `输入有误：${messages.join('；')}` : '输入有误，请检查';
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

function nodeOwnerDisplay(node: ProjectNode): string {
  return displayText(node.owner_name);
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

export default function ProjectDetailPage({
  projectId,
  onBack,
  backLabel,
}: {
  projectId: number;
  onBack: () => void;
  backLabel?: string;
}) {
  const backText = backLabel ?? '‹ 返回项目总表';
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [draft, setDraft] = useState<ProjectDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [stopConfirmOpen, setStopConfirmOpen] = useState(false);

  const [nodeEditingNo, setNodeEditingNo] = useState<number | null>(null);
  const [nodeEditValue, setNodeEditValue] = useState('');
  const [nodeSaving, setNodeSaving] = useState<number | null>(null);
  const [nodeErrors, setNodeErrors] = useState<Record<number, string>>({});
  const nodeSettleRef = useRef(false);

  const [nodePlanEditingNo, setNodePlanEditingNo] = useState<number | null>(null);
  const [nodePlanValue, setNodePlanValue] = useState('');
  const [nodePlanSaving, setNodePlanSaving] = useState<number | null>(null);
  const [nodePlanErrors, setNodePlanErrors] = useState<Record<number, string>>({});
  const nodePlanSettleRef = useRef(false);

  const [nodeProgressEditingNo, setNodeProgressEditingNo] = useState<number | null>(null);
  const [nodeProgressValue, setNodeProgressValue] = useState('');
  const [nodeProgressSaving, setNodeProgressSaving] = useState<number | null>(null);
  const [nodeProgressErrors, setNodeProgressErrors] = useState<Record<number, string>>({});
  const nodeProgressSettleRef = useRef(false);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const closeRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  function showToast(message: string) {
    setToast(message);
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), TOAST_MS);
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
    setDraft(null);
    setSaving(false);
    setStopConfirmOpen(false);
    setNodeEditingNo(null);
    setNodeEditValue('');
    setNodeSaving(null);
    setNodeErrors({});
    setNodePlanEditingNo(null);
    setNodePlanValue('');
    setNodePlanSaving(null);
    setNodePlanErrors({});
    getProject(projectId)
      .then((data) => {
        if (cancelled) return;
        setDetail(data);
        setDraft(draftFromProject(data.project));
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
    if (!stopConfirmOpen) return;
    cancelRef.current?.focus();
  }, [stopConfirmOpen]);

  useEffect(() => {
    if (!detail) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (stopConfirmOpen) {
        event.preventDefault();
        if (!saving) cancelStopConfirm();
        return;
      }
      if (saving) return;
      setStopConfirmOpen(false);
      setDraft(draftFromProject(detail.project));
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [detail, stopConfirmOpen, saving]);

  function updateDraftField(field: ProjectFieldKey, value: string) {
    setDraft((prev) => {
      if (!prev) return prev;
      return { ...prev, [field]: value };
    });
  }

  function resetDraft() {
    if (!detail || saving) return;
    setDraft(draftFromProject(detail.project));
  }

  async function submitPatch(patch: ProjectPatch, confirmStop: boolean) {
    if (!detail || saving) return;
    const wasStopped = detail.project.status === '停止';
    setSaving(true);
    try {
      const updated = await patchProject(
        projectId,
        patch,
        confirmStop ? { confirm: true } : undefined,
      );
      setDetail(updated);
      setDraft(draftFromProject(updated.project));
      setStopConfirmOpen(false);
      setNodeEditingNo(null);
      setNodeEditValue('');
      setNodeErrors({});
      setNodePlanEditingNo(null);
      setNodePlanValue('');
      setNodePlanErrors({});
      setNodeProgressEditingNo(null);
      setNodeProgressValue('');
      setNodeProgressErrors({});
      showToast(!wasStopped && updated.project.status === '停止' ? '已停止，状态变更已记录' : '已保存');
    } catch (err: unknown) {
      if (isConfirmRequired(err)) {
        setStopConfirmOpen(true);
      } else {
        setStopConfirmOpen(false);
        showToast(friendlyDetailError(err));
      }
    } finally {
      setSaving(false);
    }
  }

  function handleSave() {
    if (!detail || !draft || saving) return;
    const built = buildDraftPatch(detail.project, draft);
    if (built.error) {
      showToast(built.error);
      return;
    }
    if (!built.patch) {
      showToast('没有修改需要保存');
      return;
    }
    if (!needsStopConfirm(detail.project.status) && draft.status === '停止' && detail.project.status !== '停止') {
      setStopConfirmOpen(true);
      return;
    }
    void submitPatch(built.patch, false);
  }

  function handleConfirmStop() {
    if (!detail || !draft || saving) return;
    const built = buildDraftPatch(detail.project, draft);
    if (built.error || !built.patch) {
      setStopConfirmOpen(false);
      if (built.error) showToast(built.error);
      return;
    }
    void submitPatch(built.patch, true);
  }

  function cancelStopConfirm() {
    if (saving) return;
    setStopConfirmOpen(false);
    setDraft((prev) =>
      prev && detail ? { ...prev, status: detail.project.status } : prev,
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

  function startNodeEdit(node: ProjectNode) {
    if (nodeSaving !== null || saving) return;
    nodeSettleRef.current = false;
    setNodePlanEditingNo(null);
    setNodePlanValue('');
    setNodeProgressEditingNo(null);
    setNodeProgressValue('');
    setNodeEditingNo(node.node_no);
    setNodeEditValue(node.owner_name === '—' ? '' : (node.owner_name ?? ''));
    setNodeErrors((prev) => {
      if (!(node.node_no in prev)) return prev;
      const next = { ...prev };
      delete next[node.node_no];
      return next;
    });
  }

  function cancelNodeEdit(nodeNo: number) {
    nodeSettleRef.current = true;
    setNodeEditingNo((prev) => (prev === nodeNo ? null : prev));
    setNodeEditValue('');
    setNodeErrors((prev) => {
      if (!(nodeNo in prev)) return prev;
      const next = { ...prev };
      delete next[nodeNo];
      return next;
    });
  }

  async function saveNodeOwner(node: ProjectNode) {
    if (nodeSettleRef.current || nodeSaving !== null) return;
    if (!detail || detail.project.status === '停止' || saving) return;
    const nodeNo = node.node_no;
    const next = normalizeOwnerInput(nodeEditValue);
    const previous = normalizeOwnerInput(node.owner_name === '—' ? '' : node.owner_name);
    if (next === previous) {
      cancelNodeEdit(nodeNo);
      return;
    }
    nodeSettleRef.current = true;
    setNodeSaving(nodeNo);
    setNodeErrors((prev) => {
      if (!(nodeNo in prev)) return prev;
      const copy = { ...prev };
      delete copy[nodeNo];
      return copy;
    });
    try {
      const updated = await patchNodeOwner(projectId, nodeNo, next);
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              nodes: prev.nodes.map((item) =>
                item.node_no === updated.node_no ? updated : item,
              ),
            }
          : prev,
      );
      setNodeEditingNo(null);
      setNodeEditValue('');
      showToast('已保存');
    } catch (err: unknown) {
      setNodeEditingNo(null);
      setNodeEditValue('');
      setNodeErrors((prev) => ({ ...prev, [nodeNo]: friendlyDetailError(err) }));
    } finally {
      setNodeSaving(null);
    }
  }

  function startNodePlanEdit(node: ProjectNode) {
    if (nodePlanSaving !== null || saving) return;
    nodePlanSettleRef.current = false;
    setNodeEditingNo(null);
    setNodeEditValue('');
    setNodeProgressEditingNo(null);
    setNodeProgressValue('');
    setNodePlanEditingNo(node.node_no);
    setNodePlanValue(toDateInputValue(node.plan_start_date));
    setNodePlanErrors((prev) => {
      if (!(node.node_no in prev)) return prev;
      const next = { ...prev };
      delete next[node.node_no];
      return next;
    });
  }

  function cancelNodePlanEdit(nodeNo: number) {
    nodePlanSettleRef.current = true;
    setNodePlanEditingNo((prev) => (prev === nodeNo ? null : prev));
    setNodePlanValue('');
    setNodePlanErrors((prev) => {
      if (!(nodeNo in prev)) return prev;
      const next = { ...prev };
      delete next[nodeNo];
      return next;
    });
  }

  async function saveNodePlan(node: ProjectNode) {
    if (nodePlanSettleRef.current || nodePlanSaving !== null) return;
    if (!detail || detail.project.status === '停止' || saving) return;
    const nodeNo = node.node_no;
    const built = buildNodePlanPatch(nodePlanValue);
    if (built.error || !built.patch) {
      setNodePlanErrors((prev) => ({ ...prev, [nodeNo]: built.error ?? '输入有误，请检查' }));
      return;
    }
    const next = built.patch.plan_start_date ?? null;
    const previous = toDateInputValue(node.plan_start_date) || null;
    if (next === previous) {
      cancelNodePlanEdit(nodeNo);
      return;
    }
    nodePlanSettleRef.current = true;
    setNodePlanSaving(nodeNo);
    setNodePlanErrors((prev) => {
      if (!(nodeNo in prev)) return prev;
      const copy = { ...prev };
      delete copy[nodeNo];
      return copy;
    });
    try {
      const updated = await patchNode(projectId, nodeNo, built.patch);
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              nodes: prev.nodes.map((item) =>
                item.node_no === updated.node_no ? updated : item,
              ),
            }
          : prev,
      );
      setNodePlanEditingNo(null);
      setNodePlanValue('');
      showToast('已保存');
    } catch (err: unknown) {
      setNodePlanEditingNo(null);
      setNodePlanValue('');
      setNodePlanErrors((prev) => ({ ...prev, [nodeNo]: friendlyDetailError(err) }));
    } finally {
      setNodePlanSaving(null);
    }
  }

  function startNodeProgressEdit(node: ProjectNode) {
    if (nodeProgressSaving !== null || saving) return;
    nodeProgressSettleRef.current = false;
    setNodeEditingNo(null);
    setNodeEditValue('');
    setNodePlanEditingNo(null);
    setNodePlanValue('');
    setNodeProgressEditingNo(node.node_no);
    setNodeProgressValue(node.node_progress != null ? String(node.node_progress) : '');
    setNodeProgressErrors((prev) => {
      if (!(node.node_no in prev)) return prev;
      const next = { ...prev };
      delete next[node.node_no];
      return next;
    });
  }

  function cancelNodeProgressEdit(nodeNo: number) {
    nodeProgressSettleRef.current = true;
    setNodeProgressEditingNo((prev) => (prev === nodeNo ? null : prev));
    setNodeProgressValue('');
    setNodeProgressErrors((prev) => {
      if (!(nodeNo in prev)) return prev;
      const next = { ...prev };
      delete next[nodeNo];
      return next;
    });
  }

  async function saveNodeProgress(node: ProjectNode) {
    if (nodeProgressSettleRef.current || nodeProgressSaving !== null) return;
    if (!detail || detail.project.status === '停止' || saving) return;
    const nodeNo = node.node_no;
    const built = buildNodeProgressPatch(nodeProgressValue);
    if (built.error || !built.patch) {
      setNodeProgressErrors((prev) => ({ ...prev, [nodeNo]: built.error ?? '输入有误，请检查' }));
      return;
    }
    const next = built.patch.node_progress ?? null;
    const previous = node.node_progress ?? null;
    if (next === previous) {
      cancelNodeProgressEdit(nodeNo);
      return;
    }
    nodeProgressSettleRef.current = true;
    setNodeProgressSaving(nodeNo);
    setNodeProgressErrors((prev) => {
      if (!(nodeNo in prev)) return prev;
      const copy = { ...prev };
      delete copy[nodeNo];
      return copy;
    });
    try {
      const updated = await patchNode(projectId, nodeNo, built.patch);
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              nodes: prev.nodes.map((item) =>
                item.node_no === updated.node_no ? updated : item,
              ),
            }
          : prev,
      );
      setNodeProgressEditingNo(null);
      setNodeProgressValue('');
      showToast('已保存');
    } catch (err: unknown) {
      nodeProgressSettleRef.current = false;
      setNodeProgressErrors((prev) => ({ ...prev, [nodeNo]: friendlyDetailError(err) }));
    } finally {
      setNodeProgressSaving(null);
    }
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
  const dirty = !stopped && draftDiffers(project, currentDraft);
  const groups = groupNodesByPhase(nodes);
  const today = shanghaiToday();

  return (
    <div className="project-detail view">
      <div className="d-top">
        <button type="button" className="back-btn" onClick={onBack}>
          {backText}
        </button>
      </div>

      <div className="page-head d-head">
        <div className="ph-left d-title-wrap">
          <h1 className="page-title d-code">{project.project_no}</h1>
          <span className="d-name-title" title={project.name}>
            {project.name}
          </span>
          <span className={`badge ${STATUS_CLASS[project.status] ?? 'st-stop'}`}>
            {project.status}
          </span>
        </div>
        <div className="ph-right">
          {dirty && <span className="dirty-hint">有未保存修改</span>}
          <button
            type="button"
            className="btn"
            onClick={resetDraft}
            disabled={stopped || !dirty || saving}
          >
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleSave}
            disabled={stopped || saving}
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>

      {stopped && (
        <div className="stop-banner">
          <span>项目已停止，不可编辑</span>
        </div>
      )}

      <div className="fields-grid" aria-label="项目字段">
        {stopped ? (
          <>
            <div className="fld">
              <span className="fld-k">项目编号</span>
              <div className="ro">{displayText(project.project_no)}</div>
            </div>
            <div className="fld">
              <span className="fld-k">型号</span>
              <div className="ro">{displayText(project.model)}</div>
            </div>
            <div className="fld span2">
              <span className="fld-k">项目名称</span>
              <div className="ro" title={project.name}>
                {displayText(project.name)}
              </div>
            </div>
            <div className="fld">
              <span className="fld-k">项目负责人</span>
              <div className="ro">{displayText(project.owner)}</div>
            </div>
            <div className="fld">
              <span className="fld-k">项目状态</span>
              <div className="ro">
                <span className={`badge ${STATUS_CLASS[project.status] ?? 'st-stop'}`}>
                  {project.status}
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
              <span className="fld-k">实际完成日</span>
              <div className="ro">{displayText(project.actual_finish_date)}</div>
            </div>
            <div className="fld span3">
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
        ) : (
          <>
            <div className="fld">
              <span className="fld-k">项目编号</span>
              <div className="ro">{displayText(project.project_no)}</div>
            </div>
            <div className="fld">
              <span className="fld-k">型号</span>
              <div className="ro">{displayText(project.model)}</div>
            </div>
            <div className="fld span2">
              <label htmlFor="d-name">项目名称</label>
              <input
                id="d-name"
                type="text"
                maxLength={60}
                value={currentDraft.name}
                disabled={saving}
                onChange={(event) => updateDraftField('name', event.target.value)}
              />
            </div>
            <div className="fld">
              <label htmlFor="d-owner">项目负责人</label>
              <input
                id="d-owner"
                type="text"
                maxLength={20}
                value={currentDraft.owner}
                disabled={saving}
                onChange={(event) => updateDraftField('owner', event.target.value)}
              />
            </div>
            <div className="fld">
              <label htmlFor="d-status">项目状态</label>
              <select
                id="d-status"
                value={currentDraft.status}
                disabled={saving}
                onChange={(event) => updateDraftField('status', event.target.value)}
              >
                {PROJECT_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </div>
            <div className="fld">
              <label htmlFor="d-plan-start">{NODE_PLAN_LABEL}</label>
              <DateField
                id="d-plan-start"
                value={currentDraft.plan_start_date}
                disabled={saving}
                onChange={(value) => updateDraftField('plan_start_date', value)}
              />
            </div>
            <div className="fld">
              <label htmlFor="d-plan">计划完成日</label>
              <DateField
                id="d-plan"
                value={currentDraft.plan_finish_date}
                disabled={saving}
                onChange={(value) => updateDraftField('plan_finish_date', value)}
              />
            </div>
            <div className="fld">
              <label htmlFor="d-actual">实际完成日</label>
              <DateField
                id="d-actual"
                value={currentDraft.actual_finish_date}
                disabled={saving}
                onChange={(value) => updateDraftField('actual_finish_date', value)}
              />
            </div>
            <div className="fld span3">
              <label htmlFor="d-risk">风险备注</label>
              <input
                id="d-risk"
                type="text"
                maxLength={120}
                value={currentDraft.risk_note}
                disabled={saving}
                onChange={(event) => updateDraftField('risk_note', event.target.value)}
              />
            </div>
            <div className="fld">
              <label htmlFor="d-follow">下次跟进</label>
              <DateField
                id="d-follow"
                value={currentDraft.next_follow_up}
                disabled={saving}
                onChange={(value) => updateDraftField('next_follow_up', value)}
              />
            </div>
          </>
        )}
      </div>

      <div className="auto-strip" aria-label="自动口径">
        <div className="auto-item">
          <span className="auto-k">当前阶段</span>
          <span className="auto-v">{project.current_stage}</span>
        </div>
        <div className="auto-item">
          <span className="auto-k">进度</span>
          <span className="auto-v">
            {project.progress_pct === null ? '—' : `${project.progress_pct}%`}
          </span>
        </div>
        <div className="auto-item">
          <span className="auto-k">滞后节点数</span>
          <span className={project.lagging_nodes > 0 ? 'auto-v is-lag' : 'auto-v'}>
            {project.lagging_nodes}
          </span>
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
              <div className="auto-seg" key={phase}>
                <div className="seg-top">
                  <span className="seg-name">{phase}</span>
                  <span className="seg-bar">
                    <i className={full ? 'is-full' : undefined} style={{ width: `${pct}%` }} />
                  </span>
                </div>
                <span className="seg-num">
                  {progress.completed}／{progress.applicable}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="log-strip">
        <span className="log-k">状态变更记录</span>
        <ul id="log-list">
          {statusLogs.length === 0 ? (
            <li className="log-empty">暂无状态变更记录</li>
          ) : (
            statusLogs.map((log) => (
              <li key={log.id}>
                <span className="log-t">{formatLogTime(log.created_at)}</span>{' '}
                <span className="log-from">{log.old_status}</span>
                <span className="log-arrow"> → </span>
                <span className="log-to">{log.new_status}</span>{' '}
                <span className="log-by">· {log.operator}</span>
              </li>
            ))
          )}
        </ul>
      </div>

      <div className="nodes-head">
        <h2 className="sec-title">28 节点明细</h2>
      </div>

      <div>
        {groups.map((group) => {
          const progress = project.phase_progress[group.phase] ?? {
            completed: 0,
            applicable: 0,
          };
          return (
            <section className="node-group" key={group.phase} aria-label={`${group.phase}节点组`}>
              <div className="ng-head">
                <span className="ng-name">{group.phase}</span>
                <span className="ng-meta">{PHASE_SPAN[group.phase]}</span>
                <span className="ng-count">
                  已完成 {progress.completed}／{progress.applicable}
                </span>
              </div>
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
                    <th>实际完成日</th>
                  </tr>
                </thead>
                <tbody>
                  {group.nodes.map((node) => {
                    const isEditingNode = nodeEditingNo === node.node_no;
                    const isEditingPlan = nodePlanEditingNo === node.node_no;
                    const isEditingProgress = nodeProgressEditingNo === node.node_no;
                    const nodeProgressError = nodeProgressErrors[node.node_no];
                    const ownerDisplay = nodeOwnerDisplay(node);
                    const nodeError = nodeErrors[node.node_no];
                    const nodePlanError = nodePlanErrors[node.node_no];
                    const planStartDisplay = nodePlanDisplay(node);
                    const overdue = isNodeOverdue(node, today);
                    return (
                      <tr className="node-row" key={node.node_no}>
                        <td className="n-seq">{node.node_no}</td>
                        <td className="n-name" title={node.name}>
                          {node.name}
                        </td>
                        <td className="n-owner-cell">
                          {isEditingNode ? (
                            <input
                              className="n-owner-input"
                              type="text"
                              aria-label={`节点 ${node.node_no} 节点负责人`}
                              value={nodeEditValue}
                              maxLength={64}
                              autoFocus
                              onFocus={(event) => event.currentTarget.select()}
                              onChange={(event) => setNodeEditValue(event.target.value)}
                              onBlur={() => void saveNodeOwner(node)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  void saveNodeOwner(node);
                                } else if (event.key === 'Escape') {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  cancelNodeEdit(node.node_no);
                                }
                              }}
                            />
                          ) : stopped ? (
                            <span className="n-owner" title={ownerDisplay}>
                              <span className="n-owner-v">{ownerDisplay}</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="n-owner is-edit"
                              title={ownerDisplay}
                              disabled={nodeSaving !== null}
                              onClick={() => startNodeEdit(node)}
                            >
                              <span className="n-owner-v">{ownerDisplay}</span>
                            </button>
                          )}
                          {nodeError && (
                            <span className="node-error" role="alert">
                              {nodeError}
                            </span>
                          )}
                        </td>
                        <NodeProgressCell
                          node={node}
                          stopped={stopped}
                          editing={isEditingProgress}
                          inputValue={nodeProgressValue}
                          error={nodeProgressError}
                          disabled={
                            nodeProgressSaving !== null ||
                            nodeSaving !== null ||
                            nodePlanSaving !== null
                          }
                          onStart={() => startNodeProgressEdit(node)}
                          onChange={setNodeProgressValue}
                          onBlur={() => void saveNodeProgress(node)}
                          onSaveKey={() => void saveNodeProgress(node)}
                          onCancelKey={() => cancelNodeProgressEdit(node.node_no)}
                        />
                        <td className="n-status">
                          <span className={`nbadge ${NODE_CLASS[node.status] ?? 'nd-idle'}`}>
                            {node.status}
                          </span>
                        </td>
                        <td className="n-plan-start-cell">
                          {isEditingPlan ? (
                            <DateField
                              className="n-owner-input"
                              ariaLabel={nodePlanAriaLabel(node.node_no)}
                              value={nodePlanValue}
                              autoFocus
                              onChange={setNodePlanValue}
                              onBlur={() => void saveNodePlan(node)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  void saveNodePlan(node);
                                } else if (event.key === 'Escape') {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  cancelNodePlanEdit(node.node_no);
                                }
                              }}
                            />
                          ) : stopped ? (
                            <span className={node.plan_start_date ? 'n-date' : 'muted'}>
                              {planStartDisplay}
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="n-owner is-edit"
                              title={planStartDisplay}
                              aria-label={nodePlanAriaLabel(node.node_no)}
                              disabled={nodePlanSaving !== null || nodeSaving !== null}
                              onClick={() => startNodePlanEdit(node)}
                            >
                              <span className="n-owner-v">{planStartDisplay}</span>
                            </button>
                          )}
                          {nodePlanError && (
                            <span className="node-error" role="alert">
                              {nodePlanError}
                            </span>
                          )}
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
                          {node.actual_date ? (
                            <span className="n-date">{node.actual_date}</span>
                          ) : (
                            <span className="muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          );
        })}
      </div>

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
          <div className="dialog dialog-sm">
            <div className="dlg-hd">
              <h2 id="stop-title">确认将项目改为「停止」？</h2>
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
                「停止」为终态：确认后该项目其余字段不可再编辑，且会记入一条状态变更记录。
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
                {saving ? '保存中…' : '确认停止'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast !== null && (
        <div id="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
