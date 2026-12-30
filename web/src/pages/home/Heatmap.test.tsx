// @ts-expect-error vitest runs in node; project lib is DOM only
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getHeatmapDay } from '../../api/client';
import type { HeatmapDay } from '../../api/types';
import Heatmap, {
  INITIAL_HEATMAP_UI,
  HeatmapView,
  bigTileLabel,
  cellLabel,
  cellState,
  dayTitle,
  loadHeatmapDay,
  monthInfo,
  monthTitle,
  quarterMonths,
  rangeLabel,
  reduceHeatmapUi,
  shiftAnchor,
  stateText,
  tierOf,
  viewHint,
  yearInfo,
  type HeatmapViewProps,
} from './Heatmap';

vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/client')>();
  return { ...actual, getHeatmapDay: vi.fn() };
});

type El = { type?: unknown; props?: Record<string, any> };

function collect(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) {
    node.forEach((child) => collect(child, out));
    return out;
  }
  if (node && typeof node === 'object' && 'props' in (node as El)) {
    const el = node as El;
    if (typeof el.type === 'function') {
      collect((el.type as (props: Record<string, any>) => unknown)(el.props ?? {}), out);
      return out;
    }
    out.push(el);
    collect(el.props?.children, out);
  }
  return out;
}

function props(overrides: Partial<HeatmapViewProps> = {}): HeatmapViewProps {
  return {
    today: '2026-12-18',
    calendar: {},
    overdueHistory: {},
    runningProjects: 8,
    loading: false,
    error: false,
    forbidden: false,
    onRetry: vi.fn(),
    view: 'year',
    anchor: '2026-12-18',
    selectedDay: null,
    day: null,
    dayLoading: false,
    dayError: false,
    onRetryDay: vi.fn(),
    onViewChange: vi.fn(),
    onShift: vi.fn(),
    onToday: vi.fn(),
    onJumpMonth: vi.fn(),
    onSelectDay: vi.fn(),
    onOpenProject: vi.fn(),
    ...overrides,
  };
}

function dayData(overrides: Partial<HeatmapDay> = {}): HeatmapDay {
  return {
    date: '2026-12-18',
    today: '2026-12-18',
    mode: 'today',
    snapshot_state: null,
    caveat: '',
    due_count: 0,
    due_items: [],
    overdue_items: [],
    backfilled_items: [],
    ...overrides,
  };
}

const dueItem = {
  project_id: 11,
  project_no: 'TR-270101',
  project_name: '项目甲',
  node_no: 3,
  node_name: '试产',
  node_owner: '李四',
  phase: 'EVT',
  owner_role: '品质主管',
  owner_name: '李四',
  status: '进行中' as const,
  plan_date: '2026-12-18',
  overdue_days: 0,
};

const overdueItem = {
  ...dueItem,
  status: '进行中' as const,
  plan_finish_date: '2026-12-15',
  overdue_days: 3,
};

const backItem = {
  project_id: 12,
  project_no: 'TR-270102',
  project_name: '项目乙',
  node_no: 2,
  node_name: '打样',
  node_owner: '王五',
  phase: '立项',
  owner_role: '结构工程师',
  owner_name: '王五',
  plan_finish_date: '2026-12-10',
  actual_finish_date: '2026-12-14',
  overdue_days: 4,
};

const forbiddenWeekday = /\u5468[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u65e5\u5929]|\u661f\u671f/;

describe('Heatmap pure helpers', () => {
  it('maps counts to four tiers at boundaries', () => {
    expect([0, 1, 2, 3, 5, 6].map(tierOf)).toEqual([0, 1, 1, 2, 2, 3]);
    expect(cellState('2026-12-10', { '2026-12-10': { count: 6, overdue: 0, items: [] } }, {}, '2026-12-18')).toMatchObject({ c: 6, t: 3 });
  });

  it('derives ice from history snapshot, backfill and calendar overdue', () => {
    const today = '2026-12-18';
    const cal = { '2026-12-10': { count: 1, overdue: 0, items: [] } };
    expect(
      cellState('2026-12-10', cal, { '2026-12-10': { snapshot: true, backfilled: false } }, today).i,
    ).toBe(true);
    expect(
      cellState('2026-12-10', cal, { '2026-12-10': { snapshot: false, backfilled: true } }, today).i,
    ).toBe(true);
    expect(
      cellState('2026-12-10', cal, { '2026-12-10': { snapshot: false, backfilled: false } }, today).i,
    ).toBe(false);
    expect(
      cellState(
        '2026-12-10',
        { '2026-12-10': { count: 1, overdue: 2, items: [] } },
        {},
        today,
      ).i,
    ).toBe(true);
    expect(
      cellState('2026-12-20', cal, { '2026-12-20': { snapshot: true, backfilled: true } }, today).i,
    ).toBe(false);
    expect(
      cellState(
        '2026-12-20',
        { '2026-12-20': { count: 1, overdue: 2, items: [] } },
        {},
        today,
      ).i,
    ).toBe(false);
    expect(
      cellState('2026-12-18', cal, { '2026-12-18': { snapshot: true, backfilled: true } }, today).i,
    ).toBe(false);
  });

  it('marks red dots only on liquid days within today..today+7 with pending nodes', () => {
    const today = '2026-12-18';
    const pending = { count: 1, overdue: 0, items: [{ ...dueItem, status: '未开始' as const }] };
    const running = { count: 1, overdue: 0, items: [dueItem] };
    const done = { count: 1, overdue: 0, items: [{ ...dueItem, status: '已完成' as const }] };
    expect(cellState('2026-12-18', { '2026-12-18': running }, {}, today).s).toBe(true);
    expect(cellState('2026-12-21', { '2026-12-21': pending }, {}, today).s).toBe(true);
    expect(cellState('2026-12-25', { '2026-12-25': running }, {}, today).s).toBe(true);
    expect(cellState('2026-12-26', { '2026-12-26': running }, {}, today).s).toBe(false);
    expect(cellState('2026-12-17', { '2026-12-17': running }, {}, today).s).toBe(false);
    expect(cellState('2026-12-21', { '2026-12-21': done }, {}, today).s).toBe(false);
    const ice = cellState(
      '2026-12-19',
      { '2026-12-19': running },
      { '2026-12-19': { snapshot: true, backfilled: false } },
      today,
    );
    expect(ice.i).toBe(false);
    const pastIce = cellState(
      '2026-12-15',
      { '2026-12-15': running },
      { '2026-12-15': { snapshot: true, backfilled: false } },
      today,
    );
    expect(pastIce.i).toBe(true);
    expect(pastIce.s).toBe(false);
  });

  it('frames today at any tier and suppresses everything in empty mode', () => {
    const today = '2026-12-18';
    for (const count of [0, 1, 3, 6]) {
      const st = cellState(
        today,
        { [today]: { count, overdue: 0, items: [] } },
        {},
        today,
      );
      expect(st.d).toBe(true);
      expect(st.t).toBe(tierOf(count));
    }
    const empty = cellState(
      '2026-12-10',
      { '2026-12-10': { count: 6, overdue: 3, items: [dueItem] } },
      { '2026-12-10': { snapshot: true, backfilled: true } },
      today,
      true,
    );
    expect(empty).toEqual({ c: 0, t: 0, i: false, s: false, d: false });
    const todayEmpty = cellState(today, { [today]: { count: 2, overdue: 0, items: [dueItem] } }, {}, today, true);
    expect(todayEmpty).toEqual({ c: 0, t: 0, i: false, s: false, d: false });
  });

  it('computes year, month and quarter geometry', () => {
    const y = yearInfo(2026);
    expect(y.weeks).toBe(53);
    expect(y.firstMon).toBe('2025-12-29');
    expect(y.months).toHaveLength(12);
    expect(y.months[0]).toMatchObject({ ym: '2026-01', label: '1月', col: 1 });
    expect(y.months[11]).toMatchObject({ ym: '2026-12', label: '12月', col: 49 });
    expect(quarterMonths('2026-12-18')).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(quarterMonths('2026-01-05')).toEqual(['2026-01', '2026-02', '2026-03']);
    expect(monthInfo('2026-10')).toMatchObject({ weeks: 5, firstMon: '2026-09-28' });
    expect(monthInfo('2026-11')).toMatchObject({ weeks: 6, firstMon: '2026-10-26' });
    expect(monthInfo('2026-12')).toMatchObject({ weeks: 5, firstMon: '2026-11-30' });
    expect(monthTitle('2026-12')).toBe('2026 年 12 月');
  });

  it('labels ranges and shifts anchor across years with day clamping', () => {
    expect(rangeLabel('year', '2026-12-18')).toBe('2026 年');
    expect(rangeLabel('quarter', '2026-12-18')).toBe('2026 年 Q4');
    expect(rangeLabel('month', '2026-12-18')).toBe('2026 年 12 月');
    expect(shiftAnchor('year', '2026-12-18', 1)).toBe('2027-12-18');
    expect(shiftAnchor('year', '2026-12-18', -1)).toBe('2025-12-18');
    expect(shiftAnchor('quarter', '2026-11-15', 1)).toBe('2027-02-15');
    expect(shiftAnchor('quarter', '2026-01-15', -1)).toBe('2025-10-15');
    expect(shiftAnchor('month', '2026-12-18', 1)).toBe('2027-01-18');
    expect(shiftAnchor('month', '2026-01-31', 1)).toBe('2026-02-28');
    expect(rangeLabel('year', shiftAnchor('year', '2026-12-18', 1))).toBe('2027 年');
    expect(rangeLabel('quarter', shiftAnchor('quarter', '2026-12-18', 1))).toBe('2027 年 Q1');
    expect(rangeLabel('month', shiftAnchor('month', '2026-12-18', 1))).toBe('2027 年 1 月');
  });

  it('writes view hints and labels without Chinese weekday names', () => {
    expect(viewHint('year', '2026-12-18')).toContain('53 周 × 7 行');
    expect(viewHint('year', '2026-12-18')).toContain('Mon / Wed / Fri');
    expect(viewHint('quarter', '2026-12-18')).toContain('10 月｜11 月｜12 月');
    expect(viewHint('month', '2026-12-18')).toContain('48px');
    expect(viewHint('month', '2026-12-18')).toContain('4px');
    expect(viewHint('month', '2026-12-18')).toContain('N=0 不显示');
    expect(dayTitle('2026-12-22')).toBe('日视图 · 2026-12-22 Tue');
    const st = { c: 2, t: 1 as const, i: false, s: true, d: false };
    expect(cellLabel('2026-12-22', st)).toContain('即将延期（7天内到期）');
    expect(bigTileLabel('2026-12-22', st)).toContain('当天方块 64px');
    const texts = [
      viewHint('year', '2026-12-18'),
      viewHint('quarter', '2026-12-18'),
      viewHint('month', '2026-12-18'),
      dayTitle('2026-12-22'),
      cellLabel('2026-12-22', st),
      bigTileLabel('2026-12-22', st),
    ];
    for (const text of texts) expect(text).not.toMatch(forbiddenWeekday);
  });

  it('reduces UI actions for view switch, range shift, month jump and today', () => {
    let s = reduceHeatmapUi(INITIAL_HEATMAP_UI, { type: 'view', view: 'quarter' }, '2026-12-18');
    expect(s.view).toBe('quarter');
    s = reduceHeatmapUi(s, { type: 'shift', delta: 1 }, '2026-12-18');
    expect(s.anchor).toBe('2027-03-18');
    expect(rangeLabel(s.view, s.anchor!)).toBe('2027 年 Q1');
    s = reduceHeatmapUi(s, { type: 'jump', ym: '2026-11' }, '2026-12-18');
    expect(s).toMatchObject({ view: 'month', anchor: '2026-11-01' });
    s = reduceHeatmapUi(s, { type: 'select', iso: '2026-11-09' }, '2026-12-18');
    expect(s).toMatchObject({ selectedDay: '2026-11-09', dayReloadKey: 1 });
    s = reduceHeatmapUi(s, { type: 'retryDay' }, '2026-12-18');
    expect(s.dayReloadKey).toBe(2);
    const t = reduceHeatmapUi(s, { type: 'today' }, '2026-12-18');
    expect(t).toMatchObject({
      view: 'month',
      anchor: '2026-12-18',
      selectedDay: '2026-12-18',
      dayReloadKey: 3,
    });
    expect(reduceHeatmapUi(t, { type: 'shift', delta: -1 }, '2026-12-18').anchor).toBe(
      '2026-11-18',
    );
  });

  it('falls back to the Asia/Shanghai date when today is null', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-17T15:59:00Z'));
      expect(
        reduceHeatmapUi(INITIAL_HEATMAP_UI, { type: 'today' }, null),
      ).toMatchObject({ anchor: '2026-12-17', selectedDay: '2026-12-17' });
      vi.setSystemTime(new Date('2026-12-17T16:01:00Z'));
      expect(
        reduceHeatmapUi(INITIAL_HEATMAP_UI, { type: 'today' }, null),
      ).toMatchObject({ anchor: '2026-12-18', selectedDay: '2026-12-18' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('loads a day through the client', async () => {
    const data = dayData();
    vi.mocked(getHeatmapDay).mockResolvedValue(data);
    await expect(loadHeatmapDay('2026-12-18')).resolves.toBe(data);
    expect(getHeatmapDay).toHaveBeenCalledWith('2026-12-18');
  });
});

describe('HeatmapView views and geometry', () => {
  beforeEach(() => {
    vi.mocked(getHeatmapDay).mockReset();
  });

  it('renders the year view with 53 weeks, month labels, weekdays and blanks', () => {
    const html = renderToStaticMarkup(createElement(HeatmapView, props()));
    expect(html).toContain('id="sec-main"');
    expect(html).toContain('日历热力图');
    expect(html).toContain('在跑 8 个项目 · 节点计划完成日');
    expect(html).toContain('2026 年');
    expect(html).toContain('grid-template-columns:28px 793px');
    expect(html).toContain('Mon');
    expect(html).toContain('Wed');
    expect(html).toContain('Fri');
    expect(html.match(/class="cell t0"/g)?.length).toBe(365);
    expect(html).toContain('class="blank"');
    expect(html).toContain('data-monthjump="2026-01"');
    expect(html).toContain('data-monthjump="2026-12"');
    expect(html).toContain('1月');
    expect(html).toContain('12月');
    expect(html).not.toMatch(forbiddenWeekday);
    expect(html).not.toContain('class="dn"');
  });

  it('renders three quarter month blocks with date numbers and no counts', () => {
    const calendar = {
      '2026-10-01': { count: 4, overdue: 0, items: [] },
      '2026-11-02': { count: 6, overdue: 0, items: [] },
      '2026-12-18': { count: 1, overdue: 0, items: [dueItem] },
    };
    const html = renderToStaticMarkup(
      createElement(HeatmapView, props({ view: 'quarter', calendar })),
    );
    expect(html).toContain('2026 年 Q4');
    expect(html.match(/class="mblk"/g)?.length).toBe(3);
    expect(html).toContain('class="qcal"');
    expect(html).toContain('data-month="2026-10"');
    expect(html).toContain('data-month="2026-11"');
    expect(html).toContain('data-month="2026-12"');
    expect(html).toContain('data-monthtitle="2026-10"');
    expect(html).toContain('aria-label="查看 2026 年 10 月月视图"');
    expect(html).toContain('cell qc t2');
    expect(html).toContain('cell qc t1');
    expect(html).toContain('<span class="dn">1</span>');
    expect(html).toContain('<span class="dn">18</span>');
    expect(html).toContain('class="blankm"');
    expect(html).not.toContain('class="cnt"');
    expect(html).not.toMatch(forbiddenWeekday);
  });

  it('renders the month view with 48px cells, counts only when N > 0 and nav', () => {
    const calendar = {
      '2026-12-18': { count: 5, overdue: 0, items: [dueItem] },
      '2026-12-19': { count: 0, overdue: 0, items: [] },
    };
    const html = renderToStaticMarkup(
      createElement(HeatmapView, props({ view: 'month', calendar })),
    );
    expect(html).toContain('2026 年 12 月');
    expect(html).toContain('class="mblk mbig"');
    expect(html).toContain('data-mnav="-1"');
    expect(html).toContain('data-mnav="1"');
    expect(html).toContain('aria-label="上一月"');
    expect(html).toContain('aria-label="下一月"');
    expect(html).toContain('cell mc t2');
    expect(html).toContain('<span class="dn">18</span>');
    expect(html.match(/class="cnt"/g)?.length).toBe(1);
    expect(html).toContain('<span class="cnt" aria-hidden="true">5</span>');
    expect(html).toContain('class="cell mc t0"');
    expect(html.match(/class="cell mc /g)?.length).toBe(31);
    expect(html).toContain('class="blankm"');
    expect(html).toContain('class="ly ov-dot"');
    expect(html).toContain('class="ly ov-today"');
    expect(html).not.toMatch(forbiddenWeekday);
  });

  it('renders empty state as all t0 liquid without overlays, counts or today frame', () => {
    const calendar = {
      '2026-10-01': { count: 6, overdue: 2, items: [dueItem] },
      '2026-12-18': { count: 7, overdue: 1, items: [dueItem] },
    };
    const history = { '2026-10-01': { snapshot: true, backfilled: true } };
    const gridOf = (html: string) => html.slice(html.indexOf('id="hc-scroll"'), html.indexOf('id="hc-hint"'));
    for (const view of ['month', 'quarter'] as const) {
      const html = renderToStaticMarkup(
        createElement(HeatmapView, props({ view, calendar, overdueHistory: history, runningProjects: 0 })),
      );
      expect(html).toContain('在跑 0 个项目');
      const grid = gridOf(html);
      expect(grid).not.toContain('class="ly ov-dot"');
      expect(grid).not.toContain('class="ly ov-today"');
      expect(grid).not.toContain('class="cnt"');
      expect(grid).not.toMatch(/cell (?:qc|mc) i\d/);
      expect(grid).toMatch(/cell (?:qc|mc) t0/g);
      expect(grid).not.toMatch(/cell (?:qc|mc) t[123]/);
    }
    const yearHtml = renderToStaticMarkup(
      createElement(HeatmapView, props({ calendar, overdueHistory: history, runningProjects: 0 })),
    );
    expect(yearHtml).toContain('在跑 0 个项目');
    const yearGrid = gridOf(yearHtml);
    expect(yearGrid.match(/class="cell t0"/g)?.length).toBe(365);
    expect(yearGrid).not.toMatch(/class="cell (?:i\d|t[123])"/);
    expect(yearGrid).not.toContain('class="ly ov-dot"');
    expect(yearGrid).not.toContain('class="ly ov-today"');
  });

  it('wires view controls, range nav, today, month jumps and cells', () => {
    const p = props();
    const tree = HeatmapView(p);
    const els = collect(tree);
    const yearBtn = els.find((el) => el.props?.['data-heroview'] === 'year');
    const monthBtn = els.find((el) => el.props?.['data-heroview'] === 'month');
    expect(yearBtn?.props?.['aria-pressed']).toBe(true);
    expect(monthBtn?.props?.['aria-pressed']).toBe(false);
    monthBtn?.props?.onClick();
    expect(p.onViewChange).toHaveBeenCalledWith('month');
    els.find((el) => el.props?.['data-nav'] === '1')?.props?.onClick();
    expect(p.onShift).toHaveBeenCalledWith(1);
    els.find((el) => el.props?.['data-nav'] === '-1')?.props?.onClick();
    expect(p.onShift).toHaveBeenCalledWith(-1);
    els.find((el) => el.props?.id === 'hc-today')?.props?.onClick();
    expect(p.onToday).toHaveBeenCalledTimes(1);
    els.find((el) => el.props?.['data-monthjump'] === '2026-07')?.props?.onClick();
    expect(p.onJumpMonth).toHaveBeenCalledWith('2026-07');
    els.find((el) => el.props?.['data-day'] === '2026-03-05')?.props?.onClick();
    expect(p.onSelectDay).toHaveBeenCalledWith('2026-03-05');

    const qp = props({ view: 'quarter' });
    const qt = collect(HeatmapView(qp));
    qt.find((el) => el.props?.['data-monthtitle'] === '2026-11')?.props?.onClick();
    expect(qp.onJumpMonth).toHaveBeenCalledWith('2026-11');
    qt.find((el) => el.props?.['data-day'] === '2026-11-03')?.props?.onClick();
    expect(qp.onSelectDay).toHaveBeenCalledWith('2026-11-03');

    const mp = props({ view: 'month' });
    const mt = collect(HeatmapView(mp));
    mt.find((el) => el.props?.['data-mnav'] === '-1')?.props?.onClick();
    expect(mp.onShift).toHaveBeenCalledWith(-1);
    mt.find((el) => el.props?.['data-mnav'] === '1')?.props?.onClick();
    expect(mp.onShift).toHaveBeenCalledWith(1);
    mt.find((el) => el.props?.['data-monthtitle'] === '2026-12')?.props?.onClick();
    expect(mp.onJumpMonth).toHaveBeenCalledWith('2026-12');
    mt.find((el) => el.props?.['data-day'] === '2026-12-18')?.props?.onClick();
    expect(mp.onSelectDay).toHaveBeenCalledWith('2026-12-18');
  });

  it('renders loading skeletons with disabled controls and day loading slot', () => {
    const yearHtml = renderToStaticMarkup(createElement(HeatmapView, props({ loading: true })));
    expect(yearHtml).toContain('width:793px;height:103px');
    expect(yearHtml).toContain('id="hc-sub">—<');
    expect(yearHtml).toContain('disabled=""');
    expect(yearHtml).not.toContain('class="cell');
    const qHtml = renderToStaticMarkup(
      createElement(HeatmapView, props({ loading: true, view: 'quarter' })),
    );
    expect(qHtml).toContain('height:152px');
    expect(qHtml).toContain('height:180px');
    expect(qHtml.match(/class="hm-skel"/g)?.length).toBe(3);
    const mHtml = renderToStaticMarkup(
      createElement(HeatmapView, props({ loading: true, view: 'month' })),
    );
    expect(mHtml).toContain('width:360px;height:256px');

    const dayHtml = renderToStaticMarkup(
      createElement(HeatmapView, props({ selectedDay: '2026-12-18', dayLoading: true })),
    );
    expect(dayHtml).toContain('id="sec-day"');
    expect(dayHtml).toContain('日视图 · 2026-12-18 Fri');
    expect(dayHtml).toContain('正在加载…');
  });

  it('renders error rows with retry and keeps controls enabled', () => {
    const onRetry = vi.fn();
    const p = props({ error: true, onRetry });
    const html = renderToStaticMarkup(createElement(HeatmapView, p));
    expect(html).toContain('热力图数据加载失败，请重试');
    expect(html).toContain('重试');
    expect(html).not.toContain('class="cell');
    expect(html).not.toContain('id="hc-today" disabled');
    const els = collect(HeatmapView(p));
    els.find((el) => el.props?.className === 'cal-today-btn hm-retry')?.props?.onClick();
    expect(onRetry).toHaveBeenCalledTimes(1);

    const onRetryDay = vi.fn();
    const dayHtml = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({ selectedDay: '2026-12-18', dayError: true, onRetryDay }),
      ),
    );
    expect(dayHtml).toContain('热力图数据加载失败，请重试');
    const dayEls = collect(
      HeatmapView(props({ selectedDay: '2026-12-18', dayError: true, onRetryDay })),
    );
    dayEls.find((el) => el.props?.className === 'cal-today-btn hm-retry')?.props?.onClick();
    expect(onRetryDay).toHaveBeenCalledTimes(1);
  });

  it('renders forbidden state without cells or day view', () => {
    const html = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          forbidden: true,
          runningProjects: 5,
          selectedDay: '2026-12-18',
          day: dayData(),
        }),
      ),
    );
    expect(html).toContain('暂无权限查看项目数据');
    expect(html).toContain('id="hc-sub">—<');
    expect(html).not.toContain('class="cell');
    expect(html).not.toContain('id="sec-day"');
    expect(html).not.toContain('class="cnt"');
    expect(html).not.toContain('在跑 5 个项目');
  });

  it('renders four legend items with exact copy and hint', () => {
    const html = renderToStaticMarkup(createElement(HeatmapView, props()));
    expect(html).toContain('蓝阶深浅＝工作量');
    expect(html).toContain('冰冻＝已延期（历史保留）');
    expect(html).toContain('红点＝即将延期（7天内到期）');
    expect(html).toContain('外框＝今天');
    expect(html).toContain('class="lgsub"');
    expect(html).toContain('蓝阶 4 档（按当天到期节点数）：浅灰＝当天无到期 · 浅蓝＝1–2 个 · 中蓝＝3–5 个 · 深蓝＝6 个及以上');
    expect(html).toContain('红点与今天外框都是叠加层，不改格子本体、不改 13×13 占位。');
    expect(html).toContain('年视图：53 周 × 7 行，从 Mon 起；左侧标 Mon / Wed / Fri；每格 13px、行列间距 2px。');
    expect(html).toContain('class="hint"');
    expect(html).not.toMatch(forbiddenWeekday);
  });
});

describe('Heatmap day view', () => {
  it('renders due rows and empty line, with row callback and badges', () => {
    const onOpenProject = vi.fn();
    const day = dayData({
      mode: 'future',
      due_count: 1,
      due_items: [dueItem],
      overdue_items: [overdueItem],
      backfilled_items: [backItem],
    });
    const cal = {
      '2026-12-18': {
        count: 1,
        overdue: 0,
        items: [
          {
            project_id: 11,
            project_no: 'TR-270101',
            project_name: '项目甲',
            node_no: 3,
            node_name: '试产',
            node_owner: '李四',
            status: '进行中' as const,
            overdue_days: 0,
          },
        ],
      },
    };
    const p = props({ selectedDay: '2026-12-18', day, calendar: cal, onOpenProject });
    const html = renderToStaticMarkup(createElement(HeatmapView, p));
    expect(html).toContain('id="sec-day"');
    expect(html).toContain('日视图 · 2026-12-18 Fri');
    expect(html).toContain('当天到期节点');
    expect(html).toContain('计划完成日 2026-12-18 · 1 个');
    expect(html).toContain('data-kind="due"');
    expect(html).not.toContain('data-kind="hist"');
    expect(html).not.toContain('data-kind="live"');
    expect(html).not.toContain('data-kind="back"');
    expect(html).toContain('data-code="TR-270101"');
    expect(html).toContain('data-seq="3"');
    expect(html).toContain('class="nbadge nd-run"');
    expect(html).toContain('负责人 李四 · 品质主管');
    const blankRole = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          selectedDay: '2026-12-18',
          day: dayData({
            due_items: [{ ...dueItem, owner_name: '李四', owner_role: '' }],
          }),
        }),
      ),
    );
    expect(blankRole).toContain('负责人 李四 · —');
    expect(html).toContain('aria-label="当天方块 64px：2026-12-18 Fri，即将延期（7天内到期）、今天，工作量 浅蓝（1–2 个到期）"');
    const els = collect(HeatmapView(p));
    const row = els.find((el) => el.props?.className === 'drow');
    row?.props?.onClick();
    expect(onOpenProject).toHaveBeenCalledWith(11, 3);

    const empty = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({ selectedDay: '2026-12-18', day: dayData({ mode: 'future', due_count: 0 }) }),
      ),
    );
    expect(empty).toContain('当天没有到期节点');
  });

  it('renders history snapshot, backfill and no_snapshot states', () => {
    const hist = dayData({
      mode: 'history',
      snapshot_state: 'ok',
      due_items: [dueItem],
      overdue_items: [overdueItem],
      backfilled_items: [backItem],
      due_count: 1,
    });
    const cal = {
      '2026-12-15': {
        count: 1,
        overdue: 1,
        items: [
          {
            project_id: 11,
            project_no: 'TR-270101',
            project_name: '项目甲',
            node_no: 3,
            node_name: '试产',
            node_owner: '李四',
            status: '进行中' as const,
            overdue_days: 3,
          },
        ],
      },
    };
    const history = { '2026-12-15': { snapshot: true, backfilled: false } };
    const html = renderToStaticMarkup(
      createElement(HeatmapView, props({ selectedDay: '2026-12-15', day: hist, calendar: cal, overdueHistory: history })),
    );
    expect(html).toContain('当天逾期节点（历史快照）');
    expect(html).toContain('按当时记录，不随今天状态变');
    expect(html).toContain('曾逾期完成');
    expect(html).toContain('当天有过逾期记录、后来已完成（历史回填）');
    expect(html).toContain('data-kind="hist"');
    expect(html).toContain('data-kind="back"');
    expect(html).toContain('逾期 3 天');
    expect(html).toContain('计划完成 2026-12-10');
    expect(html).toContain('实际完成 2026-12-14');
    expect(html).toContain('class="nbadge nd-done"');
    expect(html).toContain('已延期（冰冻，历史保留）· 2 条逾期记录');

    const noSnap = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          selectedDay: '2026-12-15',
          day: dayData({ mode: 'history', snapshot_state: 'no_snapshot', overdue_items: [overdueItem] }),
        }),
      ),
    );
    expect(noSnap).not.toContain('该日无快照');
    expect(noSnap).toContain('已延期（冰冻，历史保留）· 1 条逾期记录');
    expect(noSnap).toMatch(/<button[^>]+data-kind="hist"/);
    expect(noSnap).toContain('项目甲');
    expect(noSnap).toContain('TR-270101');
    expect(noSnap).toContain('#3');
    expect(noSnap).toContain('计划完成 2026-12-15');
    expect(noSnap).toContain('逾期 3 天');
    expect(noSnap).toContain('负责人 李四');
    expect(noSnap).toContain('当日无到期节点；以下为该日历史逾期记录（快照）。以下为当时记录，节点后续可能已改期/完成');
    expect(noSnap).toContain('· 1 条逾期记录');
    expect(noSnap).toContain('按当时记录，不随今天状态变');

    const noBack = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({ selectedDay: '2026-12-15', day: dayData({ mode: 'history', snapshot_state: 'ok' }) }),
      ),
    );
    expect(noBack).not.toContain('曾逾期完成');
  });

  it('keeps clean past days unfrozen and lists due plus history together', () => {
    const clean = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          selectedDay: '2026-12-18',
          day: dayData({
            date: '2026-12-18',
            mode: 'history',
            snapshot_state: 'ok',
            due_count: 0,
          }),
        }),
      ),
    );
    expect(clean).not.toContain('已延期（冰冻，历史保留）');
    expect(clean).not.toMatch(/<button[^>]+data-kind="hist"/);
    expect(clean).not.toContain('以下为当时记录，节点后续可能已改期/完成');
    expect(clean).not.toContain('该日无快照');

    const cleanNoSnap = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          selectedDay: '2026-12-18',
          day: dayData({
            date: '2026-12-18',
            mode: 'history',
            snapshot_state: 'no_snapshot',
            due_count: 0,
          }),
        }),
      ),
    );
    expect(cleanNoSnap).not.toContain('已延期（冰冻，历史保留）');
    expect(cleanNoSnap).not.toMatch(/<button[^>]+data-kind="hist"/);
    expect(cleanNoSnap).toContain('该日无快照（历史逾期自 v0.13.0 起完整记录）');

    const both = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          selectedDay: '2026-12-15',
          day: dayData({
            date: '2026-12-15',
            mode: 'history',
            snapshot_state: 'ok',
            due_count: 1,
            due_items: [dueItem],
            overdue_items: [overdueItem],
          }),
        }),
      ),
    );
    expect(both).toMatch(/<button[^>]+data-kind="due"/);
    expect(both).toMatch(/<button[^>]+data-kind="hist"/);
    expect(both).toContain('以下为该日历史逾期记录（快照）');
    expect(both).not.toContain('当日无到期节点；');
  });

  it('adds historical counts to aria labels and titles across all four views', () => {
    const historyDay = dayData({
      date: '2026-12-15',
      mode: 'history',
      snapshot_state: 'no_snapshot',
      overdue_items: [overdueItem, { ...overdueItem, project_id: 13, node_no: 4 }],
      backfilled_items: [backItem],
    });
    const calendarLabel =
      '2026-12-15，无到期节点，已延期（冰冻，历史保留）· 3 条逾期记录，工作量 浅灰（无到期）';
    for (const view of ['year', 'quarter', 'month'] as const) {
      const html = renderToStaticMarkup(
        createElement(
          HeatmapView,
          props({
            view,
            anchor: '2026-12-15',
            selectedDay: '2026-12-15',
            day: historyDay,
          }),
        ),
      );
      expect(html).toContain(`aria-label="${calendarLabel}"`);
      expect(html).toContain(`title="${calendarLabel}"`);
    }
    const dayHtml = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          view: 'month',
          anchor: '2026-12-15',
          selectedDay: '2026-12-15',
          day: historyDay,
        }),
      ),
    );
    const dayLabel =
      '当天方块 64px：2026-12-15 Tue，已延期（冰冻，历史保留）· 3 条逾期记录，工作量 浅灰（无到期）';
    expect(dayHtml).toContain(`aria-label="${dayLabel}"`);
    expect(dayHtml).toContain(`title="${dayLabel}"`);
    expect(dayHtml).toContain('已延期（冰冻，历史保留）· 3 条逾期记录');
    const overviewOnly = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          view: 'month',
          anchor: '2026-12-15',
          overdueHistory: { '2026-12-10': { snapshot: true, backfilled: false } },
        }),
      ),
    );
    const unknown =
      '2026-12-10，无到期节点，已延期（冰冻，历史保留）· 有逾期历史（历史保留），工作量 浅灰（无到期）';
    expect(overviewOnly).toContain(`aria-label="${unknown}"`);
    expect(overviewOnly).toContain(`title="${unknown}"`);
    expect(overviewOnly).not.toMatch(/\d+ 条逾期记录/);
    expect(overviewOnly).not.toContain('条逾期记录');
  });

  it('omits history counts until a day is loaded and shows exact counts for loaded days', () => {
    const noNumber =
      '2026-12-10，无到期节点，已延期（冰冻，历史保留）· 有逾期历史（历史保留），工作量 浅灰（无到期）';
    const calOverdue = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          view: 'month',
          anchor: '2026-12-15',
          calendar: { '2026-12-10': { count: 0, overdue: 4, items: [] } },
        }),
      ),
    );
    expect(calOverdue).toContain(`aria-label="${noNumber}"`);
    expect(calOverdue).not.toMatch(/\d+ 条逾期记录/);

    const selectedLoading = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          view: 'month',
          anchor: '2026-12-15',
          selectedDay: '2026-12-10',
          overdueHistory: { '2026-12-10': { snapshot: true, backfilled: true } },
        }),
      ),
    );
    expect(selectedLoading).toContain(`aria-label="${noNumber}"`);
    expect(selectedLoading).not.toMatch(/\d+ 条逾期记录/);

    const cached = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          view: 'month',
          anchor: '2026-12-15',
          overdueHistory: { '2026-12-10': { snapshot: true, backfilled: false } },
          historyCounts: { '2026-12-10': 4 },
        }),
      ),
    );
    expect(cached).toContain(
      '2026-12-10，无到期节点，已延期（冰冻，历史保留）· 4 条逾期记录，工作量 浅灰（无到期）',
    );

    const loadedFour = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          view: 'month',
          anchor: '2026-12-15',
          selectedDay: '2026-12-10',
          overdueHistory: { '2026-12-10': { snapshot: true, backfilled: false } },
          day: dayData({
            date: '2026-12-10',
            mode: 'history',
            snapshot_state: 'ok',
            overdue_items: [
              overdueItem,
              { ...overdueItem, project_id: 14 },
              { ...overdueItem, project_id: 15 },
            ],
            backfilled_items: [{ ...backItem, project_id: 16 }],
          }),
        }),
      ),
    );
    expect(loadedFour).toContain(
      '2026-12-10，无到期节点，已延期（冰冻，历史保留）· 4 条逾期记录，工作量 浅灰（无到期）',
    );
    expect(loadedFour).toContain('class="chip br">已延期（冰冻，历史保留）· 4 条逾期记录');
  });

  it('formats unknown history counts without digits', () => {
    const frozen = { c: 0, t: 0 as const, i: true, s: false, d: false };
    expect(stateText(frozen)).toBe('已延期（冰冻，历史保留）· 有逾期历史（历史保留）');
    expect(stateText(frozen, null)).toBe('已延期（冰冻，历史保留）· 有逾期历史（历史保留）');
    expect(stateText(frozen, 0)).toBe('已延期（冰冻，历史保留）· 有逾期历史（历史保留）');
    expect(stateText(frozen, 2)).toBe('已延期（冰冻，历史保留）· 2 条逾期记录');
    expect(cellLabel('2026-12-10', frozen)).toBe(
      '2026-12-10，无到期节点，已延期（冰冻，历史保留）· 有逾期历史（历史保留），工作量 浅灰（无到期）',
    );
    expect(bigTileLabel('2026-12-10', frozen)).not.toMatch(/\d+ 条逾期记录/);
    expect(cellLabel('2026-12-10', { ...frozen, histCount: 4 })).toContain('· 4 条逾期记录');
  });

  it('renders the full live overdue list for today with nullable fields dashed', () => {
    const items = Array.from({ length: 8 }, (_, i) => ({
      ...overdueItem,
      project_id: 100 + i,
      node_no: i + 1,
      phase: i === 0 ? null : overdueItem.phase,
      owner_role: i === 0 ? null : overdueItem.owner_role,
      owner_name: i === 0 ? null : overdueItem.owner_name,
      status: i === 0 ? null : overdueItem.status,
    }));
    const html = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          selectedDay: '2026-12-18',
          day: dayData({
            mode: 'today',
            overdue_items: items,
            backfilled_items: [backItem],
          }),
        }),
      ),
    );
    expect(html).toContain('当天逾期节点');
    expect(html).toContain('按当前状态 · 共 8 个');
    expect(html.match(/<button[^>]+data-kind="live"/g)?.length).toBe(8);
    expect(html).toContain('data-kind="back"');
    expect(html).toContain('负责人 —');
    expect(html).toContain('· — ·');
    expect(html).not.toContain('另有');
    expect(html).not.toContain(forbiddenWeekday);

    const noBack = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          selectedDay: '2026-12-18',
          day: dayData({ mode: 'today', overdue_items: [overdueItem] }),
        }),
      ),
    );
    expect(noBack).not.toContain('曾逾期完成');
  });

  it('marks overlays and chips for today / soon / ice states', () => {
    const html = renderToStaticMarkup(
      createElement(
        HeatmapView,
        props({
          today: '2026-12-18',
          calendar: {
            '2026-12-15': { count: 3, overdue: 1, items: [dueItem] },
            '2026-12-18': { count: 6, overdue: 0, items: [dueItem] },
            '2026-12-22': { count: 2, overdue: 0, items: [{ ...dueItem, status: '未开始' }] },
          },
          overdueHistory: { '2026-12-15': { snapshot: true, backfilled: false } },
          selectedDay: '2026-12-15',
          day: dayData({ mode: 'history', snapshot_state: 'ok', overdue_items: [overdueItem] }),
        }),
      ),
    );
    expect(html).toContain('class="chip br">已延期（冰冻，历史保留）');
    expect(html).toContain('class="chip">');
    expect(html).toContain('<b>工作量 2 档</b>');
    expect(html).toContain('<b>3</b> 个到期节点');
    expect(html).toContain('class="dbig i2"');
    expect(html).toContain('class="ly ov-dot"');
    expect(html).toContain('class="ly ov-today"');
  });
});

describe('Heatmap default wrapper', () => {
  it('renders initial year view with today anchor', () => {
    const html = renderToStaticMarkup(
      createElement(Heatmap, {
        today: '2026-12-18',
        calendar: {},
        overdueHistory: {},
        runningProjects: 8,
        loading: false,
        error: false,
        forbidden: false,
        onRetry: vi.fn(),
        onOpenProject: vi.fn(),
      }),
    );
    expect(html).toContain('id="sec-main"');
    expect(html).toContain('2026 年');
    expect(html).toContain('aria-pressed="true"');
    expect(html).not.toContain('id="sec-day"');
  });
});

describe('Heatmap 色板 v1（CSS 色块替代 PNG 贴图）', () => {
  const css = readFileSync(new URL('./Heatmap.css', import.meta.url), 'utf8');
  const tsx = readFileSync(new URL('./Heatmap.tsx', import.meta.url), 'utf8');

  it('在 .hm 作用域定义液态/冰态 8 个局部变量并供格子与图例共用', () => {
    expect(css).toMatch(/--heat-l0:\s*#b4bdc6;/);
    expect(css).toMatch(/--heat-l1:\s*#59a5d8;/);
    expect(css).toMatch(/--heat-l2:\s*#2d85bf;/);
    expect(css).toMatch(/--heat-l3:\s*#2a6f97;/);
    expect(css).toMatch(/--heat-i0:\s*#87a1b2;/);
    expect(css).toMatch(/--heat-i1:\s*#4c88b1;/);
    expect(css).toMatch(/--heat-i2:\s*#3c6b8b;/);
    expect(css).toMatch(/--heat-i3:\s*#305670;/);
    for (const [tier, token] of [
      ['t0', 'l0'],
      ['t1', 'l1'],
      ['t2', 'l2'],
      ['t3', 'l3'],
      ['i0', 'i0'],
      ['i1', 'i1'],
      ['i2', 'i2'],
      ['i3', 'i3'],
    ] as const) {
      expect(css).toMatch(
        new RegExp(
          `\\.hm \\.cell\\.${tier},\\s*\\.hm \\.sw\\.${tier},\\s*\\.hm \\.dbig\\.${tier} \\{\\s*background-color: var\\(--heat-${token}\\);`,
        ),
      );
    }
  });

  it('1px 内描边、冰态斜纹、红点 62%+白环、今日墨框 2px+白外隔齐备', () => {
    expect(css).toMatch(/box-shadow:\s*inset 0 0 0 1px rgba\(31, 35, 41, 0\.12\)/);
    expect(css).toMatch(/box-shadow:\s*inset 0 0 0 1px rgba\(12, 36, 60, 0\.35\)/);
    expect(css).toMatch(
      /repeating-linear-gradient\(\s*135deg,\s*rgba\(12, 36, 60, 0\.35\) 0 1\.5px,\s*transparent 1\.5px 5px\s*\)/,
    );
    expect(css).toMatch(/\.hm \.ly\.ov-dot \{[^}]*width: 62%;[^}]*height: 62%;[^}]*background: var\(--danger\);[^}]*border: 1\.5px solid #fff;/);
    expect(css).toMatch(/\.hm \.ly\.ov-today \{[^}]*box-shadow: 0 0 0 1px #fff, inset 0 0 0 2px var\(--ink\);/);
    expect(css).toMatch(/\.hm \.sw \{[^}]*border-radius: 2px;/);
  });

  it('不再引用旧 heatmap PNG 贴图与 .ly.tile', () => {
    expect(css).not.toContain('assets/heatmap');
    expect(css).not.toContain('.ly.tile');
    expect(css).not.toContain('.png');
    expect(tsx).not.toContain('assets/heatmap');
    expect(tsx).not.toContain('ly tile');
    expect(tsx).not.toContain('tile128');
    const html = renderToStaticMarkup(createElement(HeatmapView, props()));
    expect(html).not.toContain('ly tile');
    expect(html).toContain('class="sw t0"');
    expect(html).toContain('class="sw t3"');
    expect(html).toContain('class="sw i1"');
    expect(html).toContain('class="sw t1"><i class="ly ov-dot"></i></span>');
    expect(html).toContain('class="sw t0"><i class="ly ov-today"></i></span>');
    expect(html).toContain('今天外框 2px 墨线内框＋1px 白外隔');
  });
});
