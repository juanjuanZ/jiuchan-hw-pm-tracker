import { useEffect, useRef, useState } from 'react';
import {
  apiErrorMessage,
  listOperationLogOperators,
  listOperationLogs,
  type OperationLogQuery,
} from '../api/client';
import type { OperationLogEntry, OperationLogOperator } from '../api/types';
import Select, { type SelectOption } from '../components/Select';
import { addDaysIso, isValidIsoDate, todayShanghai } from '../components/DateField';
import PeriodPicker, { type PeriodValue } from '../components/PeriodPicker';
import { formatLogTime } from './ProjectDetailPage';
import './OperationLogsPage.css';

export const OPLOG_FILTER_STORAGE_KEY = 'tracker.operation-logs.filters';
export const OPLOG_PAGE_SIZE = 50;
export const OPLOG_DEBOUNCE_MS = 250;

export const OPLOG_RANGE_OPTIONS = [
  { key: 'today', label: '今天' },
  { key: '7d', label: '近7天' },
  { key: '30d', label: '近30天' },
  { key: 'all', label: '全部' },
] as const;

export type OperationLogRange = 'today' | '7d' | '30d' | 'all' | 'custom';

export const OPLOG_MODULES = [
  '全部',
  '登录',
  '账号',
  '人员',
  '项目',
  '节点',
  '导入',
  '导出',
  '提醒与工作台',
] as const;

export const OPLOG_ACTIONS = [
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
] as const;

export type OperationLogFilters = {
  range: OperationLogRange;
  start: string;
  end: string;
  module: string;
  action: string;
  operator: string;
  q: string;
};

export const DEFAULT_OPERATION_LOG_FILTERS: OperationLogFilters = {
  range: '30d',
  start: '',
  end: '',
  module: '',
  action: '',
  operator: '',
  q: '',
};

const RANGE_KEYS: OperationLogRange[] = ['today', '7d', '30d', 'all', 'custom'];

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function getSessionStorage(): StorageLike | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function operationLogRangeBounds(
  range: OperationLogRange,
  today: string,
  customStart = '',
  customEnd = '',
): { start: string; end: string } {
  if (range === 'all') return { start: '', end: '' };
  if (range === 'custom') {
    if (isValidIsoDate(customStart) && isValidIsoDate(customEnd) && customStart <= customEnd) {
      return { start: customStart, end: customEnd };
    }
    return operationLogRangeBounds('30d', today);
  }
  if (range === 'today') return { start: today, end: today };
  if (range === '7d') return { start: addDaysIso(today, -6), end: today };
  return { start: addDaysIso(today, -29), end: today };
}

export function sanitizeOperationLogFilters(raw: unknown): OperationLogFilters {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_OPERATION_LOG_FILTERS };
  }
  const source = raw as Record<string, unknown>;
  const range = RANGE_KEYS.includes(source.range as OperationLogRange)
    ? (source.range as OperationLogRange)
    : '30d';
  const module = OPLOG_MODULES.includes(source.module as (typeof OPLOG_MODULES)[number])
    ? (source.module as string) === '全部'
      ? ''
      : (source.module as string)
    : '';
  const action = OPLOG_ACTIONS.includes(source.action as (typeof OPLOG_ACTIONS)[number])
    ? (source.action as string) === '全部'
      ? ''
      : (source.action as string)
    : '';
  const start = typeof source.start === 'string' && isValidIsoDate(source.start) ? source.start : '';
  const end = typeof source.end === 'string' && isValidIsoDate(source.end) ? source.end : '';
  const validCustom = range === 'custom' && start && end && start <= end;
  return {
    range: range === 'custom' && !validCustom ? '30d' : range,
    start: validCustom ? start : '',
    end: validCustom ? end : '',
    module,
    action,
    operator: typeof source.operator === 'string' ? source.operator : '',
    q: typeof source.q === 'string' ? source.q : '',
  };
}

export function hasActiveOperationLogFilters(filters: OperationLogFilters): boolean {
  return (
    filters.range !== DEFAULT_OPERATION_LOG_FILTERS.range ||
    Boolean(filters.module || filters.action || filters.operator || filters.q.trim())
  );
}

export function loadStoredOperationLogFilters(
  storage: StorageLike | null = getSessionStorage(),
): OperationLogFilters {
  if (!storage) return { ...DEFAULT_OPERATION_LOG_FILTERS };
  try {
    const raw = storage.getItem(OPLOG_FILTER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_OPERATION_LOG_FILTERS };
    return sanitizeOperationLogFilters(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_OPERATION_LOG_FILTERS };
  }
}

export function saveStoredOperationLogFilters(
  filters: OperationLogFilters,
  storage: StorageLike | null = getSessionStorage(),
): void {
  if (!storage) return;
  try {
    const clean = sanitizeOperationLogFilters(filters);
    if (hasActiveOperationLogFilters(clean)) {
      storage.setItem(OPLOG_FILTER_STORAGE_KEY, JSON.stringify(clean));
    } else {
      storage.removeItem(OPLOG_FILTER_STORAGE_KEY);
    }
  } catch {
    // 存储不可用时仅失去会话内保留筛选，不影响页面使用
  }
}

export function resetStoredOperationLogFilters(
  storage: StorageLike | null = getSessionStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(OPLOG_FILTER_STORAGE_KEY);
  } catch {
    // ignore
  }
}

// 刷新即回默认筛选：刷新会重新加载模块；SPA 内导航不会重新加载模块。
resetStoredOperationLogFilters();

export function operatorOptionValue(operator: OperationLogOperator): string {
  return operator.operator_account_id != null
    ? `id:${operator.operator_account_id}`
    : `name:${operator.operator_name}`;
}

export function operatorQueryValue(value: string): string {
  if (value.startsWith('id:')) return value.slice(3);
  if (value.startsWith('name:')) return value.slice(5);
  return '';
}

export function buildOperationLogQuery(
  filters: OperationLogFilters,
  offset: number,
  today: string = todayShanghai(),
): OperationLogQuery {
  const clean = sanitizeOperationLogFilters(filters);
  const bounds = operationLogRangeBounds(clean.range, today, clean.start, clean.end);
  const query: OperationLogQuery = {
    limit: OPLOG_PAGE_SIZE,
    offset,
  };
  if (bounds.start) query.start = bounds.start;
  if (bounds.end) query.end = bounds.end;
  if (clean.module) query.module = clean.module;
  if (clean.action) query.action = clean.action;
  const operator = operatorQueryValue(clean.operator);
  if (operator) query.operator = operator;
  const keyword = clean.q.trim();
  if (keyword) query.q = keyword;
  return query;
}

export function operationLogChangeText(
  entry: Pick<OperationLogEntry, 'field' | 'old_value' | 'new_value' | 'detail'>,
): string {
  const field = (entry.field ?? '').trim();
  if (field) {
    return `${field}：${entry.old_value ?? '—'} → ${entry.new_value ?? '—'}`;
  }
  const detail = (entry.detail ?? '').trim();
  return detail || '—';
}

export function mergeOperationLogEntries(
  prev: OperationLogEntry[],
  next: OperationLogEntry[],
): OperationLogEntry[] {
  const seen = new Set(prev.map((item) => item.id));
  return [...prev, ...next.filter((item) => !seen.has(item.id))];
}

const MODULE_OPTIONS: SelectOption[] = OPLOG_MODULES.map((item) => ({
  value: item === '全部' ? '' : item,
  label: item,
}));

const ACTION_OPTIONS: SelectOption[] = OPLOG_ACTIONS.map((item) => ({
  value: item === '全部' ? '' : item,
  label: item,
}));

export default function OperationLogsPage({
  onOpenProject,
}: {
  onOpenProject: (projectId: number, nodeNo?: number) => void;
}) {
  const [filters, setFilters] = useState<OperationLogFilters>(() =>
    loadStoredOperationLogFilters(),
  );
  const [items, setItems] = useState<OperationLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [operators, setOperators] = useState<OperationLogOperator[]>([]);
  const [reloadTick, setReloadTick] = useState(0);
  const seqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    listOperationLogOperators()
      .then((result) => {
        if (!cancelled) setOperators(result.items);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const seq = ++seqRef.current;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setMoreError(null);
    const timer = setTimeout(() => {
      listOperationLogs(buildOperationLogQuery(filters, 0))
        .then((result) => {
          if (cancelled || seq !== seqRef.current) return;
          setItems(result.items);
          setTotal(result.total);
          setHasMore(result.has_more);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (cancelled || seq !== seqRef.current) return;
          setItems([]);
          setTotal(0);
          setHasMore(false);
          setError(apiErrorMessage(err, '操作日志加载失败'));
          setLoading(false);
        });
    }, OPLOG_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [filters, reloadTick]);

  function changeFilters(patch: Partial<OperationLogFilters>) {
    setFilters((prev) => {
      const next = sanitizeOperationLogFilters({ ...prev, ...patch });
      saveStoredOperationLogFilters(next);
      return next;
    });
  }

  function clearFilters() {
    const next = { ...DEFAULT_OPERATION_LOG_FILTERS };
    saveStoredOperationLogFilters(next);
    setFilters(next);
  }

  function loadMore() {
    if (loading || loadingMore || !hasMore) return;
    const seq = seqRef.current;
    setLoadingMore(true);
    setMoreError(null);
    listOperationLogs(buildOperationLogQuery(filters, items.length))
      .then((result) => {
        if (seq !== seqRef.current) return;
        setItems((prev) => mergeOperationLogEntries(prev, result.items));
        setTotal(result.total);
        setHasMore(result.has_more);
        setLoadingMore(false);
      })
      .catch((err: unknown) => {
        if (seq !== seqRef.current) return;
        setMoreError(apiErrorMessage(err, '加载更多失败'));
        setLoadingMore(false);
      });
  }

  const active = hasActiveOperationLogFilters(filters);
  const bounds = operationLogRangeBounds(
    filters.range,
    todayShanghai(),
    filters.start,
    filters.end,
  );
  const periodValue: PeriodValue = {
    key: filters.range,
    start: bounds.start,
    end: bounds.end,
  };
  const operatorOptions: SelectOption[] = [
    { value: '', label: '全部操作人' },
    ...operators.map((operator) => ({
      value: operatorOptionValue(operator),
      label: operator.operator_name,
    })),
  ];

  return (
    <section id="v-operation-logs" className="view operation-logs-page" aria-label="操作日志">
      <div className="page-head">
        <div className="ph-left">
          <h1 className="page-title">操作日志</h1>
        </div>
      </div>

      <div className="filter-row operation-logs-filters" role="group" aria-label="操作日志筛选">
        <div className="filter-field oplog-period">
          <span className="filter-label">时间范围</span>
          <PeriodPicker
            value={periodValue}
            options={OPLOG_RANGE_OPTIONS.map((option) => ({ ...option }))}
            onChange={(next) => {
              if (next.key === 'custom') {
                changeFilters({ range: 'custom', start: next.start, end: next.end });
              } else {
                changeFilters({
                  range: next.key as OperationLogRange,
                  start: '',
                  end: '',
                });
              }
            }}
          />
        </div>
        <div className="filter-field">
          <label className="filter-label" htmlFor="oplog-filter-module">
            模块
          </label>
          <Select
            id="oplog-filter-module"
            value={filters.module}
            options={MODULE_OPTIONS}
            ariaLabel="按模块筛选"
            onChange={(value) => changeFilters({ module: value })}
          />
        </div>
        <div className="filter-field">
          <label className="filter-label" htmlFor="oplog-filter-action">
            动作
          </label>
          <Select
            id="oplog-filter-action"
            value={filters.action}
            options={ACTION_OPTIONS}
            ariaLabel="按动作筛选"
            onChange={(value) => changeFilters({ action: value })}
          />
        </div>
        <div className="filter-field">
          <label className="filter-label" htmlFor="oplog-filter-operator">
            操作人
          </label>
          <Select
            id="oplog-filter-operator"
            value={filters.operator}
            options={operatorOptions}
            ariaLabel="按操作人筛选"
            onChange={(value) => changeFilters({ operator: value })}
          />
        </div>
        <div className="filter-field">
          <label className="filter-label" htmlFor="oplog-filter-q">
            关键词
          </label>
          <input
            id="oplog-filter-q"
            className="oplog-search"
            type="text"
            placeholder="对象 / 变更内容"
            value={filters.q}
            onChange={(event) => changeFilters({ q: event.target.value })}
          />
        </div>
        <button
          type="button"
          className="linkbtn f-clear"
          disabled={!active}
          onClick={clearFilters}
        >
          清空筛选
        </button>
      </div>

      {error ? (
        <div className="state-box err" role="alert">
          <p className="state-title">{error}</p>
          <button
            type="button"
            className="btn"
            onClick={() => setReloadTick((n) => n + 1)}
          >
            重试
          </button>
        </div>
      ) : loading ? (
        <div className="state-box" role="status">
          <p className="loading-text">加载中…</p>
          <div className="skel-row" />
          <div className="skel-row" />
          <div className="skel-row" />
        </div>
      ) : items.length === 0 ? (
        <div className="state-box">
          <p className="state-title">
            {active ? '没有符合条件的记录' : '暂无操作日志'}
          </p>
          {active && (
            <button type="button" className="linkbtn" onClick={clearFilters}>
              清空筛选
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table operation-logs-table" aria-label="操作日志列表">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>操作人</th>
                  <th>模块</th>
                  <th>动作</th>
                  <th>对象</th>
                  <th>变更</th>
                </tr>
              </thead>
              <tbody>
                {items.map((entry) => (
                  <tr key={entry.id}>
                    <td className="oplog-time num">{formatLogTime(entry.created_at)}</td>
                    <td className="oplog-operator">{entry.operator_name}</td>
                    <td>{entry.module}</td>
                    <td>{entry.action}</td>
                    <td className="oplog-target">
                      {entry.can_jump && entry.jump_project_id != null ? (
                        <button
                          type="button"
                          className="linkbtn oplog-jump"
                          onClick={() =>
                            onOpenProject(
                              entry.jump_project_id as number,
                              entry.jump_node_no ?? undefined,
                            )
                          }
                        >
                          {entry.target_name}
                        </button>
                      ) : (
                        <span>{entry.target_name || '—'}</span>
                      )}
                    </td>
                    <td className="oplog-change">{operationLogChangeText(entry)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {moreError !== null && (
            <div className="state-box err operation-logs-more-err" role="alert">
              <p className="state-title">{moreError}</p>
            </div>
          )}
          <div className="operation-logs-foot">
            <span className="page-sub">共 {total} 条</span>
            {hasMore && (
              <button
                type="button"
                className="btn"
                disabled={loadingMore}
                onClick={loadMore}
              >
                {loadingMore ? '加载中…' : '加载更多'}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
