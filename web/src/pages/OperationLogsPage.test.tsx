import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDaysIso, todayShanghai } from '../components/DateField';
import PeriodPicker, { type PeriodValue } from '../components/PeriodPicker';
import Select, { type SelectOption } from '../components/Select';
import { collectElements, createHookHarness, type TestElement } from '../test-utils/hookHarness';
import operationLogsSource from './OperationLogsPage.tsx?raw';
import {
  listOperationLogOperators,
  listOperationLogs,
} from '../api/client';
import type { OperationLogEntry, OperationLogListResponse } from '../api/types';
import OperationLogsPage, {
  DEFAULT_OPERATION_LOG_FILTERS,
  OPLOG_ACTIONS,
  OPLOG_DEBOUNCE_MS,
  OPLOG_FILTER_STORAGE_KEY,
  OPLOG_MODULES,
  OPLOG_PAGE_SIZE,
  buildOperationLogQuery,
  hasActiveOperationLogFilters,
  loadStoredOperationLogFilters,
  mergeOperationLogEntries,
  operationLogChangeText,
  operationLogRangeBounds,
  operatorOptionValue,
  operatorQueryValue,
  resetStoredOperationLogFilters,
  sanitizeOperationLogFilters,
  saveStoredOperationLogFilters,
} from './OperationLogsPage';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    listOperationLogs: vi.fn(),
    listOperationLogOperators: vi.fn(),
  };
});

const mockedListLogs = vi.mocked(listOperationLogs);
const mockedListOperators = vi.mocked(listOperationLogOperators);

function makeStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
}

function entry(overrides: Partial<OperationLogEntry> = {}): OperationLogEntry {
  return {
    id: 1,
    created_at: '2026-12-23T02:05:00Z',
    operator_name: '王工',
    operator_account_id: 1,
    module: '项目',
    action: '编辑',
    target_type: 'project',
    target_name: 'DEMO-001 智能水杯A',
    field: '名称',
    old_value: '旧名',
    new_value: '新名',
    detail: null,
    source: null,
    project_id: 7,
    node_no: null,
    can_jump: true,
    jump_project_id: 7,
    jump_node_no: null,
    ...overrides,
  };
}

function listResponse(
  items: OperationLogEntry[],
  overrides: Partial<OperationLogListResponse> = {},
): OperationLogListResponse {
  return { items, total: items.length, limit: 50, offset: 0, has_more: false, ...overrides };
}

async function flush() {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

function byType<T>(tree: TestElement, type: T): TestElement {
  const el = collectElements(tree).find((item) => item.type === type);
  if (!el) throw new Error('component not found');
  return el;
}

function buttonByText(tree: TestElement, text: string): TestElement {
  const el = collectElements(tree).find(
    (item) => item.type === 'button' && item.props.children === text,
  );
  if (!el) throw new Error(`button not found: ${text}`);
  return el;
}

function click(el: TestElement) {
  (el.props.onClick as ((event?: unknown) => void) | undefined)?.({
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    target: {},
    currentTarget: {},
  });
}

function changeValue(el: TestElement, value: string) {
  (el.props.onChange as ((event: unknown) => void) | undefined)?.({
    target: { value },
    currentTarget: { value },
  });
}

function selectById(tree: TestElement, id: string): TestElement {
  const el = collectElements(tree).find((item) => item.type === Select && item.props.id === id);
  if (!el) throw new Error(`select not found: ${id}`);
  return el;
}

async function mountPage(onOpenProject = vi.fn()) {
  const h = createHookHarness(OperationLogsPage, { onOpenProject });
  h.runEffects();
  vi.advanceTimersByTime(OPLOG_DEBOUNCE_MS);
  await flush();
  h.render();
  return h;
}

beforeEach(() => {
  vi.useFakeTimers();
  mockedListLogs.mockReset();
  mockedListOperators.mockReset();
  mockedListOperators.mockResolvedValue({
    items: [
      { operator_account_id: 1, operator_name: '王工' },
      { operator_account_id: null, operator_name: '已删除用户' },
    ],
  });
  mockedListLogs.mockResolvedValue(listResponse([entry()]));
  vi.stubGlobal('sessionStorage', makeStorage());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('operation log helpers', () => {
  it('builds range bounds and default 近30天 query', () => {
    expect(operationLogRangeBounds('today', '2026-12-23')).toEqual({
      start: '2026-12-23',
      end: '2026-12-23',
    });
    expect(operationLogRangeBounds('7d', '2026-12-23')).toEqual({
      start: '2026-12-17',
      end: '2026-12-23',
    });
    expect(operationLogRangeBounds('30d', '2026-12-23')).toEqual({
      start: '2026-11-24',
      end: '2026-12-23',
    });
    expect(operationLogRangeBounds('all', '2026-12-23')).toEqual({ start: '', end: '' });
    expect(
      operationLogRangeBounds('custom', '2026-12-23', '2026-12-05', '2026-12-10'),
    ).toEqual({ start: '2026-12-05', end: '2026-12-10' });
    expect(
      operationLogRangeBounds('custom', '2026-12-23', '2026-12-10', '2026-12-05'),
    ).toEqual({ start: '2026-11-24', end: '2026-12-23' });

    expect(
      buildOperationLogQuery(DEFAULT_OPERATION_LOG_FILTERS, 0, '2026-12-23'),
    ).toEqual({
      start: addDaysIso('2026-12-23', -29),
      end: '2026-12-23',
      limit: OPLOG_PAGE_SIZE,
      offset: 0,
    });
    expect(OPLOG_PAGE_SIZE).toBe(50);
    expect(
      buildOperationLogQuery(
        {
          range: 'custom',
          start: '2026-12-01',
          end: '2026-12-03',
          module: '节点',
          action: '编辑',
          operator: 'id:9',
          q: '  进度  ',
        },
        50,
        '2026-12-23',
      ),
    ).toEqual({
      start: '2026-12-01',
      end: '2026-12-03',
      module: '节点',
      action: '编辑',
      operator: '9',
      q: '进度',
      limit: 50,
      offset: 50,
    });
    expect(operatorQueryValue('name:离职人员')).toBe('离职人员');
    expect(operatorOptionValue({ operator_account_id: 3, operator_name: '李工' })).toBe('id:3');
    expect(operatorOptionValue({ operator_account_id: null, operator_name: '离职人员' })).toBe(
      'name:离职人员',
    );
  });

  it('offers 9 modules and 12 actions including 全部', () => {
    expect([...OPLOG_MODULES]).toEqual([
      '全部',
      '登录',
      '账号',
      '人员',
      '项目',
      '节点',
      '导入',
      '导出',
      '提醒与工作台',
    ]);
    expect([...OPLOG_ACTIONS]).toEqual([
      '全部',
      '登录成功',
      '登录失败',
      '登出',
      '改密',
      '重置口令',
      '新增',
      '编辑',
      '删除',
      '状态变更',
      '导入',
      '导出',
      '其他',
    ]);
  });

  it('sanitizes filters, persists active filters and resets on fresh load', () => {
    expect(sanitizeOperationLogFilters(null)).toEqual(DEFAULT_OPERATION_LOG_FILTERS);
    expect(
      sanitizeOperationLogFilters({
        range: 'custom',
        start: '2026-12-05',
        end: '2026-12-01',
        module: '不存在',
        action: '全部',
        operator: 1,
        q: 'x',
      }),
    ).toEqual({ ...DEFAULT_OPERATION_LOG_FILTERS, q: 'x' });
    expect(sanitizeOperationLogFilters({ module: '全部', action: '导出', range: 'today' })).toEqual(
      { ...DEFAULT_OPERATION_LOG_FILTERS, range: 'today', action: '导出' },
    );
    expect(hasActiveOperationLogFilters(DEFAULT_OPERATION_LOG_FILTERS)).toBe(false);
    expect(hasActiveOperationLogFilters({ ...DEFAULT_OPERATION_LOG_FILTERS, q: ' ' })).toBe(false);
    expect(hasActiveOperationLogFilters({ ...DEFAULT_OPERATION_LOG_FILTERS, range: 'all' })).toBe(
      true,
    );
    expect(hasActiveOperationLogFilters({ ...DEFAULT_OPERATION_LOG_FILTERS, module: '登录' })).toBe(
      true,
    );

    const storage = makeStorage();
    storage.setItem(OPLOG_FILTER_STORAGE_KEY, '{bad json');
    expect(loadStoredOperationLogFilters(storage)).toEqual(DEFAULT_OPERATION_LOG_FILTERS);
    saveStoredOperationLogFilters(
      { ...DEFAULT_OPERATION_LOG_FILTERS, module: '登录', q: '王工' },
      storage,
    );
    expect(loadStoredOperationLogFilters(storage)).toEqual({
      ...DEFAULT_OPERATION_LOG_FILTERS,
      module: '登录',
      q: '王工',
    });
    saveStoredOperationLogFilters(DEFAULT_OPERATION_LOG_FILTERS, storage);
    expect(storage.data.has(OPLOG_FILTER_STORAGE_KEY)).toBe(false);

    storage.setItem(
      OPLOG_FILTER_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_OPERATION_LOG_FILTERS, range: '7d' }),
    );
    resetStoredOperationLogFilters(storage);
    expect(storage.data.has(OPLOG_FILTER_STORAGE_KEY)).toBe(false);
  });

  it('clears stored filters when the module is freshly loaded (page refresh)', async () => {
    const storage = makeStorage();
    storage.setItem(
      OPLOG_FILTER_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_OPERATION_LOG_FILTERS, range: 'today', action: '导出' }),
    );
    vi.stubGlobal('sessionStorage', storage);
    vi.resetModules();
    await import('./OperationLogsPage');
    expect(storage.data.has(OPLOG_FILTER_STORAGE_KEY)).toBe(false);
  });

  it('formats change text and merges pages without duplicates', () => {
    expect(
      operationLogChangeText({ field: '负责人', old_value: '甲', new_value: null, detail: null }),
    ).toBe('负责人：甲 → —');
    expect(
      operationLogChangeText({
        field: null,
        old_value: null,
        new_value: null,
        detail: '新增项目，编号：DEMO-001',
      }),
    ).toBe('新增项目，编号：DEMO-001');
    expect(
      operationLogChangeText({ field: '', old_value: null, new_value: null, detail: '  ' }),
    ).toBe('—');
    expect(mergeOperationLogEntries([entry({ id: 1 }), entry({ id: 2 })], [entry({ id: 2 }), entry({ id: 3 })])).toEqual([
      entry({ id: 1 }),
      entry({ id: 2 }),
      entry({ id: 3 }),
    ]);
  });

  it('contains no edit or delete log actions', () => {
    expect(operationLogsSource).not.toMatch(/deleteOperationLog|updateOperationLog|clearOperationLogs/);
    expect(operationLogsSource).not.toContain('删除日志');
  });
});

describe('OperationLogsPage', () => {
  it('loads default 近30天 first page and renders read-only columns', async () => {
    mockedListLogs.mockResolvedValue(
      listResponse(
        [
          entry(),
          entry({
            id: 2,
            created_at: '2026-12-22T16:30:00Z',
            operator_name: '李工',
            module: '节点',
            action: '状态变更',
            target_type: 'node',
            target_name: '#2 设计',
            field: '状态',
            old_value: '未开始',
            new_value: '进行中',
            source: '自动',
            project_id: 7,
            node_no: 2,
            jump_project_id: 7,
            jump_node_no: 2,
          }),
          entry({
            id: 3,
            module: '项目',
            action: '删除',
            target_type: 'project',
            target_name: '已删项目',
            field: null,
            old_value: null,
            new_value: null,
            detail: '删除项目，编号：OLD-1',
            can_jump: false,
            jump_project_id: null,
            jump_node_no: null,
          }),
        ],
        { total: 60, has_more: true },
      ),
    );
    const today = todayShanghai();
    const onOpenProject = vi.fn();
    const h = await mountPage(onOpenProject);
    expect(mockedListLogs).toHaveBeenCalledWith({
      start: addDaysIso(today, -29),
      end: today,
      limit: 50,
      offset: 0,
    });
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('操作日志');
    for (const head of ['时间', '操作人', '模块', '动作', '对象', '变更']) {
      expect(html).toContain(`<th>${head}</th>`);
    }
    expect(html).toContain('2026-12-23 10:05');
    expect(html).toContain('名称：旧名 → 新名');
    expect(html).toContain('状态：未开始 → 进行中');
    expect(html).toContain('删除项目，编号：OLD-1');
    expect(html).toContain('共 60 条');
    expect(html).toContain('加载更多');
    expect(html).not.toContain('删除日志');
    expect(html).not.toContain('编辑日志');
    expect(html.match(/class="linkbtn oplog-jump"/g)).toHaveLength(2);

    const jumpBtn = collectElements(h.tree()).find(
      (el) => el.props.className === 'linkbtn oplog-jump' && el.props.children === '#2 设计',
    )!;
    click(jumpBtn);
    expect(onOpenProject).toHaveBeenCalledWith(7, 2);
  });

  it('loads more with offset and appends rows', async () => {
    mockedListLogs
      .mockResolvedValueOnce(
        listResponse([entry({ id: 1 }), entry({ id: 2 })], { total: 3, has_more: true }),
      )
      .mockResolvedValueOnce(
        listResponse([entry({ id: 2, target_name: '重复行' }), entry({ id: 3, target_name: '第二页' })], {
          total: 3,
          offset: 2,
          has_more: false,
        }),
      );
    const h = await mountPage();
    click(buttonByText(h.tree(), '加载更多'));
    await flush();
    h.render();
    expect(mockedListLogs).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 2 }));
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('第二页');
    expect(html).not.toContain('重复行');
    expect(html).not.toContain('加载更多');
  });

  it('applies module, action, operator and keyword filters after debounce and clears them', async () => {
    const storage = makeStorage();
    vi.stubGlobal('sessionStorage', storage);
    const h = await mountPage();
    const operatorSelect = selectById(h.tree(), 'oplog-filter-operator');
    expect((operatorSelect.props.options as SelectOption[]).map((o) => o.label)).toEqual([
      '全部操作人',
      '王工',
      '已删除用户',
    ]);
    (selectById(h.tree(), 'oplog-filter-module').props.onChange as (v: string) => void)('节点');
    h.render();
    (selectById(h.tree(), 'oplog-filter-action').props.onChange as (v: string) => void)('编辑');
    h.render();
    (selectById(h.tree(), 'oplog-filter-operator').props.onChange as (v: string) => void)('id:1');
    h.render();
    changeValue(collectElements(h.tree()).find((el) => el.props.id === 'oplog-filter-q')!, '进度');
    h.render();
    h.runEffects();
    const callsBefore = mockedListLogs.mock.calls.length;
    vi.advanceTimersByTime(OPLOG_DEBOUNCE_MS - 1);
    await flush();
    expect(mockedListLogs.mock.calls.length).toBe(callsBefore);
    vi.advanceTimersByTime(1);
    await flush();
    h.render();
    expect(mockedListLogs).toHaveBeenLastCalledWith(
      expect.objectContaining({
        module: '节点',
        action: '编辑',
        operator: '1',
        q: '进度',
        offset: 0,
      }),
    );
    expect(loadStoredOperationLogFilters(storage)).toEqual({
      ...DEFAULT_OPERATION_LOG_FILTERS,
      module: '节点',
      action: '编辑',
      operator: 'id:1',
      q: '进度',
    });
    const clearBtn = collectElements(h.tree()).find(
      (el) => el.type === 'button' && el.props.children === '清空筛选',
    )!;
    expect(clearBtn.props.disabled).toBe(false);
    click(clearBtn);
    h.render();
    h.runEffects();
    vi.advanceTimersByTime(OPLOG_DEBOUNCE_MS);
    await flush();
    h.render();
    const today = todayShanghai();
    expect(mockedListLogs).toHaveBeenLastCalledWith({
      start: addDaysIso(today, -29),
      end: today,
      limit: 50,
      offset: 0,
    });
    expect(storage.data.has(OPLOG_FILTER_STORAGE_KEY)).toBe(false);
    expect((byType(h.tree(), PeriodPicker).props.value as PeriodValue).key).toBe('30d');
  });

  it('restores stored filters within the session and switches quick ranges', async () => {
    const storage = makeStorage();
    storage.setItem(
      OPLOG_FILTER_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_OPERATION_LOG_FILTERS, range: 'today', module: '登录' }),
    );
    vi.stubGlobal('sessionStorage', storage);
    const h = await mountPage();
    const today = todayShanghai();
    expect(mockedListLogs).toHaveBeenCalledWith({
      start: today,
      end: today,
      module: '登录',
      limit: 50,
      offset: 0,
    });
    const period = byType(h.tree(), PeriodPicker);
    expect((period.props.value as PeriodValue).key).toBe('today');
    (period.props.onChange as (v: PeriodValue) => void)({ key: 'all', start: '', end: '' });
    h.render();
    h.runEffects();
    vi.advanceTimersByTime(OPLOG_DEBOUNCE_MS);
    await flush();
    expect(mockedListLogs).toHaveBeenLastCalledWith({
      module: '登录',
      limit: 50,
      offset: 0,
    });
  });

  it('shows empty states and clear action only for active filters', async () => {
    mockedListLogs.mockResolvedValue(listResponse([]));
    const h = await mountPage();
    let html = renderToStaticMarkup(h.tree());
    expect(html).toContain('暂无操作日志');
    expect(html).not.toContain('没有符合条件的记录');
    expect(html.match(/清空筛选<\/button>/g)).toHaveLength(1);

    (selectById(h.tree(), 'oplog-filter-module').props.onChange as (v: string) => void)('项目');
    h.render();
    h.runEffects();
    vi.advanceTimersByTime(OPLOG_DEBOUNCE_MS);
    await flush();
    h.render();
    html = renderToStaticMarkup(h.tree());
    expect(html).toContain('没有符合条件的记录');
    expect(html).toContain('清空筛选');
    const clearBtn = collectElements(h.tree()).find(
      (el) => el.type === 'button' && el.props.children === '清空筛选' && !el.props.disabled,
    )!;
    click(clearBtn);
    h.render();
    h.runEffects();
    vi.advanceTimersByTime(OPLOG_DEBOUNCE_MS);
    await flush();
    h.render();
    expect(renderToStaticMarkup(h.tree())).toContain('暂无操作日志');
  });

  it('shows load error with retry and ignores operator fetch failure', async () => {
    mockedListOperators.mockRejectedValue(new Error('boom'));
    mockedListLogs
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(listResponse([entry({ target_name: '重试成功' })]));
    const h = await mountPage();
    let html = renderToStaticMarkup(h.tree());
    expect(html).toContain('操作日志加载失败');
    click(buttonByText(h.tree(), '重试'));
    h.render();
    h.runEffects();
    vi.advanceTimersByTime(OPLOG_DEBOUNCE_MS);
    await flush();
    h.render();
    html = renderToStaticMarkup(h.tree());
    expect(html).toContain('重试成功');
  });
});
