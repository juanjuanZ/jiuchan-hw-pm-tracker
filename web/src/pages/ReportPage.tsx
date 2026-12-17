import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ApiError, exportReport, getReportSummary } from '../api/client';
import type {
  ExportFormat,
  FilterParam,
  ProjectFilters,
  ProjectRow,
  ProjectStatus,
  ReportSummary,
} from '../api/types';
import { FilterRow, ProjectTable, hasActiveFilters, sanitizeFilters } from './ProjectListPage';
import './ReportPage.css';

const FILTER_LABELS: Record<FilterParam, string> = {
  running: '正在跑',
  lagging: '滞后',
  due_soon: '临期',
};

const STATUSES: ProjectStatus[] = ['进行中', '后续工作', '暂停中', '已完成', '停止'];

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

export function reportDateLabel(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `截至 ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function reportCountText(shown: number, active: boolean): string {
  return active ? `当前筛选 · ${shown} 行` : `全部项目 · ${shown} 行`;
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

export type ExportNotice = { kind: 'success' | 'error'; text: string };

export async function runReportExport(
  format: ExportFormat,
  filters: ProjectFilters,
  exportFn: typeof exportReport = exportReport,
  download: typeof triggerBlobDownload = triggerBlobDownload,
  now: Date = new Date(),
): Promise<ExportNotice> {
  try {
    const result = await exportFn(format, filters);
    download(result.blob, exportFilename(format, result.filename, now));
    return { kind: 'success', text: '已导出' };
  } catch (err) {
    return { kind: 'error', text: friendlyError(err, '导出失败，请重试') };
  }
}

export function exportMenuNavigation(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === 'ArrowDown') return (index + 1) % count;
  if (key === 'ArrowUp') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

export function nextExportMenuOpen(open: boolean, key: string): boolean {
  if (key === 'ArrowDown' || key === 'ArrowUp') return true;
  if (key === 'Escape') return false;
  return open;
}

export function ReportStatsStrip({ stats }: { stats: ReportSummary['stats'] }) {
  return (
    <div id="report-stats" className="stats-strip" aria-label="概况统计">
      <div className="stat">
        <span className="stat-k">项目总数</span>
        <span className="stat-v">{stats.total}</span>
      </div>
      <span className="stat-sep" aria-hidden="true" />
      {STATUSES.map((status) => (
        <div className="stat" key={status}>
          <span className="stat-k">{status}</span>
          <span className="stat-v">{statusCount(stats, status)}</span>
        </div>
      ))}
      <span className="stat-sep" aria-hidden="true" />
      <div className="stat">
        <span className="stat-k">在跑</span>
        <span className="stat-v">{stats.running}</span>
      </div>
      <div className="stat">
        <span className="stat-k">滞后</span>
        <span className={stats.lagging > 0 ? 'stat-v is-danger' : 'stat-v'}>{stats.lagging}</span>
      </div>
      <div className="stat">
        <span className="stat-k">7 天内到期</span>
        <span className={stats.due_soon > 0 ? 'stat-v is-warn' : 'stat-v'}>{stats.due_soon}</span>
      </div>
    </div>
  );
}

export function ReportEmptyState({ onClear }: { onClear: () => void }) {
  return (
    <div id="report-empty" className="state-box">
      <p className="state-title">当前筛选下没有项目</p>
      <button type="button" className="linkbtn" onClick={onClear}>
        清空筛选
      </button>
    </div>
  );
}

export default function ReportPage({ refreshKey = 0 }: { refreshKey?: number }) {
  const [filters, setFilters] = useState<ProjectFilters>({});
  const [reloadKey, setReloadKey] = useState(0);
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [notice, setNotice] = useState<ExportNotice | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const seqRef = useRef(0);
  const ddRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = [useRef<HTMLButtonElement>(null), useRef<HTMLButtonElement>(null)];
  const pendingFocus = useRef<'first' | 'last' | null>(null);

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
  }, [filters, reloadKey, refreshKey]);

  useEffect(() => {
    if (!menuOpen || !pendingFocus.current) return;
    const target = pendingFocus.current === 'first' ? itemRefs[0] : itemRefs[1];
    target.current?.focus();
    pendingFocus.current = null;
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleDocClick = (event: MouseEvent) => {
      if (ddRef.current && !ddRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleDocKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('click', handleDocClick);
    document.addEventListener('keydown', handleDocKey);
    return () => {
      document.removeEventListener('click', handleDocClick);
      document.removeEventListener('keydown', handleDocKey);
    };
  }, [menuOpen]);

  const updateFilters = (next: ProjectFilters) => {
    setFilters(sanitizeFilters(next));
    setNotice(null);
  };

  const handleExport = async (format: ExportFormat) => {
    if (exporting !== null) return;
    setMenuOpen(false);
    buttonRef.current?.focus();
    setExporting(format);
    setNotice(null);
    try {
      const result = await runReportExport(format, filters);
      setNotice(result);
    } finally {
      setExporting(null);
    }
  };

  const handleButtonKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!nextExportMenuOpen(menuOpen, event.key)) return;
    event.preventDefault();
    if (!menuOpen) {
      pendingFocus.current = 'first';
      setMenuOpen(true);
    } else {
      itemRefs[event.key === 'ArrowDown' ? 0 : 1].current?.focus();
    }
  };

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      setMenuOpen(false);
      return;
    }
    const activeIndex = itemRefs.findIndex((ref) => ref.current === document.activeElement);
    const next = exportMenuNavigation(event.key, activeIndex, itemRefs.length);
    if (next !== null) {
      event.preventDefault();
      itemRefs[next].current?.focus();
    }
  };

  const active = hasActiveFilters(filters);
  const shown = summary ? summary.items.length : 0;

  return (
    <section id="v-report" className="view" aria-label="汇报视图">
      <div className="page-head">
        <div className="ph-left">
          <h1 className="page-title">汇报视图</h1>
          <span className="page-sub">{reportDateLabel()}</span>
        </div>
        <div className="ph-right">
          <span
            className={notice ? `report-notice report-notice-${notice.kind}` : 'report-notice'}
            role="status"
            aria-live="polite"
          >
            {notice?.text ?? ''}
          </span>
          <div
            id="export-dd"
            className="dd"
            ref={ddRef}
            onBlur={(event) => {
              const next = event.relatedTarget as Node | null;
              if (!next || !event.currentTarget.contains(next)) setMenuOpen(false);
            }}
          >
            <button
              type="button"
              id="btn-export"
              ref={buttonRef}
              className="btn dd-btn"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls="export-menu"
              aria-busy={exporting !== null}
              disabled={exporting !== null}
              onClick={() => setMenuOpen((open) => !open)}
              onKeyDown={handleButtonKeyDown}
            >
              {exporting !== null ? '导出中…' : '导出'}
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            <div
              id="export-menu"
              className="dd-menu"
              role="menu"
              aria-labelledby="btn-export"
              hidden={!menuOpen}
              onKeyDown={handleMenuKeyDown}
            >
              <button
                type="button"
                ref={itemRefs[0]}
                className="dd-item"
                role="menuitem"
                disabled={exporting !== null}
                onClick={() => void handleExport('xlsx')}
              >
                导出 Excel
                <span className="dd-fmt">.xlsx</span>
              </button>
              <button
                type="button"
                ref={itemRefs[1]}
                className="dd-item"
                role="menuitem"
                disabled={exporting !== null}
                onClick={() => void handleExport('csv')}
              >
                导出 CSV
                <span className="dd-fmt">UTF-8 BOM</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {!loading && !loadError && summary && <ReportStatsStrip stats={summary.stats} />}

      <FilterRow
        id="report-filters"
        filters={filters}
        ariaLabel="汇报清单筛选"
        onChange={updateFilters}
      />

      <div className="list-head">
        <h2 className="sec-title">项目清单</h2>
        <span id="report-count" className="sec-sub">
          {reportCountText(shown, active)}
        </span>
        <span className="filter-count">当前筛选范围：{describeFilterScope(filters)}</span>
      </div>

      {loading ? (
        <div className="state-box" role="status">
          <p className="loading-text">加载中…</p>
          <div className="skel-row" />
          <div className="skel-row" />
          <div className="skel-row" />
        </div>
      ) : loadError ? (
        <div className="state-box err" role="alert">
          <p className="state-title">{loadError}</p>
          <button
            type="button"
            className="btn"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            重试
          </button>
        </div>
      ) : summary ? (
        shown === 0 ? (
          <ReportEmptyState onClear={() => updateFilters({})} />
        ) : (
          <ProjectTable id="report-table" rows={summary.items} ariaLabel="汇报清单" />
        )
      ) : null}
    </section>
  );
}
