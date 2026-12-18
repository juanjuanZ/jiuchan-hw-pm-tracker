import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';
import { exportReport, getHomeOverview, getReportSummary } from '../../api/client';
import type {
  ExportFormat,
  HomeCalendarDay,
  HomeCalendarItem,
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
import './HomePage.css';

const NODE_CLASS: Record<string, string> = {
  已完成: 'nd-done',
  进行中: 'nd-run',
  未开始: 'nd-idle',
  不适用: 'nd-na',
};

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const WEEK_HEADS = ['一', '二', '三', '四', '五', '六', '日'];
const DUE_VISIBLE_LIMIT = 8;

let rememberedCalYear: number | null = null;

export function homeKpiRate(rate: number | null): string {
  return rate === null ? '—' : `${rate}%`;
}

export function calendarHasData(calendar: Record<string, HomeCalendarDay>): boolean {
  return Object.values(calendar).some((day) => day.count > 0 || day.items.length > 0);
}

export type CalCell =
  | { blank: true }
  | {
      blank: false;
      iso: string;
      day: number;
      weekend: boolean;
      level: 0 | 1 | 2 | 3;
      today: boolean;
      overdue: boolean;
      label: string;
    };

export function calMonthCells(
  year: number,
  month: number,
  calendar: Record<string, HomeCalendarDay>,
  today: string,
): CalCell[] {
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const dim = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: CalCell[] = [];
  for (let i = 0; i < lead; i += 1) cells.push({ blank: true });
  for (let d = 1; d <= dim; d += 1) {
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const entry = calendar[iso];
    const cnt = entry?.count ?? 0;
    const overdue = (entry?.overdue ?? 0) > 0;
    const wd = (lead + d - 1) % 7;
    const level = cnt >= 6 ? 3 : cnt >= 3 ? 2 : cnt >= 1 ? 1 : 0;
    const label = `${month}月${d}日，${cnt ? `${cnt} 个到期节点` : '无到期节点'}${overdue ? '，有超期' : ''}`;
    cells.push({
      blank: false,
      iso,
      day: d,
      weekend: wd >= 5,
      level,
      today: iso === today,
      overdue,
      label,
    });
  }
  return cells;
}

export function calDayLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${m}月${d}日 ${WEEKDAYS[wd]}`;
}

export type CalPop = { iso: string } | null;
export type CalPopAction = 'escape' | 'outside' | 'year' | { day: string };

export function reduceCalPop(pop: CalPop, action: CalPopAction): CalPop {
  if (typeof action === 'string') return null;
  return pop?.iso === action.day ? null : { iso: action.day };
}

export function calPopPosition(
  card: { left: number; top: number },
  cell: { left: number; top: number; bottom: number; width: number },
  popW: number,
  popH: number,
  vw: number,
  vh: number,
): { left: number; top: number } {
  const left0 = cell.left - card.left + cell.width / 2 - popW / 2;
  const clamped = Math.min(Math.max(card.left + left0, 8), Math.max(8, vw - popW - 8));
  let top = cell.bottom - card.top + 6;
  if (card.top + top + popH > vh - 8 && cell.top - popH - 6 > 8) {
    top = cell.top - card.top - popH - 6;
  }
  return { left: Math.round(clamped - card.left), top: Math.round(top) };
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
        <div className="kpi-k">整体完成率</div>
        <div className="kpi-v" id="kpi-rate">
          {k ? homeKpiRate(k.completion_rate) : '—'}
        </div>
        <div className="kpi-s" id="kpi-rate-s">
          {k ? `已完成项目 ${k.done_projects}／在跑 ${k.running_projects}` : ''}
        </div>
      </div>
    </div>
  );
}

export type CalendarHeatProps = {
  year: number;
  today: string | null;
  calendar: Record<string, HomeCalendarDay>;
  scope: string;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  pop: CalPop;
  popItems: HomeCalendarItem[];
  popStyle: { left: number; top: number } | null;
  onDayClick: (iso: string, el: HTMLElement) => void;
  onOpenProject: (projectId: number) => void;
  cardRef?: RefObject<HTMLElement>;
  popRef?: RefObject<HTMLDivElement>;
};

export function CalendarHeat({
  year,
  today,
  calendar,
  scope,
  loading,
  error,
  onRetry,
  onPrev,
  onNext,
  onToday,
  pop,
  popItems,
  popStyle,
  onDayClick,
  onOpenProject,
  cardRef,
  popRef,
}: CalendarHeatProps) {
  const ready = !loading && !error && today !== null;
  const hasData = ready && calendarHasData(calendar);
  const popIso = pop?.iso ?? null;

  return (
    <section
      id="cal-card"
      className="hcard cal-card"
      aria-label="日历热力图"
      data-tour="home-calendar"
      ref={cardRef}
    >
      <div className="hcard-head">
        <h2 className="sec-title">日历热力图</h2>
        <span className="sec-sub" id="cal-scope">
          {scope}
        </span>
        <span className="hcard-act">
          <button type="button" id="cal-today" className="cal-today-btn" onClick={onToday}>
            今天
          </button>
          <span className="cal-nav">
            <button
              type="button"
              id="cal-prev"
              className="cal-navbtn"
              aria-label="上一年"
              onClick={onPrev}
            >
              ‹
            </button>
            <span className="cal-year" id="cal-year" aria-live="polite">
              {year}年
            </span>
            <button
              type="button"
              id="cal-next"
              className="cal-navbtn"
              aria-label="下一年"
              onClick={onNext}
            >
              ›
            </button>
          </span>
        </span>
      </div>
      <div id="cal-body">
        {loading || error ? (
          <CardState loading={loading} error={error} title="日历热力图加载失败" rows={3} onRetry={onRetry} />
        ) : !hasData ? (
          <div className="state-box hstate">
            <p className="state-title">当前没有在跑项目的到期节点</p>
          </div>
        ) : (
          <div className="cal-grid">
            {Array.from({ length: 12 }, (_, index) => {
              const month = index + 1;
              const cells = calMonthCells(year, month, calendar, today ?? '');
              return (
                <div key={month} className="cal-m" data-month={month}>
                  <div className="cal-m-k">{month}月</div>
                  <div className="cal-wk" aria-hidden="true">
                    {WEEK_HEADS.map((head) => (
                      <span key={head}>{head}</span>
                    ))}
                  </div>
                  <div className="cal-days">
                    {cells.map((cell, cellIndex) =>
                      cell.blank ? (
                        <span key={`blank-${cellIndex}`} className="cal-d is-blank" aria-hidden="true" />
                      ) : (
                        <button
                          key={cell.iso}
                          type="button"
                          className={[
                            'cal-d',
                            cell.weekend ? 'is-wk' : '',
                            cell.level > 0 ? `lv${cell.level}` : '',
                            cell.today ? 'is-today' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          data-day={cell.iso}
                          aria-label={cell.label}
                          aria-current={cell.today ? 'date' : undefined}
                          aria-expanded={popIso === cell.iso ? true : undefined}
                          onClick={(event) => onDayClick(cell.iso, event.currentTarget)}
                        >
                          {cell.day}
                          {cell.overdue && <i className="cal-dot" aria-hidden="true" />}
                        </button>
                      ),
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="cal-legend" id="cal-legend" aria-label="图例" hidden={!hasData}>
        <span className="lg">
          <i className="sw sw0" aria-hidden="true" />
          无到期
        </span>
        <span className="lg">
          <i className="sw sw1" aria-hidden="true" />
          1–2
        </span>
        <span className="lg">
          <i className="sw sw2" aria-hidden="true" />
          3–5
        </span>
        <span className="lg">
          <i className="sw sw3" aria-hidden="true" />
          6+
        </span>
        <span className="lg">
          <i className="sw swdot" aria-hidden="true" />
          有超期
        </span>
        <span className="lg">
          <i className="sw swwk" aria-hidden="true" />
          周末
        </span>
      </div>
      <div
        id="cal-pop"
        className="cal-pop"
        role="dialog"
        aria-label="当天到期节点"
        hidden={!popIso}
        style={popStyle ?? undefined}
        ref={popRef}
      >
        {popIso &&
          (popItems.length === 0 ? (
            <>
              <div className="cal-pop-head">
                <span className="cal-pop-day">{calDayLabel(popIso)}</span>
              </div>
              <div className="cal-pop-empty">当天没有到期节点</div>
            </>
          ) : (
            <>
              <div className="cal-pop-head">
                <span className="cal-pop-day">{calDayLabel(popIso)}</span>
                <span className="cal-pop-cnt">{popItems.length} 个到期节点</span>
              </div>
              <ul className="cal-pop-list">
                {popItems.map((item) => (
                  <li key={`${item.project_id}-${item.node_no}`}>
                    <button
                      type="button"
                      className="cal-pop-row"
                      data-open={item.project_id}
                      onClick={() => onOpenProject(item.project_id)}
                    >
                      <span className="cpr-1">
                        <span className="cpr-proj">{item.project_name}</span>
                        <span className={`nbadge ${NODE_CLASS[item.status] ?? 'nd-idle'}`}>
                          {item.status}
                        </span>
                      </span>
                      <span className="cpr-2">
                        <span className="cpr-node">
                          #{item.node_no} {item.node_name}
                        </span>
                        <span className="cpr-owner">{item.node_owner || '—'}</span>
                        {item.overdue_days > 0 && (
                          <span className="cpr-late">逾期 {item.overdue_days} 天</span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ))}
      </div>
    </section>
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
                    #{item.node_no} {item.node_name} · {item.node_owner || '—'}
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
                    <span className="pr-owner">{project.owner || '—'}</span>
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
  onOpenProject: (projectId: number) => void;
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
  onOpenProject: (projectId: number) => void;
  onViewAll: () => void;
  refreshKey?: number;
}) {
  const [overview, setOverview] = useState<HomeOverview | null>(null);
  const [ovLoading, setOvLoading] = useState(true);
  const [ovError, setOvError] = useState(false);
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

  const [calYear, setCalYear] = useState<number>(
    () => rememberedCalYear ?? new Date().getFullYear(),
  );
  const yearTouched = useRef(rememberedCalYear !== null);
  const [pop, setPop] = useState<CalPop>(null);
  const [popStyle, setPopStyle] = useState<{ left: number; top: number } | null>(null);
  const popCellRef = useRef<HTMLElement | null>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const [dueExpanded, setDueExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setOvLoading(true);
    setOvError(false);
    setOverview(null);
    setPop(null);
    popCellRef.current = null;
    setPopStyle(null);
    getHomeOverview()
      .then((data) => {
        if (cancelled) return;
        setOverview(data);
        setOvLoading(false);
        if (!yearTouched.current) setCalYear(Number(data.today.slice(0, 4)));
      })
      .catch(() => {
        if (cancelled) return;
        setOvError(true);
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

  const closePop = () => {
    setPop(null);
    popCellRef.current = null;
    setPopStyle(null);
  };

  useEffect(() => {
    if (!pop || !popRef.current || !popCellRef.current || !cardRef.current) return;
    const cardRect = cardRef.current.getBoundingClientRect();
    const cellRect = popCellRef.current.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    setPopStyle(
      calPopPosition(
        cardRect,
        cellRect,
        popRef.current.offsetWidth,
        popRef.current.offsetHeight,
        vw,
        window.innerHeight,
      ),
    );
  }, [pop]);

  useEffect(() => {
    if (!pop) return;
    const handleClick = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popRef.current?.contains(target)) return;
      const el = target as Element;
      if (typeof el.closest === 'function' && el.closest('.cal-d')) return;
      closePop();
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closePop();
    };
    document.addEventListener('click', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('click', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [pop]);

  const applyYear = (year: number) => {
    rememberedCalYear = year;
    yearTouched.current = true;
    setCalYear(year);
    closePop();
  };

  const handleDayClick = (iso: string, el: HTMLElement) => {
    const next = reduceCalPop(pop, { day: iso });
    if (next) {
      popCellRef.current = el;
      setPopStyle(null);
    } else {
      popCellRef.current = null;
      setPopStyle(null);
    }
    setPop(next);
  };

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
  const popItems = pop && overview ? overview.calendar[pop.iso]?.items ?? [] : [];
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

        <CalendarHeat
          year={calYear}
          today={today}
          calendar={overview?.calendar ?? {}}
          scope={
            overview
              ? `在跑 ${overview.kpis.running_projects} 个项目 · 节点计划完成日`
              : ''
          }
          loading={ovLoading}
          error={ovError}
          onRetry={retryOverview}
          onPrev={() => applyYear(calYear - 1)}
          onNext={() => applyYear(calYear + 1)}
          onToday={() => applyYear(today ? Number(today.slice(0, 4)) : new Date().getFullYear())}
          pop={pop}
          popItems={popItems}
          popStyle={popStyle}
          onDayClick={handleDayClick}
          onOpenProject={onOpenProject}
          cardRef={cardRef}
          popRef={popRef}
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
          onOpenProject={onOpenProject}
        />
      </div>
    </section>
  );
}
