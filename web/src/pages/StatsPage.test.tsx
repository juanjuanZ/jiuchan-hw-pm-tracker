import * as React from 'react';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listProjects, logOperationExport } from '../api/client';
import { OWNER_ROLES, stageLabel, statusLabel, type OverdueHistoryItem } from '../api/types';
import Collapse from '../components/Collapse';
import PeriodPicker from '../components/PeriodPicker';
import Select from '../components/Select';
import StatsPage, {
  DrillDialog,
  StatsContent,
  statsExportDetail,
  statsExportSummary,
  TrendChart,
  loadStatsData,
  loadStatsPageData,
  type StatsContentProps,
} from './StatsPage';
import {
  CLEARED_STATS_FILTERS,
  DEFAULT_STATS_FILTERS,
  OVERDUE_HISTORY_CAVEAT,
  STATS_CAVEAT,
  collectNodeDetails,
  comparisonRanges,
  computeDueSoonNodes,
  computeHumanByPerson,
  computeHumanByRole,
  computeLaggingProjects,
  computeOverdueNodes,
  computeProjectProgress,
  computeTrend,
  countEverOverdue,
  diffLabel,
  drillProjects,
  filteredProjects,
  formatAvgPct,
  formatPct,
  hasActiveStatsFilters,
  isDueSoon,
  metricNodes,
  nextDueText,
  nodeRole,
  overdueDays,
  ownerLabel,
  ownerOptions,
  projectRole,
  projectOptions,
  rangeBounds,
  recentPeriods,
  roleOptions,
  statsErrorMessage,
  statsRangeLabel,
} from './stats/logic';
import {
  CSV_BOM,
  csvEscape,
  dueSoonTable,
  exportFileName,
  exportTableFile,
  laggingTable,
  overdueTable,
  personTable,
  projectTable,
  roleTable,
  tableToCsv,
  tableToXlsx,
  toCsv,
  trendTable,
} from './stats/export';
import { FIXED_TODAY, makeOverdueHistory, makeStatsProjects } from './stats/fixtures';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    logOperationExport: vi.fn(async () => ({ ok: true })),
  };
});

function section(html: string, label: string): string {
  const re = new RegExp(
    `<section[^>]*aria-label="${label}"[^>]*>([\\s\\S]*?)<\\/section>`,
  );
  const match = re.exec(html);
  if (!match) throw new Error(`section not found: ${label}`);
  return match[1];
}

type TestElement = ReactElement<Record<string, unknown>>;

const reactInternals = (
  React as unknown as {
    __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED: {
      ReactCurrentDispatcher: { current: unknown };
    };
  }
).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;

type HookFrame = { values: unknown[]; slot: number };

function makeHookDispatcher(frame: HookFrame) {
  return {
    useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
      const index = frame.slot++;
      let entry = frame.values[index] as { value: T } | undefined;
      if (!entry) {
        entry = {
          value: typeof initial === 'function' ? (initial as () => T)() : initial,
        };
        frame.values[index] = entry;
      }
      const set = (next: T | ((prev: T) => T)) => {
        entry!.value =
          typeof next === 'function' ? (next as (prev: T) => T)(entry!.value) : next;
      };
      return [entry.value, set];
    },
  };
}

function createStatsHarness(overrides: Partial<StatsContentProps> = {}) {
  const frame: HookFrame = { values: [], slot: 0 };
  let current!: TestElement;
  const render = () => {
    const prev = reactInternals.ReactCurrentDispatcher.current;
    reactInternals.ReactCurrentDispatcher.current = makeHookDispatcher(frame);
    frame.slot = 0;
    try {
      current = (StatsContent as unknown as (p: StatsContentProps) => TestElement)({
        data: makeStatsProjects(),
        today: FIXED_TODAY,
        ...overrides,
      });
    } finally {
      reactInternals.ReactCurrentDispatcher.current = prev;
    }
    return current;
  };
  render();
  return { render, tree: () => current };
}

function collectElements(node: ReactNode, out: TestElement[] = []): TestElement[] {
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out);
  } else if (isValidElement(node)) {
    const el = node as TestElement;
    out.push(el);
    collectElements(el.props.children as ReactNode, out);
  }
  return out;
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) return textOf((node as TestElement).props.children as ReactNode);
  return '';
}

function block(tree: TestElement, label: string): TestElement {
  const found = collectElements(tree).find(
    (el) => el.type === Collapse && el.props.label === label,
  );
  if (!found) throw new Error(`block not found: ${label}`);
  return found;
}

function blockHtml(blockEl: TestElement): string {
  return renderToStaticMarkup(blockEl);
}

function blockToggle(blockEl: TestElement) {
  const prev = reactInternals.ReactCurrentDispatcher.current;
  reactInternals.ReactCurrentDispatcher.current = { useId: () => ':r-block:' };
  let rendered: TestElement;
  try {
    rendered = (
      blockEl.type as unknown as (p: Record<string, unknown>) => TestElement
    )(blockEl.props);
  } finally {
    reactInternals.ReactCurrentDispatcher.current = prev;
  }
  const elements = collectElements(rendered);
  const button = elements.find(
    (el) => el.type === 'button' && String(el.props.className).includes('collapse-toggle'),
  )!;
  const chev = elements.find((el) => el.props.className === 'collapse-chev')!;
  return { rendered, button, chev };
}

function clickToggle(blockEl: TestElement) {
  (blockToggle(blockEl).button.props.onClick as () => void)();
}

function actionsButtons(blockEl: TestElement): TestElement[] {
  const actions = blockEl.props.actions as ReactNode;
  if (!isValidElement(actions)) return [];
  let expanded: ReactNode = actions;
  if (typeof actions.type === 'function') {
    expanded = (
      actions.type as unknown as (p: Record<string, unknown>) => ReactNode
    )(actions.props as Record<string, unknown>);
  }
  return collectElements(expanded).filter(
    (el) => el.type === 'button' && typeof el.props['aria-label'] === 'string',
  );
}

function clickExport(blockEl: TestElement, kind: 'CSV' | 'Excel') {
  const button = actionsButtons(blockEl).find((el) =>
    String(el.props['aria-label']).endsWith(kind),
  );
  if (!button) throw new Error(`export button not found: ${kind}`);
  (button.props.onClick as () => void)();
}

function rawButtonByText(tree: TestElement, text: string): TestElement {
  const button = collectElements(tree).find(
    (el) => el.type === 'button' && textOf(el.props.children as ReactNode).trim() === text,
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

function clickButtonByText(tree: TestElement, text: string) {
  (rawButtonByText(tree, text).props.onClick as () => void)();
}

function buttonPressed(tree: TestElement, text: string): boolean {
  return rawButtonByText(tree, text).props['aria-pressed'] === true;
}

function periodPicker(tree: TestElement): TestElement {
  const picker = collectElements(tree).find((el) => el.type === PeriodPicker);
  if (!picker) throw new Error('PeriodPicker not found');
  return picker;
}

function selectByLabel(tree: TestElement, label: string): TestElement {
  const select = collectElements(tree).find(
    (el) => el.type === Select && el.props.ariaLabel === label,
  );
  if (!select) throw new Error(`select not found: ${label}`);
  return select;
}

function clickKpi(tree: TestElement, label: string) {
  const kpi = collectElements(tree).find(
    (el) => typeof el.type === 'function' && el.props.label === label,
  );
  if (!kpi) throw new Error(`kpi not found: ${label}`);
  const rendered = (
    kpi.type as unknown as (p: Record<string, unknown>) => ReactNode
  )(kpi.props) as TestElement;
  const button = collectElements(rendered).find(
    (el) => el.type === 'button' && String(el.props['aria-label']).startsWith('查看'),
  )!;
  (button.props.onClick as () => void)();
}

function stubDownloads(): { filename: string; blob: Blob }[] {
  const downloads: { filename: string; blob: Blob }[] = [];
  let pending: Blob | null = null;
  const anchor = {
    href: '',
    download: '',
    style: {} as Record<string, string>,
    click: vi.fn(() => {
      if (pending) downloads.push({ filename: anchor.download, blob: pending });
    }),
    remove: vi.fn(),
  };
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn((blob: Blob) => {
      pending = blob;
      return 'blob:stats';
    }),
    revokeObjectURL: vi.fn(),
  });
  vi.stubGlobal('document', {
    createElement: vi.fn(() => anchor),
    body: { appendChild: vi.fn() },
  });
  return downloads;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('display labels', () => {
  it('maps internal status/stage values to user-visible labels', () => {
    expect(statusLabel('停止')).toBe('终止');
    expect(statusLabel('进行中')).toBe('进行中');
    expect(stageLabel('全部阶段完成')).toBe('结项');
    expect(stageLabel('EVT')).toBe('EVT');
  });
});

describe('S1 filters, ranges and options', () => {
  it('defaults to this year and clears to all', () => {
    expect(DEFAULT_STATS_FILTERS).toEqual({
      range: 'year',
      customStart: '',
      customEnd: '',
      projectId: null,
      owner: '',
      role: '',
      status: null,
    });
    expect(CLEARED_STATS_FILTERS).toEqual({
      range: 'all',
      customStart: '',
      customEnd: '',
      projectId: null,
      owner: '',
      role: '',
      status: null,
    });
    expect(hasActiveStatsFilters(DEFAULT_STATS_FILTERS)).toBe(true);
    expect(hasActiveStatsFilters(CLEARED_STATS_FILTERS)).toBe(false);
    expect(rangeBounds('year', FIXED_TODAY)).toEqual({
      start: '2026-01-01',
      end: '2026-12-31',
    });
    expect(rangeBounds('month', FIXED_TODAY)).toEqual({
      start: '2026-12-01',
      end: '2026-12-31',
    });
    expect(rangeBounds('quarter', FIXED_TODAY)).toEqual({
      start: '2026-10-01',
      end: '2026-12-31',
    });
    expect(rangeBounds('all', FIXED_TODAY)).toBeNull();
    expect(comparisonRanges('month', FIXED_TODAY)).toMatchObject({
      current: { start: '2026-12-01', end: '2026-12-31' },
      previous: { start: '2026-11-01', end: '2026-11-30' },
      currentLabel: '本月',
      previousLabel: '上月',
    });
    expect(comparisonRanges('quarter', FIXED_TODAY).previous).toEqual({
      start: '2026-07-01',
      end: '2026-09-30',
    });
    expect(comparisonRanges('year', FIXED_TODAY).previous).toEqual({
      start: '2025-01-01',
      end: '2025-12-31',
    });
    expect(comparisonRanges('all', FIXED_TODAY)).toMatchObject({
      current: null,
      previous: null,
    });
    expect(rangeBounds('custom', FIXED_TODAY, '2026-12-01', '2026-12-15')).toEqual({
      start: '2026-12-01',
      end: '2026-12-15',
    });
    expect(rangeBounds('custom', FIXED_TODAY, '2026-12-15', '2026-12-15')).toEqual({
      start: '2026-12-15',
      end: '2026-12-15',
    });
    expect(rangeBounds('custom', FIXED_TODAY, '2026-12-16', '2026-12-15')).toBeNull();
    expect(rangeBounds('custom', FIXED_TODAY, '', '2026-12-15')).toBeNull();
    expect(comparisonRanges('custom', FIXED_TODAY, '2026-12-01', '2026-12-15')).toEqual({
      current: { start: '2026-12-01', end: '2026-12-15' },
      previous: null,
      currentLabel: '自定义 2026-12-01 至 2026-12-15',
      previousLabel: '不对比',
    });
    expect(statsRangeLabel('custom', '2026-12-01', '2026-12-15')).toBe(
      '自定义 2026-12-01 至 2026-12-15',
    );
    expect(statsRangeLabel('year')).toBe('本年');
  });

  it('builds project, owner and role options from sanitized fixture data', () => {
    const data = makeStatsProjects();
    expect(projectOptions(data).map((p) => p.id)).toEqual([1, 2, 3, 4, 5]);
    expect(projectOptions(data)[0]).toEqual({ id: 1, label: 'DEMO-001 智能水杯A' });
    const owners = ownerOptions(data);
    expect(owners).toEqual(expect.arrayContaining(['王工', '李工', '赵工', '钱工', '孙工']));
    expect(owners).not.toContain('');
    expect(owners).not.toContain('—');
    expect(roleOptions(data)).toContain('产品经理');
    expect(roleOptions(data)).toContain('项目经理');
    expect(roleOptions(data)).toHaveLength(15);
  });
});

describe('stats read-only blank role labels', () => {
  it('uses raw owner_role so blank role renders 姓名 · — without changing edit defaults', () => {
    expect(nodeRole({ owner_role: '' })).toBe('');
    expect(nodeRole({ owner_role: '  结构工程师 ' })).toBe('结构工程师');
    expect(projectRole({ owner_role: ' ' })).toBe('');
    expect(ownerLabel('张三', '')).toBe('张三 · —');
    expect(ownerLabel('张三', '结构工程师')).toBe('张三 · 结构工程师');

    const source = makeStatsProjects()[0];
    const blankRole = {
      row: { ...source.row, owner: '王工', owner_role: '' },
      nodes: source.nodes.map((n) => ({ ...n, owner_role: '' })),
    };
    const data = [blankRole];
    const details = collectNodeDetails(data, DEFAULT_STATS_FILTERS, FIXED_TODAY);
    expect(details.find((d) => d.nodeName === '需求评审')?.owner).toBe('王工 · —');
    expect(details.find((d) => d.nodeName === '需求评审')?.ownerRole).toBe('');
    expect(projectTable([blankRole.row]).rows[0][5]).toBe('王工 · —');
    expect(
      computeLaggingProjects(data, DEFAULT_STATS_FILTERS, FIXED_TODAY)[0]?.owner,
    ).toBe('王工 · —');
    expect(roleOptions(data)).not.toContain('');

    const drillHtml = renderToStaticMarkup(
      <DrillDialog
        drill={{ kind: 'projects', title: '项目明细', rows: [blankRole.row] }}
        onClose={() => {}}
      />,
    );
    expect(drillHtml).toContain('<td>王工 · —</td>');
  });
});

describe('S2 project progress block', () => {
  it('matches project row fields for every metric', () => {
    const data = makeStatsProjects();
    const p = computeProjectProgress(data, DEFAULT_STATS_FILTERS, FIXED_TODAY);
    expect(p.total).toBe(5);
    expect(p.avgCompletion).toBe('50%');
    expect(p.avgCompletionValue).toBe(50);
    expect(p.laggingProjects).toBe(2);
    expect(p.laggingNodes).toBe(3);
    expect(p.onTimeCount).toBe(1);
    expect(p.onTimeTotal).toBe(1);
    expect(p.onTimeRate).toBe('100%');
    expect(p.periodNew).toBe(4);
    expect(p.periodDone).toBe(1);
    expect(p.statusCounts.map((s) => [s.status, s.count, s.pct])).toEqual([
      ['进行中', 1, '20%'],
      ['后续工作', 1, '20%'],
      ['暂停中', 1, '20%'],
      ['已完成', 1, '20%'],
      ['停止', 1, '20%'],
    ]);
    expect(p.stageCounts).toEqual([
      { stage: '立项', count: 3 },
      { stage: 'EVT', count: 1 },
      { stage: 'DVT', count: 0 },
      { stage: '全部阶段完成', count: 1 },
    ]);
  });

  it('applies the time range to period new/done only', () => {
    const data = makeStatsProjects();
    const month = computeProjectProgress(
      data,
      { ...DEFAULT_STATS_FILTERS, range: 'month' },
      FIXED_TODAY,
    );
    expect(month.periodNew).toBe(1);
    expect(month.periodDone).toBe(0);
    const quarter = computeProjectProgress(
      data,
      { ...DEFAULT_STATS_FILTERS, range: 'quarter' },
      FIXED_TODAY,
    );
    expect(quarter.periodNew).toBe(2);
    expect(quarter.periodDone).toBe(1);
    const all = computeProjectProgress(
      data,
      { ...DEFAULT_STATS_FILTERS, range: 'all' },
      FIXED_TODAY,
    );
    expect(all.periodNew).toBe(5);
    expect(all.periodDone).toBe(1);
    const custom = computeProjectProgress(
      data,
      {
        ...DEFAULT_STATS_FILTERS,
        range: 'custom',
        customStart: '2026-12-01',
        customEnd: '2026-12-15',
      },
      FIXED_TODAY,
    );
    expect(custom.periodNew).toBe(1);
    expect(custom.periodDone).toBe(0);
    const customIds = drillProjects(
      data,
      {
        ...DEFAULT_STATS_FILTERS,
        range: 'custom',
        customStart: '2026-12-01',
        customEnd: '2026-12-15',
      },
      { type: 'periodNew' },
      FIXED_TODAY,
    ).map((r) => r.id);
    expect(customIds).toEqual([4]);
  });

  it('drills down to matching project rows for each metric', () => {
    const data = makeStatsProjects();
    const ids = (kind: Parameters<typeof drillProjects>[2]) =>
      drillProjects(data, DEFAULT_STATS_FILTERS, kind, FIXED_TODAY).map((r) => r.id);
    expect(ids({ type: 'all' })).toEqual([1, 2, 3, 4, 5]);
    expect(ids({ type: 'status', status: '暂停中' })).toEqual([3]);
    expect(ids({ type: 'completion' })).toEqual([1, 2, 4]);
    expect(ids({ type: 'stage', stage: '立项' })).toEqual([3, 4, 5]);
    expect(ids({ type: 'lagging' })).toEqual([1, 3]);
    expect(ids({ type: 'onTime' })).toEqual([2]);
    expect(ids({ type: 'periodNew' })).toEqual([1, 2, 4, 5]);
    expect(ids({ type: 'periodDone' })).toEqual([2]);
  });

  it('aligns lagging KPIs, project drill and risk lists under node filters', () => {
    const data = makeStatsProjects();
    const check = (filters: Parameters<typeof computeProjectProgress>[1]) => {
      const progress = computeProjectProgress(data, filters, FIXED_TODAY);
      const overdue = computeOverdueNodes(data, filters, FIXED_TODAY);
      const lagging = computeLaggingProjects(data, filters, FIXED_TODAY);
      const drillIds = drillProjects(data, filters, { type: 'lagging' }, FIXED_TODAY).map(
        (r) => r.id,
      );
      expect(progress.laggingNodes).toBe(overdue.length);
      expect(progress.laggingProjects).toBe(lagging.length);
      expect(progress.laggingProjects).toBe(drillIds.length);
      expect(progress.laggingNodes).toBe(
        lagging.reduce((sum, p) => sum + p.laggingCount, 0),
      );
      return { progress, overdue, lagging, drillIds };
    };

    const qian = check({ ...DEFAULT_STATS_FILTERS, owner: '钱工' });
    expect(qian.progress.laggingProjects).toBe(0);
    expect(qian.progress.laggingNodes).toBe(0);
    expect(qian.overdue).toEqual([]);
    expect(qian.lagging).toEqual([]);
    expect(qian.drillIds).toEqual([]);

    const li = check({ ...DEFAULT_STATS_FILTERS, owner: '李工' });
    expect(li.progress.laggingProjects).toBe(1);
    expect(li.progress.laggingNodes).toBe(1);
    expect(li.overdue.map((n) => `${n.projectNo}#${n.nodeNo}`)).toEqual(['DEMO-003#2']);
    expect(li.drillIds).toEqual([3]);
    expect(li.lagging.map((p) => [p.projectNo, p.laggingCount])).toEqual([['DEMO-003', 1]]);

    const hardware = check({ ...DEFAULT_STATS_FILTERS, role: '硬件开发工程师' });
    expect(hardware.progress.laggingProjects).toBe(2);
    expect(hardware.progress.laggingNodes).toBe(2);
    expect(hardware.drillIds).toEqual([1, 3]);
    expect(hardware.lagging.map((p) => [p.projectNo, p.laggingCount])).toEqual([
      ['DEMO-003', 1],
      ['DEMO-001', 1],
    ]);
  });

  it('shows an em dash instead of NaN when denominators are zero', () => {
    const data = makeStatsProjects();
    const empty = computeProjectProgress(data, { ...DEFAULT_STATS_FILTERS, projectId: 999 }, FIXED_TODAY);
    expect(empty.total).toBe(0);
    expect(empty.avgCompletion).toBe('—');
    expect(empty.onTimeRate).toBe('—');
    expect(empty.statusCounts.every((s) => s.pct === '—')).toBe(true);
    const noPct = computeProjectProgress(
      data,
      { ...DEFAULT_STATS_FILTERS, projectId: 3 },
      FIXED_TODAY,
    );
    expect(noPct.avgCompletion).toBe('—');
    expect(noPct.onTimeRate).toBe('—');
    expect(formatPct(0, 0)).toBe('—');
    expect(formatAvgPct(null)).toBe('—');
  });
});

describe('S3 risk lists and sorting', () => {
  it('computes overdue days and due-soon boundaries for unfinished nodes only', () => {
    expect(overdueDays({ status: '进行中', plan_date: '2026-12-10' }, FIXED_TODAY)).toBe(8);
    expect(overdueDays({ status: '未开始', plan_date: '2026-12-18' }, FIXED_TODAY)).toBe(0);
    expect(overdueDays({ status: '已完成', plan_date: '2026-12-01' }, FIXED_TODAY)).toBe(0);
    expect(overdueDays({ status: '不适用', plan_date: '2026-12-01' }, FIXED_TODAY)).toBe(0);
    expect(isDueSoon({ status: '未开始', plan_date: '2026-12-18' }, FIXED_TODAY)).toBe(true);
    expect(isDueSoon({ status: '未开始', plan_date: '2026-12-25' }, FIXED_TODAY)).toBe(true);
    expect(isDueSoon({ status: '未开始', plan_date: '2026-12-26' }, FIXED_TODAY)).toBe(false);
    expect(isDueSoon({ status: '已完成', plan_date: '2026-12-20' }, FIXED_TODAY)).toBe(false);
  });

  it('excludes 不适用 nodes and lists overdue, due-soon and lagging rows', () => {
    const data = makeStatsProjects();
    const details = collectNodeDetails(data, DEFAULT_STATS_FILTERS, FIXED_TODAY);
    expect(details).toHaveLength(11);
    expect(details.filter((d) => d.applicable)).toHaveLength(9);
    expect(details.find((d) => d.nodeName === '认证测试')?.applicable).toBe(false);
    expect(details.find((d) => d.nodeName === '已取消')?.applicable).toBe(false);
    const blank = details.find((d) => d.nodeName === '软件联调');
    expect(blank?.ownerName).toBe('');
    expect(blank?.owner).toBe('未指派');

    const overdue = computeOverdueNodes(data, DEFAULT_STATS_FILTERS, FIXED_TODAY);
    expect(
      overdue.map((n) => [n.projectNo, n.nodeNo, n.overdueDays]),
    ).toEqual([
      ['DEMO-003', 2, 17],
      ['DEMO-003', 1, 13],
      ['DEMO-001', 3, 8],
    ]);
    expect(computeOverdueNodes(data, DEFAULT_STATS_FILTERS, FIXED_TODAY, 'owner').map((n) => n.nodeName)).toEqual([
      '样机',
      '立项评审',
      '样机验证',
    ]);
    expect(computeOverdueNodes(data, DEFAULT_STATS_FILTERS, FIXED_TODAY, 'role').map((n) => n.nodeName)).toEqual([
      '立项评审',
      '样机',
      '样机验证',
    ]);
    expect(computeOverdueNodes(data, DEFAULT_STATS_FILTERS, FIXED_TODAY, 'project').map((n) => n.nodeName)).toEqual([
      '样机验证',
      '立项评审',
      '样机',
    ]);

    const dueSoon = computeDueSoonNodes(data, DEFAULT_STATS_FILTERS, FIXED_TODAY);
    expect(dueSoon.map((n) => [n.nodeName, n.planDate, n.dueSoon])).toEqual([
      ['软件联调', '2026-12-18', true],
      ['试产准备', '2026-12-22', true],
    ]);

    const lagging = computeLaggingProjects(data, DEFAULT_STATS_FILTERS, FIXED_TODAY);
    expect(
      lagging.map((p) => [p.projectNo, p.laggingCount, p.maxOverdueDays, p.owner]),
    ).toEqual([
      ['DEMO-003', 2, 17, '赵工 · 硬件开发工程师'],
      ['DEMO-001', 1, 8, '王工 · 产品经理'],
    ]);
  });

  it('scopes risk lists by filters and handles empty results', () => {
    const data = makeStatsProjects();
    const owner = computeOverdueNodes(
      data,
      { ...DEFAULT_STATS_FILTERS, owner: '李工' },
      FIXED_TODAY,
    );
    expect(owner.map((n) => `${n.projectNo}#${n.nodeNo}`)).toEqual(['DEMO-003#2']);
    const project = computeOverdueNodes(
      data,
      { ...DEFAULT_STATS_FILTERS, projectId: 1 },
      FIXED_TODAY,
    );
    expect(project.map((n) => n.nodeName)).toEqual(['样机验证']);
    const status = {
      ...DEFAULT_STATS_FILTERS,
      status: '已完成' as const,
    };
    expect(computeOverdueNodes(data, status, FIXED_TODAY)).toEqual([]);
    expect(computeDueSoonNodes(data, status, FIXED_TODAY)).toEqual([]);
    expect(computeLaggingProjects(data, status, FIXED_TODAY)).toEqual([]);
  });
});

describe('S4 human stats by person', () => {
  it('groups applicable nodes by owner and computes next due node', () => {
    const data = makeStatsProjects();
    const rows = computeHumanByPerson(data, DEFAULT_STATS_FILTERS, FIXED_TODAY);
    expect(rows.map((r) => r.name)).toEqual(['赵工', '李工', '王工', '钱工']);
    expect(rows.reduce((sum, r) => sum + r.nodeCount, 0)).toBe(7);
    const zhao = rows.find((r) => r.name === '赵工')!;
    expect(zhao).toMatchObject({
      projectIds: [3, 1],
      projectCount: 2,
      nodeCount: 2,
      notStarted: 1,
      running: 1,
      done: 0,
      overdue: 2,
      dueSoon: 0,
    });
    expect(nextDueText(zhao.nextDue)).toBe('DEMO-003 智能水杯C · #1 立项评审 · 2026-12-05');
    const li = rows.find((r) => r.name === '李工')!;
    expect(li).toMatchObject({
      projectIds: [2, 1, 3],
      projectCount: 3,
      nodeCount: 3,
      notStarted: 1,
      done: 2,
      overdue: 1,
    });
    expect(li.nextDue?.nodeName).toBe('样机');
    const qian = rows.find((r) => r.name === '钱工')!;
    expect([...qian.projectIds].sort()).toEqual([1, 5]);
    expect(qian.nodeCount).toBe(1);
    expect(qian.dueSoon).toBe(1);
    expect(rows.some((r) => r.name === '未指派')).toBe(false);
    const nodeNames = rows.flatMap((r) => r.nodes.map((n) => n.nodeName));
    expect(nodeNames).not.toContain('软件联调');
    expect(nodeNames).not.toContain('中试评审');
    expect(rows.some((r) => r.name === '孙工')).toBe(false);
    expect(metricNodes(zhao.nodes, 'overdue').map((n) => n.nodeName)).toEqual([
      '样机验证',
      '立项评审',
    ]);
    expect(metricNodes(zhao.nodes, 'running').map((n) => n.nodeName)).toEqual(['样机验证']);
  });

  it('excludes unassigned applicable nodes from person rows but keeps role unassigned counts', () => {
    const data = makeStatsProjects();
    const filters = { ...DEFAULT_STATS_FILTERS, role: '嵌入式软件工程师' };
    expect(computeHumanByPerson(data, filters, FIXED_TODAY)).toEqual([]);
    const role = computeHumanByRole(data, filters, FIXED_TODAY);
    expect(role).toHaveLength(1);
    expect(role[0]).toMatchObject({
      role: '嵌入式软件工程师',
      nodeCount: 1,
      unassigned: 1,
      peopleCount: 0,
    });
    expect(
      computeHumanByPerson(data, { ...DEFAULT_STATS_FILTERS, owner: '孙工' }, FIXED_TODAY),
    ).toEqual([]);
  });

  it('applies owner and role filters to person and role views', () => {
    const data = makeStatsProjects();
    const byOwner = computeHumanByPerson(
      data,
      { ...DEFAULT_STATS_FILTERS, owner: '李工' },
      FIXED_TODAY,
    );
    expect(byOwner).toHaveLength(1);
    expect(byOwner[0]).toMatchObject({
      name: '李工',
      projectCount: 3,
      nodeCount: 3,
      done: 2,
      notStarted: 1,
      overdue: 1,
    });

    const byRole = computeHumanByPerson(
      data,
      { ...DEFAULT_STATS_FILTERS, role: '硬件开发工程师' },
      FIXED_TODAY,
    );
    expect(byRole.map((r) => [r.name, r.nodeCount, r.overdue])).toEqual([
      ['李工', 1, 1],
      ['赵工', 1, 1],
    ]);

    const roleRows = computeHumanByRole(data, DEFAULT_STATS_FILTERS, FIXED_TODAY);
    expect(roleRows).toHaveLength(15);
    const find = (role: string) => roleRows.find((r) => r.role === role)!;
    expect(find('产品经理')).toMatchObject({
      nodeCount: 2,
      done: 1,
      notStarted: 1,
      overdue: 1,
      unassigned: 0,
      peopleCount: 2,
    });
    expect(find('结构工程师')).toMatchObject({
      nodeCount: 2,
      done: 2,
      notStarted: 0,
      overdue: 0,
      peopleCount: 1,
    });
    expect(find('嵌入式软件工程师')).toMatchObject({
      nodeCount: 1,
      notStarted: 1,
      dueSoon: 1,
      unassigned: 1,
      peopleCount: 0,
    });
    expect(find('项目经理')).toMatchObject({
      nodeCount: 1,
      done: 1,
      unassigned: 1,
      peopleCount: 0,
    });
    expect(find('品质主管').nodeCount).toBe(0);

    const onlyHardware = computeHumanByRole(
      data,
      { ...DEFAULT_STATS_FILTERS, role: '硬件开发工程师' },
      FIXED_TODAY,
    );
    expect(onlyHardware).toHaveLength(1);
    expect(onlyHardware[0]).toMatchObject({
      role: '硬件开发工程师',
      nodeCount: 2,
      running: 1,
      notStarted: 1,
      overdue: 2,
      peopleCount: 2,
    });

    expect(computeHumanByPerson(data, { ...DEFAULT_STATS_FILTERS, projectId: 999 }, FIXED_TODAY)).toEqual([]);
    expect(computeHumanByRole(data, { ...DEFAULT_STATS_FILTERS, projectId: 999 }, FIXED_TODAY)).toEqual([]);
  });
});

describe('S6 trend block', () => {
  it('builds 6/12 recent month and quarter periods', () => {
    expect(recentPeriods(FIXED_TODAY, 'month', 6).map((p) => p.key)).toEqual([
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
    expect(recentPeriods(FIXED_TODAY, 'month', 12)[0].key).toBe('2026-01');
    expect(recentPeriods(FIXED_TODAY, 'quarter', 6).map((p) => p.key)).toEqual([
      '2025-Q3',
      '2025-Q4',
      '2026-Q1',
      '2026-Q2',
      '2026-Q3',
      '2026-Q4',
    ]);
    expect(recentPeriods(FIXED_TODAY, 'quarter', 12)).toHaveLength(12);
    expect(recentPeriods(FIXED_TODAY, 'quarter', 12)[0].key).toBe('2024-Q1');
    expect(recentPeriods(FIXED_TODAY, 'quarter', 6)[5]).toMatchObject({
      start: '2026-10-01',
      end: '2026-12-31',
      label: '2026 年 Q4',
    });
  });

  it('counts projects and nodes per period, excluding 不适用 and undated done nodes', () => {
    const data = makeStatsProjects();
    const trend = computeTrend(data, DEFAULT_STATS_FILTERS, FIXED_TODAY, 'month', 6);
    expect(trend.points.map((p) => [p.key, p.newProjects, p.doneProjects, p.doneNodes, p.dueNodes])).toEqual([
      ['2026-07', 0, 0, 0, 0],
      ['2026-08', 1, 0, 0, 0],
      ['2026-09', 0, 0, 0, 0],
      ['2026-10', 0, 0, 0, 0],
      ['2026-11', 1, 1, 2, 3],
      ['2026-12', 1, 0, 1, 6],
    ]);
    expect(trend.points[5].label).toBe('2026 年 12 月');
    expect(trend.comparison.map((c) => [c.metric, c.current, c.previous, c.diff, c.arrow])).toEqual([
      ['newProjects', 4, 1, 3, '▲'],
      ['doneProjects', 1, 0, 1, '▲'],
      ['doneNodes', 3, 0, 3, '▲'],
      ['dueNodes', 9, 0, 9, '▲'],
      ['everOverdue', 0, 0, 0, '—'],
    ]);
    expect(diffLabel(3)).toBe('▲ +3');
    expect(diffLabel(-2)).toBe('▼ -2');
    expect(diffLabel(0)).toBe('— 0');
    expect(diffLabel(null)).toBe('—');

    const quarter = computeTrend(data, DEFAULT_STATS_FILTERS, FIXED_TODAY, 'quarter', 6);
    expect(quarter.points[quarter.points.length - 1]).toMatchObject({
      key: '2026-Q4',
      newProjects: 2,
      doneProjects: 1,
      doneNodes: 3,
      dueNodes: 9,
    });
    const projectOne = computeTrend(
      data,
      { ...DEFAULT_STATS_FILTERS, projectId: 1 },
      FIXED_TODAY,
      'month',
      6,
    );
    expect(projectOne.points[5].doneNodes).toBe(1);
    expect(projectOne.points[4].doneNodes).toBe(1);
    const yearProjectOne = computeTrend(
      data,
      { ...DEFAULT_STATS_FILTERS, projectId: 1 },
      FIXED_TODAY,
    );
    const doneYear = yearProjectOne.comparison.find((c) => c.metric === 'doneNodes')!;
    expect(doneYear.current).toBe(2);
  });

  it('compares current vs previous period according to range and keeps trend filtered', () => {
    const data = makeStatsProjects();
    const month = computeTrend(
      data,
      { ...DEFAULT_STATS_FILTERS, range: 'month' },
      FIXED_TODAY,
    );
    expect(month.comparison.map((c) => [c.metric, c.current, c.previous, c.diff])).toEqual([
      ['newProjects', 1, 1, 0],
      ['doneProjects', 0, 1, -1],
      ['doneNodes', 1, 2, -1],
      ['dueNodes', 6, 3, 3],
      ['everOverdue', 0, 0, 0],
    ]);
    expect(month.currentLabel).toBe('本月');
    expect(month.previousLabel).toBe('上月');
    const quarter = computeTrend(
      data,
      { ...DEFAULT_STATS_FILTERS, range: 'quarter' },
      FIXED_TODAY,
    );
    expect(quarter.comparison.map((c) => [c.metric, c.current, c.previous])).toEqual([
      ['newProjects', 2, 1],
      ['doneProjects', 1, 0],
      ['doneNodes', 3, 0],
      ['dueNodes', 9, 0],
      ['everOverdue', 0, 0],
    ]);
    const all = computeTrend(
      data,
      { ...DEFAULT_STATS_FILTERS, range: 'all' },
      FIXED_TODAY,
    );
    expect(all.comparison.map((c) => [c.metric, c.current, c.previous, c.diff])).toEqual([
      ['newProjects', 5, null, null],
      ['doneProjects', 1, null, null],
      ['doneNodes', 3, null, null],
      ['dueNodes', 9, null, null],
      ['everOverdue', 0, null, null],
    ]);
    const custom = computeTrend(
      data,
      {
        ...DEFAULT_STATS_FILTERS,
        range: 'custom',
        customStart: '2026-12-01',
        customEnd: '2026-12-15',
      },
      FIXED_TODAY,
    );
    expect(custom.currentLabel).toBe('自定义 2026-12-01 至 2026-12-15');
    expect(custom.previousLabel).toBe('不对比');
    expect(custom.comparison.find((c) => c.metric === 'newProjects')).toMatchObject({
      current: 1,
      previous: null,
      diff: null,
    });
    expect(custom.comparison.every((c) => c.previous === null && c.diff === null)).toBe(true);
    const owner = computeTrend(
      data,
      { ...DEFAULT_STATS_FILTERS, owner: '李工' },
      FIXED_TODAY,
    );
    expect(owner.comparison.map((c) => [c.metric, c.current])).toEqual([
      ['newProjects', 2],
      ['doneProjects', 1],
      ['doneNodes', 2],
      ['dueNodes', 3],
      ['everOverdue', 0],
    ]);
    const status = computeTrend(
      data,
      { ...DEFAULT_STATS_FILTERS, status: '已完成' },
      FIXED_TODAY,
    );
    expect(status.comparison.find((c) => c.metric === 'newProjects')?.current).toBe(1);
    expect(status.comparison.find((c) => c.metric === 'dueNodes')?.current).toBe(1);
  });
});

describe('S7 export generation', () => {
  it('builds per-block tables with headers and row counts', () => {
    const data = makeStatsProjects();
    const projects = projectTable(filteredProjects(data, DEFAULT_STATS_FILTERS).map((p) => p.row));
    expect(projects.headers).toEqual([
      '编号',
      '名称',
      '型号',
      '状态',
      '当前阶段',
      '负责人·岗位',
      '完成率',
      '计划完成日',
      '实际完成日',
    ]);
    expect(projects.rows).toHaveLength(5);
    expect(projects.rows[0]).toEqual([
      'DEMO-001',
      '智能水杯A',
      'M-100',
      '进行中',
      'EVT',
      '王工 · 产品经理',
      '50%',
      '2026-12-31',
      '—',
    ]);
    expect(projects.rows[3][2]).toBe('—');
    expect(projects.rows[1][4]).toBe('结项');
    expect(projects.rows[4][3]).toBe('终止');
    expect(projects.rows.flat()).not.toContain('停止');
    expect(projects.rows.flat()).not.toContain('全部阶段完成');

    const persons = computeHumanByPerson(data, DEFAULT_STATS_FILTERS, FIXED_TODAY);
    const person = personTable(persons);
    expect(person.headers).toHaveLength(9);
    expect(person.rows).toHaveLength(4);
    expect(person.rows.map((r) => r[0])).toEqual(['赵工', '李工', '王工', '钱工']);
    expect(person.rows.flat()).not.toContain('未指派');
    expect(person.rows[0][8]).toContain('DEMO-003 智能水杯C · #1 立项评审');

    const roles = computeHumanByRole(data, DEFAULT_STATS_FILTERS, FIXED_TODAY);
    const roleData = roleTable(roles);
    expect(roleData.rows).toHaveLength(15);
    expect(roleData.rows.map((r) => r[0])).toEqual([...OWNER_ROLES]);

    const overdue = computeOverdueNodes(data, DEFAULT_STATS_FILTERS, FIXED_TODAY);
    const overdueData = overdueTable(overdue);
    expect(overdueData.headers).toEqual([
      '项目',
      '节点',
      '负责人·岗位',
      '状态',
      '计划完成日',
      '实际开始日期',
      '逾期天数',
    ]);
    expect(overdueData.rows).toHaveLength(3);
    expect(overdueData.rows[0]).toEqual([
      'DEMO-003 智能水杯C',
      '#2 样机 · 立项 · 硬件开发工程师',
      '李工 · 硬件开发工程师',
      '未开始',
      '2026-12-01',
      '',
      17,
    ]);
    const dueSoonData = dueSoonTable(computeDueSoonNodes(data, DEFAULT_STATS_FILTERS, FIXED_TODAY));
    expect(dueSoonData.headers).toEqual(['项目', '节点', '负责人·岗位', '状态', '计划完成日', '实际开始日期']);
    expect(dueSoonData.rows).toHaveLength(2);
    expect(laggingTable(computeLaggingProjects(data, DEFAULT_STATS_FILTERS, FIXED_TODAY)).rows).toHaveLength(2);
    const trend = computeTrend(data, DEFAULT_STATS_FILTERS, FIXED_TODAY);
    const trendData = trendTable(trend);
    expect(trendData.headers).toEqual([
      '周期',
      '新增项目',
      '完成项目',
      '完成节点',
      '到期节点',
      '当期曾有逾期节点数',
    ]);
    expect(trendData.rows).toHaveLength(6);
  });

  it('generates CSV with UTF-8 BOM, headers on zero rows and proper escaping', () => {
    expect(CSV_BOM).toBe('\uFEFF');
    const table = {
      headers: ['名称', '备注'],
      rows: [['演示,项目', '含"引号"\n与换行']],
    };
    const csv = tableToCsv(table);
    expect(csv.startsWith('\uFEFF名称,备注\r\n')).toBe(true);
    expect(csv).toContain('"演示,项目","含""引号""\n与换行"');
    expect(csvEscape(null)).toBe('—');
    expect(csvEscape(undefined)).toBe('—');
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(toCsv(['周期', '新增项目'], [])).toBe('\uFEFF周期,新增项目');
    expect(tableToCsv({ headers: ['A', 'B'], rows: [] })).toBe('\uFEFFA,B');
  });

  it('generates zero-dependency xlsx with escaped values and headers on zero rows', () => {
    const bytes = tableToXlsx('统计<&"', {
      headers: ['名称', '数量'],
      rows: [['A & B <C> "D" \'E\'', 3]],
    });
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('xl/worksheets/sheet1.xml');
    expect(text).toContain('<sheet name="统计&lt;&amp;&quot;" sheetId="1"');
    expect(text).toContain(
      '<t xml:space="preserve">A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;</t>',
    );
    expect(text).toContain('<v>3</v>');

    const cleaned = new TextDecoder().decode(
      tableToXlsx('[]:*?/\\统计', { headers: ['A'], rows: [] }),
    );
    expect(cleaned).toContain('<sheet name="统计"');
    const truncated = new TextDecoder().decode(
      tableToXlsx('x'.repeat(40), { headers: ['A'], rows: [] }),
    );
    expect(truncated).toContain(`<sheet name="${'x'.repeat(31)}"`);
    const blank = new TextDecoder().decode(tableToXlsx('[]', { headers: ['A'], rows: [] }));
    expect(blank).toContain('<sheet name="Sheet1"');

    const empty = new TextDecoder().decode(
      tableToXlsx('趋势', { headers: ['周期', '新增项目'], rows: [] }),
    );
    expect(empty).toContain('<t xml:space="preserve">周期</t>');
    expect(empty).toContain('<t xml:space="preserve">新增项目</t>');
    expect((empty.match(/<row r="/g) ?? []).length).toBe(1);

    const cells = new TextDecoder().decode(
      tableToXlsx('S', {
        headers: ['A', 'B'],
        rows: [[null, Number.NaN], ['a\x01b', undefined]],
      }),
    );
    expect(cells).toContain('<t xml:space="preserve">—</t>');
    expect(cells).toContain('<t xml:space="preserve">ab</t>');
  });

  it('names and downloads files with Blob while keeping zero-row headers', async () => {
    expect(exportFileName('项目进度', 'csv', '2026-12-18')).toBe('统计-项目进度-20261218.csv');
    expect(exportFileName('7天内到期', 'xlsx', '2026-12-18')).toBe('统计-7天内到期-20261218.xlsx');
    expect(exportFileName('a/b:c', 'csv', '2026-12-18')).toBe('统计-a_b_c-20261218.csv');

    const calls: { blob: Blob; filename: string }[] = [];
    exportTableFile(
      { headers: ['周期', '新增项目'], rows: [] },
      '趋势',
      '趋势',
      'csv',
      '2026-12-18',
      (blob, filename) => calls.push({ blob, filename }),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].filename).toBe('统计-趋势-20261218.csv');
    expect(calls[0].blob.type).toBe('text/csv;charset=utf-8');
    const bytes = new Uint8Array(await calls[0].blob.arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(await calls[0].blob.text()).toBe('周期,新增项目');

    exportTableFile(
      { headers: ['名称'], rows: [['A']] },
      '项目进度',
      '项目进度',
      'xlsx',
      '2026-12-18',
      (blob, filename) => calls.push({ blob, filename }),
    );
    expect(calls[1].filename).toBe('统计-项目进度-20261218.xlsx');
    expect(calls[1].blob.type).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const xlsxBytes = new Uint8Array(await calls[1].blob.arrayBuffer());
    expect(Array.from(xlsxBytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(new TextDecoder().decode(xlsxBytes)).toContain(
      '<sheet name="项目进度" sheetId="1"',
    );

    const createObjectURL = vi.fn(() => 'blob:stats');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const anchor = {
      href: '',
      download: '',
      style: {} as Record<string, string>,
      click: vi.fn(),
      remove: vi.fn(),
    };
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
      body: { appendChild: vi.fn() },
    });
    exportTableFile(
      { headers: ['A'], rows: [] },
      '趋势',
      '趋势',
      'csv',
      '2026-12-18',
    );
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(anchor.download).toBe('统计-趋势-20261218.csv');
    expect(anchor.href).toBe('blob:stats');
    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(anchor.remove).toHaveBeenCalledTimes(1);
  });
});

describe('S8 read-only data loading', () => {
  it('calls listProjects once and getProject once per project without any write request', async () => {
    const data = makeStatsProjects();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const list = vi.fn(async (_filters: Record<string, never>) => ({
      items: data.map((p) => p.row),
    }));
    const get = vi.fn(async (id: number) => {
      const found = data.find((p) => p.row.id === id)!;
      return { project: found.row, nodes: found.nodes, status_logs: [] };
    });
    const loaded = await loadStatsData(
      list as unknown as typeof listProjects,
      get as unknown as Parameters<typeof loadStatsData>[1],
    );
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledWith({});
    expect(get).toHaveBeenCalledTimes(5);
    expect(get.mock.calls.map((c) => c[0])).toEqual([1, 2, 3, 4, 5]);
    expect(loaded.map((p) => p.row.project_no)).toEqual([
      'DEMO-001',
      'DEMO-002',
      'DEMO-003',
      'DEMO-004',
      'DEMO-005',
    ]);
    expect(loaded[0].nodes).toHaveLength(7);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('loads projects and overdue history once each without fetch', async () => {
    const data = makeStatsProjects();
    const history = makeOverdueHistory();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const list = vi.fn(async (_filters: Record<string, never>) => ({
      items: data.map((p) => p.row),
    }));
    const get = vi.fn(async (id: number) => {
      const found = data.find((p) => p.row.id === id)!;
      return { project: found.row, nodes: found.nodes, status_logs: [] };
    });
    const historyFn = vi.fn(async () => history);
    const loaded = await loadStatsPageData(
      list as unknown as typeof listProjects,
      get as unknown as Parameters<typeof loadStatsPageData>[1],
      historyFn,
    );
    expect(list).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(5);
    expect(historyFn).toHaveBeenCalledTimes(1);
    expect(loaded.rows.map((p) => p.row.id)).toEqual([1, 2, 3, 4, 5]);
    expect(loaded.overdueHistory).toEqual(history);
    expect(fetchSpy).not.toHaveBeenCalled();

    const failing = vi.fn(async () => {
      throw new Error('history boom');
    });
    await expect(
      loadStatsPageData(
        list as unknown as typeof listProjects,
        get as unknown as Parameters<typeof loadStatsPageData>[1],
        failing,
      ),
    ).rejects.toThrow('history boom');
  });

  it('maps auth and generic load errors to friendly text', () => {
    expect(statsErrorMessage({ status: 401 })).toBe('登录已失效，请重新登录');
    expect(statsErrorMessage(new Error('boom'))).toBe('加载失败，请重试');
  });
});

describe('S9-S10 page rendering, empty states and dialogs', () => {
  it('renders the loading shell for StatsPage', () => {
    const html = renderToStaticMarkup(<StatsPage onOpenProject={() => {}} />);
    expect(html).toContain('class="view stats-page" aria-label="统计"');
    expect(html).toContain('统计加载中…');
    expect(html).toContain('role="status"');
  });

  it('renders four blocks, filters, export buttons and口径 text with data', () => {
    const data = makeStatsProjects();
    const html = renderToStaticMarkup(
      <StatsContent data={data} today={FIXED_TODAY} onOpenProject={() => {}} />,
    );
    expect(html).toContain('aria-label="项目进度"');
    expect(html).toContain('aria-label="人力统计"');
    expect(html).toContain('aria-label="风险与卡点"');
    expect(html).toContain('aria-label="趋势"');
    expect(html).toContain(
      '时间范围影响「本期新增/完成」与趋势对比；项目、负责人、岗位、状态筛选影响四块数据范围。',
    );
    expect(html).not.toContain('默认时间范围「本年」，清空恢复全部');
    expect(html).toContain(
      '口径：滞后＝筛选后逾期未完成节点，滞后项目＝有逾期节点的项目；按期＝已完成项目的实际完成日不晚于计划完成日。项目进度%=立项#1–3(10%)、EVT#4–20(50%)、DVT#21–28(40%) 三阶段各自适用节点进度均值按权重加权，四舍五入；阶段全不适用则剩余权重归一；三阶段全无适用显示「—」；新增节点不计、不适用剔除、不因项目状态变 100%。',
    );
    expect(html).toContain(
      '口径：仅统计适用节点（不含「不适用」）；超期＝未完成且计划完成日早于今天；本周到期＝今天起 7 天内到期。按人仅统计已填负责人的适用节点（未指派节点不计入）；按岗位保留「未指派节点数」列。',
    );
    expect(html).toContain(
      '口径：超期/临期均指未完成节点，逾期按今天（上海时区）算；点任一行打开项目详情。',
    );
    expect(html).toContain(
      '口径：按各日期字段（created_at／actual_finish_date／actual_date／plan_date）分周期统计；不适用节点不计，未填实际完成日不计完成。',
    );
    expect(html).toContain('口径限制：历史超期无留痕不还原');
    expect(html).toContain(STATS_CAVEAT);
    expect(html).toContain('aria-label="时间范围"');
    expect(html).toContain('aria-label="快捷时间范围"');
    expect(html).toMatch(/class="period-btn is-active"[^>]*aria-pressed="true"[^>]*>本年</);
    expect(html).toContain('>2026-01-01 ~ 2026-12-31</button>');
    expect(html).not.toContain('>本周</button>');
    expect(html).not.toContain('>最近 30 天</button>');
    expect(html).not.toContain('<select aria-label="时间范围"');
    expect(html).toContain('全部项目');
    expect(html).toContain('全部负责人');
    expect(html).toContain('全部岗位');
    expect(html).toContain('全部状态');
    expect(html).toContain('aria-label="超期节点排序"');
    for (const label of ['项目进度', '人力统计-按人', '超期节点', '7天内到期', '滞后项目', '趋势']) {
      expect(html).toContain(`aria-label="导出${label} CSV"`);
      expect(html).toContain(`aria-label="导出${label} Excel"`);
    }
    expect((html.match(/aria-label="导出[^"]* CSV"/g) ?? []).length).toBe(6);
    const progress = section(html, '项目进度');
    expect(progress).toContain('aria-label="查看项目数明细"');
    expect(progress).toContain('>5</button>');
    expect(progress).toContain('50%');
    expect(progress).toContain('100%');
    expect(progress).toContain('本年新增项目');
    expect(progress).toContain('状态分布');
    expect(progress).toContain('当前阶段分布');
    expect(progress).toContain('aria-label="查看 暂停中 项目明细"');
    expect(progress).toContain('aria-label="查看 终止 项目明细"');
    expect(progress).toContain('>终止<');
    expect(progress).not.toContain('>停止<');
    expect(progress).toContain('>结项<');
    expect(progress).not.toContain('全部阶段完成');
    expect(progress).not.toContain('NaN');
    expect(progress).not.toContain('Infinity');

    const human = section(html, '人力统计');
    expect(human).toContain('按人');
    expect(human).toContain('按岗位');
    expect(human).not.toContain('>未指派<');
    expect(human).toContain('未指派节点不计入');
    expect(human).toContain('DEMO-003 智能水杯C · #1 立项评审 · 2026-12-05');

    const risk = section(html, '风险与卡点');
    expect(risk).toContain('超期节点排行');
    expect(risk).toContain('7 天内到期');
    expect(risk).toContain('滞后项目清单');
    expect(risk).toContain('DEMO-003');
    expect(risk).toContain('17 天');
    expect(risk).toContain('aria-label="打开项目 DEMO-003 智能水杯C"');
    expect(risk).toContain('tabindex="0"');

    const trend = section(html, '趋势');
    expect(trend).toContain('本期 vs 上期（本年 vs 上年）');
    expect(trend).toContain('趋势柱状图');
    expect(trend).toContain('<rect');
    expect(trend).toContain('2026 年 12 月');
    expect(trend).not.toContain('2026 年 1 月');
    expect((trend.match(/class="stats-bar-rect/g) ?? []).length).toBe(30);
  });

  it('renders filtered data synchronously across all four blocks', () => {
    const data = makeStatsProjects();
    const ownerHtml = renderToStaticMarkup(
      <StatsContent
        data={data}
        today={FIXED_TODAY}
        initialFilters={{
          ...DEFAULT_STATS_FILTERS,
          range: 'all',
          owner: '李工',
        }}
      />,
    );
    expect(ownerHtml).toMatch(/class="period-btn is-active"[^>]*aria-pressed="true"[^>]*>全部</);
    const risk = section(ownerHtml, '风险与卡点');
    expect(risk).toContain('DEMO-003');
    expect(risk).not.toContain('DEMO-001');
    expect(risk).toContain('17 天');
    const human = section(ownerHtml, '人力统计');
    expect(human).toContain('李工');
    expect(human).not.toContain('王工');
    expect(human).not.toContain('赵工');

    const statusHtml = renderToStaticMarkup(
      <StatsContent
        data={data}
        today={FIXED_TODAY}
        initialFilters={{ ...DEFAULT_STATS_FILTERS, status: '已完成' }}
      />,
    );
    const emptyRisk = section(statusHtml, '风险与卡点');
    expect(emptyRisk).toContain('暂无数据');
    expect(emptyRisk).not.toContain('aria-label="打开项目');
    const statusTrend = section(statusHtml, '趋势');
    expect(statusTrend).toContain('趋势柱状图');
    expect(statusTrend).toContain('2026 年 11 月');

    const roleHtml = renderToStaticMarkup(
      <StatsContent
        data={data}
        today={FIXED_TODAY}
        initialHumanView="role"
      />,
    );
    const roleHuman = section(roleHtml, '人力统计');
    expect(roleHuman).toContain('未指派节点数');
    expect(roleHuman).toContain('涉及人数');
    expect(roleHuman).toContain('嵌入式软件工程师');
    expect(roleHuman).toContain('品质主管');
    expect(roleHtml).toContain('aria-pressed="true">按岗位</button>');

    const quarterHtml = renderToStaticMarkup(
      <StatsContent
        data={data}
        today={FIXED_TODAY}
        initialTrendMode="quarter"
        initialTrendSpan={12}
      />,
    );
    const quarterTrend = section(quarterHtml, '趋势');
    expect(quarterTrend).toContain('2024 年 Q1');
    expect(quarterTrend).toContain('2026 年 Q4');
    expect(quarterTrend).toContain('>Q4</text>');
    expect(quarterTrend).toContain('aria-pressed="true">近 12 季</button>');
  });

  it('renders custom range fields, current range and hides previous comparison', () => {
    const html = renderToStaticMarkup(
      <StatsContent
        data={makeStatsProjects()}
        today={FIXED_TODAY}
        initialFilters={{
          ...DEFAULT_STATS_FILTERS,
          range: 'custom',
          customStart: '2026-12-01',
          customEnd: '2026-12-15',
        }}
      />,
    );
    expect(html).toContain('id="period-custom-start"');
    expect(html).toContain('id="period-custom-end"');
    expect(html).toContain('value="2026-12-01"');
    expect(html).toContain('value="2026-12-15"');
    expect(html).toContain('>2026-12-01 ~ 2026-12-15</button>');
    const progress = section(html, '项目进度');
    expect(progress).toContain('自定义新增项目');
    expect(progress).toContain('created_at 在自定义 2026-12-01 至 2026-12-15');
    const trend = section(html, '趋势');
    expect(trend).toContain('本期 vs 上期（自定义 2026-12-01 至 2026-12-15 vs 不对比）');
    expect(trend).toContain('本期 1 · 上期 —');
  });

  it('renders empty states with no NaN/Infinity and exports zero-row headers', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const html = renderToStaticMarkup(
      <StatsContent data={[]} today={FIXED_TODAY} />,
    );
    expect((html.match(/暂无数据/g) ?? []).length).toBeGreaterThanOrEqual(6);
    expect(html).toContain(STATS_CAVEAT);
    expect(html).toContain('aria-label="导出项目进度 CSV"');
    expect(html).toContain('aria-label="导出趋势 Excel"');
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('Infinity');
    expect(consoleError).not.toHaveBeenCalled();

    const defaultClear = renderToStaticMarkup(
      <StatsContent data={makeStatsProjects()} today={FIXED_TODAY} />,
    );
    expect(defaultClear).not.toContain('disabled="">清空</button>');
    const cleared = renderToStaticMarkup(
      <StatsContent
        data={makeStatsProjects()}
        today={FIXED_TODAY}
        initialFilters={CLEARED_STATS_FILTERS}
      />,
    );
    expect(cleared).toContain('disabled="">清空</button>');
    expect(cleared).toContain('aria-label="选择时间范围"');
    expect(cleared).toMatch(/class="period-range-btn"[^>]*>全部</);
    expect(cleared).toMatch(/class="period-btn is-active"[^>]*aria-pressed="true"[^>]*>全部</);
    expect(cleared).toMatch(/id="period-panel"[^>]*hidden/);
  });

  it('renders drill dialogs and trend chart with accessible markup', () => {
    const data = makeStatsProjects();
    const project = data[1].row;
    const projectHtml = renderToStaticMarkup(
      <StatsContent
        data={data}
        today={FIXED_TODAY}
        initialDrill={{
          kind: 'projects',
          title: '已完成 · 项目明细',
          rows: [project],
        }}
        onOpenProject={() => {}}
      />,
    );
    expect(projectHtml).toContain('role="dialog"');
    expect(projectHtml).toContain('aria-modal="true"');
    expect(projectHtml).toContain('aria-labelledby="stats-drill-title"');
    expect(projectHtml).toContain('id="stats-drill-title">已完成 · 项目明细</h2>');
    expect(projectHtml).toContain('aria-label="关闭"');
    expect(projectHtml).toContain('aria-label="打开项目 DEMO-002 智能水杯B"');
    expect(projectHtml).toContain('结项');
    expect(projectHtml).not.toContain('全部阶段完成');

    const emptyNode = renderToStaticMarkup(
      <DrillDialog
        drill={{ kind: 'nodes', title: '超期节点 · 节点明细', nodes: [] }}
        onClose={() => {}}
      />,
    );
    expect(emptyNode).toContain('暂无数据');
    expect(emptyNode).toContain('role="dialog"');
    expect(emptyNode).toContain('>关闭</button>');

    const nodeHtml = renderToStaticMarkup(
      <StatsContent
        data={data}
        today={FIXED_TODAY}
        initialDrill={{
          kind: 'nodes',
          title: '负责人 · 赵工 · 超期节点',
          nodes: computeOverdueNodes(data, DEFAULT_STATS_FILTERS, FIXED_TODAY, 'overdue').filter(
            (n) => n.ownerName === '赵工',
          ),
        }}
      />,
    );
    expect(nodeHtml).toContain('负责人 · 赵工 · 超期节点');
    expect(nodeHtml).toContain('样机验证');
    expect(nodeHtml).toContain('8 天');

    const trend = computeTrend(data, DEFAULT_STATS_FILTERS, FIXED_TODAY);
    const chart = renderToStaticMarkup(<TrendChart points={trend.points} />);
    expect(chart).toContain('role="img"');
    expect(chart).toContain('aria-label="趋势柱状图"');
    expect((chart.match(/<rect/g) ?? []).length).toBe(30);
    expect(chart).toContain('stats-bar-rect tc-new');
    expect(chart).toContain('stats-bar-rect tc-due');
    expect(chart).toContain('stats-bar-rect tc-ovd');
    expect(chart).toContain('当期曾有逾期节点数');
    expect(chart).toContain('2026 年 12 月 新增项目：1');
    expect(chart).toContain('>12 月</text>');
    expect(chart).toContain('>7 月</text>');
    expect(chart).toContain('2026 年 12 月 当期曾有逾期节点数：0');
  });
});

describe('E2/E5/E6 stats block collapse behavior', () => {
  const blockLabels = ['项目进度', '人力统计', '风险与卡点', '趋势'];
  const bodyMarkers: Record<string, string> = {
    项目进度: '>状态分布<',
    人力统计: 'aria-label="人力统计视图"',
    风险与卡点: '超期节点排行',
    趋势: 'aria-label="趋势柱状图"',
  };
  const headerMarkers: Record<string, string> = {
    项目进度: 'aria-label="导出项目进度 CSV"',
    人力统计: 'aria-label="导出人力统计-按人 CSV"',
    风险与卡点: 'aria-label="超期节点排序"',
    趋势: 'aria-label="导出趋势 CSV"',
  };

  it('E2 defaults all blocks open, toggles one block at a time, restores, and remounts open', () => {
    const h = createStatsHarness();

    for (const label of blockLabels) {
      const b = block(h.tree(), label);
      expect(b.props.open).toBe(true);
      const { button, chev } = blockToggle(b);
      expect(button.props['aria-expanded']).toBe(true);
      expect(chev.props.children).toBe('▾');
      const html = blockHtml(b);
      expect(html).toContain('collapse-body');
      expect(html).toContain(bodyMarkers[label]);
    }

    for (const label of blockLabels) {
      clickToggle(block(h.tree(), label));
      h.render();

      const collapsed = block(h.tree(), label);
      expect(collapsed.props.open).toBe(false);
      const rendered = blockToggle(collapsed);
      expect(rendered.button.props['aria-expanded']).toBe(false);
      expect(rendered.chev.props.children).toBe('▸');
      const html = blockHtml(collapsed);
      expect(html).toContain('is-collapsed');
      expect(html).not.toContain('collapse-body');
      expect(html).not.toContain(bodyMarkers[label]);
      expect(html).toContain(headerMarkers[label]);

      for (const other of blockLabels) {
        if (other === label) continue;
        const otherBlock = block(h.tree(), other);
        expect(otherBlock.props.open).toBe(true);
        expect(blockHtml(otherBlock)).toContain('collapse-body');
      }

      clickToggle(block(h.tree(), label));
      h.render();
      const restored = block(h.tree(), label);
      expect(restored.props.open).toBe(true);
      expect(blockToggle(restored).button.props['aria-expanded']).toBe(true);
      expect(blockToggle(restored).chev.props.children).toBe('▾');
      expect(blockHtml(restored)).toContain(bodyMarkers[label]);
    }

    clickToggle(block(h.tree(), '项目进度'));
    clickToggle(block(h.tree(), '趋势'));
    h.render();
    expect(block(h.tree(), '项目进度').props.open).toBe(false);
    expect(block(h.tree(), '趋势').props.open).toBe(false);

    const fresh = createStatsHarness();
    for (const label of blockLabels) {
      expect(block(fresh.tree(), label).props.open).toBe(true);
    }
  });

  it('E5 export/actions do not toggle blocks; in-block controls and drill keep collapse state', () => {
    const downloads = stubDownloads();
    const h = createStatsHarness();

    clickToggle(block(h.tree(), '项目进度'));
    h.render();
    expect(block(h.tree(), '项目进度').props.open).toBe(false);
    const progressHtml = blockHtml(block(h.tree(), '项目进度'));
    expect(progressHtml).toContain('aria-label="导出项目进度 CSV"');
    expect(progressHtml).toContain('aria-label="导出项目进度 Excel"');

    clickExport(block(h.tree(), '项目进度'), 'CSV');
    h.render();
    expect(block(h.tree(), '项目进度').props.open).toBe(false);
    expect(downloads.at(-1)?.filename).toBe('统计-项目进度-20261218.csv');

    clickExport(block(h.tree(), '项目进度'), 'Excel');
    h.render();
    expect(block(h.tree(), '项目进度').props.open).toBe(false);
    expect(downloads.at(-1)?.filename).toBe('统计-项目进度-20261218.xlsx');

    clickExport(block(h.tree(), '人力统计'), 'Excel');
    h.render();
    expect(block(h.tree(), '人力统计').props.open).toBe(true);
    expect(downloads.at(-1)?.filename).toBe('统计-人力统计-按人-20261218.xlsx');

    const riskRendered = blockToggle(block(h.tree(), '风险与卡点')).rendered;
    const riskSort = collectElements(riskRendered).find(
      (el) => el.type === Select && el.props.ariaLabel === '超期节点排序',
    );
    expect(riskSort).toBeTruthy();
    expect((riskSort!.props.options as { value: string }[]).map((o) => o.value)).toEqual([
      'overdue',
      'owner',
      'role',
      'project',
    ]);
    (riskSort!.props.onChange as (value: string) => void)('project');
    h.render();
    expect(block(h.tree(), '风险与卡点').props.open).toBe(true);

    clickButtonByText(h.tree(), '按岗位');
    h.render();
    expect(block(h.tree(), '人力统计').props.open).toBe(true);
    expect(block(h.tree(), '项目进度').props.open).toBe(false);
    expect(buttonPressed(h.tree(), '按岗位')).toBe(true);
    expect(blockHtml(block(h.tree(), '人力统计'))).toContain(
      'aria-label="导出人力统计-按岗位 CSV"',
    );

    clickButtonByText(h.tree(), '按季');
    h.render();
    clickButtonByText(h.tree(), '近 12 季');
    h.render();
    expect(block(h.tree(), '趋势').props.open).toBe(true);
    expect(block(h.tree(), '项目进度').props.open).toBe(false);
    expect(buttonPressed(h.tree(), '按季')).toBe(true);
    expect(buttonPressed(h.tree(), '近 12 季')).toBe(true);

    clickToggle(block(h.tree(), '项目进度'));
    clickToggle(block(h.tree(), '趋势'));
    h.render();
    expect(block(h.tree(), '项目进度').props.open).toBe(true);
    expect(block(h.tree(), '趋势').props.open).toBe(false);
    clickKpi(h.tree(), '项目数');
    h.render();
    expect(collectElements(h.tree()).some((el) => el.type === DrillDialog)).toBe(true);
    expect(block(h.tree(), '项目进度').props.open).toBe(true);
    expect(block(h.tree(), '趋势').props.open).toBe(false);
  });

  it('E6 collapse/filter/view/trend/drill interactions do not fetch and preserve state', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = createStatsHarness();

    clickToggle(block(h.tree(), '项目进度'));
    clickToggle(block(h.tree(), '人力统计'));
    h.render();
    expect(block(h.tree(), '项目进度').props.open).toBe(false);
    expect(block(h.tree(), '人力统计').props.open).toBe(false);

    (periodPicker(h.tree()).props.onChange as (next: { key: string; start: string; end: string }) => void)({
      key: 'month',
      start: '',
      end: '',
    });
    h.render();
    expect((periodPicker(h.tree()).props.value as { key: string }).key).toBe('month');
    expect(block(h.tree(), '项目进度').props.open).toBe(false);
    expect(block(h.tree(), '人力统计').props.open).toBe(false);

    clickToggle(block(h.tree(), '项目进度'));
    h.render();
    expect((periodPicker(h.tree()).props.value as { key: string }).key).toBe('month');
    expect(block(h.tree(), '项目进度').props.open).toBe(true);
    clickToggle(block(h.tree(), '项目进度'));
    h.render();
    expect(block(h.tree(), '项目进度').props.open).toBe(false);

    clickButtonByText(h.tree(), '按季');
    h.render();
    clickButtonByText(h.tree(), '近 12 季');
    h.render();
    expect(block(h.tree(), '趋势').props.open).toBe(true);
    expect(block(h.tree(), '项目进度').props.open).toBe(false);
    expect(block(h.tree(), '人力统计').props.open).toBe(false);
    expect(buttonPressed(h.tree(), '按季')).toBe(true);
    expect(buttonPressed(h.tree(), '近 12 季')).toBe(true);

    clickToggle(block(h.tree(), '人力统计'));
    clickToggle(block(h.tree(), '趋势'));
    h.render();
    clickButtonByText(h.tree(), '按岗位');
    h.render();
    expect(block(h.tree(), '人力统计').props.open).toBe(true);
    expect(block(h.tree(), '项目进度').props.open).toBe(false);
    expect(block(h.tree(), '趋势').props.open).toBe(false);
    expect(buttonPressed(h.tree(), '按岗位')).toBe(true);

    clickToggle(block(h.tree(), '项目进度'));
    h.render();
    expect(buttonPressed(h.tree(), '按岗位')).toBe(true);
    expect(buttonPressed(h.tree(), '按季')).toBe(true);
    expect(buttonPressed(h.tree(), '近 12 季')).toBe(true);

    clickKpi(h.tree(), '项目数');
    h.render();
    expect(collectElements(h.tree()).some((el) => el.type === DrillDialog)).toBe(true);
    expect(block(h.tree(), '项目进度').props.open).toBe(true);
    expect(block(h.tree(), '趋势').props.open).toBe(false);

    clickToggle(block(h.tree(), '项目进度'));
    h.render();
    expect(collectElements(h.tree()).some((el) => el.type === DrillDialog)).toBe(true);
    expect(block(h.tree(), '项目进度').props.open).toBe(false);
    expect((periodPicker(h.tree()).props.value as { key: string }).key).toBe('month');

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('E6 export result is identical whether the block is open or collapsed', async () => {
    const downloads = stubDownloads();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = createStatsHarness();

    clickExport(block(h.tree(), '趋势'), 'CSV');
    const openCsv = downloads.at(-1)!;
    clickExport(block(h.tree(), '趋势'), 'Excel');
    const openXlsx = downloads.at(-1)!;

    clickToggle(block(h.tree(), '趋势'));
    h.render();
    expect(block(h.tree(), '趋势').props.open).toBe(false);

    clickExport(block(h.tree(), '趋势'), 'CSV');
    const closedCsv = downloads.at(-1)!;
    clickExport(block(h.tree(), '趋势'), 'Excel');
    const closedXlsx = downloads.at(-1)!;
    h.render();
    expect(block(h.tree(), '趋势').props.open).toBe(false);

    expect(closedCsv.filename).toBe(openCsv.filename);
    expect(closedCsv.blob.type).toBe(openCsv.blob.type);
    expect(await closedCsv.blob.text()).toBe(await openCsv.blob.text());
    expect(closedXlsx.filename).toBe(openXlsx.filename);
    expect(closedXlsx.blob.type).toBe(openXlsx.blob.type);
    expect(Array.from(new Uint8Array(await closedXlsx.blob.arrayBuffer()))).toEqual(
      Array.from(new Uint8Array(await openXlsx.blob.arrayBuffer())),
    );
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe('v0.13.0 overdue history trend metric', () => {
  const bounds = { start: '2026-11-01', end: '2026-11-30' };
  const item = (over: Partial<OverdueHistoryItem> = {}): OverdueHistoryItem => ({
    node_id: 1,
    project_id: 1,
    start_date: '2026-11-10',
    end_date: '2026-11-12',
    source: 'snapshot',
    ...over,
  });

  it('countEverOverdue uses closed-interval intersection and dedupes by node_id', () => {
    const ids = new Set([1]);
    expect(
      countEverOverdue([item({ start_date: '2026-11-30', end_date: '2026-12-02' })], bounds, ids),
    ).toBe(1);
    expect(
      countEverOverdue([item({ start_date: '2026-10-30', end_date: '2026-11-01' })], bounds, ids),
    ).toBe(1);
    expect(
      countEverOverdue([item({ start_date: '2026-10-30', end_date: '2026-10-31' })], bounds, ids),
    ).toBe(0);
    expect(
      countEverOverdue([item({ start_date: '2026-12-01', end_date: '2026-12-02' })], bounds, ids),
    ).toBe(0);
    expect(
      countEverOverdue(
        [
          item({ node_id: 1, source: 'snapshot', start_date: '2026-11-01', end_date: '2026-11-05' }),
          item({ node_id: 1, source: 'backfill', start_date: '2026-11-04', end_date: '2026-11-08' }),
          item({ node_id: 1, source: 'snapshot', start_date: '2026-11-20', end_date: '2026-11-22' }),
          item({ node_id: 2 }),
          item({ node_id: 3, project_id: 2 }),
        ],
        bounds,
        ids,
      ),
    ).toBe(2);
    expect(countEverOverdue([item(), item({ node_id: 2, project_id: 2 })], null, new Set([1, 2]))).toBe(2);
    expect(countEverOverdue([item(), item({ node_id: 2, project_id: 2 })], null, ids)).toBe(1);
    expect(countEverOverdue([item({ project_id: 2 })], bounds, ids)).toBe(0);
    expect(countEverOverdue([], bounds, ids)).toBe(0);
  });

  it('computeTrend adds everOverdue per point and comparison without changing existing metrics', () => {
    const data = makeStatsProjects();
    const history = makeOverdueHistory().items;
    const month = computeTrend(data, DEFAULT_STATS_FILTERS, FIXED_TODAY, 'month', 6, history);
    expect(month.points.map((p) => [p.key, p.everOverdue])).toEqual([
      ['2026-07', 0],
      ['2026-08', 0],
      ['2026-09', 0],
      ['2026-10', 1],
      ['2026-11', 2],
      ['2026-12', 2],
    ]);
    const plain = computeTrend(data, DEFAULT_STATS_FILTERS, FIXED_TODAY, 'month', 6);
    expect(
      month.points.map((p) => [p.newProjects, p.doneProjects, p.doneNodes, p.dueNodes]),
    ).toEqual(
      plain.points.map((p) => [p.newProjects, p.doneProjects, p.doneNodes, p.dueNodes]),
    );
    expect(plain.points.every((p) => p.everOverdue === 0)).toBe(true);
    expect(
      plain.comparison.map((c) => [c.metric, c.current, c.previous, c.diff, c.arrow]),
    ).toEqual([
      ['newProjects', 4, 1, 3, '▲'],
      ['doneProjects', 1, 0, 1, '▲'],
      ['doneNodes', 3, 0, 3, '▲'],
      ['dueNodes', 9, 0, 9, '▲'],
      ['everOverdue', 0, 0, 0, '—'],
    ]);

    const quarter = computeTrend(data, DEFAULT_STATS_FILTERS, FIXED_TODAY, 'quarter', 6, history);
    expect(quarter.points.map((p) => [p.key, p.everOverdue])).toEqual([
      ['2025-Q3', 0],
      ['2025-Q4', 0],
      ['2026-Q1', 0],
      ['2026-Q2', 0],
      ['2026-Q3', 0],
      ['2026-Q4', 4],
    ]);

    const evercmp = (range: (typeof CLEARED_STATS_FILTERS)['range']) =>
      computeTrend(
        data,
        { ...DEFAULT_STATS_FILTERS, range },
        FIXED_TODAY,
        'month',
        6,
        history,
      ).comparison.find((c) => c.metric === 'everOverdue')!;
    expect(evercmp('month')).toMatchObject({
      label: '当期曾有逾期节点数',
      current: 2,
      previous: 2,
      diff: 0,
      arrow: '—',
    });
    expect(evercmp('quarter')).toMatchObject({ current: 4, previous: 0, diff: 4, arrow: '▲' });
    expect(evercmp('year')).toMatchObject({ current: 4, previous: 0, diff: 4, arrow: '▲' });
    expect(evercmp('all')).toMatchObject({ current: 4, previous: null, diff: null, arrow: '—' });
  });

  it('computeTrend scopes everOverdue to projects matched by project-level filters', () => {
    const data = makeStatsProjects();
    const history = makeOverdueHistory().items;
    const ever = (filters: Partial<typeof DEFAULT_STATS_FILTERS>) =>
      computeTrend(
        data,
        { ...DEFAULT_STATS_FILTERS, ...filters },
        FIXED_TODAY,
        'month',
        6,
        history,
      ).comparison.find((c) => c.metric === 'everOverdue')!.current;
    expect(ever({ projectId: 1 })).toBe(2);
    expect(ever({ status: '已完成' })).toBe(1);
    // owner 李工 matches projects 1, 2, 3 via projectMatchesFilters (project-level backtrace)
    expect(ever({ owner: '李工' })).toBe(4);
    // role 结构 matches projects 1 (node #2) and 2
    expect(ever({ role: '结构工程师' })).toBe(3);
  });

  it('exports the new trend column last', () => {
    const data = makeStatsProjects();
    const trend = computeTrend(
      data,
      DEFAULT_STATS_FILTERS,
      FIXED_TODAY,
      'month',
      6,
      makeOverdueHistory().items,
    );
    const table = trendTable(trend);
    expect(table.headers[5]).toBe('当期曾有逾期节点数');
    expect(table.rows[5]).toEqual(['2026 年 12 月', 1, 0, 1, 6, 2]);
  });

  it('renders new compare card, table column, chart series and caveat in StatsContent', () => {
    const data = makeStatsProjects();
    const history = makeOverdueHistory();
    const html = renderToStaticMarkup(
      <StatsContent
        data={data}
        today={FIXED_TODAY}
        overdueHistory={history}
      />,
    );
    const trend = section(html, '趋势');
    expect((trend.match(/class="stats-compare-card"/g) ?? []).length).toBe(5);
    expect(trend).toContain('当期曾有逾期节点数');
    expect(trend).toContain('本期 4 · 上期 0');
    expect(trend).toContain('<th class="num">当期曾有逾期节点数</th>');
    expect(trend).toContain(
      '<tr><td>2026 年 12 月</td><td class="num">1</td><td class="num">0</td><td class="num">1</td><td class="num">6</td><td class="num">2</td></tr>',
    );
    expect(trend).toContain(
      '口径：当期曾有逾期节点数＝周期内任一天有逾期记录的节点去重计数（同一节点同周期跨快照/回填只计 1，不做天次），按当前项目级筛选范围回溯；历史逾期自 v0.13.0 起完整记录；更早仅回填已完成曾逾期',
    );
    expect(trend).toContain(STATS_CAVEAT);
    expect(trend).toContain('当期曾有逾期节点数：2');

    const fallback = renderToStaticMarkup(
      <StatsContent data={data} today={FIXED_TODAY} />,
    );
    const fallbackTrend = section(fallback, '趋势');
    expect(fallbackTrend).toContain('按当前项目级筛选范围回溯；');
    expect(fallbackTrend).toContain(OVERDUE_HISTORY_CAVEAT);
    expect(fallbackTrend).toContain('<td class="num">0</td>');
    expect(fallbackTrend).toContain(STATS_CAVEAT);
  });
});


describe('stats export logging', () => {
  it('summarizes filters and row count for export audit detail', () => {
    expect(
      statsExportSummary({ ...CLEARED_STATS_FILTERS, range: 'all' }),
    ).toBe('全部');
    expect(
      statsExportDetail(
        {
          ...CLEARED_STATS_FILTERS,
          range: 'custom',
          customStart: '2026-12-01',
          customEnd: '2026-12-15',
          projectId: 1,
          owner: '王工',
          role: '产品经理',
          status: '进行中',
        },
        [{ id: 1, label: 'DEMO-001 智能水杯A' }],
        3,
        'csv',
      ),
    ).toBe(
      '筛选：自定义 2026-12-01 至 2026-12-15；项目：DEMO-001 智能水杯A；负责人：王工；岗位：产品经理；状态：进行中；行数：3；格式：csv',
    );
  });

  it('posts an export log after downloading a stats block', () => {
    stubDownloads();
    const mockLog = vi.mocked(logOperationExport);
    mockLog.mockClear();
    const h = createStatsHarness();
    clickExport(block(h.tree(), '项目进度'), 'CSV');
    expect(mockLog).toHaveBeenCalledTimes(1);
    const payload = mockLog.mock.calls[0][0];
    expect(payload.target_name).toBe('项目进度');
    expect(payload.detail).toContain('格式：csv');
    expect(payload.detail).toContain('行数：');
  });
});
