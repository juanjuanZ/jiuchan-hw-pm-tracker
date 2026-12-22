import { useEffect, useReducer, useState } from 'react';
import type { ReactNode } from 'react';
import { ApiError, getHeatmapDay } from '../../api/client';
import { todayShanghai } from '../../components/DateField';
import { formatOwnerDisplay } from '../../ownerDisplay';
import type {
  HeatmapDay,
  HeatmapDayBackfillItem,
  HeatmapDayDueItem,
  HeatmapDayOverdueItem,
  HomeCalendarDay,
  NodeStatus,
} from '../../api/types';
import liq128T0 from '../../assets/heatmap/cell-liq-t0-128.png';
import liq128T1 from '../../assets/heatmap/cell-liq-t1-128.png';
import liq128T2 from '../../assets/heatmap/cell-liq-t2-128.png';
import liq128T3 from '../../assets/heatmap/cell-liq-t3-128.png';
import ice128T0 from '../../assets/heatmap/cell-ice-t0-128.png';
import ice128T1 from '../../assets/heatmap/cell-ice-t1-128.png';
import ice128T2 from '../../assets/heatmap/cell-ice-t2-128.png';
import ice128T3 from '../../assets/heatmap/cell-ice-t3-128.png';
import './Heatmap.css';

export type HeatmapViewKind = 'year' | 'quarter' | 'month';

export type CellState = {
  c: number;
  t: 0 | 1 | 2 | 3;
  i: boolean;
  s: boolean;
  d: boolean;
  histCount?: number;
};

export type OverdueHistory = Record<
  string,
  { snapshot: boolean; backfilled: boolean; count?: number }
>;

export type MonthInfo = { from: string; to: string; firstMon: string; weeks: number };

export type YearMonthLabel = { ym: string; label: string; col: number; span: number };

export type YearInfo = {
  year: number;
  from: string;
  to: string;
  firstMon: string;
  weeks: number;
  months: YearMonthLabel[];
};

export const TIERS = ['浅灰', '浅蓝', '中蓝', '深蓝'] as const;
export const TIERDESC = ['无到期', '1–2 个到期', '3–5 个到期', '6 个及以上到期'] as const;
export const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WD_TOP = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const ZERO: CellState = { c: 0, t: 0, i: false, s: false, d: false };

const NODE_CLASS: Record<string, string> = {
  已完成: 'nd-done',
  进行中: 'nd-run',
  未开始: 'nd-idle',
  不适用: 'nd-na',
};

const LIQ128 = [liq128T0, liq128T1, liq128T2, liq128T3];
const ICE128 = [ice128T0, ice128T1, ice128T2, ice128T3];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function dowOf(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function tierOf(c: number): 0 | 1 | 2 | 3 {
  return c >= 6 ? 3 : c >= 3 ? 2 : c >= 1 ? 1 : 0;
}

export function cellState(
  iso: string,
  calendar: Record<string, HomeCalendarDay>,
  overdueHistory: OverdueHistory,
  today: string,
  empty = false,
): CellState {
  if (empty) return ZERO;
  const day = calendar[iso];
  const c = day?.count ?? 0;
  const t = tierOf(c);
  const hist = overdueHistory[iso];
  const i =
    iso < today &&
    ((!!hist && (hist.snapshot || hist.backfilled)) || (day?.overdue ?? 0) > 0);
  const diff = dayDiff(iso, today);
  const s =
    !i &&
    diff >= 0 &&
    diff <= 7 &&
    (day?.items ?? []).some((item) => item.status === '未开始' || item.status === '进行中');
  const d = iso === today;
  return { c, t, i, s, d };
}

export function stateText(v: CellState, historyCount = v.histCount ?? 0): string {
  const arr: string[] = [];
  if (v.i) {
    arr.push(
      historyCount > 0
        ? `已延期（冰冻，历史保留）· ${historyCount} 条逾期记录`
        : '已延期（冰冻，历史保留）',
    );
  }
  if (v.s) arr.push('即将延期（7天内到期）');
  if (v.d) arr.push('今天');
  return arr.join('、');
}

export function cellLabel(
  iso: string,
  v: CellState,
  historyCount = v.histCount ?? 0,
): string {
  const parts = [iso, v.c ? `${v.c} 个到期节点` : '无到期节点'];
  const st = stateText(v, historyCount);
  if (st) parts.push(st);
  parts.push(`工作量 ${TIERS[v.t]}（${TIERDESC[v.t]}）`);
  return parts.join('，');
}

export function monthTitle(ym: string): string {
  return `${Number(ym.slice(0, 4))} 年 ${Number(ym.slice(5, 7))} 月`;
}

export function monthInfo(ym: string): MonthInfo {
  const year = Number(ym.slice(0, 4));
  const month = Number(ym.slice(5, 7));
  const from = `${ym}-01`;
  const days = daysInMonth(year, month);
  const to = `${ym}-${pad2(days)}`;
  const off = (dowOf(from) + 6) % 7;
  const firstMon = addDays(from, -off);
  return { from, to, firstMon, weeks: Math.ceil((off + days) / 7) };
}

export function yearInfo(year: number): YearInfo {
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const days = dayDiff(`${year + 1}-01-01`, from);
  const off = (dowOf(from) + 6) % 7;
  const firstMon = addDays(from, -off);
  const weeks = Math.ceil((off + days) / 7);
  const cols = Array.from({ length: 12 }, (_, idx) => {
    const first = `${year}-${pad2(idx + 1)}-01`;
    return Math.floor(dayDiff(first, firstMon) / 7) + 1;
  });
  const months = cols.map((col, idx) => ({
    ym: `${year}-${pad2(idx + 1)}`,
    label: `${idx + 1}月`,
    col,
    span: (cols[idx + 1] ?? weeks + 1) - col,
  }));
  return { year, from, to, firstMon, weeks, months };
}

export function quarterMonths(anchor: string): string[] {
  const year = Number(anchor.slice(0, 4));
  const month = Number(anchor.slice(5, 7));
  const start = Math.floor((month - 1) / 3) * 3 + 1;
  return [start, start + 1, start + 2].map((m) => `${year}-${pad2(m)}`);
}

export function shiftAnchor(view: HeatmapViewKind, anchor: string, delta: -1 | 1): string {
  const year = Number(anchor.slice(0, 4));
  const month = Number(anchor.slice(5, 7));
  const day = Number(anchor.slice(8, 10));
  let total = year * 12 + (month - 1);
  if (view === 'year') total += delta * 12;
  else if (view === 'quarter') total += delta * 3;
  else total += delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (total % 12) + 1;
  const clampedDay = Math.min(day, daysInMonth(nextYear, nextMonth));
  return `${nextYear}-${pad2(nextMonth)}-${pad2(clampedDay)}`;
}

export function rangeLabel(view: HeatmapViewKind, anchor: string): string {
  const year = Number(anchor.slice(0, 4));
  const month = Number(anchor.slice(5, 7));
  if (view === 'year') return `${year} 年`;
  if (view === 'quarter') return `${year} 年 Q${Math.floor((month - 1) / 3) + 1}`;
  return monthTitle(anchor.slice(0, 7));
}

export function viewHint(view: HeatmapViewKind, anchor: string): string {
  const year = Number(anchor.slice(0, 4));
  if (view === 'year') {
    const { weeks } = yearInfo(year);
    return `年视图：${weeks} 周 × 7 行，从 Mon 起；左侧标 Mon / Wed / Fri；每格 13px、行列间距 2px。点任一格查看下方日视图；点月份标切到该月月视图。`;
  }
  if (view === 'quarter') {
    const months = quarterMonths(anchor);
    const q = Math.floor((Number(anchor.slice(5, 7)) - 1) / 3) + 1;
    const names = months.map((ym) => `${Number(ym.slice(5, 7))} 月`).join('｜');
    return `季视图：${year} Q${q} 三个月并排常规月历（${names}），每块顶部 Mon–Sun；格 28px、间距 3px；格内日期数字＋蓝阶/冰冻/红点/今天外框。点月份标题切到该月月视图；点日期查看下方日视图。`;
  }
  return `月视图：${monthTitle(anchor.slice(0, 7))} 单月大月历，顶部 Mon–Sun；格 48px、间距 4px；每格日期数字＋当天到期节点数 N（右下角，N=0 不显示）＋蓝阶/冰冻/红点/今天外框。点日期查看下方日视图；‹ › 切换前后月。`;
}

export function dayTitle(iso: string): string {
  return `日视图 · ${iso} ${WD[dowOf(iso)]}`;
}

export function bigTileLabel(
  iso: string,
  v: CellState,
  historyCount = v.histCount ?? 0,
): string {
  const st = stateText(v, historyCount);
  return `当天方块 64px：${iso} ${WD[dowOf(iso)]}${st ? `，${st}` : ''}，工作量 ${TIERS[v.t]}（${TIERDESC[v.t]}）`;
}

export async function loadHeatmapDay(date: string): Promise<HeatmapDay> {
  return getHeatmapDay(date);
}

export type HeatmapUiState = {
  view: HeatmapViewKind;
  anchor: string | null;
  selectedDay: string | null;
  dayReloadKey: number;
};

export type HeatmapUiAction =
  | { type: 'view'; view: HeatmapViewKind }
  | { type: 'shift'; delta: -1 | 1 }
  | { type: 'jump'; ym: string }
  | { type: 'today' }
  | { type: 'select'; iso: string }
  | { type: 'retryDay' };

export const INITIAL_HEATMAP_UI: HeatmapUiState = {
  view: 'year',
  anchor: null,
  selectedDay: null,
  dayReloadKey: 0,
};

export function reduceHeatmapUi(
  state: HeatmapUiState,
  action: HeatmapUiAction,
  today: string | null,
): HeatmapUiState {
  const current = state.anchor ?? today ?? todayShanghai();
  if (action.type === 'view') return { ...state, view: action.view };
  if (action.type === 'shift') {
    return { ...state, anchor: shiftAnchor(state.view, current, action.delta) };
  }
  if (action.type === 'jump') {
    return { ...state, view: 'month', anchor: `${action.ym}-01` };
  }
  if (action.type === 'today') {
    const t = today ?? todayShanghai();
    return { ...state, view: 'month', anchor: t, selectedDay: t, dayReloadKey: state.dayReloadKey + 1 };
  }
  if (action.type === 'select') {
    return { ...state, selectedDay: action.iso, dayReloadKey: state.dayReloadKey + 1 };
  }
  return { ...state, dayReloadKey: state.dayReloadKey + 1 };
}

function tile128(v: CellState): string {
  return (v.i ? ICE128 : LIQ128)[v.t];
}

function cellClass(v: CellState): string {
  return `cell ${v.i ? `i${v.t}` : `t${v.t}`}`;
}

function bigCellClass(kind: 'qc' | 'mc', v: CellState): string {
  return `cell ${kind} ${v.i ? `i${v.t}` : `t${v.t}`}`;
}

function YearCell({
  iso,
  v,
  onSelectDay,
}: {
  iso: string;
  v: CellState;
  onSelectDay: (iso: string) => void;
}) {
  return (
    <button
      type="button"
      className={cellClass(v)}
      data-day={iso}
      aria-label={cellLabel(iso, v)}
      title={cellLabel(iso, v)}
      aria-current={v.d ? 'date' : undefined}
      onClick={() => onSelectDay(iso)}
    >
      <i className="ly tile" />
      {v.s && <i className="ly ov-dot" />}
      {v.d && <i className="ly ov-today" />}
    </button>
  );
}

function BigCell({
  iso,
  v,
  kind,
  onSelectDay,
}: {
  iso: string;
  v: CellState;
  kind: 'qc' | 'mc';
  onSelectDay: (iso: string) => void;
}) {
  return (
    <button
      type="button"
      className={bigCellClass(kind, v)}
      data-day={iso}
      aria-label={cellLabel(iso, v)}
      title={cellLabel(iso, v)}
      aria-current={v.d ? 'date' : undefined}
      onClick={() => onSelectDay(iso)}
    >
      <i className="ly tile" />
      <span className="dn">{Number(iso.slice(8))}</span>
      {kind === 'mc' && v.c > 0 && (
        <span className="cnt" aria-hidden="true">
          {v.c}
        </span>
      )}
      {v.s && <i className="ly ov-dot" />}
      {v.d && <i className="ly ov-today" />}
    </button>
  );
}

function WdTop() {
  return (
    <div className="wdtop" aria-hidden="true">
      {WD_TOP.map((s) => (
        <span key={s}>{s}</span>
      ))}
    </div>
  );
}

function YearView({
  anchor,
  stateFor,
  onSelectDay,
  onJumpMonth,
}: {
  anchor: string;
  stateFor: (iso: string) => CellState;
  onSelectDay: (iso: string) => void;
  onJumpMonth: (ym: string) => void;
}) {
  const info = yearInfo(Number(anchor.slice(0, 4)));
  const grid: ReactNode[] = [];
  for (let w = 0; w < info.weeks; w += 1) {
    for (let r = 0; r < 7; r += 1) {
      const iso = addDays(info.firstMon, w * 7 + r);
      if (iso >= info.from && iso <= info.to) {
        grid.push(<YearCell key={iso} iso={iso} v={stateFor(iso)} onSelectDay={onSelectDay} />);
      } else {
        grid.push(<span key={`b-${w}-${r}`} className="blank" aria-hidden="true" />);
      }
    }
  }
  return (
    <div
      className="yr"
      style={{ gridTemplateColumns: `28px ${info.weeks * 13 + (info.weeks - 1) * 2}px` }}
    >
      <div className="mrow" style={{ gridTemplateColumns: `repeat(${info.weeks},13px)` }}>
        {info.months.map((m) => (
          <button
            key={m.ym}
            type="button"
            className="mk"
            data-monthjump={m.ym}
            style={{ gridColumn: `${m.col} / span ${m.span}` }}
            onClick={() => onJumpMonth(m.ym)}
          >
            {m.label}
          </button>
        ))}
      </div>
      <div className="wd" style={{ gridTemplateRows: 'repeat(7,13px)' }} aria-hidden="true">
        <span>Mon</span>
        <span />
        <span>Wed</span>
        <span />
        <span>Fri</span>
        <span />
        <span />
      </div>
      <div className="grid">{grid}</div>
    </div>
  );
}

function MonthBlock({
  ym,
  kind,
  stateFor,
  onSelectDay,
  onJumpMonth,
  onShift,
  controlsDisabled,
}: {
  ym: string;
  kind: 'qc' | 'mc';
  stateFor: (iso: string) => CellState;
  onSelectDay: (iso: string) => void;
  onJumpMonth: (ym: string) => void;
  onShift: (delta: -1 | 1) => void;
  controlsDisabled: boolean;
}) {
  const mi = monthInfo(ym);
  const cells: ReactNode[] = [];
  for (let w = 0; w < mi.weeks; w += 1) {
    for (let c = 0; c < 7; c += 1) {
      const iso = addDays(mi.firstMon, w * 7 + c);
      if (iso >= mi.from && iso <= mi.to) {
        cells.push(<BigCell key={iso} iso={iso} v={stateFor(iso)} kind={kind} onSelectDay={onSelectDay} />);
      } else {
        cells.push(<span key={`b-${w}-${c}`} className="blankm" aria-hidden="true" />);
      }
    }
  }
  const title = (
    <button
      type="button"
      className="mtitle"
      data-monthtitle={ym}
      aria-label={kind === 'qc' ? `查看 ${monthTitle(ym)}月视图` : `${monthTitle(ym)}月视图`}
      disabled={controlsDisabled}
      onClick={() => onJumpMonth(ym)}
    >
      {monthTitle(ym)}
    </button>
  );
  return (
    <div className={kind === 'mc' ? 'mblk mbig' : 'mblk'} data-month={ym}>
      <div className="mhd">
        {kind === 'mc' ? (
          <>
            <button
              type="button"
              className="mnav"
              data-mnav="-1"
              aria-label="上一月"
              disabled={controlsDisabled}
              onClick={() => onShift(-1)}
            >
              ‹
            </button>
            {title}
            <button
              type="button"
              className="mnav"
              data-mnav="1"
              aria-label="下一月"
              disabled={controlsDisabled}
              onClick={() => onShift(1)}
            >
              ›
            </button>
          </>
        ) : (
          title
        )}
      </div>
      <WdTop />
      <div className="mgrid">{cells}</div>
    </div>
  );
}

function HeatmapSkeleton({ view, anchor }: { view: HeatmapViewKind; anchor: string }) {
  if (view === 'year') {
    return <div className="hm-skel" style={{ width: 793, height: 103 }} aria-hidden="true" />;
  }
  if (view === 'quarter') {
    return (
      <div className="qcal">
        {quarterMonths(anchor).map((ym) => {
          const mi = monthInfo(ym);
          return (
            <div className="mblk" key={ym}>
              <div
                className="hm-skel"
                style={{ width: 214, height: mi.weeks === 6 ? 180 : 152 }}
                aria-hidden="true"
              />
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className="mcal">
      <div className="mblk mbig">
        <div className="hm-skel" style={{ width: 360, height: 256 }} aria-hidden="true" />
      </div>
    </div>
  );
}

type RowKind = 'due' | 'hist' | 'live' | 'back';

type RowData = {
  project_id: number;
  project_no: string;
  project_name: string;
  node_no: number;
  node_name: string;
  phase: string | null;
  owner_role: string | null;
  owner_name: string | null;
  status: NodeStatus | null;
  plan: string | null;
  actual: string | null;
  overdue: number;
};

function dueRow(item: HeatmapDayDueItem): RowData {
  return {
    project_id: item.project_id,
    project_no: item.project_no,
    project_name: item.project_name,
    node_no: item.node_no,
    node_name: item.node_name,
    phase: item.phase,
    owner_role: item.owner_role,
    owner_name: item.owner_name,
    status: item.status,
    plan: item.plan_date,
    actual: null,
    overdue: item.overdue_days,
  };
}

function overdueRow(item: HeatmapDayOverdueItem): RowData {
  return {
    project_id: item.project_id,
    project_no: item.project_no,
    project_name: item.project_name,
    node_no: item.node_no,
    node_name: item.node_name,
    phase: item.phase,
    owner_role: item.owner_role,
    owner_name: item.owner_name,
    status: item.status,
    plan: item.plan_finish_date,
    actual: null,
    overdue: item.overdue_days,
  };
}

function backfillRow(item: HeatmapDayBackfillItem): RowData {
  return {
    project_id: item.project_id,
    project_no: item.project_no,
    project_name: item.project_name,
    node_no: item.node_no,
    node_name: item.node_name,
    phase: item.phase,
    owner_role: item.owner_role,
    owner_name: item.owner_name,
    status: '已完成',
    plan: item.plan_finish_date,
    actual: item.actual_finish_date,
    overdue: item.overdue_days,
  };
}

function DayRow({
  row,
  kind,
  onOpenProject,
}: {
  row: RowData;
  kind: RowKind;
  onOpenProject: (projectId: number, nodeNo?: number) => void;
}) {
  const status = row.status ?? (kind === 'back' ? '已完成' : null);
  const badge = NODE_CLASS[status ?? ''] ?? 'nd-na';
  const owner = formatOwnerDisplay(row.owner_name, row.owner_role);
  const late = row.overdue > 0 ? <span className="dr-late">逾期 {row.overdue} 天</span> : null;
  const meta =
    kind === 'back' ? (
      <>
        <span className="dr-plan">计划完成 {row.plan ?? '—'}</span>
        <span className="dr-plan">实际完成 {row.actual ?? '—'}</span>
        {late}
      </>
    ) : (
      <>
        <span className="dr-owner">负责人 {owner}</span>
        <span className="dr-plan">计划完成 {row.plan ?? '—'}</span>
        {late}
      </>
    );
  return (
    <button
      type="button"
      className="drow"
      data-code={row.project_no}
      data-seq={row.node_no}
      data-kind={kind}
      onClick={() => onOpenProject(row.project_id, row.node_no)}
    >
      <span className="dr-1">
        <span className="dr-proj">
          <span className="dr-pname">{row.project_name ?? '—'}</span>
          <span className="dr-pcode">（{row.project_no ?? '—'}）</span>
        </span>
        <span className={`nbadge ${badge}`}>{status ?? '—'}</span>
      </span>
      <span className="dr-2">
        <span
          className="dr-node"
          style={{ flex: '1 1 140px', overflow: 'visible', textOverflow: 'clip', whiteSpace: 'normal' }}
        >
          #{row.node_no} {row.node_name ?? '—'} · {row.phase ?? '—'} · {row.owner_role ?? '—'}
        </span>
        <span className="dr-meta">{meta}</span>
      </span>
    </button>
  );
}

function DaySections({
  day,
  iso,
  onOpenProject,
}: {
  day: HeatmapDay;
  iso: string;
  onOpenProject: (projectId: number, nodeNo?: number) => void;
}) {
  const due = day.due_items.map(dueRow);
  const overdue = day.overdue_items.map(overdueRow);
  const back = day.backfilled_items.map(backfillRow);
  const hasHistory = overdue.length + back.length > 0;
  const backSection =
    back.length > 0 ? (
      <div className="dsec" data-kind="back" key="back">
        <div className="dsec-hd">
          <span className="dsec-title">曾逾期完成</span>
          <span className="dsec-note">当天有过逾期记录、后来已完成（历史回填）</span>
        </div>
        {back.map((row, idx) => (
          <DayRow key={`back-${idx}`} row={row} kind="back" onOpenProject={onOpenProject} />
        ))}
      </div>
    ) : null;
  return (
    <>
      <div className="dsec" data-kind="due">
        <div className="dsec-hd">
          <span className="dsec-title">当天到期节点</span>
          <span className="dsec-note">
            计划完成日 {iso} · {day.due_count} 个
          </span>
        </div>
        {due.length === 0 ? (
          <div className="dempty">当天没有到期节点</div>
        ) : (
          due.map((row, idx) => (
            <DayRow key={`due-${idx}`} row={row} kind="due" onOpenProject={onOpenProject} />
          ))
        )}
      </div>
      {day.mode === 'history' && (
        <div className="dsec" data-kind="hist">
          <div className="dsec-hd">
            <span className="dsec-title">当天逾期节点（历史快照）</span>
            <span className="dsec-note">按当时记录，不随今天状态变</span>
          </div>
          {hasHistory ? (
            <>
              <div className="dempty">
                {day.due_count === 0 ? '当日无到期节点；' : ''}
                {overdue.length > 0
                  ? '以下为该日历史逾期记录（快照）。'
                  : '历史逾期记录见下方「曾逾期完成」。'}
                以下为当时记录，节点后续可能已改期/完成
              </div>
              {overdue.map((row, idx) => (
                <DayRow key={`hist-${idx}`} row={row} kind="hist" onOpenProject={onOpenProject} />
              ))}
            </>
          ) : day.snapshot_state === 'no_snapshot' ? (
            <div className="dempty">该日无快照（历史逾期自 v0.13.0 起完整记录）</div>
          ) : null}
        </div>
      )}
      {day.mode === 'today' && (
        <div className="dsec" data-kind="live">
          <div className="dsec-hd">
            <span className="dsec-title">当天逾期节点</span>
            <span className="dsec-note">按当前状态 · 共 {overdue.length} 个</span>
          </div>
          {overdue.map((row, idx) => (
            <DayRow key={`live-${idx}`} row={row} kind="live" onOpenProject={onOpenProject} />
          ))}
        </div>
      )}
      {day.mode !== 'future' && backSection}
    </>
  );
}

export type HeatmapViewProps = {
  today: string | null;
  calendar: Record<string, HomeCalendarDay>;
  overdueHistory: OverdueHistory;
  historyCounts?: Record<string, number>;
  runningProjects: number;
  loading: boolean;
  error: boolean;
  forbidden: boolean;
  onRetry: () => void;
  view: HeatmapViewKind;
  anchor: string;
  selectedDay: string | null;
  day: HeatmapDay | null;
  dayLoading: boolean;
  dayError: boolean;
  onRetryDay: () => void;
  onViewChange: (view: HeatmapViewKind) => void;
  onShift: (delta: -1 | 1) => void;
  onToday: () => void;
  onJumpMonth: (ym: string) => void;
  onSelectDay: (iso: string) => void;
  onOpenProject: (projectId: number, nodeNo?: number) => void;
};

export function HeatmapView({
  today,
  calendar,
  overdueHistory,
  historyCounts = {},
  runningProjects,
  loading,
  error,
  forbidden,
  onRetry,
  view,
  anchor,
  selectedDay,
  day,
  dayLoading,
  dayError,
  onRetryDay,
  onViewChange,
  onShift,
  onToday,
  onJumpMonth,
  onSelectDay,
  onOpenProject,
}: HeatmapViewProps) {
  const T = today ?? todayShanghai();
  const empty = !loading && !error && !forbidden && today !== null && runningProjects === 0;
  const controlsDisabled = loading || forbidden;
  const sub =
    forbidden || loading || error || today === null
      ? '—'
      : runningProjects === 0
        ? '在跑 0 个项目'
        : `在跑 ${runningProjects} 个项目 · 节点计划完成日`;
  const dayHistoryCount = day ? day.overdue_items.length + day.backfilled_items.length : 0;
  const historyCountFor = (iso: string) => {
    if (day && iso === selectedDay) return dayHistoryCount;
    const known = historyCounts[iso];
    if (known != null) return known;
    const hist = overdueHistory[iso];
    if (hist?.count != null) return hist.count;
    // shortcut: overview lacks per-day history counts; non-loaded days fall back to source flags/calendar until overview returns counts
    const sourceCount = (hist?.snapshot ? 1 : 0) + (hist?.backfilled ? 1 : 0);
    return sourceCount > 0 ? sourceCount : (calendar[iso]?.overdue ?? 0);
  };
  const stateFor = (iso: string) => {
    const st = cellState(iso, calendar, overdueHistory, T, empty);
    if (!empty && day?.mode === 'history' && iso === selectedDay) {
      return dayHistoryCount > 0
        ? { ...st, i: true, s: false, histCount: dayHistoryCount }
        : { ...st, i: false };
    }
    const n = historyCountFor(iso);
    return st.i && n > 0 ? { ...st, histCount: n } : st;
  };

  let grid: ReactNode;
  if (forbidden) {
    grid = <div className="hm-forbidden">暂无权限查看项目数据</div>;
  } else if (loading) {
    grid = <HeatmapSkeleton view={view} anchor={anchor} />;
  } else if (error) {
    grid = (
      <div className="hm-state" role="status">
        <span>热力图数据加载失败，请重试</span>
        <button type="button" className="cal-today-btn hm-retry" onClick={onRetry}>
          重试
        </button>
      </div>
    );
  } else if (view === 'year') {
    grid = (
      <YearView
        anchor={anchor}
        stateFor={stateFor}
        onSelectDay={onSelectDay}
        onJumpMonth={onJumpMonth}
      />
    );
  } else if (view === 'quarter') {
    grid = (
      <div className="qcal">
        {quarterMonths(anchor).map((ym) => (
          <MonthBlock
            key={ym}
            ym={ym}
            kind="qc"
            stateFor={stateFor}
            onSelectDay={onSelectDay}
            onJumpMonth={onJumpMonth}
            onShift={onShift}
            controlsDisabled={controlsDisabled}
          />
        ))}
      </div>
    );
  } else {
    grid = (
      <div className="mcal">
        <MonthBlock
          ym={anchor.slice(0, 7)}
          kind="mc"
          stateFor={stateFor}
          onSelectDay={onSelectDay}
          onJumpMonth={onJumpMonth}
          onShift={onShift}
          controlsDisabled={controlsDisabled}
        />
      </div>
    );
  }

  const dayState = selectedDay ? stateFor(selectedDay) : null;
  const showDay = !forbidden && selectedDay !== null && dayState !== null;

  return (
    <div className="hm">
      <section className="hcard" id="sec-main" aria-label="日历热力图" data-tour="home-calendar">
        <div className="hcard-head">
          <h2 className="sec-title">日历热力图</h2>
          <span className="sec-sub" id="hc-sub">
            {sub}
          </span>
          <span className="hcard-act">
            <span className="cal-seg" role="group" aria-label="日历视图切换">
              {(['year', 'quarter', 'month'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  className="cal-segb"
                  data-heroview={v}
                  aria-pressed={view === v}
                  disabled={controlsDisabled}
                  onClick={() => onViewChange(v)}
                >
                  {v === 'year' ? '年' : v === 'quarter' ? '季' : '月'}
                </button>
              ))}
            </span>
            <span className="cal-nav">
              <button
                type="button"
                className="cal-navbtn"
                data-nav="-1"
                aria-label="上一范围"
                disabled={controlsDisabled}
                onClick={() => onShift(-1)}
              >
                ‹
              </button>
              <span className="cal-range" id="hc-range" aria-live="polite">
                {rangeLabel(view, anchor)}
              </span>
              <button
                type="button"
                className="cal-navbtn"
                data-nav="1"
                aria-label="下一范围"
                disabled={controlsDisabled}
                onClick={() => onShift(1)}
              >
                ›
              </button>
            </span>
            <button
              type="button"
              className="cal-today-btn"
              id="hc-today"
              disabled={controlsDisabled}
              onClick={onToday}
            >
              回到今天
            </button>
          </span>
        </div>
        <div className="scrollx" id="hc-scroll">
          {grid}
        </div>
        <p className="hint" id="hc-hint">
          {viewHint(view, anchor)}
        </p>
      </section>

      {showDay && selectedDay && dayState && (
        <section className="hcard hm-day" id="sec-day" aria-label="日视图">
          <div className="hcard-head">
            <h2 className="sec-title ddate">{dayTitle(selectedDay)}</h2>
          </div>
          {dayLoading ? (
            <div className="hm-day-loading">正在加载…</div>
          ) : dayError ? (
            <div className="hm-state" role="status">
              <span>热力图数据加载失败，请重试</span>
              <button type="button" className="cal-today-btn hm-retry" onClick={onRetryDay}>
                重试
              </button>
            </div>
          ) : day ? (
            <div className="dbody">
              <div className="dleft">
                <span
                  className={`dbig ${dayState.i ? `i${dayState.t}` : `t${dayState.t}`}`}
                  role="img"
                  aria-label={bigTileLabel(selectedDay, dayState)}
                  title={bigTileLabel(selectedDay, dayState)}
                >
                  <i
                    className="ly tile"
                    style={{ backgroundImage: `url("${tile128(dayState)}")` }}
                  />
                  {dayState.s && <i className="ly ov-dot" />}
                  {dayState.d && <i className="ly ov-today" />}
                </span>
                <div className="chips">
                  <span className="chip">
                    <b>工作量 {dayState.t} 档</b>
                    {TIERS[dayState.t]} · {TIERDESC[dayState.t]}
                  </span>
                  {day?.mode === 'history' && dayHistoryCount > 0 && (
                    <span className="chip br">
                      已延期（冰冻，历史保留）· {dayHistoryCount} 条逾期记录
                    </span>
                  )}
                  {dayState.s && <span className="chip dg">即将延期（7天内到期）</span>}
                  {dayState.d && <span className="chip br">今天</span>}
                  <span className="chip">
                    <b>{dayState.c}</b> 个到期节点
                  </span>
                </div>
              </div>
              <div className="dright">
                <DaySections day={day} iso={selectedDay} onOpenProject={onOpenProject} />
              </div>
            </div>
          ) : null}
        </section>
      )}

      <section className="hcard hm-legend" id="sec-legend" aria-label="图例">
        <div className="legend">
          <span className="lg">
            <span className="sws">
              <span className="sw t0">
                <i className="ly tile" />
              </span>
              <span className="sw t1">
                <i className="ly tile" />
              </span>
              <span className="sw t2">
                <i className="ly tile" />
              </span>
              <span className="sw t3">
                <i className="ly tile" />
              </span>
            </span>
            蓝阶深浅＝工作量
          </span>
          <span className="lg">
            <span className="sw i1">
              <i className="ly tile" />
            </span>
            冰冻＝已延期（历史保留）
          </span>
          <span className="lg">
            <span className="sw t1">
              <i className="ly tile" />
              <i className="ly ov-dot" />
            </span>
            红点＝即将延期（7天内到期）
          </span>
          <span className="lg">
            <span className="sw t0">
              <i className="ly tile" />
              <i className="ly ov-today" />
            </span>
            外框＝今天
          </span>
        </div>
        <div className="lgsub">
          蓝阶 4 档（按当天到期节点数）：浅灰＝当天无到期 · 浅蓝＝1–2 个 · 中蓝＝3–5 个 · 深蓝＝6 个及以上；已延期格用冰冻底图，档位仍按当天到期节点数取。红点只叠在液态格（今天起 7 天内含今天、有未开始 / 进行中节点且未逾期）；冰冻＝已延期或曾逾期（历史保留，今天之前的格子；当前仍逾期也是冰冻、不叠红点）；红点与冰冻按日期互斥；今天外框 1px 品牌蓝环，可叠任一档或冰冻格。红点与今天外框都是叠加层，不改格子本体图片、不改 13×13 占位。
        </div>
      </section>
    </div>
  );
}

export type HeatmapProps = {
  today: string | null;
  calendar: Record<string, HomeCalendarDay>;
  overdueHistory?: OverdueHistory;
  runningProjects: number;
  loading: boolean;
  error: boolean;
  forbidden: boolean;
  onRetry: () => void;
  onOpenProject: (projectId: number, nodeNo?: number) => void;
};

export default function Heatmap({
  today,
  calendar,
  overdueHistory = {},
  runningProjects,
  loading,
  error,
  forbidden,
  onRetry,
  onOpenProject,
}: HeatmapProps) {
  const [ui, dispatch] = useReducer(
    (state: HeatmapUiState, action: HeatmapUiAction) => reduceHeatmapUi(state, action, today),
    INITIAL_HEATMAP_UI,
  );
  const [day, setDay] = useState<HeatmapDay | null>(null);
  const [historyCounts, setHistoryCounts] = useState<Record<string, number>>({});
  const [dayLoading, setDayLoading] = useState(false);
  const [dayError, setDayError] = useState(false);
  const effectiveAnchor = ui.anchor ?? today ?? todayShanghai();
  const selectedDay = ui.selectedDay;

  useEffect(() => {
    if (!selectedDay || forbidden) {
      setDay(null);
      setDayLoading(false);
      setDayError(false);
      return;
    }
    let cancelled = false;
    setDay(null);
    setDayLoading(true);
    setDayError(false);
    loadHeatmapDay(selectedDay)
      .then((data) => {
        if (cancelled) return;
        setDay(data);
        if (data.mode === 'history') {
          const count = data.overdue_items.length + data.backfilled_items.length;
          if (count > 0) {
            setHistoryCounts((prev) => (prev[data.date] === count ? prev : { ...prev, [data.date]: count }));
          }
        }
        setDayLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (!(err instanceof ApiError) || err.status !== 403) setDayError(true);
        setDayLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDay, ui.dayReloadKey, forbidden]);

  return (
    <HeatmapView
      today={today}
      calendar={calendar}
      overdueHistory={overdueHistory}
      historyCounts={historyCounts}
      runningProjects={runningProjects}
      loading={loading}
      error={error}
      forbidden={forbidden}
      onRetry={onRetry}
      view={ui.view}
      anchor={effectiveAnchor}
      selectedDay={selectedDay}
      day={day}
      dayLoading={dayLoading}
      dayError={dayError}
      onRetryDay={() => dispatch({ type: 'retryDay' })}
      onViewChange={(view) => dispatch({ type: 'view', view })}
      onShift={(delta) => dispatch({ type: 'shift', delta })}
      onToday={() => dispatch({ type: 'today' })}
      onJumpMonth={(ym) => dispatch({ type: 'jump', ym })}
      onSelectDay={(iso) => dispatch({ type: 'select', iso })}
      onOpenProject={onOpenProject}
    />
  );
}
