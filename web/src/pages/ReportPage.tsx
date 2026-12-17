import { useEffect, useRef, useState } from 'react';
import { ApiError, exportReport, getReportSummary } from '../api/client';
import type {
  ExportFormat,
  FilterParam,
  Phase,
  ProjectFilters,
  ProjectRow,
  ProjectStatus,
  ReportSummary,
} from '../api/types';
import './ReportPage.css';

const FILTER_LABELS: Record<FilterParam, string> = {
  running: '正在跑',
  lagging: '滞后',
  due_soon: '临期',
};

const FILTER_OPTIONS: FilterParam[] = ['running', 'lagging', 'due_soon'];
const STAGES: Phase[] = ['立项', 'EVT', 'DVT'];
const STATUSES: ProjectStatus[] = ['进行中', '后续工作', '暂停中', '已完成', '停止'];

const COLUMNS = [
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

export function describeFilterScope(filters: ProjectFilters): string {
  const parts: string[] = [];
  if (filters.filter) parts.push(FILTER_LABELS[filters.filter]);
  if (filters.stage) parts.push(`阶段：${filters.stage}`);
  if (filters.status) parts.push(`状态：${filters.status}`);
  return parts.length > 0 ? parts.join(' · ') : '全部项目';
}

export function statusCount(stats: ReportSummary['stats'], status: ProjectStatus): number {
  return stats.status_counts[status] ?? 0;
}

export function displayValue(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const text = String(value);
  return text.trim() === '' ? '—' : text;
}

export function displayProgress(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${value}%`;
}

export function rowStateClass(
  row: Pick<ProjectRow, 'is_lagging' | 'is_overdue' | 'is_due_soon'>,
): string {
  const classes: string[] = [];
  if (row.is_due_soon) classes.push('row-due-soon');
  if (row.is_lagging) classes.push('row-lagging');
  if (row.is_overdue) classes.push('row-overdue');
  return classes.join(' ');
}

function localDateStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

export function exportFilename(
  format: ExportFormat,
  filename: string | null,
  now: Date = new Date(),
): string {
  const trimmed = filename?.trim();
  if (trimmed) return trimmed;
  return `项目跟踪-${localDateStamp(now)}.${format}`;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function friendlyError(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status === 401) return '登录已失效，请重新登录';
  return fallback;
}

function hasActiveFilters(filters: ProjectFilters): boolean {
  return Boolean(filters.filter || filters.stage || filters.status);
}

type ExportNotice = { kind: 'success' | 'error'; text: string };

export default function ReportPage() {
  const [filters, setFilters] = useState<ProjectFilters>({});
  const [reloadKey, setReloadKey] = useState(0);
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [notice, setNotice] = useState<ExportNotice | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    const seq = ++seqRef.current;
    setLoading(true);
    setLoadError(null);
    setSummary(null);
    getReportSummary(filters)
      .then((data) => {
        if (seq !== seqRef.current) return;
        setSummary(data);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (seq !== seqRef.current) return;
        setLoadError(friendlyError(err, '加载失败，请重试'));
        setLoading(false);
      });
    return () => {
      if (seq === seqRef.current) seqRef.current += 1;
    };
  }, [filters, reloadKey]);

  const updateFilters = (next: ProjectFilters) => {
    setFilters(next);
    setNotice(null);
  };

  const toggleFilter = (value: FilterParam) => {
    updateFilters({ ...filters, filter: filters.filter === value ? undefined : value });
  };

  const handleExport = async (format: ExportFormat) => {
    if (exporting !== null) return;
    setExporting(format);
    setNotice(null);
    try {
      const result = await exportReport(format, filters);
      triggerBlobDownload(result.blob, exportFilename(format, result.filename));
      setNotice({ kind: 'success', text: '已导出' });
    } catch (err) {
      setNotice({ kind: 'error', text: friendlyError(err, '导出失败，请重试') });
    } finally {
      setExporting(null);
    }
  };

  const active = hasActiveFilters(filters);

  return (
    <section className="report-page">
      <div className="report-toolbar">
        <div className="report-filters">
          {FILTER_OPTIONS.map((option) => {
            const selected = filters.filter === option;
            return (
              <button
                key={option}
                type="button"
                className={selected ? 'report-chip report-chip-active' : 'report-chip'}
                aria-pressed={selected}
                onClick={() => toggleFilter(option)}
              >
                {FILTER_LABELS[option]}
              </button>
            );
          })}
          <select
            className="report-select"
            aria-label="按阶段"
            value={filters.stage ?? ''}
            onChange={(event) =>
              updateFilters({
                ...filters,
                stage: (event.target.value || undefined) as Phase | undefined,
              })
            }
          >
            <option value="">按阶段</option>
            {STAGES.map((stage) => (
              <option key={stage} value={stage}>
                {stage}
              </option>
            ))}
          </select>
          <select
            className="report-select"
            aria-label="按状态"
            value={filters.status ?? ''}
            onChange={(event) =>
              updateFilters({
                ...filters,
                status: (event.target.value || undefined) as ProjectStatus | undefined,
              })
            }
          >
            <option value="">按状态</option>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="report-btn"
            disabled={!active}
            onClick={() => updateFilters({})}
          >
            清空
          </button>
        </div>
        <div className="report-export">
          <button
            type="button"
            className="report-btn report-btn-primary"
            disabled={exporting !== null}
            aria-busy={exporting === 'xlsx'}
            onClick={() => void handleExport('xlsx')}
          >
            {exporting === 'xlsx' ? '导出中…' : '导出 Excel'}
          </button>
          <button
            type="button"
            className="report-btn report-btn-primary"
            disabled={exporting !== null}
            aria-busy={exporting === 'csv'}
            onClick={() => void handleExport('csv')}
          >
            {exporting === 'csv' ? '导出中…' : '导出 CSV'}
          </button>
          <span
            className={notice ? `report-notice report-notice-${notice.kind}` : 'report-notice'}
            role="status"
            aria-live="polite"
          >
            {notice?.text ?? ''}
          </span>
        </div>
      </div>

      <p className="report-scope">当前筛选范围：{describeFilterScope(filters)}</p>

      {loading ? (
        <p className="report-state">加载中…</p>
      ) : loadError ? (
        <div className="report-state report-state-error">
          <span>{loadError}</span>
          <button
            type="button"
            className="report-btn"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            重试
          </button>
        </div>
      ) : summary ? (
        <>
          <div className="report-stats">
            <div className="report-stats-primary">
              <div className="report-stat">
                <span className="report-stat-label">项目总数</span>
                <span className="report-stat-value">{summary.stats.total}</span>
              </div>
              <div className="report-stat">
                <span className="report-stat-label">在跑项目数</span>
                <span className="report-stat-value">{summary.stats.running}</span>
              </div>
              <div className="report-stat">
                <span className="report-stat-label">滞后项目数</span>
                <span className="report-stat-value">{summary.stats.lagging}</span>
              </div>
              <div className="report-stat">
                <span className="report-stat-label">7 天内到期项目数</span>
                <span className="report-stat-value">{summary.stats.due_soon}</span>
              </div>
            </div>
            <div className="report-stats-status">
              {STATUSES.map((status) => (
                <div className="report-stat" key={status}>
                  <span className="report-stat-label">{status}</span>
                  <span className="report-stat-value">{statusCount(summary.stats, status)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="report-table-wrap">
            {summary.items.length === 0 ? (
              <p className="report-empty">
                {active ? '当前筛选条件下没有项目' : '暂无项目'}
              </p>
            ) : (
              <table className="report-table">
                <colgroup>
                  {COLUMNS.map((column) => (
                    <col key={column} />
                  ))}
                </colgroup>
                <thead>
                  <tr>
                    {COLUMNS.map((column) => (
                      <th key={column} scope="col">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {summary.items.map((row) => {
                    const cells = [
                      displayValue(row.project_no),
                      displayValue(row.name),
                      displayValue(row.model),
                      displayValue(row.status),
                      displayValue(row.current_stage),
                      displayValue(row.owner),
                      displayValue(row.plan_finish_date),
                      displayValue(row.actual_finish_date),
                      displayProgress(row.progress_pct),
                      displayValue(row.lagging_nodes),
                      displayValue(row.risk_note),
                      displayValue(row.next_follow_up),
                    ];
                    const stateClass = rowStateClass(row);
                    return (
                      <tr key={row.id} className={stateClass || undefined}>
                        {cells.map((text, index) => (
                          <td key={index} title={text !== '—' ? text : undefined}>
                            {text}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
