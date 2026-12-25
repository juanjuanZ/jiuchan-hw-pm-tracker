import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type {
  HomeKpis as HomeKpisData,
  HomeProjectProgress,
  HomeWeekDueItem,
  ProjectRow,
  ReportSummary,
} from '../../api/types';
import Select from '../../components/Select';
import HomePage, {
  HomeKpis,
  HomeListView,
  ProjectProgress,
  WeekDue,
  homeKpiRate,
  visibleWeekDue,
} from './HomePage';

type El = { type?: unknown; props?: Record<string, any> };

function collect(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) {
    node.forEach((child) => collect(child, out));
    return out;
  }
  if (node && typeof node === 'object' && 'props' in (node as El)) {
    const el = node as El;
    if (el.type === Select) {
      out.push(el);
      return out;
    }
    if (typeof el.type === 'function') {
      collect((el.type as (props: Record<string, any>) => unknown)(el.props ?? {}), out);
      return out;
    }
    out.push(el);
    collect(el.props?.children, out);
  }
  return out;
}

function makeWeekDue(index: number, overrides: Partial<HomeWeekDueItem> = {}): HomeWeekDueItem {
  return {
    project_id: index,
    project_no: `P-${index}`,
    project_name: `项目${index}`,
    node_no: 1,
    node_name: '节点',
    node_owner: '王五',
    node_owner_role: '结构工程师',
    plan_date: '2026-12-18',
    status: '进行中',
    overdue_days: 0,
    ...overrides,
  };
}

function makeProject(overrides: Partial<HomeProjectProgress> = {}): HomeProjectProgress {
  return {
    project_id: 21,
    project_no: 'P-021',
    project_name: '项目乙',
    status: '进行中',
    risk: true,
    progress_pct: 75,
    owner: '赵六',
    owner_role: '产品经理',
    next_node: { node_no: 4, node_name: '验证', plan_date: '2026-12-20', overdue: true },
    ...overrides,
  };
}

function makeRow(overrides: Partial<ProjectRow> = {}): ProjectRow {
  return {
    id: 31,
    project_no: 'P-031',
    name: '项目丙',
    model: 'M1',
    status: '进行中',
    owner: '钱七',
    owner_role: '产品经理',
    owner_account_id: null,
    plan_start_date: '2026-12-01',
    plan_finish_date: '2027-01-10',
    actual_start_date: null,
    actual_finish_date: null,
    risk_note: null,
    next_follow_up: null,
    current_stage: '立项',
    progress_pct: 40,
    lagging_nodes: 0,
    node_count: 0,
    phase_progress: {
      立项: { completed: 1, applicable: 2 },
      EVT: { completed: 0, applicable: 0 },
      DVT: { completed: 0, applicable: 0 },
    },
    is_lagging: false,
    is_overdue: false,
    is_due_soon: false,
    created_at: '2026-12-01T00:00:00+08:00',
    updated_at: '2026-12-01T00:00:00+08:00',
    ...overrides,
  };
}

function makeSummary(items: ProjectRow[]): ReportSummary {
  return {
    stats: {
      total: items.length,
      status_counts: { 进行中: items.length, 后续工作: 0, 暂停中: 0, 已完成: 0, 停止: 0 },
      running: items.length,
      lagging: 0,
      due_soon: 0,
    },
    items,
  };
}

const fullKpis: HomeKpisData = {
  running_projects: 5,
  lagging_projects: 1,
  due_soon_nodes: 4,
  overdue_nodes: 2,
  focus_projects: 3,
  focus_lagging: 1,
  focus_overdue: 2,
  completion_rate: 67,
  done_projects: 3,
  total_projects: 7,
};

describe('home helpers', () => {
  it('formats completion rate', () => {
    expect(homeKpiRate(null)).toBe('—');
    expect(homeKpiRate(0)).toBe('0%');
    expect(homeKpiRate(67)).toBe('67%');
  });

  it('limits week due rows to eight unless expanded', () => {
    const items = Array.from({ length: 10 }, (_, index) => makeWeekDue(index + 1));
    expect(visibleWeekDue(items, false)).toHaveLength(8);
    expect(visibleWeekDue(items, true)).toHaveLength(10);
    expect(visibleWeekDue(items.slice(0, 3), false)).toHaveLength(3);
  });
});

describe('HomeKpis', () => {
  it('shows dashes while overview is not loaded', () => {
    const html = renderToStaticMarkup(createElement(HomeKpis, { kpis: null, loaded: false }));
    expect(html).toContain('id="home-kpis"');
    expect(html.match(/class="kpi"/g)?.length).toBe(4);
    expect(html).toContain('id="kpi-run">—<');
    expect(html).toContain('id="kpi-rate">—<');
    expect(html).not.toContain('其中滞后');
  });

  it('renders loaded KPI values with conditional danger emphasis', () => {
    const html = renderToStaticMarkup(
      createElement(HomeKpis, { kpis: fullKpis, loaded: true }),
    );
    expect(html).toContain('id="kpi-run">5<');
    expect(html).toContain('其中滞后 1');
    expect(html).toContain('id="kpi-due">4<');
    expect(html).toContain('另有已逾期 <span class="k-danger">2</span> 个');
    expect(html).toContain('id="kpi-focus">3<');
    expect(html).toContain('其中滞后 1・有超期 2');
    expect(html).toContain('节点平均进度');
    expect(html).toContain('按节点进度%平均');
    expect(html).toContain('id="kpi-rate">67%<');
    expect(html).toContain('项目完成 3/7');
    expect(html).not.toContain('整体完成率');
    expect(html).not.toContain('已完成项目');

    const zero = renderToStaticMarkup(
      createElement(HomeKpis, {
        kpis: { ...fullKpis, overdue_nodes: 0, completion_rate: null },
        loaded: true,
      }),
    );
    expect(zero).not.toContain('k-danger');
    expect(zero).toContain('另有已逾期 0 个');
    expect(zero).toContain('id="kpi-rate">—<');
  });
});

describe('WeekDue', () => {
  it('shows loading, error and empty states', () => {
    const loading = renderToStaticMarkup(
      createElement(WeekDue, {
        items: [],
        expanded: false,
        loading: true,
        error: false,
        onRetry: vi.fn(),
        onToggle: vi.fn(),
        onOpenProject: vi.fn(),
      }),
    );
    expect(loading).toContain('class="loading-text">加载中…');
    expect(loading.match(/class="skel-row"/g)?.length).toBe(2);

    const onRetry = vi.fn();
    const errorProps = {
      items: [],
      expanded: false,
      loading: false,
      error: true,
      onRetry,
      onToggle: vi.fn(),
      onOpenProject: vi.fn(),
    };
    const errorHtml = renderToStaticMarkup(createElement(WeekDue, errorProps));
    expect(errorHtml).toContain('本周要交加载失败');
    const retry = collect(WeekDue(errorProps)).find(
      (el) => el.type === 'button' && el.props?.children === '重试',
    )!;
    retry.props!.onClick();
    expect(onRetry).toHaveBeenCalledTimes(1);

    const empty = renderToStaticMarkup(
      createElement(WeekDue, {
        items: [],
        expanded: false,
        loading: false,
        error: false,
        onRetry: vi.fn(),
        onToggle: vi.fn(),
        onOpenProject: vi.fn(),
      }),
    );
    expect(empty).toContain('本周没有要交的节点');
    expect(empty).toMatch(/id="due-all"[^>]*hidden/);
    expect(empty).toContain('id="due-sub">');
  });

  it('folds rows above eight with a toggle and shows overdue details', () => {
    const items = Array.from({ length: 9 }, (_, index) => makeWeekDue(index + 1));
    items[0] = makeWeekDue(1, { overdue_days: 3, node_owner: '', status: '已完成' });
    const onToggle = vi.fn();
    const onOpenProject = vi.fn();
    const base = {
      items,
      expanded: false,
      loading: false,
      error: false,
      onRetry: vi.fn(),
      onToggle,
      onOpenProject,
    };
    const folded = renderToStaticMarkup(createElement(WeekDue, base));
    expect(folded.match(/class="due-row"/g)?.length).toBe(8);
    expect(folded).toContain('id="due-sub">共 9 条<');
    expect(folded).not.toMatch(/id="due-all"[^>]*hidden/);
    expect(folded).toContain('查看全部');
    expect(folded).toContain('逾期 3 天');
    expect(folded).toContain('dr-date is-late');
    expect(folded).toContain('#1 节点 · —');
    expect(folded).toContain('nbadge nd-done');

    const expanded = renderToStaticMarkup(
      createElement(WeekDue, { ...base, expanded: true }),
    );
    expect(expanded.match(/class="due-row"/g)?.length).toBe(9);
    expect(expanded).toContain('收起');

    const tree = collect(WeekDue(base));
    tree.find((el) => el.props?.id === 'due-all')!.props!.onClick();
    expect(onToggle).toHaveBeenCalledTimes(1);
    tree.find((el) => el.props?.className === 'due-row')!.props!.onClick();
    expect(onOpenProject).toHaveBeenCalledWith(1);

    const exactlyEight = Array.from({ length: 8 }, (_, index) => makeWeekDue(index + 1));
    const noToggle = renderToStaticMarkup(createElement(WeekDue, { ...base, items: exactlyEight }));
    expect(noToggle).toMatch(/id="due-all"[^>]*hidden/);
    expect(noToggle.match(/class="due-row"/g)?.length).toBe(8);
  });
});

describe('ProjectProgress', () => {
  it('shows loading, error and empty states', () => {
    const loading = renderToStaticMarkup(
      createElement(ProjectProgress, {
        projects: [],
        loading: true,
        error: false,
        onRetry: vi.fn(),
        onViewAll: vi.fn(),
        onOpenProject: vi.fn(),
      }),
    );
    expect(loading).toContain('class="loading-text">加载中…');
    expect(loading.match(/class="skel-row"/g)?.length).toBe(2);

    const onRetry = vi.fn();
    const errorProps = {
      projects: [],
      loading: false,
      error: true,
      onRetry,
      onViewAll: vi.fn(),
      onOpenProject: vi.fn(),
    };
    const errorHtml = renderToStaticMarkup(createElement(ProjectProgress, errorProps));
    expect(errorHtml).toContain('项目进度加载失败');
    collect(ProjectProgress(errorProps))
      .find((el) => el.type === 'button' && el.props?.children === '重试')!
      .props!.onClick();
    expect(onRetry).toHaveBeenCalledTimes(1);

    const empty = renderToStaticMarkup(
      createElement(ProjectProgress, {
        projects: [],
        loading: false,
        error: false,
        onRetry: vi.fn(),
        onViewAll: vi.fn(),
        onOpenProject: vi.fn(),
      }),
    );
    expect(empty).toContain('当前没有在跑的项目');
    expect(empty).toMatch(/id="prog-all"[^>]*hidden/);
    expect(empty).toContain('id="prog-sub">');
  });

  it('renders tags, progress bars, next node and actions', () => {
    const onViewAll = vi.fn();
    const onOpenProject = vi.fn();
    const projects = [
      makeProject(),
      makeProject({
        project_id: 22,
        project_name: '项目丁',
        risk: false,
        progress_pct: null,
        owner: '',
        next_node: null,
      }),
    ];
    const props = {
      projects,
      loading: false,
      error: false,
      onRetry: vi.fn(),
      onViewAll,
      onOpenProject,
    };
    const html = renderToStaticMarkup(createElement(ProjectProgress, props));
    expect(html).toContain('id="prog-sub">在跑 2 个项目<');
    expect(html).toContain('tag-risk">有风险');
    expect(html).toContain('tag-ok">正常');
    expect(html).toContain('pr-pct">75%');
    expect(html).toContain('style="width:75%"');
    expect(html).toContain('pr-pct">—');
    expect(html).toContain('style="width:0%"');
    expect(html).toContain('pr-owner">赵六 · 产品经理');
    expect(html).toContain('pr-owner">—');
    expect(html).toContain('#4 验证');
    expect(html).toContain('pr-date is-late');
    expect(html).toContain('class="pr-next">—');
    expect(html).not.toMatch(/id="prog-all"[^>]*hidden/);

    const tree = collect(ProjectProgress(props));
    tree.find((el) => el.props?.id === 'prog-all')!.props!.onClick();
    expect(onViewAll).toHaveBeenCalledTimes(1);
    tree.find((el) => el.props?.className === 'prog-row')!.props!.onClick();
    expect(onOpenProject).toHaveBeenCalledWith(21);
  });
});

describe('HomeListView', () => {
  function listProps(overrides: Partial<Parameters<typeof HomeListView>[0]> = {}) {
    return {
      filters: {},
      summary: null,
      loading: false,
      error: null,
      onFiltersChange: vi.fn(),
      onClear: vi.fn(),
      onRetry: vi.fn(),
      onOpenProject: vi.fn(),
      ...overrides,
    };
  }

  it('renders filter bar, count and loading state', () => {
    const html = renderToStaticMarkup(
      createElement(HomeListView, listProps({ loading: true, summary: makeSummary([]) })),
    );
    expect(html).toContain('id="report-filters"');
    expect(html).toContain('aria-label="首页清单筛选"');
    expect(html).toContain('id="report-count"');
    expect(html).toContain('全部项目 · 0 行');
    expect(html).toContain('正在跑');
    expect(html).toContain('滞后');
    expect(html).toContain('临期');
    expect(html).toContain('按阶段');
    expect(html).toContain('aria-label="按阶段筛选"');
    expect(html).toContain('aria-label="按状态筛选"');
    expect(html).toContain('class="sel"');
    expect(html).not.toContain('全部阶段完成');
    expect(html).toContain('按状态');
    expect(html).toContain('加载中…');
    expect(html.match(/class="skel-row"/g)?.length).toBe(3);
    expect(html).not.toContain('id="report-table"');
  });

  it('renders filtered table, wires filters and clears via empty state', () => {
    const filters = { filter: 'running' as const, stage: 'EVT' as const };
    const props = listProps({
      filters,
      summary: makeSummary([makeRow()]),
      onFiltersChange: vi.fn(),
      onOpenProject: vi.fn(),
    });
    const html = renderToStaticMarkup(createElement(HomeListView, props));
    expect(html).toContain('当前筛选 · 1 行');
    expect(html).toContain('id="report-wrap"');
    expect(html).toContain('class="table-wrap"');
    expect(html).toContain('id="report-table"');
    expect(html).toContain('aria-label="首页项目清单"');
    expect(html).toContain('项目丙');
    expect(html).not.toContain('stats-strip');
    expect(html).not.toContain('filter-count');

    const tree = collect(HomeListView(props));
    const chip = tree.find(
      (el) => el.type === 'button' && el.props?.children === '滞后',
    )!;
    chip.props!.onClick();
    expect(props.onFiltersChange).toHaveBeenCalledWith({ ...filters, filter: 'lagging' });
    const row = tree.find(
      (el) => el.type === 'tr' && String(el.props?.className ?? '').startsWith('row '),
    )!;
    row.props!.onClick();
    expect(props.onOpenProject).toHaveBeenCalledWith(31);

    const emptyProps = listProps({
      filters: { status: '已完成' },
      summary: makeSummary([]),
      onClear: vi.fn(),
    });
    const empty = renderToStaticMarkup(createElement(HomeListView, emptyProps));
    expect(empty).toContain('当前筛选下没有项目');
    expect(empty).toContain('清空筛选');
    expect(empty).toContain('当前筛选 · 0 行');
    collect(HomeListView(emptyProps))
      .find((el) => el.type === 'button' && el.props?.className === 'linkbtn')!
      .props!.onClick();
    expect(emptyProps.onClear).toHaveBeenCalledTimes(1);
  });

  it('forwards lagOnly when the home list lag count is clicked', () => {
    const onOpenProject = vi.fn();
    const props = listProps({
      summary: makeSummary([makeRow({ lagging_nodes: 2, is_lagging: true })]),
      onOpenProject,
    });
    const tree = collect(HomeListView(props));
    const lagBtn = tree.find(
      (el) =>
        el.type === 'button' &&
        el.props?.['aria-label'] === '查看 P-031 的滞后节点',
    )!;
    const stop = vi.fn();
    lagBtn.props!.onClick({ stopPropagation: stop });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(onOpenProject).toHaveBeenCalledWith(31, true);
  });

  it('shows list error with retry', () => {
    const onRetry = vi.fn();
    const props = listProps({ error: '加载失败，请重试', onRetry });
    const html = renderToStaticMarkup(createElement(HomeListView, props));
    expect(html).toContain('加载失败，请重试');
    expect(html).toContain('class="state-box err"');
    collect(HomeListView(props))
      .find((el) => el.type === 'button' && el.props?.children === '重试')!
      .props!.onClick();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('HomePage shell', () => {
  it('renders header export menu and all home cards in initial loading state', () => {
    const html = renderToStaticMarkup(
      createElement(HomePage, { onOpenProject: vi.fn(), onViewAll: vi.fn() }),
    );
    expect(html).toContain('id="v-home"');
    expect(html).toContain('aria-label="首页"');
    expect(html).toContain('class="page-title">首页<');
    expect(html).toContain('id="export-dd"');
    expect(html).toContain('id="btn-export"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="export-menu"');
    expect(html).toContain('id="export-menu"');
    expect(html).toContain('role="menu"');
    expect(html).toMatch(/id="export-menu"[^>]*hidden/);
    expect(html).toContain('导出 Excel');
    expect(html).toContain('class="dd-fmt">.xlsx<');
    expect(html).toContain('导出 CSV');
    expect(html).toContain('class="dd-fmt">UTF-8 BOM<');
    expect(html).toContain('id="home-kpis"');
    expect(html).toContain('id="sec-main"');
    expect(html).toContain('日历热力图');
    expect(html).toContain('id="due-card"');
    expect(html).toContain('id="prog-card"');
    expect(html).toContain('id="report-filters"');
    expect(html).toContain('id="report-count"');
    expect(html).not.toContain('id="report-table"');
    expect(html).not.toContain('class="stats-strip"');
    expect(html).not.toContain('filter-count');
    expect(html).not.toContain('汇报视图');
  });
});
