import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import type { ProjectRow } from '../api/types';
import {
  FILTER_STORAGE_KEY,
  displayValue,
  errorMessage,
  formatProgress,
  hasActiveFilters,
  loadStoredFilters,
  rowStateClass,
  sanitizeFilters,
  saveStoredFilters,
} from './ProjectListPage';

const baseRow: ProjectRow = {
  id: 1,
  project_no: 'DEMO-001',
  name: '示例项目',
  model: 'M-100',
  status: '进行中',
  owner: '张三',
  plan_finish_date: '2026-12-31',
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
