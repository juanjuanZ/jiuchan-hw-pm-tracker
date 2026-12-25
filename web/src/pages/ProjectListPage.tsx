import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';
import {
  ApiError,
  apiErrorMessage,
  batchDeleteProjects,
  deleteProject,
  followProject,
  listProjects,
  unfollowProject,
} from '../api/client';
import type {
  DeleteResult,
  FilterParam,
  Phase,
  ProjectFilters,
  ProjectRow,
  ProjectStatus,
} from '../api/types';
import { stageLabel, statusLabel } from '../api/types';
import Toast, { TOAST_MS } from '../components/Toast';
import { formatOwnerDisplay } from '../ownerDisplay';
import StarIcon from '../components/StarIcon';
import Select, { type SelectOption } from '../components/Select';
import './ProjectListPage.css';

export const FILTER_STORAGE_KEY = 'tracker.list.filters';

export const FILTER_OPTIONS: { value: FilterParam; label: string }[] = [
  { value: 'running', label: '正在跑' },
  { value: 'lagging', label: '滞后' },
  { value: 'due_soon', label: '临期' },
];

export const STAGE_OPTIONS: Phase[] = ['立项', 'EVT', 'DVT'];

export const STATUS_OPTIONS: ProjectStatus[] = ['进行中', '后续工作', '暂停中', '已完成', '停止'];

const STAGE_FILTER_OPTIONS: SelectOption[] = [
  { value: '', label: '按阶段' },
  ...STAGE_OPTIONS.map((stage) => ({ value: stage, label: stage })),
];

const STATUS_FILTER_OPTIONS: SelectOption[] = [
  { value: '', label: '按状态' },
  ...STATUS_OPTIONS.map((status) => ({ value: status, label: statusLabel(status) })),
];

export const STATUS_BADGE_CLASS: Record<ProjectStatus, string> = {
  进行中: 'st-run',
  后续工作: 'st-follow',
  暂停中: 'st-pause',
  已完成: 'st-done',
  停止: 'st-stop',
};

const COLUMN_WIDTHS = [34, 92, 140, 64, 84, 84, 82, 96, 96, 56, 78, 110, 96, 88];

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
  '操作',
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
  return apiErrorMessage(error, '加载失败，请重试');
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

export function toggleSelectedId(selected: ReadonlySet<number>, id: number): Set<number> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function toggleSelectedAll(
  selected: ReadonlySet<number>,
  rows: ProjectRow[],
): Set<number> {
  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));
  const next = new Set(selected);
  for (const row of rows) {
    if (allSelected) next.delete(row.id);
    else next.add(row.id);
  }
  return next;
}

export function visibleSelectedIds(
  rows: ProjectRow[],
  selected: ReadonlySet<number>,
): number[] {
  return rows.filter((row) => selected.has(row.id)).map((row) => row.id);
}

export function pruneSelected(
  selected: ReadonlySet<number>,
  rows: ProjectRow[],
): Set<number> {
  const ids = new Set(rows.map((row) => row.id));
  const next = new Set<number>();
  for (const id of selected) {
    if (ids.has(id)) next.add(id);
  }
  return next;
}

export type PendingDelete =
  | { kind: 'single'; id: number; nodes: number }
  | { kind: 'batch'; ids: number[]; projects: number; nodes: number };

export function pendingSingleDelete(row: ProjectRow): PendingDelete {
  return { kind: 'single', id: row.id, nodes: row.node_count ?? 0 };
}

export function pendingBatchDelete(
  rows: ProjectRow[],
  selected: ReadonlySet<number>,
): PendingDelete | null {
  const picked = rows.filter((row) => selected.has(row.id));
  if (picked.length === 0) return null;
  return {
    kind: 'batch',
    ids: picked.map((row) => row.id),
    projects: picked.length,
    nodes: picked.reduce((sum, row) => sum + (row.node_count ?? 0), 0),
  };
}

export function deleteConfirmText(pending: PendingDelete): string {
  const projects = pending.kind === 'single' ? 1 : pending.projects;
  return `将删除 ${projects} 个项目、${pending.nodes} 个节点，删除后不可恢复。`;
}

export function deleteOutcomeToast(count: number): string {
  return `已删除 ${count} 个项目`;
}

export type BatchFollowOutcome = { ok: number; failed: number };

export function applyFollowedId(
  followed: ReadonlySet<number>,
  projectId: number,
  isFollowed: boolean,
): Set<number> {
  const next = new Set(followed);
  if (isFollowed) next.add(projectId);
  else next.delete(projectId);
  return next;
}

export function batchFollowToast(
  followed: boolean,
  ok: number,
  failed: number,
): string {
  const prefix = followed ? '已关注' : '已取消关注';
  return failed > 0
    ? `${prefix} ${ok} 个项目，${failed} 个失败`
    : `${prefix} ${ok} 个项目`;
}

export async function runBatchFollow(
  ids: number[],
  followed: boolean,
  call: (projectId: number, followed: boolean) => Promise<unknown> | unknown,
  onSuccess?: (projectId: number, followed: boolean) => void,
): Promise<BatchFollowOutcome> {
  let ok = 0;
  let failed = 0;
  await Promise.all(
    ids.map(async (id) => {
      try {
        await call(id, followed);
        ok += 1;
        onSuccess?.(id, followed);
      } catch {
        failed += 1;
      }
    }),
  );
  return { ok, failed };
}

export type DeleteOutcome =
  | { kind: 'ok'; deleted: number }
  | { kind: 'not-found' }
  | { kind: 'error'; message: string };

export type DeleteClient = {
  deleteProject: (id: number) => Promise<DeleteResult>;
  batchDeleteProjects: (ids: number[]) => Promise<DeleteResult>;
};

export async function runDelete(
  pending: PendingDelete,
  client: DeleteClient = { deleteProject, batchDeleteProjects },
): Promise<DeleteOutcome> {
  try {
    const result =
      pending.kind === 'single'
        ? await client.deleteProject(pending.id)
        : await client.batchDeleteProjects(pending.ids);
    return { kind: 'ok', deleted: result.deleted_projects };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return { kind: 'not-found' };
    return { kind: 'error', message: apiErrorMessage(err, '删除失败，请重试') };
  }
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
  selected = false,
  onToggleSelect,
  onDelete,
  showSelect = true,
  followed = false,
  onToggleFollow,
}: {
  row: ProjectRow;
  onOpenProject?: (projectId: number, lagOnly?: boolean) => void;
  selected?: boolean;
  onToggleSelect?: (projectId: number) => void;
  onDelete?: (row: ProjectRow) => void;
  showSelect?: boolean;
  followed?: boolean;
  onToggleFollow?: (projectId: number, followed: boolean) => void;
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
  const stateClass = rowStateClass(row);
  const rowClass = interactive
    ? `row${selected ? ' is-sel' : ''} ${stateClass}`
    : stateClass;

  return (
    <tr
      className={rowClass}
      tabIndex={interactive ? 0 : undefined}
      aria-label={interactive ? `${displayValue(row.project_no)} ${displayValue(row.name)}` : undefined}
      aria-selected={selected || undefined}
      onClick={interactive ? open : undefined}
      onKeyDown={interactive ? handleKeyDown : undefined}
    >
      {showSelect && (
        <td className="c-check">
          <input
            type="checkbox"
            aria-label={`选择 ${row.project_no} ${row.name}`}
            checked={selected}
            onClick={(event) => event.stopPropagation()}
            onChange={() => onToggleSelect?.(row.id)}
          />
        </td>
      )}
      <td>
        <span className="code" title={titleOf(row.project_no)}>
          {displayValue(row.project_no)}
        </span>
      </td>
      <td>
        <span className="pname" title={titleOf(row.name)}>
          {displayValue(row.name)}
        </span>
        {onToggleFollow && (
          <button
            type="button"
            className={`tbl-star${followed ? ' is-on' : ''}`}
            aria-pressed={followed}
            aria-label={followed ? '取消关注' : '关注'}
            title={followed ? '取消关注' : '关注'}
            onClick={(event) => {
              event.stopPropagation();
              void Promise.resolve(onToggleFollow(row.id, !followed)).catch(() => {});
            }}
          >
            <StarIcon filled={followed} size={16} />
          </button>
        )}
        {followed && <span className="follow-tag">已关注</span>}
      </td>
      <td title={titleOf(row.model)}>{displayValue(row.model)}</td>
      <td>
        <span className={`badge ${statusBadgeClass(row.status)}`}>
          {statusLabel(displayValue(row.status))}
        </span>
      </td>
      <td>
        <span className={`stage-tag${row.current_stage === '全部阶段完成' ? ' is-done' : ''}`} title={titleOf(stageLabel(displayValue(row.current_stage)))}>
          {stageLabel(displayValue(row.current_stage))}
        </span>
      </td>
      <td title={titleOf(formatOwnerDisplay(row.owner, row.owner_role))}>
        {formatOwnerDisplay(row.owner, row.owner_role)}
      </td>
      <td className="c-date" title={titleOf(row.plan_finish_date)}>
        <DateCell value={row.plan_finish_date} flag={planFlag} />
      </td>
      <td className="c-date" title={titleOf(row.actual_finish_date)}>
        <DateCell value={row.actual_finish_date} />
      </td>
      <td className="c-progress num">{formatProgress(row.progress_pct)}</td>
      <td className="num c-lag">
        {row.lagging_nodes > 0 ? (
          interactive ? (
            <button
              type="button"
              className="lag-pill lag-pill-btn"
              title="只看滞后节点"
              aria-label={`查看 ${row.project_no} 的滞后节点`}
              onClick={(event) => {
                event.stopPropagation();
                onOpenProject?.(row.id, true);
              }}
            >
              {row.lagging_nodes}
            </button>
          ) : (
            <span className="lag-pill">{row.lagging_nodes}</span>
          )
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
      <td className="c-date" title={titleOf(row.next_follow_up)}>
        {follow === '—' ? <span className="muted">—</span> : follow}
      </td>
      <td className="c-ops">
        {interactive && (
          <div className="row-ops">
            <button
              type="button"
              className="linkbtn"
              aria-label={`查看 ${row.project_no} 详情`}
              onClick={(event) => {
                event.stopPropagation();
                open();
              }}
            >
              详情
            </button>
            {onDelete && (
              <button
                type="button"
                className="linkbtn row-del"
                aria-label={`删除 ${row.project_no}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onDelete(row);
                }}
              >
                删除
              </button>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}

export function ProjectTable({
  rows,
  ariaLabel,
  onOpenProject,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onDelete,
  id,
  wrapId,
  canManage = true,
  followedIds,
  onToggleFollow,
}: {
  rows: ProjectRow[];
  ariaLabel: string;
  onOpenProject?: (projectId: number, lagOnly?: boolean) => void;
  selectedIds?: ReadonlySet<number>;
  onToggleSelect?: (projectId: number) => void;
  onToggleSelectAll?: () => void;
  onDelete?: (row: ProjectRow) => void;
  id?: string;
  wrapId?: string;
  canManage?: boolean;
  followedIds?: ReadonlySet<number>;
  onToggleFollow?: (projectId: number, followed: boolean) => void;
}) {
  const selected = selectedIds ?? new Set<number>();
  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));
  const someSelected = rows.some((row) => selected.has(row.id));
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
            <th scope="col" className="c-check">
              <input
                type="checkbox"
                aria-label="全选当前筛选结果"
                checked={allSelected}
                ref={(el) => {
                  if (el) el.indeterminate = !allSelected && someSelected;
                }}
                onChange={() => onToggleSelectAll?.()}
              />
            </th>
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
            <ProjectRowView
              key={row.id}
              row={row}
              onOpenProject={onOpenProject}
              selected={selected.has(row.id)}
              onToggleSelect={onToggleSelect}
              onDelete={canManage ? onDelete : undefined}
              showSelect
              followed={followedIds?.has(row.id) ?? false}
              onToggleFollow={onToggleFollow}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function LedgerHeadActions({
  selectedCount,
  actionableCount,
  deleting = false,
  following = false,
  onCreate,
  onBatchDelete,
  onFollow,
  onUnfollow,
  canManage = true,
}: {
  selectedCount: number;
  actionableCount?: number;
  deleting?: boolean;
  following?: boolean;
  onCreate?: () => void;
  onBatchDelete?: () => void;
  onFollow?: () => void;
  onUnfollow?: () => void;
  canManage?: boolean;
}) {
  const actionable = actionableCount ?? selectedCount;
  const followDisabled = actionable === 0 || following;
  return (
    <>
      <div className="sel-bar" role="status">
        <span className="sel-count">已选 {selectedCount} 个</span>
        <button
          type="button"
          className="btn"
          disabled={followDisabled}
          onClick={onFollow}
        >
          关注所选
        </button>
        <button
          type="button"
          className="btn"
          disabled={followDisabled}
          onClick={onUnfollow}
        >
          取消关注所选
        </button>
        {canManage && (
          <button
            type="button"
            className="btn btn-danger-soft"
            disabled={actionable === 0 || deleting || following}
            onClick={onBatchDelete}
          >
            批量删除
          </button>
        )}
      </div>
      {canManage && (
        <button
          type="button"
          className="btn btn-primary"
          data-tour="create-project"
          onClick={() => onCreate?.()}
        >
          创建项目
        </button>
      )}
    </>
  );
}

export function DeleteConfirmDialog({
  message,
  deleting = false,
  error,
  cancelRef,
  onCancel,
  onConfirm,
}: {
  message: string;
  deleting?: boolean;
  error: string | null;
  cancelRef?: RefObject<HTMLButtonElement>;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-dialog-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !deleting) onCancel();
      }}
    >
      <div className="dialog dialog-sm dialog-centered">
        <div className="dlg-hd">
          <h2 id="delete-dialog-title">删除项目</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭删除弹层"
            disabled={deleting}
            onClick={onCancel}
          >
            ×
          </button>
        </div>
        <div className="dlg-bd">
          <p className="del-desc">{message}</p>
          {error && (
            <p className="form-err" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="dlg-ft">
          <button
            type="button"
            className="btn"
            ref={cancelRef}
            disabled={deleting}
            onClick={onCancel}
          >
            取消
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={deleting}
            onClick={onConfirm}
          >
            删除项目
          </button>
        </div>
      </div>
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
      <div className="filter-field">
        <label className="filter-label" htmlFor={`${id ?? 'filter'}-stage`}>
          阶段
        </label>
        <Select
          id={`${id ?? 'filter'}-stage`}
          value={filters.stage ?? ''}
          options={STAGE_FILTER_OPTIONS}
          placeholder="按阶段"
          ariaLabel="按阶段筛选"
          onChange={(value) =>
            onChange(
              sanitizeFilters({
                ...filters,
                stage: (value || null) as Phase | null,
              }),
            )
          }
        />
      </div>
      <div className="filter-field">
        <label className="filter-label" htmlFor={`${id ?? 'filter'}-status`}>
          状态
        </label>
        <Select
          id={`${id ?? 'filter'}-status`}
          value={filters.status ?? ''}
          options={STATUS_FILTER_OPTIONS}
          placeholder="按状态"
          ariaLabel="按状态筛选"
          onChange={(value) =>
            onChange(
              sanitizeFilters({
                ...filters,
                status: (value || null) as ProjectStatus | null,
              }),
            )
          }
        />
      </div>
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
  onOpenCreateImport,
  id,
  canManage = true,
}: {
  active: boolean;
  onClear: () => void;
  onOpenCreateImport?: () => void;
  id?: string;
  canManage?: boolean;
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
      {canManage && onOpenCreateImport && (
        <button type="button" className="btn btn-primary" onClick={onOpenCreateImport}>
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
  onCreateProject,
  onOpenCreateImport,
  onChanged,
  refreshKey = 0,
  canManage = true,
  followedIds,
  onToggleFollow,
}: {
  onOpenProject: (projectId: number, lagOnly?: boolean) => void;
  onCreateProject?: () => void;
  onOpenCreateImport?: () => void;
  onChanged?: () => void;
  refreshKey?: number;
  canManage?: boolean;
  followedIds?: ReadonlySet<number>;
  onToggleFollow?: (projectId: number, followed: boolean) => void;
}) {
  const [filters, setFilters] = useState<ProjectFilters>(() => loadStoredFilters());
  const [rows, setRows] = useState<ProjectRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [localFollowedIds, setLocalFollowedIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [following, setFollowing] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const requestId = useRef(0);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const toastTimer = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const followPendingRef = useRef<Set<number>>(new Set());
  const followingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    };
  }, []);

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

  useEffect(() => {
    if (!pendingDelete) return;
    cancelDeleteRef.current?.focus();
  }, [pendingDelete]);

  useEffect(() => {
    if (!pendingDelete) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (!deleting) cancelDelete();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingDelete, deleting]);

  function showToast(message: string) {
    setToast(message);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), TOAST_MS);
  }

  function handleToggleFollow(projectId: number, followed: boolean) {
    if (!onToggleFollow || followPendingRef.current.has(projectId)) return;
    followPendingRef.current.add(projectId);
    void Promise.resolve(onToggleFollow(projectId, followed))
      .catch((err: unknown) => showToast(apiErrorMessage(err, '操作失败')))
      .finally(() => followPendingRef.current.delete(projectId));
  }

  async function runFollowSelected(followed: boolean) {
    if (followingRef.current) return;
    const ids = visibleSelectedIds(rows, selectedIds);
    if (ids.length === 0) return;
    followingRef.current = true;
    setFollowing(true);
    const outcome = await runBatchFollow(
      ids,
      followed,
      (projectId, nextFollowed) => {
        if (onToggleFollow) return onToggleFollow(projectId, nextFollowed);
        return nextFollowed ? followProject(projectId) : unfollowProject(projectId);
      },
      (projectId, nextFollowed) => {
        if (!followedIds) {
          setLocalFollowedIds((prev) =>
            applyFollowedId(prev, projectId, nextFollowed),
          );
        }
      },
    );
    followingRef.current = false;
    if (!mountedRef.current) return;
    setFollowing(false);
    showToast(batchFollowToast(followed, outcome.ok, outcome.failed));
  }

  function cancelDelete() {
    if (deleting) return;
    setPendingDelete(null);
    setDeleteError(null);
  }

  function askDeleteRow(row: ProjectRow) {
    if (deleting) return;
    setDeleteError(null);
    setPendingDelete(pendingSingleDelete(row));
  }

  function askBatchDelete() {
    if (deleting) return;
    const pending = pendingBatchDelete(rows, selectedIds);
    if (!pending) return;
    setDeleteError(null);
    setPendingDelete(pending);
  }

  async function confirmDelete() {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    const pending = pendingDelete;
    const outcome = await runDelete(pending);
    if (!mountedRef.current) return;
    if (outcome.kind === 'ok') {
      setPendingDelete(null);
      setDeleting(false);
      if (pending.kind === 'batch') {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (const id of pending.ids) next.delete(id);
          return next;
        });
      } else {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(pending.id);
          return next;
        });
      }
      setReloadToken((n) => n + 1);
      onChanged?.();
      showToast(deleteOutcomeToast(outcome.deleted));
    } else if (outcome.kind === 'not-found') {
      setPendingDelete(null);
      setDeleting(false);
      setReloadToken((n) => n + 1);
      onChanged?.();
      showToast('项目不存在，已刷新');
    } else {
      setDeleteError(outcome.message);
      setDeleting(false);
    }
  }

  const active = hasActiveFilters(filters);
  const viewState = resolveLedgerState({ loading, error, rowCount: rows.length, active });
  const selectedCount = selectedIds.size;
  const actionableCount = visibleSelectedIds(rows, selectedIds).length;
  const effectiveFollowedIds = followedIds ?? localFollowedIds;

  return (
    <section id="v-ledger" className="view" aria-label="项目总表">
      <div data-tour="list-ledger">
      <div className="page-head">
        <div className="ph-left">
          <h1 className="page-title">项目总表</h1>
          {!loading && !error && (
            <span id="ledger-count" className="page-sub">
              {ledgerCountText(total, rows.length, active)}
            </span>
          )}
        </div>
        <div className="ph-right">
          <LedgerHeadActions
            selectedCount={selectedCount}
            actionableCount={actionableCount}
            deleting={deleting}
            following={following}
            onCreate={onCreateProject}
            onBatchDelete={askBatchDelete}
            onFollow={() => void runFollowSelected(true)}
            onUnfollow={() => void runFollowSelected(false)}
            canManage={canManage}
          />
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
          selectedIds={selectedIds}
          onToggleSelect={(id) => setSelectedIds((prev) => toggleSelectedId(prev, id))}
          onToggleSelectAll={() => setSelectedIds((prev) => toggleSelectedAll(prev, rows))}
          onDelete={askDeleteRow}
          canManage={canManage}
          followedIds={effectiveFollowedIds}
          onToggleFollow={onToggleFollow ? handleToggleFollow : undefined}
        />
      ) : (
        <LedgerEmpty
          id="ledger-empty"
          active={active}
          onClear={() => setFilters({})}
          onOpenCreateImport={canManage ? onOpenCreateImport : undefined}
          canManage={canManage}
        />
      )}
      </div>
      {pendingDelete && (
        <DeleteConfirmDialog
          message={deleteConfirmText(pendingDelete)}
          deleting={deleting}
          error={deleteError}
          cancelRef={cancelDeleteRef}
          onCancel={cancelDelete}
          onConfirm={confirmDelete}
        />
      )}
      {toast && <Toast message={toast} />}
    </section>
  );
}
