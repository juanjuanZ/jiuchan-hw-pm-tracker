import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import {
  attachmentDownloadUrl,
  attachmentErrorMessage,
  deleteNodeAttachment,
  patchNode,
  previewDing,
  uploadNodeAttachment,
} from '../api/client';
import { OWNER_ROLES } from '../api/types';
import type {
  Account,
  AuthUser,
  DingPreviewItem,
  NodeAttachment,
  NodePatch,
  NodeStatus,
  Phase,
  ProjectNode,
  StaffOption,
} from '../api/types';
import Collapse from '../components/Collapse';
import DingDialog, { cooldownTip } from '../components/DingDialog';
import { parseDateText } from '../components/DateField';
import InlineDateRange from '../components/InlineDateRange';
import OwnerCombo from '../components/OwnerCombo';
import { placePop, portalToBody } from '../components/popPosition';
import {
  ATTACHMENT_EXTENSIONS,
  attachmentCountError,
  attachmentSizeError,
  attachmentTypeError,
  dateFormatError,
  materialUrlError,
} from '../components/formValidation';
import { reviewerAccountLabel } from '../components/OwnerPicker';
import {
  NODE_DATE_API,
  NODE_DATE_FIELDS,
  nodeDatePairError,
  nodeDatePairErrorFor,
  nodeOwnerClearFields,
  nodeOwnerPickFields,
  nodeProgressCheck,
  nodeSaveErrorMessage,
  nodeStatusPatch,
  type NodeDateField,
  type NodeDates,
} from '../components/nodeValidation';
export { nodeDatePairError, nodeProgressCheck };

const NODE_STATUSES: NodeStatus[] = ['未开始', '进行中', '已完成', '不适用'];
const NODE_CLASS: Record<NodeStatus, string> = {
  已完成: 'nd-done',
  进行中: 'nd-run',
  未开始: 'nd-idle',
  不适用: 'nd-na',
};
const PHASE_SPAN: Record<Phase, string> = { 立项: '#1–3', EVT: '#4–20', DVT: '#21–28' };
const NODE_FIELD_LABELS = {
  owner: '节点负责人',
  role: '岗位',
  status: '节点状态',
  progress: '节点进度%',
  planStart: '计划开始日',
  planEnd: '计划完成日',
  actualStart: '实际开始日期',
  actualEnd: '实际完成日',
  reviewer: '审核人',
  material_url: '输出资料链接',
} as const;

type NodeField = keyof typeof NODE_FIELD_LABELS;
type CellField = 'owner' | 'status' | 'progress' | NodeDateField | 'reviewer' | 'material_url';

type DatePair = 'plan' | 'actual';
const NODE_DATE_PAIR: Record<NodeDateField, DatePair> = {
  planStart: 'plan',
  planEnd: 'plan',
  actualStart: 'actual',
  actualEnd: 'actual',
};
const NODE_DATE_PAIR_FIELDS: Record<DatePair, [NodeDateField, NodeDateField]> = {
  plan: ['planStart', 'planEnd'],
  actual: ['actualStart', 'actualEnd'],
};
function datePairOf(field: NodeField): DatePair | null {
  return field in NODE_DATE_PAIR ? NODE_DATE_PAIR[field as NodeDateField] : null;
}

export const NODE_INLINE_FIELD_LABELS = NODE_FIELD_LABELS;

export function reviewerDisplayText(
  node: Pick<ProjectNode, 'reviewer_account_id' | 'reviewer_name'>,
  accounts: Account[] = [],
): string {
  if (node.reviewer_account_id != null) {
    const account = accounts.find((item) => item.id === node.reviewer_account_id);
    if (account) return reviewerAccountLabel(account, accounts);
  }
  return (node.reviewer_name ?? '').trim();
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function nodeDomId(projectId: number, nodeNo: number): string {
  return `p${projectId}-n${nodeNo}`;
}

function cellFieldFor(field: NodeField): CellField {
  return field === 'role' ? 'owner' : (field as CellField);
}

export function nodeProgressText(node: ProjectNode): string {
  if (node.status === '不适用') return '—';
  if (node.status === '已完成') return '100%';
  if (node.node_progress === null || node.node_progress === undefined) return '—';
  return `${node.node_progress}%`;
}

export function nodePatchErrorMessage(err: unknown, currentInput = ''): string {
  return nodeSaveErrorMessage(err, currentInput);
}

function nodeProgressInput(node: ProjectNode): string {
  return node.node_progress === null || node.node_progress === undefined
    ? ''
    : String(node.node_progress);
}

function PencilIcon() {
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
    >
      <path d="M11.5 2.5l2 2L5 13H3v-2l8.5-8.5z" />
    </svg>
  );
}

export type ProjectNodeTableProps = {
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
};

type InlineState = {
  nodeId: string;
  nodeNo: number;
  field: NodeField;
  active: number;
};

export default function ProjectNodeTable({
  groups,
  phaseProgress,
  stopped,
  projectStatus,
  projectOwnerAccountId,
  onEdit,
  canEditNode,
  closedPhases = [],
  onTogglePhase,
  focusedNodeNo = null,
  projectId,
  accounts = [],
  staffOptions = [],
  member,
  user = null,
  ownAccountId,
  currentUserId,
  onSaved,
  showToast,
}: ProjectNodeTableProps) {
  const pid = projectId ?? 0;
  const isMember = member ?? user?.role === 'member';
  const ownId = currentUserId ?? ownAccountId ?? user?.id ?? null;
  const [overrides, setOverrides] = useState<Record<number, ProjectNode>>({});
  const [attachState, setAttachState] = useState<
    Record<
      number,
      {
        baseGroups: ProjectNodeTableProps['groups'];
        sourceKey: string;
        list: NodeAttachment[];
      }
    >
  >({});
  const [attachBusyNode, setAttachBusyNode] = useState<number | null>(null);
  const [attachErrors, setAttachErrors] = useState<Record<number, string>>({});
  const [attachConfirm, setAttachConfirm] = useState<string | null>(null);
  const attachInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const attachConfirmRef = useRef<HTMLButtonElement | null>(null);
  const attachBusyRef = useRef(false);
  const [inline, setInline] = useState<InlineState | null>(null);
  const inlineRef = useRef<InlineState | null>(null);
  inlineRef.current = inline;
  const [dateDraft, setDateDraft] = useState<{ start: string; end: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [progressText, setProgressText] = useState('');
  const [materialText, setMaterialText] = useState('');
  const [ownerDraft, setOwnerDraft] = useState<string | null>(null);
  const [ownerNonce, setOwnerNonce] = useState(0);
  const [reviewerDraft, setReviewerDraft] = useState<string | null>(null);
  const [reviewerNonce, setReviewerNonce] = useState(0);
  const templateRoles = useRef<Record<number, string>>({});
  const cellRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const errRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const popRef = useRef<HTMLDivElement>(null);
  const progressInputRef = useRef<HTMLInputElement>(null);
  const materialInputRef = useRef<HTMLInputElement>(null);
  const progressDoneRef = useRef(false);
  const materialDoneRef = useRef(false);
  const dateDraftRef = useRef({ start: '', end: '' });
  const pendingRef = useRef<Set<string>>(new Set());

  const allNodes = groups.flatMap((group) => group.nodes);
  const [dingMap, setDingMap] = useState<Record<number, DingPreviewItem>>({});
  const [dingDialog, setDingDialog] = useState<DingPreviewItem | null>(null);
  const [dingTick, setDingTick] = useState(0);
  const projectRunnable =
    !stopped &&
    (projectStatus === undefined ||
      projectStatus === '进行中' ||
      projectStatus === '暂停中');
  const dingDep = `${pid}|${user?.id ?? ''}|${projectStatus ?? ''}|${
    projectOwnerAccountId ?? ''
  }|${stopped ? 1 : 0}|${allNodes
    .map((n) => `${n.node_no}:${n.owner_account_id ?? ''}:${n.status}:${n.plan_date ?? ''}`)
    .join(',')}`;
  useEffect(() => {
    if (!pid || !user || allNodes.length === 0) {
      setDingMap({});
      return;
    }
    let cancelled = false;
    setDingMap({});
    previewDing(allNodes.map((n) => ({ project_id: pid, node_no: n.node_no })))
      .then((res) => {
        if (cancelled) return;
        const next: Record<number, DingPreviewItem> = {};
        for (const item of res.items) next[item.node_no] = item;
        setDingMap(next);
      })
      .catch(() => {
        if (!cancelled) setDingMap({});
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dingDep, dingTick]);
  const currentOf = (nodeNo: number, fallback?: ProjectNode): ProjectNode => {
    if (overrides[nodeNo]) return { ...(fallback ?? {} as ProjectNode), ...overrides[nodeNo] };
    if (fallback) return fallback;
    return allNodes.find((n) => n.node_no === nodeNo) as ProjectNode;
  };

  function templateRole(node: ProjectNode): string {
    if (!(node.node_no in templateRoles.current)) {
      templateRoles.current[node.node_no] = node.owner_role || '产品经理';
    }
    return templateRoles.current[node.node_no];
  }

  function canManageAttachments(node: ProjectNode): boolean {
    return (
      !stopped &&
      (user?.role === 'admin' ||
        (user?.role === 'member' &&
          node.owner_account_id != null &&
          node.owner_account_id === user.id))
    );
  }

  function attachmentKey(list: NodeAttachment[]): string {
    return list.map((item) => item.id).join(',');
  }

  // 本地附件覆盖只服务 props 尚未追上的窗口：父级一旦传入新 groups（或 id 序列变化）即以 props 为准，
  // 旧条目经 effect 清理，避免 props 回到旧键时复活已删附件。
  function effectiveAttachments(node: ProjectNode): NodeAttachment[] {
    const propsList = node.attachments ?? [];
    const local = attachState[node.node_no];
    if (
      local &&
      local.baseGroups === groups &&
      local.sourceKey === attachmentKey(propsList)
    ) {
      return local.list;
    }
    return propsList;
  }

  function writeAttachments(node: ProjectNode, next: NodeAttachment[]) {
    setAttachState((prev) => ({
      ...prev,
      [node.node_no]: {
        baseGroups: groups,
        sourceKey: attachmentKey(node.attachments ?? []),
        list: next,
      },
    }));
  }

  function applyAttachments(node: ProjectNode, next: NodeAttachment[]) {
    writeAttachments(node, next);
    onSaved?.({ ...currentOf(node.node_no, node), attachments: next });
  }

  function confirmAttachmentExists(key: string | null): boolean {
    if (key === null) return false;
    const [nodeNoText, attIdText] = key.split(':');
    const propNode = allNodes.find((n) => n.node_no === Number(nodeNoText));
    if (!propNode) return false;
    return effectiveAttachments(propNode).some(
      (item) => item.id === Number(attIdText),
    );
  }

  function setAttachError(nodeNo: number, message: string) {
    setAttachErrors((prev) => {
      if (!message) {
        if (!(nodeNo in prev)) return prev;
        const next = { ...prev };
        delete next[nodeNo];
        return next;
      }
      return { ...prev, [nodeNo]: message };
    });
  }

  async function handleFilesPicked(
    node: ProjectNode,
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (projectId == null || !canManageAttachments(node) || attachBusyRef.current) return;
    if (files.length === 0) return;
    attachBusyRef.current = true;
    setAttachBusyNode(node.node_no);
    setAttachError(node.node_no, '');
    const messages: string[] = [];
    let current = effectiveAttachments(node);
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
        setAttachState((prev) => ({
          ...prev,
          [node.node_no]: {
            baseGroups: groups,
            sourceKey: attachmentKey(node.attachments ?? []),
            list: current,
          },
        }));
        changed = true;
      } catch (err: unknown) {
        messages.push(attachmentErrorMessage(err));
      }
    }
    attachBusyRef.current = false;
    setAttachBusyNode(null);
    if (messages.length > 0) setAttachError(node.node_no, messages.join('；'));
    if (changed) {
      onSaved?.({ ...currentOf(node.node_no, node), attachments: current });
      showToast?.('附件已上传');
    }
  }

  async function handleDeleteAttachment(node: ProjectNode, attachmentId: number) {
    if (projectId == null || !canManageAttachments(node) || attachBusyRef.current) return;
    attachBusyRef.current = true;
    setAttachBusyNode(node.node_no);
    setAttachError(node.node_no, '');
    try {
      await deleteNodeAttachment(projectId, node.node_no, attachmentId);
      const next = effectiveAttachments(node).filter((item) => item.id !== attachmentId);
      applyAttachments(node, next);
      setAttachConfirm(null);
      showToast?.('附件已删除');
    } catch (err: unknown) {
      setAttachError(node.node_no, attachmentErrorMessage(err));
      setAttachConfirm(null);
    } finally {
      attachBusyRef.current = false;
      setAttachBusyNode(null);
    }
  }

  function nodePerm(node: ProjectNode, field: NodeField): boolean {
    if (stopped) return false;
    if (field === 'reviewer') {
      return !isMember;
    }
    if (isMember) {
      const own = canEditNode
        ? canEditNode(node)
        : ownId !== null && node.owner_account_id === ownId;
      if (!own) return false;
      if (field === 'owner' || field === 'role') return false;
    }
    if (field === 'progress' && (node.status === '已完成' || node.status === '不适用')) {
      return false;
    }
    return true;
  }

  function clearNodeErr(nodeId: string, cellField: CellField) {
    const key = `${nodeId}:${cellField}`;
    setErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function setNodeErr(nodeId: string, cellField: CellField, message: string) {
    if (message) {
      setErrors((prev) => ({ ...prev, [`${nodeId}:${cellField}`]: message }));
    } else {
      clearNodeErr(nodeId, cellField);
    }
  }

  function focusTrigger(nodeId: string, field: NodeField) {
    const el = triggerRefs.current[`${nodeId}:${field}`];
    if (el && typeof el.focus === 'function') el.focus();
  }

  function closeInline(cancel: boolean) {
    const cur = inline;
    if (!cur) return;
    const pair = datePairOf(cur.field);
    if (pair) {
      for (const f of NODE_DATE_PAIR_FIELDS[pair]) clearNodeErr(cur.nodeId, f);
      setDateDraftValues({ start: '', end: '' });
    } else {
      clearNodeErr(cur.nodeId, cellFieldFor(cur.field));
    }
    setInline(null);
    if (cancel) focusTrigger(cur.nodeId, cur.field);
  }

  function closeInlineAfterSave(nodeId: string, field: NodeField) {
    const cur = inlineRef.current;
    const pair = datePairOf(field);
    if (
      !cur ||
      cur.nodeId !== nodeId ||
      (pair ? datePairOf(cur.field) !== pair : cur.field !== field)
    ) {
      return;
    }
    if (pair) {
      for (const f of NODE_DATE_PAIR_FIELDS[pair]) clearNodeErr(nodeId, f);
      setDateDraftValues({ start: '', end: '' });
    } else {
      clearNodeErr(nodeId, cellFieldFor(field));
    }
    setInline((prev) => {
      if (!prev || prev.nodeId !== nodeId) return prev;
      const match = pair ? datePairOf(prev.field) === pair : prev.field === field;
      return match ? null : prev;
    });
  }

  function setDateDraftValues(next: { start: string; end: string }) {
    dateDraftRef.current = next;
    setDateDraft(next);
  }

  function updateDateDraft(
    which: 'start' | 'end',
    value: string,
    nodeId: string,
    cellField: NodeDateField,
  ) {
    setDateDraftValues({ ...dateDraftRef.current, [which]: value });
    clearNodeErr(nodeId, cellField);
  }

  async function saveNodePatch(
    node: ProjectNode,
    field: NodeField,
    patch: NodePatch,
    toastMessage: string,
    currentInput = '',
    errorCellField: CellField = cellFieldFor(field),
  ): Promise<boolean> {
    const nodeId = nodeDomId(pid, node.node_no);
    const key = `${nodeId}:${field}`;
    if (pendingRef.current.has(key)) return false;
    pendingRef.current.add(key);
    clearNodeErr(nodeId, errorCellField);
    try {
      const result = await patchNode(pid, node.node_no, patch);
      const merged: ProjectNode = {
        ...node,
        ...(result && typeof result === 'object' ? result : {}),
        ...patch,
      } as ProjectNode;
      setOverrides((prev) => ({ ...prev, [node.node_no]: merged }));
      onSaved?.(merged);
      showToast?.(toastMessage);
      return true;
    } catch (err: unknown) {
      setNodeErr(nodeId, errorCellField, nodeSaveErrorMessage(err, currentInput));
      return false;
    } finally {
      pendingRef.current.delete(key);
    }
  }

  function openNodeInline(node: ProjectNode, field: NodeField) {
    const current = currentOf(node.node_no, node);
    if (!nodePerm(current, field)) return;
    const nodeId = nodeDomId(pid, current.node_no);
    if (inline && inline.nodeId === nodeId && inline.field === field) {
      closeInline(true);
      return;
    }
    if (inline) closeInline(false);
    const pair = datePairOf(field);
    if (pair) {
      const [startField, endField] = NODE_DATE_PAIR_FIELDS[pair];
      for (const f of NODE_DATE_PAIR_FIELDS[pair]) clearNodeErr(nodeId, f);
      setDateDraftValues({
        start: current[NODE_DATE_API[startField]] ?? '',
        end: current[NODE_DATE_API[endField]] ?? '',
      });
    } else {
      clearNodeErr(nodeId, cellFieldFor(field));
    }
    if (field === 'progress') {
      progressDoneRef.current = false;
      setProgressText(nodeProgressInput(current));
    }
    if (field === 'material_url') {
      materialDoneRef.current = false;
      setMaterialText(current.material_url ?? '');
    }
    if (field === 'owner') {
      setOwnerDraft(null);
      setOwnerNonce((n) => n + 1);
    }
    if (field === 'reviewer') {
      setReviewerDraft(null);
      setReviewerNonce((n) => n + 1);
    }
    if (field === 'role' || field === 'status') {
      const opts: readonly string[] = field === 'status' ? NODE_STATUSES : OWNER_ROLES;
      const cur = field === 'status' ? current.status : current.owner_role;
      const active = Math.max(0, opts.indexOf(cur));
      setInline({ nodeId, nodeNo: current.node_no, field, active });
      return;
    }
    setInline({ nodeId, nodeNo: current.node_no, field, active: 0 });
  }

  async function chooseNodeListValue(node: ProjectNode, field: 'role' | 'status', value: string) {
    const current = currentOf(node.node_no, node);
    const nodeId = nodeDomId(pid, current.node_no);
    if (field === 'role') {
      if (current.owner_role === value) {
        closeInline(false);
        return;
      }
      const ok = await saveNodePatch(current, 'role', { owner_role: value }, '已保存', value);
      if (ok) {
        closeInlineAfterSave(nodeId, 'role');
      } else {
        const active = Math.max(0, OWNER_ROLES.indexOf(value as (typeof OWNER_ROLES)[number]));
        setInline((prev) =>
          prev && prev.nodeId === nodeId && prev.field === 'role'
            ? { ...prev, active }
            : prev,
        );
      }
      return;
    }
    if (current.status === value) {
      closeInline(false);
      return;
    }
    const { patch, toast } = nodeStatusPatch(value as NodeStatus, current.node_progress);
    const ok = await saveNodePatch(current, 'status', patch, toast, value);
    if (ok) {
      closeInlineAfterSave(nodeId, 'status');
    } else {
      const active = Math.max(0, NODE_STATUSES.indexOf(value as NodeStatus));
      setInline((prev) =>
        prev && prev.nodeId === nodeId && prev.field === 'status'
          ? { ...prev, active }
          : prev,
      );
    }
  }

  function finishProgress(node: ProjectNode, save: boolean) {
    if (progressDoneRef.current) return;
    const current = currentOf(node.node_no, node);
    const nodeId = nodeDomId(pid, current.node_no);
    if (!save) {
      progressDoneRef.current = true;
      closeInline(true);
      return;
    }
    const raw = progressInputRef.current?.value ?? progressText;
    const check = nodeProgressCheck(raw);
    if (check.error) {
      progressDoneRef.current = false;
      setNodeErr(nodeId, 'progress', check.error);
      return;
    }
    const changed = check.value !== current.node_progress;
    if (!changed) {
      progressDoneRef.current = true;
      closeInline(false);
      return;
    }
    progressDoneRef.current = true;
    void (async () => {
      const ok = await saveNodePatch(
        current,
        'progress',
        { node_progress: check.value },
        '已保存',
        raw,
      );
      if (ok) {
        closeInlineAfterSave(nodeId, 'progress');
      } else {
        progressDoneRef.current = false;
      }
    })();
  }

  async function handleOwnerPick(
    node: ProjectNode,
    name: string,
    role: string | null,
    isAccount: boolean,
    accountId?: number | null,
  ) {
    const current = currentOf(node.node_no, node);
    const template = templateRole(node);
    const nodeId = nodeDomId(pid, current.node_no);
    const fields = nodeOwnerPickFields(
      {
        owner_name: current.owner_name || '',
        owner_role: current.owner_role || '',
        owner_account_id: current.owner_account_id ?? null,
      },
      accounts,
      name,
      role,
      isAccount,
      template,
      accountId,
    );
    const ok = await saveNodePatch(current, 'owner', fields, '已保存', name, 'owner');
    if (ok) {
      closeInlineAfterSave(nodeId, 'owner');
    } else {
      setOwnerDraft(name);
      setOwnerNonce((n) => n + 1);
    }
  }

  async function handleOwnerClear(node: ProjectNode) {
    const current = currentOf(node.node_no, node);
    const template = templateRole(node);
    const nodeId = nodeDomId(pid, current.node_no);
    const ok = await saveNodePatch(
      current,
      'owner',
      nodeOwnerClearFields(template),
      '已保存',
      '',
      'owner',
    );
    if (ok) {
      closeInlineAfterSave(nodeId, 'owner');
    } else {
      setOwnerDraft('');
      setOwnerNonce((n) => n + 1);
    }
  }

  async function handleReviewerPick(
    node: ProjectNode,
    name: string,
    _role: string | null,
    isAccount: boolean,
    accountId?: number | null,
  ) {
    const current = currentOf(node.node_no, node);
    const nodeId = nodeDomId(pid, current.node_no);
    const patch: NodePatch = {
      reviewer_account_id: isAccount && accountId != null ? accountId : null,
      reviewer_name: name.trim() || null,
    };
    const ok = await saveNodePatch(
      current,
      'reviewer',
      patch,
      '已保存',
      name,
      'reviewer',
    );
    if (ok) {
      closeInlineAfterSave(nodeId, 'reviewer');
    } else {
      setReviewerDraft(name);
      setReviewerNonce((n) => n + 1);
    }
  }

  async function handleReviewerClear(node: ProjectNode) {
    const current = currentOf(node.node_no, node);
    const nodeId = nodeDomId(pid, current.node_no);
    const ok = await saveNodePatch(
      current,
      'reviewer',
      { reviewer_account_id: null, reviewer_name: null },
      '已保存',
      '',
      'reviewer',
    );
    if (ok) {
      closeInlineAfterSave(nodeId, 'reviewer');
    } else {
      setReviewerDraft('');
      setReviewerNonce((n) => n + 1);
    }
  }

  function finishMaterial(node: ProjectNode, save: boolean) {
    if (materialDoneRef.current) return;
    const current = currentOf(node.node_no, node);
    const nodeId = nodeDomId(pid, current.node_no);
    if (!save) {
      materialDoneRef.current = true;
      closeInline(true);
      return;
    }
    const raw = materialInputRef.current?.value ?? materialText;
    const err = materialUrlError(raw);
    if (err) {
      materialDoneRef.current = false;
      setNodeErr(nodeId, 'material_url', err);
      return;
    }
    const value = raw.trim();
    if (value === (current.material_url ?? '')) {
      materialDoneRef.current = true;
      closeInline(false);
      return;
    }
    materialDoneRef.current = true;
    void (async () => {
      const ok = await saveNodePatch(
        current,
        'material_url',
        { material_url: value || null },
        '已保存',
        raw,
        'material_url',
      );
      if (ok) {
        closeInlineAfterSave(nodeId, 'material_url');
      } else {
        materialDoneRef.current = false;
      }
    })();
  }

  function commitNodeDatePair(
    node: ProjectNode,
    clickedField: NodeDateField,
    startValue: string,
    endValue: string,
  ) {
    const current = currentOf(node.node_no, node);
    const nodeId = nodeDomId(pid, current.node_no);
    const pair = NODE_DATE_PAIR[clickedField];
    const [startField, endField] = NODE_DATE_PAIR_FIELDS[pair];
    const startParsed = parseDateText(startValue, false);
    const endParsed = parseDateText(endValue, false);
    if (!startParsed.ok || !endParsed.ok) {
      setNodeErr(nodeId, startField, startParsed.ok ? '' : startParsed.error);
      setNodeErr(nodeId, endField, endParsed.ok ? '' : endParsed.error);
      return;
    }
    startValue = startParsed.value;
    endValue = endParsed.value;
    const dates: NodeDates = {
      planStart: current.plan_start_date,
      planEnd: current.plan_date,
      actualStart: current.actual_start_date,
      actualEnd: current.actual_date,
      [startField]: startValue,
      [endField]: endValue,
    };
    const startErr = nodeDatePairErrorFor(startField, startValue, dates);
    const endErr = nodeDatePairErrorFor(endField, endValue, dates);
    setNodeErr(nodeId, startField, startErr);
    setNodeErr(nodeId, endField, endErr);
    if (startErr || endErr) return;
    const startApi = NODE_DATE_API[startField];
    const endApi = NODE_DATE_API[endField];
    if (startValue === (current[startApi] ?? '') && endValue === (current[endApi] ?? '')) {
      closeInlineAfterSave(nodeId, clickedField);
      return;
    }
    void (async () => {
      const ok = await saveNodePatch(
        current,
        startField,
        { [startApi]: startValue || null, [endApi]: endValue || null } as NodePatch,
        '已保存',
        `${startValue || '空'} ~ ${endValue || '空'}`,
        clickedField,
      );
      if (ok) closeInlineAfterSave(nodeId, clickedField);
    })();
  }

  function handleListKeyDown(
    event: ReactKeyboardEvent<HTMLElement>,
    node: ProjectNode,
    field: 'role' | 'status',
  ) {
    const current = currentOf(node.node_no, node);
    const nodeId = nodeDomId(pid, current.node_no);
    if (!inline || inline.nodeId !== nodeId || inline.field !== field) return;
    const opts: readonly string[] = field === 'status' ? NODE_STATUSES : OWNER_ROLES;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setInline({ ...inline, active: (inline.active + 1) % opts.length });
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setInline({ ...inline, active: (inline.active - 1 + opts.length) % opts.length });
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      chooseNodeListValue(current, field, opts[inline.active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeInline(true);
    } else if (event.key === 'Tab') {
      closeInline(false);
    }
  }

  useEffect(() => {
    if (!inline || (inline.field !== 'role' && inline.field !== 'status')) return;
    if (typeof window === 'undefined') return;
    const pop = popRef.current;
    const cellField = inline.field === 'status' ? 'status' : 'owner';
    const cell = cellRefs.current[`${inline.nodeId}:${cellField}`];
    if (!pop || !cell) return;
    const place = () => placePop(pop, cell);
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [inline]);

  useEffect(() => {
    if (!inline || (inline.field !== 'role' && inline.field !== 'status')) return;
    if (typeof document === 'undefined') return;
    const cellField = inline.field === 'status' ? 'status' : 'owner';
    const onDoc = (event: MouseEvent) => {
      const cell = cellRefs.current[`${inline.nodeId}:${cellField}`];
      const target = event.target as Node;
      if (cell && !cell.contains(target) && !popRef.current?.contains(target)) {
        closeInline(true);
      }
    };
    document.addEventListener('mousedown', onDoc, true);
    return () => document.removeEventListener('mousedown', onDoc, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inline]);

  useEffect(() => {
    if (!inline || inline.field !== 'progress') return;
    if (typeof window === 'undefined') return;
    const input = progressInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [inline]);

  useEffect(() => {
    if (!inline || inline.field !== 'material_url') return;
    if (typeof window === 'undefined') return;
    const input = materialInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [inline]);

  useEffect(() => {
    if (attachConfirm !== null) attachConfirmRef.current?.focus();
  }, [attachConfirm]);

  useEffect(() => {
    setAttachState((prev) => {
      let changed = false;
      const next: typeof prev = {};
      for (const [key, entry] of Object.entries(prev)) {
        const nodeNo = Number(key);
        const propNode = allNodes.find((n) => n.node_no === nodeNo);
        const propsKey = attachmentKey(propNode?.attachments ?? []);
        if (entry.baseGroups === groups && entry.sourceKey === propsKey) {
          next[nodeNo] = entry;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [groups]);

  useEffect(() => {
    if (attachConfirm !== null && !confirmAttachmentExists(attachConfirm)) {
      setAttachConfirm(null);
    }
  }, [attachConfirm, attachState, groups]);

  useEffect(() => {
    if (attachConfirm === null || !confirmAttachmentExists(attachConfirm)) return;
    if (typeof document === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setAttachConfirm(null);
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [attachConfirm, attachState, groups]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const pairs: [string, string][] = [];
    for (const key of Object.keys(errors)) {
      const [, cellField] = key.split(':') as [string, string];
      pairs.push([key, cellField]);
    }
    for (const [key, cellField] of pairs) {
      const el = errRefs.current[key];
      const cell = cellRefs.current[`${key.split(':')[0]}:${cellField}`];
      if (!el || !cell) continue;
      el.style.position = '';
      el.style.left = '';
      el.style.top = '';
      el.style.right = '';
      el.style.maxWidth = '';
      const narrow =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(max-width:1220px)').matches;
      if (narrow) {
        el.style.position = 'fixed';
        el.style.maxWidth = '340px';
        const a = cell.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const left = Math.max(8, Math.min(a.left, window.innerWidth - r.width - 8));
        let top = a.bottom + 4;
        if (top + r.height > window.innerHeight - 8 && a.top - r.height - 4 > 8) {
          top = a.top - r.height - 4;
        }
        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
      } else if (el.getBoundingClientRect().right > window.innerWidth - 8) {
        el.style.left = 'auto';
        el.style.right = '0';
      }
    }
  }, [errors]);

  function renderTrigger(
    node: ProjectNode,
    nodeId: string,
    field: NodeField,
    inner: ReactNode,
    extra: { haspopup?: 'listbox' | 'dialog'; controls?: string } = {},
  ) {
    const id = `nf-${nodeId}-${field}`;
    const editable = nodePerm(node, field);
    if (!editable) {
      return (
        <span className="nv ro" id={id}>
          <span className="v-txt">{inner}</span>
        </span>
      );
    }
    const fieldPair = datePairOf(field);
    const editing =
      inline !== null &&
      inline.nodeId === nodeId &&
      (fieldPair ? datePairOf(inline.field) === fieldPair : inline.field === field);
    const isList = field === 'role' || field === 'status';
    const activeId =
      editing && isList ? `npop-${nodeId}-${field}-o${inline ? inline.active : 0}` : undefined;
    return (
      <button
        type="button"
        ref={(el) => {
          triggerRefs.current[`${nodeId}:${field}`] = el;
        }}
        className={`nv edit${editing ? ' is-editing' : ''}`}
        id={id}
        data-node={nodeId}
        data-nfield={field}
        aria-label={`修改${NODE_FIELD_LABELS[field]}`}
        aria-expanded={editing ? 'true' : 'false'}
        aria-haspopup={extra.haspopup}
        aria-controls={extra.controls}
        aria-activedescendant={activeId}
        onClick={(event) => {
          event.stopPropagation();
          openNodeInline(node, field);
        }}
        onKeyDown={
          isList
            ? (event) => handleListKeyDown(event, node, field as 'role' | 'status')
            : undefined
        }
      >
        <span className="v-txt">{inner}</span>
        <PencilIcon />
      </button>
    );
  }

  function renderCellError(nodeId: string, cellField: CellField) {
    const message = errors[`${nodeId}:${cellField}`];
    if (!message) return null;
    const key = `${nodeId}:${cellField}`;
    return (
      <div
        className="fld-err"
        role="alert"
        ref={(el) => {
          errRefs.current[key] = el;
        }}
      >
        {message}
      </div>
    );
  }

  function renderRows(nodes: ProjectNode[]) {
    return nodes.map((rawNode) => {
      const node = currentOf(rawNode.node_no, rawNode);
      const nodeId = nodeDomId(pid, node.node_no);
      templateRole(rawNode);
      const editingField = inline && inline.nodeId === nodeId ? inline.field : null;
      const ownerInner = node.owner_name ? (
        node.owner_name
      ) : (
        <span className="empty-v">未指定</span>
      );
      const roleInner = (
        <>
          <span className="role-dot">· </span>
          {node.owner_role ? (
            node.owner_role
          ) : (
            <span className="empty-v">未指定岗位</span>
          )}
        </>
      );
      const statusInner = (
        <span className={`badge ${NODE_CLASS[node.status] ?? 'nd-idle'}`}>
          {node.status}
        </span>
      );
      const ownerControls = 'node-inline-owner-list';
      const rolePopId = `npop-${nodeId}-role`;
      const statusPopId = `npop-${nodeId}-status`;
      const reviewerText = reviewerDisplayText(node, accounts);
      const reviewerInner = reviewerText ? (
        reviewerText
      ) : (
        <span className="empty-v">—</span>
      );
      const materialEditable = nodePerm(node, 'material_url');
      const materialValue = node.material_url ?? '';
      const attachments = effectiveAttachments(rawNode);
      const canManageAttach = canManageAttachments(rawNode);
      const attachBusy = attachBusyNode === rawNode.node_no;
      const attachError = attachErrors[rawNode.node_no] ?? '';
      const showAttachRow = canManageAttach || attachments.length > 0;
      const confirmVisible = attachments.some(
        (item) => `${rawNode.node_no}:${item.id}` === attachConfirm,
      );
      const cancelConfirmOnEsc = (event: ReactKeyboardEvent<HTMLElement>) => {
        if (event.key !== 'Escape' || !confirmVisible) return;
        event.preventDefault();
        event.stopPropagation();
        setAttachConfirm(null);
      };

      const ding = dingMap[node.node_no];
      const dingVisible = Boolean(
        projectRunnable &&
          ding &&
          (ding.allowed ||
            ding.reason === 'no_recipient' ||
            ding.reason === 'recipient_inactive'),
      );
      const dingBlocked = Boolean(ding && ding.deliverable === 'blocked');

      return (
        <div
          className={`nrow${focusedNodeNo === node.node_no ? ' is-focused' : ''}`}
          data-node={nodeId}
          data-node-no={node.node_no}
          key={node.node_no}
        >
          <div className="n-idx">{pad2(node.node_no)}</div>
          <div
            className="n-name"
            data-nnode={nodeId}
            ref={(el) => {
              cellRefs.current[`${nodeId}:reviewer`] = el;
              cellRefs.current[`${nodeId}:material_url`] = el;
            }}
          >
            <div className="n-name-txt" title={node.name}>
              {node.name}
            </div>
            <div className="n-meta-row">
              <span className="n-meta-k">审核人：</span>
              {renderTrigger(node, nodeId, 'reviewer', reviewerInner)}
              {editingField === 'reviewer' && (
                <div className="n-meta-editor">
                  <OwnerCombo
                    key={`${nodeId}:reviewer:${reviewerNonce}`}
                    mode="inline"
                    variant="reviewer"
                    inputId={`nin-${nodeId}-reviewer`}
                    ariaLabel="审核人"
                    accounts={accounts}
                    query={reviewerDraft}
                    selected={{
                      name: node.reviewer_name || '',
                      isAccount: node.reviewer_account_id != null,
                    }}
                    onPick={(name, role, isAccount, accountId) =>
                      handleReviewerPick(node, name, role, isAccount, accountId)
                    }
                    onClear={() => handleReviewerClear(node)}
                    onCancel={() => closeInline(true)}
                  />
                </div>
              )}
              {errors[`${nodeId}:reviewer`] && (
                <div className="n-meta-err" role="alert">
                  {errors[`${nodeId}:reviewer`]}
                </div>
              )}
            </div>
            <div className="n-meta-row">
              <span className="n-meta-k">输出资料链接：</span>
              {materialValue ? (
                <a
                  className="n-meta-link"
                  href={materialValue}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => event.stopPropagation()}
                >
                  {materialValue}
                </a>
              ) : (
                <span className="empty-v">—</span>
              )}
              {materialEditable && (
                <button
                  type="button"
                  ref={(el) => {
                    triggerRefs.current[`${nodeId}:material_url`] = el;
                  }}
                  className={`nv edit n-meta-trigger${
                    editingField === 'material_url' ? ' is-editing' : ''
                  }`}
                  id={`nf-${nodeId}-material_url`}
                  data-node={nodeId}
                  data-nfield="material_url"
                  aria-label="修改输出资料链接"
                  aria-expanded={editingField === 'material_url' ? 'true' : 'false'}
                  onClick={(event) => {
                    event.stopPropagation();
                    openNodeInline(node, 'material_url');
                  }}
                >
                  <PencilIcon />
                </button>
              )}
              {editingField === 'material_url' && (
                <div className="n-meta-editor">
                  <input
                    ref={materialInputRef}
                    className={`inline-input${
                      errors[`${nodeId}:material_url`] ? ' invalid' : ''
                    }`}
                    id={`nin-${nodeId}-material_url`}
                    type="text"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label="输出资料链接"
                    aria-expanded="true"
                    aria-invalid={errors[`${nodeId}:material_url`] ? 'true' : undefined}
                    placeholder="https://example.com/doc"
                    value={materialText}
                    autoFocus
                    onChange={(event) => {
                      const next = event.target.value;
                      setMaterialText(next);
                      if (errors[`${nodeId}:material_url`]) {
                        clearNodeErr(nodeId, 'material_url');
                      }
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        finishMaterial(node, true);
                      } else if (event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                        finishMaterial(node, false);
                      }
                    }}
                    onBlur={() => {
                      if (!materialDoneRef.current) finishMaterial(node, true);
                    }}
                  />
                </div>
              )}
              {errors[`${nodeId}:material_url`] && (
                <div className="n-meta-err" role="alert">
                  {errors[`${nodeId}:material_url`]}
                </div>
              )}
            </div>
            {showAttachRow && (
              <div className="n-meta-row" onKeyDown={cancelConfirmOnEsc}>
                <span className="n-meta-k">资料附件：</span>
                {attachments.map((attachment) => {
                  const confirmKey = `${rawNode.node_no}:${attachment.id}`;
                  const confirming = attachConfirm === confirmKey;
                  return (
                    <span key={attachment.id} className="n-attach-item">
                      <a
                        className="n-meta-link"
                        href={attachmentDownloadUrl(pid, rawNode.node_no, attachment.id)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(event) => event.stopPropagation()}
                      >
                        {attachment.name}
                      </a>
                      {canManageAttach &&
                        (confirming ? (
                          <span className="n-attach-confirm" onKeyDown={cancelConfirmOnEsc}>
                            <span className="attach-confirm">确认删除？</span>
                            <button
                              type="button"
                              className="btn btn-danger attach-btn"
                              ref={attachConfirmRef}
                              disabled={attachBusy}
                              onClick={() =>
                                void handleDeleteAttachment(rawNode, attachment.id)
                              }
                            >
                              确认
                            </button>
                            <button
                              type="button"
                              className="btn attach-btn"
                              disabled={attachBusy}
                              onClick={() => setAttachConfirm(null)}
                            >
                              取消
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn attach-btn"
                            disabled={attachBusy}
                            onClick={() => setAttachConfirm(confirmKey)}
                          >
                            删除
                          </button>
                        ))}
                    </span>
                  );
                })}
                {canManageAttach && (
                  <>
                    <input
                      ref={(el) => {
                        attachInputRefs.current[nodeId] = el;
                      }}
                      id={`n-attach-${nodeId}`}
                      className="attach-file-input"
                      type="file"
                      multiple
                      accept={ATTACHMENT_EXTENSIONS.map((ext) => `.${ext}`).join(',')}
                      aria-label="添加资料附件"
                      disabled={attachBusy}
                      onChange={(event) => void handleFilesPicked(rawNode, event)}
                    />
                    <button
                      type="button"
                      className="btn attach-btn"
                      disabled={attachBusy}
                      onClick={() => attachInputRefs.current[nodeId]?.click()}
                    >
                      {attachBusy ? '上传中…' : '＋添加文件'}
                    </button>
                  </>
                )}
                {attachError && (
                  <div className="n-meta-err" role="alert">
                    {attachError}
                  </div>
                )}
              </div>
            )}
          </div>
          <div
            className="ncell ncell-owner n-owner"
            data-nnode={nodeId}
            data-ncell="owner"
            ref={(el) => {
              cellRefs.current[`${nodeId}:owner`] = el;
            }}
          >
            {renderTrigger(node, nodeId, 'owner', ownerInner, {
              haspopup: 'listbox',
              controls: ownerControls,
            })}{' '}
            {renderTrigger(node, nodeId, 'role', roleInner, {
              haspopup: 'listbox',
              controls: rolePopId,
            })}
            {editingField === 'owner' && (
              <div className="inline-ctl">
                <OwnerCombo
                  key={`${nodeId}:owner:${ownerNonce}`}
                  mode="inline"
                  inputId="node-inline-owner"
                  ariaLabel="节点负责人"
                  accounts={accounts}
                  staffOptions={staffOptions}
                  query={ownerDraft}
                  selected={{
                    name: node.owner_name || '',
                    role: node.owner_role,
                    isAccount: accounts.some((a) => a.display_name === node.owner_name),
                  }}
                  defaultRole={templateRole(rawNode)}
                  onPick={(name, role, isAccount, accountId) =>
                    handleOwnerPick(node, name, role, isAccount, accountId)
                  }
                  onClear={() => handleOwnerClear(node)}
                  onCancel={() => closeInline(true)}
                />
              </div>
            )}
            {editingField === 'role' && inline && portalToBody(
              <div
                ref={popRef}
                className="pop"
                id={rolePopId}
                role="listbox"
                aria-label="岗位"
                onMouseDown={(event) => event.preventDefault()}
                onKeyDown={(event) => handleListKeyDown(event, node, 'role')}
              >
                {OWNER_ROLES.map((role, index) => (
                  <div
                    key={role}
                    id={`${rolePopId}-o${index}`}
                    className={`pop-opt${inline.active === index ? ' is-active' : ''}`}
                    role="option"
                    data-val={role}
                    aria-selected={node.owner_role === role ? 'true' : 'false'}
                    onMouseEnter={() => {
                      if (inline.active !== index) setInline({ ...inline, active: index });
                    }}
                    onClick={() => chooseNodeListValue(node, 'role', role)}
                  >
                    {role}
                    <span className="chk" aria-hidden="true">✓</span>
                  </div>
                ))}
              </div>
            )}
            {renderCellError(nodeId, 'owner')}
          </div>
          <div
            className="ncell n-st"
            data-nnode={nodeId}
            data-ncell="status"
            ref={(el) => {
              cellRefs.current[`${nodeId}:status`] = el;
            }}
          >
            {renderTrigger(node, nodeId, 'status', statusInner, {
              haspopup: 'listbox',
              controls: statusPopId,
            })}
            {editingField === 'status' && inline && portalToBody(
              <div
                ref={popRef}
                className="pop"
                id={statusPopId}
                role="listbox"
                aria-label="节点状态"
                onMouseDown={(event) => event.preventDefault()}
                onKeyDown={(event) => handleListKeyDown(event, node, 'status')}
              >
                {NODE_STATUSES.map((status, index) => (
                  <div
                    key={status}
                    id={`${statusPopId}-o${index}`}
                    className={`pop-opt${inline.active === index ? ' is-active' : ''}`}
                    role="option"
                    data-val={status}
                    aria-selected={node.status === status ? 'true' : 'false'}
                    onMouseEnter={() => {
                      if (inline.active !== index) setInline({ ...inline, active: index });
                    }}
                    onClick={() => chooseNodeListValue(node, 'status', status)}
                  >
                    <span className={`badge ${NODE_CLASS[status] ?? 'nd-idle'}`}>
                      {status}
                    </span>
                    <span className="chk" aria-hidden="true">✓</span>
                  </div>
                ))}
              </div>
            )}
            {renderCellError(nodeId, 'status')}
          </div>
          <div
            className="ncell n-prog"
            data-nnode={nodeId}
            data-ncell="progress"
            ref={(el) => {
              cellRefs.current[`${nodeId}:progress`] = el;
            }}
          >
            {renderTrigger(node, nodeId, 'progress', nodeProgressText(node))}
            {editingField === 'progress' && (
              <div className="inline-ctl">
                <input
                  ref={progressInputRef}
                  className={`inline-input nprog-input${
                    errors[`${nodeId}:progress`] ? ' invalid' : ''
                  }`}
                  id={`nin-${nodeId}-progress`}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="节点进度%"
                  aria-expanded="true"
                  aria-invalid={errors[`${nodeId}:progress`] ? 'true' : undefined}
                  placeholder="0–100"
                  value={progressText}
                  autoFocus
                  onChange={(event) => {
                    const next = event.target.value;
                    setProgressText(next);
                    if (errors[`${nodeId}:progress`]) {
                      clearNodeErr(nodeId, 'progress');
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      finishProgress(node, true);
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      event.stopPropagation();
                      finishProgress(node, false);
                    }
                  }}
                  onBlur={() => {
                    if (!progressDoneRef.current) finishProgress(node, true);
                  }}
                />
              </div>
            )}
            {renderCellError(nodeId, 'progress')}
          </div>
          {NODE_DATE_FIELDS.map((field) => {
            const dateValue = node[NODE_DATE_API[field]] ?? '';
            const dateInner = dateValue ? (
              dateValue
            ) : (
              <span className="empty-v">—</span>
            );
            const pair = NODE_DATE_PAIR[field];
            const [startField, endField] = NODE_DATE_PAIR_FIELDS[pair];
            const panelId = `ndfp-${nodeId}-${pair}`;
            return (
              <div
                className="ncell n-date"
                data-nnode={nodeId}
                data-ncell={field}
                key={field}
                ref={(el) => {
                  cellRefs.current[`${nodeId}:${field}`] = el;
                }}
              >
                {renderTrigger(node, nodeId, field, dateInner, {
                  haspopup: 'dialog',
                  controls: panelId,
                })}
                {editingField === field && dateDraft && (
                  <InlineDateRange
                    key={`${nodeId}:${pair}`}
                    id={panelId}
                    anchorId={`nf-${nodeId}-${field}`}
                    startLabel={NODE_FIELD_LABELS[startField]}
                    endLabel={NODE_FIELD_LABELS[endField]}
                    startId={`ndf-${nodeId}-${startField}`}
                    endId={`ndf-${nodeId}-${endField}`}
                    start={dateDraft.start}
                    end={dateDraft.end}
                    initialFocus={field === startField ? 'start' : 'end'}
                    onChangeStart={(value) =>
                      updateDateDraft('start', value, nodeId, startField)
                    }
                    onChangeEnd={(value) =>
                      updateDateDraft('end', value, nodeId, endField)
                    }
                    onRangeCommit={(startValue, endValue) =>
                      commitNodeDatePair(node, field, startValue, endValue)
                    }
                    onFieldCommit={(which, value) => {
                      const next =
                        which === 'start'
                          ? { start: value, end: dateDraftRef.current.end }
                          : { start: dateDraftRef.current.start, end: value };
                      setDateDraftValues(next);
                      commitNodeDatePair(node, field, next.start, next.end);
                    }}
                    onClose={() => closeInline(true)}
                  />
                )}
                {renderCellError(nodeId, field)}
              </div>
            );
          })}
          <div className="n-op">
            {!stopped &&
              (!isMember ||
                (canEditNode
                  ? canEditNode(node)
                  : ownId !== null && node.owner_account_id === ownId)) && (
              <button
                type="button"
                className="mini-btn node-edit-btn"
                data-node={nodeId}
                onClick={(event) => {
                  event.stopPropagation();
                  onEdit?.(node);
                }}
              >
                编辑
              </button>
            )}
            {dingVisible && ding && (
              <button
                type="button"
                className="mini-btn node-ding-btn"
                data-node={nodeId}
                aria-disabled={dingBlocked ? 'true' : undefined}
                onClick={(event) => {
                  event.stopPropagation();
                  if (dingBlocked) {
                    showToast?.(ding.blocked_message ?? '');
                    return;
                  }
                  if (ding.cooldown_minutes > 0) {
                    showToast?.(cooldownTip(ding.cooldown_minutes));
                    return;
                  }
                  setDingDialog(ding);
                }}
              >
                叮一下
              </button>
            )}
          </div>
        </div>
      );
    });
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
            <div className="panel">
              <div className="nrow nhead">
                <div>序号</div>
                <div>节点名称</div>
                <div>节点负责人</div>
                <div>状态</div>
                <div>节点进度%</div>
                <div>计划开始日</div>
                <div>计划完成日</div>
                <div>实际开始日期</div>
                <div>实际完成日</div>
                <div style={{ textAlign: 'right' }}>操作</div>
              </div>
              {renderRows(group.nodes)}
            </div>
          </Collapse>
        );
      })}
      {dingDialog && (
        <DingDialog
          mode="single"
          key={`${dingDialog.project_id}:${dingDialog.node_no}`}
          item={dingDialog}
          onClose={() => setDingDialog(null)}
          onSent={(message) => {
            setDingDialog(null);
            if (message) showToast?.(message);
            setDingTick((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
