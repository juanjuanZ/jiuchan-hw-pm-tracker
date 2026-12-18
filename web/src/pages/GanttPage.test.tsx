import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import type { ProjectNode, ProjectRow } from '../api/types';
import GanttPage, {
  GanttBar,
  GanttBoard,
  GanttDateCell,
  GanttRows,
  ganttErrorMessage,
} from './GanttPage';
import {
  GT_LW,
  GANTT_STAGES,
  clearGanttUi,
  ganttUiReducer,
  formatNodeProgress,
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
  shiftGanttRange,
  toGanttProject,
  todayShanghai,
  visibleGanttGroups,
  visibleGanttProjects,
} from './gantt/logic';
import type { GanttNode, GanttProject } from './gantt/logic';

function makeProject(overrides: Partial<GanttProject> = {}): GanttProject {
  return {
    id: 1,
    code: 'P-001',
    name: '项目A',
    status: '进行中',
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
    owner: '',
    status: '未开始',
    plan: '',
    actual: '',
    pstart: '',
    nodeProgress: null,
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
    plan_start_date: null,
    plan_finish_date: '2026-12-20',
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
    status: '未开始',
    plan_start_date: null,
    plan_date: null,
    actual_date: null,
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
  it('月视图：当月 1 日到月末，日刻度 30', () => {
    const v = gtView('month', '2026-12');
    expect(v.label).toBe('2026年12月');
    expect(v.start).toBe('2026-12-01');
    expect(v.clipStart).toBe('2026-12-01');
    expect(v.clipEnd).toBe('2026-12-31');
    expect(v.px).toBe(30);
    expect(v.span).toBe(31);
    expect(v.gw).toBe(31 * 30);
    expect(v.days).toBe(31);
  });

  it('季视图：三个月网格，按周一为首/尾补齐，周刻度 7', () => {
    const v = gtView('quarter', '2026-12');
    expect(v.label).toBe('2026年Q4');
    expect(v.q).toBe(4);
    expect(v.sm).toBe(10);
    expect(v.first).toBe('2026-10-01');
    expect(v.last).toBe('2026-12-31');
    expect(v.start).toBe('2026-09-28');
    expect(v.clipStart).toBe('2026-10-01');
    expect(v.clipEnd).toBe('2026-12-31');
    expect(v.px).toBe(7);
    expect(v.span).toBe(98);
    expect(v.weeks).toBe(14);
    expect(v.gw).toBe(98 * 7);
  });

  it('年视图：1/1 到 12/31，总宽 720', () => {
    const v = gtView('year', '2026-12');
    expect(v.label).toBe('2026年');
    expect(v.start).toBe('2026-01-01');
    expect(v.clipStart).toBe('2026-01-01');
    expect(v.clipEnd).toBe('2026-12-31');
    expect(v.span).toBe(365);
    expect(v.total).toBe(365);
    expect(v.gw).toBe(720);
    expect(v.px).toBeCloseTo(720 / 365);
  });
});

describe('shiftGanttRange', () => {
  it('按月/季/年步进并正确跨年', () => {
    expect(shiftGanttRange('2026-12', 'month', 1)).toBe('2027-01');
    expect(shiftGanttRange('2026-01', 'month', -1)).toBe('2025-12');
    expect(shiftGanttRange('2026-11', 'quarter', 1)).toBe('2027-02');
    expect(shiftGanttRange('2026-01', 'quarter', -1)).toBe('2025-10');
    expect(shiftGanttRange('2026-12', 'year', 1)).toBe('2027-12');
    expect(shiftGanttRange('2026-06', 'year', -1)).toBe('2025-06');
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
  const V = gtView('month', '2026-12');

  it('无开始日只在计划完成日画菱形；无 plan 不画；均有画条', () => {
    const mark = gtPlacement('', '2026-12-20', '2026-12-20', V);
    expect(mark).toEqual({ kind: 'mark', left: 577 });
    expect(gtPlacement('', '', '', V)).toBeNull();
    const bar = gtPlacement('2026-12-05', '2026-12-10', '2026-12-10', V, 50);
    expect(bar).toMatchObject({ kind: 'bar', left: 121, width: 178, contL: false, contR: false });
    expect(bar?.kind === 'bar' ? bar.fillPct : null).toBe(49);
  });

  it('s>e 或范围外返回 null；超范围两端截断并带延续标记', () => {
    expect(gtRange('2026-12-10', '2026-12-05', V)).toBeNull();
    expect(gtRange('2026-10-01', '2026-11-30', V)).toBeNull();
    const left = gtPlacement('2026-11-20', '2026-12-10', '', V);
    expect(left).toMatchObject({ kind: 'bar', left: 1, width: 298, contL: true, contR: false });
    const right = gtPlacement('2026-12-20', '2027-01-10', '', V);
    expect(right).toMatchObject({ kind: 'bar', contL: false, contR: true });
    const html = renderToStaticMarkup(
      <GanttBar placement={left} cls="gt-pbar is-run" />,
    );
    expect(html).toContain('gt-cont-l');
    expect(html).toContain('◂');
    const htmlR = renderToStaticMarkup(
      <GanttBar placement={right} cls="gt-pbar is-run" />,
    );
    expect(htmlR).toContain('gt-cont-r');
    expect(htmlR).toContain('▸');
  });

  it('节点超期 is-late 红灯、状态类与进度填充', () => {
    expect(nodeBarClass(makeNode({ status: '已完成' }), true)).toBe('gt-nbar is-done');
    expect(nodeBarClass(makeNode({ status: '进行中' }), true)).toBe('gt-nbar is-late');
    expect(nodeBarClass(makeNode({ status: '进行中' }), false)).toBe('gt-nbar is-run');
    expect(nodeBarClass(makeNode({ status: '未开始' }), false)).toBe('gt-nbar is-idle');

    const lateMark = renderToStaticMarkup(
      <GanttBar
        placement={{ kind: 'mark', left: 10 }}
        cls={nodeBarClass(makeNode({ status: '未开始', plan: '2026-12-01' }), true)}
      />,
    );
    expect(lateMark).toContain('gt-mark');
    expect(lateMark).toContain('gt-lamp');

    const normalMark = renderToStaticMarkup(
      <GanttBar
        placement={{ kind: 'mark', left: 10 }}
        cls={nodeBarClass(makeNode({ status: '未开始', plan: '2026-12-30' }), false)}
      />,
    );
    expect(normalMark).not.toContain('gt-lamp');

    expect(projectBarClass(makeProject({ status: '已完成' }))).toBe('gt-pbar is-done');
    expect(projectBarClass(makeProject({ status: '进行中' }))).toBe('gt-pbar is-run');
    expect(projectBarClass(makeProject({ status: '暂停中' }))).toBe('gt-pbar is-run');
    expect(projectBarClass(makeProject({ status: '后续工作' }))).toBe('gt-pbar is-idle');
    expect(projectBarClass(makeProject({ status: '停止' }))).toBe('gt-pbar is-idle');
    expect(projectBarClass(makeProject({ status: '进行中', lag: 2 }))).toBe(
      'gt-pbar is-run is-alert',
    );

    const filled = renderToStaticMarkup(
      <GanttBar
        placement={gtPlacement('2026-12-05', '2026-12-10', '2026-12-10', V, 50)}
        cls="gt-pbar is-run"
      />,
    );
    expect(filled).toContain('gt-fill');
    const noFill = renderToStaticMarkup(
      <GanttBar
        placement={gtPlacement('2026-12-05', '2026-12-10', '2026-12-10', V, null)}
        cls="gt-pbar is-done"
      />,
    );
    expect(noFill).not.toContain('gt-fill');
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

  it('节点映射：owner 去空白、空值、计划开始日', () => {
    const mapped = toGanttProject(makeRow(), [
      makeRawNode(2, {
        name: '方案论证',
        owner_name: '  李思远  ',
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

  it('有数据时渲染工具条、左表收起按钮、六项统计与项目行', () => {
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
    expect(html).toContain('2026年12月');
    expect(html).toContain('data-scale="month"');
    expect(html).toContain('data-scale="quarter"');
    expect(html).toContain('data-scale="year"');
    expect(html).toContain('id="gt-today"');
    expect(html).toContain('>今天</button>');
    expect(html).toContain('id="gt-ltoggle"');
    expect(html).toContain('aria-label="收起左表"');
    expect(html).toContain('aria-pressed="false"');
    for (const id of ['gs-idle', 'gs-run', 'gs-done', 'gs-total', 'gs-rate', 'gs-late']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('id="gs-idle">1</b>');
    expect(html).toContain('id="gs-run">2</b>');
    expect(html).toContain('id="gs-done">1</b>');
    expect(html).toContain('id="gs-total">4</b>');
    expect(html).toContain('id="gs-rate">25%</b>');
    expect(html).toContain('id="gs-late">50%</b>');
    expect(html).toContain('gt-stat is-red');
    expect(html).toContain('data-code="P-001"');
    expect(html).toContain('aria-label="展开 项目A 节点"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('gt-grid');
    expect(html).not.toContain('is-lhide');
    expect(html).toContain(`width:${GT_LW + 930}px`);
    // 项目B 超期红标，项目A 临期标，项目C 已完成不红
    expect(html).toContain('<span class="date-overdue">2026-12-10</span>');
    expect(html).toContain('<span class="date-soon">2026-12-20</span>');
    expect(html).not.toContain('<span class="date-overdue">2026-12-01</span>');
    // 项目C 无开始日 → 菱形；项目D 范围外且无开始日 → 不画
    expect(html).toContain('gt-mark gt-jump gt-pbar is-done');
    // 月视图今天高亮与今天竖线
    expect(html).toContain('gt-rh-day is-today');
    expect(html).toContain('id="gt-todayline"');
    expect(html).not.toContain('title=');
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
    expect(html).not.toContain('title=');
    expect(html).toContain('data-code="P-001"');
    expect(html).toContain('data-code="P-002"');
    expect(html).toContain('data-code="P-003"');

    const rows = renderToStaticMarkup(
      <GanttRows
        projects={projects}
        open={{ 1: true, 2: true }}
        hideDone={false}
        today={today}
        V={gtView('month', '2026-12')}
        onOpenProject={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(rows).toContain('gt-glabel">立项<span');
    expect(rows).toContain('gt-glabel">EVT<span');
    expect(rows).toContain('gt-glabel">DVT<span');
    expect(rows).toContain('data-seq="4"');
    expect(rows).toContain('data-seq="21"');
    expect(rows).toContain('gt-pbar is-done');
  });

  it('勾选后隐藏已完成项目整行及其节点/条，未完成项目下已完成节点与全完成分组一并隐藏', () => {
    const projects = hideFixture();
    const V = gtView('month', '2026-12');
    const rows = renderToStaticMarkup(
      <GanttRows
        projects={projects}
        open={{ 1: true, 2: true }}
        hideDone
        today={today}
        V={V}
        onOpenProject={() => undefined}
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
    expect(rows).not.toContain('gt-glabel">立项<span');
    expect(rows).not.toContain('gt-glabel">EVT<span');
    expect(rows).toContain('gt-glabel">DVT<span');

    const full = renderToStaticMarkup(
      <GanttRows
        projects={projects}
        open={{ 1: true, 2: true }}
        hideDone={false}
        today={today}
        V={V}
        onOpenProject={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    const count = (html: string, needle: string) => html.split(needle).length - 1;
    expect(count(rows, 'gt-jump')).toBeLessThan(count(full, 'gt-jump'));
  });

  it('过滤逻辑与统计口径：六项统计仍按全量项目计算', () => {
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
    state = ganttUiReducer(state, { type: 'hideDone', checked: true });
    state = ganttUiReducer(state, { type: 'scale', value: 'quarter' });
    state = ganttUiReducer(state, { type: 'shift', delta: 1 });
    state = ganttUiReducer(state, { type: 'today', today });
    state = ganttUiReducer(state, { type: 'left' });
    expect(state.hideDone).toBe(true);
    expect(state.scale).toBe('quarter');
    expect(state.ganttMonth).toBe('2026-12');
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
        V={gtView('month', '2026-12')}
        onOpenProject={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(rows).toContain('没有未完成项目');
    expect(rows).not.toContain('data-code=');
  });
});

describe('左表实际完成日/进度%拆列与节点条进度填充', () => {
  const today = '2026-12-17';
  const V = gtView('month', '2026-12');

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
        onOpenProject={() => undefined}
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
        onOpenProject={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(rows).toContain('>2026-12-16</span>');
    expect(rows).toContain('<span class="gt-c gt-c-pg num">35%</span>');
    expect(rows).toContain('<span class="gt-c gt-c-pg num">—</span>');
    expect(rows).toContain('<span class="gt-c gt-c-pg num">100%</span>');
    expect(rows).toContain('<span class="gt-c gt-c-pg num">50%</span>');
  });

  it('进行中节点有进度时条带 .gt-fill 且宽度按进度；未填或 0 无填充', () => {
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
              nodes: [{ ...n, pstart: '2026-12-15', plan: '2026-12-24' }],
            }),
          ]}
          open={{ 1: true }}
          hideDone={false}
          today={today}
          V={V}
          onOpenProject={() => undefined}
          onToggleProject={() => undefined}
        />,
      );
    const half = renderNodeRow(
      makeNode({ seq: 4, status: '进行中', nodeProgress: 50 }),
    );
    const expected = gtPlacement('2026-12-15', '2026-12-24', '2026-12-24', V, 50);
    const expectedPct = expected?.kind === 'bar' ? expected.fillPct : null;
    expect(half).toContain('gt-nbar is-run');
    expect(half).toContain(`class="gt-fill" style="width:${expectedPct}%"`);

    const empty = renderNodeRow(
      makeNode({ seq: 4, status: '进行中', nodeProgress: null }),
    );
    expect(empty).toContain('gt-nbar is-run');
    expect(empty).not.toContain('gt-fill');

    const zero = renderNodeRow(
      makeNode({ seq: 4, status: '进行中', nodeProgress: 0 }),
    );
    expect(zero).not.toContain('gt-fill');

    const done = renderNodeRow(
      makeNode({ seq: 4, status: '已完成', nodeProgress: 100 }),
    );
    expect(done).toContain('gt-nbar is-done');
    expect(done).not.toContain('gt-fill');
  });
});

describe('甘特返回保留状态', () => {
  afterEach(clearGanttUi);

  const today = '2026-12-18';
  const saved = {
    scale: 'quarter' as const,
    ganttMonth: '2027-03',
    open: { 1: true },
    leftHidden: true,
    hideDone: true,
  };

  it('无快照时等同初次进入默认', () => {
    expect(initialGanttUi(today, null)).toEqual(initGanttUi(today));
  });

  it('有合法快照时恢复 5 个字段，且不改原对象', () => {
    const original = { ...saved, open: { ...saved.open } };
    const restored = initialGanttUi(today, original);
    expect(restored).toEqual(saved);
    expect(restored.ganttMonth).not.toBe(today.slice(0, 7));
    restored.open[1] = false;
    expect(original).toEqual(saved);
  });

  it('坏快照回退默认', () => {
    const fallback = initGanttUi(today);
    expect(initialGanttUi(today, undefined)).toEqual(fallback);
    expect(initialGanttUi(today, { scale: 'quarter' })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, scale: 'week' })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, ganttMonth: 202703 })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, ganttMonth: '2027-3' })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, open: [] })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, open: { 1: 'yes' } })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, leftHidden: 1 })).toEqual(fallback);
    expect(initialGanttUi(today, { ...saved, hideDone: 'true' })).toEqual(fallback);
  });

  it('保存/读取/清空快照', () => {
    expect(loadGanttUi()).toBeNull();
    saveGanttUi(saved);
    const loaded = loadGanttUi();
    expect(loaded).toEqual(saved);
    loaded!.open[1] = false;
    expect(loadGanttUi()!.open[1]).toBe(true);
    clearGanttUi();
    expect(loadGanttUi()).toBeNull();
  });

  it('GanttBoard 重新挂载时恢复尺度、年月、隐藏已完成、左表收起与展开态', () => {
    saveGanttUi(saved);
    const html = renderToStaticMarkup(
      <GanttBoard projects={hideFixture()} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('2027年Q1');
    expect(html).toContain('is-lhide');
    expect(html).toContain('aria-label="展开左表"');
    expect(html).not.toContain('data-code="P-002"');
    expect(html).toContain('aria-label="收起 项目A 节点"');
    expect(html).toContain('aria-expanded="true"');
  });

  it('清空快照后（新会话）保持初次进入默认', () => {
    saveGanttUi(saved);
    clearGanttUi();
    const html = renderToStaticMarkup(
      <GanttBoard projects={hideFixture()} today={today} onOpenProject={() => undefined} />,
    );
    expect(html).toContain('2026年12月');
    expect(html).not.toContain('is-lhide');
    expect(html).toContain('aria-label="收起左表"');
    expect(html).toContain('data-code="P-002"');
    expect(html).toContain('aria-expanded="false"');
  });
});
