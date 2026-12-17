import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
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

export const STATUS_BADGE_CLASS: Record<ProjectStatus, string> = {
  进行中: 'st-run',
  后续工作: 'st-follow',
  暂停中: 'st-pause',
  已完成: 'st-done',
  停止: 'st-stop',
};

const COLUMN_WIDTHS = [100, 174, 56, 90, 100, 78, 92, 92, 56, 78, 140, 104];

const TABLE_HEADERS = [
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
];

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

export function statusBadgeClass(status: ProjectStatus): string {
  return STATUS_BADGE_CLASS[status] ?? 'st-stop';
}

export function planDateClass(
  row: Pick<ProjectRow, 'is_overdue' | 'is_due_soon'>,
): string {
  if (row.is_overdue) return 'date-overdue';
  if (row.is_due_soon) return 'date-soon';
  return '';
}

export function toggleFilterParam(filters: ProjectFilters, value: FilterParam): ProjectFilters {
  return sanitizeFilters({ ...filters, filter: filters.filter === value ? null : value });
}

export function ledgerCountText(total: number, shown: number, active: boolean): string {
  return active
    ? `筛选后 ${shown} 个 · 共 ${total} 个项目`
    : `共 ${total} 个项目`;
}

export type LedgerViewState = 'loading' | 'error' | 'filter-empty' | 'empty' | 'table';

export function resolveLedgerState(input: {
  loading: boolean;
  error: string | null;
  rowCount: number;
  active: boolean;
}): LedgerViewState {
  if (input.loading) return 'loading';
  if (input.error) return 'error';
  if (input.rowCount === 0) return input.active ? 'filter-empty' : 'empty';
  return 'table';
}

function titleOf(value: string | number | null | undefined): string | undefined {
  const text = displayValue(value);
  return text === '—' ? undefined : text;
}

function DateCell({ value, flag }: { value: string | null | undefined; flag?: string }) {
  const text = displayValue(value);
  if (text === '—') return <span className="muted">—</span>;
  if (flag) return <span className={flag}>{text}</span>;
  return <>{text}</>;
}

export function ProjectRowView({
  row,
  onOpenProject,
}: {
  row: ProjectRow;
  onOpenProject?: (projectId: number) => void;
}) {
  const interactive = Boolean(onOpenProject);
  const open = () => onOpenProject?.(row.id);
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTableRowElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    open();
  };
  const risk = displayValue(row.risk_note);
  const follow = displayValue(row.next_follow_up);
  const planFlag = planDateClass(row);

  return (
    <tr
      className={interactive ? 'row' : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={interactive ? `${displayValue(row.project_no)} ${displayValue(row.name)}` : undefined}
      onClick={interactive ? open : undefined}
      onKeyDown={interactive ? handleKeyDown : undefined}
    >
      <td>
        <span className="code" title={titleOf(row.project_no)}>
          {displayValue(row.project_no)}
        </span>
      </td>
      <td>
        <div className="name-cell">
          <span className="pname" title={titleOf(row.name)}>
            {displayValue(row.name)}
          </span>
          {interactive && (
            <button
              type="button"
              className="detail-link"
              aria-label={`查看 ${row.project_no} 详情`}
              onClick={(event) => {
                event.stopPropagation();
                open();
              }}
            >
              详情
            </button>
          )}
        </div>
      </td>
      <td title={titleOf(row.model)}>{displayValue(row.model)}</td>
      <td>
        <span className={`badge ${statusBadgeClass(row.status)}`}>
          {displayValue(row.status)}
        </span>
      </td>
      <td>
        <span className={`stage-tag${row.current_stage === '全部阶段完成' ? ' is-done' : ''}`} title={titleOf(row.current_stage)}>
          {displayValue(row.current_stage)}
        </span>
      </td>
      <td title={titleOf(row.owner)}>{displayValue(row.owner)}</td>
      <td title={titleOf(row.plan_finish_date)}>
        <DateCell value={row.plan_finish_date} flag={planFlag} />
      </td>
      <td title={titleOf(row.actual_finish_date)}>
        <DateCell value={row.actual_finish_date} />
      </td>
      <td className="c-progress num">{formatProgress(row.progress_pct)}</td>
      <td className="num c-lag">
        {row.lagging_nodes > 0 ? (
          <span className="lag-pill">{row.lagging_nodes}</span>
        ) : (
          <span className="lag-zero">{displayValue(row.lagging_nodes)}</span>
        )}
      </td>
      <td>
        {risk === '—' ? (
          <span className="muted">—</span>
        ) : (
          <span className="risk-text" title={risk}>
            {risk}
          </span>
        )}
      </td>
      <td title={titleOf(row.next_follow_up)}>
        {follow === '—' ? <span className="muted">—</span> : follow}
      </td>
    </tr>
  );
}

export function ProjectTable({
  rows,
  ariaLabel,
  onOpenProject,
  id,
  wrapId,
}: {
  rows: ProjectRow[];
  ariaLabel: string;
  onOpenProject?: (projectId: number) => void;
  id?: string;
  wrapId?: string;
}) {
  return (
    <div id={wrapId} className="table-wrap">
      <table id={id} className="data-table" aria-label={ariaLabel}>
        <colgroup>
          {COLUMN_WIDTHS.map((width, index) => (
            <col key={index} style={{ width }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {TABLE_HEADERS.map((header, index) => (
              <th
                key={header}
                scope="col"
                className={index === 8 || index === 9 ? 'num' : undefined}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <ProjectRowView key={row.id} row={row} onOpenProject={onOpenProject} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function FilterRow({
  filters,
  ariaLabel,
  onChange,
  id,
}: {
  filters: ProjectFilters;
  ariaLabel: string;
  onChange: (next: ProjectFilters) => void;
  id?: string;
}) {
  const active = hasActiveFilters(filters);
  return (
    <div id={id} className="filter-row" role="group" aria-label={ariaLabel}>
      <button
        type="button"
        className="chip"
        aria-pressed={!active}
        onClick={() => onChange({})}
      >
        全部
      </button>
      {FILTER_OPTIONS.map((option) => {
        const selected = filters.filter === option.value;
        return (
          <button
            key={option.value}
            type="button"
            className="chip"
            aria-pressed={selected}
            onClick={() => onChange(toggleFilterParam(filters, option.value))}
          >
            {option.label}
          </button>
        );
      })}
      <span className="f-divider" aria-hidden="true" />
      <select
        className={`sel${filters.stage ? ' is-set' : ''}`}
        aria-label="按阶段筛选"
        value={filters.stage ?? ''}
        onChange={(event) =>
          onChange(
            sanitizeFilters({
              ...filters,
              stage: (event.target.value || null) as Phase | null,
            }),
          )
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
        className={`sel${filters.status ? ' is-set' : ''}`}
        aria-label="按状态筛选"
        value={filters.status ?? ''}
        onChange={(event) =>
          onChange(
            sanitizeFilters({
              ...filters,
              status: (event.target.value || null) as ProjectStatus | null,
            }),
          )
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
        className="linkbtn f-clear"
        disabled={!active}
        onClick={() => onChange({})}
      >
        清空
      </button>
    </div>
  );
}

export function LedgerEmpty({
  active,
  onClear,
  onOpenImport,
  id,
}: {
  active: boolean;
  onClear: () => void;
  onOpenImport?: () => void;
  id?: string;
}) {
  if (active) {
    return (
      <div id={id} className="state-box">
        <p className="state-title">没有符合筛选条件的项目</p>
        <button type="button" className="linkbtn" onClick={onClear}>
          清空筛选
        </button>
      </div>
    );
  }
  return (
    <div id={id} className="state-box">
      <p className="state-title">还没有项目</p>
      {onOpenImport && (
        <button type="button" className="btn btn-primary" onClick={onOpenImport}>
          导入项目总览
        </button>
      )}
    </div>
  );
}

export async function loadLedger(
  filters: ProjectFilters,
  fetchList: (filters: ProjectFilters) => Promise<{ items: ProjectRow[] }> = listProjects,
): Promise<{ rows: ProjectRow[]; total: number }> {
  const clean = sanitizeFilters(filters);
  const filteredRequest = fetchList(clean);
  const totalRequest = hasActiveFilters(clean)
    ? fetchList({}).catch(() => null)
    : Promise.resolve(null);
  const [result, totalResult] = await Promise.all([filteredRequest, totalRequest]);
  return {
    rows: result.items,
    total: totalResult ? totalResult.items.length : result.items.length,
  };
}

export default function ProjectListPage({
  onOpenProject,
  onOpenImport,
  refreshKey = 0,
}: {
  onOpenProject: (projectId: number) => void;
  onOpenImport?: () => void;
  refreshKey?: number;
}) {
  const [filters, setFilters] = useState<ProjectFilters>(() => loadStoredFilters());
  const [rows, setRows] = useState<ProjectRow[]>([]);
  const [total, setTotal] = useState(0);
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
    loadLedger(filters)
      .then(({ rows: nextRows, total: nextTotal }) => {
        if (!active || currentId !== requestId.current) return;
        setRows(nextRows);
        setTotal(nextTotal);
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
  }, [filters, reloadToken, refreshKey]);

  const active = hasActiveFilters(filters);
  const viewState = resolveLedgerState({ loading, error, rowCount: rows.length, active });

  return (
    <section id="v-ledger" className="view" aria-label="项目总表">
      <div className="page-head">
        <div className="ph-left">
          <h1 className="page-title">项目总表</h1>
          {!loading && !error && (
            <span id="ledger-count" className="page-sub">
              {ledgerCountText(total, rows.length, active)}
            </span>
          )}
        </div>
      </div>
      <FilterRow
        id="ledger-filters"
        filters={filters}
        ariaLabel="项目筛选"
        onChange={setFilters}
      />
      {viewState === 'loading' ? (
        <div className="state-box" role="status">
          <p className="loading-text">加载中…</p>
          <div className="skel-row" />
          <div className="skel-row" />
          <div className="skel-row" />
        </div>
      ) : viewState === 'error' ? (
        <div className="state-box err" role="alert">
          <p className="state-title">{error}</p>
          <button
            type="button"
            className="btn"
            onClick={() => setReloadToken((n) => n + 1)}
          >
            重试
          </button>
        </div>
      ) : viewState === 'table' ? (
        <ProjectTable
          id="ledger-table"
          rows={rows}
          ariaLabel="项目总表"
          onOpenProject={onOpenProject}
        />
      ) : (
        <LedgerEmpty
          id="ledger-empty"
          active={active}
          onClear={() => setFilters({})}
          onOpenImport={onOpenImport}
        />
      )}
    </section>
  );
}
