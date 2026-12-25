import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import type { ProjectFilters, ProjectRow, ProjectStatus } from '../api/types';
import Select from '../components/Select';
import ProjectListPage, {
  DeleteConfirmDialog,
  FILTER_STORAGE_KEY,
  FilterRow,
  LedgerEmpty,
  LedgerHeadActions,
  ProjectRowView,
  ProjectTable,
  applyFollowedId,
  batchFollowToast,
  deleteConfirmText,
  deleteOutcomeToast,
  displayValue,
  errorMessage,
  formatProgress,
  hasActiveFilters,
  ledgerCountText,
  loadLedger,
  loadStoredFilters,
  pendingBatchDelete,
  pendingSingleDelete,
  planDateClass,
  pruneSelected,
  resolveLedgerState,
  rowStateClass,
  runBatchFollow,
  runDelete,
  sanitizeFilters,
  saveStoredFilters,
  statusBadgeClass,
  toggleFilterParam,
  toggleSelectedAll,
  toggleSelectedId,
  visibleSelectedIds,
} from './ProjectListPage';

const baseRow: ProjectRow = {
  id: 1,
  project_no: 'DEMO-001',
  name: '示例项目',
  model: 'M-100',
  status: '进行中',
  owner: '张三',
  owner_role: '产品经理',
  owner_account_id: null,
  plan_start_date: null,
  plan_finish_date: '2026-12-31',
  actual_start_date: null,
  actual_finish_date: null,
  risk_note: null,
  next_follow_up: null,
  current_stage: 'EVT',
  progress_pct: 50,
  lagging_nodes: 0,
  phase_progress: {
    立项: { completed: 3, applicable: 3 },
    EVT: { completed: 7, applicable: 20 },
    DVT: { completed: 0, applicable: 5 },
  },
  is_lagging: false,
  is_overdue: false,
  is_due_soon: false,
  node_count: 28,
  created_at: '2026-12-01T08:00:00',
  updated_at: '2026-12-02T09:30:00',
};

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      data.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      data.delete(key);
    }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('display helpers', () => {
  it('renders dashes for empty values but keeps zero', () => {
    expect(displayValue(null)).toBe('—');
    expect(displayValue(undefined)).toBe('—');
    expect(displayValue('')).toBe('—');
    expect(displayValue('   ')).toBe('—');
    expect(displayValue(0)).toBe('0');
    expect(displayValue('EVT')).toBe('EVT');
  });

  it('formats progress percentage', () => {
    expect(formatProgress(null)).toBe('—');
    expect(formatProgress(0)).toBe('0%');
    expect(formatProgress(67)).toBe('67%');
  });
});

describe('rowStateClass', () => {
  it('prefers red for lagging/overdue over due soon', () => {
    expect(rowStateClass({ ...baseRow, is_lagging: true })).toBe('row-lagging');
    expect(rowStateClass({ ...baseRow, is_overdue: true })).toBe('row-lagging row-overdue');
    expect(rowStateClass({ ...baseRow, is_due_soon: true })).toBe('row-due-soon');
    expect(
      rowStateClass({ ...baseRow, is_lagging: true, is_due_soon: true }),
    ).toBe('row-lagging');
    expect(rowStateClass(baseRow)).toBe('row-normal');
  });
});

describe('filters', () => {
  it('detects active filters', () => {
    expect(hasActiveFilters({})).toBe(false);
    expect(hasActiveFilters({ filter: null, stage: null, status: null })).toBe(false);
    expect(hasActiveFilters({ filter: 'running' })).toBe(true);
    expect(hasActiveFilters({ stage: 'EVT' })).toBe(true);
    expect(hasActiveFilters({ status: '已完成' })).toBe(true);
  });

  it('sanitizes bad filter data', () => {
    expect(sanitizeFilters(null)).toEqual({});
    expect(sanitizeFilters('bad')).toEqual({});
    expect(sanitizeFilters({ filter: 'running', stage: 'EVT', status: '暂停中' })).toEqual({
      filter: 'running',
      stage: 'EVT',
      status: '暂停中',
    });
    expect(sanitizeFilters({ filter: 'bogus', stage: 'DVT', status: 'unknown' })).toEqual({
      stage: 'DVT',
    });
    expect(sanitizeFilters({ filter: 123, stage: [], status: {} })).toEqual({});
  });

  it('loads and saves filters to session storage', () => {
    const storage = fakeStorage({
      [FILTER_STORAGE_KEY]: JSON.stringify({ filter: 'lagging', stage: 'bad', status: '进行中' }),
    });
    expect(loadStoredFilters(storage)).toEqual({ filter: 'lagging', status: '进行中' });

    saveStoredFilters({ filter: 'due_soon', stage: 'DVT', status: null }, storage);
    expect(JSON.parse(storage.data.get(FILTER_STORAGE_KEY)!)).toEqual({
      filter: 'due_soon',
      stage: 'DVT',
    });

    saveStoredFilters({}, storage);
    expect(storage.data.has(FILTER_STORAGE_KEY)).toBe(false);
    expect(storage.removeItem).toHaveBeenCalledWith(FILTER_STORAGE_KEY);
  });

  it('ignores corrupt storage data', () => {
    const storage = fakeStorage({ [FILTER_STORAGE_KEY]: '{not json' });
    expect(loadStoredFilters(storage)).toEqual({});
    expect(loadStoredFilters(null)).toEqual({});
  });

  it('uses sessionStorage by default when available', () => {
    const storage = fakeStorage();
    vi.stubGlobal('sessionStorage', storage);
    saveStoredFilters({ filter: 'running' });
    expect(storage.setItem).toHaveBeenCalledWith(
      FILTER_STORAGE_KEY,
      JSON.stringify({ filter: 'running' }),
    );
    expect(loadStoredFilters()).toEqual({ filter: 'running' });
  });
});

describe('errorMessage', () => {
  it('maps errors to friendly Chinese text without codes', () => {
    expect(errorMessage(new ApiError(401, { detail: 'Not authenticated' }))).toBe(
      '登录已失效，请重新登录',
    );
    expect(errorMessage(new ApiError(500, { detail: 'Internal Server Error' }))).toBe(
      '加载失败，请重试',
    );
    expect(errorMessage(new TypeError('Failed to fetch'))).toBe('加载失败，请重试');
    expect(errorMessage(new Error('NetworkError'))).toBe('加载失败，请重试');
  });
});


function makeRow(overrides: Partial<ProjectRow> = {}): ProjectRow {
  return { ...baseRow, ...overrides };
}

type El = { type?: unknown; props?: Record<string, any> };

function collect(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) {
    node.forEach((child) => collect(child, out));
    return out;
  }
  if (node && typeof node === 'object' && 'props' in (node as El)) {
    const el = node as El;
    out.push(el);
    collect(el.props?.children, out);
  }
  return out;
}

function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node && typeof node === 'object' && 'props' in (node as El)) {
    return textOf((node as El).props?.children);
  }
  return '';
}

function findByText(root: unknown, tag: string, text: string): El {
  const found = collect(root).find((el) => el.type === tag && textOf(el.props?.children) === text);
  expect(found, `missing ${tag} with text ${text}`).toBeTruthy();
  return found!;
}

describe('cell helpers', () => {
  it('maps five statuses to badge classes', () => {
    const cases: [ProjectStatus, string][] = [
      ['进行中', 'st-run'],
      ['后续工作', 'st-follow'],
      ['暂停中', 'st-pause'],
      ['已完成', 'st-done'],
      ['停止', 'st-stop'],
    ];
    for (const [status, cls] of cases) {
      expect(statusBadgeClass(status)).toBe(cls);
      const html = renderToStaticMarkup(<ProjectRowView row={makeRow({ status })} />);
      expect(html).toContain(`class="badge ${cls}"`);
      const label = status === '停止' ? '终止' : status;
      expect(html).toContain(label);
      if (status === '停止') expect(html).not.toContain('>停止<');
    }
  });

  it('flags plan date overdue/soon and marks completed stage', () => {
    expect(planDateClass({ is_overdue: true, is_due_soon: true })).toBe('date-overdue');
    expect(planDateClass({ is_overdue: false, is_due_soon: true })).toBe('date-soon');
    expect(planDateClass({ is_overdue: false, is_due_soon: false })).toBe('');

    const html = renderToStaticMarkup(
      <ProjectRowView
        row={makeRow({
          current_stage: '全部阶段完成',
          plan_finish_date: '2026-01-01',
          is_overdue: true,
          lagging_nodes: 3,
          progress_pct: null,
          risk_note: '延期风险',
        })}
      />,
    );
    expect(html).toContain('class="stage-tag is-done"');
    expect(html).toContain('title="结项">结项<');
    expect(html).not.toContain('全部阶段完成');
    expect(html).toContain('class="date-overdue"');
    expect(html).toContain('<span class="lag-pill">3</span>');
    expect(html).not.toContain('lag-pill-btn');
    expect(html).toContain('class="risk-text"');
    expect(html).toContain('class="c-progress num">—<');
    expect(html).toContain('class="muted">—<');

    const soon = renderToStaticMarkup(
      <ProjectRowView row={makeRow({ plan_finish_date: '2026-12-20', is_due_soon: true })} />,
    );
    expect(soon).toContain('class="date-soon"');
    expect(soon).toContain('class="stage-tag" title="EVT">EVT<');
    expect(soon).toContain('class="lag-zero">0<');
  });

  it('marks only the three date cells with c-date and aligns them with widened columns', () => {
    const row = makeRow({
      plan_finish_date: '2026-09-27',
      actual_start_date: null,
      actual_finish_date: '2026-09-28',
      next_follow_up: '2026-12-23',
      is_overdue: true,
    });
    const table = ProjectTable({ rows: [row], ariaLabel: '项目总表' });
    const cols = collect(table).filter((el) => el.type === 'col');
    const widths = cols.map((el) => Number((el.props?.style as { width?: number } | undefined)?.width));
    expect(widths).toEqual([34, 92, 140, 64, 84, 84, 82, 96, 96, 56, 78, 110, 96, 88]);
    expect(widths.reduce((sum, w) => sum + w, 0)).toBe(1200);
    const headers = collect(table).filter((el) => el.type === 'th').map((el) => textOf(el.props?.children));
    expect(headers).toHaveLength(14);
    expect([headers[7], headers[8], headers[12]]).toEqual(['计划完成日', '实际完成日', '下次跟进']);

    const tree = ProjectRowView({ row });
    const tds = collect(tree).filter((el) => el.type === 'td');
    expect(tds).toHaveLength(14);
    const cDateIndexes = tds
      .map((td, i) => (String(td.props?.className ?? '').split(/\s+/).includes('c-date') ? i : -1))
      .filter((i) => i >= 0);
    expect(cDateIndexes).toEqual([7, 8, 12]);
    expect(tds[7].props?.title).toBe('2026-09-27');
    expect(tds[8].props?.title).toBe('2026-09-28');
    expect(tds[12].props?.title).toBe('2026-12-23');

    const html = renderToStaticMarkup(<ProjectRowView row={row} />);
    expect((html.match(/class="c-date"/g) ?? []).length).toBe(3);
    expect(html).toContain('<td class="c-date" title="2026-09-27"><span class="date-overdue">2026-09-27</span></td>');
    expect(html).toContain('<td class="c-date" title="2026-09-28">2026-09-28</td>');
    expect(html).toContain('<td class="c-date" title="2026-12-23">2026-12-23</td>');
  });

  it('shows owner as 姓名 · 岗位 and blank role as dash', () => {
    const html = renderToStaticMarkup(
      <ProjectRowView row={makeRow({ owner: '张三', owner_role: '结构工程师' })} />,
    );
    expect(html).toContain('<td title="张三 · 结构工程师">张三 · 结构工程师</td>');
    expect(html).not.toContain('<td title="张三 · 结构工程师">张三</td>');

    const blankRole = renderToStaticMarkup(
      <ProjectRowView row={makeRow({ owner: '张三', owner_role: '' })} />,
    );
    expect(blankRole).toContain('<td title="张三 · —">张三 · —</td>');

    const empty = renderToStaticMarkup(
      <ProjectRowView row={makeRow({ owner: '', owner_role: '结构工程师' })} />,
    );
    expect(empty).toContain('<td>—</td>');
    expect(empty).not.toContain('·');

    const dash = renderToStaticMarkup(
      <ProjectRowView row={makeRow({ owner: '—', owner_role: '结构工程师' })} />,
    );
    expect(dash).toContain('<td>—</td>');
    expect(dash).not.toContain('·');
  });

  it('renders 14 columns with selection checkbox and ops column for detail/delete', () => {
    const onDelete = vi.fn();
    const html = renderToStaticMarkup(
      <ProjectTable
        rows={[baseRow]}
        ariaLabel="项目总表"
        onOpenProject={() => undefined}
        onDelete={onDelete}
      />,
    );
    expect((html.match(/<th\b/g) ?? []).length).toBe(14);
    expect((html.match(/<col\b/g) ?? []).length).toBe(14);
    expect(html).toContain('>操作</th>');
    for (const header of [
      '项目编号',
      '项目名称',
      '型号',
      '项目状态',
      '当前阶段',
      '项目负责人',
      '计划完成日',
      '实际完成日',
      '进度%',
      '滞后节点数',
      '风险备注',
      '下次跟进',
    ]) {
      expect(html).toContain(`>${header}</th>`);
    }
    expect(html).toContain('aria-label="全选当前筛选结果"');
    expect(html).toContain('aria-label="选择 DEMO-001 示例项目"');
    expect(html).toContain('class="pname"');
    expect(html).not.toContain('name-cell');
    expect(html).toContain('aria-label="查看 DEMO-001 详情"');
    expect(html).toContain('aria-label="删除 DEMO-001"');
    expect(html).toContain('>详情<');
    expect(html).toContain('>删除<');
    expect(html.indexOf('class="c-ops"')).toBeLessThan(html.indexOf('aria-label="查看 DEMO-001 详情"'));
  });

  it('opens project from detail, delete, checkbox and row click/keyboard with propagation stopped', () => {
    const onOpen = vi.fn();
    const onToggleSelect = vi.fn();
    const onDelete = vi.fn();
    const tree = ProjectRowView({
      row: baseRow,
      onOpenProject: onOpen,
      onToggleSelect,
      onDelete,
    });
    const tr = collect(tree).find((el) => el.type === 'tr')!;
    const detail = collect(tree).find(
      (el) => el.type === 'button' && el.props?.['aria-label'] === '查看 DEMO-001 详情',
    )!;
    const del = collect(tree).find(
      (el) => el.type === 'button' && el.props?.['aria-label'] === '删除 DEMO-001',
    )!;
    const checkbox = collect(tree).find(
      (el) => el.type === 'input' && el.props?.type === 'checkbox',
    )!;

    const stopDetail = vi.fn();
    detail.props!.onClick({ stopPropagation: stopDetail });
    expect(stopDetail).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(baseRow.id);

    const stopDelete = vi.fn();
    del.props!.onClick({ stopPropagation: stopDelete });
    expect(stopDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith(baseRow);
    expect(onOpen).toHaveBeenCalledTimes(1);

    const stopCheck = vi.fn();
    checkbox.props!.onClick({ stopPropagation: stopCheck });
    expect(stopCheck).toHaveBeenCalledTimes(1);
    checkbox.props!.onChange();
    expect(onToggleSelect).toHaveBeenCalledWith(baseRow.id);
    expect(onOpen).toHaveBeenCalledTimes(1);

    tr.props!.onClick();
    expect(onOpen).toHaveBeenCalledTimes(2);

    const prevent = vi.fn();
    tr.props!.onKeyDown({ key: 'Enter', target: tr, currentTarget: tr, preventDefault: prevent });
    expect(prevent).toHaveBeenCalledTimes(1);
    tr.props!.onKeyDown({
      key: ' ',
      target: tr,
      currentTarget: tr,
      preventDefault: () => undefined,
    });
    expect(onOpen).toHaveBeenCalledTimes(4);
    tr.props!.onKeyDown({
      key: 'Enter',
      target: detail,
      currentTarget: tr,
      preventDefault: () => undefined,
    });
    expect(onOpen).toHaveBeenCalledTimes(4);
  });

  it('attaches row state classes for lagging, overdue, due soon, normal and selected', () => {
    const html = renderToStaticMarkup(
      <ProjectTable
        rows={[
          makeRow({ id: 1, is_lagging: true, lagging_nodes: 2 }),
          makeRow({ id: 2, is_overdue: true, lagging_nodes: 0 }),
          makeRow({ id: 3, is_due_soon: true }),
          makeRow({ id: 4 }),
        ]}
        ariaLabel="项目总表"
        selectedIds={new Set([1])}
        onOpenProject={() => undefined}
      />,
    );
    const bodyRows = [...html.matchAll(/<tr class="([^"]+)"/g)].map((m) => m[1]);
    expect(bodyRows).toEqual([
      'row is-sel row-lagging',
      'row row-lagging row-overdue',
      'row row-due-soon',
      'row row-normal',
    ]);
    const readOnly = renderToStaticMarkup(
      <ProjectTable rows={[makeRow({ is_overdue: true })]} ariaLabel="汇报清单" />,
    );
    expect(readOnly).toContain('class="row-lagging row-overdue"');
  });

  it('opens detail with lagOnly from lag count > 0 and leaves 0 non-interactive', () => {
    const onOpen = vi.fn();
    const tree = ProjectRowView({
      row: makeRow({ lagging_nodes: 2, is_lagging: true }),
      onOpenProject: onOpen,
    });
    const lagBtn = collect(tree).find(
      (el) =>
        el.type === 'button' &&
        el.props?.['aria-label'] === '查看 DEMO-001 的滞后节点',
    )!;
    const stop = vi.fn();
    lagBtn.props!.onClick({ stopPropagation: stop });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(1, true);

    const zero = renderToStaticMarkup(
      <ProjectRowView row={makeRow({ lagging_nodes: 0 })} onOpenProject={onOpen} />,
    );
    expect(zero).toContain('<span class="lag-zero">0</span>');
    expect(zero).not.toContain('lag-pill-btn');
    expect(zero).not.toContain('查看 DEMO-001 的滞后节点');

    const readOnly = renderToStaticMarkup(
      <ProjectRowView row={makeRow({ lagging_nodes: 2, is_lagging: true })} />,
    );
    expect(readOnly).toContain('<span class="lag-pill">2</span>');
    expect(readOnly).not.toContain('lag-pill-btn');
    expect(readOnly).not.toContain('<button');
  });

  it('renders read-only rows without ops or row interaction', () => {
    const html = renderToStaticMarkup(<ProjectTable rows={[baseRow]} ariaLabel="汇报清单" />);
    expect(html).not.toContain('查看');
    expect(html).not.toContain('删除');
    expect(html).not.toContain('tabindex');
    expect(html).not.toContain('class="row"');
    expect(html).not.toContain('is-sel');
  });

  it('marks selected rows and reflects header checkbox state including indeterminate', () => {
    const row2 = makeRow({ id: 2, project_no: 'DEMO-002', name: '第二项目' });
    const partial = renderToStaticMarkup(
      <ProjectTable
        rows={[baseRow, row2]}
        ariaLabel="项目总表"
        selectedIds={new Set([1])}
        onOpenProject={() => undefined}
      />,
    );
    expect(partial).toContain('class="row is-sel row-normal"');
    expect(partial).toContain('aria-selected="true"');

    const tree = ProjectTable({
      rows: [baseRow, row2],
      ariaLabel: '项目总表',
      selectedIds: new Set([1]),
      onToggleSelect: vi.fn(),
      onToggleSelectAll: vi.fn(),
      onOpenProject: () => undefined,
    });
    const header = collect(tree).find(
      (el) => el.type === 'input' && el.props?.['aria-label'] === '全选当前筛选结果',
    )!;
    const fakeInput = { indeterminate: false };
    (header as unknown as { ref: (el: unknown) => void }).ref(fakeInput);
    expect(fakeInput.indeterminate).toBe(true);
    expect(header.props!.checked).toBe(false);

    const allTree = ProjectTable({
      rows: [baseRow, row2],
      ariaLabel: '项目总表',
      selectedIds: new Set([1, 2]),
      onToggleSelectAll: vi.fn(),
      onOpenProject: () => undefined,
    });
    const allHeader = collect(allTree).find(
      (el) => el.type === 'input' && el.props?.['aria-label'] === '全选当前筛选结果',
    )!;
    fakeInput.indeterminate = false;
    (allHeader as unknown as { ref: (el: unknown) => void }).ref(fakeInput);
    expect(fakeInput.indeterminate).toBe(false);
    expect(allHeader.props!.checked).toBe(true);
  });
});

describe('filters and counts', () => {
  it('toggles filter params and clears with 全部/清空', () => {
    expect(toggleFilterParam({}, 'lagging')).toEqual({ filter: 'lagging' });
    expect(toggleFilterParam({ filter: 'lagging' }, 'lagging')).toEqual({});

    const onChange = vi.fn();
    const tree = FilterRow({ filters: {}, ariaLabel: '项目筛选', onChange });
    const all = findByText(tree, 'button', '全部');
    const lagging = findByText(tree, 'button', '滞后');
    const clear = findByText(tree, 'button', '清空');
    expect(all.props!['aria-pressed']).toBe(true);
    expect(clear.props!.disabled).toBe(true);
    lagging.props!.onClick();
    expect(onChange).toHaveBeenLastCalledWith({ filter: 'lagging' });
    all.props!.onClick();
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it('marks active selects and passes sanitized filter changes', () => {
    const onChange = vi.fn();
    const tree = FilterRow({
      filters: { filter: 'lagging', stage: 'EVT' },
      ariaLabel: '项目筛选',
      onChange,
    });
    const els = collect(tree);
    const stage = els.find(
      (el) => el.type === Select && el.props?.ariaLabel === '按阶段筛选',
    )!;
    const status = els.find(
      (el) => el.type === Select && el.props?.ariaLabel === '按状态筛选',
    )!;
    expect(stage.props!.id).toBe('filter-stage');
    expect(status.props!.id).toBe('filter-status');
    expect(stage.props!.value).toBe('EVT');
    expect(status.props!.value).toBe('');
    expect(stage.props!.placeholder).toBe('按阶段');
    expect(status.props!.placeholder).toBe('按状态');
    expect(els.some((el) => el.type === 'label' && textOf(el.props?.children) === '阶段')).toBe(true);
    expect(els.some((el) => el.type === 'label' && textOf(el.props?.children) === '状态')).toBe(true);
    expect(findByText(tree, 'button', '全部').props!['aria-pressed']).toBe(false);
    expect(findByText(tree, 'button', '清空').props!.disabled).toBe(false);

    const html = renderToStaticMarkup(
      <FilterRow
        filters={{ filter: 'lagging', stage: 'EVT' }}
        ariaLabel="项目筛选"
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('id="filter-stage"');
    expect(html).toContain('class="sel is-set"');
    expect(html).toContain('aria-label="按阶段筛选"');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('id="filter-status"');
    expect(html).toMatch(/<button[^>]*id="filter-status"[^>]*class="sel"/);
    expect(html).toContain('aria-label="按状态筛选"');
    expect(html).toContain('<span class="sel-txt">按状态</span>');

    stage.props!.onChange('');
    expect(onChange).toHaveBeenLastCalledWith({ filter: 'lagging' });
    stage.props!.onChange('EVT');
    expect(onChange).toHaveBeenLastCalledWith({ filter: 'lagging', stage: 'EVT' });
    status.props!.onChange('已完成');
    expect(onChange).toHaveBeenLastCalledWith({
      filter: 'lagging',
      stage: 'EVT',
      status: '已完成',
    });
    status.props!.onChange('');
    expect(onChange).toHaveBeenLastCalledWith({ filter: 'lagging', stage: 'EVT' });
  });

  it('links visible filter labels to selects using the row id prefix', () => {
    const tree = FilterRow({
      filters: {},
      ariaLabel: '首页清单筛选',
      id: 'report-filters',
      onChange: () => undefined,
    });
    const els = collect(tree);
    const labels = els.filter((el) => el.type === 'label');
    expect(labels.map((el) => textOf(el.props?.children))).toEqual(['阶段', '状态']);
    expect(labels.map((el) => el.props?.htmlFor)).toEqual(['report-filters-stage', 'report-filters-status']);
    const selects = els.filter((el) => el.type === Select);
    expect(selects.map((el) => el.props?.id)).toEqual(['report-filters-stage', 'report-filters-status']);
    expect(selects.map((el) => el.props?.ariaLabel)).toEqual(['按阶段筛选', '按状态筛选']);
    expect(selects.map((el) => el.props?.placeholder)).toEqual(['按阶段', '按状态']);
    expect(els.filter((el) => el.type === 'button').map((el) => textOf(el.props?.children))).toEqual([
      '全部',
      '正在跑',
      '滞后',
      '临期',
      '清空',
    ]);
  });

  it('counts ledger text and resolves view states', () => {
    expect(ledgerCountText(12, 12, false)).toBe('共 12 个项目');
    expect(ledgerCountText(12, 3, true)).toBe('筛选后 3 个 · 共 12 个项目');
    expect(resolveLedgerState({ loading: true, error: null, rowCount: 0, active: false })).toBe(
      'loading',
    );
    expect(resolveLedgerState({ loading: false, error: 'x', rowCount: 0, active: false })).toBe(
      'error',
    );
    expect(resolveLedgerState({ loading: false, error: null, rowCount: 0, active: true })).toBe(
      'filter-empty',
    );
    expect(resolveLedgerState({ loading: false, error: null, rowCount: 0, active: false })).toBe(
      'empty',
    );
    expect(resolveLedgerState({ loading: false, error: null, rowCount: 2, active: true })).toBe(
      'table',
    );
  });
});

describe('BUG-01 empty states', () => {
  it('guides unfiltered empty ledger to the import tab', () => {
    const onOpenCreateImport = vi.fn();
    const html = renderToStaticMarkup(
      <LedgerEmpty
        active={false}
        onClear={() => undefined}
        onOpenCreateImport={onOpenCreateImport}
      />,
    );
    expect(html).toContain('还没有项目');
    expect(html).toContain('导入项目总览');
    expect(html).not.toContain('左侧「导入」');
    expect(html).not.toContain('暂无项目');

    const tree = LedgerEmpty({
      active: false,
      onClear: () => undefined,
      onOpenCreateImport,
    });
    findByText(tree, 'button', '导入项目总览').props!.onClick();
    expect(onOpenCreateImport).toHaveBeenCalledTimes(1);

    const noCallback = renderToStaticMarkup(
      <LedgerEmpty active={false} onClear={() => undefined} />,
    );
    expect(noCallback).toContain('还没有项目');
    expect(noCallback).not.toContain('导入项目总览');
  });

  it('offers 清空筛选 when filters yield no rows', () => {
    const onClear = vi.fn();
    const html = renderToStaticMarkup(<LedgerEmpty active onClear={onClear} />);
    expect(html).toContain('没有符合筛选条件的项目');
    expect(html).toContain('清空筛选');
    const tree = LedgerEmpty({ active: true, onClear });
    findByText(tree, 'button', '清空筛选').props!.onClick();
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('renders page shell and loading skeleton', () => {
    const html = renderToStaticMarkup(<ProjectListPage onOpenProject={() => undefined} />);
    expect(html).toContain('id="v-ledger"');
    expect(html).toContain('项目总表');
    expect(html).toContain('aria-label="项目筛选"');
    expect(html).toContain('加载中…');
    expect((html.match(/class="skel-row"/g) ?? []).length).toBe(3);
    expect(html).not.toContain('全部阶段完成');
    expect(html).toContain('>创建项目<');
    expect(html).toContain('btn btn-primary');
    expect(html).toContain('已选 0 个');
    expect(html).toContain('>关注所选</button>');
    expect(html).toContain('>取消关注所选</button>');
    expect(html).toContain('>批量删除</button>');
    expect(html).not.toContain('账号管理');
  });

  it('shows member checkboxes and selection bar without batch delete or create project', () => {
    const html = renderToStaticMarkup(
      <ProjectListPage canManage={false} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('id="v-ledger"');
    expect(html).toContain('已选 0 个');
    expect(html).toContain('>关注所选</button>');
    expect(html).toContain('>取消关注所选</button>');
    expect(html).not.toContain('批量删除');
    expect(html).not.toContain('创建项目');
  });

  it('accepts an optional refreshKey like the default render', () => {
    const html = renderToStaticMarkup(
      <ProjectListPage onOpenProject={() => undefined} refreshKey={3} />,
    );
    expect(html).toContain('id="v-ledger"');
    expect(html).toContain('加载中…');
  });
});

describe('loadLedger', () => {
  it('reloads with the current filters and keeps them intact for the total count', async () => {
    const calls: ProjectFilters[] = [];
    const fetchList = async (filters: ProjectFilters) => {
      calls.push(filters);
      return { items: filters.filter ? [baseRow] : [baseRow, makeRow({ id: 2 })] };
    };
    const result = await loadLedger({ filter: 'running', stage: 'EVT' }, fetchList);
    expect(calls).toEqual([{ filter: 'running', stage: 'EVT' }, {}]);
    expect(result).toEqual({ rows: [baseRow], total: 2 });
  });
});

describe('selection helpers and header actions', () => {
  it('toggles one id, selects/clears all current rows, and prunes missing ids', () => {
    const first = toggleSelectedId(new Set<number>(), 1);
    expect([...first]).toEqual([1]);
    const next = toggleSelectedId(first, 2);
    expect([...next]).toEqual([1, 2]);
    expect([...toggleSelectedId(next, 1)]).toEqual([2]);

    const rows = [baseRow, makeRow({ id: 2 }), makeRow({ id: 3 })];
    const all = toggleSelectedAll(new Set([1]), rows);
    expect([...all]).toEqual([1, 2, 3]);
    expect([...toggleSelectedAll(all, rows)]).toEqual([]);
    expect([...toggleSelectedAll(new Set(), [])]).toEqual([]);

    expect([...pruneSelected(new Set([1, 2, 9]), [baseRow, makeRow({ id: 2 })])]).toEqual([
      1, 2,
    ]);
  });

  it('preserves selection for rows hidden by a filter switch and scopes actions to visible rows', () => {
    const visibleLag = [makeRow({ id: 2 }), makeRow({ id: 3 })];
    const selected = new Set([1, 2, 3]);
    expect(visibleSelectedIds(visibleLag, selected)).toEqual([2, 3]);
    expect(visibleSelectedIds(visibleLag, new Set([1]))).toEqual([]);

    const allSelected = new Set([1, 2, 3]);
    expect([...toggleSelectedAll(allSelected, visibleLag)]).toEqual([1]);
    expect([...toggleSelectedAll(new Set([1]), visibleLag)]).toEqual([1, 2, 3]);
  });

  it('always shows the selection bar; disabled at N=0 and follows actionable count', () => {
    const onCreate = vi.fn();
    const onBatchDelete = vi.fn();
    const onFollow = vi.fn();
    const onUnfollow = vi.fn();
    const none = renderToStaticMarkup(
      <LedgerHeadActions
        selectedCount={0}
        onCreate={onCreate}
        onBatchDelete={onBatchDelete}
        onFollow={onFollow}
        onUnfollow={onUnfollow}
      />,
    );
    expect(none).toContain('已选 0 个');
    expect(none).toContain('>关注所选</button>');
    expect(none).toContain('>取消关注所选</button>');
    expect(none).toContain('>批量删除</button>');
    expect(none).toContain('创建项目');
    expect(none).toContain('btn btn-primary');
    expect((none.match(/disabled=""/g) ?? []).length).toBe(3);

    const memberNone = renderToStaticMarkup(
      <LedgerHeadActions selectedCount={0} canManage={false} />,
    );
    expect(memberNone).toContain('已选 0 个');
    expect(memberNone).toContain('>关注所选</button>');
    expect(memberNone).toContain('>取消关注所选</button>');
    expect(memberNone).not.toContain('批量删除');
    expect(memberNone).not.toContain('创建项目');

    const tree = LedgerHeadActions({
      selectedCount: 2,
      onCreate,
      onBatchDelete,
      onFollow,
      onUnfollow,
    });
    const text = textOf(tree);
    expect(text).toContain('已选 2 个');
    expect(text).toContain('关注所选');
    expect(text).toContain('取消关注所选');
    expect(text).toContain('批量删除');
    expect(text).toContain('创建项目');
    findByText(tree, 'button', '创建项目').props!.onClick();
    expect(onCreate).toHaveBeenCalledTimes(1);
    findByText(tree, 'button', '关注所选').props!.onClick();
    expect(onFollow).toHaveBeenCalledTimes(1);
    findByText(tree, 'button', '取消关注所选').props!.onClick();
    expect(onUnfollow).toHaveBeenCalledTimes(1);
    findByText(tree, 'button', '批量删除').props!.onClick();
    expect(onBatchDelete).toHaveBeenCalledTimes(1);

    const hidden = LedgerHeadActions({
      selectedCount: 5,
      actionableCount: 0,
      onFollow,
      onUnfollow,
      onBatchDelete,
    });
    expect(textOf(hidden)).toContain('已选 5 个');
    expect(findByText(hidden, 'button', '关注所选').props!.disabled).toBe(true);
    expect(findByText(hidden, 'button', '取消关注所选').props!.disabled).toBe(true);
    expect(findByText(hidden, 'button', '批量删除').props!.disabled).toBe(true);

    const partial = LedgerHeadActions({
      selectedCount: 5,
      actionableCount: 2,
      onFollow,
      onUnfollow,
      onBatchDelete,
    });
    expect(findByText(partial, 'button', '关注所选').props!.disabled).toBe(false);
    expect(findByText(partial, 'button', '批量删除').props!.disabled).toBe(false);
  });

  it('renders checkboxes for members but no row delete', () => {
    const html = renderToStaticMarkup(
      <ProjectTable
        rows={[baseRow]}
        ariaLabel="项目总表"
        canManage={false}
        onOpenProject={() => undefined}
        onDelete={() => undefined}
      />,
    );
    expect((html.match(/<th\b/g) ?? []).length).toBe(14);
    expect((html.match(/<col\b/g) ?? []).length).toBe(14);
    expect(html).toContain('aria-label="全选当前筛选结果"');
    expect(html).toContain('aria-label="选择 DEMO-001 示例项目"');
    expect(html).toContain('aria-label="查看 DEMO-001 详情"');
    expect(html).not.toContain('aria-label="删除 DEMO-001"');
  });

  it('renders followed star and inline 已关注 tag', () => {
    const html = renderToStaticMarkup(
      <ProjectRowView row={baseRow} followed onToggleFollow={() => undefined} />,
    );
    expect(html).toContain('class="tbl-star is-on"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('class="follow-tag">已关注</span>');

    const plain = renderToStaticMarkup(<ProjectRowView row={baseRow} />);
    expect(plain).not.toContain('follow-tag');
  });
});

describe('batch follow', () => {
  it('calls per visible selected project and applies each success immediately without rollback', async () => {
    const ids = visibleSelectedIds(
      [makeRow({ id: 2 }), makeRow({ id: 3 })],
      new Set([1, 2, 3]),
    );
    expect(ids).toEqual([2, 3]);
    const calls: [number, boolean][] = [];
    let followed = new Set<number>();
    const result = await runBatchFollow(
      ids,
      true,
      async (id, flag) => {
        calls.push([id, flag]);
        if (id === 3) throw new ApiError(500, { detail: 'boom' });
      },
      (id, flag) => {
        followed = applyFollowedId(followed, id, flag);
      },
    );
    expect(calls).toEqual([
      [2, true],
      [3, true],
    ]);
    expect(result).toEqual({ ok: 1, failed: 1 });
    expect([...followed]).toEqual([2]);
  });

  it('unfollows selected projects and formats success and partial-failure toasts', async () => {
    const calls: [number, boolean][] = [];
    const result = await runBatchFollow([4, 5], false, (id, flag) => {
      calls.push([id, flag]);
    });
    expect(calls).toEqual([
      [4, false],
      [5, false],
    ]);
    expect(result).toEqual({ ok: 2, failed: 0 });
    expect(batchFollowToast(true, 5, 0)).toBe('已关注 5 个项目');
    expect(batchFollowToast(false, 3, 0)).toBe('已取消关注 3 个项目');
    expect(batchFollowToast(true, 2, 1)).toBe('已关注 2 个项目，1 个失败');
    expect(batchFollowToast(false, 0, 2)).toBe('已取消关注 0 个项目，2 个失败');
  });
});

describe('delete confirmation', () => {
  it('builds single and batch pending deletes and exact confirm copy', () => {
    const row2 = makeRow({ id: 2, node_count: 12 });
    const single = pendingSingleDelete(baseRow);
    expect(single).toEqual({ kind: 'single', id: 1, nodes: 28 });
    expect(deleteConfirmText(single)).toBe('将删除 1 个项目、28 个节点，删除后不可恢复。');

    const batch = pendingBatchDelete([baseRow, row2], new Set([1, 2, 99]))!;
    expect(batch).toEqual({ kind: 'batch', ids: [1, 2], projects: 2, nodes: 40 });
    expect(deleteConfirmText(batch)).toBe('将删除 2 个项目、40 个节点，删除后不可恢复。');
    expect(pendingBatchDelete([baseRow], new Set())).toBeNull();
  });

  it('formats success toast for single and batch counts', () => {
    expect(deleteOutcomeToast(1)).toBe('已删除 1 个项目');
    expect(deleteOutcomeToast(3)).toBe('已删除 3 个项目');
  });

  it('renders the confirm dialog with cancel and danger confirm buttons', () => {
    const html = renderToStaticMarkup(
      <DeleteConfirmDialog
        message="将删除 1 个项目、28 个节点，删除后不可恢复。"
        error={null}
        deleting={false}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('>删除项目</h2>');
    expect(html).toContain('将删除 1 个项目、28 个节点，删除后不可恢复。');
    expect(html).toContain('>取消</button>');
    expect(html).toContain('class="btn btn-danger"');
    expect(html).toContain('>删除项目</button>');
    expect(html).toContain('dialog dialog-sm dialog-centered');
    expect(html).not.toContain('form-err');

    const failing = renderToStaticMarkup(
      <DeleteConfirmDialog
        message="将删除 1 个项目、28 个节点，删除后不可恢复。"
        error="删除失败，请重试"
        deleting={false}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(failing).toContain('class="form-err" role="alert">删除失败，请重试');
    expect(failing).not.toContain('disabled=""');

    const tree = DeleteConfirmDialog({
      message: '将删除 2 个项目、40 个节点，删除后不可恢复。',
      error: null,
      deleting: false,
      onCancel: vi.fn(),
      onConfirm: vi.fn(),
    });
    const overlay = collect(tree).find((el) => el.props?.className === 'overlay')!;
    const onCancel = collect(tree).find(
      (el) => el.type === 'button' && textOf(el.props?.children) === '取消',
    )!;
    const onConfirm = collect(tree).find(
      (el) => el.type === 'button' && textOf(el.props?.children) === '删除项目',
    )!;
    const cancelSpy = vi.fn();
    const confirmSpy = vi.fn();
    const tree2 = DeleteConfirmDialog({
      message: '将删除 2 个项目、40 个节点，删除后不可恢复。',
      error: null,
      deleting: false,
      onCancel: cancelSpy,
      onConfirm: confirmSpy,
    });
    const overlay2 = collect(tree2).find((el) => el.props?.className === 'overlay')!;
    overlay2.props!.onMouseDown({ target: overlay2, currentTarget: overlay2 });
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    overlay2.props!.onMouseDown({ target: {}, currentTarget: overlay2 });
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    collect(tree2)
      .find((el) => el.type === 'button' && textOf(el.props?.children) === '取消')!
      .props!.onClick();
    expect(cancelSpy).toHaveBeenCalledTimes(2);
    collect(tree2)
      .find((el) => el.type === 'button' && textOf(el.props?.children) === '删除项目')!
      .props!.onClick();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(overlay).toBeTruthy();
    expect(onCancel).toBeTruthy();
    expect(onConfirm).toBeTruthy();
  });

  it('disables dialog buttons while deleting', () => {
    const html = renderToStaticMarkup(
      <DeleteConfirmDialog
        message="x"
        error={null}
        deleting
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect((html.match(/disabled=""/g) ?? []).length).toBe(3);
  });

  it('calls single or batch delete and maps 404 and other errors', async () => {
    const single = pendingSingleDelete(baseRow);
    const batch = pendingBatchDelete([baseRow, makeRow({ id: 2 })], new Set([1, 2]))!;
    const okDelete = vi.fn().mockResolvedValue({ deleted_projects: 1, deleted_nodes: 28 });
    const okBatch = vi.fn().mockResolvedValue({ deleted_projects: 2, deleted_nodes: 40 });
    await expect(
      runDelete(single, { deleteProject: okDelete, batchDeleteProjects: okBatch }),
    ).resolves.toEqual({ kind: 'ok', deleted: 1 });
    expect(okDelete).toHaveBeenCalledWith(1);
    expect(okBatch).not.toHaveBeenCalled();

    await expect(
      runDelete(batch, { deleteProject: okDelete, batchDeleteProjects: okBatch }),
    ).resolves.toEqual({ kind: 'ok', deleted: 2 });
    expect(okBatch).toHaveBeenCalledWith([1, 2]);

    const notFound = vi.fn().mockRejectedValue(new ApiError(404, { detail: 'project_not_found' }));
    await expect(
      runDelete(single, { deleteProject: notFound, batchDeleteProjects: okBatch }),
    ).resolves.toEqual({ kind: 'not-found' });

    const failing = vi.fn().mockRejectedValue(new ApiError(500, { detail: 'boom' }));
    await expect(
      runDelete(single, { deleteProject: failing, batchDeleteProjects: okBatch }),
    ).resolves.toEqual({ kind: 'error', message: '删除失败，请重试' });

    const network = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(
      runDelete(batch, { deleteProject: okDelete, batchDeleteProjects: network }),
    ).resolves.toEqual({ kind: 'error', message: '删除失败，请重试' });
  });
});
