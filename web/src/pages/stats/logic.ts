import { formatOwnerDisplay } from '../../ownerDisplay';
import type {
  CurrentStage,
  NodeStatus,
  OverdueHistoryItem,
  ProjectNode,
  ProjectRow,
  ProjectStatus,
} from '../../api/types';
import { OWNER_ROLES } from '../../api/types';
import {
  DUE_SOON_DAYS,
  addDays,
  dayNum,
  daysInMonth,
  formatProgress,
  gtDate,
  isRunStatus,
  todayShanghai,
} from '../gantt/logic';

export { formatProgress, isRunStatus, todayShanghai };

export const STATS_RANGES = ['month', 'quarter', 'year', 'all'] as const;
export type StatsRange = (typeof STATS_RANGES)[number] | 'custom';
export const STATS_RANGE_LABELS: Record<StatsRange, string> = {
  month: '本月',
  quarter: '本季',
  year: '本年',
  all: '全部',
  custom: '自定义',
};

export const PROJECT_STATUSES: ProjectStatus[] = [
  '进行中',
  '后续工作',
  '暂停中',
  '已完成',
  '停止',
];
export const CURRENT_STAGES: CurrentStage[] = ['立项', 'EVT', 'DVT', '全部阶段完成'];

export const TREND_MODES = ['month', 'quarter'] as const;
export type TrendMode = (typeof TREND_MODES)[number];
export const TREND_SPANS = [6, 12] as const;
export type TrendSpan = (typeof TREND_SPANS)[number];
export type TrendMetric =
  | 'newProjects'
  | 'doneProjects'
  | 'doneNodes'
  | 'dueNodes'
  | 'everOverdue';

export const RISK_SORTS = ['overdue', 'owner', 'role', 'project'] as const;
export type RiskSort = (typeof RISK_SORTS)[number];
export const RISK_SORT_LABELS: Record<RiskSort, string> = {
  overdue: '按逾期天数',
  owner: '按负责人',
  role: '按岗位',
  project: '按项目',
};

export const STATS_CAVEAT =
  '口径限制：历史超期无留痕不还原，超期看「风险与卡点」当前快照；未填实际完成日的已完成节点不计入完成趋势。';

export const OVERDUE_HISTORY_CAVEAT =
  '历史逾期自 v0.13.0 起完整记录；更早仅回填已完成曾逾期';

export type StatsFilters = {
  range: StatsRange;
  customStart: string;
  customEnd: string;
  projectId: number | null;
  owner: string;
  role: string;
  status: ProjectStatus | null;
};

export const DEFAULT_STATS_FILTERS: StatsFilters = {
  range: 'year',
  customStart: '',
  customEnd: '',
  projectId: null,
  owner: '',
  role: '',
  status: null,
};

export const CLEARED_STATS_FILTERS: StatsFilters = {
  range: 'all',
  customStart: '',
  customEnd: '',
  projectId: null,
  owner: '',
  role: '',
  status: null,
};

export type StatsProject = { row: ProjectRow; nodes: ProjectNode[] };
export type DateBounds = { start: string; end: string } | null;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function cmpText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function dateKey(value: string | null | undefined): string {
  if (!value) return '';
  const d = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && addDays(d, 0) === d ? d : '';
}

export function inBounds(value: string | null | undefined, bounds: DateBounds): boolean {
  const d = dateKey(value);
  if (!d) return false;
  if (!bounds) return true;
  return d >= bounds.start && d <= bounds.end;
}

export function cleanOwner(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  return trimmed === '—' ? '' : trimmed;
}

export function nodeRole(node: Pick<ProjectNode, 'owner_role'>): string {
  return (node.owner_role ?? '').trim();
}

export function projectRole(row: Pick<ProjectRow, 'owner_role'>): string {
  return (row.owner_role ?? '').trim();
}

export function ownerLabel(name: string | null | undefined, role: string): string {
  return formatOwnerDisplay(name, role, '未指派');
}

function monthPeriod(y: number, m: number): Period {
  return {
    key: `${y}-${pad2(m)}`,
    label: `${y} 年 ${m} 月`,
    start: gtDate(y, m, 1),
    end: gtDate(y, m, daysInMonth(y, m)),
  };
}

function quarterPeriod(y: number, qStart: number): Period {
  const q = Math.floor((qStart - 1) / 3) + 1;
  const endMonth = qStart + 2;
  return {
    key: `${y}-Q${q}`,
    label: `${y} 年 Q${q}`,
    start: gtDate(y, qStart, 1),
    end: gtDate(y, endMonth, daysInMonth(y, endMonth)),
  };
}

function periodAt(today: string, mode: TrendMode, offset: number): Period {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  if (mode === 'month') {
    const total = y * 12 + (m - 1) + offset;
    const py = Math.floor(total / 12);
    const pm = total - py * 12 + 1;
    return monthPeriod(py, pm);
  }
  const idx = y * 4 + Math.floor((m - 1) / 3) + offset;
  const py = Math.floor(idx / 4);
  const pq = idx - py * 4;
  return quarterPeriod(py, pq * 3 + 1);
}

function customBounds(start: string, end: string): DateBounds {
  if (
    !start ||
    !end ||
    dateKey(start) !== start ||
    dateKey(end) !== end ||
    start > end
  ) {
    return null;
  }
  return { start, end };
}

export function statsRangeLabel(
  range: StatsRange,
  customStart = '',
  customEnd = '',
): string {
  if (range !== 'custom') return STATS_RANGE_LABELS[range];
  const bounds = customBounds(customStart, customEnd);
  return bounds ? `自定义 ${bounds.start} 至 ${bounds.end}` : '自定义';
}

export function rangeBounds(
  range: StatsRange,
  today: string,
  customStart = '',
  customEnd = '',
): DateBounds {
  if (range === 'custom') return customBounds(customStart, customEnd);
  if (range === 'all') return null;
  if (range === 'year') {
    const y = today.slice(0, 4);
    return { start: `${y}-01-01`, end: `${y}-12-31` };
  }
  const p = periodAt(today, range, 0);
  return { start: p.start, end: p.end };
}

export type ComparisonRanges = {
  current: DateBounds;
  previous: DateBounds | null;
  currentLabel: string;
  previousLabel: string;
};

export function comparisonRanges(
  range: StatsRange,
  today: string,
  customStart = '',
  customEnd = '',
): ComparisonRanges {
  if (range === 'custom') {
    return {
      current: customBounds(customStart, customEnd),
      previous: null,
      currentLabel: statsRangeLabel('custom', customStart, customEnd),
      previousLabel: '不对比',
    };
  }
  if (range === 'all') {
    return { current: null, previous: null, currentLabel: '全部', previousLabel: '上期' };
  }
  if (range === 'year') {
    const y = Number(today.slice(0, 4));
    return {
      current: { start: `${y}-01-01`, end: `${y}-12-31` },
      previous: { start: `${y - 1}-01-01`, end: `${y - 1}-12-31` },
      currentLabel: '本年',
      previousLabel: '上年',
    };
  }
  const cur = periodAt(today, range, 0);
  const prev = periodAt(today, range, -1);
  return {
    current: { start: cur.start, end: cur.end },
    previous: { start: prev.start, end: prev.end },
    currentLabel: range === 'month' ? '本月' : '本季',
    previousLabel: range === 'month' ? '上月' : '上季',
  };
}

export type Period = { key: string; label: string; start: string; end: string };

export function recentPeriods(
  today: string,
  mode: TrendMode,
  span: number,
): Period[] {
  const out: Period[] = [];
  for (let i = span - 1; i >= 0; i--) out.push(periodAt(today, mode, -i));
  return out;
}

export function projectMatchesFilters(
  project: StatsProject,
  filters: StatsFilters,
): boolean {
  const { row, nodes } = project;
  if (filters.projectId !== null && row.id !== filters.projectId) return false;
  if (filters.status && row.status !== filters.status) return false;
  if (filters.owner) {
    const person = cleanOwner(filters.owner);
    const hit =
      cleanOwner(row.owner) === person ||
      nodes.some((n) => cleanOwner(n.owner_name) === person);
    if (!hit) return false;
  }
  if (filters.role) {
    const hit =
      projectRole(row) === filters.role ||
      nodes.some((n) => nodeRole(n) === filters.role);
    if (!hit) return false;
  }
  return true;
}

export function filteredProjects(
  projects: StatsProject[],
  filters: StatsFilters,
): StatsProject[] {
  return projects.filter((p) => projectMatchesFilters(p, filters));
}

export function nodeMatchesFilters(
  node: ProjectNode,
  filters: StatsFilters,
): boolean {
  if (filters.owner && cleanOwner(node.owner_name) !== cleanOwner(filters.owner)) {
    return false;
  }
  if (filters.role && nodeRole(node) !== filters.role) return false;
  return true;
}

export function isApplicable(node: ProjectNode): boolean {
  return node.status !== '不适用';
}

export function isUnfinishedStatus(status: NodeStatus): boolean {
  return status === '未开始' || status === '进行中';
}

export function overdueDays(
  node: Pick<ProjectNode, 'status' | 'plan_date'>,
  today: string,
): number {
  if (!isUnfinishedStatus(node.status)) return 0;
  const plan = dateKey(node.plan_date);
  if (!plan || plan >= today) return 0;
  return dayNum(today) - dayNum(plan);
}

export function isDueSoon(
  node: Pick<ProjectNode, 'status' | 'plan_date'>,
  today: string,
): boolean {
  if (!isUnfinishedStatus(node.status)) return false;
  const plan = dateKey(node.plan_date);
  if (!plan) return false;
  return plan >= today && plan <= addDays(today, DUE_SOON_DAYS);
}

export type NodeDetail = {
  projectId: number;
  projectNo: string;
  projectName: string;
  nodeNo: number;
  nodeName: string;
  phase: string;
  status: NodeStatus;
  ownerName: string;
  ownerRole: string;
  owner: string;
  planDate: string;
  actualStartDate: string;
  actualDate: string;
  overdueDays: number;
  dueSoon: boolean;
  applicable: boolean;
};

export function compareNodeDetail(a: NodeDetail, b: NodeDetail): number {
  return cmpText(a.projectNo, b.projectNo) || a.nodeNo - b.nodeNo;
}

export function collectNodeDetails(
  projects: StatsProject[],
  filters: StatsFilters,
  today: string,
): NodeDetail[] {
  const out: NodeDetail[] = [];
  for (const { row, nodes } of projects) {
    for (const node of nodes) {
      if (!nodeMatchesFilters(node, filters)) continue;
      const ownerName = cleanOwner(node.owner_name);
      const role = nodeRole(node);
      out.push({
        projectId: row.id,
        projectNo: row.project_no,
        projectName: row.name,
        nodeNo: node.node_no,
        nodeName: node.name,
        phase: node.phase,
        status: node.status,
        ownerName,
        ownerRole: role,
        owner: ownerLabel(node.owner_name, role),
        planDate: dateKey(node.plan_date),
        actualStartDate: dateKey(node.actual_start_date),
        actualDate: dateKey(node.actual_date),
        overdueDays: overdueDays(node, today),
        dueSoon: isDueSoon(node, today),
        applicable: node.status !== '不适用',
      });
    }
  }
  return out;
}

export function formatPct(n: number, d: number): string {
  if (!d) return '—';
  return `${Math.round((n / d) * 1000) / 10}%`;
}

export function formatAvgPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${Math.round(value * 10) / 10}%`;
}

export type StatusCount = { status: ProjectStatus; count: number; pct: string };
export type StageCount = { stage: CurrentStage; count: number };

export type ProjectProgressStats = {
  total: number;
  statusCounts: StatusCount[];
  avgCompletion: string;
  avgCompletionValue: number | null;
  stageCounts: StageCount[];
  laggingProjects: number;
  laggingNodes: number;
  onTimeCount: number;
  onTimeTotal: number;
  onTimeRate: string;
  periodNew: number;
  periodDone: number;
};

export function computeProjectProgress(
  projects: StatsProject[],
  filters: StatsFilters,
  today: string,
): ProjectProgressStats {
  const rows = filteredProjects(projects, filters).map((p) => p.row);
  const total = rows.length;
  const statusCounts = PROJECT_STATUSES.map((status) => {
    const count = rows.filter((r) => r.status === status).length;
    return { status, count, pct: formatPct(count, total) };
  });
  const pcts = rows
    .map((r) => r.progress_pct)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgValue = pcts.length ? pcts.reduce((a, b) => a + b, 0) / pcts.length : null;
  const stageCounts = CURRENT_STAGES.map((stage) => ({
    stage,
    count: rows.filter((r) => r.current_stage === stage).length,
  }));
  const overdueDetails = collectNodeDetails(
    filteredProjects(projects, filters),
    filters,
    today,
  ).filter((d) => d.overdueDays > 0);
  const completed = rows.filter(
    (r) => r.status === '已完成' && !!dateKey(r.actual_finish_date),
  );
  const onTimeCount = completed.filter((r) => {
    const plan = dateKey(r.plan_finish_date);
    const actual = dateKey(r.actual_finish_date);
    return !!plan && actual <= plan;
  }).length;
  const bounds = rangeBounds(filters.range, today, filters.customStart, filters.customEnd);
  return {
    total,
    statusCounts,
    avgCompletion: formatAvgPct(avgValue),
    avgCompletionValue: avgValue,
    stageCounts,
    laggingProjects: new Set(overdueDetails.map((d) => d.projectId)).size,
    laggingNodes: overdueDetails.length,
    onTimeCount,
    onTimeTotal: completed.length,
    onTimeRate: formatPct(onTimeCount, completed.length),
    periodNew: rows.filter((r) => inBounds(r.created_at, bounds)).length,
    periodDone: completed.filter((r) => inBounds(r.actual_finish_date, bounds)).length,
  };
}

export type ProjectDrillKind =
  | { type: 'all' }
  | { type: 'status'; status: ProjectStatus }
  | { type: 'completion' }
  | { type: 'stage'; stage: CurrentStage }
  | { type: 'lagging' }
  | { type: 'onTime' }
  | { type: 'periodNew' }
  | { type: 'periodDone' };

export function drillProjects(
  projects: StatsProject[],
  filters: StatsFilters,
  kind: ProjectDrillKind,
  today: string,
): ProjectRow[] {
  const rows = filteredProjects(projects, filters).map((p) => p.row);
  const bounds = rangeBounds(filters.range, today, filters.customStart, filters.customEnd);
  switch (kind.type) {
    case 'all':
      return rows;
    case 'status':
      return rows.filter((r) => r.status === kind.status);
    case 'completion':
      return rows.filter((r) => r.progress_pct !== null);
    case 'stage':
      return rows.filter((r) => r.current_stage === kind.stage);
    case 'lagging': {
      const overdueIds = new Set(
        collectNodeDetails(filteredProjects(projects, filters), filters, today)
          .filter((d) => d.overdueDays > 0)
          .map((d) => d.projectId),
      );
      return rows.filter((r) => overdueIds.has(r.id));
    }
    case 'onTime':
      return rows.filter((r) => {
        if (r.status !== '已完成' || !dateKey(r.actual_finish_date)) return false;
        const plan = dateKey(r.plan_finish_date);
        return !!plan && dateKey(r.actual_finish_date) <= plan;
      });
    case 'periodNew':
      return rows.filter((r) => inBounds(r.created_at, bounds));
    case 'periodDone':
      return rows.filter(
        (r) =>
          r.status === '已完成' &&
          !!dateKey(r.actual_finish_date) &&
          inBounds(r.actual_finish_date, bounds),
      );
  }
}

export function pickProjects(
  projects: StatsProject[],
  ids: number[],
): ProjectRow[] {
  const set = new Set(ids);
  return projects.filter((p) => set.has(p.row.id)).map((p) => p.row);
}

export type NodeMetric = 'all' | 'notStarted' | 'running' | 'done' | 'overdue' | 'dueSoon';

export function metricNodes(nodes: NodeDetail[], metric: NodeMetric): NodeDetail[] {
  let out: NodeDetail[];
  switch (metric) {
    case 'all':
      out = nodes;
      break;
    case 'notStarted':
      out = nodes.filter((n) => n.status === '未开始');
      break;
    case 'running':
      out = nodes.filter((n) => n.status === '进行中');
      break;
    case 'done':
      out = nodes.filter((n) => n.status === '已完成');
      break;
    case 'overdue':
      out = nodes.filter((n) => n.overdueDays > 0);
      break;
    case 'dueSoon':
      out = nodes.filter((n) => n.dueSoon);
      break;
  }
  return [...out].sort(compareNodeDetail);
}

export type HumanPersonRow = {
  key: string;
  name: string;
  projectIds: number[];
  projectCount: number;
  nodeCount: number;
  notStarted: number;
  running: number;
  done: number;
  overdue: number;
  dueSoon: number;
  nextDue: NodeDetail | null;
  nodes: NodeDetail[];
};

export function nextDueText(node: NodeDetail | null): string {
  if (!node) return '—';
  return `${node.projectNo} ${node.projectName} · #${node.nodeNo} ${node.nodeName} · ${node.planDate}`;
}

export type HumanMetric =
  | 'nodes'
  | 'notStarted'
  | 'running'
  | 'done'
  | 'overdue'
  | 'dueSoon';

export function computeHumanByPerson(
  projects: StatsProject[],
  filters: StatsFilters,
  today: string,
): HumanPersonRow[] {
  const matched = filteredProjects(projects, filters);
  const details = collectNodeDetails(matched, filters, today)
    .filter((d) => d.applicable && !!d.ownerName)
    .sort(compareNodeDetail);
  if (details.length === 0) return [];
  const groups = new Map<string, NodeDetail[]>();
  for (const d of details) {
    const list = groups.get(d.ownerName);
    if (list) list.push(d);
    else groups.set(d.ownerName, [d]);
  }
  const rows: HumanPersonRow[] = [];
  for (const [key, nodes] of groups) {
    const projectIds = new Set<number>();
    for (const { row } of matched) {
      if (cleanOwner(row.owner) === key) projectIds.add(row.id);
    }
    for (const n of nodes) projectIds.add(n.projectId);
    const dueCandidates = nodes
      .filter((n) => isUnfinishedStatus(n.status) && !!n.planDate)
      .sort(
        (a, b) => cmpText(a.planDate, b.planDate) || compareNodeDetail(a, b),
      );
    rows.push({
      key,
      name: key,
      projectIds: [...projectIds],
      projectCount: projectIds.size,
      nodeCount: nodes.length,
      notStarted: nodes.filter((n) => n.status === '未开始').length,
      running: nodes.filter((n) => n.status === '进行中').length,
      done: nodes.filter((n) => n.status === '已完成').length,
      overdue: nodes.filter((n) => n.overdueDays > 0).length,
      dueSoon: nodes.filter((n) => n.dueSoon).length,
      nextDue: dueCandidates[0] ?? null,
      nodes,
    });
  }
  rows.sort((a, b) => b.overdue - a.overdue || cmpText(a.key, b.key));
  return rows;
}

export type HumanRoleRow = {
  role: string;
  nodes: NodeDetail[];
  nodeCount: number;
  done: number;
  running: number;
  notStarted: number;
  overdue: number;
  dueSoon: number;
  unassigned: number;
  peopleCount: number;
};

export function computeHumanByRole(
  projects: StatsProject[],
  filters: StatsFilters,
  today: string,
): HumanRoleRow[] {
  const matched = filteredProjects(projects, filters);
  const details = collectNodeDetails(matched, filters, today)
    .filter((d) => d.applicable)
    .sort(compareNodeDetail);
  if (details.length === 0) return [];
  const known: string[] = [...OWNER_ROLES];
  const extra = [...new Set(details.map((d) => d.ownerRole || '—'))]
    .filter((r) => !known.includes(r))
    .sort(cmpText);
  const roles = filters.role ? [filters.role] : [...known, ...extra];
  return roles.map((role) => {
    const nodes = details.filter((d) => (d.ownerRole || '—') === role);
    const people = new Set(nodes.map((n) => n.ownerName).filter(Boolean));
    return {
      role,
      nodes,
      nodeCount: nodes.length,
      done: nodes.filter((n) => n.status === '已完成').length,
      running: nodes.filter((n) => n.status === '进行中').length,
      notStarted: nodes.filter((n) => n.status === '未开始').length,
      overdue: nodes.filter((n) => n.overdueDays > 0).length,
      dueSoon: nodes.filter((n) => n.dueSoon).length,
      unassigned: nodes.filter((n) => !n.ownerName).length,
      peopleCount: people.size,
    };
  });
}

export type RiskOverdueItem = NodeDetail;

export function computeOverdueNodes(
  projects: StatsProject[],
  filters: StatsFilters,
  today: string,
  sort: RiskSort = 'overdue',
): RiskOverdueItem[] {
  const details = collectNodeDetails(filteredProjects(projects, filters), filters, today)
    .filter((d) => d.overdueDays > 0);
  return details.sort((a, b) => {
    if (sort === 'owner') {
      const ownerCmp = cmpOwner(a.ownerName, b.ownerName);
      return ownerCmp || b.overdueDays - a.overdueDays || compareNodeDetail(a, b);
    }
    if (sort === 'role') {
      return (
        cmpText(a.ownerRole, b.ownerRole) ||
        b.overdueDays - a.overdueDays ||
        compareNodeDetail(a, b)
      );
    }
    if (sort === 'project') {
      return cmpText(a.projectNo, b.projectNo) || a.nodeNo - b.nodeNo;
    }
    return (
      b.overdueDays - a.overdueDays ||
      cmpText(a.projectNo, b.projectNo) ||
      a.nodeNo - b.nodeNo
    );
  });
}

function cmpOwner(a: string, b: string): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return cmpText(a, b);
}

export function computeDueSoonNodes(
  projects: StatsProject[],
  filters: StatsFilters,
  today: string,
): NodeDetail[] {
  return collectNodeDetails(filteredProjects(projects, filters), filters, today)
    .filter((d) => d.dueSoon)
    .sort(
      (a, b) => cmpText(a.planDate, b.planDate) || compareNodeDetail(a, b),
    );
}

export type RiskLaggingProject = {
  projectId: number;
  projectNo: string;
  projectName: string;
  ownerName: string;
  ownerRole: string;
  owner: string;
  laggingCount: number;
  maxOverdueDays: number;
};

export function computeLaggingProjects(
  projects: StatsProject[],
  filters: StatsFilters,
  today: string,
): RiskLaggingProject[] {
  const matched = filteredProjects(projects, filters);
  const overdue = collectNodeDetails(matched, filters, today).filter(
    (d) => d.overdueDays > 0,
  );
  const byProject = new Map<number, NodeDetail[]>();
  for (const d of overdue) {
    const list = byProject.get(d.projectId);
    if (list) list.push(d);
    else byProject.set(d.projectId, [d]);
  }
  const out: RiskLaggingProject[] = [];
  for (const { row } of matched) {
    const nodes = byProject.get(row.id);
    if (!nodes || nodes.length === 0) continue;
    const role = projectRole(row);
    const ownerName = cleanOwner(row.owner);
    out.push({
      projectId: row.id,
      projectNo: row.project_no,
      projectName: row.name,
      ownerName,
      ownerRole: role,
      owner: ownerLabel(row.owner, role),
      laggingCount: nodes.length,
      maxOverdueDays: Math.max(...nodes.map((n) => n.overdueDays)),
    });
  }
  return out.sort(
    (a, b) =>
      b.maxOverdueDays - a.maxOverdueDays || cmpText(a.projectNo, b.projectNo),
  );
}

export type TrendPoint = {
  key: string;
  label: string;
  start: string;
  end: string;
  newProjects: number;
  doneProjects: number;
  doneNodes: number;
  dueNodes: number;
  everOverdue: number;
};

export type TrendComparisonItem = {
  metric: TrendMetric;
  label: string;
  current: number;
  previous: number | null;
  diff: number | null;
  arrow: '▲' | '▼' | '—';
};

export type TrendStats = {
  points: TrendPoint[];
  comparison: TrendComparisonItem[];
  currentLabel: string;
  previousLabel: string;
  caveat: string;
};

export const TREND_METRIC_LABELS: Record<TrendMetric, string> = {
  newProjects: '新增项目',
  doneProjects: '完成项目',
  doneNodes: '完成节点',
  dueNodes: '到期节点',
  everOverdue: '当期曾有逾期节点数',
};

function countNewProjects(rows: ProjectRow[], bounds: DateBounds): number {
  return rows.filter((r) => inBounds(r.created_at, bounds)).length;
}

function countDoneProjects(rows: ProjectRow[], bounds: DateBounds): number {
  return rows.filter(
    (r) =>
      r.status === '已完成' &&
      !!dateKey(r.actual_finish_date) &&
      inBounds(r.actual_finish_date, bounds),
  ).length;
}

function countDoneNodes(details: NodeDetail[], bounds: DateBounds): number {
  return details.filter(
    (d) =>
      d.applicable &&
      d.status === '已完成' &&
      !!d.actualDate &&
      inBounds(d.actualDate, bounds),
  ).length;
}

function countDueNodes(details: NodeDetail[], bounds: DateBounds): number {
  return details.filter(
    (d) => d.applicable && !!d.planDate && inBounds(d.planDate, bounds),
  ).length;
}

export function countEverOverdue(
  items: OverdueHistoryItem[],
  bounds: DateBounds,
  projectIds: Set<number>,
): number {
  const hit = new Set<number>();
  for (const item of items) {
    if (!projectIds.has(item.project_id)) continue;
    const start = dateKey(item.start_date);
    const end = dateKey(item.end_date);
    if (!start || !end) continue;
    if (bounds && !(start <= bounds.end && end >= bounds.start)) continue;
    hit.add(item.node_id);
  }
  return hit.size;
}

export function computeTrend(
  projects: StatsProject[],
  filters: StatsFilters,
  today: string,
  mode: TrendMode = 'month',
  span: TrendSpan = 6,
  overdueHistory: OverdueHistoryItem[] = [],
): TrendStats {
  const matched = filteredProjects(projects, filters);
  const rows = matched.map((p) => p.row);
  const details = collectNodeDetails(matched, filters, today);
  const projectIds = new Set(matched.map((p) => p.row.id));
  const points = recentPeriods(today, mode, span).map((p) => {
    const bounds = { start: p.start, end: p.end };
    return {
      ...p,
      newProjects: countNewProjects(rows, bounds),
      doneProjects: countDoneProjects(rows, bounds),
      doneNodes: countDoneNodes(details, bounds),
      dueNodes: countDueNodes(details, bounds),
      everOverdue: countEverOverdue(overdueHistory, bounds, projectIds),
    };
  });
  const ranges = comparisonRanges(filters.range, today, filters.customStart, filters.customEnd);
  const counters: Record<TrendMetric, (bounds: DateBounds) => number> = {
    newProjects: (b) => countNewProjects(rows, b),
    doneProjects: (b) => countDoneProjects(rows, b),
    doneNodes: (b) => countDoneNodes(details, b),
    dueNodes: (b) => countDueNodes(details, b),
    everOverdue: (b) => countEverOverdue(overdueHistory, b, projectIds),
  };
  const comparison = (
    Object.keys(counters) as TrendMetric[]
  ).map((metric): TrendComparisonItem => {
    const current = counters[metric](ranges.current);
    const previous = ranges.previous ? counters[metric](ranges.previous) : null;
    const diff = previous === null ? null : current - previous;
    return {
      metric,
      label: TREND_METRIC_LABELS[metric],
      current,
      previous,
      diff,
      arrow: diff === null ? '—' : diff > 0 ? '▲' : diff < 0 ? '▼' : '—',
    };
  });
  return {
    points,
    comparison,
    currentLabel: ranges.currentLabel,
    previousLabel: ranges.previousLabel,
    caveat: STATS_CAVEAT,
  };
}

export function diffLabel(diff: number | null): string {
  if (diff === null) return '—';
  if (diff > 0) return `▲ +${diff}`;
  if (diff < 0) return `▼ ${diff}`;
  return '— 0';
}

export function ownerOptions(projects: StatsProject[]): string[] {
  const set = new Set<string>();
  for (const { row, nodes } of projects) {
    const owner = cleanOwner(row.owner);
    if (owner) set.add(owner);
    for (const n of nodes) {
      const nodeOwner = cleanOwner(n.owner_name);
      if (nodeOwner) set.add(nodeOwner);
    }
  }
  return [...set].sort(cmpText);
}

export function roleOptions(projects: StatsProject[]): string[] {
  const known: string[] = [...OWNER_ROLES];
  const extra = new Set<string>();
  for (const { row, nodes } of projects) {
    const r = projectRole(row);
    if (r && !known.includes(r)) extra.add(r);
    for (const n of nodes) {
      const nr = nodeRole(n);
      if (nr && !known.includes(nr)) extra.add(nr);
    }
  }
  return [...known, ...[...extra].sort(cmpText)];
}

export function projectOptions(
  projects: StatsProject[],
): { id: number; label: string }[] {
  return projects
    .map((p) => ({ id: p.row.id, label: `${p.row.project_no} ${p.row.name}` }))
    .sort((a, b) => cmpText(a.label, b.label));
}

export function hasActiveStatsFilters(filters: StatsFilters): boolean {
  return (
    filters.range !== 'all' ||
    filters.projectId !== null ||
    filters.owner !== '' ||
    filters.role !== '' ||
    filters.status !== null
  );
}

export function statsErrorMessage(err: unknown): string {
  if (
    err &&
    typeof err === 'object' &&
    'status' in err &&
    (err as { status?: unknown }).status === 401
  ) {
    return '登录已失效，请重新登录';
  }
  return '加载失败，请重试';
}

export type TrendMetricSeries = {
  key: TrendMetric;
  label: string;
  className: string;
};

export const TREND_SERIES: TrendMetricSeries[] = [
  { key: 'newProjects', label: '新增项目', className: 'tc-new' },
  { key: 'doneProjects', label: '完成项目', className: 'tc-done-p' },
  { key: 'doneNodes', label: '完成节点', className: 'tc-done-n' },
  { key: 'dueNodes', label: '到期节点', className: 'tc-due' },
  { key: 'everOverdue', label: '当期曾有逾期节点数', className: 'tc-ovd' },
];

export function trendMax(points: TrendPoint[]): number {
  let max = 0;
  for (const p of points) {
    for (const s of TREND_SERIES) {
      if (p[s.key] > max) max = p[s.key];
    }
  }
  return Math.max(1, max);
}
