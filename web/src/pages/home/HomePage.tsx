import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ApiError, exportReport, getHomeOverview, getReportSummary } from '../../api/client';
import type {
  ExportFormat,
  HomeKpis as HomeKpisData,
  HomeOverview,
  HomeProjectProgress,
  HomeWeekDueItem,
  ProjectFilters,
  ReportSummary,
} from '../../api/types';
import { FilterRow, ProjectTable, hasActiveFilters, sanitizeFilters } from '../ProjectListPage';
import {
  ReportEmptyState,
  exportMenuNavigation,
  friendlyError,
  nextExportMenuOpen,
  reportCountText,
  runReportExport,
  type ExportNotice,
} from '../ReportPage';
import SuccessTick from '../../components/SuccessTick';
import { TOAST_MS } from '../../components/Toast';
import Heatmap from './Heatmap';
import { formatOwnerDisplay } from '../../ownerDisplay';
import './HomePage.css';

const NODE_CLASS: Record<string, string> = {
  已完成: 'nd-done',
  进行中: 'nd-run',
  未开始: 'nd-idle',
  不适用: 'nd-na',
};

const DUE_VISIBLE_LIMIT = 8;

export function homeKpiRate(rate: number | null): string {
  return rate === null ? '—' : `${rate}%`;
}

export function visibleWeekDue(items: HomeWeekDueItem[], expanded: boolean): HomeWeekDueItem[] {
  return expanded ? items : items.slice(0, DUE_VISIBLE_LIMIT);
}

function CardState({
  loading,
  error,
  title,
  rows,
  onRetry,
}: {
  loading: boolean;
  error: boolean;
  title: string;
  rows: number;
  onRetry: () => void;
}) {
  if (loading) {
    return (
      <div className="state-box hstate">
        <div className="loading-text">加载中…</div>
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="skel-row" />
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <div className="state-box err hstate">
        <p className="state-title">{title}</p>
        <button type="button" className="linkbtn" onClick={onRetry}>
          重试
        </button>
      </div>
    );
  }
  return null;
}

export function HomeKpis({
  kpis,
  loaded,
}: {
  kpis: HomeKpisData | null;
  loaded: boolean;
}) {
  const k = loaded ? kpis : null;
  return (
    <div id="home-kpis" className="home-kpis" aria-label="概况指标" data-tour="home-kpis">
      <div className="kpi">
        <div className="kpi-k">在跑项目</div>
        <div className="kpi-v" id="kpi-run">
          {k ? k.running_projects : '—'}
        </div>
        <div className="kpi-s" id="kpi-run-s">
          {k ? `其中滞后 ${k.lagging_projects}` : ''}
        </div>
      </div>
      <div className="kpi">
        <div className="kpi-k">7 天内到期节点</div>
        <div className="kpi-v" id="kpi-due">
          {k ? k.due_soon_nodes : '—'}
        </div>
        <div className="kpi-s" id="kpi-due-s">
          {k ? (
            k.overdue_nodes > 0 ? (
              <>
                另有已逾期 <span className="k-danger">{k.overdue_nodes}</span> 个
              </>
            ) : (
              `另有已逾期 ${k.overdue_nodes} 个`
            )
          ) : (
            ''
          )}
        </div>
      </div>
      <div className="kpi">
        <div className="kpi-k">需关注项目</div>
        <div className="kpi-v" id="kpi-focus">
          {k ? k.focus_projects : '—'}
        </div>
        <div className="kpi-s" id="kpi-focus-s">
          {k ? `其中滞后 ${k.focus_lagging}・有超期 ${k.focus_overdue}` : ''}
        </div>
      </div>
      <div className="kpi">
        <div className="kpi-k">
          节点平均进度
          <span className="kpi-s">按节点进度%平均</span>
        </div>
        <div className="kpi-v" id="kpi-rate">
          {k ? homeKpiRate(k.completion_rate) : '—'}
        </div>
        <div className="kpi-s" id="kpi-rate-s">
          {k ? `项目完成 ${k.done_projects}/${k.total_projects}` : ''}
        </div>
      </div>
    </div>
  );
}

export type WeekDueProps = {
  items: HomeWeekDueItem[];
  expanded: boolean;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onToggle: () => void;
  onOpenProject: (projectId: number) => void;
};

export function WeekDue({
  items,
  expanded,
  loading,
  error,
  onRetry,
  onToggle,
  onOpenProject,
}: WeekDueProps) {
  const ready = !loading && !error;
  const visible = visibleWeekDue(items, expanded);
  return (
    <section id="due-card" className="hcard" aria-label="本周要交">
      <div className="hcard-head">
        <h2 className="sec-title">本周要交</h2>
        <span className="sec-sub" id="due-sub">
          {ready && items.length > 0 ? `共 ${items.length} 条` : ''}
        </span>
        <span className="hcard-act">
          <button
            type="button"
            id="due-all"
            className="link-btn"
            hidden={!(ready && items.length > DUE_VISIBLE_LIMIT)}
            onClick={onToggle}
          >
            {expanded ? '收起' : '查看全部'}
          </button>
        </span>
      </div>
      <div id="due-body">
        {loading || error ? (
          <CardState loading={loading} error={error} title="本周要交加载失败" rows={2} onRetry={onRetry} />
        ) : items.length === 0 ? (
          <div className="hcard-empty">本周没有要交的节点</div>
        ) : (
          <div className="due-list">
            {visible.map((item) => (
              <button
                key={`${item.project_id}-${item.node_no}`}
                type="button"
                className="due-row"
                data-open={item.project_id}
                onClick={() => onOpenProject(item.project_id)}
              >
                <span className="dr-1">
                  <span className="dr-proj">{item.project_name}</span>
                  {item.overdue_days > 0 && (
                    <span className="dr-late">逾期 {item.overdue_days} 天</span>
                  )}
                </span>
                <span className="dr-2">
                  <span className="dr-node">
                    #{item.node_no} {item.node_name} · {formatOwnerDisplay(item.node_owner, item.node_owner_role)}
                  </span>
                  <span className={`dr-date${item.overdue_days > 0 ? ' is-late' : ''}`}>
                    {item.plan_date}
                  </span>
                  <span className={`nbadge ${NODE_CLASS[item.status] ?? 'nd-idle'}`}>
                    {item.status}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export type ProjectProgressProps = {
  projects: HomeProjectProgress[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onViewAll: () => void;
  onOpenProject: (projectId: number) => void;
};

export function ProjectProgress({
  projects,
  loading,
  error,
  onRetry,
  onViewAll,
  onOpenProject,
}: ProjectProgressProps) {
  const ready = !loading && !error;
  return (
    <section id="prog-card" className="hcard" aria-label="项目进度">
      <div className="hcard-head">
        <h2 className="sec-title">项目进度</h2>
        <span className="sec-sub" id="prog-sub">
          {ready && projects.length > 0 ? `在跑 ${projects.length} 个项目` : ''}
        </span>
        <span className="hcard-act">
          <button
            type="button"
            id="prog-all"
            className="link-btn"
            hidden={!(ready && projects.length > 0)}
            onClick={onViewAll}
          >
            查看全部
          </button>
        </span>
      </div>
      <div id="prog-body">
        {loading || error ? (
          <CardState loading={loading} error={error} title="项目进度加载失败" rows={2} onRetry={onRetry} />
        ) : projects.length === 0 ? (
          <div className="hcard-empty">当前没有在跑的项目</div>
        ) : (
          <div className="prog-list">
            {projects.map((project) => {
              const pct = project.progress_pct;
              const next = project.next_node;
              return (
                <button
                  key={project.project_id}
                  type="button"
                  className="prog-row"
                  data-open={project.project_id}
                  onClick={() => onOpenProject(project.project_id)}
                >
                  <span className="pr-1">
                    <span className="pr-name">{project.project_name}</span>
                    <span className={`tag ${project.risk ? 'tag-risk' : 'tag-ok'}`}>
                      {project.risk ? '有风险' : '正常'}
                    </span>
                    <span className="pr-pct">{pct === null ? '—' : `${pct}%`}</span>
                  </span>
                  <span className="pr-bar" aria-hidden="true">
                    <i style={{ width: `${pct ?? 0}%` }} />
                  </span>
                  <span className="pr-2">
                    <span className="pr-owner">{formatOwnerDisplay(project.owner, project.owner_role)}</span>
                    {next ? (
                      <>
                        <span className="pr-next">
                          #{next.node_no} {next.node_name}
                        </span>
                        <span className={`pr-date${next.overdue ? ' is-late' : ''}`}>
                          {next.plan_date}
                        </span>
                      </>
                    ) : (
                      <span className="pr-next">—</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

export type HomeListViewProps = {
  filters: ProjectFilters;
  summary: ReportSummary | null;
  loading: boolean;
  error: string | null;
  onFiltersChange: (next: ProjectFilters) => void;
  onClear: () => void;
  onRetry: () => void;
  onOpenProject: (projectId: number, lagOnly?: boolean) => void;
};

export function HomeListView({
  filters,
  summary,
  loading,
  error,
  onFiltersChange,
  onClear,
  onRetry,
  onOpenProject,
}: HomeListViewProps) {
  const active = hasActiveFilters(filters);
  const shown = summary ? summary.items.length : 0;
  return (
    <>
      <FilterRow
        id="report-filters"
        filters={filters}
        ariaLabel="首页清单筛选"
        onChange={onFiltersChange}
      />
      <div className="list-head">
        <h2 className="sec-title">项目清单</h2>
        <span id="report-count" className="sec-sub">
          {reportCountText(shown, active)}
        </span>
      </div>
      {loading ? (
        <div className="state-box" role="status">
          <p className="loading-text">加载中…</p>
          <div className="skel-row" />
          <div className="skel-row" />
          <div className="skel-row" />
        </div>
      ) : error ? (
        <div className="state-box err" role="alert">
          <p className="state-title">{error}</p>
          <button type="button" className="btn" onClick={onRetry}>
            重试
          </button>
        </div>
      ) : summary ? (
        shown === 0 ? (
          <ReportEmptyState onClear={onClear} />
        ) : (
          <ProjectTable
            wrapId="report-wrap"
            id="report-table"
            rows={summary.items}
            ariaLabel="首页项目清单"
            onOpenProject={onOpenProject}
          />
        )
      ) : null}
    </>
  );
}

export default function HomePage({
  onOpenProject,
  onViewAll,
  refreshKey = 0,
}: {
  onOpenProject: (projectId: number, nodeNo?: number, lagOnly?: boolean) => void;
  onViewAll: () => void;
  refreshKey?: number;
}) {
  const [overview, setOverview] = useState<HomeOverview | null>(null);
  const [ovLoading, setOvLoading] = useState(true);
  const [ovError, setOvError] = useState(false);
  const [ovForbidden, setOvForbidden] = useState(false);
  const [ovReloadKey, setOvReloadKey] = useState(0);

  const [filters, setFilters] = useState<ProjectFilters>({});
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [sumLoading, setSumLoading] = useState(true);
  const [sumError, setSumError] = useState<string | null>(null);
  const [sumReloadKey, setSumReloadKey] = useState(0);
  const sumSeqRef = useRef(0);

  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [notice, setNotice] = useState<ExportNotice | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const ddRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = [useRef<HTMLButtonElement>(null), useRef<HTMLButtonElement>(null)];
  const pendingFocus = useRef<'first' | 'last' | null>(null);

  const [dueExpanded, setDueExpanded] = useState(false);

  useEffect(() => {
    if (notice?.kind !== 'success') return;
    const timer = window.setTimeout(() => setNotice(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    let cancelled = false;
    setOvLoading(true);
    setOvError(false);
    setOvForbidden(false);
    setOverview(null);
    getHomeOverview()
      .then((data) => {
        if (cancelled) return;
        setOverview(data);
        setOvLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 403) setOvForbidden(true);
        else setOvError(true);
        setOvLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ovReloadKey, refreshKey]);

  useEffect(() => {
    const seq = ++sumSeqRef.current;
    setSumLoading(true);
    setSumError(null);
    setSummary(null);
    getReportSummary(filters)
      .then((data) => {
        if (seq !== sumSeqRef.current) return;
        setSummary(data);
        setSumLoading(false);
      })
      .catch((err: unknown) => {
        if (seq !== sumSeqRef.current) return;
        setSumError(friendlyError(err, '加载失败，请重试'));
        setSumLoading(false);
      });
    return () => {
      if (seq === sumSeqRef.current) sumSeqRef.current += 1;
    };
  }, [filters, sumReloadKey, refreshKey]);

  useEffect(() => {
    if (!menuOpen || !pendingFocus.current) return;
    const target = pendingFocus.current === 'first' ? itemRefs[0] : itemRefs[1];
    target.current?.focus();
    pendingFocus.current = null;
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleDocClick = (event: MouseEvent) => {
      if (ddRef.current && !ddRef.current.contains(event.target as Node)) setMenuOpen(false);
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

  const today = overview?.today ?? null;
  const retryOverview = () => setOvReloadKey((key) => key + 1);

  return (
    <section id="v-home" className="view" aria-label="首页">
      <div className="home-wrap">
        <div className="page-head">
          <div className="ph-left">
            <h1 className="page-title">首页</h1>
          </div>
          <div className="ph-right">
            <span
              className={notice ? `report-notice report-notice-${notice.kind}` : 'report-notice'}
              role="status"
              aria-live="polite"
            >
              {notice?.kind === 'success' && <SuccessTick />}
              {notice?.text ?? ''}
            </span>
            <div
              id="export-dd"
              className="dd"
              data-tour="export-area"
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

        <div data-tour="home-overview">
        <HomeKpis kpis={overview?.kpis ?? null} loaded={overview !== null} />

        <Heatmap
          today={today}
          calendar={overview?.calendar ?? {}}
          overdueHistory={overview?.overdue_history ?? {}}
          runningProjects={overview?.kpis.running_projects ?? 0}
          loading={ovLoading}
          error={ovError}
          forbidden={ovForbidden}
          onRetry={retryOverview}
          onOpenProject={onOpenProject}
        />

        <div className="home-cols" data-tour="home-cols">
          <WeekDue
            items={overview?.week_due ?? []}
            expanded={dueExpanded}
            loading={ovLoading}
            error={ovError}
            onRetry={retryOverview}
            onToggle={() => setDueExpanded((value) => !value)}
            onOpenProject={onOpenProject}
          />
          <ProjectProgress
            projects={overview?.projects ?? []}
            loading={ovLoading}
            error={ovError}
            onRetry={retryOverview}
            onViewAll={onViewAll}
            onOpenProject={onOpenProject}
          />
        </div>
        </div>

        <HomeListView
          filters={filters}
          summary={summary}
          loading={sumLoading}
          error={sumError}
          onFiltersChange={updateFilters}
          onClear={() => updateFilters({})}
          onRetry={() => setSumReloadKey((key) => key + 1)}
          onOpenProject={(projectId, lagOnly) =>
            onOpenProject(projectId, undefined, lagOnly)
          }
        />
      </div>
    </section>
  );
}
