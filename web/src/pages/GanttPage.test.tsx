// @ts-expect-error vitest runs in node; project lib is DOM only
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import type { ProjectNode, ProjectRow } from '../api/types';
import GanttPage, {
  GanttBar,
  GanttBoard,
  GanttDateCell,
  GanttFocusOverlay,
  GanttHead,
  GanttQuickPanel,
  GanttRows,
  bindGanttEscape,
  bindGanttFocusEscape,
  ganttErrorMessage,
  ganttNodeEditForm,
  ganttNodeToProjectNode,
} from './GanttPage';
import { NodeEditDialog, nodeEditEscapeAction } from './ProjectDetailPage';
import type { NodeEditForm } from './ProjectDetailPage';
import {
  GT_LW,
  GT_LW_NARROW,
  GT_PANEL_W,
  addDays,
  dayNum,
  defaultLeftHidden,
  defaultPanelOpen,
  ganttChrome,
  ganttSelectionVisible,
  nextUnfinishedNode,
  nodeIdentity,
  ownerDisplay,
  GANTT_STAGES,
  clearGanttUi,
  ganttDataRange,
  ganttDataMonths,
  ganttEarliestBarLeft,
  ganttFocusBand,
  ganttFocusHit,
  GANTT_HEAD_PAN_THRESHOLD,
  ganttHeadPanMove,
  ganttHeadPanStart,
  ganttJump,
  ganttProjectAnchor,
  ganttScrollLeft,
  ganttTodayScrollLeft,
  ganttViewForWidth,
  ganttUiReducer,
  formatNodeProgress,
  gtNodeDueSoon,
  gtNodeOverdue,
  gtPlacement,
  gtRange,
  gtStats,
  gtView,
  groupNodesByStage,
  initGanttUi,
  initialGanttUi,
  loadGanttUi,
  nodeBarClass,
  planFlag,
  projectBarClass,
  saveGanttUi,
  shiftGanttDate,
  toGanttProject,
  todayShanghai,
  visibleGanttGroups,
  visibleGanttProjects,
} from './gantt/logic';
import type { GanttNode, GanttProject } from './gantt/logic';
import { collectElements, createHookHarness } from '../test-utils/hookHarness';
import PeriodJump, { PeriodJumpView } from '../components/PeriodJump';
import type { PeriodJumpViewProps } from '../components/PeriodJump';

function makeProject(overrides: Partial<GanttProject> = {}): GanttProject {
  return {
    id: 1,
    code: 'P-001',
    name: '项目A',
    model: 'M-1',
    status: '进行中',
    owner: '张三',
    ownerRole: '产品经理',
    currentStage: 'EVT',
    riskNote: '',
    planStart: '2026-12-05',
    planEnd: '2026-12-20',
    actual: '',
    progress: '50%',
    progressPct: 50,
    lag: 0,
    nodes: [],
    ...overrides,
  };
}

function makeNode(overrides: Partial<GanttNode> = {}): GanttNode {
  return {
    seq: 1,
    name: '节点',
    phase: '立项',
    owner: '',
    ownerRole: '产品经理',
    ownerAccountId: null,
    status: '未开始',
    plan: '',
    actual: '',
    actualStart: '',
    pstart: '',
    nodeProgress: null,
    materialUrl: null,
    reviewerAccountId: null,
    reviewerName: null,
    ...overrides,
  };
}

function makeRow(overrides: Partial<ProjectRow> = {}): ProjectRow {
  return {
    id: 1,
    project_no: 'P-001',
    name: '项目A',
    model: 'M-1',
    status: '进行中',
    owner: '张三',
    owner_role: '产品经理',
    owner_account_id: null,
    plan_start_date: null,
    plan_finish_date: '2026-12-20',
    actual_start_date: null,
    actual_finish_date: null,
    risk_note: null,
    next_follow_up: null,
    current_stage: 'EVT',
    progress_pct: 50,
    lagging_nodes: 2,
    node_count: 0,
    phase_progress: {
      立项: { completed: 3, applicable: 3 },
      EVT: { completed: 1, applicable: 20 },
      DVT: { completed: 0, applicable: 5 },
    },
    is_lagging: false,
    is_overdue: false,
    is_due_soon: false,
    created_at: '2026-12-01T08:00:00',
    updated_at: '2026-12-02T09:30:00',
    ...overrides,
  };
}

function makeRawNode(node_no: number, overrides: Partial<ProjectNode> = {}): ProjectNode {
  return {
    node_no,
    name: `节点${node_no}`,
    phase: node_no <= 3 ? '立项' : node_no <= 20 ? 'EVT' : 'DVT',
    owner_role: '',
    owner_name: '',
    owner_account_id: null,
    updated_by: null,
    status: '未开始',
    plan_start_date: null,
    plan_date: null,
    actual_start_date: null,
    actual_date: null,
    material_url: null,
    reviewer_account_id: null,
    reviewer_name: null,
    ...overrides,
  };
}

describe('todayShanghai', () => {
  it('按 Asia/Shanghai 输出当日 YYYY-MM-DD', () => {
    expect(todayShanghai(new Date('2026-12-17T17:00:00Z'))).toBe('2026-12-18');
    expect(todayShanghai(new Date('2026-12-17T15:59:59Z'))).toBe('2026-12-17');
  });
});

describe('gtView', () => {
  it('月视图：从起点日起 1 个日历月（+1 月 −1 天），日刻度 30', () => {
    const v = gtView('month', '2026-12-20');
    expect(v.label).toBe('2026 年 12 月');
    expect(v.first).toBe('2026-12-20');
    expect(v.start).toBe('2026-12-20');
    expect(v.last).toBe('2027-01-19');
    expect(v.clipStart).toBe('2026-12-20');
    expect(v.clipEnd).toBe('2027-01-19');
    expect(v.px).toBe(30);
    expect(v.span).toBe(31);
    expect(v.gw).toBe(31 * 30);
  });

  it('月视图：最晚数据日期超过自然窗口时右端延伸到该日', () => {
    const v = gtView('month', '2026-12-20', '2027-02-10');
    expect(v.first).toBe('2026-12-20');
    expect(v.last).toBe('2027-02-10');
    expect(v.span).toBe(53);
    expect(v.gw).toBe(53 * 30);
  });

  it('季视图：从起点日起 3 个日历月，不按周一/1 号回填', () => {
    const v = gtView('quarter', '2026-12-20');
    expect(v.label).toBe('2026 年 Q4');
    expect(v.first).toBe('2026-12-20');
    expect(v.start).toBe('2026-12-20');
    expect(v.last).toBe('2027-03-19');
    expect(v.clipStart).toBe('2026-12-20');
    expect(v.clipEnd).toBe('2027-03-19');
    expect(v.px).toBe(7);
    expect(v.span).toBe(90);
    expect(v.gw).toBe(90 * 7);
  });

  it('年视图：从起点日起 1 年，总宽 720', () => {
    const v = gtView('year', '2026-12-20');
    expect(v.label).toBe('2026 年');
    expect(v.first).toBe('2026-12-20');
    expect(v.start).toBe('2026-12-20');
    expect(v.last).toBe('2027-12-19');
    expect(v.clipStart).toBe('2026-12-20');
    expect(v.clipEnd).toBe('2027-12-19');
    expect(v.span).toBe(365);
    expect(v.gw).toBe(720);
    expect(v.px).toBeCloseTo(720 / 365);
  });
});

describe('shiftGanttDate', () => {
  it('按月/季/年步进并正确跨年、月末夹到合法日期', () => {
    expect(shiftGanttDate('2026-12-20', 'month', 1)).toBe('2027-01-20');
    expect(shiftGanttDate('2026-01-15', 'month', -1)).toBe('2025-12-15');
    expect(shiftGanttDate('2026-01-31', 'month', 1)).toBe('2026-02-28');
    expect(shiftGanttDate('2024-01-31', 'month', 1)).toBe('2024-02-29');
    expect(shiftGanttDate('2026-12-20', 'quarter', 1)).toBe('2027-03-20');
    expect(shiftGanttDate('2026-01-20', 'quarter', -1)).toBe('2025-10-20');
    expect(shiftGanttDate('2026-12-20', 'year', 1)).toBe('2027-12-20');
    expect(shiftGanttDate('2026-06-15', 'year', -1)).toBe('2025-06-15');
  });
});

describe('gtStats', () => {
  const projects = [
    makeProject({ id: 1, status: '已完成', lag: 0 }),
    makeProject({ id: 2, status: '已完成', lag: 2 }),
    makeProject({ id: 3, status: '进行中', lag: 0 }),
    makeProject({ id: 4, status: '暂停中', lag: 1 }),
    makeProject({ id: 5, status: '后续工作', lag: 0 }),
    makeProject({ id: 6, status: '停止', lag: 0 }),
  ];

  it('统计 done/run/idle/late/rate/lateRate', () => {
    expect(gtStats(projects)).toEqual({
      total: 6,
      idle: 2,
      run: 2,
      done: 2,
      late: 2,
      rate: '33%',
      lateRate: '33%',
    });
  });

  it('total=0 时两率为 —', () => {
    expect(gtStats([])).toEqual({
      total: 0,
      idle: 0,
      run: 0,
      done: 0,
      late: 0,
      rate: '—',
      lateRate: '—',
    });
  });

  it('超期率按 lagging_nodes>0 的项目数计算', () => {
    const onlyLate = [
      makeProject({ id: 1, status: '进行中', lag: 1 }),
      makeProject({ id: 2, status: '后续工作', lag: 3 }),
      makeProject({ id: 3, status: '已完成', lag: 0 }),
      makeProject({ id: 4, status: '停止', lag: 0 }),
    ];
    const s = gtStats(onlyLate);
    expect(s.late).toBe(2);
    expect(s.lateRate).toBe('50%');
    expect(s.rate).toBe('25%');
  });
});

describe('gtNodeOverdue', () => {
  const today = '2026-12-17';
  it('未开始/进行中且计划完成日早于今天为真', () => {
    expect(gtNodeOverdue(makeNode({ status: '未开始', plan: '2026-12-16' }), today)).toBe(true);
    expect(gtNodeOverdue(makeNode({ status: '进行中', plan: '2026-01-01' }), today)).toBe(true);
  });

  it('已完成/不适用/当天/未来/空日期为假', () => {
    expect(gtNodeOverdue(makeNode({ status: '已完成', plan: '2026-12-16' }), today)).toBe(false);
    expect(gtNodeOverdue(makeNode({ status: '不适用', plan: '2026-12-16' }), today)).toBe(false);
    expect(gtNodeOverdue(makeNode({ status: '未开始', plan: '2026-12-17' }), today)).toBe(false);
    expect(gtNodeOverdue(makeNode({ status: '进行中', plan: '2026-12-18' }), today)).toBe(false);
    expect(gtNodeOverdue(makeNode({ status: '进行中', plan: '' }), today)).toBe(false);
  });
});

describe('planFlag 与 GanttDateCell', () => {
  const today = '2026-12-17';

  it('planFlag 判定 overdue/soon/空', () => {
    expect(planFlag(makeProject({ status: '进行中', planEnd: '2026-12-16' }), today)).toBe('overdue');
    expect(planFlag(makeProject({ status: '后续工作', planEnd: '2026-12-17' }), today)).toBe('soon');
    expect(planFlag(makeProject({ status: '进行中', planEnd: '2026-12-24' }), today)).toBe('soon');
    expect(planFlag(makeProject({ status: '进行中', planEnd: '2026-12-25' }), today)).toBe('');
    expect(planFlag(makeProject({ status: '已完成', planEnd: '2026-12-01' }), today)).toBe('');
    expect(planFlag(makeProject({ status: '停止', planEnd: '2026-12-01' }), today)).toBe('');
    expect(planFlag(makeProject({ status: '进行中', planEnd: '' }), today)).toBe('');
  });

  it('dateCellHtml 等价渲染空/超期/临期/普通', () => {
    expect(renderToStaticMarkup(<GanttDateCell value="" flag="" />)).toContain(
      '<span class="muted">—</span>',
    );
    expect(renderToStaticMarkup(<GanttDateCell value="2026-12-16" flag="overdue" />)).toContain(
      '<span class="date-overdue">2026-12-16</span>',
    );
    expect(renderToStaticMarkup(<GanttDateCell value="2026-12-20" flag="soon" />)).toContain(
      '<span class="date-soon">2026-12-20</span>',
    );
    expect(renderToStaticMarkup(<GanttDateCell value="2026-12-30" flag="" />)).toBe('2026-12-30');
  });
});

describe('条与菱形规则', () => {
  const V = gtView('month', '2026-12-01');

  it('无开始日只在计划完成日画菱形；无 plan 不画；均有画条', () => {
    const mark = gtPlacement('', '2026-12-20', '2026-12-20', V);
    expect(mark).toEqual({ kind: 'mark', left: 577 });
    expect(gtPlacement('', '', '', V)).toBeNull();
    const bar = gtPlacement('2026-12-05', '2026-12-10', '2026-12-10', V);
    expect(bar).toMatchObject({ kind: 'bar', left: 121, width: 178, contL: false, contR: false });
  });

  it('s>e 或范围外返回 null；超范围两端截断并带延续标记', () => {
    expect(gtRange('2026-12-10', '2026-12-05', V)).toBeNull();
    expect(gtRange('2026-10-01', '2026-11-30', V)).toBeNull();
    const left = gtPlacement('2026-11-20', '2026-12-10', '', V);
    expect(left).toMatchObject({ kind: 'bar', left: 1, width: 298, contL: true, contR: false });
    const right = gtPlacement('2026-12-20', '2027-01-10', '', V);
    expect(right).toMatchObject({ kind: 'bar', contL: false, contR: true });
    const html = renderToStaticMarkup(
      <GanttBar placement={left} cls="gt-pbar is-run" progress={null} />,
    );
    expect(html).toContain('gt-cont-l');
    expect(html).toContain('◂');
    const htmlR = renderToStaticMarkup(
      <GanttBar placement={right} cls="gt-pbar is-run" progress={null} />,
    );
    expect(htmlR).toContain('gt-cont-r');
    expect(htmlR).toContain('▸');
  });

  it('节点状态类、里程碑无红点改条外文字与暂停节点类', () => {
    expect(nodeBarClass(makeNode({ status: '已完成' }), true)).toBe('gt-nbar is-done');
    expect(nodeBarClass(makeNode({ status: '进行中' }), true)).toBe('gt-nbar is-late');
    expect(nodeBarClass(makeNode({ status: '进行中' }), false)).toBe('gt-nbar is-run');
    expect(nodeBarClass(makeNode({ status: '未开始' }), false)).toBe('gt-nbar is-idle');
    expect(nodeBarClass({ status: '暂停中' }, false)).toBe('gt-nbar is-pause');
    expect(nodeBarClass({ status: '暂停中' }, false, true)).toBe('gt-nbar is-soon');
    expect(nodeBarClass({ status: '暂停中' }, true)).toBe('gt-nbar is-late');

    const lateMark = renderToStaticMarkup(
      <GanttBar
        placement={{ kind: 'mark', left: 10 }}
        cls={nodeBarClass(makeNode({ status: '未开始', plan: '2026-12-01' }), true)}
        progress={null}
        gw={600}
      />,
    );
    expect(lateMark).toContain('gt-mark');
    expect(lateMark).not.toContain('gt-lamp');
    expect(lateMark).not.toContain('gt-pct');
    expect(lateMark).toContain('<span class="gt-nlabel">已延期</span>');

    const normalMark = renderToStaticMarkup(
      <GanttBar
        placement={{ kind: 'mark', left: 10 }}
        cls={nodeBarClass(makeNode({ status: '未开始', plan: '2026-12-30' }), false)}
        progress={null}
        gw={600}
      />,
    );
    expect(normalMark).not.toContain('gt-lamp');
    expect(normalMark).not.toContain('gt-nlabel');

    const doneMark = renderToStaticMarkup(
      <GanttBar
        placement={{ kind: 'mark', left: 10 }}
        cls="gt-mark gt-pbar is-done"
        progress={100}
        gw={600}
      />,
    );
    expect(doneMark).not.toContain('gt-lamp');
    expect(doneMark).not.toContain('gt-pct');
    expect(doneMark).not.toContain('gt-nlabel');
    expect(doneMark).not.toContain('100%');

    const runMark = renderToStaticMarkup(
      <GanttBar
        placement={{ kind: 'mark', left: 10 }}
        cls="gt-mark gt-nbar is-run"
        progress={40}
        gw={600}
      />,
    );
    expect(runMark).not.toContain('gt-pct');
    expect(runMark).not.toContain('gt-nlabel');
    expect(runMark).not.toContain('40%');

    const nullRunMark = renderToStaticMarkup(
      <GanttBar
        placement={{ kind: 'mark', left: 10 }}
        cls="gt-mark gt-nbar is-run"
        progress={null}
        gw={600}
      />,
    );
    expect(nullRunMark).not.toContain('gt-nlabel');
    expect(nullRunMark).not.toContain('0%');

    const soonMark = renderToStaticMarkup(
      <GanttBar
        placement={{ kind: 'mark', left: 520 }}
        cls={nodeBarClass(makeNode({ status: '未开始' }), false, true)}
        progress={null}
        gw={600}
      />,
    );
    expect(soonMark).toContain('<span class="gt-nlabel is-left">快延期</span>');

    expect(projectBarClass(makeProject({ status: '已完成' }))).toBe('gt-pbar is-done');
    expect(projectBarClass(makeProject({ status: '进行中' }))).toBe('gt-pbar is-run');
    expect(projectBarClass(makeProject({ status: '暂停中' }))).toBe('gt-pbar is-pause');
    expect(projectBarClass(makeProject({ status: '后续工作' }))).toBe('gt-pbar is-idle');
    expect(projectBarClass(makeProject({ status: '停止' }))).toBe('gt-pbar is-stop');
    expect(projectBarClass(makeProject({ status: '进行中', lag: 2 }))).toBe(
      'gt-pbar is-run is-alert',
    );

    const filled = renderToStaticMarkup(
      <GanttBar
        placement={gtPlacement('2026-12-05', '2026-12-10', '2026-12-10', V)}
        cls="gt-pbar is-run"
        progress={50}
      />,
    );
    expect(filled).toContain('gt-fill');
    const doneFull = renderToStaticMarkup(
      <GanttBar
        placement={gtPlacement('2026-12-05', '2026-12-10', '2026-12-10', V)}
        cls="gt-pbar is-done"
        progress={null}
      />,
    );
    expect(doneFull).toContain('class="gt-fill" style="width:100%"');
    expect(doneFull).toContain('>100%</span>');
  });

  it('项目条进度/状态文字、超期里程碑角点与窄条外置文字', () => {
    const normal = renderToStaticMarkup(
      <GanttBar
        placement={gtPlacement('2026-12-05', '2026-12-10', '2026-12-10', V)}
        cls="gt-pbar is-run"
        progress={50}
      />,
    );
    expect(normal).toContain('class="gt-pct" style="left:8px"');
    expect(normal).toContain('50%');
    expect(normal).not.toContain('gt-lagt');

    const wideAlert = renderToStaticMarkup(
      <GanttBar
        placement={gtPlacement('2026-12-05', '2026-12-10', '2026-12-10', V)}
        cls="gt-pbar is-run is-alert"
        lagDays={2}
        progress={50}
      />,
    );
    expect(wideAlert).toMatch(/class="gt-lagt on-track" style="left:\d+px">已延期</);
    expect(wideAlert).toContain('class="gt-pct" style="left:8px"');
    expect(wideAlert).not.toContain('超期');

    const wideSoon = renderToStaticMarkup(
      <GanttBar
        placement={gtPlacement('2026-12-05', '2026-12-10', '2026-12-10', V)}
        cls="gt-pbar is-run is-soon"
        progress={50}
      />,
    );
    expect(wideSoon).toContain('class="gt-lagt on-track soon"');
    expect(wideSoon).toContain('>快延期</span>');
    expect(wideSoon).not.toContain('>已延期</span>');

    const narrowAlert = renderToStaticMarkup(
      <GanttBar
        placement={{ kind: 'bar', left: 1, width: 40, contL: false, contR: false }}
        cls="gt-pbar is-run is-alert"
        lagDays={2}
        progress={50}
      />,
    );
    expect(narrowAlert).not.toContain('gt-pct');
    expect(narrowAlert).not.toContain('is-zero');
    expect(narrowAlert).toContain('class="gt-lagt is-out"');
    expect(narrowAlert).toContain('>已延期</span>');

    const zero = renderToStaticMarkup(
      <GanttBar
        placement={{ kind: 'bar', left: 1, width: 200, contL: false, contR: false }}
        cls="gt-pbar is-run"
        progress={0}
      />,
    );
    expect(zero).not.toContain('gt-pct');
    expect(zero).not.toContain('>0%</span>');
    expect(zero).not.toContain('gt-fill');

    const alertMark = renderToStaticMarkup(
      <GanttBar
        placement={{ kind: 'mark', left: 10 }}
        cls="gt-pbar is-run is-alert"
        progress={null}
      />,
    );
    expect(alertMark).not.toContain('gt-lamp');
    expect(alertMark).not.toContain('gt-pct');
    expect(alertMark).toContain('<span class="gt-nlabel">已延期</span>');
  });

  it('各类进度条百分比只在条内：条外 0 个百分比标签、无 is-out，窄条省略且不改条宽', () => {
    const wide = { kind: 'bar' as const, left: 1, width: 300, contL: false, contR: false };
    const cases = [
      { html: renderToStaticMarkup(<GanttBar placement={wide} cls="gt-pbar is-run" progress={50} />), inside: '<span class="gt-pct" style="left:8px">50%</span>' },
      { html: renderToStaticMarkup(<GanttBar placement={wide} cls="gt-pbar is-done" progress={null} />), inside: '<span class="gt-pct" style="left:8px">100%</span>' },
      { html: renderToStaticMarkup(<GanttBar placement={wide} cls="gt-pbar is-run is-alert" progress={50} lagDays={2} />), inside: '<span class="gt-pct" style="left:8px">50%</span>' },
      { html: renderToStaticMarkup(<GanttBar placement={wide} cls="gt-nbar is-run" progress={50} />), inside: '<span class="gt-pct is-sm" style="left:4px">50%</span>' },
      { html: renderToStaticMarkup(<GanttBar placement={wide} cls="gt-nbar is-done" progress={100} />), inside: '<span class="gt-pct is-sm" style="left:4px">100%</span>' },
    ];
    for (const { html, inside } of cases) {
      expect(html).toContain(inside);
      expect(html).not.toContain('is-out');
      expect(html.replace(/<button[\s\S]*<\/button>/, '')).not.toContain('%');
    }
    const narrow = renderToStaticMarkup(
      <GanttBar placement={{ kind: 'bar', left: 1, width: 40, contL: false, contR: false }} cls="gt-pbar is-run is-alert" progress={50} lagDays={2} />,
    );
    expect(narrow).toContain('style="left:1px;width:40px"');
    expect(narrow).toContain('class="gt-lagt is-out"');
    expect(narrow).not.toContain('gt-pct');
    expect(narrow.slice(narrow.indexOf('</i>'))).not.toMatch(/>\s*\d+%</);
    const narrowNode = renderToStaticMarkup(
      <GanttBar placement={{ kind: 'bar', left: 1, width: 30, contL: false, contR: false }} cls="gt-nbar is-run" progress={50} />,
    );
    expect(narrowNode).toContain('style="left:1px;width:30px"');
    expect(narrowNode).not.toContain('gt-pct');
    expect(narrowNode.slice(narrowNode.indexOf('</i>'))).not.toMatch(/>\s*\d+%</);
    expect(renderToStaticMarkup(<GanttBar placement={wide} cls="gt-pbar is-run" progress={0} />)).not.toContain('%');
    expect(renderToStaticMarkup(<GanttBar placement={{ kind: 'mark', left: 10 }} cls="gt-mark gt-pbar is-done" progress={100} />)).not.toContain('%');
    expect(renderToStaticMarkup(<GanttBar placement={{ kind: 'mark', left: 10 }} cls="gt-mark gt-nbar is-run" progress={40} />)).not.toContain('%');
  });

  it('月/季/年与 1440/880 下条外无百分比标签，条内文字不溢出（窄条省略）', () => {
    const projects = () => [
      makeProject({
        planStart: '2026-12-05',
        planEnd: '2026-12-25',
        progress: '40%',
        progressPct: 40,
        nodes: [
          makeNode({ seq: 4, status: '进行中', nodeProgress: 50, pstart: '2026-12-10', plan: '2026-12-20' }),
        ],
      }),
    ];
    const check = (html: string) => {
      expect(html).not.toContain('gt-pct is-out');
      expect(html).not.toContain('is-zero');
      expect(html).not.toContain('gt-done-lab');
      expect(html).not.toMatch(/<span class="gt-nlabel[^"]*">\d+%<\/span>/);
      for (const m of html.matchAll(/<span class="gt-pct[^"]*"[^>]*>\d+%<\/span>/g)) {
        const before = html.slice(0, m.index);
        expect(before.lastIndexOf('<button')).toBeGreaterThan(before.lastIndexOf('</button>'));
      }
    };
    for (const scale of ['month', 'quarter', 'year'] as const) {
      const html = renderToStaticMarkup(
        <GanttRows
          projects={projects()}
          open={{ 1: true }}
          hideDone={false}
          today="2026-12-18"
          V={gtView(scale, '2026-12-01')}
          onSelectProject={() => undefined}
          onSelectNode={() => undefined}
          onToggleProject={() => undefined}
        />,
      );
      check(html);
      if (scale === 'month') expect(html).toContain('<span class="gt-pct" style="left:8px">40%</span>');
      if (scale === 'quarter') expect(html).toMatch(/<span class="gt-pct( is-sm)?" style="left:8px">40%<\/span>/);
    }
    const baseV = gtView('month', '2026-12-01');
    for (const width of [1440, 880]) {
      for (const leftHidden of [false, true]) {
        const V = ganttViewForWidth(baseV, leftHidden ? GT_LW_NARROW : GT_LW, width - GT_PANEL_W - 8);
        const html = renderToStaticMarkup(
          <GanttRows
            projects={projects()}
            open={{ 1: true }}
            hideDone={false}
            today="2026-12-18"
            V={V}
            leftHidden={leftHidden}
            onSelectProject={() => undefined}
            onSelectNode={() => undefined}
            onToggleProject={() => undefined}
          />,
        );
        check(html);
        expect(html).toContain('<span class="gt-pct" style="left:8px">40%</span>');
      }
    }
  });

  it('已延期/快延期判定：项目按未完成且计划完成日（含节点滞后），节点按未开始/进行中计划完成日', () => {
    const today = '2026-12-18';
    expect(projectBarClass(makeProject({ status: '进行中', planEnd: '2026-12-17' }), today)).toBe(
      'gt-pbar is-run is-alert',
    );
    expect(projectBarClass(makeProject({ status: '进行中', planEnd: today }), today)).toBe(
      'gt-pbar is-run is-soon',
    );
    expect(projectBarClass(makeProject({ status: '进行中', planEnd: '2026-12-25' }), today)).toBe(
      'gt-pbar is-run is-soon',
    );
    expect(projectBarClass(makeProject({ status: '进行中', planEnd: '2026-12-26' }), today)).toBe(
      'gt-pbar is-run',
    );
    for (const status of ['进行中', '暂停中', '后续工作'] as const) {
      expect(
        projectBarClass(makeProject({ status, planEnd: '2026-12-17', lag: 0 }), today),
      ).toContain('is-alert');
      expect(
        projectBarClass(makeProject({ status, planEnd: '2026-12-20', lag: 0 }), today),
      ).toContain('is-soon');
    }
    expect(
      projectBarClass(makeProject({ status: '进行中', planEnd: '2026-12-20', lag: 1 }), today),
    ).toContain('is-alert');
    for (const status of ['已完成', '停止'] as const) {
      const cls = projectBarClass(
        makeProject({ status, planEnd: '2026-12-17', lag: 1 }),
        today,
      );
      expect(cls).not.toContain('is-alert');
      expect(cls).not.toContain('is-soon');
    }

    expect(gtNodeOverdue(makeNode({ status: '进行中', plan: '2026-12-17' }), today)).toBe(true);
    expect(gtNodeDueSoon(makeNode({ status: '进行中', plan: '2026-12-17' }), today)).toBe(false);
    expect(gtNodeDueSoon(makeNode({ status: '进行中', plan: today }), today)).toBe(true);
    expect(gtNodeDueSoon(makeNode({ status: '未开始', plan: '2026-12-25' }), today)).toBe(true);
    expect(gtNodeDueSoon(makeNode({ status: '未开始', plan: '2026-12-26' }), today)).toBe(false);
    for (const status of ['已完成', '不适用'] as const) {
      expect(gtNodeOverdue(makeNode({ status, plan: '2026-12-17' }), today)).toBe(false);
      expect(gtNodeDueSoon(makeNode({ status, plan: today }), today)).toBe(false);
    }
    expect(nodeBarClass(makeNode({ status: '进行中' }), false, true)).toBe('gt-nbar is-soon');
    expect(nodeBarClass(makeNode({ status: '未开始' }), false, true)).toBe('gt-nbar is-soon');
  });
});

describe('数据映射与节点分组', () => {
  it('项目映射：code/计划日期/进度/滞后', () => {
    const mapped = toGanttProject(
      makeRow({
        project_no: 'P-009',
        name: '测试项目',
        plan_start_date: '2026-12-01',
        plan_finish_date: null,
        progress_pct: null,
        lagging_nodes: 3,
      }),
      [],
    );
    expect(mapped).toMatchObject({
      id: 1,
      code: 'P-009',
      name: '测试项目',
      planStart: '2026-12-01',
      planEnd: '',
      progress: '—',
      progressPct: null,
      lag: 3,
    });
    expect(
      toGanttProject(makeRow({ progress_pct: 75 }), []).progress,
    ).toBe('75%');
  });

  it('节点映射携带附件，甘特编辑弹窗可展示已有附件并上传', () => {
    const attachments = [
      { id: 1, name: '资料.pdf', size: 2048, mime: 'application/pdf', uploaded_by: '管理员', created_at: '2026-12-28T00:00:00' },
    ];
    const mapped = toGanttProject(makeRow(), [
      makeRawNode(7, {
        owner_name: '爱丽丝',
        owner_account_id: 3,
        attachments,
      }),
    ]);
    expect(mapped.nodes[0].attachments).toEqual(attachments);
    const html = renderToStaticMarkup(
      <NodeEditDialog
        node={ganttNodeToProjectNode(mapped.nodes[0])}
        form={ganttNodeEditForm(mapped.nodes[0])}
        error={null}
        saving={false}
        onChange={() => undefined}
        onCancel={() => undefined}
        onSave={() => undefined}
        user={{ id: 1, username: 'admin', display_name: '管理员', job_role: '产品经理', role: 'admin', must_change_password: false, onboarding_completed: true }}
        projectId={1}
      />,
    );
    expect(html).toContain('添加文件');
    expect(html).toContain('资料.pdf · 2.0 KB');
    expect(html).toContain('>删除</button>');
  });

  it('节点映射：owner 去空白、空值、计划开始日', () => {
    const mapped = toGanttProject(makeRow(), [
      makeRawNode(2, {
        name: '方案论证',
        owner_name: '  李思远  ',
        owner_account_id: null,
        updated_by: null,
        status: '进行中',
        plan_start_date: '2026-12-03',
        plan_date: '2026-12-10',
        actual_date: null,
      }),
      makeRawNode(1, { name: 'PRD/MRD', owner_name: '   ' }),
    ]);
    expect(mapped.nodes.map((n) => n.seq)).toEqual([1, 2]);
    expect(mapped.nodes[0]).toMatchObject({
      seq: 1,
      name: 'PRD/MRD',
      owner: '',
      plan: '',
      actual: '',
      pstart: '',
    });
    expect(mapped.nodes[1]).toMatchObject({
      seq: 2,
      name: '方案论证',
      owner: '李思远',
      status: '进行中',
      pstart: '2026-12-03',
      plan: '2026-12-10',
      actual: '',
    });
  });

  it('按 立项 #1–3 / EVT #4–20 / DVT #21–28 分组', () => {
    const nodes = Array.from({ length: 28 }, (_, i) => makeNode({ seq: i + 1 }));
    const groups = groupNodesByStage(nodes);
    expect(groups.map((g) => g.stage.name)).toEqual(['立项', 'EVT', 'DVT']);
    expect(groups.map((g) => g.nodes.length)).toEqual([3, 17, 8]);
    expect(groups.map((g) => g.stage.span)).toEqual(['#1–3', '#4–20', '#21–28']);
    expect(GANTT_STAGES).toHaveLength(3);
    expect(groupNodesByStage([]).map((g) => g.nodes.length)).toEqual([0, 0, 0]);
  });
});

describe('静态渲染', () => {
  it('加载态含甘特图 aria-label 与友好加载文案', () => {
    const html = renderToStaticMarkup(<GanttPage onOpenProject={() => undefined} />);
    expect(html).toContain('aria-label="甘特图"');
    expect(html).toContain('加载中…');
    expect(html).not.toContain('gt-toolbar');
  });

  it('ganttErrorMessage 区分 401 与普通失败', () => {
    expect(ganttErrorMessage(new ApiError(401, null))).toBe('登录已失效，请重新登录');
    expect(ganttErrorMessage(new Error('boom'))).toBe('加载失败，请重试');
  });

  it('有数据时渲染工具条、左表收起按钮、完成率/超期率两项统计与项目行', () => {
    const today = '2026-12-17';
    const projects = [
      makeProject({ id: 1, code: 'P-001', name: '项目A', status: '进行中', lag: 0 }),
      makeProject({
        id: 2,
        code: 'P-002',
        name: '项目B',
        status: '暂停中',
        planStart: '2026-12-02',
        planEnd: '2026-12-10',
        progress: '30%',
        progressPct: 30,
        lag: 2,
      }),
      makeProject({
        id: 3,
        code: 'P-003',
        name: '项目C',
        status: '已完成',
        planStart: '',
        planEnd: '2026-12-01',
        progress: '100%',
        progressPct: 100,
        lag: 0,
      }),
      makeProject({
        id: 4,
        code: 'P-004',
        name: '项目D',
        status: '停止',
        planStart: '2027-03-01',
        planEnd: '2027-05-01',
        progress: '—',
        progressPct: null,
        lag: 1,
      }),
    ];
    const html = renderToStaticMarkup(
      <GanttBoard projects={projects} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('id="gt-prev"');
    expect(html).toContain('aria-label="前一个月"');
    expect(html).toContain('id="gt-next"');
    expect(html).toContain('aria-label="后一个月"');
    expect(html).toContain('id="gt-month"');
    expect(html).toContain('2026 年 12 月');
    expect(html).toContain('data-scale="month"');
    expect(html).toContain('data-scale="quarter"');
    expect(html).toContain('data-scale="year"');
    expect(html).toContain('id="gt-today"');
    expect(html).toContain('>今天</button>');
    expect(html).toContain('id="gt-ltoggle"');
    expect(html).toContain('aria-label="收起左表"');
    expect(html).toContain('aria-pressed="false"');
    for (const id of ['gs-idle', 'gs-run', 'gs-done', 'gs-total']) {
      expect(html).not.toContain(`id="${id}"`);
    }
    expect(html).toContain('id="gs-rate">25%</b>');
    expect(html).toContain('id="gs-late">50%</b>');
    expect(html).toContain('gt-stat is-red');
    expect(html).toContain(
      '<button type="button" class="gt-lag" aria-label="查看 项目B 滞后节点">2</button>',
    );
    expect(html).not.toMatch(/class="gt-lag"[^>]*><i/);
    expect(html).not.toContain('gt-late-dot');
    expect(html).not.toContain('gt-lamp');
    expect(html).not.toContain('gt-sw-overdue');
    expect(html).toContain('data-code="P-001"');
    expect(html).toContain('aria-label="展开 项目A 节点"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('gt-grid');
    expect(html).not.toContain('is-lhide');
    expect(html).toContain(`width:${GT_LW + 152 * 30}px`);
    // 项目B 超期红标，项目A 临期标，项目C 已完成不红
    expect(html).toContain('<span class="date-overdue">2026-12-10</span>');
    expect(html).toContain('<span class="date-soon">2026-12-20</span>');
    expect(html).not.toContain('<span class="date-overdue">2026-12-01</span>');
    // 项目C 无开始日 → 菱形
    expect(html).toContain('gt-mark gt-jump gt-pbar is-done');
    // 月视图今天高亮与今天竖线
    expect(html).toContain('gt-rh-day is-today');
    expect(html).toContain('id="gt-todayline"');
    // 仅项目行负责人单元格带 title
    expect(html.replace(/<span class="gt-c gt-c-owner[^"]*" title="[^"]*">[^<]*<\/span>/g, '')).not.toContain('title=');
    expect(html).not.toContain('contenteditable');
  });
});


function hideFixture(): GanttProject[] {
  return [
    makeProject({
      id: 1,
      code: 'P-001',
      name: '项目A',
      status: '进行中',
      nodes: [
        makeNode({ seq: 1, name: '立项完成一', status: '已完成' }),
        makeNode({ seq: 3, name: '立项完成二', status: '已完成' }),
        makeNode({
          seq: 4,
          name: 'EVT完成',
          status: '已完成',
          plan: '2026-12-10',
          pstart: '2026-12-05',
        }),
        makeNode({
          seq: 21,
          name: 'DVT未开始',
          status: '未开始',
          plan: '2026-12-28',
          pstart: '2026-12-20',
        }),
      ],
    }),
    makeProject({
      id: 2,
      code: 'P-002',
      name: '项目B',
      status: '已完成',
      progress: '100%',
      progressPct: 100,
      nodes: [makeNode({ seq: 1, name: '已完成项目节点', status: '已完成', plan: '2026-12-10' })],
    }),
    makeProject({
      id: 3,
      code: 'P-003',
      name: '项目C',
      status: '暂停中',
      nodes: [makeNode({ seq: 1, name: '暂停项目节点', status: '进行中', plan: '2026-12-25' })],
    }),
  ];
}

describe('隐藏已完成开关', () => {
  const today = '2026-12-17';

  it('默认不勾，全量项目/节点/条均展示', () => {
    const projects = hideFixture();
    const html = renderToStaticMarkup(
      <GanttBoard projects={projects} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('隐藏已完成');
    expect(html).not.toContain('checked=""');
    // 仅项目行负责人单元格带 title
    expect(html.replace(/<span class="gt-c gt-c-owner[^"]*" title="[^"]*">[^<]*<\/span>/g, '')).not.toContain('title=');
    expect(html).toContain('data-code="P-001"');
    expect(html).toContain('data-code="P-002"');
    expect(html).toContain('data-code="P-003"');

    const rows = renderToStaticMarkup(
      <GanttRows
        projects={projects}
        open={{ 1: true, 2: true }}
        hideDone={false}
        today={today}
        V={gtView('month', '2026-12-01')}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(rows).toContain('gt-gname">立项</span>');
    expect(rows).toContain('gt-gname">EVT</span>');
    expect(rows).toContain('gt-gname">DVT</span>');
    expect(rows).toContain('data-seq="4"');
    expect(rows).toContain('data-seq="21"');
    expect(rows).toContain('gt-pbar is-done');
  });

  it('勾选后隐藏已完成项目整行及其节点/条，未完成项目下已完成节点与全完成分组一并隐藏', () => {
    const projects = hideFixture();
    const V = gtView('month', '2026-12-01');
    const rows = renderToStaticMarkup(
      <GanttRows
        projects={projects}
        open={{ 1: true, 2: true }}
        hideDone
        today={today}
        V={V}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    // 已完成项目 P-002 整行及其节点/条隐藏
    expect(rows).not.toContain('data-code="P-002"');
    expect(rows).not.toContain('项目B');
    // 未完成项目保留，其已完成节点（立项 #1/#3、EVT #4）隐藏
    expect(rows).toContain('data-code="P-001"');
    expect(rows).not.toContain('data-seq="1"');
    expect(rows).not.toContain('data-seq="3"');
    expect(rows).not.toContain('data-seq="4"');
    expect(rows).not.toContain('gt-nbar is-done');
    // 未完成节点 #21 及其条保留
    expect(rows).toContain('data-seq="21"');
    expect(rows).toContain('gt-nbar is-idle');
    // 全被隐藏的立项/EVT 分组标题不渲染，DVT 保留
    expect(rows).not.toContain('gt-gname">立项</span>');
    expect(rows).not.toContain('gt-gname">EVT</span>');
    expect(rows).toContain('gt-gname">DVT</span>');

    const full = renderToStaticMarkup(
      <GanttRows
        projects={projects}
        open={{ 1: true, 2: true }}
        hideDone={false}
        today={today}
        V={V}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    const count = (html: string, needle: string) => html.split(needle).length - 1;
    expect(count(rows, 'gt-jump')).toBeLessThan(count(full, 'gt-jump'));
  });

  it('过滤逻辑与统计口径：统计仍按全量项目计算', () => {
    const projects = hideFixture();
    expect(visibleGanttProjects(projects, false)).toHaveLength(3);
    expect(visibleGanttProjects(projects, true).map((p) => p.code)).toEqual(['P-001', 'P-003']);
    expect(gtStats(projects)).toEqual({
      total: 3,
      idle: 0,
      run: 2,
      done: 1,
      late: 0,
      rate: '33%',
      lateRate: '0%',
    });
  });

  it('∅ 按分组过滤：全完成分组不渲染，未完成节点保留', () => {
    const groups = visibleGanttGroups(hideFixture()[0].nodes, true);
    expect(groups.map((g) => g.stage.name)).toEqual(['DVT']);
    expect(groups[0].nodes.map((n) => n.seq)).toEqual([21]);
    expect(visibleGanttGroups(hideFixture()[0].nodes, false)).toHaveLength(3);
  });

  it('切尺度、点今天、收起/展开左表后保持勾选与过滤；取消勾选恢复', () => {
    const projects = hideFixture();
    let state = initGanttUi(today);
    expect(state.hideDone).toBe(false);
    expect(state.anchor).toBe('2026-12-01');
    state = ganttUiReducer(state, { type: 'hideDone', checked: true });
    state = ganttUiReducer(state, { type: 'scale', value: 'quarter' });
    expect(state.anchor).toBe('2026-12-01');
    state = ganttUiReducer(state, { type: 'shift', delta: 1, from: '2026-12-20' });
    expect(state.anchor).toBe('2027-03-20');
    state = ganttUiReducer(state, { type: 'today', today });
    state = ganttUiReducer(state, { type: 'left' });
    expect(state.hideDone).toBe(true);
    expect(state.scale).toBe('quarter');
    expect(state.anchor).toBe(today);
    expect(state.leftHidden).toBe(true);
    expect(visibleGanttProjects(projects, state.hideDone).map((p) => p.code)).toEqual([
      'P-001',
      'P-003',
    ]);
    state = ganttUiReducer(state, { type: 'left' });
    expect(state.leftHidden).toBe(false);
    expect(state.hideDone).toBe(true);
    state = ganttUiReducer(state, { type: 'hideDone', checked: false });
    expect(state.hideDone).toBe(false);
    expect(visibleGanttProjects(projects, state.hideDone)).toHaveLength(3);
  });

  it('全隐藏时显示克制空态', () => {
    const onlyDone = [hideFixture()[1]];
    const html = renderToStaticMarkup(
      <GanttBoard projects={onlyDone} today={today} onOpenProject={() => undefined} />,
    );
    // 默认不勾仍显示已完成项目
    expect(html).toContain('data-code="P-002"');
    const rows = renderToStaticMarkup(
      <GanttRows
        projects={onlyDone}
        open={{}}
        hideDone
        today={today}
        V={gtView('month', '2026-12-01')}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(rows).toContain('没有未完成项目');
    expect(rows).not.toContain('data-code=');
  });
});

describe('左表实际完成日/进度%拆列与节点条进度填充', () => {
  const today = '2026-12-17';
  const V = gtView('month', '2026-12-01');

  it('formatNodeProgress：已完成 100%、不适用 —、其余 N% 或 —', () => {
    expect(formatNodeProgress({ status: '已完成', nodeProgress: null })).toBe('100%');
    expect(formatNodeProgress({ status: '已完成', nodeProgress: 40 })).toBe('100%');
    expect(formatNodeProgress({ status: '不适用', nodeProgress: 60 })).toBe('—');
    expect(formatNodeProgress({ status: '进行中', nodeProgress: 50 })).toBe('50%');
    expect(formatNodeProgress({ status: '进行中', nodeProgress: 0 })).toBe('0%');
    expect(formatNodeProgress({ status: '未开始', nodeProgress: null })).toBe('—');
  });

  it('映射 actual 与 nodeProgress', () => {
    const mapped = toGanttProject(
      makeRow({ actual_finish_date: '2026-12-18' }),
      [
        makeRawNode(4, { node_progress: 35 }),
        makeRawNode(5, { node_progress: null }),
        makeRawNode(6),
      ],
    );
    expect(mapped.actual).toBe('2026-12-18');
    expect(toGanttProject(makeRow({ actual_finish_date: null }), []).actual).toBe('');
    expect(mapped.nodes.map((n) => n.nodeProgress)).toEqual([35, null, null]);
  });

  it('左表头拆成「实际完成日」「进度%」两列且不再有「实际/进度」', () => {
    const html = renderToStaticMarkup(
      <GanttBoard projects={hideFixture()} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('>实际完成日</span>');
    expect(html).toContain('>进度%</span>');
    expect(html).not.toContain('实际/进度');
  });

  it('项目行显示实际完成日（空为 —）与自动完成率', () => {
    const projects = [
      makeProject({
        id: 1,
        code: 'P-001',
        name: '项目A',
        actual: '2026-12-15',
        progress: '60%',
        progressPct: 60,
      }),
      makeProject({
        id: 2,
        code: 'P-002',
        name: '项目B',
        actual: '',
        progress: '—',
        progressPct: null,
      }),
    ];
    const rows = renderToStaticMarkup(
      <GanttRows
        projects={projects}
        open={{}}
        hideDone={false}
        today={today}
        V={V}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(rows).toContain('>2026-12-15</span>');
    expect(rows).toContain('>60%</span>');
    expect(rows).toContain('>—</span>');
  });

  it('节点行分别显示实际完成日与节点进度%（N%、—、100%、—）', () => {
    const projects = [
      makeProject({
        id: 1,
        code: 'P-001',
        name: '项目A',
        nodes: [
          makeNode({
            seq: 4,
            name: '节点4',
            status: '进行中',
            actual: '2026-12-16',
            nodeProgress: 35,
          }),
          makeNode({ seq: 5, name: '节点5', status: '进行中', actual: '', nodeProgress: null }),
          makeNode({ seq: 6, name: '节点6', status: '已完成', actual: '', nodeProgress: null }),
          makeNode({ seq: 7, name: '节点7', status: '不适用', actual: '', nodeProgress: 50 }),
        ],
      }),
    ];
    const rows = renderToStaticMarkup(
      <GanttRows
        projects={projects}
        open={{ 1: true }}
        hideDone={false}
        today={today}
        V={V}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(rows).toContain('>2026-12-16</span>');
    expect(rows).toContain('<span class="gt-c gt-c-pg num">35%</span>');
    expect(rows).toContain('<span class="gt-c gt-c-pg num">—</span>');
    expect(rows).toContain('<span class="gt-c gt-c-pg num">100%</span>');
    expect(rows).toContain('<span class="gt-c gt-c-pg num">50%</span>');
  });

  it('节点条填充长=进度、颜色=状态，进度%在条内、条外仅警示字（无 is-out/无红点）', () => {
    const renderNodeRow = (n: GanttNode) =>
      renderToStaticMarkup(
        <GanttRows
          projects={[
            makeProject({
              id: 1,
              code: 'P-001',
              name: '项目A',
              progress: '—',
              progressPct: null,
              nodes: [n],
            }),
          ]}
          open={{ 1: true }}
          hideDone={false}
          today={today}
          V={V}
          onSelectProject={() => undefined}
          onSelectNode={() => undefined}
          onToggleProject={() => undefined}
        />,
      );
    const half = renderNodeRow(
      makeNode({ seq: 4, status: '进行中', nodeProgress: 50, pstart: '2026-12-20', plan: '2026-12-30' }),
    );
    expect(half).toContain('gt-nbar is-run');
    expect(half).toContain('class="gt-fill" style="width:50%"');
    expect(half).toContain('<span class="gt-pct is-sm" style="left:4px">50%</span>');
    expect(half).not.toContain('is-out');
    expect(half).not.toMatch(/<span class="gt-nlabel[^"]*">(?:50%|进行中)<\/span>/);

    const early = renderNodeRow(
      makeNode({ seq: 4, status: '进行中', nodeProgress: 50, pstart: '2026-12-25', plan: '2026-12-26' }),
    );
    expect(early).toContain('class="gt-fill" style="width:50%"');
    expect(early).toContain('<span class="gt-pct is-sm" style="left:4px">50%</span>');
    expect(early).not.toMatch(/<span class="gt-nlabel[^"]*">50%<\/span>/);

    const empty = renderNodeRow(
      makeNode({ seq: 4, status: '进行中', nodeProgress: null, pstart: '2026-12-20', plan: '2026-12-30' }),
    );
    expect(empty).toContain('gt-nbar is-run');
    expect(empty).not.toContain('gt-fill');
    expect(empty.slice(empty.indexOf('gt-nrow'))).not.toContain('gt-pct');
    expect(empty).not.toContain('gt-nlabel');
    expect(empty).not.toContain('>0%</span>');

    const zero = renderNodeRow(
      makeNode({ seq: 4, status: '进行中', nodeProgress: 0, pstart: '2026-12-20', plan: '2026-12-30' }),
    );
    expect(zero).toContain('gt-nbar is-run');
    expect(zero).not.toContain('gt-fill');
    expect(zero.slice(zero.indexOf('gt-nrow'))).not.toContain('gt-pct');
    expect(zero).not.toContain('gt-nlabel');
    expect(zero).not.toMatch(/<span class="gt-nlabel[^"]*">0%<\/span>/);

    const done = renderNodeRow(
      makeNode({ seq: 4, status: '已完成', nodeProgress: 100, pstart: '2026-12-20', plan: '2026-12-25' }),
    );
    expect(done).toContain('gt-planbar is-solo');
    expect(done).not.toContain('gt-fill');
    expect(done.slice(done.indexOf('gt-nbar'))).not.toContain('gt-pct');
    expect(done.slice(done.indexOf('gt-nbar'))).not.toContain('100%');
    expect(done).not.toContain('gt-done-lab');
    expect(done).not.toMatch(/<span class="gt-nlabel[^"]*">已完成<\/span>/);

    const idle = renderNodeRow(
      makeNode({ seq: 4, status: '未开始', nodeProgress: null, pstart: '2026-12-20', plan: '2026-12-30' }),
    );
    expect(idle).toContain('gt-nbar is-idle');
    expect(idle).not.toContain('gt-fill');
    expect(idle.slice(idle.indexOf('gt-nrow'))).not.toContain('gt-pct');
    expect(idle).not.toContain('gt-nlabel');

    const idleWithPct = renderNodeRow(
      makeNode({ seq: 4, status: '未开始', nodeProgress: 40, pstart: '2026-12-20', plan: '2026-12-30' }),
    );
    expect(idleWithPct).toContain('gt-nbar is-idle');
    expect(idleWithPct).not.toContain('gt-fill');
    expect(idleWithPct).not.toContain('gt-nlabel');

    const na = renderNodeRow(
      makeNode({ seq: 4, status: '不适用', nodeProgress: 50, pstart: '2026-12-20', plan: '2026-12-20' }),
    );
    expect(na).toContain('gt-nbar is-idle');
    expect(na).not.toContain('gt-fill');
    expect(na.slice(na.indexOf('gt-nrow'))).not.toContain('gt-pct');
    expect(na).not.toContain('gt-nlabel');

    const narrow = renderNodeRow(
      makeNode({ seq: 4, status: '进行中', nodeProgress: 50, pstart: '2026-12-30', plan: '2026-12-30' }),
    );
    expect(narrow).toContain('gt-nbar is-run');
    expect(narrow).toContain('class="gt-fill" style="width:50%"');
    expect(narrow).toContain('width:28px');
    expect(narrow.slice(narrow.indexOf('gt-nbar'))).not.toContain('gt-pct');
    expect(narrow).not.toContain('is-out');
    expect(narrow).not.toMatch(/<span class="gt-nlabel[^"]*">50%<\/span>/);

    const soon = renderNodeRow(
      makeNode({ seq: 4, status: '未开始', nodeProgress: null, pstart: '2026-12-15', plan: '2026-12-20' }),
    );
    expect(soon).toContain('gt-nbar is-soon');
    expect(soon).not.toContain('gt-fill');
    expect(soon.slice(soon.indexOf('gt-nrow'))).not.toContain('gt-pct');
    expect(soon).toMatch(/<span class="gt-nlabel[^"]*">快延期<\/span>/);

    const late = renderNodeRow(
      makeNode({ seq: 4, status: '进行中', nodeProgress: 30, pstart: '2026-12-05', plan: '2026-12-10' }),
    );
    expect(late).toContain('gt-nbar is-late');
    expect(late).toContain('class="gt-fill" style="width:30%"');
    expect(late.slice(late.indexOf('gt-nrow'))).not.toContain('gt-pct');
    expect(late).toMatch(/<span class="gt-nlabel[^"]*">已延期<\/span>/);
    expect(late).toContain('date-overdue');
    expect(late).not.toContain('gt-late-dot');
    expect(late).not.toContain('gt-lamp');

    const lateIdle = renderNodeRow(
      makeNode({ seq: 4, status: '未开始', nodeProgress: 40, pstart: '2026-12-05', plan: '2026-12-10' }),
    );
    expect(lateIdle).toContain('gt-nbar is-late');
    expect(lateIdle).not.toContain('gt-fill');
    expect(lateIdle.slice(lateIdle.indexOf('gt-nrow'))).not.toContain('gt-pct');
    expect(lateIdle).toMatch(/<span class="gt-nlabel[^"]*">已延期<\/span>/);

    const pauseBar = renderToStaticMarkup(
      <GanttBar
        placement={gtPlacement('2026-12-05', '2026-12-10', '2026-12-10', V)}
        cls="gt-nbar is-pause"
        progress={40}
      />,
    );
    expect(pauseBar).toContain('gt-nbar is-pause');
    expect(pauseBar).toContain('class="gt-fill" style="width:40%"');
    expect(pauseBar.slice(pauseBar.indexOf('gt-nrow'))).not.toContain('gt-pct');
    expect(pauseBar).not.toContain('gt-nlabel');

    const pauseNull = renderToStaticMarkup(
      <GanttBar
        placement={gtPlacement('2026-12-05', '2026-12-10', '2026-12-10', V)}
        cls="gt-nbar is-pause"
        progress={null}
      />,
    );
    expect(pauseNull).not.toContain('gt-fill');
    expect(pauseNull).not.toContain('gt-nlabel');

    const doneOut = renderNodeRow(
      makeNode({ seq: 4, status: '已完成', nodeProgress: 100, pstart: '2026-10-01', plan: '2026-10-10' }),
    );
    expect(doneOut).toContain('<span class="gt-doneout" data-code="P-001">已完成</span>');
    expect(doneOut).not.toContain('gt-nbar');
  });

  it('项目条填充宽＝进度%（左截断也不按日期裁剪）：4%/10%/99%/0%/null/已完成', () => {
    const render = (progressPct: number | null, status: GanttProject['status'] = '进行中') =>
      renderToStaticMarkup(
        <GanttRows
          projects={[
            makeProject({
              id: 1,
              code: 'DEMO-102',
              name: '项目A',
              status,
              planStart: '2026-11-20',
              planEnd: '2026-12-10',
              progress: progressPct === null ? '—' : `${progressPct}%`,
              progressPct,
            }),
          ]}
          open={{}}
          hideDone={false}
          today={today}
          V={V}
          onSelectProject={() => undefined}
          onSelectNode={() => undefined}
          onToggleProject={() => undefined}
        />,
      );
    const at4 = render(4);
    expect(at4).toContain('gt-cont-l');
    expect(at4).toContain('class="gt-fill" style="width:4%"');
    expect(at4).not.toContain('gt-pct');
    expect(at4).not.toContain('is-out');
    const at10 = render(10);
    expect(at10).toContain('class="gt-fill" style="width:10%"');
    expect(at10).not.toContain('gt-pct');
    expect(at10).not.toContain('is-out');
    const at99 = render(99);
    expect(at99).toContain('class="gt-fill" style="width:99%"');
    expect(at99).not.toContain('width:100%');
    expect(at99).toContain('<span class="gt-pct" style="left:16px">99%</span>');
    const zero = render(0);
    expect(zero).not.toContain('gt-pct');
    expect(zero).not.toContain('is-out');
    expect(zero.slice(zero.indexOf('<div class="gt-r">'))).not.toContain('>0%</span>');
    expect(zero).not.toContain('gt-fill');
    const none = render(null);
    expect(none).toContain('<span class="gt-pct is-muted" style="left:16px">—</span>');
    expect(none).not.toContain('is-out');
    expect(none).not.toContain('gt-fill');
    const done = render(100, '已完成');
    expect(done).toContain('class="gt-fill" style="width:100%"');
    expect(done).toContain('<span class="gt-pct" style="left:16px">100%</span>');
  });

  it('99% 节点条按真实进度 99% 填充，条内进度文字与左表同为 99%（工期 10/50/100 天）', () => {
    const wideV = gtView('month', '2026-12-01', '2027-06-30');
    [10, 50, 100].forEach((days) => {
      const html = renderToStaticMarkup(
        <GanttRows
          projects={[
            makeProject({
              id: 1,
              code: 'P-001',
              name: '项目A',
              progress: '—',
              progressPct: null,
              nodes: [
                makeNode({
                  seq: 4,
                  status: '进行中',
                  nodeProgress: 99,
                  pstart: '2026-12-20',
                  plan: addDays('2026-12-20', days - 1),
                }),
              ],
            }),
          ]}
          open={{ 1: true }}
          hideDone={false}
          today={today}
          V={wideV}
          onSelectProject={() => undefined}
          onSelectNode={() => undefined}
          onToggleProject={() => undefined}
        />,
      );
      expect(html).toContain('<span class="gt-c gt-c-pg num">99%</span>');
      expect(html).toContain('<span class="gt-pct is-sm" style="left:4px">99%</span>');
      expect(html).not.toContain('is-out');
      expect(html).toContain('class="gt-fill" style="width:99%"');
      expect(html).not.toMatch(/class="gt-nlabel[^"]*">99%<\/span>/);
      expect(html).not.toContain('class="gt-fill" style="width:100%"');
    });
  });

  it('项目条 96% 不显示 100%，100% 满条且左侧与条上数值一致', () => {
    const wideV = gtView('month', '2026-12-01', '2027-06-30');
    const renderProject = (progressPct: number) =>
      renderToStaticMarkup(
        <GanttRows
          projects={[
            makeProject({
              id: 1,
              code: 'P-001',
              name: '项目A',
              planStart: '2026-12-05',
              planEnd: '2026-12-14',
              progress: `${progressPct}%`,
              progressPct,
            }),
          ]}
          open={{}}
          hideDone={false}
          today={today}
          V={wideV}
          onSelectProject={() => undefined}
          onSelectNode={() => undefined}
          onToggleProject={() => undefined}
        />,
      );
    const at96 = renderProject(96);
    expect(at96).toContain('<span class="gt-c gt-c-pg num">96%</span>');
    expect(at96).toContain('>96%</span>');
    expect(at96).not.toContain('>100%</span>');
    const fill96 = at96.match(/class="gt-fill" style="width:(\d+)%"/);
    expect(fill96).not.toBeNull();
    expect(Number(fill96![1])).toBe(96);

    const at100 = renderProject(100);
    expect(at100).toContain('<span class="gt-c gt-c-pg num">100%</span>');
    expect(at100).toContain('<span class="gt-pct" style="left:8px">100%</span>');
    expect(at100).toContain('class="gt-fill" style="width:100%"');

    const zero = renderProject(0);
    expect(zero).not.toContain('gt-pct');
    expect(zero).not.toContain('is-out');
    expect(zero.slice(zero.indexOf('<div class="gt-r">'))).not.toContain('>0%</span>');
    expect(zero).not.toContain('gt-fill');
  });

  it('未完成项目条各状态均传递进度填充与百分比，null 显示 — 且不填充', () => {
    const wideV = gtView('month', '2026-12-01', '2027-06-30');
    const render = (status: GanttProject['status'], progressPct: number | null) =>
      renderToStaticMarkup(
        <GanttRows
          projects={[
            makeProject({
              id: 1,
              code: 'P-001',
              name: '项目A',
              status,
              planStart: '2026-12-05',
              planEnd: '2026-12-25',
              progress: progressPct === null ? '—' : `${progressPct}%`,
              progressPct,
            }),
          ]}
          open={{}}
          hideDone={false}
          today={today}
          V={wideV}
          onSelectProject={() => undefined}
          onSelectNode={() => undefined}
          onToggleProject={() => undefined}
        />,
      );
    for (const status of ['后续工作', '暂停中', '进行中', '停止'] as const) {
      const html = render(status, 40);
      expect(html).toContain('<span class="gt-c gt-c-pg num">40%</span>');
      expect(html).toMatch(/class="gt-pct[^"]*"[^>]*>40%<\/span>/);
      const fill = html.match(/class="gt-fill" style="width:(\d+)%"/);
      expect(fill).not.toBeNull();
      expect(Number(fill![1])).toBe(40);
    }
    const zero = render('后续工作', 0);
    expect(zero).toContain('<span class="gt-c gt-c-pg num">0%</span>');
    expect(zero).not.toContain('gt-pct');
    expect(zero).not.toContain('is-out');
    expect(zero.slice(zero.indexOf('<div class="gt-r">'))).not.toContain('>0%</span>');
    expect(zero).not.toContain('gt-fill');
    const none = render('后续工作', null);
    expect(none).toContain('<span class="gt-c gt-c-pg num">—</span>');
    expect(none).toContain('<span class="gt-pct is-muted" style="left:8px">—</span>');
    expect(none).not.toContain('is-out');
    expect(none).not.toContain('gt-fill');
    expect(none).not.toContain('is-zero');
    expect(none).not.toMatch(/>0%<\/span>/);
  });

  it('已完成项目视窗内满格绿条＋100% 不重复标签；计划日期在视图外条区左侧显示完成标签', () => {
    const projects = [
      makeProject({
        id: 1,
        code: 'P-001',
        name: '项目A',
        status: '已完成',
        planStart: '2026-12-05',
        planEnd: '2026-12-10',
        progress: '100%',
        progressPct: 100,
      }),
      makeProject({
        id: 2,
        code: 'P-002',
        name: '项目B',
        status: '已完成',
        planStart: '2026-09-01',
        planEnd: '2026-10-10',
        progress: '100%',
        progressPct: 100,
      }),
      makeProject({
        id: 3,
        code: 'P-003',
        name: '项目C',
        status: '已完成',
        planStart: '',
        planEnd: '2026-10-10',
        progress: '100%',
        progressPct: 100,
      }),
    ];
    const html = renderToStaticMarkup(
      <GanttRows
        projects={projects}
        open={{}}
        hideDone={false}
        today={today}
        V={V}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(html).toMatch(/class="gt-bar gt-jump gt-pbar is-done" style="left:121px;width:178px"><i class="gt-fill" style="width:100%"><\/i><span class="gt-pct" style="left:8px">100%<\/span><\/button>/);
    expect(html).not.toContain('<span class="gt-doneout" data-code="P-001">');
    expect(html).toContain('<span class="gt-doneout" data-code="P-002">已完成</span>');
    expect(html).toContain('<span class="gt-doneout" data-code="P-003">已完成</span>');
    expect(html).not.toContain('已完成 100%');
  });
});

describe('甘特时间轴按最早数据日期自适应', () => {
  afterEach(clearGanttUi);

  const today = '2026-12-18';
  const adaptiveProjects = (): GanttProject[] => [
    makeProject({
      id: 1,
      code: 'P-001',
      name: '项目A',
      planStart: '2026-12-20',
      planEnd: '2027-01-15',
      nodes: [
        makeNode({ seq: 1, pstart: '2026-12-20', plan: '2026-12-25' }),
        makeNode({ seq: 2, status: '已完成', pstart: '2026-12-22', plan: '2026-12-28' }),
      ],
    }),
    makeProject({
      id: 2,
      code: 'P-002',
      name: '项目B',
      status: '已完成',
      progress: '100%',
      progressPct: 100,
      planStart: '2026-12-22',
      planEnd: '2026-12-28',
      actual: '2027-02-10',
    }),
  ];

  it('ganttDataRange：最早取计划日期（节点 plan_start_date 优先、项目 plan_start_date 优先），最晚覆盖所有数据日期', () => {
    const projects = [
      makeProject({
        id: 1,
        planStart: '2026-12-25',
        planEnd: '2027-01-10',
        actual: '2027-02-01',
        nodes: [
          makeNode({ seq: 1, pstart: '2026-12-20', plan: '2026-12-28' }),
          makeNode({ seq: 2, pstart: '', plan: '2026-12-22' }),
        ],
      }),
    ];
    expect(ganttDataRange(projects, false)).toEqual({ first: '2026-12-20', last: '2027-02-01' });
  });

  it('ganttDataRange：无计划日期时 first 为 null，实际日期只参与右端', () => {
    const range = ganttDataRange(
      [
        makeProject({ id: 1, planStart: '', planEnd: '', actual: '2027-01-05', nodes: [] }),
        makeProject({ id: 2, planStart: '', planEnd: '2026-12-15', actual: '', nodes: [] }),
      ],
      false,
    );
    expect(range).toEqual({ first: '2026-12-15', last: '2027-01-05' });
    expect(
      ganttDataRange(
        [makeProject({ id: 1, planStart: '', planEnd: '', actual: '2027-01-05', nodes: [] })],
        false,
      ),
    ).toEqual({ first: null, last: '2027-01-05' });
  });

  it('ganttDataRange：隐藏已完成口径参与最早/最晚日期', () => {
    const projects = [
      makeProject({ id: 1, code: 'P-001', planStart: '2027-01-10', planEnd: '2027-02-01' }),
      makeProject({
        id: 2,
        code: 'P-002',
        status: '已完成',
        planStart: '2026-12-01',
        planEnd: '2026-12-05',
        actual: '2027-03-01',
      }),
    ];
    expect(ganttDataRange(projects, false)).toEqual({ first: '2026-12-01', last: '2027-03-01' });
    expect(ganttDataRange(projects, true)).toEqual({ first: '2027-01-10', last: '2027-02-01' });
  });

  it('旧自动快照（anchor=null）仍按最早计划日期 2026-12-20 贴边起窗，右端覆盖最晚数据', () => {
    const projects = [
      makeProject({
        id: 1,
        planStart: '2026-12-20',
        planEnd: '2027-01-15',
        nodes: [makeNode({ seq: 1, pstart: '2026-12-20', plan: '2026-12-25' })],
      }),
    ];
    const range = ganttDataRange(projects, false);
    const V = gtView('month', range.first!, range.last);
    expect(V.first).toBe('2026-12-20');
    expect(V.last).toBe('2027-01-19');
    expect(V.start).toBe('2026-12-20');
    expect(V.clipStart).toBe('2026-12-20');
    expect(V.clipEnd).toBe('2027-01-19');
    expect(gtPlacement('2026-12-20', '2026-12-25', '2026-12-25', V)).toMatchObject({
      kind: 'bar',
      left: 1,
      contL: false,
    });
    expect(gtPlacement('', '2026-12-20', '2026-12-20', V)).toEqual({ kind: 'mark', left: 7 });

    saveGanttUi({ ...initGanttUi(today), anchor: null });
    const html = renderToStaticMarkup(
      <GanttBoard projects={projects} today={today} onOpenProject={() => undefined} />,
    );
    // 表头第一格即 12-20，不再从 12-01 起留白
    expect(html).toMatch(/<div class="gt-rh-days"><div class="gt-rh-day"><b>20<\/b><span>日<\/span><\/div>/);
    expect(html.match(/class="gt-rh-day[" ]/g)!.length).toBe(31);
    expect(html).toContain(`width:${GT_LW + 31 * 30}px`);
    // 今天 12-18 早于窗口起点，今天线隐藏
    expect(html).toMatch(/id="gt-todayline"[^>]*hidden=""/);
  });

  it('月档右端自然窗口不足时延伸到最晚数据日期', () => {
    const V = gtView('month', '2026-12-20', '2027-02-10');
    expect(V.first).toBe('2026-12-20');
    expect(V.last).toBe('2027-02-10');
    expect(V.span).toBe(53);
    expect(V.gw).toBe(53 * 30);
  });

  it('季/年档默认同样从最早数据日期起，切档不回 1 号/1 月', () => {
    const start = '2026-12-20';
    const lastData = '2027-02-10';
    const q = gtView('quarter', start, lastData);
    expect(q.first).toBe('2026-12-20');
    expect(q.last).toBe('2027-03-19');
    expect(q.label).toBe('2026 年 Q4');
    const y = gtView('year', start, lastData);
    expect(y.first).toBe('2026-12-20');
    expect(y.last).toBe('2027-12-19');
    expect(y.span).toBe(365);

    let state = initialGanttUi(today, {
      scale: 'month',
      anchor: start,
      open: {},
      leftHidden: false,
      hideDone: false,
    });
    const starts = [gtView(state.scale, state.anchor!, lastData).first];
    for (const scale of ['quarter', 'year'] as const) {
      state = ganttUiReducer(state, { type: 'scale', value: scale });
      starts.push(gtView(state.scale, state.anchor!, lastData).first);
    }
    expect(starts).toEqual(['2026-12-20', '2026-12-20', '2026-12-20']);

    // 默认无快照时锚定今天所在月份 1 号，切档不再回到 1 月/最早数据
    const auto = ganttUiReducer(initGanttUi(today), { type: 'scale', value: 'year' });
    expect(auto.anchor).toBe('2026-12-01');
    expect(gtView(auto.scale, auto.anchor!, lastData).first).toBe('2026-12-01');

    saveGanttUi({ ...initGanttUi(today), scale: 'quarter' });
    const qhtml = renderToStaticMarkup(
      <GanttBoard projects={adaptiveProjects()} today={today} onOpenProject={() => undefined} />,
    );
    expect(qhtml).toContain('id="gt-month-label">2026 年 Q4</span>');
    expect(qhtml).not.toContain('>10/1<');
    saveGanttUi({ ...initGanttUi(today), scale: 'year' });
    const yhtml = renderToStaticMarkup(
      <GanttBoard projects={adaptiveProjects()} today={today} onOpenProject={() => undefined} />,
    );
    expect(yhtml).toContain('2026 年');
    expect(yhtml).toMatch(/class="gt-rh-mo2(?: is-today)?" style="left:0;width:\d+px">12 月</);
  });

  it('时间轴月份标签完整显示：完整月可读，跨年与各尺度边缘残缺月放不下时不输出文字不压字', () => {
    const today = '2026-12-23';
    saveGanttUi({ ...initGanttUi(today), scale: 'year', anchor: today });
    const yhtml = renderToStaticMarkup(
      <GanttBoard projects={adaptiveProjects()} today={today} onOpenProject={() => undefined} />,
    );
    expect(yhtml).toMatch(
      /class="gt-rh-mo2 is-today is-lclip" style="left:0;width:18px"><\/div>/,
    );
    for (const m of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
      expect(yhtml).toMatch(new RegExp(`class="gt-rh-mo2[^"]*" style="left:\\d+px;width:\\d+px">${m} 月<`));
    }
    saveGanttUi({ ...initGanttUi(today), scale: 'year', anchor: '2026-12-02' });
    const yEdge = renderToStaticMarkup(
      <GanttBoard projects={adaptiveProjects()} today={today} onOpenProject={() => undefined} />,
    );
    expect(yEdge).toMatch(/class="gt-rh-mo2[^"]*is-rclip" style="left:\d+px;width:2px"><\/div>/);
    saveGanttUi({ ...initGanttUi(today), scale: 'quarter', anchor: today });
    const qhtml = renderToStaticMarkup(
      <GanttBoard projects={adaptiveProjects()} today={today} onOpenProject={() => undefined} />,
    );
    expect(qhtml).toMatch(/class="gt-rh-mo is-lclip" style="left:0;width:63px"><\/div>/);
    expect(qhtml).toMatch(/class="gt-rh-wk is-today" style="left:0;width:49px">12\/23<\/div>/);
    expect(qhtml).toContain('>2027 年 1 月</div>');
    expect(qhtml).toContain('>2027 年 2 月</div>');
    saveGanttUi({ ...initGanttUi(today), scale: 'month', anchor: today });
    const mhtml = renderToStaticMarkup(
      <GanttBoard projects={adaptiveProjects()} today={today} onOpenProject={() => undefined} />,
    );
    expect(mhtml).not.toContain('is-lclip');
    expect(mhtml).toContain('>2026 年 12 月</div>');
    expect(mhtml).toContain('>2027 年 1 月</div>');
    for (const leftHidden of [false, true]) {
      for (const hideDone of [false, true]) {
        saveGanttUi({ ...initGanttUi(today), scale: 'year', anchor: today, leftHidden, hideDone });
        const html = renderToStaticMarkup(
          <GanttBoard projects={adaptiveProjects()} today={today} onOpenProject={() => undefined} />,
        );
        expect(html).toContain('is-today is-lclip" style="left:0;width:18px"></div>');
      }
    }
  });

  it('月/季/年三尺度与 1440/880、左表展开/收起下月份标签互不重叠：放不下完整标签的残缺月不输出文字', () => {
    const today = '2026-12-23';
    const textW = (s: string, fs: number) =>
      [...s].reduce((a, ch) => a + (ch.charCodeAt(0) > 127 ? fs : fs * 0.6), 0);
    const cellsOf = (html: string, cls: string) =>
      [...html.matchAll(/<div class="([^"]*)" style="left:(\d+)(?:px)?;width:(\d+)px">([^<]*)<\/div>/g)]
        .filter((m) => m[1].split(' ').includes(cls))
        .map((m) => ({ cls: m[1], left: Number(m[2]), width: Number(m[3]), text: m[4] }));
    let sawLeft = false;
    let sawRight = false;
    for (const scale of ['month', 'quarter', 'year'] as const) {
      const cls = scale === 'year' ? 'gt-rh-mo2' : 'gt-rh-mo';
      const fs = scale === 'year' ? 11 : 12;
      const pad = scale === 'year' ? 6 : 18;
      const labelRe = scale === 'year' ? /^(?:[1-9]|1[0-2]) 月$/ : /^\d{4} 年 (?:[1-9]|1[0-2]) 月$/;
      for (const anchor of ['2026-12-01', '2026-12-02', '2026-12-23', '2026-12-29']) {
        for (const width of [1440, 880]) {
          for (const leftHidden of [false, true]) {
            const V = ganttViewForWidth(gtView(scale, anchor), leftHidden ? GT_LW_NARROW : GT_LW, width - GT_PANEL_W - 8);
            const html = renderToStaticMarkup(<GanttHead V={V} today={today} focus={null} />);
            const cells = cellsOf(html, cls);
            expect(cells.length).toBeGreaterThan(0);
            let cellRight = -Infinity;
            let textRight = -Infinity;
            let visible = 0;
            for (const c of cells) {
              expect(c.left).toBeGreaterThanOrEqual(cellRight - 1);
              if (scale === 'year' && cellRight !== -Infinity) expect(c.left).toBe(cellRight);
              cellRight = c.left + c.width;
              const tokens = c.cls.split(' ');
              const isL = tokens.includes('is-lclip');
              const isR = tokens.includes('is-rclip');
              sawLeft = sawLeft || isL;
              sawRight = sawRight || isR;
              if (isL || isR) {
                expect(c.text).toBe('');
                continue;
              }
              if (!c.text) continue;
              visible++;
              expect(c.text).toMatch(labelRe);
              const tw = textW(c.text, fs);
              expect(tw + pad).toBeLessThanOrEqual(c.width + 0.001);
              const tl = c.left + (c.width - tw) / 2;
              expect(tl).toBeGreaterThanOrEqual(c.left);
              expect(tl + tw).toBeLessThanOrEqual(c.left + c.width);
              expect(tl).toBeGreaterThanOrEqual(textRight);
              textRight = tl + tw;
            }
            expect(visible).toBeGreaterThan(0);
          }
        }
      }
    }
    expect(sawLeft).toBe(true);
    expect(sawRight).toBe(true);
  });

  it('年视图月格取整后相邻边界不相交（含 19 个月长跨度）', () => {
    const today = '2026-12-23';
    const cases: [string, string | null][] = [
      ['2026-12-23', null],
      ['2026-12-02', null],
      ['2026-01-01', '2027-07-31'],
      ['2026-03-15', '2027-09-30'],
    ];
    for (const [anchor, lastData] of cases) {
      for (const width of [1440, 880]) {
        for (const leftHidden of [false, true]) {
          const V = ganttViewForWidth(
            gtView('year', anchor, lastData),
            leftHidden ? GT_LW_NARROW : GT_LW,
            width - GT_PANEL_W - 8,
          );
          const html = renderToStaticMarkup(<GanttHead V={V} today={today} focus={null} />);
          const cells = [
            ...html.matchAll(/<div class="gt-rh-mo2[^"]*" style="left:(\d+)(?:px)?;width:(\d+)px"/g),
          ].map((m) => ({ left: Number(m[1]), width: Number(m[2]) }));
          expect(cells.length).toBeGreaterThan(5);
          for (let i = 0; i < cells.length; i++) {
            expect(cells[i].width).toBeGreaterThan(0);
            if (i > 0) expect(cells[i].left).toBe(cells[i - 1].left + cells[i - 1].width);
          }
        }
      }
    }
  });

  it('无任何计划日期时默认定位到今天所在月份，今天线在视图内', () => {
    const projects = [
      makeProject({ id: 1, planStart: '', planEnd: '', actual: '2027-01-05', nodes: [] }),
    ];
    const range = ganttDataRange(projects, false);
    expect(range.first).toBeNull();
    const V = gtView('month', today, range.last);
    expect(V.first).toBe(today);
    expect(V.last).toBe('2027-01-17');
    const html = renderToStaticMarkup(
      <GanttBoard projects={projects} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('id="gt-month-label">2026 年 12 月</span>');
    expect(html).toMatch(/<div class="gt-rh-days"><div class="gt-rh-day"><b>1<\/b><span>二<\/span><\/div>/);
    expect(html).toContain('gt-rh-day is-today');
    expect(html).toContain('id="gt-todayline"');
    expect(html).toContain(`style="left:${GT_LW + 525}px"`);
  });

  it('「今天」回到以今天起算的当前范围，今天线位于最左', () => {
    let state = ganttUiReducer(
      { ...initGanttUi(today), anchor: '2026-12-20', scale: 'quarter' },
      { type: 'today', today },
    );
    expect(state.anchor).toBe(today);
    expect(state.scale).toBe('quarter');
    const V = gtView(state.scale, state.anchor!, null);
    expect(V.first).toBe(today);
    expect(V.last).toBe('2027-03-17');
    expect(gtView('month', today, null).last).toBe('2027-01-17');
    expect(gtView('year', today, null).last).toBe('2027-12-17');

    saveGanttUi({ ...initGanttUi(today), scale: 'quarter', anchor: today });
    const html = renderToStaticMarkup(
      <GanttBoard projects={adaptiveProjects()} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('id="gt-month-label">2026 年 Q4</span>');
    expect(html).toContain('gt-rh-wk is-today');
    expect(html).toMatch(/class="gt-rh-wk is-today" style="left:0;width:49px">12\/18</);
    expect(html).toContain(`style="left:${GT_LW + 4}px"`);
  });

  it('手动翻页进入手动锚点：不再跳回最早数据，翻页按当前尺度步进', () => {
    let state = initGanttUi(today);
    state = ganttUiReducer(state, { type: 'shift', delta: -1, from: '2026-12-20' });
    expect(state.anchor).toBe('2026-11-20');
    saveGanttUi(state);
    const html = renderToStaticMarkup(
      <GanttBoard projects={adaptiveProjects()} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('id="gt-month-label">2026 年 11 月</span>');
    expect(html).toMatch(/<div class="gt-rh-days"><div class="gt-rh-day"><b>20<\/b>/);

    state = ganttUiReducer(state, { type: 'scale', value: 'quarter' });
    expect(state.anchor).toBe('2026-11-20');
    state = ganttUiReducer(state, { type: 'shift', delta: 1, from: state.anchor! });
    expect(state.anchor).toBe('2027-02-20');
    state = ganttUiReducer(state, { type: 'scale', value: 'year' });
    state = ganttUiReducer(state, { type: 'shift', delta: -1, from: state.anchor! });
    expect(state.anchor).toBe('2026-02-20');
  });

  it('隐藏已完成切换保持快照锚点，旧自动快照仍按最早数据日期，手动锚点不动', () => {
    const projects = [
      makeProject({ id: 1, code: 'P-001', planStart: '2027-01-10', planEnd: '2027-02-01' }),
      makeProject({
        id: 2,
        code: 'P-002',
        status: '已完成',
        progress: '100%',
        progressPct: 100,
        planStart: '2026-12-01',
        planEnd: '2026-12-05',
      }),
    ];
    saveGanttUi({ ...initGanttUi(today), hideDone: false });
    const all = renderToStaticMarkup(
      <GanttBoard projects={projects} today={today} onOpenProject={() => undefined} />,
    );
    expect(all).toContain('id="gt-month-label">2026 年 12 月</span>');
    expect(all).toContain('data-code="P-002"');
    saveGanttUi({ ...initGanttUi(today), hideDone: true });
    const hidden = renderToStaticMarkup(
      <GanttBoard projects={projects} today={today} onOpenProject={() => undefined} />,
    );
    expect(hidden).toContain('id="gt-month-label">2026 年 12 月</span>');
    expect(hidden).not.toContain('data-code="P-002"');
    saveGanttUi({ ...initGanttUi(today), hideDone: true, anchor: null });
    const legacyAuto = renderToStaticMarkup(
      <GanttBoard projects={projects} today={today} onOpenProject={() => undefined} />,
    );
    expect(legacyAuto).toContain('id="gt-month-label">2027 年 1 月</span>');
    expect(legacyAuto).not.toContain('data-code="P-002"');
    saveGanttUi({ ...initGanttUi(today), hideDone: true, anchor: '2026-11-15' });
    const manual = renderToStaticMarkup(
      <GanttBoard projects={projects} today={today} onOpenProject={() => undefined} />,
    );
    expect(manual).toContain('id="gt-month-label">2026 年 11 月</span>');
  });
});

describe('甘特返回保留状态', () => {
  afterEach(clearGanttUi);

  const today = '2026-12-18';
  const saved = {
    scale: 'quarter' as const,
    anchor: '2027-03-01',
    open: { 1: true },
    closedGroups: { '1:dvt': true },
    leftHidden: true,
    hideDone: true,
    panelOpen: false,
    selection: { kind: 'project' as const, id: 1 },
  };

  it('无快照时等同初次进入默认', () => {
    expect(initialGanttUi(today, null)).toEqual(initGanttUi(today));
  });

  it('有合法快照时恢复全部字段（含分组收起），且不改原对象', () => {
    const original = { ...saved, open: { ...saved.open }, closedGroups: { ...saved.closedGroups } };
    const restored = initialGanttUi(today, original);
    expect(restored).toEqual(saved);
    expect(restored.anchor).toBe('2027-03-01');
    restored.open[1] = false;
    restored.closedGroups['1:dvt'] = false;
    expect(original).toEqual(saved);
  });

  it('缺 closedGroups 的旧快照恢复其余字段，分组默认全展开', () => {
    const { closedGroups: _drop, ...legacy } = saved;
    expect(initialGanttUi(today, legacy)).toEqual({ ...legacy, closedGroups: {} });
  });

  it('auto 快照（anchor: null）合法，恢复后仍为自动起点', () => {
    expect(initialGanttUi(today, { ...saved, anchor: null })).toEqual({ ...saved, anchor: null });
  });

  it('坏快照与旧版 ganttMonth 快照回退默认自动起点而不抛错', () => {
    const fallback = initGanttUi(today);
    expect(initialGanttUi(today, undefined)).toEqual(fallback);
    expect(initialGanttUi(today, { scale: 'quarter' })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, scale: 'week' })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, anchor: 202703 })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, anchor: '2027-3' })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, anchor: '2026-02-30' })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, anchor: undefined })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, open: [] })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, open: { 1: 'yes' } })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, leftHidden: 1 })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, hideDone: 'true' })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, closedGroups: [] })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, closedGroups: null })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, closedGroups: { '1:evt': 'yes' } })).toEqual(
      fallback,
    );
    expect(initialGanttUi(today, { ...saved, panelOpen: 'yes' })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, selection: { kind: 'node', id: 1 } })).toEqual(
      fallback,
    );
    expect(initialGanttUi(today, { ...saved, selection: { kind: 'project', id: '1' } })).toEqual(
      fallback,
    );
    expect(initialGanttUi(today, { ...saved, selection: [] })).toEqual(fallback);
    const oldShape = {
      scale: 'quarter',
      ganttMonth: '2027-03',
      open: { 1: true },
      leftHidden: true,
      hideDone: true,
    };
    expect(initialGanttUi(today, oldShape)).toEqual(fallback);
  });

  it('保存/读取/清空快照', () => {
    expect(loadGanttUi()).toBeNull();
    saveGanttUi(saved);
    const loaded = loadGanttUi();
    expect(loaded).toEqual(saved);
    loaded!.open[1] = false;
    loaded!.closedGroups['1:dvt'] = false;
    expect(loadGanttUi()!.open[1]).toBe(true);
    expect(loadGanttUi()!.closedGroups['1:dvt']).toBe(true);
    expect(loaded!.panelOpen).toBe(false);
    expect(loaded!.selection).toEqual({ kind: 'project', id: 1 });
    clearGanttUi();
    expect(loadGanttUi()).toBeNull();
  });

  it('GanttBoard 重新挂载时恢复尺度、锚点、隐藏已完成、左表收起与展开态', () => {
    saveGanttUi(saved);
    const html = renderToStaticMarkup(
      <GanttBoard projects={hideFixture()} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('2027 年 Q1');
    expect(html).toContain('is-lhide');
    expect(html).toContain('aria-label="展开左表"');
    expect(html).toContain('>序号</span>');
    expect(html).toContain('>名称</span>');
    expect(html).not.toContain('gt-c-owner');
    expect(html).not.toContain('负责人');
    expect(html).toContain(`--lw:${GT_LW_NARROW}px`);
    expect(html).not.toContain('data-code="P-002"');
    expect(html).toContain('aria-label="收起 项目A 节点"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-label="展开速览"');
    expect(html).not.toContain('class="gt-panel"');
  });

  it('清空快照后（新会话）保持初次进入默认', () => {
    saveGanttUi(saved);
    clearGanttUi();
    const html = renderToStaticMarkup(
      <GanttBoard projects={hideFixture()} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('2026 年 12 月');
    expect(html).not.toContain('is-lhide');
    expect(html).toContain('aria-label="收起左表"');
    expect(html).toContain('>负责人</span>');
    expect(html).toContain('>状态</span>');
    expect(html).toContain(`--lw:${GT_LW}px`);
    expect(html).toContain('data-code="P-002"');
    expect(html).toContain('aria-expanded="false"');
  });
});

describe('左表收起窄左表', () => {
  afterEach(clearGanttUi);

  const today = '2026-12-17';
  const V12 = gtView('month', '2026-12-01');

  it('收起态只渲染箭头＋序号＋名称，其余列不出现', () => {
    saveGanttUi({ ...initGanttUi(today), leftHidden: true, open: { 1: true } });
    const html = renderToStaticMarkup(
      <GanttBoard projects={hideFixture()} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('is-lhide');
    expect(html).toContain('aria-label="展开左表"');
    expect(html).toContain('>序号</span>');
    expect(html).toContain('>名称</span>');
    expect(html).toContain('项目A');
    expect(html).toContain('DVT未开始');
    expect(html).toContain('aria-label="收起 项目A 节点"');
    expect(html).toContain('aria-expanded="true"');
    expect(html.match(/<div class="gt-lhead">.*?<\/div>/)?.[0]).toBe(
      '<div class="gt-lhead"><span class="gt-c gt-c-arrow"></span><span class="gt-c gt-c-seq">序号</span><span class="gt-c gt-c-name">名称</span><span class="gt-c gt-c-pg">进度%</span></div>',
    );
    for (const cls of ['gt-c-owner', 'gt-c-ps', 'gt-c-pe', 'gt-c-ae', 'gt-c-st']) {
      expect(html).not.toContain(cls);
    }
    for (const text of ['负责人', '计划开始日', '计划完成日', '实际完成日', '状态']) {
      expect(html).not.toContain(text);
    }
    expect(html).toContain('>进度%</span>');
  });

  it('左表日期列 92px 且 GT_LW 等于左表各列宽合计，项目与节点日期完整渲染', () => {
    const ganttCss = readFileSync(new URL('./GanttPage.css', import.meta.url), 'utf8');
    const widthOf = (cls: string) => {
      const m = ganttCss.match(new RegExp(`\\.${cls}(?:,[^{]*)?\\{[^}]*?width:(\\d+)px`));
      expect(m, cls).toBeTruthy();
      return Number(m![1]);
    };
    for (const cls of ['gt-c-ps', 'gt-c-pe', 'gt-c-ae']) {
      expect(widthOf(cls), cls).toBe(92);
    }
    const sum = ['gt-c-arrow', 'gt-c-seq', 'gt-c-name', 'gt-c-owner', 'gt-c-ps', 'gt-c-pe', 'gt-c-ae', 'gt-c-pg', 'gt-c-st']
      .reduce((total, cls) => total + widthOf(cls), 0);
    expect(sum).toBe(578);
    expect(GT_LW).toBe(578);

    saveGanttUi({ ...initGanttUi(today), open: { 1: true } });
    const project = makeProject({
      id: 1,
      planStart: '2026-09-27',
      planEnd: '2026-09-28',
      actual: '2026-12-23',
      nodes: [
        makeNode({
          seq: 1,
          name: '节点',
          pstart: '2026-09-27',
          plan: '2026-09-28',
          actual: '2026-12-23',
        }),
      ],
    });
    const html = renderToStaticMarkup(
      <GanttBoard projects={[project]} today={today} onOpenProject={() => undefined} />,
    );
    for (const value of ['2026-09-27', '2026-09-28', '2026-12-23']) {
      expect((html.match(new RegExp(`>${value}<`, 'g')) ?? []).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('窄左表宽在 220–240px 且窄于完整左表', () => {
    expect(GT_LW_NARROW).toBeGreaterThanOrEqual(220);
    expect(GT_LW_NARROW).toBeLessThanOrEqual(240);
    expect(GT_LW_NARROW).toBeLessThan(GT_LW);
  });

  it('收起态时间轴左移到窄左表之后、网格宽度按窄左表宽计算且时间轴占比更大', () => {
    const projects = [
      makeProject({
        id: 1,
        code: 'P-001',
        name: '项目A',
        status: '进行中',
        planStart: '2026-12-01',
        planEnd: '2027-05-01',
      }),
    ];
    const render = (leftHidden: boolean) => {
      saveGanttUi({ ...initGanttUi(today), leftHidden });
      return renderToStaticMarkup(
        <GanttBoard projects={projects} today={today} onOpenProject={() => undefined} />,
      );
    };
    const narrow = render(true);
    const full = render(false);
    const gw = 152 * 30;
    expect(narrow).toContain(`width:${GT_LW_NARROW + gw}px`);
    expect(narrow).toContain(`--lw:${GT_LW_NARROW}px`);
    expect(narrow).toContain(`style="left:${GT_LW_NARROW}px;width:${gw}px"`);
    const dayDiff = 16;
    expect(narrow).toContain(`style="left:${GT_LW_NARROW + dayDiff * 30 + 15}px"`);
    expect(full).toContain(`width:${GT_LW + gw}px`);
    expect(full).toContain(`style="left:${GT_LW}px;width:${gw}px"`);
    expect(full).toContain('gt-c-owner');
    const narrowW = GT_LW_NARROW + gw;
    const fullW = GT_LW + gw;
    expect((narrowW - GT_LW_NARROW) / narrowW).toBeGreaterThan((fullW - GT_LW) / fullW);
  });

  it('ganttViewForWidth：时间轴可用宽＝滚动容器宽−左表宽，宽则拉伸铺满、窄则保持最小列宽并横向滚动', () => {
    const baseV = gtView('month', '2026-12-01');
    expect(baseV.gw).toBe(930);
    expect(baseV.px).toBe(30);
    for (const leftHidden of [false, true]) {
      for (const panelOpen of [false, true]) {
        const scrollW = 1440 - (panelOpen ? GT_PANEL_W + 8 : 0);
        const leftW = leftHidden ? GT_LW_NARROW : GT_LW;
        const V = ganttViewForWidth(baseV, leftHidden ? GT_LW_NARROW : GT_LW, scrollW);
        const avail = scrollW - leftW;
        expect(V.gw).toBeGreaterThanOrEqual(baseV.gw);
        expect(leftW + V.gw).toBeGreaterThanOrEqual(scrollW);
        if (avail > baseV.gw) {
          expect(V.gw).toBe(avail);
          expect(V.px).toBeCloseTo(avail / baseV.span);
          expect(leftW + V.gw).toBe(scrollW);
        } else {
          expect(V).toEqual(baseV);
          expect(leftW + V.gw).toBeGreaterThan(scrollW);
        }
      }
    }
    for (const leftHidden of [false, true]) {
      for (const panelOpen of [false, true]) {
        const scrollW = 880 - (panelOpen ? GT_PANEL_W + 8 : 0);
        const leftW = leftHidden ? GT_LW_NARROW : GT_LW;
        const V = ganttViewForWidth(baseV, leftHidden ? GT_LW_NARROW : GT_LW, scrollW);
        expect(V).toEqual(baseV);
        expect(V.px).toBe(30);
        expect(leftW + V.gw).toBeGreaterThan(scrollW);
      }
    }
    const fullV = ganttViewForWidth(baseV, 0, 1416);
    expect(fullV.gw).toBe(1416);
    expect(fullV.px).toBeCloseTo(1416 / baseV.span);
  });

  it('窄态表头、项目行、节点行列序一致：箭头→序号→名称', () => {
    const rows = renderToStaticMarkup(
      <GanttRows
        projects={hideFixture()}
        open={{ 1: true }}
        hideDone={false}
        today={today}
        V={V12}
        leftHidden
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    const classes = [...rows.matchAll(/class="gt-c ([^"]+)"/g)].map((m) => m[1].split(' ')[0]);
    expect(classes.length).toBeGreaterThan(0);
    expect(classes.length % 4).toBe(0);
    for (let i = 0; i < classes.length; i += 4) {
      expect(classes[i]).toBe('gt-c-arrow');
      expect(classes[i + 1]).toBe('gt-c-seq');
      expect(classes[i + 2]).toMatch(/^gt-c-(pname|nname)$/);
      expect(classes[i + 3]).toBe('gt-c-pg');
    }
    expect(rows).toContain('gt-c-pname');
    expect(rows).toContain('gt-c-nname');
    expect(rows).not.toContain('gt-c-owner');
    expect(rows).not.toContain('gt-c-ps');
    expect(rows).not.toContain('gt-c-pe');
    expect(rows).not.toContain('gt-c-ae');
    expect(rows).toContain('gt-c-pg');
    expect(rows).not.toContain('gt-c-st');
  });

  it('收起/展开切换后窄左表与完整左表互切，状态保持', () => {
    let state = initGanttUi(today);
    state = ganttUiReducer(state, { type: 'left' });
    state = ganttUiReducer(state, { type: 'scale', value: 'quarter' });
    state = ganttUiReducer(state, { type: 'shift', delta: 1, from: today });
    state = ganttUiReducer(state, { type: 'hideDone', checked: true });
    expect(state.leftHidden).toBe(true);
    saveGanttUi(state);
    const narrow = renderToStaticMarkup(
      <GanttBoard projects={hideFixture()} today={today} onOpenProject={() => undefined} />,
    );
    const V = gtView('quarter', state.anchor!, ganttDataRange(hideFixture(), true).last);
    expect(narrow).toContain('is-lhide');
    expect(narrow).toContain(`width:${GT_LW_NARROW + V.gw}px`);
    expect(narrow).toContain(`style="left:${GT_LW_NARROW}px;width:${V.gw}px"`);
    expect(narrow).toContain('>序号</span>');
    expect(narrow).toContain('>名称</span>');
    expect(narrow).not.toContain('gt-c-owner');

    state = ganttUiReducer(state, { type: 'left' });
    expect(state.leftHidden).toBe(false);
    saveGanttUi(state);
    const full = renderToStaticMarkup(
      <GanttBoard projects={hideFixture()} today={today} onOpenProject={() => undefined} />,
    );
    expect(full).not.toContain('is-lhide');
    expect(full).toContain(`width:${GT_LW + V.gw}px`);
    expect(full).toContain(`style="left:${GT_LW}px;width:${V.gw}px"`);
    expect(full).toContain('>负责人</span>');
    expect(full).toContain('>计划开始日</span>');
    expect(full).toContain('>计划完成日</span>');
    expect(full).toContain('>实际完成日</span>');
    expect(full).toContain('>进度%</span>');
    expect(full).toContain('>状态</span>');
  });
});

describe('甘特分组标题收起/展开（G13）', () => {
  afterEach(clearGanttUi);

  const today = '2026-12-17';
  const V = gtView('month', '2026-12-01');
  const count = (html: string, needle: string) => html.split(needle).length - 1;
  const fullNodes = () =>
    Array.from({ length: 28 }, (_, i) =>
      makeNode({ seq: i + 1, name: `节点${i + 1}`, plan: '2026-12-20', pstart: '2026-12-18' }),
    );
  const fixture = () => [
    makeProject({ id: 1, code: 'P-001', name: '项目A', nodes: fullNodes() }),
    makeProject({
      id: 2,
      code: 'P-002',
      name: '项目B',
      progress: '80%',
      progressPct: 80,
      nodes: fullNodes(),
    }),
  ];
  const renderRows = (
    closedGroups: Record<string, boolean> = {},
    open: Record<number, boolean> = { 1: true },
  ) =>
    renderToStaticMarkup(
      <GanttRows
        projects={fixture()}
        open={open}
        hideDone={false}
        today={today}
        V={V}
        closedGroups={closedGroups}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
        onToggleGroup={() => undefined}
      />,
    );

  it('默认全部展开：三组标题为按钮、aria-expanded=true、▾，28 节点行齐全', () => {
    const rows = renderRows();
    for (const [name, span] of [
      ['立项', '#1–3'],
      ['EVT', '#4–20'],
      ['DVT', '#21–28'],
    ]) {
      expect(rows).toContain(
        `<button type="button" class="gt-gchev-btn" aria-expanded="true" aria-label="收起 ${name} 分组">`,
      );
      expect(rows).toContain('<i class="gt-gchev" aria-hidden="true">▾</i>');
      expect(rows).toContain(
        `<button type="button" class="gt-gname-btn" aria-label="查看 ${name} 阶段节点"><span class="gt-gname">${name}</span><span class="gt-gspan">${span}</span></button>`,
      );
    }
    expect(count(rows, 'class="gt-row gt-grow"')).toBe(3);
    expect(count(rows, 'class="gt-row gt-nrow"')).toBe(28);
    expect(rows).toContain('data-seq="1"');
    expect(rows).toContain('data-seq="28"');
  });

  it('收起 EVT：标题保留带 ▸/aria-expanded=false，EVT 节点行与条隐藏，其它组/项目不受影响', () => {
    const rows = renderRows({ '1:evt': true });
    expect(count(rows, 'class="gt-row gt-grow"')).toBe(3);
    expect(count(rows, 'class="gt-row gt-nrow"')).toBe(11);
    expect(rows).toContain(
      '<button type="button" class="gt-gchev-btn" aria-expanded="false" aria-label="展开 EVT 分组">',
    );
    expect(rows).toContain('<i class="gt-gchev" aria-hidden="true">▸</i>');
    expect(rows).toContain('<span class="gt-gname">EVT</span>');
    for (let seq = 4; seq <= 20; seq++) {
      expect(rows).not.toContain(`data-seq="${seq}"`);
    }
    for (const seq of [1, 2, 3, 21, 28]) {
      expect(rows).toContain(`data-seq="${seq}"`);
    }
    expect(rows).toContain('aria-expanded="true" aria-label="收起 立项 分组"');
    expect(rows).toContain('aria-expanded="true" aria-label="收起 DVT 分组"');

    const both = renderRows({ '1:evt': true }, { 1: true, 2: true });
    expect(both).not.toContain('data-code="P-001" data-seq="4"');
    expect(both).toContain('data-code="P-001" data-seq="21"');
    expect(both).toContain('data-code="P-002" data-seq="4"');
    expect(both).toContain('data-code="P-002" data-seq="20"');
  });

  it('各组独立收起/展开，再点恢复全部 28 行', () => {
    expect(count(renderRows({ '1:lx': true }), 'class="gt-row gt-nrow"')).toBe(25);
    expect(count(renderRows({ '1:evt': true, '1:dvt': true }), 'class="gt-row gt-nrow"')).toBe(3);
    const allClosed = renderRows({ '1:lx': true, '1:evt': true, '1:dvt': true });
    expect(count(allClosed, 'class="gt-row gt-grow"')).toBe(3);
    expect(count(allClosed, 'class="gt-row gt-nrow"')).toBe(0);
    expect(count(renderRows({}), 'class="gt-row gt-nrow"')).toBe(28);
  });

  it('项目行收起再展开后分组收起状态保持', () => {
    expect(renderRows({ '1:evt': true }, {})).not.toContain('gt-grow');
    const reopened = renderRows({ '1:evt': true }, { 1: true });
    expect(reopened).toContain('aria-expanded="false" aria-label="展开 EVT 分组"');
    expect(count(reopened, 'class="gt-row gt-nrow"')).toBe(11);
  });

  it('reducer：分组收起状态跨尺度/翻页/今天/隐藏已完成/左右表/项目开合保持，再点恢复', () => {
    let state = initGanttUi(today);
    expect(state.closedGroups).toEqual({});
    state = ganttUiReducer(state, { type: 'group', key: '1:evt' });
    state = ganttUiReducer(state, { type: 'group', key: '1:dvt' });
    expect(state.closedGroups).toEqual({ '1:evt': true, '1:dvt': true });
    state = ganttUiReducer(state, { type: 'project', id: 1 });
    state = ganttUiReducer(state, { type: 'project', id: 1 });
    state = ganttUiReducer(state, { type: 'scale', value: 'quarter' });
    state = ganttUiReducer(state, { type: 'shift', delta: 1, from: '2026-12-20' });
    state = ganttUiReducer(state, { type: 'today', today });
    state = ganttUiReducer(state, { type: 'hideDone', checked: true });
    state = ganttUiReducer(state, { type: 'left' });
    expect(state.open[1]).toBe(false);
    expect(state.closedGroups).toEqual({ '1:evt': true, '1:dvt': true });
    state = ganttUiReducer(state, { type: 'group', key: '1:evt' });
    expect(state.closedGroups).toEqual({ '1:evt': false, '1:dvt': true });
  });

  it('GanttBoard 重新挂载保持分组收起，清空/初始快照默认全展开', () => {
    saveGanttUi({ ...initGanttUi(today), open: { 1: true }, closedGroups: { '1:evt': true } });
    const html = renderToStaticMarkup(
      <GanttBoard projects={fixture()} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('aria-expanded="false" aria-label="展开 EVT 分组"');
    expect(count(html, 'class="gt-row gt-nrow"')).toBe(11);
    expect(html).not.toContain('data-code="P-001" data-seq="4"');

    clearGanttUi();
    expect(loadGanttUi()).toBeNull();
    expect(initGanttUi(today).closedGroups).toEqual({});
    saveGanttUi({ ...initGanttUi(today), open: { 1: true } });
    const reopened = renderToStaticMarkup(
      <GanttBoard projects={fixture()} today={today} onOpenProject={() => undefined} />,
    );
    expect(count(reopened, 'class="gt-row gt-nrow"')).toBe(28);
    expect(reopened).toContain('aria-expanded="true" aria-label="收起 EVT 分组"');
  });

  it('旧快照缺 closedGroups 仍恢复其余字段并默认全展开', () => {
    const legacy = {
      scale: 'quarter' as const,
      anchor: '2027-03-01',
      open: { 1: true },
      leftHidden: false,
      hideDone: false,
    };
    const restored = initialGanttUi(today, legacy);
    expect(restored).toEqual({
      ...legacy,
      closedGroups: {},
      panelOpen: false,
      selection: null,
    });
    saveGanttUi(restored);
    const html = renderToStaticMarkup(
      <GanttBoard projects={fixture()} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('aria-expanded="true" aria-label="收起 EVT 分组"');
    expect(count(html, 'class="gt-row gt-nrow"')).toBe(28);
  });

  it('窄左表下分组标题仍为可点按钮且收起生效', () => {
    saveGanttUi({
      ...initGanttUi(today),
      open: { 1: true },
      leftHidden: true,
      closedGroups: { '1:evt': true },
    });
    const html = renderToStaticMarkup(
      <GanttBoard projects={fixture()} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('is-lhide');
    expect(html).toContain(
      '<button type="button" class="gt-gchev-btn" aria-expanded="false" aria-label="展开 EVT 分组">',
    );
    expect(html).toContain('aria-expanded="true" aria-label="收起 立项 分组"');
    expect(count(html, 'class="gt-row gt-nrow"')).toBe(11);
    expect(html).not.toContain('data-code="P-001" data-seq="4"');
  });

  it('分组收起不改变顶部统计与项目行进度%', () => {
    const renderBoard = (closedGroups: Record<string, boolean>) => {
      saveGanttUi({ ...initGanttUi(today), open: { 1: true, 2: true }, closedGroups });
      return renderToStaticMarkup(
        <GanttBoard projects={fixture()} today={today} onOpenProject={() => undefined} />,
      );
    };
    const full = renderBoard({});
    const closed = renderBoard({ '1:evt': true, '2:dvt': true });
    for (const id of ['gs-rate', 'gs-late']) {
      const rx = new RegExp(`id="${id}">([^<]*)<`);
      expect(closed.match(rx)?.[1]).toBe(full.match(rx)?.[1]);
    }
    for (const id of ['gs-idle', 'gs-run', 'gs-done', 'gs-total']) {
      expect(closed).not.toContain(`id="${id}"`);
    }
    expect(closed).toContain('<span class="gt-c gt-c-pg num">50%</span>');
    expect(closed).toContain('<span class="gt-c gt-c-pg num">80%</span>');
  });
});

type GanttEl = { type?: unknown; props?: Record<string, any> };

function collectGantt(node: unknown, out: GanttEl[] = []): GanttEl[] {
  if (Array.isArray(node)) {
    node.forEach((child) => collectGantt(child, out));
    return out;
  }
  if (node && typeof node === 'object' && 'props' in (node as GanttEl)) {
    const el = node as GanttEl;
    out.push(el);
    collectGantt(el.props?.children, out);
  }
  return out;
}

function ganttText(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(ganttText).join('');
  if (typeof node === 'object' && 'props' in (node as GanttEl)) {
    return ganttText((node as GanttEl).props?.children);
  }
  return '';
}

function findButton(els: GanttEl[], label: string): GanttEl {
  const found = els.find(
    (el) => el.type === 'button' && ganttText(el.props?.children).trim() === label,
  );
  expect(found, `button ${label}`).toBeTruthy();
  return found!;
}

describe('阶段计划条、四色状态与点击联动（v0.19.0）', () => {
  const today = '2026-12-18';
  const V = gtView('month', '2026-12-01');

  const fixture = () => [
    makeProject({
      id: 1,
      code: 'P-001',
      name: '阶段项目',
      lag: 1,
      nodes: [
        makeNode({
          seq: 1,
          phase: '立项',
          status: '已完成',
          pstart: '2026-12-02',
          plan: '2026-12-05',
          actual: '2026-12-04',
        }),
        makeNode({
          seq: 2,
          phase: '立项',
          status: '已完成',
          pstart: '2026-12-01',
          plan: '2026-12-06',
          actual: '2026-12-05',
        }),
        makeNode({
          seq: 3,
          phase: '立项',
          status: '不适用',
          pstart: '2026-12-01',
          plan: '2026-12-09',
        }),
        makeNode({
          seq: 4,
          phase: 'EVT',
          status: '进行中',
          pstart: '2026-12-10',
          plan: '2026-12-20',
        }),
        makeNode({ seq: 5, phase: 'EVT', status: '未开始', plan: '2026-12-21' }),
        makeNode({
          seq: 21,
          phase: 'DVT',
          status: '未开始',
          pstart: '2026-12-01',
          plan: '2026-12-10',
        }),
      ],
    }),
    makeProject({
      id: 2,
      code: 'P-002',
      name: '缺日期项目',
      status: '进行中',
      nodes: [
        makeNode({ seq: 1, phase: '立项', status: '未开始', pstart: '2026-12-01', plan: '' }),
        makeNode({ seq: 4, phase: 'EVT', status: '进行中', pstart: '', plan: '' }),
      ],
    }),
  ];

  const renderRows = (overrides: Partial<Parameters<typeof GanttRows>[0]> = {}) =>
    renderToStaticMarkup(
      <GanttRows
        projects={fixture()}
        open={{ 1: true, 2: true }}
        hideDone={false}
        today={today}
        V={V}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
        onToggleGroup={() => undefined}
        {...overrides}
      />,
    );

  it('draws phase bars from shared earliest start / latest finish with red/green/blue/gray states', () => {
    const html = renderRows();
    const doneRect = gtRange('2026-12-01', '2026-12-09', V)!;
    expect(html).toContain(
      `style="left:${doneRect.left}px;width:${doneRect.width}px" title="立项 · 2026-12-01 至 2026-12-09 · 已完成 2／2"`,
    );
    expect(html).toContain('class="gt-bar gt-jump gt-sbar is-done"');
    expect(html).toContain(
      'title="EVT · 2026-12-10 至 2026-12-21 · 已完成 0／2"',
    );
    expect(html).toContain('class="gt-bar gt-jump gt-sbar is-run"');
    expect(html).toContain(
      'title="DVT · 2026-12-01 至 2026-12-10 · 已完成 0／1"',
    );
    expect(html).toContain('class="gt-bar gt-jump gt-sbar is-late"');
    expect((html.match(/gt-sbar /g) ?? []).length).toBe(3);
  });

  it('keeps phase bars aligned across month, quarter and year scales', () => {
    const cases = [
      ['month', '2026-12-01'],
      ['quarter', '2026-10-01'],
      ['year', '2026-01-01'],
    ] as const;
    for (const [scale, start] of cases) {
      const view = gtView(scale, start);
      const html = renderRows({ V: view });
      for (const [from, to] of [
        ['2026-12-01', '2026-12-09'],
        ['2026-12-10', '2026-12-21'],
        ['2026-12-01', '2026-12-10'],
      ]) {
        const rect = gtRange(from, to, view)!;
        expect(html).toContain(`style="left:${rect.left}px;width:${rect.width}px"`);
      }
    }
  });

  it('skips bars when a phase is missing a side and shows range text with —', () => {
    const html = renderRows({ open: { 2: true } });
    expect(html).not.toContain('gt-sbar');
    expect(html).toContain('<span class="gt-grange">2026-12-01 至 —</span>');
    expect((html.match(/<span class="gt-grange">—<\/span>/g) ?? []).length).toBe(2);
    expect(html).toContain('aria-label="查看 立项 阶段节点"');
  });

  it('draws a gray idle bar when a phase has both dates but has not started', () => {
    const projects = [
      makeProject({
        id: 3,
        code: 'P-003',
        name: '未开始项目',
        nodes: [
          makeNode({
            seq: 1,
            phase: '立项',
            status: '未开始',
            pstart: '2026-12-19',
            plan: '2026-12-20',
          }),
        ],
      }),
    ];
    const html = renderToStaticMarkup(
      <GanttRows
        projects={projects}
        open={{ 3: true }}
        hideDone={false}
        today={today}
        V={V}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(html).toContain('class="gt-bar gt-jump gt-sbar is-idle"');
    expect(html).toContain(
      'title="立项 · 2026-12-19 至 2026-12-20 · 已完成 0／1"',
    );
  });

  it('clicking stage name or stage bar opens detail at the first node of that phase without selecting project', () => {
    const onOpenProject = vi.fn();
    const onSelectProject = vi.fn();
    const tree = GanttRows({
      projects: fixture(),
      open: { 1: true },
      hideDone: false,
      today,
      V,
      onSelectProject,
      onSelectNode: () => undefined,
      onToggleProject: () => undefined,
      onToggleGroup: () => undefined,
      onOpenProject,
    });
    const els = collectGantt(tree);

    const evtName = els.find(
      (el) =>
        el.props?.className === 'gt-gname-btn' &&
        el.props?.['aria-label'] === '查看 EVT 阶段节点',
    )!;
    const stopName = vi.fn();
    evtName.props?.onClick({ stopPropagation: stopName });
    expect(stopName).toHaveBeenCalledTimes(1);
    expect(onOpenProject).toHaveBeenLastCalledWith(1, 4);

    const lxBar = els.find(
      (el) =>
        typeof el.props?.className === 'string' &&
        el.props.className.includes('gt-sbar') &&
        el.props?.['aria-label']?.startsWith('立项 阶段条'),
    )!;
    const stopBar = vi.fn();
    lxBar.props?.onClick({ stopPropagation: stopBar });
    expect(stopBar).toHaveBeenCalledTimes(1);
    expect(onOpenProject).toHaveBeenLastCalledWith(1, 1);

    const dvtBar = els.find(
      (el) =>
        typeof el.props?.className === 'string' &&
        el.props.className.includes('gt-sbar') &&
        el.props?.['aria-label']?.startsWith('DVT 阶段条'),
    )!;
    dvtBar.props?.onClick({ stopPropagation: vi.fn() });
    expect(onOpenProject).toHaveBeenLastCalledWith(1, 21);
    expect(onSelectProject).not.toHaveBeenCalled();
  });

  it('clicks the blank stage title row to toggle the group while name jumps and arrow toggles', () => {
    const onOpenProject = vi.fn();
    const onToggleGroup = vi.fn();
    const tree = GanttRows({
      projects: fixture(),
      open: { 1: true },
      hideDone: false,
      today,
      V,
      onSelectProject: () => undefined,
      onSelectNode: () => undefined,
      onToggleProject: () => undefined,
      onToggleGroup,
      onOpenProject,
    });
    const els = collectGantt(tree);
    const labels = els.filter((el) => el.props?.className === 'gt-glabel');
    expect(labels).toHaveLength(3);
    labels[1].props?.onClick();
    expect(onToggleGroup).toHaveBeenLastCalledWith('1:evt');
    expect(onOpenProject).not.toHaveBeenCalled();

    const evtName = els.find(
      (el) =>
        el.props?.className === 'gt-gname-btn' &&
        el.props?.['aria-label'] === '查看 EVT 阶段节点',
    )!;
    const stopName = vi.fn();
    evtName.props?.onClick({ stopPropagation: stopName });
    expect(stopName).toHaveBeenCalledTimes(1);
    expect(onOpenProject).toHaveBeenLastCalledWith(1, 4);
    expect(onToggleGroup).toHaveBeenCalledTimes(1);

    const arrow = els.find((el) => el.props?.className === 'gt-gchev-btn')!;
    const stopArrow = vi.fn();
    arrow.props?.onClick({ stopPropagation: stopArrow });
    expect(stopArrow).toHaveBeenCalledTimes(1);
    expect(onToggleGroup).toHaveBeenLastCalledWith('1:lx');
    expect(onToggleGroup).toHaveBeenCalledTimes(2);
  });

  it('clicking gantt lag count opens detail with lagOnly and first lagging node', () => {
    const onOpenProject = vi.fn();
    const onSelectProject = vi.fn();
    const projects = [
      makeProject({
        id: 1,
        name: '滞后项目',
        lag: 2,
        nodes: [
          makeNode({ seq: 4, phase: 'EVT', status: '进行中', plan: '2026-12-10' }),
          makeNode({ seq: 5, phase: 'EVT', status: '未开始', plan: '2026-12-12' }),
          makeNode({ seq: 6, phase: 'EVT', status: '已完成', plan: '2026-12-01' }),
        ],
      }),
    ];
    const tree = GanttRows({
      projects,
      open: {},
      hideDone: false,
      today,
      V,
      onSelectProject,
      onSelectNode: () => undefined,
      onToggleProject: () => undefined,
      onOpenProject,
    });
    const lagBtn = collectGantt(tree).find(
      (el) => el.type === 'button' && el.props?.className === 'gt-lag',
    )!;
    const stop = vi.fn();
    lagBtn.props?.onClick({ stopPropagation: stop });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(onOpenProject).toHaveBeenCalledWith(1, 4, true);
    expect(onSelectProject).not.toHaveBeenCalled();
  });

  it('selecting a project auto-expands it; clicking again deselects without collapsing; arrow still toggles', () => {
    let st = initGanttUi(today, true);
    expect(st.open[1]).toBeUndefined();
    st = ganttUiReducer(st, { type: 'selectProject', id: 1 });
    expect(st.selection).toEqual({ kind: 'project', id: 1 });
    expect(st.open[1]).toBe(true);
    st = ganttUiReducer(st, { type: 'selectProject', id: 1 });
    expect(st.selection).toBeNull();
    expect(st.open[1]).toBe(true);

    const toggled = ganttUiReducer(
      { ...st, selection: { kind: 'project', id: 1 } },
      { type: 'project', id: 1 },
    );
    expect(toggled.open[1]).toBe(false);
    expect(toggled.selection).toEqual({ kind: 'project', id: 1 });
  });
});

function panelFixture(): GanttProject[] {
  return [
    makeProject({
      id: 1,
      code: 'DEMO-001',
      name: '示例项目',
      model: 'M-9',
      status: '进行中',
      owner: '王工',
      ownerRole: '结构工程师',
      currentStage: 'EVT',
      riskNote: '模具延期',
      planStart: '2026-12-05',
      planEnd: '2026-12-20',
      actual: '2026-12-15',
      progress: '40%',
      progressPct: 40,
      lag: 2,
      nodes: [
        makeNode({ seq: 1, name: '立项完成', phase: '立项', status: '已完成', plan: '2026-12-03' }),
        makeNode({
          seq: 4,
          name: '结构设计',
          phase: 'EVT',
          owner: '李工',
          ownerRole: '结构工程师',
          ownerAccountId: null,
          status: '进行中',
          nodeProgress: 35,
          pstart: '2026-12-01',
          plan: '2026-12-22',
        }),
      ],
    }),
  ];
}

describe('甘特左表节点负责人展示', () => {
  const today = '2026-12-17';
  const V = gtView('month', '2026-12-01');

  function renderNodeRows(nodes: GanttNode[]) {
    return renderToStaticMarkup(
      <GanttRows
        projects={[makeProject({ id: 1, code: 'P-001', name: '项目A', nodes })]}
        open={{ 1: true }}
        hideDone={false}
        today={today}
        V={V}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
  }

  it('renders 姓名 · 岗位 with a title, blank role as —, and blank name as —', () => {
    const withRole = renderNodeRows([
      makeNode({ seq: 1, name: '节点1', owner: '王工', ownerRole: '结构工程师' }),
    ]);
    expect(withRole).toContain('title="王工 · 结构工程师"');
    expect(withRole).toContain('>王工 · 结构工程师</span>');
    // 旧实现 `{n.owner || '—'}` 仅输出裸姓名且无 title，以下断言可反证旧实现失败
    expect(withRole).not.toContain('<span class="gt-c gt-c-owner">王工</span>');

    const blankRole = renderNodeRows([
      makeNode({ seq: 1, name: '节点1', owner: '王工', ownerRole: '' }),
    ]);
    expect(blankRole).toContain('title="王工 · —"');
    expect(blankRole).toContain('>王工 · —</span>');

    const blankName = renderNodeRows([
      makeNode({ seq: 1, name: '节点1', owner: '', ownerRole: '结构工程师' }),
    ]);
    expect(blankName).toContain('gt-c gt-c-owner muted"');
    expect(blankName).toContain('title="—"');
    expect(blankName).toContain('>—</span>');
    expect(blankName).not.toContain('结构工程师');
  });
});

describe('甘特左表项目行负责人列与 9 列对齐', () => {
  const today = '2026-12-17';
  const V = gtView('month', '2026-12-01');

  function renderProjectRows(overrides: Partial<GanttProject> = {}) {
    return renderToStaticMarkup(
      <GanttRows
        projects={[makeProject({ id: 1, code: 'P-001', name: '项目A', nodes: [], ...overrides })]}
        open={{ 1: true }}
        hideDone={false}
        today={today}
        V={V}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
  }

  it('项目行渲染负责人单元格：姓名 · 岗位，岗位空为姓名 · —，无负责人 muted 并显 —', () => {
    const withRole = renderProjectRows({ owner: '王工', ownerRole: '结构工程师' });
    expect(withRole).toContain(
      '<span class="gt-c gt-c-owner" title="王工 · 结构工程师">王工 · 结构工程师</span>',
    );

    const blankRole = renderProjectRows({ owner: '王工', ownerRole: '' });
    expect(blankRole).toContain('title="王工 · —"');
    expect(blankRole).toContain('>王工 · —</span>');

    const blankName = renderProjectRows({ owner: '', ownerRole: '结构工程师' });
    expect(blankName).toContain('class="gt-c gt-c-owner muted" title="—">—</span>');
    expect(blankName).not.toContain('结构工程师');
  });

  it('项目行负责人为 —（后端无负责人落库值）时也加 muted', () => {
    const dash = renderProjectRows({ owner: '—', ownerRole: '' });
    expect(dash).toContain('class="gt-c gt-c-owner muted" title="—">—</span>');
  });

  it('表头、项目行、节点行 9 列列序一致（月/季/年 × 隐藏已完成开关），左表收起时一致隐藏扩展列', () => {
    const colClasses = (leftHtml: string) =>
      [...leftHtml.matchAll(/class="gt-c ([^"]+)"/g)].map((m) => m[1].split(' ')[0]);
    const leftOf = (html: string, row: 'prow' | 'nrow') => {
      const m = html.match(
        new RegExp(`<div class="gt-row gt-${row}[^"]*"[^>]*><div class="gt-l">(.*?)</div><div class="gt-r">`),
      );
      expect(m, row).toBeTruthy();
      return colClasses(m![1]);
    };
    const expected = [
      'gt-c-arrow',
      'gt-c-seq',
      '',
      'gt-c-owner',
      'gt-c-ps',
      'gt-c-pe',
      'gt-c-ae',
      'gt-c-pg',
      'gt-c-st',
    ];

    for (const scale of ['month', 'quarter', 'year'] as const) {
      for (const hideDone of [false, true]) {
        clearGanttUi();
        saveGanttUi({
          ...initGanttUi(today),
          scale,
          anchor: '2026-12-01',
          open: { 1: true },
          hideDone,
        });
        const html = renderToStaticMarkup(
          <GanttBoard projects={panelFixture()} today={today} onOpenProject={() => undefined} />,
        );
        const head = html.match(/<div class="gt-lhead">(.*?)<\/div>/)?.[1];
        expect(head, 'gt-lhead').toBeTruthy();
        expect(colClasses(head!)).toEqual([
          ...expected.slice(0, 2),
          'gt-c-name',
          ...expected.slice(3),
        ]);
        expect(leftOf(html, 'prow')).toEqual([
          ...expected.slice(0, 2),
          'gt-c-pname',
          ...expected.slice(3),
        ]);
        expect(leftOf(html, 'nrow')).toEqual([
          ...expected.slice(0, 2),
          'gt-c-nname',
          ...expected.slice(3),
        ]);
      }
    }
    clearGanttUi();

    const narrow = renderToStaticMarkup(
      <GanttRows
        projects={panelFixture()}
        open={{ 1: true }}
        hideDone={false}
        today={today}
        V={V}
        leftHidden
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(leftOf(narrow, 'prow')).toEqual(['gt-c-arrow', 'gt-c-seq', 'gt-c-pname', 'gt-c-pg']);
    expect(leftOf(narrow, 'nrow')).toEqual(['gt-c-arrow', 'gt-c-seq', 'gt-c-nname', 'gt-c-pg']);
    expect(narrow).not.toContain('gt-c-owner');
  });

  it('项目行名称列宽与表头/节点名称列一致，不再挤占负责人列', () => {
    const ganttCss = readFileSync(new URL('./GanttPage.css', import.meta.url), 'utf8');
    const widthOf = (cls: string) => {
      const m = ganttCss.match(new RegExp(`\\.${cls}(?:,[^{]*)?\\{[^}]*?width:(\\d+)px`));
      expect(m, cls).toBeTruthy();
      return Number(m![1]);
    };
    expect(widthOf('gt-c-pname')).toBe(widthOf('gt-c-name'));
    expect(widthOf('gt-c-pname')).toBe(widthOf('gt-c-nname'));
  });
});

describe('速览面板：未选中与项目/节点选中', () => {
  afterEach(() => {
    clearGanttUi();
    vi.unstubAllGlobals();
  });

  it('ownerDisplay / nodeIdentity / nextUnfinishedNode 口径', () => {
    expect(ownerDisplay('王工', '结构工程师')).toBe('王工 · 结构工程师');
    expect(ownerDisplay('', '结构工程师')).toBe('—');
    expect(ownerDisplay('—', '结构工程师')).toBe('—');
    expect(ownerDisplay('  ', '结构工程师')).toBe('—');
    expect(ownerDisplay('王工', '')).toBe('王工 · —');
    expect(nodeIdentity(makeNode({ seq: 4, name: '结构设计', phase: 'EVT', ownerRole: '结构工程师' }))).toBe(
      '#4 结构设计 · EVT · 结构工程师',
    );
    const nodes = [
      makeNode({ seq: 4, name: '首未完成', status: '进行中', plan: '2026-12-22' }),
      makeNode({ seq: 1, name: '已完成', status: '已完成' }),
      makeNode({ seq: 2, name: '不适用', status: '不适用' }),
      makeNode({ seq: 3, name: '待开始', status: '未开始' }),
    ];
    expect(nextUnfinishedNode(nodes)?.name).toBe('待开始');
    expect(nextUnfinishedNode([makeNode({ status: '已完成' }), makeNode({ status: '不适用' })])).toBeNull();
  });

  it('未选中：标题、收起按钮与提示，图例不在速览面板内', () => {
    const tree = GanttQuickPanel({
      projects: panelFixture(),
      selection: null,
      onOpenProject: () => undefined,
      onEditNode: () => undefined,
      onToggle: () => undefined,
    });
    const els = collectGantt(tree);
    expect(els.find((e) => e.type === 'aside')?.props?.className).toBe('gt-panel');
    expect(ganttText(tree)).toContain('速览');
    expect(els.some((e) => typeof e.props?.className === 'string' && e.props.className.includes('gt-legend'))).toBe(false);
    expect(els.some((e) => typeof e.props?.className === 'string' && e.props.className.includes('gt-lg-d'))).toBe(false);
    expect(ganttText(tree)).toContain('点左侧项目行或节点行查看速览');
    expect(els.some((e) => e.props?.['aria-label'] === '收起速览')).toBe(true);
    expect(ganttText(tree)).not.toContain('查看详情');
  });

  it('GanttBoard 图例固定在图表区右上角一行五类，面板收起/展开均可见', () => {
    for (const width of [1440, 880]) {
      vi.stubGlobal('window', { innerWidth: width });
      const html = renderToStaticMarkup(
        <GanttBoard projects={panelFixture()} today="2026-12-18" onOpenProject={() => undefined} />,
      );
      expect(html).toContain('class="gt-legend-bar"');
      expect(html).toContain('class="gt-legend" aria-label="图例"');
      expect(html.indexOf('gt-legend-bar')).toBeLessThan(html.indexOf('class="gt-body"'));
      expect(html).toContain('已延期');
      expect(html).toContain('快延期');
      expect(html).toContain('进行中');
      expect(html).toContain('已完成');
      expect(html).toContain('未开始');
      expect(html).toContain('gt-lg-d is-late');
      expect(html).toContain('gt-lg-d is-soon');
      expect(html).toContain('gt-lg-d is-run');
      expect(html).toContain('gt-lg-d is-done');
      expect(html).toContain('gt-lg-d is-idle');
      expect(html).toContain('gt-lg-d is-stage');
      expect(html).toContain('阶段条');
      const legendAt = html.indexOf('class="gt-legend"');
      const panelAt = html.indexOf('class="gt-panel"');
      if (panelAt > -1) expect(legendAt).toBeLessThan(panelAt);
    }
    vi.stubGlobal('window', { innerWidth: 1000 });
    const narrow = renderToStaticMarkup(
      <GanttBoard projects={panelFixture()} today="2026-12-18" onOpenProject={() => undefined} />,
    );
    expect(narrow).toContain('gt-panel-open');
    expect(narrow).toContain('class="gt-legend-bar"');
    expect(narrow).toContain('已延期');
  });

  it('选中项目：名称/编号型号/状态/阶段/负责人/进度/滞后/三日期/风险备注/下一未完成节点/查看详情', () => {
    const onOpenProject = vi.fn();
    const tree = GanttQuickPanel({
      projects: panelFixture(),
      selection: { kind: 'project', id: 1 },
      onOpenProject,
      onEditNode: () => undefined,
      onToggle: () => undefined,
    });
    const els = collectGantt(tree);
    expect(ganttText(els.find((e) => e.props?.className === 'gt-qp-title'))).toBe('示例项目');
    expect(ganttText(els.find((e) => e.props?.className === 'gt-qp-sub'))).toBe('DEMO-001 · M-9');
    const dts = els.filter((e) => e.type === 'dt').map((e) => ganttText(e));
    const dds = els.filter((e) => e.type === 'dd').map((e) => ganttText(e));
    expect(dts).toEqual([
      '状态',
      '当前阶段',
      '负责人',
      '进度%',
      '滞后节点数',
      '计划开始日',
      '计划完成日',
      '实际完成日',
      '风险备注',
      '下一个未完成节点',
    ]);
    expect(dds).toEqual([
      '进行中',
      'EVT',
      '王工 · 结构工程师',
      '40%',
      '2',
      '2026-12-05',
      '2026-12-20',
      '2026-12-15',
      '模具延期',
      '#4 结构设计 · 2026-12-22',
    ]);
    const detail = findButton(els, '查看详情');
    detail.props?.onClick();
    expect(onOpenProject).toHaveBeenCalledWith(1);
  });

  it('选中项目：无风险备注不显示该项、空实际完成日与空负责人显示 —、全完成显示全部完成', () => {
    const projects = [
      makeProject({
        id: 1,
        model: '',
        owner: '',
        ownerRole: '结构工程师',
        riskNote: '',
        actual: '',
        planStart: '',
        planEnd: '',
        progress: '—',
        progressPct: null,
        lag: 0,
        nodes: [
          makeNode({ seq: 1, status: '已完成' }),
          makeNode({ seq: 2, status: '不适用' }),
        ],
      }),
    ];
    const tree = GanttQuickPanel({
      projects,
      selection: { kind: 'project', id: 1 },
      onOpenProject: () => undefined,
      onEditNode: () => undefined,
      onToggle: () => undefined,
    });
    const els = collectGantt(tree);
    expect(ganttText(els.find((e) => e.props?.className === 'gt-qp-sub'))).toBe('P-001 · —');
    const dts = els.filter((e) => e.type === 'dt').map((e) => ganttText(e));
    const dds = els.filter((e) => e.type === 'dd').map((e) => ganttText(e));
    expect(dts).not.toContain('风险备注');
    expect(dts).toContain('下一个未完成节点');
    const ownerIdx = dts.indexOf('负责人');
    expect(dds[ownerIdx]).toBe('—');
    expect(dds.join('|')).not.toContain('— ·');
    expect(dds[dts.indexOf('实际完成日')]).toBe('—');
    expect(dds[dts.indexOf('下一个未完成节点')]).toBe('全部完成');
  });

  it('选中节点：项目名、节点身份（含当前岗位）、状态、负责人、进度%、三日期与操作按钮', () => {
    const onOpenProject = vi.fn();
    const onEditNode = vi.fn();
    const tree = GanttQuickPanel({
      projects: panelFixture(),
      selection: { kind: 'node', projectId: 1, seq: 4 },
      onOpenProject,
      onEditNode,
      onToggle: () => undefined,
    });
    const els = collectGantt(tree);
    expect(ganttText(els.find((e) => e.props?.className === 'gt-qp-title'))).toBe('示例项目');
    expect(ganttText(els.find((e) => e.props?.className === 'gt-qp-sub'))).toBe(
      '#4 结构设计 · EVT · 结构工程师',
    );
    const dts = els.filter((e) => e.type === 'dt').map((e) => ganttText(e));
    const dds = els.filter((e) => e.type === 'dd').map((e) => ganttText(e));
    expect(dts).toEqual(['状态', '负责人', '进度%', '计划开始日', '计划完成日', '实际开始日', '实际完成日']);
    expect(dds).toEqual(['进行中', '李工 · 结构工程师', '35%', '2026-12-01', '2026-12-22', '—', '—']);
    const edit = findButton(els, '编辑节点');
    expect(edit.props?.disabled).toBe(false);
    edit.props?.onClick();
    expect(onEditNode).toHaveBeenCalledWith(1, 4);
    const view = findButton(els, '查看项目');
    view.props?.onClick();
    expect(onOpenProject).toHaveBeenCalledWith(1);
  });

  it('选中节点：空负责人/空进度/空日期显示 —，停止项目编辑节点只读禁用', () => {
    const projects = [
      makeProject({
        id: 2,
        name: '停止项目',
        status: '停止',
        nodes: [
          makeNode({
            seq: 21,
            name: 'DVT节点',
            phase: 'DVT',
            owner: '',
            ownerRole: '测试工程师',
            ownerAccountId: null,
            status: '未开始',
            nodeProgress: null,
            pstart: '',
            plan: '',
            actual: '',
          }),
        ],
      }),
    ];
    const onEditNode = vi.fn();
    const tree = GanttQuickPanel({
      projects,
      selection: { kind: 'node', projectId: 2, seq: 21 },
      onOpenProject: () => undefined,
      onEditNode,
      onToggle: () => undefined,
    });
    const els = collectGantt(tree);
    const dds = els.filter((e) => e.type === 'dd').map((e) => ganttText(e));
    expect(dds).toEqual(['未开始', '—', '—', '—', '—', '—', '—']);
    expect(dds.join('|')).not.toContain('— ·');
    const edit = findButton(els, '编辑节点');
    expect(edit.props?.disabled).toBe(true);
    const html = renderToStaticMarkup(
      <GanttQuickPanel
        projects={projects}
        selection={{ kind: 'node', projectId: 2, seq: 21 }}
        onOpenProject={() => undefined}
        onEditNode={onEditNode}
        onToggle={() => undefined}
      />,
    );
    expect(html).toContain('disabled=""');
  });
});

describe('速览选中状态、面板按钮与 Esc', () => {
  afterEach(() => {
    clearGanttUi();
    vi.unstubAllGlobals();
  });

  it('reducer：单选、再点取消、清空，并在尺度/翻页/今天/左表/隐藏已完成/项目/分组/面板动作中保留', () => {
    let st = initGanttUi('2026-12-18', true);
    st = ganttUiReducer(st, { type: 'selectProject', id: 1 });
    expect(st.selection).toEqual({ kind: 'project', id: 1 });
    st = ganttUiReducer(st, { type: 'selectNode', projectId: 1, seq: 4 });
    expect(st.selection).toEqual({ kind: 'node', projectId: 1, seq: 4 });
    for (const action of [
      { type: 'scale' as const, value: 'quarter' as const },
      { type: 'shift' as const, delta: 1, from: '2026-12-01' },
      { type: 'today' as const, today: '2026-12-18' },
      { type: 'left' as const },
      { type: 'hideDone' as const, checked: true },
      { type: 'project' as const, id: 1 },
      { type: 'group' as const, key: '1:evt' },
      { type: 'panel' as const },
    ]) {
      st = ganttUiReducer(st, action);
      expect(st.selection).toEqual({ kind: 'node', projectId: 1, seq: 4 });
    }
    expect(st.panelOpen).toBe(false);
    st = ganttUiReducer(st, { type: 'selectNode', projectId: 1, seq: 4 });
    expect(st.selection).toBeNull();
    st = ganttUiReducer(st, { type: 'selectProject', id: 1 });
    st = ganttUiReducer(st, { type: 'selectProject', id: 1 });
    expect(st.selection).toBeNull();
    st = ganttUiReducer(st, { type: 'selectProject', id: 1 });
    const same = ganttUiReducer(st, { type: 'clearSelection' });
    expect(same.selection).toBeNull();
    expect(ganttUiReducer(same, { type: 'clearSelection' })).toBe(same);
  });

  it('defaultPanelOpen 任意宽度默认收起；手动展开仍可持久化恢复与 toggle', () => {
    for (const width of [880, 938, 1199, 1200, 1440, 1920]) {
      expect(defaultPanelOpen(width)).toBe(false);
    }
    vi.stubGlobal('window', { innerWidth: 1440 });
    expect(initGanttUi('2026-12-18').panelOpen).toBe(false);
    expect(initialGanttUi('2026-12-18', { scale: 'month', anchor: null, open: {}, leftHidden: false, hideDone: false })).toMatchObject({
      panelOpen: false,
      selection: null,
      closedGroups: {},
    });
    expect(initialGanttUi('2026-12-18', { scale: 'month', anchor: null, open: {}, leftHidden: false, hideDone: false, panelOpen: true })).toMatchObject({
      panelOpen: true,
    });
    const opened = ganttUiReducer(initGanttUi('2026-12-18'), { type: 'panel' });
    expect(opened.panelOpen).toBe(true);
    expect(ganttUiReducer(opened, { type: 'panel' }).panelOpen).toBe(false);
  });

  it('窄窗（<1100）首次进入默认收起左表，手动展开后由快照保持；≥1100 默认展开', () => {
    for (const width of [880, 938, 1099]) expect(defaultLeftHidden(width)).toBe(true);
    for (const width of [1100, 1440, 1920]) expect(defaultLeftHidden(width)).toBe(false);
    vi.stubGlobal('window', { innerWidth: 938 });
    expect(initGanttUi('2026-12-18').leftHidden).toBe(true);
    expect(initialGanttUi('2026-12-18', null).leftHidden).toBe(true);
    const collapsed = renderToStaticMarkup(
      <GanttBoard projects={panelFixture()} today="2026-12-18" onOpenProject={() => undefined} />,
    );
    expect(collapsed).toContain('is-lhide');
    expect(collapsed).not.toContain('gt-c-owner');
    const expandedState = ganttUiReducer(initGanttUi('2026-12-18'), { type: 'left' });
    expect(expandedState.leftHidden).toBe(false);
    saveGanttUi(expandedState);
    expect(initialGanttUi('2026-12-18', loadGanttUi()).leftHidden).toBe(false);
    const expanded = renderToStaticMarkup(
      <GanttBoard projects={panelFixture()} today="2026-12-18" onOpenProject={() => undefined} />,
    );
    expect(expanded).not.toContain('is-lhide');
    vi.stubGlobal('window', { innerWidth: 1100 });
    expect(initGanttUi('2026-12-18').leftHidden).toBe(false);
    vi.stubGlobal('window', { innerWidth: 1440 });
    expect(initGanttUi('2026-12-18').leftHidden).toBe(false);
    expect(initialGanttUi('2026-12-18', null).leftHidden).toBe(false);
  });

  it('快照恢复节点选中与面板展开，且读取副本不改原对象', () => {
    const saved = {
      ...initGanttUi('2026-12-18', true),
      open: { 1: true },
      selection: { kind: 'node' as const, projectId: 1, seq: 4 },
    };
    saveGanttUi(saved);
    const loaded = loadGanttUi()!;
    expect(loaded).toEqual(saved);
    expect(loaded.selection).toEqual({ kind: 'node', projectId: 1, seq: 4 });
    (loaded.selection as { seq: number }).seq = 99;
    expect(loadGanttUi()!.selection).toEqual({ kind: 'node', projectId: 1, seq: 4 });
  });

  it('bindGanttEscape：Esc 清空，其他键忽略，清理移除监听，弹窗打开时不接管', () => {
    const add = vi.fn();
    const remove = vi.fn();
    const target = { addEventListener: add, removeEventListener: remove } as unknown as Pick<
      Window,
      'addEventListener' | 'removeEventListener'
    >;
    const onClear = vi.fn();
    const cleanup = bindGanttEscape(target, false, onClear);
    expect(add).toHaveBeenCalledWith('keydown', expect.any(Function));
    const handler = add.mock.calls[0][1] as (event: KeyboardEvent) => void;
    handler({ key: 'Escape' } as KeyboardEvent);
    handler({ key: 'Enter' } as KeyboardEvent);
    expect(onClear).toHaveBeenCalledTimes(1);
    cleanup();
    expect(remove).toHaveBeenCalledWith('keydown', handler);

    const add2 = vi.fn();
    const cleanup2 = bindGanttEscape(
      { addEventListener: add2, removeEventListener: vi.fn() } as unknown as Pick<
        Window,
        'addEventListener' | 'removeEventListener'
      >,
      true,
      onClear,
    );
    expect(add2).not.toHaveBeenCalled();
    expect(() => cleanup2()).not.toThrow();
  });

  it('编辑弹窗内按 Esc 只关弹窗，不连带清空甘特选中；关闭后下一次 Esc 仍清空', () => {
    const listeners: ((event: KeyboardEvent) => void)[] = [];
    const target = {
      addEventListener: (_type: string, fn: (event: KeyboardEvent) => void) => {
        listeners.push(fn);
      },
      removeEventListener: (_type: string, fn: (event: KeyboardEvent) => void) => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      },
    } as unknown as Pick<Window, 'addEventListener' | 'removeEventListener'>;
    const onClear = vi.fn();
    let cleanup = bindGanttEscape(target, true, onClear);
    const onCancel = vi.fn(() => {
      cleanup();
      cleanup = bindGanttEscape(target, false, onClear);
    });
    const form: NodeEditForm = {
      status: '进行中',
      owner_name: '',
      owner_role: '结构工程师',
      owner_account_id: null,
      node_progress: '',
      plan_start_date: '',
      plan_date: '',
      actual_start_date: '',
      actual_date: '',
      material_url: '',
      reviewer_name: '',
      reviewer_account_id: null,
    };
    const overlayHtml = renderToStaticMarkup(
      <NodeEditDialog
        node={{ node_no: 4, name: '结构设计', phase: 'EVT', owner_role: '结构工程师' }}
        form={form}
        error={null}
        saving={false}
        onChange={() => undefined}
        onCancel={onCancel}
        onSave={() => undefined}
      />,
    );
    expect(overlayHtml).toContain('class="overlay"');
    expect(nodeEditEscapeAction(false)).toBe('close');
    expect(nodeEditEscapeAction(true)).toBe('none');
    expect(listeners.length).toBe(0);
    onCancel();
    expect(onCancel).toHaveBeenCalledTimes(1);
    listeners.slice().forEach((fn) => fn({ key: 'Escape' } as KeyboardEvent));
    expect(onClear).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it('ganttSelectionVisible：项目/节点可见性随隐藏已完成、项目收起、分组收起变化', () => {
    const projects = [
      ...hideFixture().map((p) =>
        p.id === 1
          ? {
              ...p,
              nodes: [
                ...p.nodes,
                makeNode({ seq: 5, name: 'EVT进行中', phase: 'EVT', status: '进行中', plan: '2026-12-25' }),
              ],
            }
          : p,
      ),
    ];
    const base = initGanttUi('2026-12-18', true);
    expect(ganttSelectionVisible(projects, base, null)).toBe(false);
    expect(ganttSelectionVisible(projects, { ...base, open: { 1: true } }, { kind: 'project', id: 1 })).toBe(true);
    expect(ganttSelectionVisible(projects, { ...base, open: { 1: true } }, { kind: 'project', id: 2 })).toBe(true);
    expect(
      ganttSelectionVisible(projects, { ...base, open: { 1: true }, hideDone: true }, { kind: 'project', id: 2 }),
    ).toBe(false);
    expect(ganttSelectionVisible(projects, { ...base, open: { 1: false } }, { kind: 'node', projectId: 1, seq: 5 })).toBe(false);
    expect(ganttSelectionVisible(projects, { ...base, open: { 1: true } }, { kind: 'node', projectId: 1, seq: 5 })).toBe(true);
    expect(
      ganttSelectionVisible(
        projects,
        { ...base, open: { 1: true }, closedGroups: { '1:evt': true } },
        { kind: 'node', projectId: 1, seq: 5 },
      ),
    ).toBe(false);
    expect(ganttSelectionVisible(projects, { ...base, open: { 1: true } }, { kind: 'node', projectId: 1, seq: 1 })).toBe(true);
    expect(
      ganttSelectionVisible(
        projects,
        { ...base, open: { 1: true }, hideDone: true },
        { kind: 'node', projectId: 1, seq: 1 },
      ),
    ).toBe(false);
    expect(ganttSelectionVisible(projects, { ...base, open: { 1: true } }, { kind: 'node', projectId: 1, seq: 99 })).toBe(false);
  });

  it('GanttBoard 任意窗口宽度默认收起速览并展示右缘速览按钮与专注按钮', () => {
    for (const width of [938, 1440]) {
      vi.stubGlobal('window', { innerWidth: width });
      const html = renderToStaticMarkup(
        <GanttBoard projects={panelFixture()} today="2026-12-18" onOpenProject={() => undefined} />,
      );
      expect(html).not.toContain('class="gt-panel"');
      expect(html).toContain('aria-label="展开速览"');
      expect(html).toContain('gt-panel-open');
      expect(html).toContain('>速览</button>');
      expect(html).toContain('id="gt-focus-toggle"');
      expect(html).toContain('专注模式');
      expect(html).toContain('aria-pressed="false"');
    }
  });

  it('GanttBoard 恢复面板展开与项目选中；选中行/条带选中态，面板展示项目速览', () => {
    saveGanttUi({
      ...initGanttUi('2026-12-18', true),
      open: { 1: true },
      selection: { kind: 'project', id: 1 },
    });
    const html = renderToStaticMarkup(
      <GanttBoard projects={hideFixture()} today="2026-12-18" onOpenProject={() => undefined} />,
    );
    expect(html).toContain('class="gt-panel"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('class="gt-row gt-prow is-soon is-sel"');
    expect(html).toContain('查看详情');
    expect(html).toContain('gt-qp-title');
    expect(html).not.toContain('gt-panel-hint');
  });

  it('GanttBoard 选中项因隐藏已完成或分组收起不可见时回退图例且不渲染选中态', () => {
    saveGanttUi({
      ...initGanttUi('2026-12-18', true),
      hideDone: true,
      selection: { kind: 'project', id: 2 },
    });
    const hiddenDone = renderToStaticMarkup(
      <GanttBoard projects={hideFixture()} today="2026-12-18" onOpenProject={() => undefined} />,
    );
    expect(hiddenDone).toContain('gt-panel-hint');
    expect(hiddenDone).not.toContain('aria-selected');
    expect(hiddenDone).not.toContain('查看详情');

    clearGanttUi();
    saveGanttUi({
      ...initGanttUi('2026-12-18', true),
      open: { 1: true },
      closedGroups: { '1:evt': true },
      selection: { kind: 'node', projectId: 1, seq: 5 },
    });
    const hiddenGroup = renderToStaticMarkup(
      <GanttBoard projects={hideFixture()} today="2026-12-18" onOpenProject={() => undefined} />,
    );
    expect(hiddenGroup).toContain('gt-panel-hint');
    expect(hiddenGroup).not.toContain('aria-selected');
    expect(hiddenGroup).not.toContain('data-seq="5"');
    expect(hiddenGroup).not.toContain('编辑节点');
  });

  it('GanttRows：点项目行/名称/项目条选中项目；箭头仅展开收起；点节点行/节点条选中节点；不触发详情跳转', () => {
    const projects = panelFixture();
    const V = gtView('month', '2026-12-01');
    const onSelectProject = vi.fn();
    const onSelectNode = vi.fn();
    const onToggleProject = vi.fn();
    const onToggleGroup = vi.fn();
    const tree = GanttRows({
      projects,
      open: { 1: true },
      hideDone: false,
      today: '2026-12-18',
      V,
      closedGroups: {},
      selection: null,
      onSelectProject,
      onSelectNode,
      onToggleProject,
      onToggleGroup,
    });
    const els = collectGantt(tree);
    expect(els.every((e) => !('onOpenProject' in (e.props ?? {})))).toBe(true);

    const prow = els.find((e) => typeof e.props?.className === 'string' && e.props.className.includes('gt-prow'))!;
    prow.props?.onClick();
    expect(onSelectProject).toHaveBeenLastCalledWith(1);
    expect(onToggleProject).not.toHaveBeenCalled();

    const nameBtn = els.find((e) => e.props?.className === 'gt-name gt-jump')!;
    const stopName = vi.fn();
    nameBtn.props?.onClick({ stopPropagation: stopName });
    expect(stopName).toHaveBeenCalledTimes(1);
    expect(onSelectProject).toHaveBeenCalledTimes(2);
    expect(onToggleProject).not.toHaveBeenCalled();

    const arrow = els.find((e) => e.props?.className === 'gt-exp')!;
    const stopArrow = vi.fn();
    arrow.props?.onClick({ stopPropagation: stopArrow });
    expect(stopArrow).toHaveBeenCalledTimes(1);
    expect(onToggleProject).toHaveBeenCalledWith(1);
    expect(onSelectProject).toHaveBeenCalledTimes(2);

    const nrow = els.find(
      (e) =>
        typeof e.props?.className === 'string' &&
        e.props.className.includes('gt-nrow') &&
        e.props['data-seq'] === 4,
    )!;
    nrow.props?.onClick();
    expect(onSelectNode).toHaveBeenLastCalledWith(1, 4);

    const bars = els.filter((e) => e.type === GanttBar);
    const pbar = bars.find((e) => String(e.props?.cls).includes('gt-pbar'))!;
    pbar.props?.onOpen();
    expect(onSelectProject).toHaveBeenLastCalledWith(1);
    const nbar = bars.filter((e) => String(e.props?.cls).includes('gt-nbar')).at(-1)!;
    nbar.props?.onOpen();
    expect(onSelectNode).toHaveBeenLastCalledWith(1, 4);

    const groupBtn = els.find((e) => e.props?.className === 'gt-gchev-btn')!;
    const stopGroup = vi.fn();
    groupBtn.props?.onClick({ stopPropagation: stopGroup });
    expect(stopGroup).toHaveBeenCalledTimes(1);
    expect(onToggleGroup).toHaveBeenCalledWith('1:lx');
  });

  it('GanttRows 选中态：项目行/条与节点行/条带 is-sel 与 aria，未选中无选中态', () => {
    const projects = panelFixture();
    const V = gtView('month', '2026-12-01');
    const base = {
      projects,
      open: { 1: true },
      hideDone: false,
      today: '2026-12-18',
      V,
      closedGroups: {},
      onSelectProject: () => undefined,
      onSelectNode: () => undefined,
      onToggleProject: () => undefined,
    };
    const projectHtml = renderToStaticMarkup(
      <GanttRows {...base} selection={{ kind: 'project', id: 1 }} />,
    );
    expect(projectHtml).toContain('class="gt-row gt-prow is-alert is-sel"');
    expect(projectHtml).toContain('aria-selected="true"');
    expect(projectHtml).toContain('gt-pbar is-run is-alert is-sel');
    expect(projectHtml).toContain('aria-pressed="true"');
    expect(projectHtml).not.toContain('gt-nrow is-sel');

    const nodeHtml = renderToStaticMarkup(
      <GanttRows {...base} selection={{ kind: 'node', projectId: 1, seq: 4 }} />,
    );
    expect(nodeHtml).toContain('class="gt-row gt-nrow is-sel"');
    expect(nodeHtml).toContain('aria-selected="true"');
    expect(nodeHtml).toContain('gt-nbar is-soon is-sel');
    expect(nodeHtml).not.toContain('gt-prow is-sel');

    const plain = renderToStaticMarkup(<GanttRows {...base} selection={null} />);
    expect(plain).not.toContain('is-sel');
    expect(plain).not.toContain('aria-selected');
    expect(plain).not.toContain('aria-pressed');
  });
});

describe('时间快速跳转逻辑', () => {
  it('月/季/年/日跳转锚点与聚焦范围对齐示意图', () => {
    expect(ganttJump({ kind: 'month', year: 2026, month: 2 })).toEqual({
      anchor: '2026-02-01',
      focus: { from: '2026-02-01', to: '2026-02-28', day: '2026-02-01' },
    });
    expect(ganttJump({ kind: 'quarter', year: 2026, quarter: 4 })).toEqual({
      anchor: '2026-10-01',
      focus: { from: '2026-10-01', to: '2026-12-31', day: '2026-10-01' },
    });
    expect(ganttJump({ kind: 'year', year: 2027 })).toEqual({
      anchor: '2027-01-01',
      focus: { from: '2027-01-01', to: '2027-12-31', day: '2027-01-01' },
    });
    expect(ganttJump({ kind: 'day', date: '2026-12-20' })).toEqual({
      anchor: '2026-12-01',
      focus: { from: '2026-12-20', to: '2026-12-20', day: '2026-12-20' },
    });
  });

  it('数据月份去重排序并覆盖反向与跨年区间', () => {
    expect(
      ganttDataMonths([
        makeProject({ planStart: '2026-11-20', planEnd: '2027-02-05' }),
        makeProject({ planStart: '2027-02-05', planEnd: '2026-12-01' }),
        makeProject({ planStart: '', planEnd: '' }),
      ]),
    ).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });

  it('表头聚焦命中与聚焦带按可见窗口裁切', () => {
    const V = gtView('month', '2026-12-01');
    const focus = { from: '2026-12-05', to: '2026-12-07', day: '2026-12-05' };
    expect(ganttFocusHit(null, '2026-12-01', '2026-12-31')).toBe(false);
    expect(ganttFocusHit(focus, '2026-12-07', '2026-12-31')).toBe(true);
    expect(ganttFocusHit(focus, '2026-12-08', '2026-12-31')).toBe(false);
    expect(ganttFocusBand(focus, V, 480)).toEqual({ left: 600, width: 90 });

    const clipped = ganttFocusBand(
      { from: '2026-11-28', to: '2026-12-03', day: '2026-11-28' },
      V,
      480,
    );
    expect(clipped).toEqual({ left: 480, width: 90 });
    expect(
      ganttFocusBand(
        { from: '2026-12-20', to: '2026-12-20', day: '2026-12-20' },
        V,
        480,
      ),
    ).toEqual({ left: 1050, width: 30 });
    expect(
      ganttFocusBand(
        { from: '2027-05-01', to: '2027-05-01', day: '2027-05-01' },
        V,
        480,
      ),
    ).toBeNull();
  });

  it('年视图单日聚焦带加宽可见，月/季视图保持不变', () => {
    const yV = gtView('year', '2026-12-20');
    const yFocus = { from: '2026-12-20', to: '2026-12-20', day: '2026-12-20' };
    expect(ganttFocusBand(yFocus, yV, 480)).toEqual({ left: 480, width: 10 });
    const yHtml = renderToStaticMarkup(
      <GanttFocusOverlay V={yV} focus={yFocus} leftOff={480} />,
    );
    expect(yHtml).toContain('class="gt-focus is-year-day"');
    expect(yHtml).toContain('style="left:480px;width:10px"');
    expect(yHtml).not.toContain('hidden=""');

    const yRange = { from: '2026-12-20', to: '2027-12-19', day: '2026-12-20' };
    expect(ganttFocusBand(yRange, yV, 480)).toEqual({ left: 480, width: 720 });
    const yRangeHtml = renderToStaticMarkup(
      <GanttFocusOverlay V={yV} focus={yRange} leftOff={480} />,
    );
    expect(yRangeHtml).toContain('class="gt-focus"');
    expect(yRangeHtml).not.toContain('is-year-day');

    const mV = gtView('month', '2026-12-01');
    const mFocus = { from: '2026-12-20', to: '2026-12-20', day: '2026-12-20' };
    expect(ganttFocusBand(mFocus, mV, 480)).toEqual({ left: 1050, width: 30 });
    const mHtml = renderToStaticMarkup(
      <GanttFocusOverlay V={mV} focus={mFocus} leftOff={480} />,
    );
    expect(mHtml).toContain('class="gt-focus"');
    expect(mHtml).not.toContain('is-year-day');
    expect(mHtml).toContain('style="left:1050px;width:30px"');

    const qV = gtView('quarter', '2026-12-20');
    const qFocus = { from: '2026-12-20', to: '2026-12-20', day: '2026-12-20' };
    expect(ganttFocusBand(qFocus, qV, 480)).toEqual({ left: 480, width: 7 });
    const qHtml = renderToStaticMarkup(
      <GanttFocusOverlay V={qV} focus={qFocus} leftOff={480} />,
    );
    expect(qHtml).not.toContain('is-year-day');
  });

  it('默认打开定位到本月并夹在最早项目条起点，1440/880 首屏可见项目条，今天线已可见/无数据不滚', () => {
    const V = gtView('month', '2026-12-01', '2027-01-15');
    const todayLeft = GT_LW + Math.round((dayNum('2026-12-18') - dayNum(V.start)) * V.px + V.px / 2);
    expect(todayLeft).toBe(GT_LW + 525);
    const scrollWidth = GT_LW + V.span * V.px;
    const projects = [
      makeProject({ id: 1, planStart: '2026-12-05', planEnd: '2026-12-20' }),
      makeProject({ id: 2, planStart: '2026-12-02', planEnd: '2026-12-10' }),
      makeProject({ id: 3, status: '已完成', planStart: '2026-12-01', planEnd: '2026-12-05' }),
    ];
    const earliest = ganttEarliestBarLeft(projects, false, V);
    expect(earliest).toBe(1);
    expect(ganttEarliestBarLeft(projects, true, V)).toBe(31);
    const earliestVisible = ganttEarliestBarLeft(projects, true, V);

    // 1440 带速览面板：视口约 912；今天目标夹到条起点 31
    const raw1440 = ganttTodayScrollLeft(todayLeft, GT_LW, scrollWidth, 912);
    expect(raw1440).toBe(todayLeft - 816);
    const at1440 = ganttTodayScrollLeft(todayLeft, GT_LW, scrollWidth, 912, earliestVisible);
    expect(at1440).toBe(31);
    expect(GT_LW + earliestVisible! - at1440).toBe(GT_LW);
    expect(todayLeft - at1440).toBeGreaterThan(912 - 96);
    // 880：视口约 680；窄版 leftOff=220，条起点仍贴近 sticky 左表右缘
    const at880 = ganttTodayScrollLeft(todayLeft, GT_LW_NARROW, scrollWidth, 680, earliestVisible);
    expect(at880).toBe(31);
    expect(GT_LW_NARROW + earliestVisible! - at880).toBe(GT_LW_NARROW);
    // 最早条在目标之后时仍按今天定位；无项目/mark 不算条
    expect(ganttTodayScrollLeft(todayLeft, GT_LW, scrollWidth, 912, 500)).toBe(raw1440);
    expect(ganttEarliestBarLeft([], false, V)).toBeNull();
    expect(
      ganttEarliestBarLeft([makeProject({ planStart: '', planEnd: '2026-12-20' })], false, V),
    ).toBeNull();
    // 条起点 0、视口 0、今天线已可见均不滚动
    expect(ganttTodayScrollLeft(todayLeft, GT_LW_NARROW, scrollWidth, 680, 0)).toBe(0);
    expect(ganttTodayScrollLeft(todayLeft, GT_LW, scrollWidth, 0, earliestVisible)).toBe(0);
    expect(ganttTodayScrollLeft(GT_LW + 120, GT_LW, scrollWidth, 912, 31)).toBe(0);
  });

  it('跳转横向滚动定位到目标前 16px 并夹在可滚范围内', () => {
    const V = gtView('month', '2026-12-01');
    const focus = { from: '2026-12-10', to: '2026-12-10', day: '2026-12-10' };
    expect(ganttScrollLeft(null, V, 2000, 800)).toBe(0);
    expect(ganttScrollLeft(focus, V, 2000, 800)).toBe(254);
    expect(
      ganttScrollLeft(
        { from: '2026-12-25', to: '2026-12-25', day: '2026-12-25' },
        V,
        2000,
        800,
      ),
    ).toBe(704);
    expect(
      ganttScrollLeft(
        { from: '2027-05-01', to: '2027-05-01', day: '2027-05-01' },
        V,
        2000,
        800,
      ),
    ).toBe(0);
    expect(
      ganttScrollLeft(
        { from: '2026-12-01', to: '2026-12-01', day: '2026-12-01' },
        V,
        2000,
        800,
      ),
    ).toBe(0);
  });

  it('jump reducer 写入锚点并保持其它状态', () => {
    const state = ganttUiReducer(initGanttUi('2026-12-20'), {
      type: 'jump',
      anchor: '2027-03-01',
    });
    expect(state.anchor).toBe('2027-03-01');
    expect(state.scale).toBe('month');
  });

  it('GanttBoard 渲染快速跳转按钮、对话框与隐藏聚焦带', () => {
    const today = '2026-12-20';
    const projects = [
      makeProject({
        planStart: '2026-12-05',
        planEnd: '2027-02-01',
      }),
    ];
    const html = renderToStaticMarkup(
      <GanttBoard projects={projects} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('id="gt-month"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-controls="gt-panel"');
    expect(html).toContain('class="gt-jp-panel"');
    expect(html).toContain('跳到某天');
    expect(html).toMatch(/id="gt-focus"[^>]*hidden=""/);
    expect(html).toContain(
      'data-ym="2026-12" aria-current="true">12 月<i class="gt-jp-dot" aria-hidden="true"></i>',
    );
    expect(html).toContain('data-ym="2026-11">11 月</button>');
  });
});


describe('member gantt node edit gating', () => {
  const member = {
    id: 2,
    username: 'alice',
    display_name: '爱丽丝',
    job_role: '产品经理',
    role: 'member' as const,
    must_change_password: false,
    onboarding_completed: true,
  };
  const canEditNode = (project: GanttProject, node: GanttNode) =>
    project.status !== '停止' && node.ownerAccountId === member.id;

  it('quick panel edit is disabled for nodes not owned by the member', () => {
    const other = makeNode({ seq: 4, name: '他人节点', ownerAccountId: 3 });
    const own = makeNode({ seq: 5, name: '我的节点', ownerAccountId: 2 });
    const project = makeProject({ id: 1, nodes: [other, own] });

    const otherHtml = renderToStaticMarkup(
      <GanttQuickPanel
        projects={[project]}
        selection={{ kind: 'node', projectId: 1, seq: 4 }}
        onOpenProject={() => undefined}
        onEditNode={() => undefined}
        onToggle={() => undefined}
        canEditNode={canEditNode}
      />,
    );
    expect(otherHtml).toMatch(/<button[^>]*disabled=""[^>]*>编辑节点<\/button>/);

    const ownHtml = renderToStaticMarkup(
      <GanttQuickPanel
        projects={[project]}
        selection={{ kind: 'node', projectId: 1, seq: 5 }}
        onOpenProject={() => undefined}
        onEditNode={() => undefined}
        onToggle={() => undefined}
        canEditNode={canEditNode}
      />,
    );
    expect(ownHtml).not.toMatch(/<button[^>]*disabled=""[^>]*>编辑节点<\/button>/);
    expect(ownHtml).toContain('>编辑节点</button>');
  });

  it('quick panel edit is disabled for stopped projects even when owned', () => {
    const own = makeNode({ seq: 5, name: '我的节点', ownerAccountId: 2 });
    const project = makeProject({ id: 1, status: '停止', nodes: [own] });
    const html = renderToStaticMarkup(
      <GanttQuickPanel
        projects={[project]}
        selection={{ kind: 'node', projectId: 1, seq: 5 }}
        onOpenProject={() => undefined}
        onEditNode={() => undefined}
        onToggle={() => undefined}
        canEditNode={canEditNode}
      />,
    );
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>编辑节点<\/button>/);
  });
});

describe('已完成左标签与绿标规则（A1/A3）', () => {
  afterEach(clearGanttUi);

  const today = '2026-12-18';
  const V = gtView('month', '2026-12-01');
  const render = (nodes: GanttNode[], project: Partial<GanttProject> = {}) =>
    renderToStaticMarkup(
      <GanttRows
        projects={[makeProject({ id: 1, status: '进行中', nodes, ...project })]}
        open={{ 1: true }}
        hideDone={false}
        today={today}
        V={V}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );

  it('已完成节点无实际字段仅 plan_date 在可视范围：中性灰圆点标，不显示百分比与左标签', () => {
    const html = render([
      makeNode({ seq: 1, status: '已完成', nodeProgress: 100, pstart: '', plan: '2026-12-05' }),
    ]);
    expect(html).toMatch(/class="gt-mark gt-jump gt-nbar is-done"/);
    expect(html).toContain('class="gt-dia"');
    expect(html.slice(html.indexOf('gt-mark'))).not.toContain('gt-pct');
    expect(html.slice(html.indexOf('gt-mark'))).not.toContain('100%');
    expect(html).not.toContain('gt-nlabel');
    expect(html).not.toContain('gt-doneout');
  });

  it('已完成节点无实际字段仅 plan_date 不在可视范围：显示左标签「已完成」，不画条/标', () => {
    const html = render([
      makeNode({ seq: 1, status: '已完成', nodeProgress: 100, pstart: '', plan: '2026-10-05' }),
    ]);
    expect(html).toContain('<span class="gt-doneout" data-code="P-001">已完成</span>');
    expect(html).not.toContain('gt-nbar');
    expect(html).not.toContain('gt-mark');
  });

  it('已完成节点仅 actual：视图内画单日完成标记（无百分比），视图外/无任何日期显示左标签「已完成」', () => {
    const actualOnly = render([
      makeNode({ seq: 4, status: '已完成', nodeProgress: 100, pstart: '', plan: '', actual: '2026-12-10' }),
    ]);
    expect(actualOnly).toContain('class="gt-actmark gt-jump"');
    expect(actualOnly).toContain('data-actday="2026-12-10"');
    expect(actualOnly.slice(actualOnly.indexOf('gt-actmark'))).not.toContain('gt-pct');
    expect(actualOnly.slice(actualOnly.indexOf('gt-actmark'))).not.toContain('100%');
    expect(actualOnly).not.toContain('gt-nlabel');
    expect(actualOnly).not.toContain('gt-nbar');
    expect(actualOnly).not.toContain('gt-doneout');
    const none = render([makeNode({ seq: 4, status: '已完成', nodeProgress: 100 })]);
    expect(none).toContain('<span class="gt-doneout" data-code="P-001">已完成</span>');
    const outActual = render([
      makeNode({ seq: 4, status: '已完成', nodeProgress: 100, pstart: '', plan: '', actual: '2026-10-20' }),
    ]);
    expect(outActual).toContain('<span class="gt-doneout" data-code="P-001">已完成</span>');
  });

  it('已完成节点起止日期在可视范围：计划条＋单日标记（无百分比），不显示左标签', () => {
    const html = render([
      makeNode({ seq: 2, status: '已完成', nodeProgress: 100, pstart: '2026-12-01', plan: '2026-12-20', actual: '2026-12-20' }),
    ]);
    expect(html).toContain('class="gt-bar gt-jump gt-planbar"');
    expect(html).toContain('class="gt-actmark gt-jump"');
    expect(html.slice(html.indexOf('gt-planbar'))).not.toContain('gt-pct');
    expect(html.slice(html.indexOf('gt-planbar'))).not.toContain('100%');
    expect(html).not.toContain('gt-nlabel');
    expect(html).not.toContain('gt-nbar');
    expect(html).not.toContain('gt-doneout');
  });

  it('已完成节点有实际起止日：实际条内显示 100%＋计划条，不显示左标签', () => {
    const html = render([
      makeNode({
        seq: 2,
        status: '已完成',
        nodeProgress: 100,
        pstart: '2026-12-01',
        plan: '2026-12-20',
        actualStart: '2026-12-03',
        actual: '2026-12-18',
      }),
    ]);
    expect(html).toContain('class="gt-bar gt-jump gt-planbar"');
    expect(html).toContain('class="gt-bar gt-jump gt-actbar"');
    expect(html).toContain('data-act="1"');
    expect(html).toContain('aria-label="实际条 2026-12-03 至 2026-12-18"');
    expect(html).toContain('<span class="gt-pct is-sm" style="left:4px">100%</span>');
    expect(html).not.toContain('gt-nlabel');
    expect(html).not.toContain('gt-nbar');
    expect(html).not.toContain('gt-doneout');
  });

  it('已完成节点只有计划条：is-solo 居中（无百分比）', () => {
    const html = render([
      makeNode({ seq: 2, status: '已完成', nodeProgress: 100, pstart: '2026-12-01', plan: '2026-12-20' }),
    ]);
    expect(html).toContain('gt-planbar is-solo');
    expect(html).not.toContain('gt-actbar');
    expect(html).not.toContain('gt-actmark');
    expect(html.slice(html.indexOf('gt-planbar'))).not.toContain('gt-pct');
    expect(html.slice(html.indexOf('gt-planbar'))).not.toContain('100%');
    expect(html).not.toContain('gt-nlabel');
  });

  it('已完成节点仅实际开始日无实际完成日：不画实际条，有计划条画计划条，否则左缘标签', () => {
    const withPlan = render([
      makeNode({
        seq: 2,
        status: '已完成',
        nodeProgress: 100,
        pstart: '2026-12-01',
        plan: '2026-12-20',
        actualStart: '2026-12-03',
      }),
    ]);
    expect(withPlan).toContain('gt-planbar is-solo');
    expect(withPlan).not.toContain('gt-actbar');
    expect(withPlan).not.toContain('gt-actmark');
    const noPlan = render([
      makeNode({ seq: 2, status: '已完成', nodeProgress: 100, actualStart: '2026-12-03' }),
    ]);
    expect(noPlan).toContain('<span class="gt-doneout" data-code="P-001">已完成</span>');
    expect(noPlan).not.toContain('gt-actbar');
  });

  it('已完成节点实际条＋单日标记都在视图右缘时 100% 仍在实际条内', () => {
    const html = render([
      makeNode({
        seq: 2,
        status: '已完成',
        nodeProgress: 100,
        actualStart: '2026-12-28',
        actual: '2026-12-30',
      }),
    ]);
    expect(html).toContain('<span class="gt-pct is-sm" style="left:4px">100%</span>');
    expect(html).not.toContain('gt-nlabel');
    expect(html).not.toContain('gt-done-lab');
  });

  it('未完成节点无日期/仅 actual：不显示左标签', () => {
    const html = render([
      makeNode({ seq: 3, status: '进行中', nodeProgress: 40 }),
      makeNode({ seq: 4, status: '未开始', actual: '2026-12-10' }),
    ]);
    expect(html).not.toContain('gt-doneout');
    expect(html).not.toContain('gt-mark');
  });

  it('已完成项目无计划日期/仅实际完成日：左缘标签仅「已完成」；计划在可视范围：绿色条 100%', () => {
    const noPlan = render([], { status: '已完成', planStart: '', planEnd: '', actual: '2026-10-01', progress: '100%', progressPct: 100 });
    expect(noPlan).toContain('<span class="gt-doneout" data-code="P-001">已完成</span>');
    expect(noPlan).not.toContain('已完成 100%');
    expect(noPlan).not.toContain('gt-pbar');
    const inView = render([], {
      status: '已完成',
      planStart: '2026-12-01',
      planEnd: '2026-12-20',
      actual: '2026-12-20',
      progress: '100%',
      progressPct: 100,
    });
    expect(inView).toContain('gt-pbar is-done');
    expect(inView).toContain('class="gt-fill" style="width:100%"');
    expect(inView).not.toContain('gt-doneout');
    const runningNoDates = render([], { status: '进行中', planStart: '', planEnd: '' });
    expect(runningNoDates).not.toContain('gt-doneout');
  });

  it('hideDone 保持现有语义：同时隐藏已完成项目行与已完成节点行', () => {
    const projects = [
      makeProject({ id: 1, status: '进行中', planStart: '', planEnd: '', nodes: [makeNode({ seq: 1, status: '已完成' })] }),
      makeProject({ id: 2, code: 'P-002', status: '已完成', planStart: '', planEnd: '' }),
    ];
    expect(visibleGanttProjects(projects, true).map((p) => p.id)).toEqual([1]);
    expect(visibleGanttProjects(projects, false).map((p) => p.id)).toEqual([1, 2]);
    const html = renderToStaticMarkup(
      <GanttRows
        projects={projects}
        open={{ 1: true }}
        hideDone
        today={today}
        V={V}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(html).toContain('data-code="P-001"');
    expect(html).not.toContain('data-code="P-002"');
  });
});

describe('切月滚动重置与左表三日期列/收起保留进度%（A4/B/C）', () => {
  afterEach(clearGanttUi);

  const today = '2026-12-18';
  const V = gtView('month', '2026-12-01');

  it('切月更新锚点，focus 置空后目标滚动归零（新视图起点）', () => {
    const state = ganttUiReducer(initGanttUi(today), { type: 'shift', delta: 1, from: today });
    expect(state.anchor).toBe('2027-01-18');
    const focus = { from: '2026-12-18', to: '2026-12-18', day: '2026-12-18' };
    expect(ganttScrollLeft(focus, V, 2000, 800)).toBeGreaterThan(0);
    expect(ganttScrollLeft(null, V, 2000, 800)).toBe(0);
  });

  it('左表完整显示计划开始日/计划完成日/实际完成日三列，空值显示 —', () => {
    const html = renderToStaticMarkup(
      <GanttRows
        projects={[
          makeProject({
            id: 1,
            planStart: '2026-10-01',
            planEnd: '2026-12-20',
            actual: '',
            progress: '14%',
            progressPct: 14,
            nodes: [makeNode({ seq: 4, name: '节点四', status: '已完成', nodeProgress: 100, pstart: '', plan: '', actual: '2026-10-20' })],
          }),
        ]}
        open={{ 1: true }}
        hideDone={false}
        today={today}
        V={V}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(html).toMatch(/<span class="gt-c gt-c-ps">2026-10-01<\/span>/);
    expect(html).toMatch(/<span class="gt-c gt-c-pe[^"]*">(?:<span[^>]*>)?2026-12-20/);
    expect(html).toMatch(/<span class="gt-c gt-c-ae"><span class="muted">—<\/span><\/span>/);
    expect(html).toMatch(/<span class="gt-c gt-c-ps"><span class="muted">—<\/span><\/span>/);
    expect(html).toMatch(/<span class="gt-c gt-c-pe"><span class="muted">—<\/span><\/span>/);
    expect(html).toMatch(/<span class="gt-c gt-c-ae">2026-10-20<\/span>/);
  });

  it('leftHidden 收起态保留项目行/节点行进度%列', () => {
    const html = renderToStaticMarkup(
      <GanttRows
        projects={[
          makeProject({
            id: 1,
            progress: '14%',
            progressPct: 14,
            nodes: [makeNode({ seq: 4, status: '已完成', nodeProgress: 100 })],
          }),
        ]}
        open={{ 1: true }}
        hideDone={false}
        today={today}
        V={V}
        leftHidden
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(html).toMatch(/<span class="gt-c gt-c-pg num">14%<\/span>/);
    expect(html).toMatch(/<span class="gt-c gt-c-pg num">100%<\/span>/);
    expect(html).not.toContain('gt-c-ps');
    expect(html).not.toContain('gt-c-pe');
    expect(html).not.toContain('gt-c-ae');
    expect(html).not.toContain('gt-c-st');
  });
});

describe('甘特选中项目定位到最早日期前 3 个日历日', () => {
  afterEach(clearGanttUi);

  it('ganttProjectAnchor 取项目级与全部节点日期最早值并前移 3 个日历日', () => {
    expect(
      ganttProjectAnchor(
        makeProject({ planStart: '2026-10-05', planEnd: '2026-11-01', nodes: [] }),
      ),
    ).toBe('2026-10-02');
    expect(
      ganttProjectAnchor(
        makeProject({ planStart: '', planEnd: '2026-07-09', nodes: [] }),
      ),
    ).toBe('2026-07-06');
    expect(
      ganttProjectAnchor(
        makeProject({ planStart: '', planEnd: '', nodes: [makeNode({ pstart: '2026-10-12' })] }),
      ),
    ).toBe('2026-10-09');
    expect(
      ganttProjectAnchor(
        makeProject({ planStart: '', planEnd: '', nodes: [makeNode({ plan: '2026-10-12' })] }),
      ),
    ).toBe('2026-10-09');
    expect(
      ganttProjectAnchor(
        makeProject({ planStart: '', planEnd: '', nodes: [makeNode({ actual: '2026-10-12' })] }),
      ),
    ).toBe('2026-10-09');
    expect(
      ganttProjectAnchor(
        makeProject({
          planStart: '2026-11-20',
          planEnd: '2026-12-01',
          nodes: [
            makeNode({ seq: 1, pstart: '2026-12-03' }),
            makeNode({ seq: 2, plan: '2026-10-31' }),
            makeNode({ seq: 3, status: '已完成', actual: '2026-11-15' }),
          ],
        }),
      ),
    ).toBe('2026-10-28');
    expect(
      ganttProjectAnchor(
        makeProject({
          planStart: '2026-12-01',
          planEnd: '2026-12-20',
          nodes: [{ ...makeNode({ seq: 1 }), status: '已完成', pstart: '2026-10-02' }],
        }),
      ),
    ).toBe('2026-09-29');
    expect(ganttProjectAnchor(makeProject({ planStart: '2026-10-29', planEnd: '', nodes: [] }))).toBe(
      '2026-10-26',
    );
    expect(ganttProjectAnchor(makeProject({ planStart: '2026-09-24', planEnd: '', nodes: [] }))).toBe(
      '2026-09-21',
    );
  });

  it('ganttProjectAnchor 跨月/跨年前移 3 天，非法与空日期忽略，全部无效返回 null', () => {
    expect(
      ganttProjectAnchor(makeProject({ planStart: '2026-10-02', planEnd: '', nodes: [] })),
    ).toBe('2026-09-29');
    expect(
      ganttProjectAnchor(makeProject({ planStart: '2026-03-02', planEnd: '', nodes: [] })),
    ).toBe('2026-02-27');
    expect(
      ganttProjectAnchor(makeProject({ planStart: '2026-01-01', planEnd: '', nodes: [] })),
    ).toBe('2025-12-29');
    expect(
      ganttProjectAnchor(makeProject({ planStart: '2026-01-15', planEnd: '', nodes: [] })),
    ).toBe('2026-01-12');
    expect(
      ganttProjectAnchor(
        makeProject({ planStart: '', planEnd: '', nodes: [makeNode({ pstart: '2025-12-31' })] }),
      ),
    ).toBe('2025-12-28');
    expect(
      ganttProjectAnchor(
        makeProject({
          planStart: '2026-02-30',
          planEnd: '',
          nodes: [
            makeNode({ seq: 1, pstart: 'not-a-date', plan: '2026-13-01', actual: '2026-10-1' }),
          ],
        }),
      ),
    ).toBeNull();
    expect(ganttProjectAnchor(makeProject({ planStart: '', planEnd: '', nodes: [] }))).toBeNull();
  });

  it('reducer：选中项目写入非月初锚点；取消选中/无日期/选节点/恢复快照不改锚点', () => {
    let st = initGanttUi('2026-12-18', true);
    expect(st.anchor).toBe('2026-12-01');
    st = ganttUiReducer(st, { type: 'selectProject', id: 1, anchor: '2026-10-26' });
    expect(st.selection).toEqual({ kind: 'project', id: 1 });
    expect(st.anchor).toBe('2026-10-26');

    st = ganttUiReducer(st, { type: 'selectProject', id: 1, anchor: '2026-10-26' });
    expect(st.selection).toBeNull();
    expect(st.anchor).toBe('2026-10-26');

    st = ganttUiReducer(st, { type: 'selectProject', id: 2, anchor: null });
    expect(st.selection).toEqual({ kind: 'project', id: 2 });
    expect(st.anchor).toBe('2026-10-26');

    st = ganttUiReducer(st, { type: 'selectProject', id: 3, anchor: '2026-09-21' });
    expect(st.selection).toEqual({ kind: 'project', id: 3 });
    expect(st.anchor).toBe('2026-09-21');

    st = ganttUiReducer(st, { type: 'selectNode', projectId: 3, seq: 1 });
    expect(st.selection).toEqual({ kind: 'node', projectId: 3, seq: 1 });
    expect(st.anchor).toBe('2026-09-21');

    const restored = initialGanttUi('2026-12-18', {
      ...st,
      anchor: '2026-12-01',
      selection: { kind: 'project', id: 1 },
    });
    expect(restored.anchor).toBe('2026-12-01');
    expect(restored.selection).toEqual({ kind: 'project', id: 1 });
  });

  it('月/季尺度下视图起点为新锚点，滚动归零；恢复已存选中不重定位', () => {
    for (const scale of ['month', 'quarter'] as const) {
      const state = ganttUiReducer(
        { ...initGanttUi('2026-12-18', true), scale },
        { type: 'selectProject', id: 1, anchor: '2026-10-26' },
      );
      const V = gtView(state.scale, state.anchor!, '2026-12-01');
      expect(V.first).toBe('2026-10-26');
      expect(V.start).toBe('2026-10-26');
      expect(V.label).toBe(scale === 'month' ? '2026 年 10 月' : '2026 年 Q4');
      expect(ganttScrollLeft(null, V, 4000, 800)).toBe(0);
    }

    saveGanttUi({
      ...initGanttUi('2026-12-18', true),
      anchor: '2026-12-01',
      selection: { kind: 'project', id: 1 },
    });
    const html = renderToStaticMarkup(
      <GanttBoard
        projects={[
          makeProject({ id: 1, planStart: '2026-10-05', planEnd: '2026-11-20', nodes: [] }),
        ]}
        today="2026-12-18"
        onOpenProject={() => undefined}
      />,
    );
    expect(html).toContain('2026 年 12 月');
    expect(html).toContain('aria-selected="true"');
  });

  it('非月初锚点渲染：首月标题为 10 月、日列从 26 日起、项目条起点在 3 天偏移处不被裁切', () => {
    saveGanttUi({ ...initGanttUi('2026-12-18', true), anchor: '2026-10-26' });
    const html = renderToStaticMarkup(
      <GanttBoard
        projects={[
          makeProject({ id: 1, planStart: '2026-10-29', planEnd: '2026-11-20', nodes: [] }),
        ]}
        today="2026-12-18"
        onOpenProject={() => undefined}
      />,
    );
    expect(html).toContain('2026 年 10 月');
    expect(html).toMatch(/<div class="gt-rh-days"><div class="gt-rh-day"><b>26<\/b>/);
    expect(html).toMatch(/<b>31<\/b><span>六<\/span>/);
    const V = gtView('month', '2026-10-26', '2026-11-20');
    const placement = gtPlacement('2026-10-29', '2026-11-20', '2026-11-20', V);
    expect(placement).toEqual({
      kind: 'bar',
      left: Math.round(3 * V.px) + 1,
      width: expect.any(Number),
      contL: false,
      contR: false,
    });
    expect(html).toContain(`style="left:${Math.round(3 * V.px) + 1}px;`);
  });
});

describe('甘特表头按住拖拽横向平移', () => {
  afterEach(clearGanttUi);

  it('阈值 4px 内不进入拖拽态，不更新滚动也不拦截点击', () => {
    const pan = ganttHeadPanStart(300, 500);
    for (const clientX of [300, 296, 304, 300 - GANTT_HEAD_PAN_THRESHOLD, 300 + GANTT_HEAD_PAN_THRESHOLD]) {
      const r = ganttHeadPanMove(pan, clientX, 3000, 800);
      expect(r.scrollLeft).toBeNull();
      expect(r.pan.active).toBe(false);
    }
  });

  it('超过阈值进入拖拽态，scrollLeft 跟手并钳制在可滚动范围内', () => {
    const pan = ganttHeadPanStart(300, 500);
    const right = ganttHeadPanMove(pan, 290, 3000, 800);
    expect(right.pan.active).toBe(true);
    expect(right.scrollLeft).toBe(510);
    const left = ganttHeadPanMove(pan, 400, 3000, 800);
    expect(left.pan.active).toBe(true);
    expect(left.scrollLeft).toBe(400);
    expect(ganttHeadPanMove(pan, -5000, 3000, 800).scrollLeft).toBe(2200);
    expect(ganttHeadPanMove(pan, 5000, 3000, 800).scrollLeft).toBe(0);
    expect(ganttHeadPanMove(pan, 100, 800, 800).scrollLeft).toBe(0);
    expect(ganttHeadPanMove(pan, -100, 700, 800).scrollLeft).toBe(0);
  });

  it('进入拖拽后回到阈值内仍连续跟手', () => {
    const start = ganttHeadPanStart(300, 500);
    const first = ganttHeadPanMove(start, 320, 3000, 800);
    expect(first.pan.active).toBe(true);
    const back = ganttHeadPanMove(first.pan, 302, 3000, 800);
    expect(back.pan.active).toBe(true);
    expect(back.scrollLeft).toBe(498);
  });

  it('表头与条区共用 #gt-scroll，拖拽不改变锚点与选中', () => {
    saveGanttUi({
      ...initGanttUi('2026-12-18', true),
      anchor: '2026-09-01',
      selection: { kind: 'project', id: 1 },
    });
    const html = renderToStaticMarkup(
      <GanttBoard
        projects={[
          makeProject({ id: 1, planStart: '2026-10-05', planEnd: '2026-11-20', nodes: [] }),
        ]}
        today="2026-12-18"
        onOpenProject={() => undefined}
      />,
    );
    const scrollAt = html.indexOf('id="gt-scroll"');
    const headAt = html.indexOf('class="gt-head"');
    const rowsAt = html.indexOf('id="gt-rows"');
    expect(scrollAt).toBeGreaterThan(-1);
    expect(headAt).toBeGreaterThan(scrollAt);
    expect(rowsAt).toBeGreaterThan(headAt);
    expect(html).toContain('id="gt-rhead"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('2026 年 9 月');

    const pan = ganttHeadPanMove(ganttHeadPanStart(300, 500), 200, 3000, 800);
    expect(pan.scrollLeft).toBe(600);
    expect(loadGanttUi()?.anchor).toBe('2026-09-01');
    expect(loadGanttUi()?.selection).toEqual({ kind: 'project', id: 1 });
  });
});

describe('专注模式：默认关速览、固定全屏层、Esc/退出恢复与聚焦', () => {
  afterEach(() => {
    clearGanttUi();
    vi.unstubAllGlobals();
  });

  function stubWindow() {
    const listeners = new Map<string, ((event: KeyboardEvent) => void)[]>();
    const docListeners = new Map<string, ((event: KeyboardEvent) => void)[]>();
    const win = {
      innerWidth: 1440,
      innerHeight: 800,
      addEventListener: (type: string, fn: (event: KeyboardEvent) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener: (type: string, fn: (event: KeyboardEvent) => void) => {
        listeners.set(type, (listeners.get(type) ?? []).filter((item) => item !== fn));
      },
    };
    const doc = {
      addEventListener: (type: string, fn: (event: KeyboardEvent) => void) => {
        const list = docListeners.get(type) ?? [];
        list.push(fn);
        docListeners.set(type, list);
      },
      removeEventListener: (type: string, fn: (event: KeyboardEvent) => void) => {
        docListeners.set(type, (docListeners.get(type) ?? []).filter((item) => item !== fn));
      },
    };
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
    return {
      listeners,
      docListeners,
      fireEscape: () => {
        let prevented = false;
        const event = {
          key: 'Escape',
          get defaultPrevented() {
            return prevented;
          },
          preventDefault() {
            prevented = true;
          },
        } as unknown as KeyboardEvent;
        (docListeners.get('keydown') ?? []).slice().forEach((fn) => fn(event));
        (listeners.get('keydown') ?? []).slice().forEach((fn) => fn(event));
        return event;
      },
    };
  }

  function applyRef(el: TestElementLike | undefined, value: unknown) {
    if (!el) throw new Error('ref target not found');
    const ref =
      (el as unknown as { ref?: unknown }).ref ??
      (el.props as unknown as { ref?: unknown }).ref;
    if (ref && typeof ref === 'object') (ref as { current: unknown }).current = value;
  }

  type TestElementLike = ReturnType<typeof collectElements>[number];

  it('ganttChrome：专注只叠加显示层，进入前 leftHidden/panelOpen 不被改写，退出恢复原值', () => {
    expect(ganttChrome({ leftHidden: false, panelOpen: true }, true)).toEqual({
      leftHidden: true,
      panelOpen: false,
    });
    expect(ganttChrome({ leftHidden: false, panelOpen: true }, false)).toEqual({
      leftHidden: false,
      panelOpen: true,
    });
    expect(ganttChrome({ leftHidden: true, panelOpen: false }, true)).toEqual({
      leftHidden: true,
      panelOpen: false,
    });
  });

  it('bindGanttFocusEscape：仅专注激活且无弹窗时响应 Esc，preventDefault 后不抢', () => {
    const add = vi.fn();
    const remove = vi.fn();
    const target = { addEventListener: add, removeEventListener: remove } as unknown as Pick<
      Window,
      'addEventListener' | 'removeEventListener'
    >;
    const onExit = vi.fn();
    const cleanup = bindGanttFocusEscape(target, true, false, onExit);
    expect(add).toHaveBeenCalledWith('keydown', expect.any(Function));
    const handler = add.mock.calls[0][1] as (event: KeyboardEvent) => void;
    handler({ key: 'Escape', defaultPrevented: false } as KeyboardEvent);
    expect(onExit).toHaveBeenCalledTimes(1);
    handler({ key: 'Escape', defaultPrevented: true } as KeyboardEvent);
    handler({ key: 'Enter', defaultPrevented: false } as KeyboardEvent);
    expect(onExit).toHaveBeenCalledTimes(1);
    cleanup();
    expect(remove).toHaveBeenCalledWith('keydown', handler);

    const add2 = vi.fn();
    bindGanttFocusEscape(
      { addEventListener: add2, removeEventListener: vi.fn() } as unknown as Pick<
        Window,
        'addEventListener' | 'removeEventListener'
      >,
      true,
      true,
      onExit,
    );
    const add3 = vi.fn();
    bindGanttFocusEscape(
      { addEventListener: add3, removeEventListener: vi.fn() } as unknown as Pick<
        Window,
        'addEventListener' | 'removeEventListener'
      >,
      false,
      false,
      onExit,
    );
    expect(add2).not.toHaveBeenCalled();
    expect(add3).not.toHaveBeenCalled();
  });

  it('GanttBoard 专注模式：进入隐藏左表/面板、时间轴满宽、退出与 Esc 恢复原状态、焦点落退出按钮、滚动恢复', () => {
    const win = stubWindow();
    const today = '2026-12-18';
    saveGanttUi({ ...initGanttUi(today, true), leftHidden: false, panelOpen: true });
    const h = createHookHarness(GanttBoard, {
      projects: panelFixture(),
      today,
      onOpenProject: () => undefined,
    });
    h.runEffects();
    const root = () => h.tree();
    const bySelector = (pred: (el: TestElementLike) => boolean) =>
      collectElements(root()).find(pred);
    const allByClass = (cls: string) =>
      collectElements(root()).filter(
        (el) =>
          typeof el.props.className === 'string' &&
          el.props.className.split(/\s+/).includes(cls),
      );
    const styleOf = (el: TestElementLike) => el.props.style as Record<string, string>;
    expect(root().props.className).toBe('gantt-board');
    expect(bySelector((el) => el.type === GanttQuickPanel)).toBeTruthy();
    expect(allByClass('gt-lhead')).toHaveLength(1);
    expect(bySelector((el) => el.type === GanttRows)!.props.hideLeft).toBe(false);
    const normalGrid = bySelector((el) => el.props.id === 'gt-grid')!;
    expect(styleOf(normalGrid)['--lw']).toBe(`${GT_LW}px`);
    expect(bySelector((el) => el.type === GanttFocusOverlay)?.props.leftOff).toBe(GT_LW);

    const scroll = { scrollLeft: 180, clientWidth: 1200, scrollWidth: 1500 };
    applyRef(bySelector((el) => el.props.id === 'gt-scroll'), scroll);
    const enter = () => bySelector((el) => el.props.id === 'gt-focus-toggle')!;
    expect(enter().props['aria-pressed']).toBe(false);
    (enter().props.onClick as () => void)();
    h.render();
    const exit = bySelector((el) => el.props.id === 'gt-focus-toggle')!;
    expect(root().props.className).toBe('gantt-board gt-focus-layer');
    expect(bySelector((el) => el.type === GanttQuickPanel)).toBeFalsy();
    expect(
      collectElements(root()).some((el) => el.props.className === 'gt-panel-open'),
    ).toBe(false);
    expect(exit.props['aria-pressed']).toBe(true);
    expect(collectElements(exit).some((el) => el.props.children === '退出专注（Esc）')).toBe(true);
    expect(bySelector((el) => el.props.id === 'gt-ltoggle')).toBeFalsy();
    expect(allByClass('gt-lhead')).toHaveLength(0);
    expect(bySelector((el) => el.type === GanttRows)!.props.hideLeft).toBe(true);
    const grid = bySelector((el) => el.props.id === 'gt-grid')!;
    expect(String(grid.props.className)).toContain('is-lhide');
    expect(styleOf(grid)['--lw']).toBe('0px');
    expect(styleOf(grid).width).toBe(styleOf(grid)['--gw']);
    expect(bySelector((el) => el.type === GanttFocusOverlay)?.props.leftOff).toBe(0);
    const focusSpy = vi.fn();
    applyRef(exit, { focus: focusSpy });
    h.runEffects();
    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(scroll.scrollLeft).toBe(180);

    scroll.scrollLeft = 0;
    win.fireEscape();
    h.render();
    h.runEffects();
    expect(root().props.className).toBe('gantt-board');
    expect(bySelector((el) => el.type === GanttQuickPanel)).toBeTruthy();
    expect(bySelector((el) => el.props.id === 'gt-ltoggle')).toBeTruthy();
    expect(allByClass('gt-lhead')).toHaveLength(1);
    expect(bySelector((el) => el.type === GanttRows)!.props.hideLeft).toBe(false);
    expect(
      String(bySelector((el) => el.props.id === 'gt-grid')!.props.className),
    ).not.toContain('is-lhide');
    const restoredGrid = bySelector((el) => el.props.id === 'gt-grid')!;
    expect(styleOf(restoredGrid)['--lw']).toBe(`${GT_LW}px`);
    expect(bySelector((el) => el.type === GanttFocusOverlay)?.props.leftOff).toBe(GT_LW);
    expect(bySelector((el) => el.props.id === 'gt-focus-toggle')!.props['aria-pressed']).toBe(
      false,
    );
    expect(scroll.scrollLeft).toBe(180);

    // 再次进入后点按钮退出，同样恢复面板与左表
    (bySelector((el) => el.props.id === 'gt-focus-toggle')!.props.onClick as () => void)();
    h.render();
    h.runEffects();
    expect(root().props.className).toBe('gantt-board gt-focus-layer');
    expect(allByClass('gt-lhead')).toHaveLength(0);
    expect(bySelector((el) => el.type === GanttRows)!.props.hideLeft).toBe(true);
    (bySelector((el) => el.props.id === 'gt-focus-toggle')!.props.onClick as () => void)();
    h.render();
    h.runEffects();
    expect(root().props.className).toBe('gantt-board');
    expect(bySelector((el) => el.type === GanttQuickPanel)).toBeTruthy();
    expect(allByClass('gt-lhead')).toHaveLength(1);
    expect(bySelector((el) => el.type === GanttRows)!.props.hideLeft).toBe(false);
  });

  it('GanttRows hideLeft：不渲染左表，保留行选择/点击/键盘与空态提示', () => {
    const onSelectProject = vi.fn();
    const onSelectNode = vi.fn();
    const V = ganttViewForWidth(gtView('month', '2026-12-01'), 0, 1416);
    const h = createHookHarness(GanttRows, {
      projects: panelFixture(),
      open: { 1: true },
      hideDone: false,
      today: '2026-12-18',
      V,
      hideLeft: true,
      onSelectProject,
      onSelectNode,
      onToggleProject: () => undefined,
    });
    const els = collectElements(h.tree());
    const hasClass = (el: TestElementLike, cls: string) =>
      typeof el.props.className === 'string' &&
      el.props.className.split(/\s+/).includes(cls);
    expect(els.some((el) => hasClass(el, 'gt-l'))).toBe(false);
    expect(els.some((el) => hasClass(el, 'gt-r'))).toBe(true);
    const projectRow = els.find((el) => hasClass(el, 'gt-prow'))!;
    expect(projectRow.props.tabIndex).toBe(0);
    (projectRow.props.onClick as () => void)();
    expect(onSelectProject).toHaveBeenCalledWith(1);
    const prevent = vi.fn();
    (projectRow.props.onKeyDown as (e: { key: string; preventDefault: () => void }) => void)({
      key: 'Enter',
      preventDefault: prevent,
    });
    expect(prevent).toHaveBeenCalledTimes(1);
    expect(onSelectProject).toHaveBeenCalledTimes(2);
    const nodeRow = els.find((el) => hasClass(el, 'gt-nrow'))!;
    expect(nodeRow.props.tabIndex).toBe(0);
    (nodeRow.props.onClick as () => void)();
    expect(onSelectNode).toHaveBeenCalledWith(1, nodeRow.props['data-seq']);
    const nodePrevent = vi.fn();
    (nodeRow.props.onKeyDown as (e: { key: string; preventDefault: () => void }) => void)({
      key: ' ',
      preventDefault: nodePrevent,
    });
    expect(nodePrevent).toHaveBeenCalledTimes(1);
    expect(onSelectNode).toHaveBeenCalledTimes(2);

    const emptyHtml = renderToStaticMarkup(
      <GanttRows
        projects={[]}
        open={{}}
        hideDone={false}
        today="2026-12-18"
        V={V}
        hideLeft
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(emptyHtml).not.toContain('class="gt-l"');
    expect(emptyHtml).toContain(
      '<div class="gt-r"><span class="gt-empty">没有未完成项目</span></div>',
    );
  });

  it('专注模式内打开时间范围面板：首次 Esc 只关面板，再次 Esc 才退出专注', () => {
    const win = stubWindow();
    const today = '2026-12-18';
    saveGanttUi({ ...initGanttUi(today, true), leftHidden: false, panelOpen: false });
    const h = createHookHarness(GanttBoard, {
      projects: panelFixture(),
      today,
      onOpenProject: () => undefined,
    });
    h.runEffects();
    const boardEls = () => collectElements(h.tree());
    const byId = (id: string) => boardEls().find((el) => el.props.id === id)!;
    (byId('gt-focus-toggle').props.onClick as () => void)();
    h.render();
    h.runEffects();
    expect(h.tree().props.className).toBe('gantt-board gt-focus-layer');
    expect(byId('gt-focus-toggle').props['aria-pressed']).toBe(true);

    const jump = createHookHarness(PeriodJump, {
      scale: 'month',
      start: '2026-12-01',
      label: '2026 年 12 月',
      dataMonths: ['2026-12'],
      onJump: () => undefined,
    });
    jump.runEffects();
    const jumpEls = () =>
      collectElements(
        PeriodJumpView(jump.tree().props as unknown as PeriodJumpViewProps),
      );
    const jumpById = (id: string) => jumpEls().find((el) => el.props.id === id)!;
    (jumpById('gt-month').props.onClick as () => void)();
    jump.render();
    jump.runEffects();
    expect(jumpById('gt-month').props['aria-expanded']).toBe(true);
    expect(jumpById('gt-panel').props.hidden).toBe(false);
    expect(win.docListeners.get('keydown') ?? []).toHaveLength(1);

    win.fireEscape();
    jump.render();
    jump.runEffects();
    expect(jumpById('gt-month').props['aria-expanded']).toBe(false);
    expect(jumpById('gt-panel').props.hidden).toBe(true);
    expect(win.docListeners.get('keydown') ?? []).toHaveLength(0);
    h.render();
    expect(h.tree().props.className).toBe('gantt-board gt-focus-layer');
    expect(byId('gt-focus-toggle').props['aria-pressed']).toBe(true);

    win.fireEscape();
    h.render();
    h.runEffects();
    expect(h.tree().props.className).toBe('gantt-board');
    expect(byId('gt-focus-toggle').props['aria-pressed']).toBe(false);
  });
});
