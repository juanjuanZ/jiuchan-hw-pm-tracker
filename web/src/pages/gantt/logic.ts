import type { NodeStatus, ProjectNode, ProjectRow, ProjectStatus } from '../../api/types';

export type GanttScale = 'month' | 'quarter' | 'year';

export const DUE_SOON_DAYS = 7;
export const GT_LW = 480;
export const GT_DW = 30;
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
  owner: string;
  status: NodeStatus;
  plan: string;
  actual: string;
  pstart: string;
  nodeProgress: number | null;
};

export type GanttProject = {
  id: number;
  code: string;
  name: string;
  status: ProjectStatus;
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

export function gtMonday(iso: string): string {
  return addDays(iso, -((gtDow(iso) + 6) % 7));
}

export function formatProgress(value: number | null): string {
  return value === null ? '—' : `${value}%`;
}

export function toGanttNode(node: ProjectNode): GanttNode {
  return {
    seq: node.node_no,
    name: node.name,
    owner: (node.owner_name ?? '').trim(),
    status: node.status,
    plan: node.plan_date ?? '',
    actual: node.actual_date ?? '',
    pstart: node.plan_start_date ?? '',
    nodeProgress: node.node_progress ?? null,
  };
}

export function toGanttProject(row: ProjectRow, nodes: ProjectNode[]): GanttProject {
  return {
    id: row.id,
    code: row.project_no,
    name: row.name,
    status: row.status,
    planStart: row.plan_start_date ?? '',
    planEnd: row.plan_finish_date ?? '',
    actual: row.actual_finish_date ?? '',
    progress: formatProgress(row.progress_pct),
    progressPct: row.progress_pct,
    lag: row.lagging_nodes,
    nodes: nodes.map(toGanttNode).sort((a, b) => a.seq - b.seq),
  };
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

export function projectBarClass(p: Pick<GanttProject, 'status' | 'lag'>): string {
  const state = p.status === '已完成' ? 'is-done' : isRunStatus(p.status) ? 'is-run' : 'is-idle';
  return `gt-pbar ${state}${p.lag > 0 && p.status !== '已完成' ? ' is-alert' : ''}`;
}

export function nodeBarClass(n: Pick<GanttNode, 'status'>, late: boolean): string {
  const state =
    n.status === '已完成' ? 'is-done' : late ? 'is-late' : n.status === '进行中' ? 'is-run' : 'is-idle';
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

export type GanttUiState = {
  scale: GanttScale;
  ganttMonth: string;
  open: Record<number, boolean>;
  leftHidden: boolean;
  hideDone: boolean;
};

export type GanttUiAction =
  | { type: 'scale'; value: GanttScale }
  | { type: 'shift'; delta: number }
  | { type: 'today'; today: string }
  | { type: 'left' }
  | { type: 'hideDone'; checked: boolean }
  | { type: 'project'; id: number };

export function initGanttUi(today: string): GanttUiState {
  return {
    scale: 'month',
    ganttMonth: today.slice(0, 7),
    open: {},
    leftHidden: false,
    hideDone: false,
  };
}

let savedGanttUi: GanttUiState | null = null;

export function saveGanttUi(state: GanttUiState): void {
  savedGanttUi = { ...state, open: { ...state.open } };
}

export function loadGanttUi(): GanttUiState | null {
  return savedGanttUi ? { ...savedGanttUi, open: { ...savedGanttUi.open } } : null;
}

export function clearGanttUi(): void {
  savedGanttUi = null;
}

function isGanttScale(value: unknown): value is GanttScale {
  return value === 'month' || value === 'quarter' || value === 'year';
}

export function initialGanttUi(today: string, saved: unknown): GanttUiState {
  if (!saved || typeof saved !== 'object') return initGanttUi(today);
  const s = saved as Record<string, unknown>;
  const { scale, ganttMonth, open, leftHidden, hideDone } = s;
  if (
    !isGanttScale(scale) ||
    typeof ganttMonth !== 'string' ||
    !/^\d{4}-\d{2}$/.test(ganttMonth) ||
    typeof leftHidden !== 'boolean' ||
    typeof hideDone !== 'boolean' ||
    !open ||
    typeof open !== 'object' ||
    Array.isArray(open) ||
    !Object.values(open).every((v) => typeof v === 'boolean')
  ) {
    return initGanttUi(today);
  }
  return {
    scale,
    ganttMonth,
    open: { ...(open as Record<number, boolean>) },
    leftHidden,
    hideDone,
  };
}

export function ganttUiReducer(state: GanttUiState, action: GanttUiAction): GanttUiState {
  switch (action.type) {
    case 'scale':
      return { ...state, scale: action.value };
    case 'shift':
      return {
        ...state,
        ganttMonth: shiftGanttRange(state.ganttMonth, state.scale, action.delta),
      };
    case 'today':
      return { ...state, ganttMonth: action.today.slice(0, 7) };
    case 'left':
      return { ...state, leftHidden: !state.leftHidden };
    case 'hideDone':
      return { ...state, hideDone: action.checked };
    case 'project':
      return { ...state, open: { ...state.open, [action.id]: !state.open[action.id] } };
  }
}

export type GanttView = {
  scale: GanttScale;
  y: number;
  m?: number;
  q?: number;
  sm?: number;
  first: string;
  last: string;
  label: string;
  start: string;
  clipStart: string;
  clipEnd: string;
  px: number;
  gw: number;
  span: number;
  total?: number;
  days?: number;
  weeks?: number;
};

export function gtView(scale: GanttScale, ganttMonth: string): GanttView {
  const y = Number(ganttMonth.slice(0, 4));
  const m = Number(ganttMonth.slice(5, 7));
  if (scale === 'quarter') {
    const q = Math.floor((m - 1) / 3) + 1;
    const sm = (q - 1) * 3 + 1;
    const first = gtDate(y, sm, 1);
    const last = gtDate(y, sm + 2, daysInMonth(y, sm + 2));
    const gs = gtMonday(first);
    const ge = addDays(gtMonday(last), 6);
    const gridDays = dayNum(ge) - dayNum(gs) + 1;
    const pd = 7;
    return {
      scale,
      y,
      q,
      sm,
      first,
      last,
      label: `${y}年Q${q}`,
      start: gs,
      clipStart: first,
      clipEnd: last,
      px: pd,
      gw: gridDays * pd,
      span: gridDays,
      weeks: gridDays / 7,
      days: 0,
    };
  }
  if (scale === 'year') {
    const first = gtDate(y, 1, 1);
    const last = gtDate(y, 12, 31);
    const total = dayNum(last) - dayNum(first) + 1;
    const ygw = 720;
    return {
      scale,
      y,
      first,
      last,
      label: `${y}年`,
      start: first,
      clipStart: first,
      clipEnd: last,
      px: ygw / total,
      gw: ygw,
      span: total,
      total,
      days: 0,
    };
  }
  const md = daysInMonth(y, m);
  const first = gtDate(y, m, 1);
  const last = gtDate(y, m, md);
  return {
    scale: 'month',
    y,
    m,
    first,
    last,
    label: `${y}年${m}月`,
    start: first,
    clipStart: first,
    clipEnd: last,
    px: GT_DW,
    gw: md * GT_DW,
    span: md,
    days: md,
  };
}

export function shiftGanttMonth(ganttMonth: string, delta: number): string {
  const y = Number(ganttMonth.slice(0, 4));
  const m = Number(ganttMonth.slice(5, 7));
  const total = y * 12 + (m - 1) + delta;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12 + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

export function shiftGanttRange(ganttMonth: string, scale: GanttScale, delta: number): string {
  const mul = scale === 'quarter' ? 3 : scale === 'year' ? 12 : 1;
  return shiftGanttMonth(ganttMonth, delta * mul);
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
      fillPct: number | null;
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
  fillPct: number | null = null,
): GtPlacement | null {
  if (s && e) {
    const r = gtRange(s, e, V);
    if (!r) return null;
    let fillWidthPct: number | null = null;
    const cs = s < V.clipStart ? V.clipStart : s;
    const ce = e > V.clipEnd ? V.clipEnd : e;
    if (fillPct != null && fillPct > 0) {
      const totalD = dayNum(e) - dayNum(s) + 1;
      const fillEnd = addDays(s, Math.max(0, Math.round((totalD * fillPct) / 100) - 1));
      if (fillEnd >= cs) {
        const fw = (Math.min(dayNum(fillEnd), dayNum(ce)) - dayNum(cs) + 1) * V.px - 2;
        fillWidthPct = Math.round(Math.max(0, Math.min(1, fw / r.width)) * 100);
      }
    }
    return { kind: 'bar', ...r, fillPct: fillWidthPct };
  }
  if (markDate && markDate >= V.clipStart && markDate <= V.clipEnd) {
    const mx = (dayNum(markDate) - dayNum(V.start)) * V.px + V.px / 2;
    return { kind: 'mark', left: mx - 8 };
  }
  return null;
}
