import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getProject, patchNode } from '../api/client';
import type { AuthUser, ProjectDetail, ProjectNode } from '../api/types';
import ProjectDetailPage, {
  AutoStrip,
  NODE_PLAN_LABEL,
  NODE_SAVED_TOAST,
  NODE_STATUSES,
  NodeEditDialog,
  ProjectStoppedFields,
  NodeTable,
  TOAST_MS,
  activePhaseFilter,
  applyNodeStatus,
  buildDraftPatch,
  buildNodePatch,
  buildProjectPatch,
  changedProjectFields,
  draftDiffers,
  draftFromProject,
  editableProjectFields,
  filterOnlyMineGroups,
  MEMBER_PROJECT_FIELDS,
  filterNodeGroups,
  formatLogTime,
  friendlyDetailError,
  fromDateInputValue,
  groupNodesByPhase,
  isNodeOverdue,
  isValidIsoDate,
  needsStopConfirm,
  nodeEditFormFromNode,
  nodeProgressDisplay,
  nodeProgressInputValue,
  nodeSaveErrorMessage,
  normalizeOwnerInput,
  shanghaiToday,
  submitNodeEdit,
  toDateInputValue,
  togglePhaseFilter,
} from './ProjectDetailPage';
import type { NodeEditForm, PhaseFilterState } from './ProjectDetailPage';
import type { ProjectRow } from '../api/types';
import { OWNER_ROLES } from '../api/types';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, patchNode: vi.fn(), getProject: vi.fn() };
});

const mockedPatchNode = vi.mocked(patchNode);
const mockedGetProject = vi.mocked(getProject);

beforeEach(() => {
  mockedPatchNode.mockReset();
  mockedGetProject.mockReset();
});

function projectRow(overrides: Partial<ProjectRow> = {}): ProjectRow {
  return {
    id: 1,
    project_no: 'P-0001',
    name: '假项目',
    model: 'M-1',
    status: '进行中',
    owner: '张三',
    owner_role: '产品经理',
    owner_account_id: null,
    plan_start_date: '2026-12-01',
    plan_finish_date: '2026-12-31',
    actual_finish_date: null,
    risk_note: '',
    next_follow_up: null,
    current_stage: 'EVT',
    progress_pct: 10,
    lagging_nodes: 1,
    node_count: 0,
    phase_progress: {
      立项: { completed: 3, applicable: 3 },
      EVT: { completed: 1, applicable: 17 },
      DVT: { completed: 0, applicable: 8 },
    },
    is_lagging: false,
    is_overdue: false,
    is_due_soon: false,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function node(nodeNo: number, phase: ProjectNode['phase'], ownerName = '张三'): ProjectNode {
  return {
    node_no: nodeNo,
    name: `节点${nodeNo}`,
    phase,
    owner_role: '产品经理',
    owner_name: ownerName,
    owner_account_id: null,
    updated_by: null,
    status: '未开始',
    plan_start_date: null,
    plan_date: null,
    actual_date: null,
  };
}

const REAL_NODE_TEMPLATE: [number, string, string, ProjectNode['phase']][] = [
  [1, 'PRD/MRD', '产品经理', '立项'],
  [2, '方案论证', '研发经理', '立项'],
  [3, '项目计划', 'PM', '立项'],
  [4, '设计需求文档', '产品经理', 'EVT'],
  [5, '设计提案', 'ID', 'EVT'],
  [6, '验收报告', '产品经理', 'EVT'],
  [7, '设计图纸', '结构', 'EVT'],
  [8, '设计评审', '结构', 'EVT'],
  [9, '结构手板', '结构', 'EVT'],
  [10, '正式生产资料', '结构', 'EVT'],
  [11, '原理图/layout', '硬件', 'EVT'],
  [12, '设计评审', '研发经理', 'EVT'],
  [13, '硬件样片', '硬件', 'EVT'],
  [14, '正式生产资料', '硬件', 'EVT'],
  [15, '硬件验证程序', '嵌入式', 'EVT'],
  [16, '正式生产资料', '嵌入式', 'EVT'],
  [17, '验收报告', '测试', 'EVT'],
  [18, '交互协议对接', '嵌入式', 'EVT'],
  [19, '联调寄样测试环境', 'PM', 'EVT'],
  [20, '评审/封样/归档', '研发经理', 'EVT'],
  [21, '小批物料采购', 'PM', 'DVT'],
  [22, '试产/报告', '生产总监', 'DVT'],
  [23, '测试验收改善', '研发经理', 'DVT'],
  [24, 'OTA升级固件', '嵌入式', 'DVT'],
  [25, '联调寄样正式环境', 'PM', 'DVT'],
  [26, '测试验收要求', '软件PM', 'DVT'],
  [27, 'SAAS回归测试', '测试', 'DVT'],
  [28, '验收/封样/归档', '研发经理', 'DVT'],
];

function realNodes(): ProjectNode[] {
  return REAL_NODE_TEMPLATE.map(([nodeNo, name, role, phase]) => ({
    ...node(nodeNo, phase),
    name,
    owner_role: role,
  }));
}

function realNode(nodeNo: number): ProjectNode {
  const found = realNodes().find((item) => item.node_no === nodeNo);
  if (!found) throw new Error(`missing fixture node ${nodeNo}`);
  return found;
}

describe('friendlyDetailError', () => {
  it('maps project_stopped / 409 to Chinese', () => {
    expect(friendlyDetailError(new ApiError(409, { detail: 'project_stopped' }))).toBe(
      '项目已终止，不能再修改',
    );
    expect(friendlyDetailError(new ApiError(409, null))).toBe('项目已终止，不能再修改');
  });

  it('recognizes confirm_required and never leaks the code', () => {
    const message = friendlyDetailError(new ApiError(422, { detail: 'confirm_required' }));
    expect(message).toContain('确认');
    expect(message).toBe('请再次确认是否终止项目');
    expect(message).not.toContain('confirm_required');
  });

  it('maps 404, 401 and fallback errors to Chinese', () => {
    expect(friendlyDetailError(new ApiError(404, { detail: 'project_not_found' }))).toBe(
      '项目不存在',
    );
    expect(friendlyDetailError(new ApiError(401, { detail: 'not_authenticated' }))).toBe(
      '登录已失效，请重新登录',
    );
    expect(friendlyDetailError(new ApiError(500, null))).toBe('操作失败，请重试');
    expect(friendlyDetailError(new Error('network down'))).toBe('操作失败，请重试');
  });

  it('surfaces readable 422 validation messages and falls back when untranslatable', () => {
    const readable = friendlyDetailError(
      new ApiError(422, {
        detail: [
          {
            loc: ['body', 'name'],
            msg: 'Value error, 项目名称不能为空',
            type: 'value_error',
          },
        ],
      }),
    );
    expect(readable).toBe('输入有误：项目名称不能为空');

    const untranslated = friendlyDetailError(
      new ApiError(422, {
        detail: [{ loc: ['body', 'plan_finish_date'], msg: 'Input should be a valid date', type: 'date' }],
      }),
    );
    expect(untranslated).toBe('输入有误，请检查');
    expect(untranslated).not.toMatch(/[A-Za-z]/);
  });
});

describe('normalizeOwnerInput', () => {
  it('trims names and turns blank input into empty string', () => {
    expect(normalizeOwnerInput('  张三  ')).toBe('张三');
    expect(normalizeOwnerInput('   ')).toBe('');
    expect(normalizeOwnerInput('')).toBe('');
    expect(normalizeOwnerInput(null)).toBe('');
  });
});

describe('groupNodesByPhase', () => {
  it('groups in 立项/EVT/DVT order with node_no ascending within each group', () => {
    const groups = groupNodesByPhase([
      node(21, 'DVT'),
      node(4, 'EVT'),
      node(1, '立项'),
      node(3, '立项'),
      node(20, 'EVT'),
      node(2, '立项'),
      node(28, 'DVT'),
    ]);
    expect(groups.map((group) => group.phase)).toEqual(['立项', 'EVT', 'DVT']);
    expect(groups[0].nodes.map((n) => n.node_no)).toEqual([1, 2, 3]);
    expect(groups[1].nodes.map((n) => n.node_no)).toEqual([4, 20]);
    expect(groups[2].nodes.map((n) => n.node_no)).toEqual([21, 28]);
  });

  it('returns no groups for empty input', () => {
    expect(groupNodesByPhase([])).toEqual([]);
  });
});

describe('status helpers', () => {
  it('only requires stop confirmation when moving to 停止', () => {
    expect(needsStopConfirm('停止')).toBe(true);
    expect(needsStopConfirm('进行中')).toBe(false);
    expect(needsStopConfirm('已完成')).toBe(false);
    expect(needsStopConfirm('暂停中')).toBe(false);
  });

  it('locks every project field once stopped, keeps 已完成 reopenable', () => {
    const allFields = [
      'name',
      'owner',
      'owner_role',
      'status',
      'plan_start_date',
      'plan_finish_date',
      'actual_finish_date',
      'risk_note',
      'next_follow_up',
    ];
    expect(allFields).toContain('owner_role');
    expect(editableProjectFields('进行中')).toEqual(allFields);
    expect(editableProjectFields('已完成')).toEqual(allFields);
    expect(editableProjectFields('停止')).toEqual([]);
  });
});

describe('date conversion', () => {
  it('converts between API values and date input values', () => {
    expect(toDateInputValue('2026-12-31')).toBe('2026-12-31');
    expect(toDateInputValue(null)).toBe('');
    expect(fromDateInputValue('2026-12-31')).toBe('2026-12-31');
    expect(fromDateInputValue('')).toBeNull();
    expect(fromDateInputValue('   ')).toBeNull();
  });
});

describe('buildProjectPatch', () => {
  it('validates and trims name; rejects blank name', () => {
    expect(buildProjectPatch('name', '  新名称 ')).toEqual({ patch: { name: '新名称' } });
    expect(buildProjectPatch('name', '   ')).toEqual({ error: '名称不能为空' });
  });

  it('defaults and patches owner_role only', () => {
    expect(draftFromProject(projectRow()).owner_role).toBe('产品经理');
    expect(draftFromProject(projectRow({ owner_role: '结构' })).owner_role).toBe('结构');
    const project = projectRow({ owner_role: '结构' });
    expect(buildProjectPatch('owner_role', '测试')).toEqual({ patch: { owner_role: '测试' } });
    const edited = { ...draftFromProject(project), owner_role: '测试' };
    expect(changedProjectFields(project, edited)).toEqual(['owner_role']);
    expect(buildDraftPatch(project, edited)).toEqual({ patch: { owner_role: '测试' } });
  });

  it('submits only the edited field with expected normalization', () => {
    expect(buildProjectPatch('owner', ' 李四 ')).toEqual({ patch: { owner: '李四' } });
    expect(buildProjectPatch('status', '停止')).toEqual({ patch: { status: '停止' } });
    expect(buildProjectPatch('plan_finish_date', '')).toEqual({
      patch: { plan_finish_date: null },
    });
    expect(buildProjectPatch('plan_start_date', '')).toEqual({
      patch: { plan_start_date: null },
    });
    expect(buildProjectPatch('plan_start_date', '2026-12-05')).toEqual({
      patch: { plan_start_date: '2026-12-05' },
    });
    expect(buildProjectPatch('actual_finish_date', '2026-12-30')).toEqual({
      patch: { actual_finish_date: '2026-12-30' },
    });
    expect(buildProjectPatch('next_follow_up', '2027-01-05')).toEqual({
      patch: { next_follow_up: '2027-01-05' },
    });
    expect(buildProjectPatch('risk_note', '')).toEqual({ patch: { risk_note: '' } });
  });
});

describe('draft and save helpers', () => {
  it('detects only changed fields and tolerates formatting differences', () => {
    const project = projectRow();
    const draft = draftFromProject(project);
    expect(draftDiffers(project, draft)).toBe(false);
    expect(changedProjectFields(project, draft)).toEqual([]);

    const edited = { ...draft, owner: ' 李四 ', plan_finish_date: '' };
    expect(draftDiffers(project, edited)).toBe(true);
    expect(changedProjectFields(project, edited)).toEqual(['owner', 'plan_finish_date']);
    expect(buildDraftPatch(project, edited)).toEqual({
      patch: { owner: '李四', plan_finish_date: null },
    });
  });

  it('reports empty draft and validates ISO dates', () => {
    const project = projectRow();
    expect(buildDraftPatch(project, draftFromProject(project))).toEqual({ empty: true });
    expect(isValidIsoDate('2026-12-31')).toBe(true);
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2026/12/31')).toBe(false);
    expect(buildProjectPatch('next_follow_up', '2026-13-01')).toEqual({
      error: '下次跟进格式应为 YYYY-MM-DD',
    });
    expect(buildProjectPatch('plan_finish_date', '2026-02-30')).toEqual({
      error: '计划完成日格式应为 YYYY-MM-DD',
    });
    expect(buildProjectPatch('plan_start_date', '2026-02-30')).toEqual({
      error: '计划开始日格式应为 YYYY-MM-DD',
    });
  });

  it('exposes the design toast duration', () => {
    expect(TOAST_MS).toBe(3200);
  });
});

describe('log time formatting', () => {
  it('converts UTC 14:17 to Asia/Shanghai 22:17 (BUG-05)', () => {
    expect(formatLogTime('2026-12-17T14:17:00.123456Z')).toBe('2026-12-17 22:17');
    expect(formatLogTime('2026-12-17T14:17:00+00:00')).toBe('2026-12-17 22:17');
    expect(formatLogTime('2026-12-17 14:17:00')).toBe('2026-12-17 22:17');
  });

  it('rolls over days and months correctly', () => {
    expect(formatLogTime('2026-12-31T16:30:00Z')).toBe('2027-01-01 00:30');
    expect(formatLogTime('2026-02-28T16:00:00Z')).toBe('2026-03-01 00:00');
  });

  it('returns a dash for empty or invalid input', () => {
    expect(formatLogTime(null)).toBe('—');
    expect(formatLogTime('not-a-date')).toBe('—');
  });

  it('computes today in Asia/Shanghai', () => {
    expect(shanghaiToday(new Date('2026-12-17T15:59:00Z'))).toBe('2026-12-17');
    expect(shanghaiToday(new Date('2026-12-17T16:01:00Z'))).toBe('2026-12-18');
  });
});

describe('node overdue rule', () => {
  it('marks past plan dates as overdue unless completed or not applicable', () => {
    const today = '2026-12-17';
    expect(isNodeOverdue({ ...node(4, 'EVT'), plan_date: '2026-12-16', status: '进行中' }, today)).toBe(true);
    expect(isNodeOverdue({ ...node(4, 'EVT'), plan_date: '2026-12-17', status: '未开始' }, today)).toBe(false);
    expect(isNodeOverdue({ ...node(4, 'EVT'), plan_date: '2026-12-16', status: '已完成' }, today)).toBe(false);
    expect(isNodeOverdue({ ...node(4, 'EVT'), plan_date: '2026-12-16', status: '不适用' }, today)).toBe(false);
    expect(isNodeOverdue({ ...node(4, 'EVT'), plan_date: null, status: '进行中' }, today)).toBe(false);
  });
});

describe('ProjectDetailPage rendering', () => {
  it('renders the loading state with a reachable back button', () => {
    const html = renderToStaticMarkup(
      <ProjectDetailPage projectId={1} onBack={() => undefined} />,
    );
    expect(html).toContain('加载中…');
    expect(html).toContain('返回');
  });
});

describe('stopped project owner role readonly', () => {
  it('shows 姓名 · 岗位 and hides editable role select', () => {
    const html = renderToStaticMarkup(
      <ProjectStoppedFields project={projectRow({ status: '停止', owner: '张三', owner_role: '结构' })} />,
    );
    expect(html).toContain('项目负责人');
    expect(html).toContain('张三 · 结构');
    expect(html).not.toContain('d-owner-role');
    expect(html).toContain('>终止<');
    expect(html).not.toContain('>停止<');
    expect(html).not.toContain('<select');

    const empty = renderToStaticMarkup(
      <ProjectStoppedFields project={projectRow({ status: '停止', owner: '', owner_role: '结构' })} />,
    );
    expect(empty).toContain('<span class="fld-k">项目负责人</span><div class="ro">—</div>');
    const dash = renderToStaticMarkup(
      <ProjectStoppedFields project={projectRow({ status: '停止', owner: '—', owner_role: '结构' })} />,
    );
    expect(dash).toContain('<span class="fld-k">项目负责人</span><div class="ro">—</div>');
  });
});

describe('plan_start_date detail entry', () => {
  it('drafts plan_start_date from project and patches it only when changed', () => {
    const project = projectRow({ plan_start_date: '2026-12-01' });
    expect(draftFromProject(project).plan_start_date).toBe('2026-12-01');
    expect(draftFromProject(projectRow({ plan_start_date: null })).plan_start_date).toBe('');

    const edited = { ...draftFromProject(project), plan_start_date: '2026-12-03' };
    expect(changedProjectFields(project, edited)).toEqual(['plan_start_date']);
    expect(buildDraftPatch(project, edited)).toEqual({
      patch: { plan_start_date: '2026-12-03' },
    });

    const cleared = { ...draftFromProject(project), plan_start_date: '' };
    expect(buildDraftPatch(project, cleared)).toEqual({
      patch: { plan_start_date: null },
    });
  });

  it('renders custom back label while loading (from gantt)', () => {
    const html = renderToStaticMarkup(
      <ProjectDetailPage projectId={7} onBack={() => {}} backLabel="‹ 返回甘特图" />,
    );
    expect(html).toContain('‹ 返回甘特图');
    expect(html).not.toContain('返回项目总表');

    const defaultHtml = renderToStaticMarkup(<ProjectDetailPage projectId={7} onBack={() => {}} />);
    expect(defaultHtml).toContain('‹ 返回项目总表');
  });
});


describe('node edit form and patch', () => {
  const baseForm: NodeEditForm = {
    status: '进行中',
    owner_name: ' 张三 ',
    owner_role: '产品经理',
    owner_account_id: null,
    node_progress: '40',
    plan_start_date: '2026-12-01',
    plan_date: '2026-12-10',
    actual_date: '',
  };

  it('maps node fields to the seven form fields with status progress defaults', () => {
    const full = nodeEditFormFromNode({
      ...node(4, 'EVT', ' 张三 '),
      status: '进行中',
      node_progress: 40,
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-10',
      actual_date: '2026-12-12',
    });
    expect(full).toEqual({
      status: '进行中',
      owner_name: '张三',
      owner_role: '产品经理',
      owner_account_id: null,
      node_progress: '40',
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-10',
      actual_date: '2026-12-12',
    });
    expect(
      nodeEditFormFromNode({ ...node(4, 'EVT'), status: '已完成', node_progress: 20 }).node_progress,
    ).toBe('100');
    expect(
      nodeEditFormFromNode({ ...node(4, 'EVT'), status: '不适用', node_progress: 20 }).node_progress,
    ).toBe('');
    expect(nodeEditFormFromNode(node(4, 'EVT')).owner_name).toBe('张三');
  });

  it('links progress when status changes and keeps editable status editable', () => {
    const done = applyNodeStatus(baseForm, '已完成');
    expect(done.node_progress).toBe('100');
    expect(nodeProgressInputValue(done)).toBe('100');

    const na = applyNodeStatus(baseForm, '不适用');
    expect(na.node_progress).toBe('');
    expect(nodeProgressInputValue(na)).toBe('—');

    const back = applyNodeStatus(done, '进行中');
    expect(back.node_progress).toBe('100');
    expect(nodeProgressInputValue(back)).toBe('100');

    const fromNa = applyNodeStatus(na, '未开始');
    expect(fromNa.node_progress).toBe('');
    expect(nodeProgressInputValue(fromNa)).toBe('');
  });

  it('builds the seven-field patch with normalization and null clearing', () => {
    expect(buildNodePatch(baseForm)).toEqual({
      patch: {
        status: '进行中',
        owner_name: '张三',
        owner_role: '产品经理',
        owner_account_id: null,
        node_progress: 40,
        plan_start_date: '2026-12-01',
        plan_date: '2026-12-10',
        actual_date: null,
      },
    });
    expect(
      buildNodePatch({
        ...baseForm,
        status: '已完成',
        owner_name: '   ',
        owner_role: '产品经理',
        owner_account_id: null,
        node_progress: '15',
        plan_start_date: '',
        plan_date: '',
        actual_date: '2026-12-12',
      }),
    ).toEqual({
      patch: {
        status: '已完成',
        owner_name: '',
        owner_role: '产品经理',
        owner_account_id: null,
        node_progress: 100,
        plan_start_date: null,
        plan_date: null,
        actual_date: '2026-12-12',
      },
    });
    expect(
      buildNodePatch({
        ...baseForm,
        status: '不适用',
        node_progress: '40',
        plan_start_date: '  ',
      }),
    ).toEqual({
      patch: {
        status: '不适用',
        owner_name: '张三',
        owner_role: '产品经理',
        owner_account_id: null,
        node_progress: null,
        plan_start_date: null,
        plan_date: '2026-12-10',
        actual_date: null,
      },
    });
    expect(buildNodePatch({ ...baseForm, node_progress: '' })).toEqual({
      patch: {
        status: '进行中',
        owner_name: '张三',
        owner_role: '产品经理',
        owner_account_id: null,
        node_progress: null,
        plan_start_date: '2026-12-01',
        plan_date: '2026-12-10',
        actual_date: null,
      },
    });
  });

  it('validates date formats and plan completion not earlier than start', () => {
    expect(buildNodePatch({ ...baseForm, plan_start_date: '2026/12/01' })).toEqual({
      error: '计划开始日格式应为 YYYY-MM-DD',
    });
    expect(buildNodePatch({ ...baseForm, plan_date: '2026-02-30' })).toEqual({
      error: '计划完成日格式应为 YYYY-MM-DD',
    });
    expect(buildNodePatch({ ...baseForm, actual_date: '2026-13-01' })).toEqual({
      error: '实际完成日格式应为 YYYY-MM-DD',
    });
    expect(
      buildNodePatch({ ...baseForm, plan_start_date: '2026-12-10', plan_date: '2026-12-09' }),
    ).toEqual({ error: '计划完成日不能早于计划开始日' });
    expect(
      buildNodePatch({ ...baseForm, plan_start_date: '2026-12-10', plan_date: '2026-12-10' }),
    ).toHaveProperty('patch');
  });

  it('rejects non-integer and out-of-range progress', () => {
    for (const raw of ['101', '-1', '1.5', 'abc', '+5', '1e2', '50%', '4 2']) {
      expect(buildNodePatch({ ...baseForm, node_progress: raw })).toEqual({
        error: '进度请填 0–100 整数',
      });
    }
    expect(buildNodePatch({ ...baseForm, node_progress: '0' })).toHaveProperty('patch', {
      status: '进行中',
      owner_name: '张三',
      owner_role: '产品经理',
      owner_account_id: null,
      node_progress: 0,
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-10',
      actual_date: null,
    });
    expect(buildNodePatch({ ...baseForm, node_progress: '100' })).toHaveProperty('patch', {
      status: '进行中',
      owner_name: '张三',
      owner_role: '产品经理',
      owner_account_id: null,
      node_progress: 100,
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-10',
      actual_date: null,
    });
  });

  it('derives node progress display by status and value', () => {
    expect(nodeProgressDisplay({ status: '已完成', node_progress: 40 })).toBe('100%');
    expect(nodeProgressDisplay({ status: '不适用', node_progress: 40 })).toBe('—');
    expect(nodeProgressDisplay({ status: '进行中', node_progress: 0 })).toBe('0%');
    expect(nodeProgressDisplay({ status: '进行中', node_progress: 75 })).toBe('75%');
    expect(nodeProgressDisplay({ status: '进行中', node_progress: null })).toBe('—');
    expect(nodeProgressDisplay({ status: '未开始' })).toBe('—');
    expect(NODE_SAVED_TOAST).toBe('已保存');
  });

  it('maps server errors to readable save messages', () => {
    expect(
      nodeSaveErrorMessage(new ApiError(422, { detail: '计划完成日不能早于计划开始日' })),
    ).toBe('计划完成日不能早于计划开始日');
    expect(nodeSaveErrorMessage(new ApiError(409, { detail: 'project_stopped' }))).toBe(
      '项目已终止，不能再修改',
    );
    expect(nodeSaveErrorMessage(new ApiError(404, { detail: 'project_not_found' }))).toBe(
      '项目不存在',
    );
    expect(nodeSaveErrorMessage(new ApiError(401, { detail: 'not_authenticated' }))).toBe(
      '登录已失效，请重新登录',
    );
    expect(nodeSaveErrorMessage(new ApiError(500, null))).toBe('保存失败，请检查填写内容');
    expect(nodeSaveErrorMessage(new Error('network down'))).toBe('保存失败，请检查填写内容');
  });
});

describe('submitNodeEdit', () => {
  const validForm: NodeEditForm = {
    status: '进行中',
    owner_name: ' 张三 ',
    owner_role: '产品经理',
    owner_account_id: null,
    node_progress: '40',
    plan_start_date: '2026-12-01',
    plan_date: '2026-12-10',
    actual_date: '',
  };

  function detailWith(nodeOverrides: Partial<ProjectNode> = {}): ProjectDetail {
    return {
      project: projectRow({ progress_pct: 55, lagging_nodes: 1, current_stage: 'EVT' }),
      nodes: [{ ...node(4, 'EVT'), node_progress: 40, ...nodeOverrides }],
      status_logs: [],
    };
  }

  it('does not request when local validation fails', async () => {
    const result = await submitNodeEdit(1, 4, { ...validForm, plan_date: '2026-11-30' });
    expect(result).toEqual({ ok: false, error: '计划完成日不能早于计划开始日' });
    expect(mockedPatchNode).not.toHaveBeenCalled();
    expect(mockedGetProject).not.toHaveBeenCalled();
  });

  it('patches seven fields then refetches the project detail', async () => {
    const fresh = detailWith({ node_progress: 60, plan_date: '2026-12-10' });
    mockedPatchNode.mockResolvedValue({ ...node(4, 'EVT'), node_progress: 60 });
    mockedGetProject.mockResolvedValue(fresh);

    const result = await submitNodeEdit(7, 4, validForm);

    expect(mockedPatchNode).toHaveBeenCalledWith(7, 4, {
      status: '进行中',
      owner_name: '张三',
      owner_role: '产品经理',
      owner_account_id: null,
      node_progress: 40,
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-10',
      actual_date: null,
    });
    expect(mockedGetProject).toHaveBeenCalledWith(7);
    expect(result).toEqual({ ok: true, detail: fresh });
    if (result.ok) {
      expect(result.detail.nodes[0].node_progress).toBe(60);
      expect(result.detail.project.progress_pct).toBe(55);
    }
  });

  it('keeps modal open with the server error when PATCH fails', async () => {
    mockedPatchNode.mockRejectedValue(
      new ApiError(422, { detail: '计划完成日不能早于计划开始日' }),
    );
    const result = await submitNodeEdit(7, 4, validForm);
    expect(result).toEqual({ ok: false, error: '计划完成日不能早于计划开始日' });
    expect(mockedGetProject).not.toHaveBeenCalled();

    mockedPatchNode.mockRejectedValue(new ApiError(409, { detail: 'project_stopped' }));
    expect(await submitNodeEdit(7, 4, validForm)).toEqual({
      ok: false,
      error: '项目已终止，不能再修改',
    });

    mockedPatchNode.mockRejectedValue(new Error('network down'));
    expect(await submitNodeEdit(7, 4, validForm)).toEqual({
      ok: false,
      error: '保存失败，请检查填写内容',
    });
  });
});

type TreeEl = { type: unknown; props: Record<string, any> };

function dialogHtml(overrides: Partial<Parameters<typeof NodeEditDialog>[0]> = {}): string {
  const node = overrides.node ?? realNode(4);
  return renderToStaticMarkup(
    <NodeEditDialog
      node={node}
      form={{
        status: '进行中',
        owner_name: '张三',
        owner_role: node.owner_role,
        owner_account_id: null,
        node_progress: '40',
        plan_start_date: '2026-12-01',
        plan_date: '2026-12-10',
        actual_date: '',
      }}
      error={null}
      saving={false}
      onChange={() => undefined}
      onCancel={() => undefined}
      onSave={() => undefined}
      {...overrides}
    />,
  );
}

describe('NodeEditDialog', () => {
  it('renders title, seven initial fields, options order and buttons', () => {
    const html = dialogHtml({
      form: {
        status: '进行中',
        owner_name: '张三',
        owner_role: '产品经理',
        owner_account_id: null,
        node_progress: '40',
        plan_start_date: '2026-12-01',
        plan_date: '2026-12-10',
        actual_date: '2026-12-12',
      },
    });
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('class="overlay"');
    expect(html).toContain('dialog node-edit-dialog dialog-centered');
    expect(html).toContain('id="node-edit-title">编辑节点</h2>');
    for (const label of [
      '状态',
      '负责人账号',
      '节点负责人',
      '岗位',
      '节点进度%',
      NODE_PLAN_LABEL,
      '计划完成日',
      '实际完成日',
    ]) {
      expect(html).toContain(`>${label}</label>`);
    }
    expect(html.match(/<label /g)?.length).toBe(8);
    expect(html).toContain('id="n-edit-owner"');
    expect(html).toContain('value="张三"');
    expect(html).toContain('id="n-edit-progress"');
    expect(html).toContain('value="40"');
    expect(html).toContain('id="n-edit-plan-start"');
    expect(html).toContain('value="2026-12-01"');
    expect(html).toContain('id="n-edit-plan"');
    expect(html).toContain('value="2026-12-10"');
    expect(html).toContain('id="n-edit-actual"');
    expect(html).toContain('value="2026-12-12"');
    const order = ['未开始', '进行中', '已完成', '不适用'].map(
      (value) => html.indexOf(`value="${value}"`),
    );
    expect(order.every((index) => index > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain('>取消</button>');
    expect(html).toContain('>保存</button>');
    expect(html).not.toContain('保存中…');
  });

  it('renders 10 owner role options, defaults to current node role and updates identity live', () => {
    const html12 = dialogHtml({ node: realNode(12) });
    expect(html12).toMatch(/<select[^>]*id="n-edit-role"/);
    for (const role of OWNER_ROLES) {
      expect(html12).toContain(`<option value="${role}"`);
    }
    expect(html12).toMatch(/<option value="研发经理" selected="">研发经理<\/option>/);
    const changed = dialogHtml({
      node: realNode(12),
      form: {
        status: '进行中',
        owner_name: '张三',
        owner_role: '测试',
        owner_account_id: null,
        node_progress: '40',
        plan_start_date: '2026-12-01',
        plan_date: '2026-12-10',
        actual_date: '',
      },
    });
    expect(changed).toContain('<p class="node-edit-identity">#12 设计评审 · EVT · 测试</p>');
    expect(changed).not.toContain('#12 设计评审 · EVT · 研发经理');
    expect(changed).toMatch(/<option value="测试" selected="">测试<\/option>/);
    const emptyRole = dialogHtml({
      node: realNode(12),
      form: {
        status: '进行中',
        owner_name: '张三',
        owner_role: '',
        owner_account_id: null,
        node_progress: '40',
        plan_start_date: '2026-12-01',
        plan_date: '2026-12-10',
        actual_date: '',
      },
    });
    expect(emptyRole).toContain('<p class="node-edit-identity">#12 设计评审 · EVT · 产品经理</p>');
  });

  it('links progress input UI to status', () => {
    const done = dialogHtml({
      form: {
        status: '已完成',
        owner_name: '',
        owner_role: '产品经理',
        owner_account_id: null,
        node_progress: '40',
        plan_start_date: '',
        plan_date: '',
        actual_date: '',
      },
    });
    expect(done).toMatch(/id="n-edit-progress"[^>]*disabled=""[^>]*value="100"/);
    expect(done).not.toContain('计划完成日格式');

    const na = dialogHtml({
      form: {
        status: '不适用',
        owner_name: '',
        owner_role: '产品经理',
        owner_account_id: null,
        node_progress: '',
        plan_start_date: '',
        plan_date: '',
        actual_date: '',
      },
    });
    expect(na).toMatch(/id="n-edit-progress"[^>]*disabled=""[^>]*value="—"/);

    const active = dialogHtml();
    expect(active).toContain('value="40"');
    expect(active).not.toMatch(/id="n-edit-progress"[^>]*disabled=""/);
  });

  it('applies status linkage when the select changes', () => {
    const onChange = vi.fn();
    const form: NodeEditForm = {
      status: '进行中',
      owner_name: '张三',
      owner_role: '产品经理',
      owner_account_id: null,
      node_progress: '40',
      plan_start_date: '',
      plan_date: '',
      actual_date: '',
    };
    const root = NodeEditDialog({
      node: realNode(4),
      form,
      error: null,
      saving: false,
      onChange,
      onCancel: () => undefined,
      onSave: () => undefined,
    }) as unknown as TreeEl;
    const dialog = root.props.children as TreeEl;
    const body = (dialog.props.children as TreeEl[])[1];
    const grid = (body.props.children as TreeEl[])[1];
    const firstFld = (grid.props.children as TreeEl[])[0];
    const select = (firstFld.props.children as TreeEl[])[1];
    select.props.onChange({ target: { value: '已完成' } });
    expect(onChange).toHaveBeenCalledWith({ ...form, status: '已完成', node_progress: '100' });
    select.props.onChange({ target: { value: '不适用' } });
    expect(onChange).toHaveBeenLastCalledWith({ ...form, status: '不适用', node_progress: '' });
  });

  it('cancels via cancel, close, overlay and Escape unless saving', () => {
    const onCancel = vi.fn();
    const makeEl = (saving: boolean) =>
      NodeEditDialog({
        node: realNode(4),
        form: {
          status: '进行中',
          owner_name: '',
          owner_role: '产品经理',
          owner_account_id: null,
          node_progress: '',
          plan_start_date: '',
          plan_date: '',
          actual_date: '',
        },
        error: null,
        saving,
        onChange: () => undefined,
        onCancel,
        onSave: () => undefined,
      }) as unknown as TreeEl;

    const root = makeEl(false);
    const preventDefault = vi.fn();
    root.props.onKeyDown({ key: 'Escape', preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
    root.props.onKeyDown({ key: 'Enter', preventDefault });
    expect(onCancel).toHaveBeenCalledTimes(1);
    root.props.onMouseDown({ target: root, currentTarget: root });
    expect(onCancel).toHaveBeenCalledTimes(2);
    root.props.onMouseDown({ target: {}, currentTarget: root });
    expect(onCancel).toHaveBeenCalledTimes(2);

    const dialog = root.props.children as TreeEl;
    const footer = (dialog.props.children as TreeEl[])[2];
    const [cancelBtn, saveBtn] = footer.props.children as TreeEl[];
    cancelBtn.props.onClick();
    saveBtn.props.onClick();
    expect(onCancel).toHaveBeenCalledTimes(3);

    onCancel.mockClear();
    const savingRoot = makeEl(true);
    expect(savingRoot.props.onKeyDown({ key: 'Escape', preventDefault })).toBeUndefined();
    expect(savingRoot.props.onMouseDown({ target: savingRoot, currentTarget: savingRoot })).toBeUndefined();
    expect(onCancel).not.toHaveBeenCalled();
    const savingHtml = dialogHtml({ saving: true });
    expect(savingHtml).toContain('保存中…');
    expect(savingHtml.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(7);
  });

  it('renders validation and server errors inside the dialog', () => {
    const html = dialogHtml({ error: '进度请填 0–100 整数' });
    expect(html).toContain('<p class="form-err node-edit-err" role="alert">进度请填 0–100 整数</p>');
    const server = dialogHtml({ error: '计划完成日不能早于计划开始日' });
    expect(server).toContain('role="alert">计划完成日不能早于计划开始日</p>');
  });

  it('shows the edited node identity line using real template fields', () => {
    const html12 = dialogHtml({ node: realNode(12) });
    expect(html12).toContain('<p class="node-edit-identity">#12 设计评审 · EVT · 研发经理</p>');
    expect(html12.match(/#12 设计评审 · EVT · 研发经理/g)?.length).toBe(1);
    expect(html12.indexOf('#12 设计评审 · EVT · 研发经理')).toBeGreaterThan(
      html12.indexOf('id="node-edit-title">编辑节点</h2>'),
    );
    expect(html12.indexOf('#12 设计评审 · EVT · 研发经理')).toBeLessThan(
      html12.indexOf('id="n-edit-status"'),
    );

    const html8 = dialogHtml({ node: realNode(8) });
    expect(html8).toContain('<p class="node-edit-identity">#8 设计评审 · EVT · 结构</p>');
    expect(html8).not.toContain('#12 设计评审 · EVT · 研发经理');
    expect(html8).not.toContain('#8 设计评审 · EVT · 研发经理');
  });

  it('starts save only from the save button when not saving', () => {
    const onSave = vi.fn();
    const root = NodeEditDialog({
      node: realNode(4),
      form: {
        status: '进行中',
        owner_name: '',
        owner_role: '产品经理',
        owner_account_id: null,
        node_progress: '',
        plan_start_date: '',
        plan_date: '',
        actual_date: '',
      },
      error: null,
      saving: false,
      onChange: () => undefined,
      onCancel: () => undefined,
      onSave,
    }) as unknown as TreeEl;
    const dialog = root.props.children as TreeEl;
    const footer = (dialog.props.children as TreeEl[])[2];
    const [, saveBtn] = footer.props.children as TreeEl[];
    saveBtn.props.onClick();
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});

const tablePhaseProgress = {
  立项: { completed: 0, applicable: 0 },
  EVT: { completed: 0, applicable: 17 },
  DVT: { completed: 0, applicable: 8 },
};

function tableProps(
  overrides: Partial<Parameters<typeof NodeTable>[0]> = {},
): Parameters<typeof NodeTable>[0] {
  return {
    groups: groupNodesByPhase([node(4, 'EVT')]),
    phaseProgress: tablePhaseProgress,
    stopped: false,
    today: '2026-12-17',
    onEdit: () => undefined,
    ...overrides,
  };
}

function tableRows(
  onEdit: (node: ProjectNode) => void,
  stopped = false,
  groups?: Parameters<typeof NodeTable>[0]['groups'],
): TreeEl[] {
  const root = NodeTable(tableProps({ onEdit, stopped, ...(groups ? { groups } : {}) })) as unknown as TreeEl;
  const section = (root.props.children as TreeEl[])[0];
  const wrap = (section.props.children as TreeEl[]).find(
    (child) => child.props.className === 'node-table-wrap',
  )!;
  const table = wrap.props.children as TreeEl;
  const tbody = (table.props.children as TreeEl[]).find((child) => child.type === 'tbody')!;
  const rows = tbody.props.children;
  return (Array.isArray(rows) ? rows : [rows]) as TreeEl[];
}

describe('NodeTable', () => {
  it('renders nine read-only columns and only 编辑 operation buttons', () => {
    const html = renderToStaticMarkup(<NodeTable {...tableProps()} />);
    expect(NODE_PLAN_LABEL).toBe('计划开始日');
    expect(html.match(/<th>/g)?.length).toBe(9);
    const headers = ['序号', '节点名称', '节点负责人', '节点进度%', '状态', NODE_PLAN_LABEL, '计划完成日', '实际完成日', '操作'];
    const positions = headers.map((label) => html.indexOf(`<th>${label}</th>`));
    expect(positions.every((index) => index > -1)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<select');
    expect(html.match(/<button/g)?.length).toBe(1);
    expect(html).toContain('>编辑</button>');
    expect(html).toContain('class="node-table-wrap"');
    expect(html).toContain('node-row is-clickable');
  });

  it('opens the edit dialog on row click or 编辑 click without bubbling', () => {
    const onEdit = vi.fn();
    const [row] = tableRows(onEdit);
    expect(row.props.className).toBe('node-row is-clickable');
    row.props.onClick();
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ node_no: 4 }));

    onEdit.mockClear();
    const cells = row.props.children as TreeEl[];
    const button = cells[8].props.children as TreeEl;
    const stopPropagation = vi.fn();
    button.props.onClick({ stopPropagation });
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ node_no: 4 }));
  });

  it('keeps stopped project rows non-clickable and 编辑 disabled', () => {
    const onEdit = vi.fn();
    const html = renderToStaticMarkup(<NodeTable {...tableProps({ stopped: true })} />);
    expect(html).toContain('class="node-row"');
    expect(html).not.toContain('is-clickable');
    expect(html).toContain('disabled=""');
    expect(html).toContain('>编辑</button>');

    const [row] = tableRows(onEdit, true);
    expect(row.props.className).toBe('node-row');
    expect(row.props.onClick).toBeUndefined();
    const cells = row.props.children as TreeEl[];
    const button = cells[8].props.children as TreeEl;
    expect(button.props.disabled).toBe(true);
    expect(button.props.onClick).toBeUndefined();
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('keeps completed and not-applicable nodes openable on active projects', () => {
    const completed = { ...node(4, 'EVT'), status: '已完成' as const, node_progress: 20 };
    const na = { ...node(5, 'EVT'), status: '不适用' as const, node_progress: 20 };
    const onEdit = vi.fn();
    const root = NodeTable(
      tableProps({ groups: groupNodesByPhase([completed, na]), onEdit }),
    ) as unknown as TreeEl;
    const section = (root.props.children as TreeEl[])[0];
    const wrap = (section.props.children as TreeEl[]).find(
      (child) => child.props.className === 'node-table-wrap',
    )!;
    const table = wrap.props.children as TreeEl;
    const tbody = (table.props.children as TreeEl[]).find((child) => child.type === 'tbody')!;
    const rows = tbody.props.children as TreeEl[];
    rows[0].props.onClick();
    rows[1].props.onClick();
    expect(onEdit).toHaveBeenCalledTimes(2);
    expect(onEdit).toHaveBeenNthCalledWith(1, expect.objectContaining({ status: '已完成' }));
    expect(onEdit).toHaveBeenNthCalledWith(2, expect.objectContaining({ status: '不适用' }));

    const html = renderToStaticMarkup(
      <NodeTable {...tableProps({ groups: groupNodesByPhase([completed, na]) })} />,
    );
    expect(html).toContain('>100%</span>');
    expect(html).toContain('class="muted">—</span>');
    expect(html.match(/is-clickable/g)?.length).toBe(2);
  });
});

describe('AutoStrip', () => {
  const noop = () => undefined;

  it('labels current stage as 最早未完成 and shows 结项 when all done', () => {
    const html = renderToStaticMarkup(
      <AutoStrip project={projectRow()} phaseFilter={null} onTogglePhase={noop} />,
    );
    expect(html).toContain('<span class="auto-k">当前阶段（最早未完成）</span>');
    expect(html).toContain('<span class="auto-v">EVT</span>');
    expect(html.match(/aria-pressed="false"/g)?.length).toBe(3);
    expect(html).toContain('3／3');
    expect(html).toContain('1／17');
    expect(html).toContain('0／8');

    const doneHtml = renderToStaticMarkup(
      <AutoStrip
        project={projectRow({ current_stage: '全部阶段完成' })}
        phaseFilter={null}
        onTogglePhase={noop}
      />,
    );
    expect(doneHtml).toContain('<span class="auto-v">结项</span>');
    expect(doneHtml).not.toContain('全部阶段完成');
  });

  it('renders three clickable phase buttons with aria-pressed and toggles on click', () => {
    const onTogglePhase = vi.fn();
    const root = AutoStrip({
      project: projectRow(),
      phaseFilter: 'EVT',
      onTogglePhase,
    }) as unknown as TreeEl;
    const segs = (root.props.children as TreeEl[])[4];
    const buttons = segs.props.children as TreeEl[];
    expect(buttons).toHaveLength(3);
    expect(
      buttons.every(
        (button) => button.type === 'button' && button.props.type === 'button',
      ),
    ).toBe(true);
    expect(buttons.map((button) => button.props['aria-pressed'])).toEqual([false, true, false]);
    for (const button of buttons) button.props.onClick();
    expect(onTogglePhase.mock.calls).toEqual([['立项'], ['EVT'], ['DVT']]);
  });
});

describe('auto-strip phase filter', () => {
  const ids = (groups: { nodes: ProjectNode[] }[]) =>
    groups.flatMap((group) => group.nodes.map((item) => item.node_no));

  it('filters node detail to 立项 (3) / EVT (17) / DVT (8), then restores all 28', () => {
    const allGroups = groupNodesByPhase(realNodes());
    expect(allGroups.map((group) => [group.phase, group.nodes.length])).toEqual([
      ['立项', 3],
      ['EVT', 17],
      ['DVT', 8],
    ]);

    let state: PhaseFilterState = null;
    expect(filterNodeGroups(allGroups, activePhaseFilter(state, 1))).toHaveLength(3);
    expect(ids(filterNodeGroups(allGroups, activePhaseFilter(state, 1)))).toHaveLength(28);

    state = togglePhaseFilter(state, 1, '立项');
    const liGroups = filterNodeGroups(allGroups, activePhaseFilter(state, 1));
    expect(liGroups.map((group) => group.phase)).toEqual(['立项']);
    expect(ids(liGroups)).toEqual([1, 2, 3]);
    const liHtml = renderToStaticMarkup(<NodeTable {...tableProps({ groups: liGroups })} />);
    expect(liHtml).toContain('aria-label="立项节点明细"');
    expect(liHtml).not.toContain('aria-label="EVT节点明细"');
    expect(liHtml).not.toContain('aria-label="DVT节点明细"');
    expect(liHtml.match(/class="node-row is-clickable"/g)?.length).toBe(3);

    state = togglePhaseFilter(state, 1, '立项');
    expect(state).toBeNull();
    const restored = filterNodeGroups(allGroups, activePhaseFilter(state, 1));
    expect(restored).toHaveLength(3);
    expect(ids(restored)).toHaveLength(28);

    state = togglePhaseFilter(state, 1, 'EVT');
    const evtGroups = filterNodeGroups(allGroups, activePhaseFilter(state, 1));
    expect(evtGroups.map((group) => group.phase)).toEqual(['EVT']);
    expect(evtGroups[0].nodes).toHaveLength(17);
    const evtHtml = renderToStaticMarkup(<NodeTable {...tableProps({ groups: evtGroups })} />);
    expect(evtHtml).toContain('aria-label="EVT节点明细"');
    expect(evtHtml).not.toContain('aria-label="立项节点明细"');
    expect(evtHtml).not.toContain('aria-label="DVT节点明细"');
  });

  it('keeps full auto-strip counts while filtered and resets on project switch', () => {
    const state = togglePhaseFilter(null, 1, 'EVT');
    const html = renderToStaticMarkup(
      <AutoStrip
        project={projectRow()}
        phaseFilter={activePhaseFilter(state, 1)}
        onTogglePhase={() => undefined}
      />,
    );
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
    expect(html.match(/aria-pressed="false"/g)?.length).toBe(2);
    expect(html).toContain('3／3');
    expect(html).toContain('1／17');
    expect(html).toContain('0／8');

    expect(activePhaseFilter(state, 2)).toBeNull();
    const switched = togglePhaseFilter(state, 2, 'DVT');
    expect(activePhaseFilter(switched, 2)).toBe('DVT');
    expect(
      filterNodeGroups(groupNodesByPhase(realNodes()), activePhaseFilter(state, 2)),
    ).toHaveLength(3);
  });

  it('opens the clicked node after filtering and shows its own identity', () => {
    const evtGroups = filterNodeGroups(groupNodesByPhase(realNodes()), 'EVT');
    const onEdit = vi.fn();
    const rows = tableRows(onEdit, false, evtGroups);
    expect(rows).toHaveLength(17);

    rows[8].props.onClick();
    expect(onEdit).toHaveBeenLastCalledWith(realNode(12));
    const html12 = dialogHtml({ node: onEdit.mock.calls[0][0] });
    expect(html12).toContain('<p class="node-edit-identity">#12 设计评审 · EVT · 研发经理</p>');

    const cells = rows[4].props.children as TreeEl[];
    const editBtn = cells[8].props.children as TreeEl;
    editBtn.props.onClick({ stopPropagation: vi.fn() });
    expect(onEdit).toHaveBeenLastCalledWith(realNode(8));
    const html8 = dialogHtml({ node: onEdit.mock.calls[1][0] });
    expect(html8).toContain('<p class="node-edit-identity">#8 设计评审 · EVT · 结构</p>');
  });
});


const memberUser: AuthUser = {
  id: 2,
  username: 'alice',
  display_name: '爱丽丝',
  job_role: '产品经理',
  role: 'member',
  must_change_password: false,
  onboarding_completed: true,
};

describe('owner account payloads', () => {
  it('submits owner_account_id plus snapshot when selecting an account', () => {
    const project = projectRow({ owner: '爱丽丝', owner_role: '产品经理', owner_account_id: null });
    const draft = {
      ...draftFromProject(project),
      owner_account_id: 2,
      owner: '爱丽丝',
      owner_role: '产品经理',
    };
    expect(buildDraftPatch(project, draft)).toEqual({
      patch: { owner_account_id: 2, owner: '爱丽丝', owner_role: '产品经理' },
    });
  });

  it('submits nullable owner_account_id and manual text/role when switching to manual', () => {
    const project = projectRow({ owner: '爱丽丝', owner_role: '产品经理', owner_account_id: 2 });
    const draft = {
      ...draftFromProject(project),
      owner_account_id: null,
      owner: '外部人员',
      owner_role: '测试',
    };
    expect(buildDraftPatch(project, draft)).toEqual({
      patch: { owner: '外部人员', owner_role: '测试', owner_account_id: null },
    });
  });

  it('filters member project patches to allowed fields and excludes owner changes', () => {
    const project = projectRow({ owner: '外部人员', owner_role: '产品经理', owner_account_id: null });
    const draft = {
      ...draftFromProject(project),
      name: '改名',
      risk_note: '新风险',
      plan_start_date: '2026-12-05',
      owner_account_id: 2,
      owner: '爱丽丝',
      owner_role: '测试',
    };
    expect(
      buildDraftPatch(project, draft, {
        allowedFields: MEMBER_PROJECT_FIELDS,
        allowOwnerAccount: false,
      }),
    ).toEqual({
      patch: { risk_note: '新风险', plan_start_date: '2026-12-05' },
    });
  });

  it('member node patch omits owner fields while admin patch includes snapshot', () => {
    const form: NodeEditForm = {
      status: '进行中',
      owner_name: '爱丽丝',
      owner_role: '测试',
      owner_account_id: 2,
      node_progress: '55',
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-10',
      actual_date: '2026-12-08',
    };
    expect(buildNodePatch(form, { member: true })).toEqual({
      patch: {
        status: '进行中',
        node_progress: 55,
        plan_start_date: '2026-12-01',
        plan_date: '2026-12-10',
        actual_date: '2026-12-08',
      },
    });
    expect(buildNodePatch(form)).toEqual({
      patch: {
        status: '进行中',
        node_progress: 55,
        plan_start_date: '2026-12-01',
        plan_date: '2026-12-10',
        actual_date: '2026-12-08',
        owner_name: '爱丽丝',
        owner_role: '测试',
        owner_account_id: 2,
      },
    });
  });
});

describe('filterOnlyMineGroups', () => {
  it('keeps only nodes owned by the current account and drops empty phases', () => {
    const mine = { ...node(4, 'EVT'), owner_account_id: 2 };
    const other = { ...node(5, 'EVT'), owner_account_id: 3 };
    const li = { ...node(1, '立项'), owner_account_id: 2 };
    const groups = groupNodesByPhase([mine, other, li]);
    expect(filterOnlyMineGroups(groups, 2)).toEqual([
      { phase: '立项', nodes: [li] },
      { phase: 'EVT', nodes: [mine] },
    ]);
    expect(filterOnlyMineGroups(groups, 99)).toEqual([]);
    expect(filterOnlyMineGroups(groups, null)).toEqual([]);
  });
});

describe('member node editing UI', () => {
  it('member dialog disables owner account, owner text and role fields', () => {
    const html = dialogHtml({
      node: realNode(4),
      user: memberUser,
      accounts: [
        {
          id: 2,
          username: 'alice',
          display_name: '爱丽丝',
          job_role: '产品经理',
          role: 'member',
          is_active: true,
          must_change_password: false,
          last_login_at: null,
        },
      ],
    });
    expect(html).not.toContain('n-edit-owner-account');
    expect(html).toMatch(/id="n-edit-owner"[^>]*disabled=""/);
    expect(html).toMatch(/id="n-edit-role"[^>]*disabled=""/);
    expect(html).toContain('<option value="进行中" selected="">进行中</option>');
    expect(html).not.toMatch(/id="n-edit-status"[^>]*disabled=""/);
  });

  it('admin dialog renders owner account select from active accounts', () => {
    const html = dialogHtml({
      user: { ...memberUser, id: 1, role: 'admin' },
      accounts: [
        {
          id: 2,
          username: 'alice',
          display_name: '爱丽丝',
          job_role: '产品经理',
          role: 'member',
          is_active: true,
          must_change_password: false,
          last_login_at: null,
        },
      ],
    });
    expect(html).toContain('n-edit-owner-account');
    expect(html).toContain('爱丽丝 · 产品经理');
    expect(html).toContain('手填其他人员');
  });

  it('NodeTable disables edit for nodes not owned by the member', () => {
    const own = { ...node(4, 'EVT'), owner_account_id: 2 };
    const other = { ...node(5, 'EVT'), owner_account_id: 3 };
    const onEdit = vi.fn();
    const root = NodeTable(
      tableProps({
        groups: groupNodesByPhase([own, other]),
        onEdit,
        canEditNode: (n) => n.owner_account_id === 2,
      }),
    ) as unknown as TreeEl;
    const section = (root.props.children as TreeEl[])[0];
    const wrap = (section.props.children as TreeEl[]).find(
      (child) => child.props.className === 'node-table-wrap',
    )!;
    const table = wrap.props.children as TreeEl;
    const tbody = (table.props.children as TreeEl[]).find((child) => child.type === 'tbody')!;
    const rows = tbody.props.children as TreeEl[];
    expect(rows[0].props.className).toBe('node-row is-clickable');
    expect(rows[1].props.className).toBe('node-row');
    expect(rows[1].props.onClick).toBeUndefined();
    const otherButton = (rows[1].props.children as TreeEl[])[8].props.children as TreeEl;
    expect(otherButton.props.disabled).toBe(true);
    expect(otherButton.props.onClick).toBeUndefined();
    rows[0].props.onClick();
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ node_no: 4 }));
  });
});
