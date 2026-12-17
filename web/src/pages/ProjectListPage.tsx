import { useEffect, useRef, useState } from 'react';
import { ApiError, listProjects } from '../api/client';
import type { FilterParam, Phase, ProjectFilters, ProjectRow, ProjectStatus } from '../api/types';
import './ProjectListPage.css';

export const FILTER_STORAGE_KEY = 'tracker.list.filters';

export const FILTER_OPTIONS: { value: FilterParam; label: string }[] = [
  { value: 'running', label: '正在跑' },
  { value: 'lagging', label: '滞后' },
  { value: 'due_soon', label: '临期' },
];

export const STAGE_OPTIONS: Phase[] = ['立项', 'EVT', 'DVT'];

export const STATUS_OPTIONS: ProjectStatus[] = ['进行中', '后续工作', '暂停中', '已完成', '停止'];

const FILTER_VALUES = FILTER_OPTIONS.map((option) => option.value);

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function getSessionStorage(): StorageLike | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function sanitizeFilters(raw: unknown): ProjectFilters {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const source = raw as Record<string, unknown>;
  const clean: ProjectFilters = {};
  if (FILTER_VALUES.includes(source.filter as FilterParam)) {
    clean.filter = source.filter as FilterParam;
  }
  if (STAGE_OPTIONS.includes(source.stage as Phase)) {
    clean.stage = source.stage as Phase;
  }
  if (STATUS_OPTIONS.includes(source.status as ProjectStatus)) {
    clean.status = source.status as ProjectStatus;
  }
  return clean;
}

export function hasActiveFilters(filters: ProjectFilters): boolean {
  return Boolean(filters.filter || filters.stage || filters.status);
}

export function loadStoredFilters(storage: StorageLike | null = getSessionStorage()): ProjectFilters {
  if (!storage) return {};
  try {
    const raw = storage.getItem(FILTER_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeFilters(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveStoredFilters(
  filters: ProjectFilters,
  storage: StorageLike | null = getSessionStorage(),
): void {
  if (!storage) return;
  try {
    const clean = sanitizeFilters(filters);
    if (hasActiveFilters(clean)) {
      storage.setItem(FILTER_STORAGE_KEY, JSON.stringify(clean));
    } else {
      storage.removeItem(FILTER_STORAGE_KEY);
    }
  } catch {
    // 存储不可用时仅失去返回保留筛选，不影响列表使用
  }
}

export function displayValue(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string' && value.trim() === '') return '—';
  return String(value);
}

export function formatProgress(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return `${value}%`;
}

export function rowStateClass(row: ProjectRow): string {
  if (row.is_lagging || row.is_overdue) {
    return row.is_overdue ? 'row-lagging row-overdue' : 'row-lagging';
  }
  if (row.is_due_soon) return 'row-due-soon';
  return 'row-normal';
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) {
    return '登录已失效，请重新登录';
  }
  return '加载失败，请重试';
}

function titleOf(value: string | number | null | undefined): string | undefined {
  const text = displayValue(value);
  return text === '—' ? undefined : text;
}

export default function ProjectListPage({
  onOpenProject,
}: {
  onOpenProject: (projectId: number) => void;
}) {
  const [filters, setFilters] = useState<ProjectFilters>(() => loadStoredFilters());
  const [rows, setRows] = useState<ProjectRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const requestId = useRef(0);

  useEffect(() => {
    saveStoredFilters(filters);
  }, [filters]);

  useEffect(() => {
    const currentId = ++requestId.current;
    let active = true;
    setLoading(true);
    setError(null);
    setRows([]);
    listProjects(sanitizeFilters(filters))
      .then((result) => {
        if (!active || currentId !== requestId.current) return;
        setRows(result.items);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active || currentId !== requestId.current) return;
        setError(errorMessage(err));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters, reloadToken]);

  const updateFilters = (patch: Partial<ProjectFilters>) => {
    setFilters((prev) => sanitizeFilters({ ...prev, ...patch }));
  };

  const active = hasActiveFilters(filters);

  return (
    <div className="project-list">
      <div className="project-list-toolbar" role="group" aria-label="筛选">
        <div className="filter-group">
          {FILTER_OPTIONS.map((option) => {
            const selected = filters.filter === option.value;
            return (
              <button
                key={option.value}
                type="button"
                className={`filter-chip${selected ? ' is-active' : ''}`}
                aria-pressed={selected}
                onClick={() => updateFilters({ filter: selected ? null : option.value })}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <select
          className="filter-select"
          aria-label="按阶段"
          value={filters.stage ?? ''}
          onChange={(event) =>
            updateFilters({ stage: (event.target.value || null) as Phase | null })
          }
        >
          <option value="">按阶段</option>
          {STAGE_OPTIONS.map((stage) => (
            <option key={stage} value={stage}>
              {stage}
            </option>
          ))}
        </select>
        <select
          className="filter-select"
          aria-label="按状态"
          value={filters.status ?? ''}
          onChange={(event) =>
            updateFilters({ status: (event.target.value || null) as ProjectStatus | null })
          }
        >
          <option value="">按状态</option>
          {STATUS_OPTIONS.map((status) => (
            <option key={status} value={status}>
              {status}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="filter-clear"
          disabled={!active}
          onClick={() => setFilters({})}
        >
          清空
        </button>
      </div>

      {loading ? (
        <div className="project-list-state" role="status">
          加载中…
        </div>
      ) : error ? (
        <div className="project-list-state project-list-error" role="alert">
          <span>{error}</span>
          <button type="button" className="retry-button" onClick={() => setReloadToken((n) => n + 1)}>
            重试
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="project-list-state">
          {active ? '当前筛选条件下没有项目' : '暂无项目'}
        </div>
      ) : (
        <div className="project-list-table-wrap">
          <table className="project-list-table">
            <colgroup>
              <col className="col-no" />
              <col className="col-name" />
              <col className="col-model" />
              <col className="col-status" />
              <col className="col-stage" />
              <col className="col-owner" />
              <col className="col-plan-date" />
              <col className="col-actual-date" />
              <col className="col-progress" />
              <col className="col-lagging" />
              <col className="col-risk" />
              <col className="col-follow-up" />
              <col className="col-action" />
            </colgroup>
            <thead>
              <tr>
                <th>项目编号</th>
                <th>项目名称</th>
                <th>型号</th>
                <th>项目状态</th>
                <th>当前阶段</th>
                <th>项目负责人</th>
                <th>计划完成日</th>
                <th>实际完成日</th>
                <th>进度%</th>
                <th>滞后节点数</th>
                <th>风险备注</th>
                <th>下次跟进</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className={`project-row ${rowStateClass(row)}`}
                  onClick={() => onOpenProject(row.id)}
                >
                  <td title={titleOf(row.project_no)}>{displayValue(row.project_no)}</td>
                  <td title={titleOf(row.name)}>{displayValue(row.name)}</td>
                  <td title={titleOf(row.model)}>{displayValue(row.model)}</td>
                  <td>{displayValue(row.status)}</td>
                  <td>{displayValue(row.current_stage)}</td>
                  <td title={titleOf(row.owner)}>{displayValue(row.owner)}</td>
                  <td className="cell-plan-date" title={titleOf(row.plan_finish_date)}>
                    {displayValue(row.plan_finish_date)}
                  </td>
                  <td title={titleOf(row.actual_finish_date)}>
                    {displayValue(row.actual_finish_date)}
                  </td>
                  <td>{formatProgress(row.progress_pct)}</td>
                  <td className={`cell-lagging-count${row.lagging_nodes > 0 ? ' cell-lagging' : ''}`}>
                    {displayValue(row.lagging_nodes)}
                  </td>
                  <td title={titleOf(row.risk_note)}>{displayValue(row.risk_note)}</td>
                  <td title={titleOf(row.next_follow_up)}>{displayValue(row.next_follow_up)}</td>
                  <td className="cell-action">
                    <button
                      type="button"
                      className="detail-button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenProject(row.id);
                      }}
                    >
                      详情
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
