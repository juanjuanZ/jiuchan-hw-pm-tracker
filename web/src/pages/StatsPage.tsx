import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { getOverdueHistory, getProject, listProjects, logOperationExport } from '../api/client';
import type { NodeStatus, OverdueHistoryResponse, ProjectRow } from '../api/types';
import { stageLabel, statusLabel } from '../api/types';
import Collapse from '../components/Collapse';
import PeriodPicker from '../components/PeriodPicker';
import Select from '../components/Select';
import { formatProgress, STATUS_BADGE_CLASS } from './ProjectListPage';
import './StatsPage.css';
import {
  CLEARED_STATS_FILTERS,
  CURRENT_STAGES,
  DEFAULT_STATS_FILTERS,
  OVERDUE_HISTORY_CAVEAT,
  PROJECT_STATUSES,
  RISK_SORTS,
  RISK_SORT_LABELS,
  STATS_CAVEAT,
  STATS_RANGES,
  STATS_RANGE_LABELS,
  TREND_SERIES,
  type HumanMetric,
  type HumanPersonRow,
  type HumanRoleRow,
  type NodeDetail,
  type ProjectDrillKind,
  type RiskSort,
  type StatsFilters,
  type StatsProject,
  type TrendMode,
  type TrendPoint,
  type TrendSpan,
  compareNodeDetail,
  computeDueSoonNodes,
  computeHumanByPerson,
  computeHumanByRole,
  computeLaggingProjects,
  computeOverdueNodes,
  computeProjectProgress,
  computeTrend,
  diffLabel,
  drillProjects,
  filteredProjects,
  hasActiveStatsFilters,
  metricNodes,
  nextDueText,
  ownerLabel,
  ownerOptions,
  pickProjects,
  projectOptions,
  projectRole,
  rangeBounds,
  roleOptions,
  statsErrorMessage,
  statsRangeLabel,
  todayShanghai,
  trendMax,
} from './stats/logic';
import {
  dueSoonTable,
  exportTableFile,
  laggingTable,
  overdueTable,
  personTable,
  projectTable,
  roleTable,
  trendTable,
  type ExportFileFormat,
  type TableData,
} from './stats/export';

export async function loadStatsData(
  list: typeof listProjects = listProjects,
  get: typeof getProject = getProject,
): Promise<StatsProject[]> {
  const result = await list({});
  return Promise.all(
    result.items.map(async (row) => {
      const detail = await get(row.id);
      return { row, nodes: detail.nodes };
    }),
  );
}

export async function loadStatsPageData(
  list: typeof listProjects = listProjects,
  get: typeof getProject = getProject,
  history: () => Promise<OverdueHistoryResponse> = getOverdueHistory,
): Promise<{ rows: StatsProject[]; overdueHistory: OverdueHistoryResponse }> {
  const [rows, overdueHistory] = await Promise.all([loadStatsData(list, get), history()]);
  return { rows, overdueHistory };
}

const NODE_BADGE_CLASS: Record<NodeStatus, string> = {
  未开始: 'st-follow',
  进行中: 'st-run',
  已完成: 'st-done',
  不适用: 'st-stop',
};

function rowKeyHandler(fn: () => void) {
  return (event: KeyboardEvent<HTMLTableRowElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    fn();
  };
}

function ExportButtons({
  label,
  onCsv,
  onXlsx,
}: {
  label: string;
  onCsv: () => void;
  onXlsx: () => void;
}) {
  return (
    <div className="stats-actions">
      <button
        type="button"
        className="btn stats-export"
        aria-label={`导出${label} CSV`}
        onClick={onCsv}
      >
        导出 CSV
      </button>
      <button
        type="button"
        className="btn stats-export"
        aria-label={`导出${label} Excel`}
        onClick={onXlsx}
      >
        导出 Excel
      </button>
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  onClick,
  ariaLabel,
}: {
  label: string;
  value: string | number;
  sub?: string;
  onClick?: () => void;
  ariaLabel?: string;
}) {
  return (
    <div className="stats-kpi">
      <span className="stats-kpi-k">{label}</span>
      {onClick ? (
        <button
          type="button"
          className="stats-kpi-v stats-link"
          aria-label={ariaLabel ?? `查看${label}明细`}
          onClick={onClick}
        >
          {value}
        </button>
      ) : (
        <span className="stats-kpi-v">{value}</span>
      )}
      {sub && <span className="stats-kpi-sub">{sub}</span>}
    </div>
  );
}

function NumLink({
  label,
  value,
  onClick,
}: {
  label: string;
  value: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="stats-link"
      aria-label={`查看 ${label} 明细`}
      onClick={onClick}
    >
      {value}
    </button>
  );
}

function riskNodeLabel(n: NodeDetail): string {
  return `#${n.nodeNo} ${n.nodeName} · ${n.phase} · ${n.ownerRole || '—'}`;
}

function overdueText(n: NodeDetail): string {
  return n.overdueDays > 0 ? `${n.overdueDays} 天` : '—';
}

function NodesTable({ nodes }: { nodes: NodeDetail[] }) {
  if (nodes.length === 0) return <p className="stats-empty">暂无数据</p>;
  return (
    <div className="stats-table-wrap">
      <table className="stats-table stats-drill-table">
        <thead>
          <tr>
            <th>项目</th>
            <th>节点</th>
            <th>负责人·岗位</th>
            <th>状态</th>
            <th>计划完成日</th>
            <th className="num">逾期天数</th>
          </tr>
        </thead>
        <tbody>
          {nodes.map((n) => (
            <tr key={`${n.projectId}-${n.nodeNo}`}>
              <td>
                <span className="stats-code">{n.projectNo}</span> {n.projectName}
              </td>
              <td>{riskNodeLabel(n)}</td>
              <td>{n.owner}</td>
              <td>
                <span className={`badge ${NODE_BADGE_CLASS[n.status]}`}>{n.status}</span>
              </td>
              <td>{n.planDate || '—'}</td>
              <td className="num">{overdueText(n)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProjectsTable({
  rows,
  onOpenProject,
}: {
  rows: ProjectRow[];
  onOpenProject?: (id: number) => void;
}) {
  if (rows.length === 0) return <p className="stats-empty">暂无数据</p>;
  return (
    <div className="stats-table-wrap">
      <table className="stats-table stats-drill-table">
        <thead>
          <tr>
            <th>编号</th>
            <th>名称</th>
            <th>型号</th>
            <th>状态</th>
            <th>当前阶段</th>
            <th>负责人·岗位</th>
            <th className="num">完成率</th>
            <th>计划完成日</th>
            <th>实际完成日</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.id}
              className={onOpenProject ? 'row' : undefined}
              tabIndex={onOpenProject ? 0 : undefined}
              aria-label={
                onOpenProject ? `打开项目 ${r.project_no} ${r.name}` : undefined
              }
              onClick={onOpenProject ? () => onOpenProject(r.id) : undefined}
              onKeyDown={
                onOpenProject ? rowKeyHandler(() => onOpenProject(r.id)) : undefined
              }
            >
              <td className="stats-code">{r.project_no}</td>
              <td>{r.name}</td>
              <td>{r.model || '—'}</td>
              <td>
                <span className={`badge ${STATUS_BADGE_CLASS[r.status]}`}>{statusLabel(r.status)}</span>
              </td>
              <td>
                <span
                  className={`stage-tag${r.current_stage === '全部阶段完成' ? ' is-done' : ''}`}
                >
                  {stageLabel(r.current_stage)}
                </span>
              </td>
              <td>{ownerLabel(r.owner, projectRole(r))}</td>
              <td className="num c-progress">{formatProgress(r.progress_pct)}</td>
              <td>{r.plan_finish_date || '—'}</td>
              <td>{r.actual_finish_date || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export type StatsDrillState =
  | { kind: 'projects'; title: string; rows: ProjectRow[] }
  | { kind: 'nodes'; title: string; nodes: NodeDetail[] };

export function DrillDialog({
  drill,
  onClose,
  onOpenProject,
}: {
  drill: StatsDrillState;
  onClose: () => void;
  onOpenProject?: (id: number) => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="dialog stats-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="stats-drill-title"
      >
        <div className="dlg-hd">
          <h2 id="stats-drill-title">{drill.title}</h2>
          <button
            ref={closeRef}
            type="button"
            className="icon-btn"
            aria-label="关闭"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="dlg-bd">
          {drill.kind === 'projects' ? (
            <ProjectsTable
              rows={drill.rows}
              onOpenProject={
                onOpenProject
                  ? (id) => {
                      onClose();
                      onOpenProject(id);
                    }
                  : undefined
              }
            />
          ) : (
            <NodesTable nodes={drill.nodes} />
          )}
        </div>
        <div className="dlg-ft">
          <button type="button" className="btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

export function TrendChart({ points }: { points: TrendPoint[] }) {
  const W = 640;
  const H = 180;
  const padL = 30;
  const padR = 12;
  const padT = 16;
  const padB = 32;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const max = trendMax(points);
  const groupW = plotW / Math.max(1, points.length);
  const barW = Math.min(10, Math.max(2, (groupW - 10) / TREND_SERIES.length));
  const gap = 2;
  const clusterW = barW * TREND_SERIES.length + gap * (TREND_SERIES.length - 1);
  return (
    <div className="stats-chart-wrap">
      <div className="stats-legend">
        {TREND_SERIES.map((s) => (
          <span className="stats-legend-i" key={s.key}>
            <i className={`stats-swatch ${s.className}`} />
            {s.label}
          </span>
        ))}
      </div>
      <svg
        className="stats-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="趋势柱状图"
        preserveAspectRatio="xMidYMid meet"
      >
        <line
          x1={padL}
          y1={padT + plotH}
          x2={W - padR}
          y2={padT + plotH}
          className="stats-axis"
        />
        <text x={4} y={padT + 8} className="stats-axis-label">
          {max}
        </text>
        {points.map((p, i) => {
          const center = padL + i * groupW + groupW / 2;
          const left = center - clusterW / 2;
          return (
            <g key={p.key}>
              {TREND_SERIES.map((s, j) => {
                const value = p[s.key];
                const h = value > 0 ? Math.max(1, (value / max) * plotH) : 0;
                const x = left + j * (barW + gap);
                return (
                  <rect
                    key={s.key}
                    x={x}
                    y={padT + plotH - h}
                    width={barW}
                    height={h}
                    className={`stats-bar-rect ${s.className}`}
                  >
                    <title>{`${p.label} ${s.label}：${value}`}</title>
                  </rect>
                );
              })}
              <text
                x={center}
                y={H - 12}
                textAnchor="middle"
                className="stats-axis-label"
              >
                {p.label.replace(/^\d{4} 年 /, '')}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

type HumanView = 'person' | 'role';

export type StatsContentProps = {
  data: StatsProject[];
  today?: string;
  initialFilters?: StatsFilters;
  initialHumanView?: HumanView;
  initialRiskSort?: RiskSort;
  initialTrendMode?: TrendMode;
  initialTrendSpan?: TrendSpan;
  initialDrill?: StatsDrillState | null;
  overdueHistory?: OverdueHistoryResponse;
  onOpenProject?: (projectId: number) => void;
};

export function statsExportSummary(
  filters: StatsFilters,
  projectOpts: { id: number; label: string }[] = [],
): string {
  const parts: string[] = [];
  if (filters.range !== 'all') {
    parts.push(statsRangeLabel(filters.range, filters.customStart, filters.customEnd));
  }
  if (filters.projectId != null) {
    const project = projectOpts.find((item) => item.id === filters.projectId);
    parts.push(`项目：${project?.label ?? filters.projectId}`);
  }
  if (filters.owner) parts.push(`负责人：${filters.owner}`);
  if (filters.role) parts.push(`岗位：${filters.role}`);
  if (filters.status) parts.push(`状态：${filters.status}`);
  return parts.length ? parts.join('；') : '全部';
}

export function statsExportDetail(
  filters: StatsFilters,
  projectOpts: { id: number; label: string }[],
  rowCount: number,
  format: ExportFileFormat,
): string {
  return `筛选：${statsExportSummary(filters, projectOpts)}；行数：${rowCount}；格式：${format}`;
}

export function StatsContent({
  data,
  today = todayShanghai(),
  initialFilters,
  initialHumanView = 'person',
  initialRiskSort = 'overdue',
  initialTrendMode = 'month',
  initialTrendSpan = 6,
  initialDrill = null,
  overdueHistory = { items: [], complete_since: '', caveat: OVERDUE_HISTORY_CAVEAT },
  onOpenProject,
}: StatsContentProps) {
  const [filters, setFilters] = useState<StatsFilters>(() => ({
    ...(initialFilters ?? DEFAULT_STATS_FILTERS),
  }));
  const [humanView, setHumanView] = useState<HumanView>(initialHumanView);
  const [riskSort, setRiskSort] = useState<RiskSort>(initialRiskSort);
  const [trendMode, setTrendMode] = useState<TrendMode>(initialTrendMode);
  const [trendSpan, setTrendSpan] = useState<TrendSpan>(initialTrendSpan);
  const [drill, setDrill] = useState<StatsDrillState | null>(initialDrill);
  const [closedBlocks, setClosedBlocks] = useState<Set<string>>(() => new Set());

  const matched = filteredProjects(data, filters);
  const progress = computeProjectProgress(data, filters, today);
  const persons = computeHumanByPerson(data, filters, today);
  const roles = computeHumanByRole(data, filters, today);
  const overdue = computeOverdueNodes(data, filters, today, riskSort);
  const dueSoon = computeDueSoonNodes(data, filters, today);
  const lagging = computeLaggingProjects(data, filters, today);
  const trend = computeTrend(data, filters, today, trendMode, trendSpan, overdueHistory.items);
  const ownerOpts = ownerOptions(data);
  const roleOpts = roleOptions(data);
  const projectOpts = projectOptions(data);

  function changeFilter(patch: Partial<StatsFilters>) {
    setFilters((prev) => ({ ...prev, ...patch }));
    setDrill(null);
  }

  function clearFilters() {
    setFilters({ ...CLEARED_STATS_FILTERS });
    setDrill(null);
  }

  function toggleBlock(key: string) {
    setClosedBlocks((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function exportBlock(
    label: string,
    sheetName: string,
    table: TableData,
    format: ExportFileFormat,
  ) {
    exportTableFile(table, sheetName, label, format, today);
    void logOperationExport({
      target_name: label,
      detail: statsExportDetail(filters, projectOpts, table.rows.length, format),
    }).catch(() => {});
  }

  function exportButtons(
    label: string,
    sheetName: string,
    build: () => TableData,
  ) {
    return (
      <ExportButtons
        label={label}
        onCsv={() => exportBlock(label, sheetName, build(), 'csv')}
        onXlsx={() => exportBlock(label, sheetName, build(), 'xlsx')}
      />
    );
  }

  function openProjectDrill(title: string, kind: ProjectDrillKind) {
    setDrill({
      kind: 'projects',
      title,
      rows: drillProjects(data, filters, kind, today),
    });
  }

  function openProjectRows(title: string, rows: ProjectRow[]) {
    setDrill({ kind: 'projects', title, rows });
  }

  function openNodes(title: string, nodes: NodeDetail[]) {
    setDrill({ kind: 'nodes', title, nodes: [...nodes].sort(compareNodeDetail) });
  }

  function personDrill(title: string, row: HumanPersonRow, metric: HumanMetric) {
    const key = metric === 'nodes' ? 'all' : metric;
    openNodes(`负责人 · ${row.name} · ${title}`, metricNodes(row.nodes, key));
  }

  function roleDrill(
    title: string,
    row: HumanRoleRow,
    metric: HumanMetric | 'all' | 'unassigned',
  ) {
    const nodes =
      metric === 'unassigned'
        ? row.nodes.filter((n) => !n.ownerName)
        : metricNodes(row.nodes, metric === 'nodes' ? 'all' : metric);
    openNodes(`岗位 · ${row.role} · ${title}`, nodes);
  }

  const rangeLabel = statsRangeLabel(
    filters.range,
    filters.customStart,
    filters.customEnd,
  );
  const periodName = STATS_RANGE_LABELS[filters.range];
  const periodOptions = STATS_RANGES.map((key) => ({
    key,
    label: STATS_RANGE_LABELS[key],
  }));
  const periodBounds = rangeBounds(
    filters.range,
    today,
    filters.customStart,
    filters.customEnd,
  );
  const periodValue = {
    key: filters.range,
    start: periodBounds?.start ?? '',
    end: periodBounds?.end ?? '',
  };

  const projectTableData = projectTable(matched.map((p) => p.row));
  const humanTableData =
    humanView === 'person' ? personTable(persons) : roleTable(roles);
  const trendTableFull = trendTable(trend);
  const trendExportTable: TableData =
    matched.length === 0 ? { headers: trendTableFull.headers, rows: [] } : trendTableFull;

  return (
    <div className="stats-content">
      <div className="filter-row stats-filters" role="group" aria-label="统计筛选">
        <div className="stats-filter" role="group" aria-label="时间范围">
          <span>时间范围</span>
          <PeriodPicker
            value={periodValue}
            options={periodOptions}
            onChange={(next) => {
              if (next.key === 'custom') {
                changeFilter({
                  range: 'custom',
                  customStart: next.start,
                  customEnd: next.end,
                });
              } else {
                changeFilter({ range: next.key as StatsFilters['range'] });
              }
            }}
          />
        </div>
        <label className="stats-filter">
          项目
          <Select
            block={false}
            ariaLabel="项目筛选"
            value={filters.projectId === null ? '' : String(filters.projectId)}
            placeholder="全部项目"
            options={[
              { value: '', label: '全部项目' },
              ...projectOpts.map((p) => ({ value: String(p.id), label: p.label })),
            ]}
            onChange={(next) =>
              changeFilter({
                projectId: next === '' ? null : Number(next),
              })
            }
          />
        </label>
        <label className="stats-filter">
          负责人
          <Select
            block={false}
            ariaLabel="负责人筛选"
            value={filters.owner}
            placeholder="全部负责人"
            options={[
              { value: '', label: '全部负责人' },
              ...ownerOpts.map((o) => ({ value: o, label: o })),
            ]}
            onChange={(next) => changeFilter({ owner: next })}
          />
        </label>
        <label className="stats-filter">
          岗位
          <Select
            block={false}
            ariaLabel="岗位筛选"
            value={filters.role}
            placeholder="全部岗位"
            options={[
              { value: '', label: '全部岗位' },
              ...roleOpts.map((r) => ({ value: r, label: r })),
            ]}
            onChange={(next) => changeFilter({ role: next })}
          />
        </label>
        <label className="stats-filter">
          状态
          <Select
            block={false}
            ariaLabel="状态筛选"
            value={filters.status ?? ''}
            placeholder="全部状态"
            options={[
              { value: '', label: '全部状态' },
              ...PROJECT_STATUSES.map((s) => ({ value: s, label: statusLabel(s) })),
            ]}
            onChange={(next) =>
              changeFilter({
                status:
                  next === ''
                    ? null
                    : (next as StatsFilters['status']),
              })
            }
          />
        </label>
        <button
          type="button"
          className="btn f-clear stats-clear"
          onClick={clearFilters}
          disabled={!hasActiveStatsFilters(filters)}
        >
          清空
        </button>
      </div>
      <p className="stats-caption">
        时间范围影响「本期新增/完成」与趋势对比；项目、负责人、岗位、状态筛选影响四块数据范围。
      </p>

      <div className="stats-grid">
        <Collapse
          className="stats-block is-wide"
          label="项目进度"
          title={<span className="stats-block-title">项目进度</span>}
          open={!closedBlocks.has('项目进度')}
          onToggle={() => toggleBlock('项目进度')}
          actions={exportButtons('项目进度', '项目进度', () => projectTableData)}
        >
          <p className="stats-note">
            口径：滞后＝筛选后逾期未完成节点，滞后项目＝有逾期节点的项目；按期＝已完成项目的实际完成日不晚于计划完成日。项目进度%=立项#1–3(10%)、EVT#4–20(50%)、DVT#21–28(40%) 三阶段各自适用节点进度均值按权重加权，四舍五入；阶段全不适用则剩余权重归一；三阶段全无适用显示「—」；新增节点不计、不适用剔除、不因项目状态变 100%。
          </p>
          {progress.total === 0 ? (
            <p className="stats-empty">暂无数据</p>
          ) : (
            <>
              <div className="stats-kpis">
                <Kpi
                  label="项目数"
                  value={progress.total}
                  onClick={() => openProjectDrill('项目数 · 项目明细', { type: 'all' })}
                />
                <Kpi
                  label="平均完成率"
                  value={progress.avgCompletion}
                  sub="有完成率的项目均值"
                  onClick={() =>
                    openProjectDrill('平均完成率 · 项目明细', { type: 'completion' })
                  }
                />
                <Kpi
                  label="滞后项目数"
                  value={progress.laggingProjects}
                  sub={`滞后节点 ${progress.laggingNodes}`}
                  onClick={() => openProjectDrill('滞后项目 · 项目明细', { type: 'lagging' })}
                />
                <Kpi
                  label="滞后节点数"
                  value={progress.laggingNodes}
                  sub="筛选后逾期未完成节点"
                  onClick={() =>
                    openNodes('滞后节点 · 节点明细', computeOverdueNodes(data, filters, today))
                  }
                />
                <Kpi
                  label="按期完成率"
                  value={progress.onTimeRate}
                  sub={`按期 ${progress.onTimeCount} / 已完成 ${progress.onTimeTotal}`}
                  onClick={() => openProjectDrill('按期完成 · 项目明细', { type: 'onTime' })}
                />
                <Kpi
                  label={`${periodName}新增项目`}
                  value={progress.periodNew}
                  sub={`created_at 在${rangeLabel}`}
                  onClick={() =>
                    openProjectDrill(`${periodName}新增项目 · 项目明细`, {
                      type: 'periodNew',
                    })
                  }
                />
                <Kpi
                  label={`${periodName}完成项目`}
                  value={progress.periodDone}
                  sub={`actual_finish_date 在${rangeLabel}`}
                  onClick={() =>
                    openProjectDrill(`${periodName}完成项目 · 项目明细`, {
                      type: 'periodDone',
                    })
                  }
                />
              </div>
              <div className="stats-two">
                <div className="stats-sub">
                  <h3>状态分布</h3>
                  <div className="stats-table-wrap">
                    <table className="stats-table stats-dist-table">
                      <thead>
                        <tr>
                          <th>状态</th>
                          <th className="num">项目数</th>
                          <th className="num">占比</th>
                          <th>分布</th>
                        </tr>
                      </thead>
                      <tbody>
                        {progress.statusCounts.map((s) => {
                          const width = progress.total
                            ? Math.round((s.count / progress.total) * 100)
                            : 0;
                          return (
                            <tr key={s.status}>
                              <td>
                                <span className={`badge ${STATUS_BADGE_CLASS[s.status]}`}>
                                  {statusLabel(s.status)}
                                </span>
                              </td>
                              <td className="num">
                                <button
                                  type="button"
                                  className="stats-link"
                                  aria-label={`查看 ${statusLabel(s.status)} 项目明细`}
                                  onClick={() =>
                                    openProjectDrill(`${statusLabel(s.status)} · 项目明细`, {
                                      type: 'status',
                                      status: s.status,
                                    })
                                  }
                                >
                                  {s.count}
                                </button>
                              </td>
                              <td className="num">{s.pct}</td>
                              <td>
                                <span className="stats-bar">
                                  <span style={{ width: `${width}%` }} />
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
                <div className="stats-sub">
                  <h3>当前阶段分布</h3>
                  <div className="stats-table-wrap">
                    <table className="stats-table stats-dist-table">
                      <thead>
                        <tr>
                          <th>当前阶段</th>
                          <th className="num">项目数</th>
                          <th className="num">占比</th>
                        </tr>
                      </thead>
                      <tbody>
                        {CURRENT_STAGES.map((stage) => {
                          const item = progress.stageCounts.find(
                            (s) => s.stage === stage,
                          );
                          const count = item?.count ?? 0;
                          return (
                            <tr key={stage}>
                              <td>
                                <span
                                  className={`stage-tag${stage === '全部阶段完成' ? ' is-done' : ''}`}
                                >
                                  {stageLabel(stage)}
                                </span>
                              </td>
                              <td className="num">
                                <button
                                  type="button"
                                  className="stats-link"
                                  aria-label={`查看 ${stageLabel(stage)} 项目明细`}
                                  onClick={() =>
                                    openProjectDrill(`当前阶段 · ${stageLabel(stage)} · 项目明细`, {
                                      type: 'stage',
                                      stage,
                                    })
                                  }
                                >
                                  {count}
                                </button>
                              </td>
                              <td className="num">
                                {progress.total
                                  ? `${Math.round((count / progress.total) * 1000) / 10}%`
                                  : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </>
          )}
        </Collapse>

        <Collapse
          className="stats-block is-wide"
          label="人力统计"
          title={<span className="stats-block-title">人力统计</span>}
          open={!closedBlocks.has('人力统计')}
          onToggle={() => toggleBlock('人力统计')}
          actions={exportButtons(
            humanView === 'person' ? '人力统计-按人' : '人力统计-按岗位',
            '人力统计',
            () => humanTableData,
          )}
        >
          <p className="stats-note">
            口径：仅统计适用节点（不含「不适用」）；超期＝未完成且计划完成日早于今天；本周到期＝今天起 7 天内到期。按人仅统计已填负责人的适用节点（未指派节点不计入）；按岗位保留「未指派节点数」列。
          </p>
          <div className="stats-toolbar">
            <div className="stats-toggle" role="group" aria-label="人力统计视图">
              <button
                type="button"
                className="chip"
                aria-pressed={humanView === 'person'}
                onClick={() => setHumanView('person')}
              >
                按人
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={humanView === 'role'}
                onClick={() => setHumanView('role')}
              >
                按岗位
              </button>
            </div>
          </div>
          {humanView === 'person' ? (
            persons.length === 0 ? (
              <p className="stats-empty">暂无数据</p>
            ) : (
              <div className="stats-table-wrap">
                <table className="stats-table stats-human-table">
                  <thead>
                    <tr>
                      <th>负责人</th>
                      <th className="num">负责项目数</th>
                      <th className="num">负责节点数</th>
                      <th className="num">未开始</th>
                      <th className="num">进行中</th>
                      <th className="num">已完成</th>
                      <th className="num">超期</th>
                      <th className="num">本周到期</th>
                      <th>下一个到期节点</th>
                    </tr>
                  </thead>
                  <tbody>
                    {persons.map((p) => (
                      <tr key={p.key}>
                        <td>{p.name}</td>
                        <td className="num">
                          <NumLink
                            label={`${p.name} 负责项目`}
                            value={p.projectCount}
                            onClick={() =>
                              openProjectRows(
                                `负责人 · ${p.name} · 负责项目`,
                                pickProjects(data, p.projectIds),
                              )
                            }
                          />
                        </td>
                        <td className="num">
                          <NumLink
                            label={`${p.name} 负责节点`}
                            value={p.nodeCount}
                            onClick={() => personDrill('负责节点', p, 'nodes')}
                          />
                        </td>
                        <td className="num">
                          <NumLink
                            label={`${p.name} 未开始节点`}
                            value={p.notStarted}
                            onClick={() => personDrill('未开始节点', p, 'notStarted')}
                          />
                        </td>
                        <td className="num">
                          <NumLink
                            label={`${p.name} 进行中节点`}
                            value={p.running}
                            onClick={() => personDrill('进行中节点', p, 'running')}
                          />
                        </td>
                        <td className="num">
                          <NumLink
                            label={`${p.name} 已完成节点`}
                            value={p.done}
                            onClick={() => personDrill('已完成节点', p, 'done')}
                          />
                        </td>
                        <td className="num">
                          <NumLink
                            label={`${p.name} 超期节点`}
                            value={p.overdue}
                            onClick={() => personDrill('超期节点', p, 'overdue')}
                          />
                        </td>
                        <td className="num">
                          <NumLink
                            label={`${p.name} 本周到期节点`}
                            value={p.dueSoon}
                            onClick={() => personDrill('本周到期节点', p, 'dueSoon')}
                          />
                        </td>
                        <td>
                          {p.nextDue ? (
                            <button
                              type="button"
                              className="stats-link stats-next"
                              aria-label={`查看 ${p.name} 下一个到期节点`}
                              onClick={() =>
                                openNodes(
                                  `负责人 · ${p.name} · 下一个到期节点`,
                                  [p.nextDue as NodeDetail],
                                )
                              }
                            >
                              {nextDueText(p.nextDue)}
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : roles.length === 0 ? (
            <p className="stats-empty">暂无数据</p>
          ) : (
            <div className="stats-table-wrap">
              <table className="stats-table stats-human-table">
                <thead>
                  <tr>
                    <th>岗位</th>
                    <th className="num">适用节点数</th>
                    <th className="num">已完成</th>
                    <th className="num">进行中</th>
                    <th className="num">未开始</th>
                    <th className="num">超期</th>
                    <th className="num">本周到期</th>
                    <th className="num">未指派节点数</th>
                    <th className="num">涉及人数</th>
                  </tr>
                </thead>
                <tbody>
                  {roles.map((r) => (
                    <tr key={r.role}>
                      <td>
                        <span className="stage-tag">{r.role}</span>
                      </td>
                      <td className="num">
                        <NumLink
                          label={`${r.role} 适用节点`}
                          value={r.nodeCount}
                          onClick={() => roleDrill('适用节点', r, 'all')}
                        />
                      </td>
                      <td className="num">
                        <NumLink
                          label={`${r.role} 已完成节点`}
                          value={r.done}
                          onClick={() => roleDrill('已完成节点', r, 'done')}
                        />
                      </td>
                      <td className="num">
                        <NumLink
                          label={`${r.role} 进行中节点`}
                          value={r.running}
                          onClick={() => roleDrill('进行中节点', r, 'running')}
                        />
                      </td>
                      <td className="num">
                        <NumLink
                          label={`${r.role} 未开始节点`}
                          value={r.notStarted}
                          onClick={() => roleDrill('未开始节点', r, 'notStarted')}
                        />
                      </td>
                      <td className="num">
                        <NumLink
                          label={`${r.role} 超期节点`}
                          value={r.overdue}
                          onClick={() => roleDrill('超期节点', r, 'overdue')}
                        />
                      </td>
                      <td className="num">
                        <NumLink
                          label={`${r.role} 本周到期节点`}
                          value={r.dueSoon}
                          onClick={() => roleDrill('本周到期节点', r, 'dueSoon')}
                        />
                      </td>
                      <td className="num">
                        <NumLink
                          label={`${r.role} 未指派节点`}
                          value={r.unassigned}
                          onClick={() => roleDrill('未指派节点', r, 'unassigned')}
                        />
                      </td>
                      <td className="num">
                        <NumLink
                          label={`${r.role} 涉及人数`}
                          value={r.peopleCount}
                          onClick={() => roleDrill('涉及人员节点', r, 'all')}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Collapse>

        <Collapse
          className="stats-block is-wide"
          label="风险与卡点"
          title={<span className="stats-block-title">风险与卡点</span>}
          open={!closedBlocks.has('风险与卡点')}
          onToggle={() => toggleBlock('风险与卡点')}
          actions={
            <div className="stats-actions">
              <label className="stats-filter">
                超期排序
                <Select
                  block={false}
                  ariaLabel="超期节点排序"
                  value={riskSort}
                  options={RISK_SORTS.map((s) => ({
                    value: s,
                    label: RISK_SORT_LABELS[s],
                  }))}
                  onChange={(next) => setRiskSort(next as RiskSort)}
                />
              </label>
            </div>
          }
        >
          <p className="stats-note">
            口径：超期/临期均指未完成节点，逾期按今天（上海时区）算；点任一行打开项目详情。
          </p>
          <div className="stats-sub">
            <div className="stats-sub-hd">
              <h3>
                超期节点排行 <span className="stats-count">{overdue.length}</span>
              </h3>
              {exportButtons('超期节点', '超期节点', () => overdueTable(overdue))}
            </div>
            {overdue.length === 0 ? (
              <p className="stats-empty">暂无数据</p>
            ) : (
              <div className="stats-table-wrap">
                <table className="stats-table stats-risk-table">
                  <thead>
                    <tr>
                      <th>项目</th>
                      <th>节点</th>
                      <th>负责人·岗位</th>
                      <th>状态</th>
                      <th>计划完成日</th>
                      <th className="num">逾期天数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overdue.map((n) => (
                      <tr
                        key={`${n.projectId}-${n.nodeNo}`}
                        className={onOpenProject ? 'row' : undefined}
                        tabIndex={onOpenProject ? 0 : undefined}
                        aria-label={`打开项目 ${n.projectNo} ${n.projectName}`}
                        onClick={onOpenProject ? () => onOpenProject(n.projectId) : undefined}
                        onKeyDown={
                          onOpenProject
                            ? rowKeyHandler(() => onOpenProject(n.projectId))
                            : undefined
                        }
                      >
                        <td>
                          <span className="stats-code">{n.projectNo}</span> {n.projectName}
                        </td>
                        <td>{riskNodeLabel(n)}</td>
                        <td>{n.owner}</td>
                        <td>
                          <span className={`badge ${NODE_BADGE_CLASS[n.status]}`}>
                            {n.status}
                          </span>
                        </td>
                        <td className="date-overdue">{n.planDate || '—'}</td>
                        <td className="num date-overdue">{overdueText(n)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="stats-sub">
            <div className="stats-sub-hd">
              <h3>
                7 天内到期 <span className="stats-count">{dueSoon.length}</span>
              </h3>
              {exportButtons('7天内到期', '7天内到期', () => dueSoonTable(dueSoon))}
            </div>
            {dueSoon.length === 0 ? (
              <p className="stats-empty">暂无数据</p>
            ) : (
              <div className="stats-table-wrap">
                <table className="stats-table stats-risk-table">
                  <thead>
                    <tr>
                      <th>项目</th>
                      <th>节点</th>
                      <th>负责人·岗位</th>
                      <th>状态</th>
                      <th>计划完成日</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dueSoon.map((n) => (
                      <tr
                        key={`${n.projectId}-${n.nodeNo}`}
                        className={onOpenProject ? 'row' : undefined}
                        tabIndex={onOpenProject ? 0 : undefined}
                        aria-label={`打开项目 ${n.projectNo} ${n.projectName}`}
                        onClick={onOpenProject ? () => onOpenProject(n.projectId) : undefined}
                        onKeyDown={
                          onOpenProject
                            ? rowKeyHandler(() => onOpenProject(n.projectId))
                            : undefined
                        }
                      >
                        <td>
                          <span className="stats-code">{n.projectNo}</span> {n.projectName}
                        </td>
                        <td>{riskNodeLabel(n)}</td>
                        <td>{n.owner}</td>
                        <td>
                          <span className={`badge ${NODE_BADGE_CLASS[n.status]}`}>
                            {n.status}
                          </span>
                        </td>
                        <td className="date-soon">{n.planDate || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="stats-sub">
            <div className="stats-sub-hd">
              <h3>
                滞后项目清单 <span className="stats-count">{lagging.length}</span>
              </h3>
              {exportButtons('滞后项目', '滞后项目', () => laggingTable(lagging))}
            </div>
            {lagging.length === 0 ? (
              <p className="stats-empty">暂无数据</p>
            ) : (
              <div className="stats-table-wrap">
                <table className="stats-table stats-risk-table">
                  <thead>
                    <tr>
                      <th>项目</th>
                      <th>负责人·岗位</th>
                      <th className="num">滞后节点数</th>
                      <th className="num">最长逾期天数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lagging.map((p) => (
                      <tr
                        key={p.projectId}
                        className={onOpenProject ? 'row' : undefined}
                        tabIndex={onOpenProject ? 0 : undefined}
                        aria-label={`打开项目 ${p.projectNo} ${p.projectName}`}
                        onClick={onOpenProject ? () => onOpenProject(p.projectId) : undefined}
                        onKeyDown={
                          onOpenProject
                            ? rowKeyHandler(() => onOpenProject(p.projectId))
                            : undefined
                        }
                      >
                        <td>
                          <span className="stats-code">{p.projectNo}</span> {p.projectName}
                        </td>
                        <td>{p.owner}</td>
                        <td className="num">{p.laggingCount}</td>
                        <td className="num date-overdue">{p.maxOverdueDays} 天</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Collapse>

        <Collapse
          className="stats-block is-wide"
          label="趋势"
          title={<span className="stats-block-title">趋势</span>}
          open={!closedBlocks.has('趋势')}
          onToggle={() => toggleBlock('趋势')}
          actions={exportButtons('趋势', '趋势', () => trendExportTable)}
        >
          <p className="stats-note">
            口径：按各日期字段（created_at／actual_finish_date／actual_date／plan_date）分周期统计；不适用节点不计，未填实际完成日不计完成。
          </p>
          <p className="stats-note">
            口径：当期曾有逾期节点数＝周期内任一天有逾期记录的节点去重计数（同一节点同周期跨快照/回填只计 1，不做天次），按当前项目级筛选范围回溯；{overdueHistory.caveat || OVERDUE_HISTORY_CAVEAT}
          </p>
          <div className="stats-toolbar">
            <div className="stats-toggle" role="group" aria-label="趋势周期">
              <button
                type="button"
                className="chip"
                aria-pressed={trendMode === 'month'}
                onClick={() => setTrendMode('month')}
              >
                按月
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={trendMode === 'quarter'}
                onClick={() => setTrendMode('quarter')}
              >
                按季
              </button>
            </div>
            <div className="stats-toggle" role="group" aria-label="趋势范围">
              <button
                type="button"
                className="chip"
                aria-pressed={trendSpan === 6}
                onClick={() => setTrendSpan(6)}
              >
                近 6 {trendMode === 'month' ? '月' : '季'}
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={trendSpan === 12}
                onClick={() => setTrendSpan(12)}
              >
                近 12 {trendMode === 'month' ? '月' : '季'}
              </button>
            </div>
          </div>
          {matched.length === 0 ? (
            <p className="stats-empty">暂无数据</p>
          ) : (
            <>
              <div className="stats-compare-hd">
                本期 vs 上期（{trend.currentLabel} vs {trend.previousLabel}）
              </div>
              <div className="stats-compare">
                {trend.comparison.map((c) => (
                  <div className="stats-compare-card" key={c.metric}>
                    <span className="stats-kpi-k">{c.label}</span>
                    <strong className="stats-compare-v">{c.current}</strong>
                    <span
                      className={`stats-diff${
                        c.arrow === '▲' ? ' is-up' : c.arrow === '▼' ? ' is-down' : ''
                      }`}
                    >
                      {diffLabel(c.diff)}
                    </span>
                    <span className="stats-kpi-sub">
                      本期 {c.current} · 上期 {c.previous === null ? '—' : c.previous}
                    </span>
                  </div>
                ))}
              </div>
              <TrendChart points={trend.points} />
              <div className="stats-table-wrap">
                <table className="stats-table stats-trend-table">
                  <thead>
                    <tr>
                      <th>周期</th>
                      <th className="num">新增项目</th>
                      <th className="num">完成项目</th>
                      <th className="num">完成节点</th>
                      <th className="num">到期节点</th>
                      <th className="num">当期曾有逾期节点数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trend.points.map((p) => (
                      <tr key={p.key}>
                        <td>{p.label}</td>
                        <td className="num">{p.newProjects}</td>
                        <td className="num">{p.doneProjects}</td>
                        <td className="num">{p.doneNodes}</td>
                        <td className="num">{p.dueNodes}</td>
                        <td className="num">{p.everOverdue}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <p className="stats-caveat">{STATS_CAVEAT}</p>
        </Collapse>
      </div>

      {drill && (
        <DrillDialog
          drill={drill}
          onClose={() => setDrill(null)}
          onOpenProject={onOpenProject}
        />
      )}
    </div>
  );
}

export default function StatsPage({
  onOpenProject,
}: {
  onOpenProject: (projectId: number) => void;
}) {
  const [today] = useState(() => todayShanghai());
  const [data, setData] = useState<StatsProject[] | null>(null);
  const [overdueHistory, setOverdueHistory] = useState<OverdueHistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadStatsPageData()
      .then(({ rows, overdueHistory }) => {
        if (cancelled) return;
        setData(rows);
        setOverdueHistory(overdueHistory);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(statsErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  return (
    <div className="view stats-page" aria-label="统计">
      <div className="page-head">
        <div className="ph-left">
          <h2 className="page-title">多维度统计</h2>
          <span className="page-sub">只读聚合 · 数据来自项目与节点现况</span>
        </div>
      </div>
      {loading ? (
        <div className="state-box" role="status">
          <p className="loading-text">统计加载中…</p>
          <div className="skel-row" />
          <div className="skel-row" />
          <div className="skel-row" />
        </div>
      ) : error ? (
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
      ) : (
        <StatsContent
          data={data ?? []}
          today={today}
          overdueHistory={overdueHistory ?? undefined}
          onOpenProject={onOpenProject}
        />
      )}
    </div>
  );
}
