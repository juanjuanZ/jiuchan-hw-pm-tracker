import { formatOwnerDisplay } from '../../ownerDisplay';
import type {
  CurrentStage,
  NodeAttachment,
  NodeStatus,
  Phase,
  ProjectNode,
  ProjectRow,
  ProjectStatus,
} from '../../api/types';

export type GanttScale = 'month' | 'quarter' | 'year';

export const DUE_SOON_DAYS = 7;
export const GT_LW = 578;
export const GT_LW_NARROW = 220;
export const GT_DW = 30;
export const GT_PANEL_W = 280;
export const GT_WD = ['日', '一', '二', '三', '四', '五', '六'];

export const GANTT_STAGES = [
  { key: 'lx', name: '立项', from: 1, to: 3, span: '#1–3' },
  { key: 'evt', name: 'EVT', from: 4, to: 20, span: '#4–20' },
  { key: 'dvt', name: 'DVT', from: 21, to: 28, span: '#21–28' },
] as const;

export type GanttStage = (typeof GANTT_STAGES)[number];

export type GanttNode = {
  seq: number;
  name: string;
  phase: Phase;
  owner: string;
  ownerRole: string;
  ownerAccountId: number | null;
  status: NodeStatus;
  plan: string;
  actual: string;
  actualStart: string;
  pstart: string;
  nodeProgress: number | null;
  materialUrl: string | null;
  reviewerAccountId: number | null;
  reviewerName: string | null;
  attachments?: NodeAttachment[];
};

export type GanttProject = {
  id: number;
  code: string;
  name: string;
  model: string;
  status: ProjectStatus;
  owner: string;
  ownerRole: string;
  currentStage: CurrentStage;
  riskNote: string;
  planStart: string;
  planEnd: string;
  actual: string;
  progress: string;
  progressPct: number | null;
  lag: number;
  nodes: GanttNode[];
};

export function todayShanghai(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(now);
}

export function dayNum(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
}

export function addDays(iso: string, n: number): string {
  const dt = new Date((dayNum(iso) + n) * 86400000);
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${m}-${d}`;
}

export function gtDate(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function gtDow(iso: string): number {
  return new Date(dayNum(iso) * 86400000).getUTCDay();
}

export function formatProgress(value: number | null): string {
  return value === null ? '—' : `${value}%`;
}

export function toGanttNode(node: ProjectNode): GanttNode {
  return {
    seq: node.node_no,
    name: node.name,
    phase: node.phase,
    owner: (node.owner_name ?? '').trim(),
    ownerRole: node.owner_role,
    ownerAccountId: node.owner_account_id ?? null,
    status: node.status,
    plan: node.plan_date ?? '',
    actual: node.actual_date ?? '',
    actualStart: node.actual_start_date ?? '',
    pstart: node.plan_start_date ?? '',
    nodeProgress: node.node_progress ?? null,
    materialUrl: node.material_url ?? null,
    reviewerAccountId: node.reviewer_account_id ?? null,
    reviewerName: node.reviewer_name ?? null,
    attachments: node.attachments ?? [],
  };
}

export function toGanttProject(row: ProjectRow, nodes: ProjectNode[]): GanttProject {
  return {
    id: row.id,
    code: row.project_no,
    name: row.name,
    model: row.model ?? '',
    status: row.status,
    owner: (row.owner ?? '').trim(),
    ownerRole: row.owner_role ?? '',
    currentStage: row.current_stage,
    riskNote: (row.risk_note ?? '').trim(),
    planStart: row.plan_start_date ?? '',
    planEnd: row.plan_finish_date ?? '',
    actual: row.actual_finish_date ?? '',
    progress: formatProgress(row.progress_pct),
    progressPct: row.progress_pct,
    lag: row.lagging_nodes,
    nodes: nodes.map(toGanttNode).sort((a, b) => a.seq - b.seq),
  };
}

export function ownerDisplay(owner: string, role: string): string {
  return formatOwnerDisplay(owner, role);
}

export function nodeIdentity(node: Pick<GanttNode, 'seq' | 'name' | 'phase' | 'ownerRole'>): string {
  return `#${node.seq} ${node.name} · ${node.phase} · ${node.ownerRole || '产品经理'}`;
}

export function nextUnfinishedNode(nodes: GanttNode[]): GanttNode | null {
  return (
    [...nodes]
      .sort((a, b) => a.seq - b.seq)
      .find((n) => n.status !== '已完成' && n.status !== '不适用') ?? null
  );
}

export function formatNodeProgress(
  n: Pick<GanttNode, 'status' | 'nodeProgress'>,
): string {
  if (n.status === '已完成') return '100%';
  if (n.status === '不适用') return '—';
  return formatProgress(n.nodeProgress);
}

export function isRunStatus(status: ProjectStatus): boolean {
  return status === '进行中' || status === '暂停中';
}

export function planFlag(
  p: Pick<GanttProject, 'planEnd' | 'status'>,
  today: string,
): '' | 'overdue' | 'soon' {
  if (!p.planEnd) return '';
  if (p.status === '已完成' || p.status === '停止') return '';
  if (p.planEnd < today) return 'overdue';
  if (p.planEnd <= addDays(today, DUE_SOON_DAYS)) return 'soon';
  return '';
}

export function gtNodeOverdue(
  n: Pick<GanttNode, 'status' | 'plan'>,
  today: string,
): boolean {
  return (n.status === '未开始' || n.status === '进行中') && !!n.plan && n.plan < today;
}

export function gtNodeDueSoon(
  n: Pick<GanttNode, 'status' | 'plan'>,
  today: string,
): boolean {
  return (
    (n.status === '未开始' || n.status === '进行中') &&
    !!n.plan &&
    n.plan >= today &&
    n.plan <= addDays(today, DUE_SOON_DAYS)
  );
}

export function projectBarClass(
  p: Pick<GanttProject, 'status' | 'lag'> & Partial<Pick<GanttProject, 'planEnd'>>,
  today?: string,
): string {
  const state =
    p.status === '已完成'
      ? 'is-done'
      : p.status === '暂停中'
        ? 'is-pause'
        : p.status === '停止'
          ? 'is-stop'
          : isRunStatus(p.status)
            ? 'is-run'
            : 'is-idle';
  const unfinished = p.status !== '已完成' && p.status !== '停止';
  const overdue =
    today === undefined
      ? p.lag > 0 && p.status !== '已完成'
      : unfinished && (p.lag > 0 || (!!p.planEnd && p.planEnd < today));
  const soon =
    today !== undefined &&
    unfinished &&
    !overdue &&
    !!p.planEnd &&
    p.planEnd >= today &&
    p.planEnd <= addDays(today, DUE_SOON_DAYS);
  return `gt-pbar ${state}${overdue ? ' is-alert' : soon ? ' is-soon' : ''}`;
}

export function nodeBarClass(
  n: { status: NodeStatus | '暂停中' },
  late: boolean,
  soon = false,
): string {
  const state =
    n.status === '已完成'
      ? 'is-done'
      : late
        ? 'is-late'
        : soon
          ? 'is-soon'
          : n.status === '暂停中'
            ? 'is-pause'
            : n.status === '进行中'
              ? 'is-run'
              : 'is-idle';
  return `gt-nbar ${state}`;
}

export function groupNodesByStage(nodes: GanttNode[]): { stage: GanttStage; nodes: GanttNode[] }[] {
  return GANTT_STAGES.map((stage) => ({
    stage,
    nodes: nodes.filter((n) => n.seq >= stage.from && n.seq <= stage.to),
  }));
}

export function visibleGanttProjects(projects: GanttProject[], hideDone: boolean): GanttProject[] {
  return hideDone ? projects.filter((p) => p.status !== '已完成') : projects;
}

export function visibleGanttGroups(
  nodes: GanttNode[],
  hideDone: boolean,
): { stage: GanttStage; nodes: GanttNode[] }[] {
  return groupNodesByStage(nodes).flatMap(({ stage, nodes: group }) => {
    if (!hideDone) return [{ stage, nodes: group }];
    const kept = group.filter((n) => n.status !== '已完成');
    if (group.length > 0 && kept.length === 0) return [];
    return [{ stage, nodes: kept }];
  });
}

export type GanttDataRange = { first: string | null; last: string | null };

export function ganttDataRange(projects: GanttProject[], hideDone: boolean): GanttDataRange {
  let first: string | null = null;
  let last: string | null = null;
  const takeFirst = (date: string) => {
    if (isIsoDate(date) && (!first || date < first)) first = date;
  };
  const takeLast = (date: string) => {
    if (isIsoDate(date) && (!last || date > last)) last = date;
  };
  visibleGanttProjects(projects, hideDone).forEach((p) => {
    takeFirst(p.planStart || p.planEnd);
    takeLast(p.planStart);
    takeLast(p.planEnd);
    takeLast(p.actual);
    visibleGanttGroups(p.nodes, hideDone).forEach(({ nodes }) => {
      nodes.forEach((n) => {
        takeFirst(n.pstart || n.plan);
        takeFirst(n.actualStart);
        takeLast(n.pstart);
        takeLast(n.plan);
        takeLast(n.actual);
        takeLast(n.actualStart);
      });
    });
  });
  return { first, last };
}

export function ganttProjectAnchor(project: GanttProject): string | null {
  let first: string | null = null;
  const take = (date: string) => {
    if (isIsoDate(date) && (!first || date < first)) first = date;
  };
  take(project.planStart);
  take(project.planEnd);
  project.nodes.forEach((n) => {
    take(n.pstart);
    take(n.plan);
    take(n.actual);
    take(n.actualStart);
  });
  if (!first) return null;
  return addDays(first, -3);
}

export type GanttSelection =
  | { kind: 'project'; id: number }
  | { kind: 'node'; projectId: number; seq: number };

export type GanttUiState = {
  scale: GanttScale;
  anchor: string | null;
  open: Record<number, boolean>;
  closedGroups: Record<string, boolean>;
  leftHidden: boolean;
  hideDone: boolean;
  panelOpen: boolean;
  selection: GanttSelection | null;
};

export type GanttUiAction =
  | { type: 'scale'; value: GanttScale }
  | { type: 'shift'; delta: number; from: string }
  | { type: 'today'; today: string }
  | { type: 'jump'; anchor: string }
  | { type: 'left' }
  | { type: 'hideDone'; checked: boolean }
  | { type: 'project'; id: number }
  | { type: 'group'; key: string }
  | { type: 'panel' }
  | { type: 'selectProject'; id: number; anchor?: string | null }
  | { type: 'selectNode'; projectId: number; seq: number }
  | { type: 'clearSelection' };

// v0.24.1：宽屏也默认收起速览面板，把宽度留给时间轴；用户手动展开照旧记住
export function defaultPanelOpen(_windowWidth = 0): boolean {
  return false;
}

function windowWidth(): number {
  return typeof window === 'undefined' ? 1440 : window.innerWidth;
}

// v0.24.1：窄窗首次进入默认收起左表（保留 220 窄表），把宽度让给时间轴；用户手动展开由快照记住
export function defaultLeftHidden(width: number): boolean {
  return width < 1100;
}

export function initGanttUi(
  today: string,
  panelOpen: boolean = defaultPanelOpen(),
  leftHidden: boolean = defaultLeftHidden(windowWidth()),
): GanttUiState {
  return {
    scale: 'month',
    anchor: `${today.slice(0, 7)}-01`,
    open: {},
    closedGroups: {},
    leftHidden,
    hideDone: false,
    panelOpen,
    selection: null,
  };
}

let savedGanttUi: GanttUiState | null = null;

function cloneSelection(selection: GanttSelection | null): GanttSelection | null {
  if (!selection) return null;
  return selection.kind === 'project'
    ? { kind: 'project', id: selection.id }
    : { kind: 'node', projectId: selection.projectId, seq: selection.seq };
}

export function saveGanttUi(state: GanttUiState): void {
  savedGanttUi = {
    ...state,
    open: { ...state.open },
    closedGroups: { ...state.closedGroups },
    selection: cloneSelection(state.selection),
  };
}

export function loadGanttUi(): GanttUiState | null {
  return savedGanttUi
    ? {
        ...savedGanttUi,
        open: { ...savedGanttUi.open },
        closedGroups: { ...savedGanttUi.closedGroups },
        selection: cloneSelection(savedGanttUi.selection),
      }
    : null;
}

export function clearGanttUi(): void {
  savedGanttUi = null;
}

function isGanttScale(value: unknown): value is GanttScale {
  return value === 'month' || value === 'quarter' || value === 'year';
}

export function isIsoDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    addDays(value, 0) === value
  );
}

function isGanttSelection(value: unknown): value is GanttSelection | null {
  if (value === null) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (v.kind === 'project') return typeof v.id === 'number' && Number.isFinite(v.id);
  if (v.kind === 'node') {
    return (
      typeof v.projectId === 'number' &&
      Number.isFinite(v.projectId) &&
      typeof v.seq === 'number' &&
      Number.isFinite(v.seq)
    );
  }
  return false;
}

export function initialGanttUi(today: string, saved: unknown): GanttUiState {
  if (!saved || typeof saved !== 'object') return initGanttUi(today);
  const s = saved as Record<string, unknown>;
  const { scale, anchor, open, closedGroups, leftHidden, hideDone } = s;
  const groups = closedGroups === undefined ? {} : closedGroups;
  const panelOpen = s.panelOpen === undefined ? defaultPanelOpen() : s.panelOpen;
  const selection = s.selection === undefined ? null : s.selection;
  if (
    !isGanttScale(scale) ||
    (anchor !== null && !isIsoDate(anchor)) ||
    typeof leftHidden !== 'boolean' ||
    typeof hideDone !== 'boolean' ||
    typeof panelOpen !== 'boolean' ||
    !isGanttSelection(selection) ||
    !open ||
    typeof open !== 'object' ||
    Array.isArray(open) ||
    !Object.values(open).every((v) => typeof v === 'boolean') ||
    !groups ||
    typeof groups !== 'object' ||
    Array.isArray(groups) ||
    !Object.values(groups).every((v) => typeof v === 'boolean')
  ) {
    return initGanttUi(today);
  }
  return {
    scale,
    anchor: anchor as string | null,
    open: { ...(open as Record<number, boolean>) },
    closedGroups: { ...(groups as Record<string, boolean>) },
    leftHidden,
    hideDone,
    panelOpen,
    selection: cloneSelection(selection),
  };
}

export function ganttUiReducer(state: GanttUiState, action: GanttUiAction): GanttUiState {
  switch (action.type) {
    case 'scale':
      return { ...state, scale: action.value };
    case 'shift':
      return { ...state, anchor: shiftGanttDate(action.from, state.scale, action.delta) };
    case 'today':
      return { ...state, anchor: action.today };
    case 'jump':
      return { ...state, anchor: action.anchor };
    case 'left':
      return { ...state, leftHidden: !state.leftHidden };
    case 'hideDone':
      return { ...state, hideDone: action.checked };
    case 'project':
      return { ...state, open: { ...state.open, [action.id]: !state.open[action.id] } };
    case 'group':
      return {
        ...state,
        closedGroups: {
          ...state.closedGroups,
          [action.key]: !state.closedGroups[action.key],
        },
      };
    case 'panel':
      return { ...state, panelOpen: !state.panelOpen };
    case 'selectProject':
      if (state.selection?.kind === 'project' && state.selection.id === action.id) {
        return { ...state, selection: null };
      }
      return {
        ...state,
        selection: { kind: 'project', id: action.id },
        open: { ...state.open, [action.id]: true },
        anchor: action.anchor ?? state.anchor,
      };
    case 'selectNode':
      return {
        ...state,
        selection:
          state.selection?.kind === 'node' &&
          state.selection.projectId === action.projectId &&
          state.selection.seq === action.seq
            ? null
            : { kind: 'node', projectId: action.projectId, seq: action.seq },
      };
    case 'clearSelection':
      return state.selection === null ? state : { ...state, selection: null };
  }
}

export function ganttSelectionVisible(
  projects: GanttProject[],
  ui: Pick<GanttUiState, 'open' | 'closedGroups' | 'hideDone'>,
  selection: GanttSelection | null,
): boolean {
  if (!selection) return false;
  const visible = visibleGanttProjects(projects, ui.hideDone);
  if (selection.kind === 'project') {
    return visible.some((p) => p.id === selection.id);
  }
  const project = visible.find((p) => p.id === selection.projectId);
  if (!project || !ui.open[project.id]) return false;
  return visibleGanttGroups(project.nodes, ui.hideDone).some(
    ({ stage, nodes }) =>
      !ui.closedGroups[`${project.id}:${stage.key}`] &&
      nodes.some((n) => n.seq === selection.seq),
  );
}

export type GanttView = {
  scale: GanttScale;
  first: string;
  last: string;
  label: string;
  start: string;
  clipStart: string;
  clipEnd: string;
  px: number;
  gw: number;
  span: number;
};

function addMonths(iso: string, n: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12 + 1;
  return gtDate(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export function shiftGanttDate(start: string, scale: GanttScale, delta: number): string {
  const mul = scale === 'quarter' ? 3 : scale === 'year' ? 12 : 1;
  return addMonths(start, delta * mul);
}

export function gtView(scale: GanttScale, startIso: string, lastData?: string | null): GanttView {
  const y = Number(startIso.slice(0, 4));
  const m = Number(startIso.slice(5, 7));
  const months = scale === 'quarter' ? 3 : scale === 'year' ? 12 : 1;
  const naturalEnd = addDays(addMonths(startIso, months), -1);
  const last = lastData && lastData > naturalEnd ? lastData : naturalEnd;
  const span = dayNum(last) - dayNum(startIso) + 1;
  const q = Math.floor((m - 1) / 3) + 1;
  const label =
    scale === 'month'
      ? `${y} 年 ${m} 月`
      : scale === 'quarter'
        ? `${y} 年 Q${q}`
        : `${y} 年`;
  const px = scale === 'month' ? GT_DW : scale === 'quarter' ? 7 : 720 / span;
  return {
    scale,
    first: startIso,
    last,
    label,
    start: startIso,
    clipStart: startIso,
    clipEnd: last,
    px,
    gw: scale === 'year' ? 720 : span * px,
    span,
  };
}

// 专注模式只覆盖显示层：不改 reducer 里的 leftHidden / panelOpen，退出即恢复进入前状态
export function ganttChrome(
  ui: Pick<GanttUiState, 'leftHidden' | 'panelOpen'>,
  focus: boolean,
): Pick<GanttUiState, 'leftHidden' | 'panelOpen'> {
  return { leftHidden: focus || ui.leftHidden, panelOpen: !focus && ui.panelOpen };
}

export function ganttViewForWidth(
  baseV: GanttView,
  leftW: number,
  scrollWidth: number,
): GanttView {
  const avail = scrollWidth - leftW;
  return scrollWidth > 0 && avail > baseV.gw
    ? { ...baseV, px: avail / baseV.span, gw: avail }
    : baseV;
}

export type GanttStats = {
  total: number;
  idle: number;
  run: number;
  done: number;
  rate: string;
  lateRate: string;
  late: number;
};

export function gtStats(projects: Pick<GanttProject, 'status' | 'lag'>[]): GanttStats {
  let idle = 0;
  let run = 0;
  let done = 0;
  let late = 0;
  projects.forEach((p) => {
    if (p.status === '已完成') done++;
    else if (isRunStatus(p.status)) run++;
    else idle++;
    if (p.lag > 0) late++;
  });
  const total = projects.length;
  const pct = (n: number) => (total ? `${Math.round((n / total) * 100)}%` : '—');
  return { total, idle, run, done, rate: pct(done), lateRate: pct(late), late };
}

export type GtPlacement =
  | {
      kind: 'bar';
      left: number;
      width: number;
      contL: boolean;
      contR: boolean;
    }
  | { kind: 'mark'; left: number };

export function gtRange(
  s: string,
  e: string,
  V: GanttView,
): { left: number; width: number; contL: boolean; contR: boolean } | null {
  if (!s || !e || s > e) return null;
  if (e < V.clipStart || s > V.clipEnd) return null;
  const cs = s < V.clipStart ? V.clipStart : s;
  const ce = e > V.clipEnd ? V.clipEnd : e;
  return {
    left: Math.round((dayNum(cs) - dayNum(V.start)) * V.px) + 1,
    width: Math.max(Math.round((dayNum(ce) - dayNum(cs) + 1) * V.px) - 2, 4),
    contL: s < V.clipStart,
    contR: e > V.clipEnd,
  };
}

export function gtPlacement(
  s: string,
  e: string,
  markDate: string,
  V: GanttView,
): GtPlacement | null {
  if (s && e) {
    const r = gtRange(s, e, V);
    if (!r) return null;
    return { kind: 'bar', ...r };
  }
  if (markDate && markDate >= V.clipStart && markDate <= V.clipEnd) {
    const mx = (dayNum(markDate) - dayNum(V.start)) * V.px + V.px / 2;
    return { kind: 'mark', left: mx - 8 };
  }
  return null;
}


export type GanttFocus = { from: string; to: string; day: string };

export type GanttJumpTarget =
  | { kind: 'month'; year: number; month: number }
  | { kind: 'quarter'; year: number; quarter: number }
  | { kind: 'year'; year: number }
  | { kind: 'day'; date: string };

export function ganttJump(target: GanttJumpTarget): { anchor: string; focus: GanttFocus } {
  if (target.kind === 'month') {
    const anchor = gtDate(target.year, target.month, 1);
    return {
      anchor,
      focus: {
        from: anchor,
        to: gtDate(target.year, target.month, daysInMonth(target.year, target.month)),
        day: anchor,
      },
    };
  }
  if (target.kind === 'quarter') {
    const sm = (target.quarter - 1) * 3 + 1;
    const em = sm + 2;
    const anchor = gtDate(target.year, sm, 1);
    return {
      anchor,
      focus: {
        from: anchor,
        to: gtDate(target.year, em, daysInMonth(target.year, em)),
        day: anchor,
      },
    };
  }
  if (target.kind === 'year') {
    const anchor = `${target.year}-01-01`;
    return {
      anchor,
      focus: { from: anchor, to: `${target.year}-12-31`, day: anchor },
    };
  }
  return {
    anchor: `${target.date.slice(0, 7)}-01`,
    focus: { from: target.date, to: target.date, day: target.date },
  };
}

export function ganttDataMonths(
  projects: Pick<GanttProject, 'planStart' | 'planEnd'>[],
): string[] {
  const set = new Set<string>();
  for (const p of projects) {
    let s = p.planStart;
    let e = p.planEnd;
    if (!s || !e) continue;
    if (s > e) [s, e] = [e, s];
    let y = Number(s.slice(0, 4));
    let m = Number(s.slice(5, 7));
    const ey = Number(e.slice(0, 4));
    const em = Number(e.slice(5, 7));
    while (y < ey || (y === ey && m <= em)) {
      set.add(`${y}-${String(m).padStart(2, '0')}`);
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
  }
  return [...set].sort();
}

export function ganttFocusHit(focus: GanttFocus | null, a: string, b: string): boolean {
  if (!focus) return false;
  const from = focus.from < focus.to ? focus.from : focus.to;
  const to = focus.from < focus.to ? focus.to : focus.from;
  return a <= to && b >= from;
}

export function ganttFocusBand(
  focus: GanttFocus | null,
  V: GanttView,
  leftOff: number,
): { left: number; width: number } | null {
  if (!focus) return null;
  const from = focus.from < focus.to ? focus.from : focus.to;
  const to = focus.from < focus.to ? focus.to : focus.from;
  const cs = from < V.clipStart ? V.clipStart : from;
  const ce = to > V.clipEnd ? V.clipEnd : to;
  if (cs > ce) return null;
  const minWidth = V.scale === 'year' && from === to ? 10 : 3;
  return {
    left: leftOff + (dayNum(cs) - dayNum(V.start)) * V.px,
    width: Math.max(Math.round((dayNum(ce) - dayNum(cs) + 1) * V.px), minWidth),
  };
}

export function ganttScrollLeft(
  focus: GanttFocus | null,
  V: GanttView,
  scrollWidth: number,
  clientWidth: number,
): number {
  if (!focus) return 0;
  if (focus.day < V.clipStart || focus.day > V.clipEnd) return 0;
  const x = (dayNum(focus.day) - dayNum(V.start)) * V.px;
  const max = Math.max(0, scrollWidth - clientWidth);
  return Math.max(0, Math.min(max, Math.round(x <= 0 ? 0 : x - 16)));
}

export function ganttEarliestBarLeft(
  projects: GanttProject[],
  hideDone: boolean,
  V: GanttView,
): number | null {
  let earliest: number | null = null;
  for (const p of visibleGanttProjects(projects, hideDone)) {
    const placement = gtPlacement(p.planStart, p.planEnd, p.planEnd, V);
    if (placement?.kind !== 'bar') continue;
    earliest = earliest === null ? placement.left : Math.min(earliest, placement.left);
  }
  return earliest;
}

export function ganttTodayScrollLeft(
  todayLeft: number,
  leftOff: number,
  scrollWidth: number,
  clientWidth: number,
  earliestBarLeft: number | null = null,
): number {
  if (!clientWidth || todayLeft <= 0) return 0;
  const margin = Math.min(96, Math.max(16, Math.floor(clientWidth / 4)));
  const rightLimit = clientWidth - margin;
  if (todayLeft >= leftOff && todayLeft <= rightLimit) return 0;
  const max = Math.max(0, scrollWidth - clientWidth);
  const target = Math.max(0, Math.min(max, Math.round(todayLeft - rightLimit)));
  if (earliestBarLeft === null) return target;
  return Math.max(0, Math.min(target, earliestBarLeft));
}

export const GANTT_HEAD_PAN_THRESHOLD = 4;

export type GanttHeadPan = {
  startX: number;
  startLeft: number;
  active: boolean;
};

export function ganttHeadPanStart(startX: number, startLeft: number): GanttHeadPan {
  return { startX, startLeft, active: false };
}

export function ganttHeadPanMove(
  pan: GanttHeadPan,
  clientX: number,
  scrollWidth: number,
  clientWidth: number,
): { pan: GanttHeadPan; scrollLeft: number | null } {
  const dx = clientX - pan.startX;
  if (!pan.active && Math.abs(dx) <= GANTT_HEAD_PAN_THRESHOLD) {
    return { pan, scrollLeft: null };
  }
  const max = Math.max(0, scrollWidth - clientWidth);
  return {
    pan: pan.active ? pan : { ...pan, active: true },
    scrollLeft: Math.max(0, Math.min(max, Math.round(pan.startLeft - dx))),
  };
}
