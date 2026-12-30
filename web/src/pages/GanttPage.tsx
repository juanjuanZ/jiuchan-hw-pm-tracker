import { useEffect, useReducer, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { ApiError, getProject, listProjects } from '../api/client';
import type { NodeStatus, ProjectNode, ProjectStatus } from '../api/types';
import { stageLabel, statusLabel } from '../api/types';
import {
  NODE_SAVED_TOAST,
  NodeEditDialog,
  nodeEditFormFromNode,
  submitNodeEdit,
} from './ProjectDetailPage';
import Toast from '../components/Toast';
import StarIcon from '../components/StarIcon';
import PeriodJump from '../components/PeriodJump';
import type { PeriodJumpTarget } from '../components/PeriodJump';
import { apiErrorMessage } from '../api/client';
import type { Account, AuthUser, StaffOption } from '../api/types';
import type { NodeEditForm } from './ProjectDetailPage';
import {
  GT_LW,
  GT_LW_NARROW,
  GT_WD,
  addDays,
  dayNum,
  daysInMonth,
  formatNodeProgress,
  ganttChrome,
  ganttDataMonths,
  ganttEarliestBarLeft,
  ganttDataRange,
  ganttFocusBand,
  ganttFocusHit,
  ganttHeadPanMove,
  ganttHeadPanStart,
  ganttJump,
  ganttProjectAnchor,
  ganttScrollLeft,
  ganttTodayScrollLeft,
  ganttSelectionVisible,
  gtDate,
  gtDow,
  gtNodeDueSoon,
  gtNodeOverdue,
  gtPlacement,
  gtRange,
  ganttUiReducer,
  ganttViewForWidth,
  gtStats,
  gtView,
  initialGanttUi,
  isIsoDate,
  loadGanttUi,
  nextUnfinishedNode,
  nodeBarClass,
  nodeIdentity,
  ownerDisplay,
  planFlag,
  projectBarClass,
  saveGanttUi,
  toGanttProject,
  todayShanghai,
  visibleGanttGroups,
  visibleGanttProjects,
} from './gantt/logic';
import type {
  GanttFocus,
  GanttNode,
  GanttProject,
  GanttScale,
  GanttSelection,
  GanttView,
  GtPlacement,
} from './gantt/logic';
import {
  phaseCounts,
  phasePlanRange,
  phaseRangeText,
  phaseState,
  type PhaseState,
} from './phaseTime';
import './GanttPage.css';

const STAGE_STATE_CLASS: Record<PhaseState, string> = {
  lagging: 'is-late',
  done: 'is-done',
  running: 'is-run',
  idle: 'is-idle',
};

const STATUS_CLASS: Record<ProjectStatus, string> = {
  进行中: 'st-run',
  后续工作: 'st-follow',
  暂停中: 'st-pause',
  已完成: 'st-done',
  停止: 'st-stop',
};

const NODE_CLASS: Record<NodeStatus, string> = {
  已完成: 'nd-done',
  进行中: 'nd-run',
  未开始: 'nd-idle',
  不适用: 'nd-na',
};

export function ganttErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.status === 401) return '登录已失效，请重新登录';
  return apiErrorMessage(err, '加载失败，请重试');
}

export function GanttDateCell({
  value,
  flag,
}: {
  value: string;
  flag: '' | 'overdue' | 'soon';
}) {
  if (!value) return <span className="muted">—</span>;
  if (flag === 'overdue') return <span className="date-overdue">{value}</span>;
  if (flag === 'soon') return <span className="date-soon">{value}</span>;
  return <>{value}</>;
}

const clampPct = (v: number) => Math.max(0, Math.min(100, Math.round(v)));
const pctW = (text: string, fs: 11 | 9 = 11) =>
  fs === 9
    ? text === '100%'
      ? 25
      : text.length >= 3
        ? 20
        : 14
    : text === '100%'
      ? 34
      : text.length >= 3
        ? 27
        : 19;
function fitPct(text: string, avail: number, startX: number, compact: boolean) {
  if (!compact && avail >= startX + pctW(text, 11) + 6) return { fs: 11 as const, left: startX };
  if (avail >= startX + pctW(text, 9) + (compact ? 4 : 6)) return { fs: 9 as const, left: startX };
  return null;
}

export function GanttBar({
  placement,
  cls,
  onOpen,
  selected = false,
  lagDays,
  progress,
  gw,
}: {
  placement: GtPlacement | null;
  cls: string;
  onOpen?: () => void;
  selected?: boolean;
  lagDays?: number;
  progress: number | null;
  gw?: number;
}) {
  if (!placement) return null;
  const handleClick = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
    onOpen?.();
  };
  if (placement.kind === 'bar') {
    const isNode = cls.includes('gt-nbar');
    const startX = placement.contL ? 16 : 8;
    const innerW = Math.max(placement.width - 2, 0);
    if (isNode) {
      const isDone = cls.includes('is-done');
      const isLate = cls.includes('is-late');
      const isSoon = cls.includes('is-soon');
      const isRun = cls.includes('is-run');
      const isIdle = cls.includes('is-idle');
      const pct = isDone ? 100 : progress != null ? clampPct(progress) : 0;
      const label = isLate ? '已延期' : isSoon ? '快延期' : '';
      const pctTxt = `${pct}%`;
      const fillPx = Math.round((innerW * pct) / 100);
      const pctFit =
        pct > 0 && !label && (isDone || (isRun && !isIdle))
          ? fitPct(pctTxt, fillPx, placement.contL ? 14 : 4, true)
          : null;
      const labelLeft = gw !== undefined && placement.left + placement.width > gw - 84;
      return (
        <button
          type="button"
          className={`gt-bar gt-jump ${cls}${selected ? ' is-sel' : ''}`}
          aria-pressed={selected || undefined}
          style={{ left: placement.left, width: placement.width }}
          onClick={handleClick}
        >
          {!isIdle && pct > 0 && <i className="gt-fill" style={{ width: `${pct}%` }} />}
          {pctFit && (
            <span className="gt-pct is-sm" style={{ left: pctFit.left }}>
              {pctTxt}
            </span>
          )}
          {label && (
            <span className={`gt-nlabel${labelLeft ? ' is-left' : ''}`}>{label}</span>
          )}
          {placement.contL && <span className="gt-cont gt-cont-l">◂</span>}
          {placement.contR && <span className="gt-cont gt-cont-r">▸</span>}
        </button>
      );
    }
    let pct = progress != null ? clampPct(progress) : null;
    if (cls.includes('is-done')) pct = 100;
    const fillPx = pct != null ? Math.round((innerW * pct) / 100) : 0;
    const pctTxt = pct != null ? `${pct}%` : '—';
    const pctFit =
      pct == null
        ? fitPct('—', innerW, startX, false)
        : pct > 0
          ? fitPct(pctTxt, fillPx, startX, false)
          : null;
    const pctInside = pctFit != null && pct != null && pct > 0;
    const pctHtml: ReactNode = pctFit ? (
      <span
        className={`gt-pct${pctFit.fs === 9 ? ' is-sm' : ''}${pct == null ? ' is-muted' : ''}`}
        style={{ left: pctFit.left }}
      >
        {pctTxt}
      </span>
    ) : null;
    const isAlert = cls.includes('is-alert');
    const isSoon = cls.includes('is-soon');
    const tagTxt = isAlert ? '已延期' : isSoon ? '快延期' : '';
    const tagCls = isSoon ? ' soon' : '';
    const tagW = 36;
    let tagHtml: ReactNode = null;
    if (tagTxt) {
      if (innerW - fillPx >= tagW + 12) {
        tagHtml = (
          <span className={`gt-lagt on-track${tagCls}`} style={{ left: fillPx + 8 }}>
            {tagTxt}
          </span>
        );
      } else if (
        pctInside &&
        pctFit &&
        pct != null &&
        fillPx >= startX + pctW(pctTxt, pctFit.fs) + 6 + tagW + 8
      ) {
        tagHtml = (
          <span className="gt-lagt in-fill" style={{ right: 8 }}>
            {tagTxt}
          </span>
        );
      } else {
        tagHtml = (
          <span
            className={`gt-lagt is-out${tagCls}`}
            style={{ left: 'calc(100% + 8px)' }}
          >
            {tagTxt}
          </span>
        );
      }
    }
    return (
      <button
        type="button"
        className={`gt-bar gt-jump ${cls}${selected ? ' is-sel' : ''}`}
        aria-pressed={selected || undefined}
        style={{ left: placement.left, width: placement.width }}
        onClick={handleClick}
      >
        {pct != null && pct > 0 && (
          <i className="gt-fill" style={{ width: `${pct}%` }} />
        )}
        {pctHtml}
        {tagHtml}
        {placement.contL && <span className="gt-cont gt-cont-l">◂</span>}
        {placement.contR && <span className="gt-cont gt-cont-r">▸</span>}
      </button>
    );
  }
  const markLabel =
    cls.includes('is-late') || cls.includes('is-alert')
      ? '已延期'
      : cls.includes('is-soon')
        ? '快延期'
        : '';
  const markLeft = gw !== undefined && placement.left + 16 > gw - 84;
  return (
    <button
      type="button"
      className={`gt-mark gt-jump ${cls}${selected ? ' is-sel' : ''}`}
      aria-pressed={selected || undefined}
      style={{ left: placement.left }}
      onClick={handleClick}
    >
      <span className="gt-dia" />
      {markLabel && (
        <span className={`gt-nlabel${markLeft ? ' is-left' : ''}`}>{markLabel}</span>
      )}
    </button>
  );
}

export function GanttDoneNode({
  node,
  code,
  V,
  selected = false,
  onOpen,
}: {
  node: GanttNode;
  code: string;
  V: GanttView;
  selected?: boolean;
  onOpen?: () => void;
}) {
  const as = node.actualStart;
  const ad = node.actual;
  const actR =
    as && ad && isIsoDate(as) && isIsoDate(ad) && as <= ad ? gtRange(as, ad, V) : null;
  const planR = node.pstart && node.plan ? gtRange(node.pstart, node.plan, V) : null;
  const dayX =
    ad && !as && isIsoDate(ad) && ad >= V.clipStart && ad <= V.clipEnd
      ? (dayNum(ad) - dayNum(V.start)) * V.px + V.px / 2
      : null;
  if (!actR && dayX === null && !planR) {
    const fallback = gtPlacement(node.pstart, node.plan, node.plan, V);
    if (fallback) {
      return (
        <GanttBar
          placement={fallback}
          cls="gt-nbar is-done"
          selected={selected}
          progress={100}
          gw={V.gw}
          onOpen={onOpen}
        />
      );
    }
    return (
      <span className="gt-doneout" data-code={code}>
        已完成
      </span>
    );
  }
  const handleClick = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
    onOpen?.();
  };
  const solo = !actR && dayX === null;
  const doneFit = actR ? fitPct('100%', actR.width, 4, true) : null;
  return (
    <>
      {planR && (
        <button
          type="button"
          className={`gt-bar gt-jump gt-planbar${solo ? ' is-solo' : ''}${selected ? ' is-sel' : ''}`}
          aria-pressed={selected || undefined}
          data-code={code}
          style={{ left: planR.left, width: planR.width }}
          aria-label={`计划条 ${node.pstart} 至 ${node.plan}`}
          onClick={handleClick}
        />
      )}
      {actR ? (
        <button
          type="button"
          className={`gt-bar gt-jump gt-actbar${selected ? ' is-sel' : ''}`}
          aria-pressed={selected || undefined}
          data-code={code}
          data-act="1"
          style={{ left: actR.left, width: actR.width }}
          aria-label={`实际条 ${as} 至 ${ad}`}
          onClick={handleClick}
        >
          {doneFit && (
            <span className="gt-pct is-sm" style={{ left: doneFit.left }}>
              100%
            </span>
          )}
        </button>
      ) : dayX !== null ? (
        <button
          type="button"
          className={`gt-actmark gt-jump${selected ? ' is-sel' : ''}`}
          aria-pressed={selected || undefined}
          data-code={code}
          data-actday={ad}
          style={{ left: dayX - 8 }}
          aria-label={`单日完成标记 ${ad}`}
          onClick={handleClick}
        >
          <i />
        </button>
      ) : null}
    </>
  );
}

type GanttMonthSeg = { key: string; y: number; m: number; start: string; end: string };

function ganttMonths(first: string, last: string): GanttMonthSeg[] {
  const out: GanttMonthSeg[] = [];
  let y = Number(first.slice(0, 4));
  let m = Number(first.slice(5, 7));
  const endKey = last.slice(0, 7);
  for (;;) {
    const ms = gtDate(y, m, 1);
    const me = gtDate(y, m, daysInMonth(y, m));
    const key = `${y}-${String(m).padStart(2, '0')}`;
    out.push({
      key,
      y,
      m,
      start: ms < first ? first : ms,
      end: me > last ? last : me,
    });
    if (key === endKey) break;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export function GanttHead({ V, today, focus }: { V: GanttView; today: string; focus: GanttFocus | null }) {
  const x = (iso: string) => Math.round((dayNum(iso) - dayNum(V.first)) * V.px);
  const w = (s: string, e: string) => Math.round((dayNum(e) - dayNum(s) + 1) * V.px);
  const months = ganttMonths(V.first, V.last);
  const labelW = (s: string, fs: number) =>
    [...s].reduce((a, ch) => a + (ch.charCodeAt(0) > 127 ? fs : fs * 0.6), 0);
  // 放不下完整标签的单元格不输出文字，避免溢出压到相邻月份或裁成半字
  const labelFit = (mo: GanttMonthSeg, label: string, fs: number, cw: number, pad: number) => {
    if (cw >= labelW(label, fs) + pad) return { cls: '', text: label };
    const ms = gtDate(mo.y, mo.m, 1);
    const me = gtDate(mo.y, mo.m, daysInMonth(mo.y, mo.m));
    return {
      cls: `${mo.start > ms ? ' is-lclip' : ''}${mo.end < me ? ' is-rclip' : ''}`,
      text: '',
    };
  };
  const monthHeads = months.map((mo) => {
    const label = `${mo.y} 年 ${mo.m} 月`;
    const { cls, text } = labelFit(mo, label, 12, w(mo.start, mo.end), 18);
    return (
      <div
        key={mo.key}
        className={`gt-rh-mo${ganttFocusHit(focus, mo.start, mo.end) ? ' is-focus' : ''}${cls}`}
        style={{ left: x(mo.start), width: w(mo.start, mo.end) }}
      >
        {text}
      </div>
    );
  });
  if (V.scale === 'month') {
    const days: ReactNode[] = [];
    for (let i = 0; i < V.span; i++) {
      const iso = addDays(V.first, i);
      const focusCls = ganttFocusHit(focus, iso, iso) ? ' is-focus' : '';
      days.push(
        <div key={iso} className={`gt-rh-day${iso === today ? ' is-today' : ''}${focusCls}`}>
          <b>{Number(iso.slice(8, 10))}</b>
          <span>{GT_WD[gtDow(iso)]}</span>
        </div>,
      );
    }
    return (
      <div className="gt-rhead" id="gt-rhead">
        <div className="gt-rh-top">{monthHeads}</div>
        <div className="gt-rh-days">{days}</div>
      </div>
    );
  }
  if (V.scale === 'quarter') {
    const weeks = Math.ceil(V.span / 7);
    const wks: ReactNode[] = [];
    for (let wi = 0; wi < weeks; wi++) {
      const w0 = addDays(V.first, wi * 7);
      const w1raw = addDays(w0, 6);
      const w1 = w1raw > V.last ? V.last : w1raw;
      const isT = today >= w0 && today <= w1;
      const lab = `${Number(w0.slice(5, 7))}/${Number(w0.slice(8, 10))}`;
      wks.push(
        <div
          key={wi}
          className={`gt-rh-wk${isT ? ' is-today' : ''}`}
          style={{ left: x(w0), width: w(w0, w1) }}
        >
          {lab}
        </div>,
      );
    }
    return (
      <div className="gt-rhead" id="gt-rhead">
        <div className="gt-rh-top">{monthHeads}</div>
        <div className="gt-rh-days rh-abs">{wks}</div>
      </div>
    );
  }
  const cells: ReactNode[] = months.map((mo) => {
    const isTm = mo.key === today.slice(0, 7);
    const label = `${mo.m} 月`;
    const lo = Math.round((dayNum(mo.start) - dayNum(V.first)) * V.px);
    const hi = Math.round((dayNum(mo.end) - dayNum(V.first) + 1) * V.px);
    const { cls, text } = labelFit(mo, label, 11, hi - lo, 6);
    return (
      <div
        key={mo.key}
        className={`gt-rh-mo2${isTm ? ' is-today' : ''}${
          ganttFocusHit(focus, mo.start, mo.end) ? ' is-focus' : ''
        }${cls}`}
        style={{ left: lo, width: hi - lo }}
      >
        {text}
      </div>
    );
  });
  return (
    <div className="gt-rhead" id="gt-rhead">
      <div className="gt-rh-month">{V.label}</div>
      <div className="gt-rh-days rh-abs">{cells}</div>
    </div>
  );
}

export function GanttFocusOverlay({
  V,
  focus,
  leftOff,
}: {
  V: GanttView;
  focus: GanttFocus | null;
  leftOff: number;
}) {
  const band = ganttFocusBand(focus, V, leftOff);
  const yearDay = V.scale === 'year' && !!focus && focus.from === focus.to;
  return (
    <div
      className={`gt-focus${yearDay ? ' is-year-day' : ''}`}
      id="gt-focus"
      aria-hidden="true"
      hidden={!band}
      style={band ? { left: band.left, width: band.width } : undefined}
    />
  );
}

function GanttLines({ V, leftOff }: { V: GanttView; leftOff: number }) {
  const lines: ReactNode[] = [];
  let isAbs = false;
  const monthLines = () =>
    ganttMonths(V.first, V.last)
      .filter((mo) => mo.start > V.first)
      .map((mo) => (
        <i
          key={`m-${mo.key}`}
          className="mo"
          style={{ left: Math.round((dayNum(mo.start) - dayNum(V.first)) * V.px) }}
        />
      ));
  if (V.scale === 'month') {
    for (let li = 0; li < V.span; li++) lines.push(<i key={li} />);
  } else if (V.scale === 'quarter') {
    isAbs = true;
    lines.push(...monthLines());
    const weeks = Math.ceil(V.span / 7);
    for (let qi = 1; qi < weeks; qi++) {
      lines.push(<i key={`w${qi}`} style={{ left: qi * 7 * V.px }} />);
    }
  } else {
    isAbs = true;
    lines.push(...monthLines());
  }
  return (
    <div
      className={`gt-lines${isAbs ? ' is-abs' : ''}`}
      id="gt-lines"
      aria-hidden="true"
      style={{ left: leftOff, width: V.gw }}
    >
      {lines}
    </div>
  );
}

export function GanttRows({
  projects,
  open,
  hideDone,
  today,
  V,
  leftHidden = false,
  hideLeft = false,
  closedGroups = {},
  selection = null,
  onSelectProject,
  onSelectNode,
  onToggleProject,
  onToggleGroup,
  onOpenProject,
  followedIds,
  onToggleFollow,
}: {
  projects: GanttProject[];
  open: Record<number, boolean>;
  hideDone: boolean;
  today: string;
  V: GanttView;
  leftHidden?: boolean;
  hideLeft?: boolean;
  closedGroups?: Record<string, boolean>;
  selection?: GanttSelection | null;
  onSelectProject: (projectId: number) => void;
  onSelectNode: (projectId: number, seq: number) => void;
  onToggleProject: (projectId: number) => void;
  onToggleGroup?: (key: string) => void;
  onOpenProject?: (projectId: number, nodeNo?: number, lagOnly?: boolean) => void;
  followedIds?: ReadonlySet<number>;
  onToggleFollow?: (projectId: number, followed: boolean) => void;
}) {
  const visible = visibleGanttProjects(projects, hideDone);
  if (visible.length === 0) {
    return (
      <div className="gt-row gt-empty-row">
        {!hideLeft && (
          <div className="gt-l">
            <span className="gt-empty">没有未完成项目</span>
          </div>
        )}
        <div className="gt-r">
          {hideLeft && <span className="gt-empty">没有未完成项目</span>}
        </div>
      </div>
    );
  }
  const rows: ReactNode[] = [];
  visible.forEach((p, pi) => {
    const isOpen = !!open[p.id];
    const pSelected = selection?.kind === 'project' && selection.id === p.id;
    const pcls = projectBarClass(p, today);
    const pAlert = pcls.includes('is-alert')
      ? ' is-alert'
      : pcls.includes('is-soon')
        ? ' is-soon'
        : '';
    const pDone = p.status === '已完成';
    const pPlacement = gtPlacement(p.planStart, p.planEnd, p.planEnd, V);
    const pDoneOut = pDone && !pPlacement;
    const projectOwner = ownerDisplay(p.owner, p.ownerRole);
    const firstLagSeq = p.nodes
      .filter((n) => gtNodeOverdue(n, today))
      .sort((a, b) => a.seq - b.seq)[0]?.seq;
    rows.push(
      <div
        key={`p-${p.id}`}
        className={`gt-row gt-prow${pAlert}${pSelected ? ' is-sel' : ''}`}
        data-code={p.code}
        aria-selected={pSelected || undefined}
        tabIndex={hideLeft ? 0 : undefined}
        onClick={() => onSelectProject(p.id)}
        onKeyDown={
          hideLeft
            ? (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelectProject(p.id);
                }
              }
            : undefined
        }
      >
        {!hideLeft && (
        <div className="gt-l">
          <span className="gt-c gt-c-arrow">
            <button
              type="button"
              className="gt-exp"
              aria-expanded={isOpen}
              aria-label={`${isOpen ? '收起' : '展开'} ${p.name} 节点`}
              onClick={(event) => {
                event.stopPropagation();
                onToggleProject(p.id);
              }}
            >
              {isOpen ? '▾' : '▸'}
            </button>
          </span>
          <span className="gt-c gt-c-seq code">{pi + 1}</span>
          <span className="gt-c gt-c-pname">
            <button
              type="button"
              className="gt-name gt-jump"
              onClick={(event) => {
                event.stopPropagation();
                onSelectProject(p.id);
              }}
            >
              {p.name}
            </button>
            {pSelected && onToggleFollow && (() => {
              const followed = followedIds?.has(p.id) ?? false;
              return (
                <button
                  type="button"
                  className={`gantt-star${followed ? ' is-on' : ''}`}
                  aria-pressed={followed}
                  aria-label={followed ? '取消关注' : '关注'}
                  onClick={(event) => {
                    event.stopPropagation();
                    void Promise.resolve(onToggleFollow(p.id, !followed)).catch(() => {});
                  }}
                >
                  <StarIcon filled={followed} size={12} />
                  <span>{followed ? '已关注' : '关注'}</span>
                </button>
              );
            })()}
            {p.lag > 0 && p.status !== '已完成' && (
              <button
                type="button"
                className="gt-lag"
                aria-label={`查看 ${p.name} 滞后节点`}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenProject?.(p.id, firstLagSeq, true);
                }}
              >
                {p.lag}
              </button>
            )}
          </span>
          {!leftHidden && (
            <>
              <span
                className={`gt-c gt-c-owner${projectOwner === '—' ? ' muted' : ''}`}
                title={projectOwner}
              >
                {projectOwner}
              </span>
              <span className="gt-c gt-c-ps">
                {p.planStart ? p.planStart : <span className="muted">—</span>}
              </span>
              <span className="gt-c gt-c-pe">
                <GanttDateCell value={p.planEnd} flag={planFlag(p, today)} />
              </span>
              <span className="gt-c gt-c-ae">
                {p.actual ? p.actual : <span className="muted">—</span>}
              </span>
            </>
          )}
          <span className="gt-c gt-c-pg num">{p.progress}</span>
          {!leftHidden && (
            <span className="gt-c gt-c-st">
              <span className={`badge ${STATUS_CLASS[p.status] ?? 'st-stop'}`}>{statusLabel(p.status)}</span>
            </span>
          )}
        </div>
        )}
        <div className="gt-r">
          {pDoneOut ? (
            <span className="gt-doneout" data-code={p.code}>
              已完成
            </span>
          ) : (
            <GanttBar
              placement={pPlacement}
              cls={pcls}
              selected={pSelected}
              lagDays={p.lag}
              progress={pDone ? 100 : p.progressPct}
              gw={V.gw}
              onOpen={() => onSelectProject(p.id)}
            />
          )}
        </div>
      </div>,
    );
    if (!isOpen) return;
    visibleGanttGroups(p.nodes, hideDone).forEach(({ stage, nodes }) => {
      const groupKey = `${p.id}:${stage.key}`;
      const closed = !!closedGroups[groupKey];
      const stageNodes = p.nodes
        .filter((n) => n.seq >= stage.from && n.seq <= stage.to)
        .map((n) => ({ ...ganttNodeToProjectNode(n), phase: stage.name }));
      const range = phasePlanRange(stageNodes, stage.name);
      const stageState = phaseState(stageNodes, stage.name, today);
      const counts = phaseCounts(stageNodes, stage.name);
      const firstStageSeq = stageNodes.length
        ? Math.min(...stageNodes.map((n) => n.node_no))
        : undefined;
      const hasFullRange =
        range.start !== null && range.end !== null && range.start <= range.end;
      const stagePlacement =
        hasFullRange && range.start !== null && range.end !== null
          ? gtRange(range.start, range.end, V)
          : null;
      const rangeText = phaseRangeText(range);
      const stageTip = `${stage.name} · ${rangeText} · 已完成 ${counts.completed}／${counts.applicable}`;
      rows.push(
        <div key={`g-${p.id}-${stage.key}`} className="gt-row gt-grow">
          {!hideLeft && (
          <div className="gt-l">
            <div className="gt-glabel" onClick={() => onToggleGroup?.(groupKey)}>
              <button
                type="button"
                className="gt-gchev-btn"
                aria-expanded={!closed}
                aria-label={`${closed ? '展开' : '收起'} ${stage.name} 分组`}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleGroup?.(groupKey);
                }}
              >
                <i className="gt-gchev" aria-hidden="true">
                  {closed ? '▸' : '▾'}
                </i>
              </button>
              <button
                type="button"
                className="gt-gname-btn"
                aria-label={`查看 ${stage.name} 阶段节点`}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenProject?.(p.id, firstStageSeq);
                }}
              >
                <span className="gt-gname">{stage.name}</span>
                <span className="gt-gspan">{stage.span}</span>
              </button>
              {!hasFullRange && <span className="gt-grange">{rangeText}</span>}
            </div>
          </div>
          )}
          <div className="gt-r">
            {stagePlacement && (
              <button
                type="button"
                className={`gt-bar gt-jump gt-sbar ${STAGE_STATE_CLASS[stageState]}`}
                style={{ left: stagePlacement.left, width: stagePlacement.width }}
                title={stageTip}
                aria-label={`${stage.name} 阶段条 ${rangeText} 已完成 ${counts.completed}／${counts.applicable}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenProject?.(p.id, firstStageSeq);
                }}
              />
            )}
          </div>
        </div>,
      );
      if (closed) return;
      nodes.forEach((n) => {
        const late = gtNodeOverdue(n, today);
        const soon = !late && gtNodeDueSoon(n, today);
        const ncls = nodeBarClass(n, late, soon);
        const nProgress =
          n.status === '已完成'
            ? 100
            : n.status === '未开始' || n.status === '不适用'
              ? null
              : (n.nodeProgress ?? 0);
        const nPlacement = gtPlacement(n.pstart, n.plan, n.plan, V);
        const nodeOwner = ownerDisplay(n.owner, n.ownerRole);
        const nSelected =
          selection?.kind === 'node' &&
          selection.projectId === p.id &&
          selection.seq === n.seq;
        rows.push(
          <div
            key={`n-${p.id}-${n.seq}`}
            className={`gt-row gt-nrow${nSelected ? ' is-sel' : ''}`}
            data-code={p.code}
            data-seq={n.seq}
            tabIndex={0}
            aria-selected={nSelected || undefined}
            onClick={() => onSelectNode(p.id, n.seq)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onSelectNode(p.id, n.seq);
              }
            }}
          >
            {!hideLeft && (
            <div className="gt-l">
              <span className="gt-c gt-c-arrow" />
              <span className="gt-c gt-c-seq">#{n.seq}</span>
              <span className="gt-c gt-c-nname">{n.name}</span>
              {!leftHidden && (
                <>
                  <span
                    className={`gt-c gt-c-owner${n.owner ? '' : ' muted'}`}
                    title={nodeOwner}
                  >
                    {nodeOwner}
                  </span>
                  <span className="gt-c gt-c-ps">
                    {n.pstart ? n.pstart : <span className="muted">—</span>}
                  </span>
                  <span className={`gt-c gt-c-pe${late ? ' date-overdue' : soon ? ' date-soon' : ''}`}>
                    {n.plan ? n.plan : <span className="muted">—</span>}
                  </span>
                  <span className="gt-c gt-c-ae">
                    {n.actual ? n.actual : <span className="muted">—</span>}
                  </span>
                </>
              )}
              <span className="gt-c gt-c-pg num">{formatNodeProgress(n)}</span>
              {!leftHidden && (
                <span className="gt-c gt-c-st">
                  <span className={`nbadge ${NODE_CLASS[n.status] ?? 'nd-idle'}`}>
                    {n.status}
                  </span>
                </span>
              )}
            </div>
            )}
            <div className="gt-r">
              {n.status === '已完成' ? (
                <GanttDoneNode
                  node={n}
                  code={p.code}
                  V={V}
                  selected={nSelected}
                  onOpen={() => onSelectNode(p.id, n.seq)}
                />
              ) : (
                <GanttBar
                  placement={nPlacement}
                  cls={ncls}
                  selected={nSelected}
                  progress={nProgress}
                  gw={V.gw}
                  onOpen={() => onSelectNode(p.id, n.seq)}
                />
              )}
            </div>
          </div>,
        );
      });
    });
  });
  return <>{rows}</>;
}

const NODE_BADGE_CLASS: Record<NodeStatus, string> = {
  已完成: 'st-done',
  进行中: 'st-run',
  未开始: 'st-follow',
  不适用: 'st-stop',
};

function findSelected(
  projects: GanttProject[],
  selection: GanttSelection | null,
): { project: GanttProject; node: GanttNode | null } | null {
  if (!selection) return null;
  if (selection.kind === 'project') {
    const project = projects.find((p) => p.id === selection.id);
    return project ? { project, node: null } : null;
  }
  const project = projects.find((p) => p.id === selection.projectId);
  const node = project?.nodes.find((n) => n.seq === selection.seq) ?? null;
  return project && node ? { project, node } : null;
}

export function ganttNodeToProjectNode(node: GanttNode): ProjectNode {
  return {
    node_no: node.seq,
    name: node.name,
    phase: node.phase,
    owner_role: node.ownerRole,
    owner_name: node.owner,
    owner_account_id: node.ownerAccountId ?? null,
    updated_by: null,
    status: node.status,
    plan_start_date: node.pstart || null,
    plan_date: node.plan || null,
    actual_start_date: node.actualStart || null,
    actual_date: node.actual || null,
    node_progress: node.nodeProgress,
    material_url: node.materialUrl ?? null,
    reviewer_account_id: node.reviewerAccountId ?? null,
    reviewer_name: node.reviewerName ?? null,
    attachments: node.attachments ?? [],
  };
}

export function ganttNodeEditForm(node: GanttNode): NodeEditForm {
  return nodeEditFormFromNode(ganttNodeToProjectNode(node));
}

export type GanttNodeEditResult =
  | { ok: true; project: GanttProject }
  | { ok: false; error: string };

export async function saveGanttNodeEdit(
  projectId: number,
  seq: number,
  form: NodeEditForm,
  options?: { member?: boolean },
): Promise<GanttNodeEditResult> {
  const result = await submitNodeEdit(projectId, seq, form, options);
  return result.ok
    ? { ok: true, project: toGanttProject(result.detail.project, result.detail.nodes) }
    : result;
}

export function applySavedGanttProject(
  projects: GanttProject[],
  updated: GanttProject,
): GanttProject[] {
  return projects.map((p) => (p.id === updated.id ? updated : p));
}

export function bindGanttEscape(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  dialogOpen: boolean,
  onClear: () => void,
): () => void {
  if (dialogOpen) return () => {};
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented) onClear();
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}

export function bindGanttFocusEscape(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  active: boolean,
  dialogOpen: boolean,
  onExit: () => void,
): () => void {
  if (!active || dialogOpen) return () => {};
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented) onExit();
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}

export function GanttQuickPanel({
  projects,
  selection,
  onOpenProject,
  onEditNode,
  onToggle,
  canEditNode,
}: {
  projects: GanttProject[];
  selection: GanttSelection | null;
  onOpenProject: (projectId: number) => void;
  onEditNode: (projectId: number, seq: number) => void;
  onToggle: () => void;
  canEditNode?: (project: GanttProject, node: GanttNode) => boolean;
}) {
  const target = findSelected(projects, selection);
  const project = target?.project ?? null;
  const node = target?.node ?? null;
  const nextNode = project && !node ? nextUnfinishedNode(project.nodes) : null;
  return (
    <aside className="gt-panel" aria-label="速览">
      <div className="gt-panel-hd">
        <strong>速览</strong>
        <button
          type="button"
          className="gt-panel-collapse"
          aria-label="收起速览"
          onClick={onToggle}
        >
          收起
        </button>
      </div>
      {!project ? (
        <div className="gt-panel-bd">
          <p className="gt-panel-hint">点左侧项目行或节点行查看速览</p>
        </div>
      ) : node ? (
        <div className="gt-panel-bd gt-qp">
          <div className="gt-qp-title">{project.name}</div>
          <div className="gt-qp-sub">{nodeIdentity(node)}</div>
          <dl className="gt-qp-list">
            <div>
              <dt>状态</dt>
              <dd>
                <span className={`badge ${NODE_BADGE_CLASS[node.status] ?? 'st-follow'}`}>
                  {node.status}
                </span>
              </dd>
            </div>
            <div>
              <dt>负责人</dt>
              <dd>{ownerDisplay(node.owner, node.ownerRole)}</dd>
            </div>
            <div>
              <dt>进度%</dt>
              <dd>{formatNodeProgress(node)}</dd>
            </div>
            <div>
              <dt>计划开始日</dt>
              <dd>{node.pstart || '—'}</dd>
            </div>
            <div>
              <dt>计划完成日</dt>
              <dd>{node.plan || '—'}</dd>
            </div>
            <div>
              <dt>实际开始日</dt>
              <dd>{node.actualStart || '—'}</dd>
            </div>
            <div>
              <dt>实际完成日</dt>
              <dd>{node.actual || '—'}</dd>
            </div>
          </dl>
          <div className="gt-qp-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={
                project.status === '停止' || (canEditNode ? !canEditNode(project, node) : false)
              }
              onClick={() => {
                if (project.status === '停止' || (canEditNode && !canEditNode(project, node))) {
                  return;
                }
                onEditNode(project.id, node.seq);
              }}
            >
              编辑节点
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => onOpenProject(project.id)}
            >
              查看项目
            </button>
          </div>
        </div>
      ) : (
        <div className="gt-panel-bd gt-qp">
          <div className="gt-qp-title">{project.name}</div>
          <div className="gt-qp-sub">
            {project.code} · {project.model || '—'}
          </div>
          <dl className="gt-qp-list">
            <div>
              <dt>状态</dt>
              <dd>
                <span className={`badge ${STATUS_CLASS[project.status] ?? 'st-stop'}`}>
                  {statusLabel(project.status)}
                </span>
              </dd>
            </div>
            <div>
              <dt>当前阶段</dt>
              <dd>{project.currentStage ? stageLabel(project.currentStage) : '—'}</dd>
            </div>
            <div>
              <dt>负责人</dt>
              <dd>{ownerDisplay(project.owner, project.ownerRole)}</dd>
            </div>
            <div>
              <dt>进度%</dt>
              <dd>{project.progress}</dd>
            </div>
            <div>
              <dt>滞后节点数</dt>
              <dd>{project.lag}</dd>
            </div>
            <div>
              <dt>计划开始日</dt>
              <dd>{project.planStart || '—'}</dd>
            </div>
            <div>
              <dt>计划完成日</dt>
              <dd>{project.planEnd || '—'}</dd>
            </div>
            <div>
              <dt>实际完成日</dt>
              <dd>{project.actual || '—'}</dd>
            </div>
            {project.riskNote && (
              <div>
                <dt>风险备注</dt>
                <dd>{project.riskNote}</dd>
              </div>
            )}
            <div>
              <dt>下一个未完成节点</dt>
              <dd>
                {nextNode
                  ? `#${nextNode.seq} ${nextNode.name} · ${nextNode.plan || '—'}`
                  : '全部完成'}
              </dd>
            </div>
          </dl>
          <div className="gt-qp-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onOpenProject(project.id)}
            >
              查看详情
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}

type NodeEditState = {
  projectId: number;
  node: GanttNode;
  form: NodeEditForm;
  error: string | null;
  saving: boolean;
};

export function GanttBoard({
  projects,
  today,
  onOpenProject,
  onProjectSaved,
  user = null,
  accounts = [],
  accountsError = null,
  staffOptions = [],
  onRetryAccounts,
  followedIds,
  onToggleFollow,
}: {
  projects: GanttProject[];
  today: string;
  onOpenProject: (projectId: number, nodeNo?: number, lagOnly?: boolean) => void;
  onProjectSaved?: (project: GanttProject) => void;
  user?: AuthUser | null;
  accounts?: Account[];
  accountsError?: string | null;
  staffOptions?: StaffOption[];
  onRetryAccounts?: () => void;
  followedIds?: ReadonlySet<number>;
  onToggleFollow?: (projectId: number, followed: boolean) => void;
}) {
  const member = user?.role === 'member';
  const canEditNode = (project: GanttProject, node: GanttNode) =>
    project.status !== '停止' &&
    (!member || (user?.id !== undefined && node.ownerAccountId === user.id));
  const [ui, dispatch] = useReducer(ganttUiReducer, today, (t) =>
    initialGanttUi(t, loadGanttUi()),
  );
  useEffect(() => {
    saveGanttUi(ui);
  }, [ui]);
  const [focusMode, setFocusMode] = useState(false);
  const exitFocusRef = useRef<HTMLButtonElement>(null);
  const savedScrollRef = useRef<number | null>(null);
  const { scale, anchor, open, closedGroups, hideDone, selection } = ui;
  const { leftHidden, panelOpen } = ganttChrome(ui, focusMode);
  const [scrollWidth, setScrollWidth] = useState(0);
  const [focus, setFocus] = useState<GanttFocus | null>(null);
  const pendingScroll = useRef(false);
  const [edit, setEdit] = useState<NodeEditState | null>(null);
  const editOpen = edit !== null;
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const followPendingRef = useRef<Set<number>>(new Set());
  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    };
  }, []);

  function handleToggleFollowClick(projectId: number, followed: boolean) {
    if (!onToggleFollow || followPendingRef.current.has(projectId)) return;
    followPendingRef.current.add(projectId);
    void Promise.resolve(onToggleFollow(projectId, followed))
      .catch((err: unknown) => {
        setToast(apiErrorMessage(err, '操作失败'));
        if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
        toastTimerRef.current = setTimeout(() => setToast(null), 2600);
      })
      .finally(() => followPendingRef.current.delete(projectId));
  }
  const scrollRef = useRef<HTMLDivElement>(null);
  const toggleFocus = () => {
    if (focusMode) {
      setFocusMode(false);
      return;
    }
    savedScrollRef.current = scrollRef.current ? scrollRef.current.scrollLeft : null;
    setFocusMode(true);
  };
  useEffect(() => {
    if (!focusMode) return;
    exitFocusRef.current?.focus();
  }, [focusMode]);
  useEffect(() => {
    if (focusMode || savedScrollRef.current === null) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollLeft = savedScrollRef.current;
    savedScrollRef.current = null;
  }, [focusMode, scrollWidth]);
  const [headPanning, setHeadPanning] = useState(false);
  const headPanRef = useRef<ReturnType<typeof ganttHeadPanStart> | null>(null);
  const headPanPointer = useRef<number | null>(null);
  const onHeadPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as Element | null;
    if (!target?.closest?.('#gt-rhead')) return;
    const el = scrollRef.current;
    if (!el) return;
    headPanRef.current = ganttHeadPanStart(e.clientX, el.scrollLeft);
    headPanPointer.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // pointer capture unavailable; moves over the body still track the drag
    }
  };
  const onHeadPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pan = headPanRef.current;
    const el = scrollRef.current;
    if (!pan || headPanPointer.current !== e.pointerId || !el) return;
    if (e.buttons === 0) {
      headPanRef.current = null;
      headPanPointer.current = null;
      return;
    }
    const next = ganttHeadPanMove(pan, e.clientX, el.scrollWidth, el.clientWidth);
    if (next.scrollLeft === null) return;
    e.preventDefault();
    if (!pan.active) {
      pendingScroll.current = false;
      if (typeof window !== 'undefined' && typeof window.getSelection === 'function') {
        window.getSelection()?.removeAllRanges();
      }
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // pointer capture unavailable; window drag still works while over header
      }
      setHeadPanning(true);
    }
    headPanRef.current = next.pan;
    el.scrollLeft = next.scrollLeft;
  };
  const endHeadPan = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (headPanPointer.current !== e.pointerId) return;
    const active = headPanRef.current?.active === true;
    headPanRef.current = null;
    headPanPointer.current = null;
    if (active) setHeadPanning(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // pointer capture unavailable
    }
  };
  const toggleProject = (id: number) => dispatch({ type: 'project', id });
  const toggleGroup = (key: string) => dispatch({ type: 'group', key });
  const selectProject = (id: number) => {
    const project = projects.find((p) => p.id === id);
    const anchor = project ? ganttProjectAnchor(project) : null;
    const deselect = selection?.kind === 'project' && selection.id === id;
    if (anchor && !deselect) {
      setFocus(null);
      pendingScroll.current = true;
    }
    dispatch({ type: 'selectProject', id, anchor });
  };
  const selectNode = (projectId: number, seq: number) =>
    dispatch({ type: 'selectNode', projectId, seq });
  const visibleSelection =
    selection && ganttSelectionVisible(projects, ui, selection) ? selection : null;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setScrollWidth(el.clientWidth);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (selection && !ganttSelectionVisible(projects, ui, selection)) {
      dispatch({ type: 'clearSelection' });
    }
  }, [projects, ui, selection]);

  useEffect(
    () => bindGanttEscape(window, editOpen || focusMode, () => dispatch({ type: 'clearSelection' })),
    [editOpen, focusMode],
  );
  useEffect(
    () => bindGanttFocusEscape(window, focusMode, editOpen, () => setFocusMode(false)),
    [focusMode, editOpen],
  );

  const openEditNode = (projectId: number, seq: number) => {
    const target = findSelected(projects, { kind: 'node', projectId, seq });
    if (!target || !target.node || !canEditNode(target.project, target.node)) return;
    setEdit({
      projectId,
      node: target.node,
      form: ganttNodeEditForm(target.node),
      error: null,
      saving: false,
    });
  };

  const saveEdit = async () => {
    if (!edit || edit.saving) return;
    const current = edit;
    setEdit({ ...current, saving: true, error: null });
    const result = await saveGanttNodeEdit(current.projectId, current.node.seq, current.form, {
      member,
    });
    if (result.ok) {
      onProjectSaved?.(result.project);
      setEdit(null);
      setToast(NODE_SAVED_TOAST);
      if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => setToast(null), 2600);
    } else {
      setEdit((cur) => (cur ? { ...cur, saving: false, error: result.error } : cur));
    }
  };

  const dataRange = ganttDataRange(projects, hideDone);
  const baseV = gtView(scale, anchor ?? dataRange.first ?? today, dataRange.last);
  const hideLeft = focusMode;
  const leftW = hideLeft ? 0 : leftHidden ? GT_LW_NARROW : GT_LW;
  const V = ganttViewForWidth(baseV, leftW, scrollWidth);
  const dataMonths = ganttDataMonths(projects);
  const stats = gtStats(projects);
  const leftOff = leftW;

  useEffect(() => {
    if (!pendingScroll.current) return;
    pendingScroll.current = false;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollLeft = ganttScrollLeft(focus, V, el.scrollWidth, el.clientWidth);
  }, [focus, V.start, V.scale, V.px, leftHidden, selection]);

  const todayShown = today >= V.clipStart && today <= V.clipEnd;
  const todayLeft = leftOff + Math.round((dayNum(today) - dayNum(V.start)) * V.px + V.px / 2);
  const earliestBarLeft = ganttEarliestBarLeft(projects, hideDone, V);
  const todayScrollDone = useRef(false);

  useEffect(() => {
    if (todayScrollDone.current || !todayShown) return;
    const el = scrollRef.current;
    if (!el || !el.clientWidth) return;
    const target = ganttTodayScrollLeft(
      todayLeft,
      leftOff,
      el.scrollWidth,
      el.clientWidth,
      earliestBarLeft,
    );
    if (target > 0) el.scrollLeft = target;
    todayScrollDone.current = true;
  }, [todayShown, todayLeft, leftOff, scrollWidth, earliestBarLeft]);

  const jumpTo = (target: PeriodJumpTarget) => {
    const next = ganttJump(target);
    pendingScroll.current = true;
    dispatch({ type: 'jump', anchor: next.anchor });
    setFocus(next.focus);
  };

  const prevLabel =
    scale === 'quarter' ? '前一个季度' : scale === 'year' ? '前一年' : '前一个月';
  const nextLabel =
    scale === 'quarter' ? '后一个季度' : scale === 'year' ? '后一年' : '后一个月';
  const gridStyle = {
    width: `${leftW + V.gw}px`,
    '--lw': `${leftW}px`,
    '--gw': `${V.gw}px`,
    '--dw': `${V.px}px`,
  } as CSSProperties;
  const scales: { key: GanttScale; label: string }[] = [
    { key: 'month', label: '月' },
    { key: 'quarter', label: '季' },
    { key: 'year', label: '年' },
  ];

  const focusToggle = (exit: boolean) => (
    <button
      type="button"
      id="gt-focus-toggle"
      ref={exit ? exitFocusRef : undefined}
      className={`btn gt-focus-toggle${exit ? ' btn-primary' : ''}`}
      aria-pressed={focusMode}
      onClick={toggleFocus}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {exit ? (
          <>
            <path d="M3 8h5V3" />
            <path d="M21 8h-5V3" />
            <path d="M16 21v-5h5" />
            <path d="M8 21v-5H3" />
          </>
        ) : (
          <>
            <path d="M8 3H3v5" />
            <path d="M16 3h5v5" />
            <path d="M21 16v5h-5" />
            <path d="M3 16v5h5" />
          </>
        )}
      </svg>
      <span>{exit ? '退出专注（Esc）' : '专注模式'}</span>
    </button>
  );

  return (
    <div className={`gantt-board${focusMode ? ' gt-focus-layer' : ''}`} data-tour="gantt-board">
      <div className="gt-toolbar">
        <div className="gt-nav" role="group" aria-label="切换时间范围">
          {focusMode ? (
            focusToggle(true)
          ) : (
            <>
              <button
                type="button"
                id="gt-ltoggle"
                className={`btn gt-arrow gt-ltoggle${leftHidden ? ' is-off' : ''}`}
                aria-label={leftHidden ? '展开左表' : '收起左表'}
                aria-pressed={leftHidden}
                onClick={() => dispatch({ type: 'left' })}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <path d="M9 4v16" />
                  <path className="gt-lt-chev" d="M15 9l-3 3 3 3" />
                </svg>
              </button>
              <label className="gt-hide-done">
                <input
                  type="checkbox"
                  checked={hideDone}
                  onChange={(event) =>
                    dispatch({ type: 'hideDone', checked: event.target.checked })
                  }
                />
                <span>隐藏已完成</span>
              </label>
            </>
          )}
          <button
            type="button"
            id="gt-prev"
            className="btn gt-arrow"
            aria-label={prevLabel}
            onClick={() => {
              setFocus(null);
              pendingScroll.current = true;
              dispatch({ type: 'shift', delta: -1, from: V.first });
            }}
          >
            ◀
          </button>
          <PeriodJump
            scale={scale}
            start={V.first}
            label={V.label}
            dataMonths={dataMonths}
            onJump={jumpTo}
          />
          <button
            type="button"
            id="gt-next"
            className="btn gt-arrow"
            aria-label={nextLabel}
            onClick={() => {
              setFocus(null);
              pendingScroll.current = true;
              dispatch({ type: 'shift', delta: 1, from: V.first });
            }}
          >
            ▶
          </button>
          <div id="gt-seg" className="gt-seg" role="group" aria-label="时间尺度">
            {scales.map((s) => (
              <button
                key={s.key}
                type="button"
                data-scale={s.key}
                className={scale === s.key ? 'is-on' : undefined}
                aria-pressed={scale === s.key}
                onClick={() => dispatch({ type: 'scale', value: s.key })}
              >
                {s.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            id="gt-today"
            className="btn"
            onClick={() => {
              pendingScroll.current = true;
              setFocus({ from: today, to: today, day: today });
              dispatch({ type: 'today', today });
            }}
          >
            今天
          </button>
        </div>
        {!focusMode && (
          <>
            <div id="gt-stats" className="gt-stats" aria-label="概况统计">
              <span className="gt-stat">
                完成率<b id="gs-rate">{stats.rate}</b>
              </span>
              <span className={`gt-stat${stats.late > 0 ? ' is-red' : ''}`}>
                超期率<b id="gs-late">{stats.lateRate}</b>
              </span>
            </div>
            {focusToggle(false)}
          </>
        )}
      </div>
      <div className="gt-legend-bar">
        <ul className="gt-legend" aria-label="图例">
          <li>
            <i className="gt-lg-d is-late" aria-hidden="true" />
            已延期
          </li>
          <li>
            <i className="gt-lg-d is-soon" aria-hidden="true" />
            快延期
          </li>
          <li>
            <i className="gt-lg-d is-run" aria-hidden="true" />
            进行中
          </li>
          <li>
            <i className="gt-lg-d is-done" aria-hidden="true" />
            已完成
          </li>
          <li>
            <i className="gt-lg-d is-idle" aria-hidden="true" />
            未开始
          </li>
          <li>
            <i className="gt-lg-d is-act" aria-hidden="true" />
            实际条
          </li>
          <li>
            <i className="gt-lg-d is-plan" aria-hidden="true" />
            计划条
          </li>
          <li>
            <i className="gt-lg-d is-stage" aria-hidden="true" />
            阶段条
          </li>
          <li>
            <i className="gt-lg-d is-actmark" aria-hidden="true" />
            单日完成标记
          </li>
          <li>
            <i className="gt-lg-d is-doneout" aria-hidden="true">
              已完成
            </i>
            左缘已完成标签
          </li>
        </ul>
      </div>
      <div
        className="gt-body"
        onPointerMove={onHeadPointerMove}
        onPointerUp={endHeadPan}
        onPointerCancel={endHeadPan}
      >
        <div id="gt-scroll" className="gt-scroll" ref={scrollRef}>
        <div
          id="gt-grid"
          className={`gt-grid${leftHidden ? ' is-lhide' : ''}`}
          style={gridStyle}
        >
          <div
            className={`gt-head${headPanning ? ' is-panning' : ''}`}
            onPointerDown={onHeadPointerDown}
          >
            {!hideLeft && (
              <div className="gt-lhead">
                <span className="gt-c gt-c-arrow" />
                <span className="gt-c gt-c-seq">序号</span>
                <span className="gt-c gt-c-name">名称</span>
                {!leftHidden && (
                  <>
                    <span className="gt-c gt-c-owner">负责人</span>
                    <span className="gt-c gt-c-ps">计划开始日</span>
                    <span className="gt-c gt-c-pe">计划完成日</span>
                    <span className="gt-c gt-c-ae">实际完成日</span>
                  </>
                )}
                <span className="gt-c gt-c-pg">进度%</span>
                {!leftHidden && <span className="gt-c gt-c-st">状态</span>}
              </div>
            )}
            <GanttHead V={V} today={today} focus={focus} />
          </div>
          <GanttLines V={V} leftOff={leftOff} />
          <div
            className="gt-today"
            id="gt-todayline"
            aria-hidden="true"
            hidden={!todayShown}
            style={{ left: todayLeft }}
          />
          <GanttFocusOverlay V={V} focus={focus} leftOff={leftOff} />
          <div id="gt-rows">
            <GanttRows
              projects={projects}
              open={open}
              hideDone={hideDone}
              today={today}
              V={V}
              leftHidden={leftHidden}
              hideLeft={hideLeft}
              closedGroups={closedGroups}
              selection={visibleSelection}
              onSelectProject={selectProject}
              onSelectNode={selectNode}
              onToggleProject={toggleProject}
              onToggleGroup={toggleGroup}
              onOpenProject={onOpenProject}
              followedIds={followedIds}
              onToggleFollow={onToggleFollow ? handleToggleFollowClick : undefined}
            />
          </div>
        </div>
      </div>
      {panelOpen ? (
        <GanttQuickPanel
          projects={projects}
          selection={visibleSelection}
          onOpenProject={onOpenProject}
          onEditNode={openEditNode}
          onToggle={() => dispatch({ type: 'panel' })}
          canEditNode={canEditNode}
        />
      ) : focusMode ? null : (
        <button
          type="button"
          className="gt-panel-open"
          aria-label="展开速览"
          onClick={() => dispatch({ type: 'panel' })}
        >
          速览
        </button>
      )}
      </div>
      {toast !== null && <Toast message={toast} />}
      {edit && (
        <NodeEditDialog
          node={ganttNodeToProjectNode(edit.node)}
          form={edit.form}
          error={edit.error}
          saving={edit.saving}
          onChange={(form) =>
            setEdit((cur) => (cur ? { ...cur, form, error: null } : cur))
          }
          onCancel={() => setEdit((cur) => (cur && !cur.saving ? null : cur))}
          onSave={() => void saveEdit()}
          user={user}
          accounts={accounts}
          accountsError={accountsError}
          staffOptions={staffOptions}
          onRetryAccounts={onRetryAccounts}
          projectId={edit.projectId}
          stopped={projects.find((p) => p.id === edit.projectId)?.status === '停止'}
          onAttachmentsChanged={() => {
            const id = edit.projectId;
            getProject(id)
              .then((detail) => {
                onProjectSaved?.(toGanttProject(detail.project, detail.nodes));
              })
              .catch(() => undefined);
          }}
        />
      )}
    </div>
  );
}

export default function GanttPage({
  onOpenProject,
  user = null,
  accounts = [],
  accountsError = null,
  staffOptions = [],
  onRetryAccounts,
  followedIds,
  onToggleFollow,
}: {
  onOpenProject: (projectId: number, nodeNo?: number, lagOnly?: boolean) => void;
  user?: AuthUser | null;
  accounts?: Account[];
  accountsError?: string | null;
  staffOptions?: StaffOption[];
  onRetryAccounts?: () => void;
  followedIds?: ReadonlySet<number>;
  onToggleFollow?: (projectId: number, followed: boolean) => void;
}) {
  const [today] = useState(() => todayShanghai());
  const [projects, setProjects] = useState<GanttProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    listProjects({})
      .then((result) =>
        Promise.all(
          result.items.map((item) =>
            getProject(item.id).then((detail) => ({ item, nodes: detail.nodes })),
          ),
        ),
      )
      .then((pairs) => {
        if (cancelled) return;
        setProjects(pairs.map(({ item, nodes }) => toGanttProject(item, nodes)));
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setProjects([]);
        setError(ganttErrorMessage(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  return (
    <div className="view gantt-page" aria-label="甘特图">
      {loading ? (
        <div className="state-box" role="status">
          <p className="loading-text">甘特图加载中…</p>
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
      ) : projects.length === 0 ? (
        <div className="state-box">
          <p className="state-title">还没有项目</p>
          <p className="state-sub">导入项目总览后，这里会显示计划时间轴。</p>
        </div>
      ) : (
        <GanttBoard
          projects={projects}
          today={today}
          onOpenProject={onOpenProject}
          onProjectSaved={(updated) =>
            setProjects((prev) => applySavedGanttProject(prev, updated))
          }
          user={user}
          accounts={accounts}
          accountsError={accountsError}
          staffOptions={staffOptions}
          onRetryAccounts={onRetryAccounts}
          followedIds={followedIds}
          onToggleFollow={onToggleFollow}
        />
      )}
    </div>
  );
}
