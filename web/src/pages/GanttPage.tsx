import { useEffect, useReducer, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { ApiError, getProject, listProjects } from '../api/client';
import type { NodeStatus, ProjectStatus } from '../api/types';
import {
  GT_LW,
  GT_WD,
  addDays,
  dayNum,
  formatNodeProgress,
  gtDate,
  gtNodeOverdue,
  gtPlacement,
  ganttUiReducer,
  gtStats,
  gtView,
  initialGanttUi,
  loadGanttUi,
  isRunStatus,
  nodeBarClass,
  planFlag,
  projectBarClass,
  saveGanttUi,
  toGanttProject,
  todayShanghai,
  visibleGanttGroups,
  visibleGanttProjects,
} from './gantt/logic';
import type { GanttProject, GanttScale, GanttView, GtPlacement } from './gantt/logic';
import './GanttPage.css';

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
  return '加载失败，请重试';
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

export function GanttBar({
  placement,
  cls,
  onOpen,
}: {
  placement: GtPlacement | null;
  cls: string;
  onOpen?: () => void;
}) {
  if (!placement) return null;
  const handleClick = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
    onOpen?.();
  };
  if (placement.kind === 'bar') {
    return (
      <button
        type="button"
        className={`gt-bar gt-jump ${cls}`}
        style={{ left: placement.left, width: placement.width }}
        onClick={handleClick}
      >
        {placement.fillPct != null && (
          <i className="gt-fill" style={{ width: `${placement.fillPct}%` }} />
        )}
        {placement.contL && <span className="gt-cont gt-cont-l">◂</span>}
        {placement.contR && <span className="gt-cont gt-cont-r">▸</span>}
      </button>
    );
  }
  return (
    <button
      type="button"
      className={`gt-mark gt-jump ${cls}`}
      style={{ left: placement.left }}
      onClick={handleClick}
    >
      <span className="gt-dia" />
      {cls.includes('is-late') && <i className="gt-lamp" />}
    </button>
  );
}

function GanttHead({ V, today, monthKey }: { V: GanttView; today: string; monthKey: string }) {
  if (V.scale === 'month') {
    const days: ReactNode[] = [];
    for (let d = 1; d <= (V.days ?? 0); d++) {
      const iso = `${monthKey}-${String(d).padStart(2, '0')}`;
      const wd = GT_WD[new Date(dayNum(iso) * 86400000).getUTCDay()];
      days.push(
        <div key={d} className={`gt-rh-day${iso === today ? ' is-today' : ''}`}>
          <b>{d}</b>
          <span>{wd}</span>
        </div>,
      );
    }
    return (
      <div className="gt-rhead" id="gt-rhead">
        <div className="gt-rh-month">
          {V.y}年{V.m}月
        </div>
        <div className="gt-rh-days">{days}</div>
      </div>
    );
  }
  if (V.scale === 'quarter') {
    const gs = V.start;
    const sm = V.sm ?? 0;
    const top: ReactNode[] = [];
    for (let mi = 0; mi < 3; mi++) {
      const mm = sm + mi;
      const ms = mi === 0 ? V.first : gtDate(V.y, mm, 1);
      const meNext = mi === 2 ? addDays(V.last, 1) : gtDate(V.y, mm + 1, 1);
      const ml = Math.round((dayNum(ms) - dayNum(gs)) * V.px);
      const mw = Math.round((dayNum(meNext) - dayNum(ms)) * V.px);
      top.push(
        <div key={mi} className="gt-rh-mo" style={{ left: ml, width: mw }}>
          {V.y}年{mm}月
        </div>,
      );
    }
    const weeks = V.weeks ?? 0;
    const wks: ReactNode[] = [];
    for (let wi = 0; wi < weeks; wi++) {
      const w0 = addDays(gs, wi * 7);
      const w1 = addDays(w0, 6);
      const isT = today >= w0 && today <= w1;
      const lab = `${Number(w0.slice(5, 7))}/${Number(w0.slice(8, 10))}`;
      wks.push(
        <div
          key={wi}
          className={`gt-rh-wk${isT ? ' is-today' : ''}`}
          style={{ left: wi * 7 * V.px, width: 7 * V.px }}
        >
          {lab}
        </div>,
      );
    }
    return (
      <div className="gt-rhead" id="gt-rhead">
        <div className="gt-rh-top">{top}</div>
        <div className="gt-rh-days rh-abs">{wks}</div>
      </div>
    );
  }
  const yf = V.start;
  const cells: ReactNode[] = [];
  for (let ym = 1; ym <= 12; ym++) {
    const b0 = Math.round((dayNum(gtDate(V.y, ym, 1)) - dayNum(yf)) * V.px);
    const b1 = ym === 12 ? V.gw : Math.round((dayNum(gtDate(V.y, ym + 1, 1)) - dayNum(yf)) * V.px);
    const isTm = `${V.y}-${String(ym).padStart(2, '0')}` === today.slice(0, 7);
    cells.push(
      <div key={ym} className={`gt-rh-mo2${isTm ? ' is-today' : ''}`} style={{ left: b0, width: b1 - b0 }}>
        {ym}月
      </div>,
    );
  }
  return (
    <div className="gt-rhead" id="gt-rhead">
      <div className="gt-rh-month">{V.y}年</div>
      <div className="gt-rh-days rh-abs">{cells}</div>
    </div>
  );
}

function GanttLines({ V, leftOff }: { V: GanttView; leftOff: number }) {
  const lines: ReactNode[] = [];
  let isAbs = false;
  if (V.scale === 'month') {
    const days = V.days ?? 0;
    for (let li = 0; li < days; li++) lines.push(<i key={li} />);
  } else if (V.scale === 'quarter') {
    isAbs = true;
    const gs = V.start;
    const sm = V.sm ?? 0;
    lines.push(
      <i
        key="qs"
        className="mo"
        style={{ left: Math.round((dayNum(V.first) - dayNum(gs)) * V.px) }}
      />,
      <i
        key="qe"
        className="mo"
        style={{ left: Math.round((dayNum(addDays(V.last, 1)) - dayNum(gs)) * V.px) }}
      />,
    );
    for (let qm = 1; qm < 3; qm++) {
      lines.push(
        <i
          key={`m${qm}`}
          className="mo"
          style={{ left: Math.round((dayNum(gtDate(V.y, sm + qm, 1)) - dayNum(gs)) * V.px) }}
        />,
      );
    }
    for (let qi = 1; qi < (V.weeks ?? 0); qi++) {
      lines.push(<i key={`w${qi}`} style={{ left: qi * 7 * V.px }} />);
    }
  } else {
    isAbs = true;
    const yf = V.start;
    for (let ym = 2; ym <= 12; ym++) {
      const b0 = Math.round((dayNum(gtDate(V.y, ym, 1)) - dayNum(yf)) * V.px);
      lines.push(<i key={ym} className="mo" style={{ left: b0 }} />);
    }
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
  onOpenProject,
  onToggleProject,
}: {
  projects: GanttProject[];
  open: Record<number, boolean>;
  hideDone: boolean;
  today: string;
  V: GanttView;
  onOpenProject: (projectId: number) => void;
  onToggleProject: (projectId: number) => void;
}) {
  const visible = visibleGanttProjects(projects, hideDone);
  if (visible.length === 0) {
    return (
      <div className="gt-row gt-empty-row">
        <div className="gt-l">
          <span className="gt-empty">没有未完成项目</span>
        </div>
        <div className="gt-r" />
      </div>
    );
  }
  const rows: ReactNode[] = [];
  visible.forEach((p, pi) => {
    const isOpen = !!open[p.id];
    const pcls = projectBarClass(p);
    const pAlert = p.lag > 0 && p.status !== '已完成' ? ' is-alert' : '';
    const pPlacement = gtPlacement(
      p.planStart,
      p.planEnd,
      p.planEnd,
      V,
      isRunStatus(p.status) ? (p.progressPct ?? 0) : null,
    );
    rows.push(
      <div
        key={`p-${p.id}`}
        className={`gt-row gt-prow${pAlert}`}
        data-code={p.code}
        onClick={() => onToggleProject(p.id)}
      >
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
                onOpenProject(p.id);
              }}
            >
              {p.name}
            </button>
            {p.lag > 0 && p.status !== '已完成' && (
              <span className="gt-lag">
                <i />
                {p.lag}
              </span>
            )}
          </span>
          <span className="gt-c gt-c-pe">
            <GanttDateCell value={p.planEnd} flag={planFlag(p, today)} />
          </span>
          <span className="gt-c gt-c-ae">
            {p.actual ? p.actual : <span className="muted">—</span>}
          </span>
          <span className="gt-c gt-c-pg num">{p.progress}</span>
          <span className="gt-c gt-c-st">
            <span className={`badge ${STATUS_CLASS[p.status] ?? 'st-stop'}`}>{p.status}</span>
          </span>
        </div>
        <div className="gt-r">
          <GanttBar placement={pPlacement} cls={pcls} onOpen={() => onOpenProject(p.id)} />
        </div>
      </div>,
    );
    if (!isOpen) return;
    visibleGanttGroups(p.nodes, hideDone).forEach(({ stage, nodes }) => {
      rows.push(
        <div key={`g-${p.id}-${stage.key}`} className="gt-row gt-grow">
          <div className="gt-l">
            <div className="gt-glabel">
              {stage.name}
              <span>{stage.span}</span>
            </div>
          </div>
          <div className="gt-r" />
        </div>,
      );
      nodes.forEach((n) => {
        const late = gtNodeOverdue(n, today);
        const ncls = nodeBarClass(n, late);
        const nFill =
          n.status === '进行中' && n.nodeProgress != null ? n.nodeProgress : null;
        const nPlacement = gtPlacement(n.pstart, n.plan, n.plan, V, nFill);
        rows.push(
          <div
            key={`n-${p.id}-${n.seq}`}
            className="gt-row gt-nrow"
            data-code={p.code}
            data-seq={n.seq}
            tabIndex={0}
            onClick={() => onOpenProject(p.id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onOpenProject(p.id);
              }
            }}
          >
            <div className="gt-l">
              <span className="gt-c gt-c-arrow" />
              <span className="gt-c gt-c-seq">#{n.seq}</span>
              <span className="gt-c gt-c-nname">{n.name}</span>
              <span className={`gt-c gt-c-owner${n.owner ? '' : ' muted'}`}>
                {n.owner || '—'}
              </span>
              <span className={`gt-c gt-c-pe${late ? ' date-overdue' : ''}`}>
                {late && <i className="gt-late-dot" aria-hidden="true" />}
                {n.plan ? n.plan : <span className="muted">—</span>}
              </span>
              <span className="gt-c gt-c-ae">
                {n.actual ? n.actual : <span className="muted">—</span>}
              </span>
              <span className="gt-c gt-c-pg num">{formatNodeProgress(n)}</span>
              <span className="gt-c gt-c-st">
                <span className={`nbadge ${NODE_CLASS[n.status] ?? 'nd-idle'}`}>{n.status}</span>
              </span>
            </div>
            <div className="gt-r">
              <GanttBar placement={nPlacement} cls={ncls} onOpen={() => onOpenProject(p.id)} />
            </div>
          </div>,
        );
      });
    });
  });
  return <>{rows}</>;
}

export function GanttBoard({
  projects,
  today,
  onOpenProject,
}: {
  projects: GanttProject[];
  today: string;
  onOpenProject: (projectId: number) => void;
}) {
  const [ui, dispatch] = useReducer(ganttUiReducer, today, (t) =>
    initialGanttUi(t, loadGanttUi()),
  );
  useEffect(() => {
    saveGanttUi(ui);
  }, [ui]);
  const { scale, ganttMonth, open, leftHidden, hideDone } = ui;
  const [scrollWidth, setScrollWidth] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const toggleProject = (id: number) => dispatch({ type: 'project', id });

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

  const baseV = gtView(scale, ganttMonth);
  const V =
    leftHidden && scrollWidth > baseV.gw
      ? { ...baseV, px: scrollWidth / baseV.span, gw: scrollWidth }
      : baseV;
  const stats = gtStats(projects);
  const leftOff = leftHidden ? 0 : GT_LW;
  const monthKey = V.first.slice(0, 7);

  const todayShown = today >= V.clipStart && today <= V.clipEnd;
  const todayLeft = leftOff + Math.round((dayNum(today) - dayNum(V.start)) * V.px + V.px / 2);
  const prevLabel =
    scale === 'quarter' ? '前一个季度' : scale === 'year' ? '前一年' : '前一个月';
  const nextLabel =
    scale === 'quarter' ? '后一个季度' : scale === 'year' ? '后一年' : '后一个月';
  const gridStyle = {
    width: `${GT_LW + V.gw}px`,
    '--gw': `${V.gw}px`,
    '--dw': `${V.px}px`,
  } as CSSProperties;
  const scales: { key: GanttScale; label: string }[] = [
    { key: 'month', label: '月' },
    { key: 'quarter', label: '季' },
    { key: 'year', label: '年' },
  ];

  return (
    <>
      <div className="gt-toolbar">
        <div className="gt-nav" role="group" aria-label="切换时间范围">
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
          <button
            type="button"
            id="gt-prev"
            className="btn gt-arrow"
            aria-label={prevLabel}
            onClick={() => dispatch({ type: 'shift', delta: -1 })}
          >
            ◀
          </button>
          <span id="gt-month" className="gt-month">
            {V.label}
          </span>
          <button
            type="button"
            id="gt-next"
            className="btn gt-arrow"
            aria-label={nextLabel}
            onClick={() => dispatch({ type: 'shift', delta: 1 })}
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
            onClick={() => dispatch({ type: 'today', today })}
          >
            今天
          </button>
        </div>
        <div id="gt-stats" className="gt-stats" aria-label="概况统计">
          <span className="gt-stat">
            未开始<b id="gs-idle">{stats.idle}</b>
          </span>
          <span className="gt-stat">
            进行中<b id="gs-run">{stats.run}</b>
          </span>
          <span className="gt-stat">
            已完成<b id="gs-done">{stats.done}</b>
          </span>
          <span className="gt-stat">
            合计<b id="gs-total">{stats.total}</b>
          </span>
          <span className="gt-stat">
            完成率<b id="gs-rate">{stats.rate}</b>
          </span>
          <span className={`gt-stat${stats.late > 0 ? ' is-red' : ''}`}>
            超期率<b id="gs-late">{stats.lateRate}</b>
          </span>
        </div>
      </div>
      <div id="gt-scroll" className="gt-scroll" ref={scrollRef}>
        <div
          id="gt-grid"
          className={`gt-grid${leftHidden ? ' is-lhide' : ''}`}
          style={gridStyle}
        >
          <div className="gt-head">
            <div className="gt-lhead">
              <span className="gt-c gt-c-arrow" />
              <span className="gt-c gt-c-seq">序号</span>
              <span className="gt-c gt-c-name">名称</span>
              <span className="gt-c gt-c-owner">负责人</span>
              <span className="gt-c gt-c-pe">计划完成日</span>
              <span className="gt-c gt-c-ae">实际完成日</span>
              <span className="gt-c gt-c-pg">进度%</span>
              <span className="gt-c gt-c-st">状态</span>
            </div>
            <GanttHead V={V} today={today} monthKey={monthKey} />
          </div>
          <GanttLines V={V} leftOff={leftOff} />
          <div
            className="gt-today"
            id="gt-todayline"
            aria-hidden="true"
            hidden={!todayShown}
            style={{ left: todayLeft }}
          />
          <div id="gt-rows">
            <GanttRows
              projects={projects}
              open={open}
              hideDone={hideDone}
              today={today}
              V={V}
              onOpenProject={onOpenProject}
              onToggleProject={toggleProject}
            />
          </div>
        </div>
      </div>
    </>
  );
}

export default function GanttPage({
  onOpenProject,
}: {
  onOpenProject: (projectId: number) => void;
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
        <GanttBoard projects={projects} today={today} onOpenProject={onOpenProject} />
      )}
    </div>
  );
}
