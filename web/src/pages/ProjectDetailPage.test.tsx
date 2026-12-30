import { isValidElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getOperationLogs, getProject, patchNode, patchProject } from '../api/client';
import type {
  AuthUser,
  OperationLogItem,
  ProjectDetail,
  ProjectNode,
} from '../api/types';
import ProjectDetailPage, {
  AutoStrip,
  FOCUS_HIGHLIGHT_MS,
  FocusMissingNotice,
  NODE_PLAN_LABEL,
  NODE_SAVED_TOAST,
  NODE_STATUSES,
  NodeEditDialog,
  OperationLogSection,
  ProjectFields,
  ProjectHeadActions,
  ProjectStoppedFields,
  NodeTable,
  activeClosedPhases,
  buildProjectSavePatch,
  canEditProject,
  detailEscapeAction,
  editableFieldsForUser,
  projectDraftFieldErrors,
  projectPatchErrorDisplay,
  projectSavedToast,
  submitProjectPatch,
  toggleClosedPhase,
  expandClosedPhase,
  loadOperationLogsPage,
  nextOperationLogsTick,
  isStaleOpLogsRequest,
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
  filterLaggingGroups,
  filterOnlyMineGroups,
  MEMBER_PROJECT_FIELDS,
  filterNodeGroups,
  formatLogTime,
  friendlyDetailError,
  fromDateInputValue,
  groupNodesByPhase,
  isNodeOverdue,
  isValidIsoDate,
  mergeOperationLogs,
  needsStopConfirm,
  nodeEditEscapeAction,
  nodeEditFormFromNode,
  nodeFormFieldErrors,
  nodeProgressDisplay,
  nodeProgressInputValue,
  nodeSaveErrorMessage,
  normalizeOwnerInput,
  operationFieldLabel,
  operationLogChange,
  operationLogTarget,
  resolveFocusNode,
  shanghaiToday,
  submitNodeEdit,
  toDateInputValue,
  togglePhaseFilter,
} from './ProjectDetailPage';
import type { ClosedPhasesState, NodeEditForm, PhaseFilterState } from './ProjectDetailPage';
import type { ProjectRow } from '../api/types';
import { OWNER_ROLES } from '../api/types';
import Select, { type SelectOption } from '../components/Select';
import { collectElements, createHookHarness, type TestElement } from '../test-utils/hookHarness';
import { nodeDatePairError, nodeProgressCheck } from './ProjectNodeTable';
import ProjectTimeline from './ProjectTimeline';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    patchNode: vi.fn(),
    getProject: vi.fn(),
    patchProject: vi.fn(),
    getOperationLogs: vi.fn(),
  };
});

const mockedPatchNode = vi.mocked(patchNode);
const mockedGetProject = vi.mocked(getProject);
const mockedPatchProject = vi.mocked(patchProject);
const mockedGetOperationLogs = vi.mocked(getOperationLogs);

beforeEach(() => {
  mockedPatchNode.mockReset();
  mockedGetProject.mockReset();
  mockedPatchProject.mockReset();
  mockedGetOperationLogs.mockReset();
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
    actual_start_date: null,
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
    actual_start_date: null,
    actual_date: null,
    material_url: null,
    reviewer_account_id: null,
    reviewer_name: null,
  };
}

const REAL_NODE_TEMPLATE: [number, string, string, ProjectNode['phase']][] = [
  [1, 'PRD/MRD', '产品经理', '立项'],
  [2, '方案论证', '部门经理', '立项'],
  [3, '项目计划', '项目经理', '立项'],
  [4, '设计需求文档', '产品经理', 'EVT'],
  [5, '设计提案', '产品经理', 'EVT'],
  [6, '验收报告', '产品经理', 'EVT'],
  [7, '设计图纸', '结构工程师', 'EVT'],
  [8, '设计评审', '结构工程师', 'EVT'],
  [9, '结构手板', '结构工程师', 'EVT'],
  [10, '正式生产资料', '结构工程师', 'EVT'],
  [11, '原理图/layout', '硬件开发工程师', 'EVT'],
  [12, '设计评审', '部门经理', 'EVT'],
  [13, '硬件样片', '硬件开发工程师', 'EVT'],
  [14, '正式生产资料', '硬件开发工程师', 'EVT'],
  [15, '硬件验证程序', '嵌入式软件工程师', 'EVT'],
  [16, '正式生产资料', '嵌入式软件工程师', 'EVT'],
  [17, '验收报告', '品质主管', 'EVT'],
  [18, '交互协议对接', '嵌入式软件工程师', 'EVT'],
  [19, '联调寄样测试环境', '项目经理', 'EVT'],
  [20, '评审/封样/归档', '部门经理', 'EVT'],
  [21, '小批物料采购', '项目经理', 'DVT'],
  [22, '试产/报告', '生产总监', 'DVT'],
  [23, '测试验收改善', '部门经理', 'DVT'],
  [24, 'OTA升级固件', '嵌入式软件工程师', 'DVT'],
  [25, '联调寄样正式环境', '项目经理', 'DVT'],
  [26, '测试验收要求', '项目经理', 'DVT'],
  [27, 'SAAS回归测试', '品质主管', 'DVT'],
  [28, '验收/封样/归档', '部门经理', 'DVT'],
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
    expect(readable).toBe('项目名称不能为空');

    const untranslated = friendlyDetailError(
      new ApiError(422, {
        detail: [{ loc: ['body', 'plan_finish_date'], msg: 'Input should be a valid date', type: 'date' }],
      }),
    );
    expect(untranslated).toBe('填写内容未通过校验，请按提示修改后重试');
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
    expect(buildProjectPatch('name', '   ')).toEqual({
      error: '项目名称不能为空，请填写项目名称（当前为空）',
    });
  });

  it('defaults and patches owner_role only', () => {
    expect(draftFromProject(projectRow()).owner_role).toBe('产品经理');
    expect(draftFromProject(projectRow({ owner_role: '结构工程师' })).owner_role).toBe('结构工程师');
    const project = projectRow({ owner_role: '结构工程师' });
    expect(buildProjectPatch('owner_role', '品质主管')).toEqual({ patch: { owner_role: '品质主管' } });
    const edited = { ...draftFromProject(project), owner_role: '品质主管' };
    expect(changedProjectFields(project, edited)).toEqual(['owner_role']);
    expect(buildDraftPatch(project, edited)).toEqual({ patch: { owner_role: '品质主管' } });
  });

  it('submits only the edited field with expected normalization', () => {
    expect(buildProjectPatch('owner', ' 李四 ')).toEqual({ patch: { owner: '李四' } });
    expect(buildProjectPatch('status', '停止')).toEqual({ patch: { status: '停止' } });
    expect(buildProjectPatch('plan_finish_date', '')).toEqual({
      error: '计划完成日不能为空',
    });
    expect(buildProjectPatch('plan_start_date', '')).toEqual({
      error: '计划开始日不能为空',
    });
    expect(buildProjectPatch('plan_start_date', '2026-12-05')).toEqual({
      patch: { plan_start_date: '2026-12-05' },
    });
    expect(buildProjectPatch('plan_finish_date', '2026-12-30')).toEqual({
      patch: { plan_finish_date: '2026-12-30' },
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

    const edited = { ...draft, owner: ' 李四 ', plan_finish_date: '2027-01-15' };
    expect(draftDiffers(project, edited)).toBe(true);
    expect(changedProjectFields(project, edited)).toEqual(['owner', 'plan_finish_date']);
    expect(buildDraftPatch(project, edited)).toEqual({
      patch: { owner: '李四', plan_finish_date: '2027-01-15' },
    });
    expect(buildDraftPatch(project, { ...draft, plan_finish_date: '' })).toEqual({
      error: '计划完成日不能为空',
    });
  });

  it('reports empty draft and validates ISO dates', () => {
    const project = projectRow();
    expect(buildDraftPatch(project, draftFromProject(project))).toEqual({ empty: true });
    expect(isValidIsoDate('2026-12-31')).toBe(true);
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2026/12/31')).toBe(false);
    expect(buildProjectPatch('next_follow_up', '2026-13-01')).toEqual({
      error: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-13-01」）',
    });
    expect(buildProjectPatch('plan_finish_date', '2026-02-30')).toEqual({
      error: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-02-30」）',
    });
    expect(buildProjectPatch('plan_start_date', '2026-02-30')).toEqual({
      error: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-02-30」）',
    });
  });

  it('validates plan finish not earlier than start in draft patches', () => {
    const project = projectRow();
    expect(
      buildDraftPatch(project, {
        ...draftFromProject(project),
        plan_finish_date: '2026-11-30',
      }),
    ).toEqual({
      error: '计划完成日不能早于计划开始日（当前：开始 2026-12-01、完成 2026-11-30）',
    });
    expect(
      buildDraftPatch(project, {
        ...draftFromProject(project),
        plan_start_date: '2027-01-01',
      }),
    ).toEqual({
      error: '计划完成日不能早于计划开始日（当前：开始 2027-01-01、完成 2026-12-31）',
    });
    expect(
      buildDraftPatch(project, {
        ...draftFromProject(project),
        plan_finish_date: '2026-12-01',
      }),
    ).toEqual({ patch: { plan_finish_date: '2026-12-01' } });
    expect(
      buildDraftPatch(project, {
        ...draftFromProject(project),
        plan_start_date: '',
      }),
    ).toEqual({ error: '计划开始日不能为空' });
  });

  it('exposes the design toast duration', () => {
    expect(TOAST_MS).toBe(2600);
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
      <ProjectStoppedFields project={projectRow({ status: '停止', owner: '张三', owner_role: '结构工程师' })} />,
    );
    expect(html).toContain('项目负责人');
    expect(html).toContain('张三 · 结构工程师');
    expect(html).not.toContain('d-owner-role');
    expect(html).toContain('>终止<');
    expect(html).not.toContain('>停止<');
    expect(html).toContain('<span class="fld-k">实际开始日</span><div class="ro">—</div>');
    expect(html).toContain('<span class="fld-k">实际完成日</span><div class="ro">—</div>');
    expect(html).not.toContain('<select');
    expect(html).toContain('class="fld span-full"');
    expect(html).not.toContain('span2');
    expect(html).not.toContain('span3');

    const empty = renderToStaticMarkup(
      <ProjectStoppedFields project={projectRow({ status: '停止', owner: '', owner_role: '结构工程师' })} />,
    );
    expect(empty).toContain('<span class="fld-k">项目负责人</span><div class="ro">—</div>');
    const dash = renderToStaticMarkup(
      <ProjectStoppedFields project={projectRow({ status: '停止', owner: '—', owner_role: '结构工程师' })} />,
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
      error: '计划开始日不能为空',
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
    actual_start_date: '',
    actual_date: '',
    material_url: '',
    reviewer_name: '',
    reviewer_account_id: null,
  };

  it('maps node fields to the seven form fields with status progress defaults', () => {
    const full = nodeEditFormFromNode({
      ...node(4, 'EVT', ' 张三 '),
      status: '进行中',
      node_progress: 40,
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-10',
      actual_start_date: null,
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
      actual_start_date: '',
      actual_date: '2026-12-12',
      material_url: '',
      reviewer_name: '',
      reviewer_account_id: null,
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

    const backIdle = applyNodeStatus(done, '未开始');
    expect(backIdle.node_progress).toBe('0');
    expect(nodeProgressInputValue(backIdle)).toBe('0');

    const doneAgain = applyNodeStatus(done, '已完成');
    expect(doneAgain.node_progress).toBe('100');

    const fromNa = applyNodeStatus(na, '未开始');
    expect(fromNa.node_progress).toBe('0');
    expect(nodeProgressInputValue(fromNa)).toBe('0');
  });

  it('leaves completed progress at 100 and still submits 100 for 已完成', () => {
    const idle: NodeEditForm = { ...baseForm, status: '未开始', node_progress: '' };
    const idleDone = applyNodeStatus(idle, '已完成');
    expect(buildNodePatch(idleDone).patch?.node_progress).toBe(100);
    expect(applyNodeStatus(idleDone, '进行中').node_progress).toBe('100');

    const done = applyNodeStatus(baseForm, '已完成');
    const back = applyNodeStatus(done, '进行中');
    expect(back.node_progress).toBe('100');
    expect(buildNodePatch({ ...back, status: '已完成' }).patch?.node_progress).toBe(100);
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
        actual_start_date: null,
        actual_date: null,
        material_url: null,
        reviewer_name: null,
        reviewer_account_id: null,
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
        actual_start_date: '',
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
        actual_start_date: null,
        actual_date: '2026-12-12',
        material_url: null,
        reviewer_name: null,
        reviewer_account_id: null,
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
        actual_start_date: null,
        actual_date: null,
        material_url: null,
        reviewer_name: null,
        reviewer_account_id: null,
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
        actual_start_date: null,
        actual_date: null,
        material_url: null,
        reviewer_name: null,
        reviewer_account_id: null,
      },
    });
  });

  it('validates shared date pairs, formats and keeps valid partial dates', () => {
    expect(buildNodePatch({ ...baseForm, plan_start_date: '2026/12/01' })).toEqual({
      error: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026/12/01」）',
    });
    expect(buildNodePatch({ ...baseForm, plan_date: '2026-02-30' })).toEqual({
      error: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-02-30」）',
    });
    expect(buildNodePatch({ ...baseForm, actual_date: '2026-13-01' })).toEqual({
      error: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-13-01」）',
    });
    expect(buildNodePatch({ ...baseForm, actual_start_date: '2026/12/03' })).toEqual({
      error: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026/12/03」）',
    });
    expect(
      buildNodePatch({ ...baseForm, actual_start_date: '2026-12-12', actual_date: '2026-12-10' }),
    ).toEqual({
      error: '实际开始日不能晚于实际完成日：请改到 2026-12-10 或之前（当前输入 2026-12-12）',
    });
    expect(
      buildNodePatch({ ...baseForm, actual_start_date: '2026-12-02', actual_date: '2026-12-02' }),
    ).toHaveProperty('patch');
    expect(
      buildNodePatch({ ...baseForm, plan_start_date: '2026-12-10', plan_date: '2026-12-09' }),
    ).toEqual({
      error: '计划完成日不能早于计划开始日：请改到 2026-12-10 或之后（当前输入 2026-12-09）',
    });
    expect(
      buildNodePatch({ ...baseForm, plan_start_date: '2026-12-01', actual_date: '2026-11-30' }),
    ).toEqual({
      error: '实际完成日不能早于计划开始日：请改到 2026-12-01 或之后（当前输入 2026-11-30）',
    });
    expect(
      buildNodePatch({ ...baseForm, plan_start_date: '2026-12-20', plan_date: '2026-12-18' }),
    ).toEqual({
      error: '计划完成日不能早于计划开始日：请改到 2026-12-20 或之后（当前输入 2026-12-18）',
    });
    expect(
      buildNodePatch({ ...baseForm, plan_start_date: '2026-12-10', plan_date: '2026-12-10' }),
    ).toHaveProperty('patch');
    expect(
      buildNodePatch({ ...baseForm, plan_date: '', actual_date: '' }),
    ).toHaveProperty('patch');
    expect(
      buildNodePatch({ ...baseForm, plan_start_date: '', plan_date: '', actual_date: '2026-12-12' }),
    ).toHaveProperty('patch');
    expect(
      buildNodePatch({ ...baseForm, plan_start_date: '', actual_date: '2026-12-12' }),
    ).toHaveProperty('patch');
  });

  it('rejects non-integer and out-of-range progress with shared copy', () => {
    for (const raw of ['-1', '1.5', 'abc', '+5', '1e2', '50%', '4 2']) {
      expect(buildNodePatch({ ...baseForm, node_progress: raw })).toEqual({
        error: `节点进度须为 0–100 的整数：请填写 0 到 100 之间的整数，如 60（当前输入 ${raw}）`,
      });
    }
    expect(buildNodePatch({ ...baseForm, node_progress: '101' })).toEqual({
      error: '节点进度须在 0–100 之间：请填写 0 到 100 的整数（当前输入 101）',
    });
    expect(buildNodePatch({ ...baseForm, node_progress: '6.5' }).error).toBe(
      nodeProgressCheck('6.5').error,
    );
    expect(buildNodePatch({ ...baseForm, node_progress: '0' })).toHaveProperty('patch', {
      status: '进行中',
      owner_name: '张三',
      owner_role: '产品经理',
      owner_account_id: null,
      node_progress: 0,
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-10',
      actual_start_date: null,
      actual_date: null,
      material_url: null,
      reviewer_name: null,
      reviewer_account_id: null,
    });
    expect(buildNodePatch({ ...baseForm, node_progress: '100' })).toHaveProperty('patch', {
      status: '进行中',
      owner_name: '张三',
      owner_role: '产品经理',
      owner_account_id: null,
      node_progress: 100,
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-10',
      actual_start_date: null,
      actual_date: null,
      material_url: null,
      reviewer_name: null,
      reviewer_account_id: null,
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

  it('maps server errors to readable save messages with current input', () => {
    expect(
      nodeSaveErrorMessage(
        new ApiError(422, {
          detail: '实际开始日 2026-12-01 不能早于项目实际开始日 2026-12-05',
        }),
      ),
    ).toBe('保存失败：实际开始日 2026-12-01 不能早于项目实际开始日 2026-12-05，请重试（当前输入 空）');
    expect(
      nodeSaveErrorMessage(
        new ApiError(422, {
          detail: '实际完成日 2026-12-31 不能晚于项目实际完成日 2026-12-20',
        }),
      ),
    ).toBe('保存失败：实际完成日 2026-12-31 不能晚于项目实际完成日 2026-12-20，请重试（当前输入 空）');
    expect(
      nodeSaveErrorMessage(new ApiError(422, { detail: '计划完成日不能早于计划开始日' })),
    ).toBe('保存失败：计划完成日不能早于计划开始日，请重试（当前输入 空）');
    expect(
      nodeSaveErrorMessage(new ApiError(422, { detail: '计划完成日不能早于计划开始日' }), '进度 60'),
    ).toBe('保存失败：计划完成日不能早于计划开始日，请重试（当前输入 进度 60）');
    expect(nodeSaveErrorMessage(new ApiError(409, { detail: 'project_stopped' }))).toBe(
      '保存失败：项目已终止，不能再修改，请重试（当前输入 空）',
    );
    expect(nodeSaveErrorMessage(new ApiError(404, { detail: 'project_not_found' }))).toBe(
      '保存失败：项目不存在，请重试（当前输入 空）',
    );
    expect(nodeSaveErrorMessage(new ApiError(401, { detail: 'not_authenticated' }))).toBe(
      '保存失败：登录已失效，请重新登录，请重试（当前输入 空）',
    );
    expect(nodeSaveErrorMessage(new ApiError(500, null))).toBe(
      '保存失败：操作失败，请重试（当前输入 空）',
    );
    expect(nodeSaveErrorMessage(new Error('network down'))).toBe(
      '保存失败：操作失败，请重试（当前输入 空）',
    );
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
    actual_start_date: '',
    actual_date: '',
    material_url: '',
    reviewer_name: '',
    reviewer_account_id: null,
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
    expect(result).toEqual({
      ok: false,
      error: '计划完成日不能早于计划开始日：请改到 2026-12-01 或之后（当前输入 2026-11-30）',
    });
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
      actual_start_date: null,
      actual_date: null,
      material_url: null,
      reviewer_name: null,
      reviewer_account_id: null,
    });
    expect(mockedGetProject).toHaveBeenCalledWith(7);
    expect(result).toEqual({ ok: true, detail: fresh });
    if (result.ok) {
      expect(result.detail.nodes[0].node_progress).toBe(60);
      expect(result.detail.project.progress_pct).toBe(55);
    }
  });

  it('keeps modal open with the formatted server error when PATCH fails', async () => {
    mockedPatchNode.mockRejectedValue(
      new ApiError(422, { detail: '计划完成日不能早于计划开始日' }),
    );
    const result = await submitNodeEdit(7, 4, validForm);
    expect(result).toEqual({
      ok: false,
      error: '保存失败：计划完成日不能早于计划开始日，请重试（当前输入 空）',
    });
    expect(mockedGetProject).not.toHaveBeenCalled();

    expect(await submitNodeEdit(7, 4, validForm, { currentInput: '进度 60' })).toEqual({
      ok: false,
      error: '保存失败：计划完成日不能早于计划开始日，请重试（当前输入 进度 60）',
    });

    mockedPatchNode.mockRejectedValue(new ApiError(409, { detail: 'project_stopped' }));
    expect(await submitNodeEdit(7, 4, validForm)).toEqual({
      ok: false,
      error: '保存失败：项目已终止，不能再修改，请重试（当前输入 空）',
    });

    mockedPatchNode.mockRejectedValue(new Error('network down'));
    expect(await submitNodeEdit(7, 4, validForm)).toEqual({
      ok: false,
      error: '保存失败：操作失败，请重试（当前输入 空）',
    });
  });

  it('keeps server auto-filled actual_date returned by refetch after dialog save', async () => {
    const fresh = detailWith({ status: '已完成', node_progress: 100, actual_date: '2026-12-22' });
    mockedPatchNode.mockResolvedValue({
      ...node(4, 'EVT'),
      status: '已完成',
      node_progress: 100,
      actual_date: '2026-12-22',
    });
    mockedGetProject.mockResolvedValue(fresh);

    const result = await submitNodeEdit(7, 4, {
      ...validForm,
      status: '已完成',
      node_progress: '100',
      actual_start_date: '',
      actual_date: '',
    });

    expect(mockedPatchNode).toHaveBeenCalledWith(
      7,
      4,
      expect.objectContaining({ status: '已完成', actual_start_date: null, actual_date: null }),
    );
    expect(result).toEqual({ ok: true, detail: fresh });
    if (result.ok) {
      expect(result.detail.nodes[0].actual_date).toBe('2026-12-22');
    }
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
        actual_start_date: '',
        actual_date: '',
        material_url: '',
        reviewer_name: '',
        reviewer_account_id: null,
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

function dialogRoleOptions(
  overrides: Partial<Parameters<typeof NodeEditDialog>[0]> = {},
): SelectOption[] {
  const node = overrides.node ?? realNode(4);
  const tree = createHookHarness(NodeEditDialog, {
    node,
    form: {
      status: '进行中',
      owner_name: '张三',
      owner_role: node.owner_role,
      owner_account_id: null,
      node_progress: '40',
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-10',
      actual_start_date: '',
      actual_date: '',
      material_url: '',
      reviewer_name: '',
      reviewer_account_id: null,
    },
    error: null,
    saving: false,
    user: memberUser,
    onChange: () => undefined,
    onCancel: () => undefined,
    onSave: () => undefined,
    ...overrides,
  }).tree();
  const select = collectElements(tree).find((el) => el.type === Select && el.props.id === 'n-role');
  if (!select) throw new Error('node role select not found');
  return select.props.options as SelectOption[];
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
        actual_start_date: '',
        actual_date: '2026-12-12',
        material_url: '',
        reviewer_name: '',
        reviewer_account_id: null,
      },
    });
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('class="overlay"');
    expect(html).toContain('dialog node-edit-dialog dialog-centered');
    expect(html).toContain('id="node-edit-title">编辑节点</h2>');
    for (const [id, label] of [
      ['n-status-btn', '状态'],
      ['n-edit-owner-account', '节点负责人'],
      ['n-role-btn', '岗位'],
      ['n-edit-reviewer-account', '审核人'],
      ['n-edit-material', '输出资料链接'],
      ['n-edit-attachments', '输出资料附件'],
      ['n-edit-progress', '节点进度%'],
      ['n-edit-plan-start', NODE_PLAN_LABEL],
      ['n-edit-plan', '计划完成日'],
      ['n-edit-actual-start', '实际开始日期'],
      ['n-edit-actual', '实际完成日'],
    ]) {
      expect(html).toContain(
        `<label class="field-label" for="${id}">${label}<span class="opt">选填</span></label>`,
      );
    }
    expect(html.match(/<label class="field-label"/g)?.length).toBe(11);
    expect(html.match(/class="date-range-field"/g)?.length).toBe(2);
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
    expect(html).toContain('id="n-status"');
    expect(html).toMatch(/id="n-status"[^>]*value="进行中"/);
    expect(html).toContain('id="n-status-btn"');
    expect(html).toContain('aria-controls="n-status-list"');
    expect(NODE_STATUSES).toEqual(['未开始', '进行中', '已完成', '不适用']);
    expect(html).toContain('>取消</button>');
    expect(html).toContain('>保存修改</button>');
    expect(html).not.toContain('保存中…');
  });

  it('renders 15 owner role options, defaults to current node role and updates identity live', () => {
    const html12 = dialogHtml({ node: realNode(12) });
    expect(OWNER_ROLES).toHaveLength(15);
    expect(dialogRoleOptions({ node: realNode(12) }).map((o) => o.value)).toEqual([...OWNER_ROLES]);
    expect(dialogRoleOptions({ node: realNode(12) }).every((o) => o.label === o.value)).toBe(true);
    expect(html12).toContain('id="n-role-btn"');
    expect(html12).toContain('aria-controls="n-role-list"');
    expect(html12).toMatch(/id="n-role"[^>]*value="部门经理"/);
    expect(html12).toContain('<span class="sel-txt">部门经理</span>');
    const changed = dialogHtml({
      node: realNode(12),
      form: {
        status: '进行中',
        owner_name: '张三',
        owner_role: '品质主管',
        owner_account_id: null,
        node_progress: '40',
        plan_start_date: '2026-12-01',
        plan_date: '2026-12-10',
        actual_start_date: '',
        actual_date: '',
        material_url: '',
        reviewer_name: '',
        reviewer_account_id: null,
      },
    });
    expect(changed).toContain('<p class="node-edit-identity">#12 设计评审 · EVT · 品质主管</p>');
    expect(changed).not.toContain('#12 设计评审 · EVT · 部门经理');
    expect(changed).toMatch(/id="n-role"[^>]*value="品质主管"/);
    expect(changed).toContain('<span class="sel-txt">品质主管</span>');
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
        actual_start_date: '',
        actual_date: '',
        material_url: '',
        reviewer_name: '',
        reviewer_account_id: null,
      },
    });
    expect(emptyRole).toContain('<p class="node-edit-identity">#12 设计评审 · EVT · 产品经理</p>');
  });

  it('shows strict 15 role options and keeps an old residual role out of options', () => {
    const expected = [
      '产品经理', '产品总监', '项目经理', '项目经理助理', '交付经理',
      '部门经理', '结构工程师', '硬件开发工程师', '嵌入式软件工程师', '嵌入式开发工程师', 'PCB工程师',
      '生产总监', '生产经理', '品质主管', '仓库主管',
    ];
    expect(OWNER_ROLES).toEqual(expected);
    expect(dialogRoleOptions({ form: { status: '进行中', owner_name: '张三', owner_role: '结构', owner_account_id: null, node_progress: '40', plan_start_date: '2026-12-01', plan_date: '2026-12-10', actual_start_date: '', actual_date: '', material_url: '', reviewer_name: '', reviewer_account_id: null } }).map((o) => o.value)).toEqual(expected);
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
        actual_start_date: '',
        actual_date: '',
        material_url: '',
        reviewer_name: '',
        reviewer_account_id: null,
      },
    });
    expect(done).toMatch(/id="n-edit-progress"[^>]*disabled=""[^>]*value="100"/);
    expect(done).not.toContain('计划完成日格式');
    expect(done).toContain(
      '<p class="field-hint">改为『已完成』会将节点进度设为 100%；改为『未开始』设为 0，改为『不适用』清空进度</p>',
    );

    const na = dialogHtml({
      form: {
        status: '不适用',
        owner_name: '',
        owner_role: '产品经理',
        owner_account_id: null,
        node_progress: '',
        plan_start_date: '',
        plan_date: '',
        actual_start_date: '',
        actual_date: '',
        material_url: '',
        reviewer_name: '',
        reviewer_account_id: null,
      },
    });
    expect(na).toMatch(/id="n-edit-progress"[^>]*disabled=""[^>]*value="—"/);
    expect(na).not.toContain('改为『已完成』');

    const active = dialogHtml();
    expect(active).toContain('value="40"');
    expect(active).not.toMatch(/id="n-edit-progress"[^>]*disabled=""/);
    expect(active).not.toContain('改为『已完成』');

    const backToActive = dialogHtml({
      form: applyNodeStatus(
        {
          status: '进行中',
          owner_name: '张三',
          owner_role: '产品经理',
          owner_account_id: null,
          node_progress: '40',
          plan_start_date: '',
          plan_date: '',
          actual_start_date: '',
          actual_date: '',
          material_url: '',
          reviewer_name: '',
          reviewer_account_id: null,
        },
        '已完成',
      ),
    });
    expect(backToActive).toContain('改为『已完成』');
    expect(
      dialogHtml({
        form: applyNodeStatus(
          applyNodeStatus(
            {
              status: '进行中',
              owner_name: '张三',
              owner_role: '产品经理',
              owner_account_id: null,
              node_progress: '40',
              plan_start_date: '',
              plan_date: '',
              actual_start_date: '',
              actual_date: '',
              material_url: '',
              reviewer_name: '',
              reviewer_account_id: null,
            },
            '已完成',
          ),
          '进行中',
        ),
      }),
    ).not.toContain('改为『已完成』');
  });

  it('applies status linkage when the select changes', () => {
    const form: NodeEditForm = {
      status: '进行中',
      owner_name: '张三',
      owner_role: '产品经理',
      owner_account_id: null,
      node_progress: '40',
      plan_start_date: '',
      plan_date: '',
      actual_start_date: '',
      actual_date: '',
      material_url: '',
      reviewer_name: '',
      reviewer_account_id: null,
    };
    expect(applyNodeStatus(form, '已完成')).toEqual({
      ...form,
      status: '已完成',
      node_progress: '100',
    });
    const done = applyNodeStatus(form, '已完成');
    expect(applyNodeStatus(done, '进行中')).toEqual({
      ...form,
      status: '进行中',
      node_progress: '100',
    });
    expect(applyNodeStatus(done, '未开始')).toEqual({
      ...form,
      status: '未开始',
      node_progress: '0',
    });
    expect(applyNodeStatus(form, '不适用')).toEqual({
      ...form,
      status: '不适用',
      node_progress: '',
    });
    expect(applyNodeStatus(applyNodeStatus(form, '不适用'), '进行中')).toEqual({
      ...form,
      status: '进行中',
      node_progress: '0',
    });
  });

  it('cancels via cancel, close, overlay and Escape unless saving', () => {
    const html = dialogHtml();
    expect(html).toContain('>取消</button>');
    expect(html).toContain('aria-label="关闭编辑节点弹窗"');
    expect(nodeEditEscapeAction(false)).toBe('close');
    expect(nodeEditEscapeAction(true)).toBe('none');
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
    expect(html12).toContain('<p class="node-edit-identity">#12 设计评审 · EVT · 部门经理</p>');
    expect(html12.match(/#12 设计评审 · EVT · 部门经理/g)?.length).toBe(1);
    expect(html12.indexOf('#12 设计评审 · EVT · 部门经理')).toBeGreaterThan(
      html12.indexOf('id="node-edit-title">编辑节点</h2>'),
    );
    expect(html12.indexOf('#12 设计评审 · EVT · 部门经理')).toBeLessThan(
      html12.indexOf('id="n-status-btn"'),
    );

    const html8 = dialogHtml({ node: realNode(8) });
    expect(html8).toContain('<p class="node-edit-identity">#8 设计评审 · EVT · 结构工程师</p>');
    expect(html8).not.toContain('#12 设计评审 · EVT · 部门经理');
    expect(html8).not.toContain('#8 设计评审 · EVT · 部门经理');
  });

  it('validates node fields before saving from the save button', () => {
    const invalid: NodeEditForm = {
      status: '进行中',
      owner_name: '',
      owner_role: '产品经理',
      owner_account_id: null,
      node_progress: '150',
      plan_start_date: '2026-12-20',
      plan_date: '2026-12-18',
      actual_start_date: '',
      actual_date: '2026/12/01',
      material_url: '',
      reviewer_name: '',
      reviewer_account_id: null,
    };
    expect(nodeFormFieldErrors(invalid)).toEqual({
      node_progress: '节点进度须在 0–100 之间：请填写 0 到 100 的整数（当前输入 150）',
      plan_start_date: '计划开始日不能晚于计划完成日：请改到 2026-12-18 或之前（当前输入 2026-12-20）',
      plan_date: '计划完成日不能早于计划开始日：请改到 2026-12-20 或之后（当前输入 2026-12-18）',
      actual_date: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026/12/01」）',
    });
    const actualBeforeStart: NodeEditForm = {
      ...invalid,
      node_progress: '40',
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-10',
      actual_start_date: '',
      actual_date: '2026-11-30',
    };
    expect(nodeFormFieldErrors(actualBeforeStart)).toEqual({
      plan_start_date: '计划开始日不能晚于实际完成日：请改到 2026-11-30 或之前（当前输入 2026-12-01）',
      actual_date: '实际完成日不能早于计划开始日：请改到 2026-12-01 或之后（当前输入 2026-11-30）',
    });
    expect(buildNodePatch(actualBeforeStart)).toEqual({
      error: nodeDatePairError(
        { plan_start_date: '2026-12-01', plan_date: '2026-12-10', actual_start_date: '', actual_date: '2026-11-30' },
        'actualEnd',
        '2026-11-30',
      ),
    });
    expect(buildNodePatch(actualBeforeStart)).toEqual({
      error: '实际完成日不能早于计划开始日：请改到 2026-12-01 或之后（当前输入 2026-11-30）',
    });
    expect(
      buildNodePatch({
        ...actualBeforeStart,
        plan_start_date: '2026-12-01',
        plan_date: '2026-12-10',
        actual_start_date: '',
        actual_date: '',
        node_progress: '1.5',
      }),
    ).toEqual({
      error: '节点进度须为 0–100 的整数：请填写 0 到 100 之间的整数，如 60（当前输入 1.5）',
    });
    expect(nodeFormFieldErrors({ ...actualBeforeStart, plan_start_date: '', actual_date: '' })).toEqual({});
    expect(nodeFormFieldErrors({ ...actualBeforeStart, plan_start_date: '', actual_date: '2026-12-12' })).toEqual({});
    const valid: NodeEditForm = {
      ...invalid,
      node_progress: '40',
      plan_date: '2026-12-20',
      actual_start_date: '',
      actual_date: '',
    };
    expect(nodeFormFieldErrors(valid)).toEqual({});
    expect(dialogHtml({ form: valid })).toContain('>保存修改</button>');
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
  const collapse = (root.props.children as TreeEl[])[0];
  const wrap = collapse.props.children as TreeEl;
  const table = wrap.props.children as TreeEl;
  const tbody = (table.props.children as TreeEl[]).find((child) => child.type === 'tbody')!;
  const rows = tbody.props.children;
  return (Array.isArray(rows) ? rows : [rows]) as TreeEl[];
}

describe('NodeTable', () => {
  it('renders ten read-only columns and only 编辑 operation buttons', () => {
    const html = renderToStaticMarkup(<NodeTable {...tableProps()} />);
    expect(NODE_PLAN_LABEL).toBe('计划开始日');
    expect(html.match(/<th>/g)?.length).toBe(10);
    const headers = ['序号', '节点名称', '节点负责人', '节点进度%', '状态', NODE_PLAN_LABEL, '计划完成日', '实际开始日期', '实际完成日', '操作'];
    const positions = headers.map((label) => html.indexOf(`<th>${label}</th>`));
    expect(positions.every((index) => index > -1)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<select');
    expect(html.match(/<button/g)?.length).toBe(2);
    expect(html).toContain('class="collapse-toggle"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('>编辑</button>');
    expect(html).toContain('class="node-table-wrap"');
    expect(html).toContain('node-row is-clickable');
    expect(html).toContain('<td class="n-owner-cell">张三 · 产品经理</td>');
  });

  it('shows blank node owner role as dash in the owner column', () => {
    const html = renderToStaticMarkup(
      <NodeTable
        {...tableProps({
          groups: groupNodesByPhase([node(4, 'EVT', '张三')]),
        })}
      />,
    );
    expect(html).toContain('n-owner-cell');
    const blank = node(4, 'EVT', '张三');
    blank.owner_role = '';
    const htmlBlank = renderToStaticMarkup(
      <NodeTable {...tableProps({ groups: groupNodesByPhase([blank]) })} />,
    );
    expect(htmlBlank).toContain('<td class="n-owner-cell">张三 · —</td>');
  });

  it('opens the edit dialog on row click or 编辑 click without bubbling', () => {
    const onEdit = vi.fn();
    const [row] = tableRows(onEdit);
    expect(row.props.className).toBe('node-row is-clickable');
    row.props.onClick();
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ node_no: 4 }));

    onEdit.mockClear();
    const cells = row.props.children as TreeEl[];
    const button = cells[9].props.children as TreeEl;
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
    const button = cells[9].props.children as TreeEl;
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
    const collapse = (root.props.children as TreeEl[])[0];
    const wrap = collapse.props.children as TreeEl;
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

  it('shows auto phase start/end dates from shared phase time and — when missing', () => {
    const nodes = [
      { ...realNode(1), plan_start_date: '2026-12-02', plan_date: '2026-12-10' },
      { ...realNode(2), plan_start_date: '2026-12-01', plan_date: '2026-12-20' },
      { ...realNode(4), plan_start_date: null, plan_date: '2026-12-15' },
    ];
    const html = renderToStaticMarkup(
      <AutoStrip
        project={projectRow()}
        nodes={nodes}
        phaseFilter={null}
        onTogglePhase={noop}
      />,
    );
    expect(html).toContain('<span class="seg-range">2026-12-01 至 2026-12-20</span>');
    expect(html).toContain('<span class="seg-range">— 至 2026-12-15</span>');
    expect(html).toContain('<span class="seg-range">—</span>');
  });

  it('makes lag count clickable only when > 0', () => {
    const onOpenLagging = vi.fn();
    const tree = AutoStrip({
      project: projectRow({ lagging_nodes: 2 }),
      nodes: [],
      phaseFilter: null,
      onTogglePhase: noop,
      onOpenLagging,
    });
    const btn = collectElements(tree).find(
      (el) => el.props?.className === 'auto-v is-lag auto-lag-btn',
    );
    expect(btn).toBeTruthy();
    expect(btn!.props?.['aria-label']).toBe('查看 P-0001 的滞后节点');
    expect(btn!.props?.title).toBe('只看滞后节点');
    (btn!.props?.onClick as () => void)();
    expect(onOpenLagging).toHaveBeenCalledTimes(1);

    const zero = renderToStaticMarkup(
      <AutoStrip
        project={projectRow({ lagging_nodes: 0 })}
        nodes={[]}
        phaseFilter={null}
        onTogglePhase={noop}
        onOpenLagging={onOpenLagging}
      />,
    );
    expect(zero).toContain('<span class="auto-v">0</span>');
    expect(zero).not.toContain('auto-lag-btn');
    expect(zero).not.toContain('查看 P-0001 的滞后节点');
  });
});

describe('filterLaggingGroups', () => {
  it('keeps only 未开始/进行中 with plan_date < today and drops empty groups', () => {
    const groups = groupNodesByPhase([
      { ...realNode(1), status: '未开始', plan_date: '2026-12-24' },
      { ...realNode(2), status: '进行中', plan_date: '2026-12-25' },
      { ...realNode(3), status: '已完成', plan_date: '2026-12-01' },
      { ...realNode(4), status: '进行中', plan_date: '2026-12-20' },
    ]);
    const filtered = filterLaggingGroups(groups, '2026-12-25');
    expect(filtered.map((group) => [group.phase, group.nodes.map((n) => n.node_no)])).toEqual([
      ['立项', [1]],
      ['EVT', [4]],
    ]);
  });

  it('intersects with phase filter and only-mine filter', () => {
    const groups = filterLaggingGroups(
      groupNodesByPhase([
        { ...realNode(1), owner_account_id: 2, status: '未开始', plan_date: '2026-12-20' },
        { ...realNode(4), owner_account_id: 3, status: '进行中', plan_date: '2026-12-21' },
        { ...realNode(21), owner_account_id: 2, status: '未开始', plan_date: '2026-12-22' },
      ]),
      '2026-12-25',
    );
    expect(
      filterOnlyMineGroups(groups, 2).flatMap((g) => g.nodes.map((n) => n.node_no)),
    ).toEqual([1, 21]);
    expect(
      filterNodeGroups(groups, 'EVT').flatMap((g) => g.nodes.map((n) => n.node_no)),
    ).toEqual([4]);
    expect(filterOnlyMineGroups(filterNodeGroups(groups, 'EVT'), 2)).toEqual([]);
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
    expect(html12).toContain('<p class="node-edit-identity">#12 设计评审 · EVT · 部门经理</p>');

    const cells = rows[4].props.children as TreeEl[];
    const editBtn = cells[9].props.children as TreeEl;
    editBtn.props.onClick({ stopPropagation: vi.fn() });
    expect(onEdit).toHaveBeenLastCalledWith(realNode(8));
    const html8 = dialogHtml({ node: onEdit.mock.calls[1][0] });
    expect(html8).toContain('<p class="node-edit-identity">#8 设计评审 · EVT · 结构工程师</p>');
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
      owner_role: '品质主管',
    };
    expect(buildDraftPatch(project, draft)).toEqual({
      patch: { owner: '外部人员', owner_role: '品质主管', owner_account_id: null },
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
      owner_role: '品质主管',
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
      owner_role: '品质主管',
      owner_account_id: 2,
      node_progress: '55',
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-10',
      actual_start_date: '',
      actual_date: '2026-12-08',
      material_url: '',
      reviewer_name: '',
      reviewer_account_id: null,
    };
    expect(buildNodePatch(form, { member: true })).toEqual({
      patch: {
        status: '进行中',
        node_progress: 55,
        plan_start_date: '2026-12-01',
        plan_date: '2026-12-10',
        actual_start_date: null,
        actual_date: '2026-12-08',
        material_url: null,
      },
    });
    expect(buildNodePatch(form)).toEqual({
      patch: {
        status: '进行中',
        node_progress: 55,
        plan_start_date: '2026-12-01',
        plan_date: '2026-12-10',
        actual_start_date: null,
        actual_date: '2026-12-08',
        material_url: null,
        owner_name: '爱丽丝',
        owner_role: '品质主管',
        owner_account_id: 2,
        reviewer_name: null,
        reviewer_account_id: null,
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
    expect(html).toMatch(/id="n-role-btn"[^>]*disabled=""/);
    expect(html).toContain('<span class="sel-txt">进行中</span>');
    expect(html).not.toMatch(/id="n-status-btn"[^>]*disabled=""/);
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
    expect(html).toMatch(/id="n-edit-owner-account"[^>]*role="combobox"/);
    expect(html).toContain('value="张三"');
    expect(html).not.toContain('张三 · 产品经理');
    expect(html).not.toContain('手填其他人员');
    expect(html).toContain('aria-label="清空负责人"');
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
    const collapse = (root.props.children as TreeEl[])[0];
    const wrap = collapse.props.children as TreeEl;
    const table = wrap.props.children as TreeEl;
    const tbody = (table.props.children as TreeEl[]).find((child) => child.type === 'tbody')!;
    const rows = tbody.props.children as TreeEl[];
    expect(rows[0].props.className).toBe('node-row is-clickable');
    expect(rows[1].props.className).toBe('node-row');
    expect(rows[1].props.onClick).toBeUndefined();
    const otherButton = (rows[1].props.children as TreeEl[])[9].props.children as TreeEl;
    expect(otherButton.props.disabled).toBe(true);
    expect(otherButton.props.onClick).toBeUndefined();
    rows[0].props.onClick();
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ node_no: 4 }));
  });
});

const noop = () => undefined;

function adminUser(): AuthUser {
  return { ...memberUser, id: 1, username: 'admin', display_name: '管理员', role: 'admin' };
}

function detailWith(projectOverrides: Partial<ProjectRow> = {}): ProjectDetail {
  return { project: projectRow(projectOverrides), nodes: [], status_logs: [] };
}

function fieldsHtml(overrides: Partial<Parameters<typeof ProjectFields>[0]> = {}): string {
  const project = overrides.project ?? projectRow();
  const props: Parameters<typeof ProjectFields>[0] = {
    project,
    draft: draftFromProject(project),
    editing: false,
    editableFields: [],
    saving: false,
    onFieldChange: noop,
    onOwnerChange: noop,
    ...overrides,
  };
  return renderToStaticMarkup(<ProjectFields {...props} />);
}

describe('project detail read-only default and edit permissions', () => {
  it('renders fields in the shared multi-column grid with full-row long fields and empty dashes', () => {
    const project = projectRow({ actual_start_date: null, actual_finish_date: null, risk_note: '', next_follow_up: null });
    const props: Parameters<typeof ProjectFields>[0] = {
      project,
      draft: draftFromProject(project),
      editing: false,
      editableFields: [],
      saving: false,
      onFieldChange: noop,
      onOwnerChange: noop,
    };
    const html = renderToStaticMarkup(
      <div className="detail-fields-wrap">
        <ProjectFields {...props} />
      </div>,
    );
    expect(html).not.toContain('form-fields');
    expect(html).not.toContain('field-pair');
    expect(html).toContain(
      '<div class="field span-full"><span class="field-label">项目名称</span><div class="ro" title="假项目">假项目</div></div>',
    );
    expect(html).toContain(
      '<div class="field span-full"><span class="field-label">风险备注</span><div class="ro" title="">—</div></div>',
    );
    expect(html).toContain(
      '<div class="field"><span class="field-label">实际开始日</span><div class="ro">—</div></div>',
    );
    expect(html).toContain(
      '<div class="field"><span class="field-label">实际完成日</span><div class="ro">—</div></div>',
    );
    expect(html).toContain(
      '<div class="field"><span class="field-label">下次跟进</span><div class="ro">—</div></div>',
    );
  });

  it('renders all project fields read-only without any form control by default', () => {
    const html = fieldsHtml({
      project: projectRow({ risk_note: '交期风险', next_follow_up: '2026-12-20' }),
      editableFields: editableFieldsForUser(projectRow(), adminUser()),
      editing: false,
    });
    expect(html).not.toMatch(/<(input|select|textarea)/);
    expect(html).not.toContain('date-field');
    for (const text of [
      '项目编号',
      '型号',
      '项目名称',
      '项目负责人',
      '项目状态',
      '计划开始日',
      '计划完成日',
      '实际开始日',
      '实际完成日',
      '风险备注',
      '下次跟进',
      'P-0001',
      'M-1',
      '假项目',
      '张三 · 产品经理',
      '进行中',
      '2026-12-01',
      '2026-12-31',
      '交期风险',
      '2026-12-20',
    ]) {
      expect(html).toContain(text);
    }
    expect(mockedPatchProject).not.toHaveBeenCalled();
  });

  it('allows admin edit on active projects with every project field editable except 编号/型号', () => {
    const project = projectRow();
    const html = fieldsHtml({
      project,
      editing: true,
      editableFields: editableFieldsForUser(project, adminUser()),
    });
    for (const id of [
      'd-name',
      'd-owner-account',
      'd-owner',
      'd-owner-role',
      'd-status',
      'd-plan-start',
      'd-plan',
      'd-risk',
      'd-follow',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).not.toContain('id="d-project-no"');
    expect(html).not.toContain('id="d-model"');
    expect(html).not.toContain('id="d-actual"');
    expect(html).toContain('<span class="field-label">实际开始日</span><div class="ro">—</div>');
    expect(html).toContain('<span class="field-label">实际完成日</span><div class="ro">—</div>');
    expect(html).toContain('P-0001');
    expect(html).toContain('M-1');
    expect(html).toMatch(/id="d-status-value"[^>]*value="进行中"/);
    expect(html).toContain('<span class="sel-txt">进行中</span>');
  });

  it('shows 编辑 only for admins or owning members on active projects', () => {
    const active = projectRow({ owner_account_id: 2 });
    const stopped = projectRow({ owner_account_id: 2, status: '停止' });
    const mk = (
      editing: boolean,
      canEdit: boolean,
    ): Parameters<typeof ProjectHeadActions>[0] => ({
      editing,
      canEdit,
      dirty: false,
      saving: false,
      onEdit: noop,
      onCancel: noop,
      onSave: noop,
    });
    const readOnlyHead = renderToStaticMarkup(
      <ProjectHeadActions {...mk(false, false)} />,
    );
    expect(readOnlyHead).not.toContain('>编辑<');
    expect(renderToStaticMarkup(<ProjectHeadActions {...mk(false, true)} />)).toContain(
      '>编辑</button>',
    );

    expect(canEditProject(active, adminUser())).toBe(true);
    expect(canEditProject(active, memberUser)).toBe(true);
    expect(canEditProject(active, { ...memberUser, id: 3 })).toBe(false);
    expect(canEditProject(stopped, adminUser())).toBe(false);
    expect(canEditProject(stopped, memberUser)).toBe(false);
    expect(canEditProject(active, null)).toBe(false);
    expect(editableFieldsForUser(active, adminUser())).toHaveLength(8);
    expect(editableFieldsForUser(active, memberUser)).toEqual(MEMBER_PROJECT_FIELDS);
    expect(editableFieldsForUser(active, { ...memberUser, id: 3 })).toEqual([]);
    expect(editableFieldsForUser(stopped, adminUser())).toEqual([]);
    expect(editableFieldsForUser(stopped, memberUser)).toEqual([]);
  });

  it('renders only the four member fields as controls while owner members edit', () => {
    const project = projectRow({ owner_account_id: 2, owner: '爱丽丝' });
    const draft = {
      ...draftFromProject(project),
      name: '不应提交',
      plan_start_date: '2026-12-05',
      risk_note: '新风险',
    };
    const html = fieldsHtml({
      project,
      draft,
      editing: true,
      editableFields: editableFieldsForUser(project, memberUser),
    });
    expect(html).toContain('id="d-plan-start"');
    expect(html).toContain('id="d-plan"');
    expect(html.match(/class="date-range-field"/g)?.length).toBe(1);
    expect(html).not.toContain('id="d-actual"');
    expect(html).toContain('id="d-risk"');
    expect(html).toContain('id="d-follow"');
    expect(html).not.toContain('<select');
    expect(MEMBER_PROJECT_FIELDS).toEqual([
      'plan_start_date',
      'plan_finish_date',
      'risk_note',
      'next_follow_up',
    ]);
    expect(html).toContain('<span class="field-label">实际开始日</span><div class="ro">—</div>');
    expect(html).toContain('<span class="field-label">实际完成日</span><div class="ro">—</div>');
    for (const id of ['d-name', 'd-owner-account', 'd-owner', 'd-owner-role', 'd-status']) {
      expect(html).not.toContain(`id="${id}"`);
    }
    expect(html).toContain('假项目');
    expect(html).toContain('爱丽丝 · 产品经理');
    expect(html).toContain('进行中');
    expect(buildProjectSavePatch(project, draft, memberUser)).toEqual({
      patch: { plan_start_date: '2026-12-05', risk_note: '新风险' },
    });
    expect(buildProjectSavePatch(project, draft, adminUser())).toEqual({
      patch: { name: '不应提交', plan_start_date: '2026-12-05', risk_note: '新风险' },
    });
    expect(buildProjectSavePatch(project, draft, { ...memberUser, id: 3 })).toEqual({
      empty: true,
    });
  });

  it('keeps stopped projects fully read-only for admins and member owners', () => {
    const stopped = projectRow({ status: '停止', owner_account_id: 2 });
    const html = renderToStaticMarkup(<ProjectStoppedFields project={stopped} />);
    expect(html).not.toMatch(/<(input|select|textarea)/);
    expect(html).toContain('>终止<');
    expect(canEditProject(stopped, adminUser())).toBe(false);
    expect(canEditProject(stopped, memberUser)).toBe(false);
    expect(
      renderToStaticMarkup(
        <ProjectHeadActions
          editing={false}
          canEdit={canEditProject(stopped, adminUser())}
          dirty={false}
          saving={false}
          onEdit={noop}
          onCancel={noop}
          onSave={noop}
        />,
      ),
    ).not.toContain('>编辑<');
  });
});

describe('project detail field validation, inline errors and 422 display', () => {
  it('validates required name, date formats, plan date pair and risk length', () => {
    const base = draftFromProject(projectRow());
    expect(
      projectDraftFieldErrors({
        ...base,
        name: '   ',
        plan_start_date: '2026-12-20',
        plan_finish_date: '2026-12-18',
        risk_note: 'x'.repeat(201),
      }),
    ).toEqual({
      name: '项目名称不能为空，请填写项目名称（当前为空）',
      plan_finish_date: '计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）',
      risk_note: '风险备注最多 200 个字：请删减后再保存（当前 201 字）',
    });
    expect(
      projectDraftFieldErrors({ ...base, plan_start_date: '2026-12-20', plan_finish_date: '2026/12/01' }),
    ).toEqual({
      plan_finish_date: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026/12/01」）',
    });
    expect(
      projectDraftFieldErrors({
        ...base,
        plan_start_date: '2026-12-20',
        plan_finish_date: '2026-12-20',
        risk_note: 'x'.repeat(200),
      }),
    ).toEqual({});
    expect(projectDraftFieldErrors({ ...base, plan_start_date: '2026-12-20', plan_finish_date: '' })).toEqual({
      plan_finish_date: '计划完成日不能为空',
    });
    expect(projectDraftFieldErrors({ ...base, plan_start_date: '', plan_finish_date: '2026-12-18' })).toEqual({
      plan_start_date: '计划开始日不能为空',
    });
    expect(projectDraftFieldErrors({ ...base, plan_start_date: '', plan_finish_date: '' })).toEqual({
      plan_start_date: '计划开始日不能为空',
      plan_finish_date: '计划完成日不能为空',
    });
  });

  it('maps backend 422 pair errors onto plan finish field and keeps other errors form-level', async () => {
    const message =
      '计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）';
    expect(projectPatchErrorDisplay(message)).toEqual({
      fieldErrors: { plan_finish_date: message },
      formError: null,
    });
    expect(projectPatchErrorDisplay('操作失败，请重试')).toEqual({
      fieldErrors: {},
      formError: '操作失败，请重试',
    });
    expect(projectPatchErrorDisplay('计划开始日不能为空')).toEqual({
      fieldErrors: { plan_start_date: '计划开始日不能为空' },
      formError: null,
    });
    expect(projectPatchErrorDisplay('计划完成日不能为空')).toEqual({
      fieldErrors: { plan_finish_date: '计划完成日不能为空' },
      formError: null,
    });
    expect(projectPatchErrorDisplay('计划开始日、计划完成日不能为空')).toEqual({
      fieldErrors: {
        plan_start_date: '计划开始日、计划完成日不能为空',
        plan_finish_date: '计划开始日、计划完成日不能为空',
      },
      formError: null,
    });
    mockedPatchProject.mockRejectedValueOnce(
      new ApiError(422, {
        detail: [
          { loc: ['body'], msg: `Value error, ${message}`, type: 'value_error' },
        ],
      }),
    );
    const draft = {
      ...draftFromProject(projectRow()),
      plan_start_date: '2026-12-20',
      plan_finish_date: '2026-12-18',
    };
    const result = await submitProjectPatch(1, {
      plan_start_date: '2026-12-20',
      plan_finish_date: '2026-12-18',
    });
    expect(result).toEqual({ ok: false, confirmRequired: false, error: message });
    if (!result.ok) {
      expect(projectPatchErrorDisplay(result.error).fieldErrors).toEqual({
        plan_finish_date: message,
      });
    }
    expect(draft.plan_finish_date).toBe('2026-12-18');
    expect(draft.plan_start_date).toBe('2026-12-20');
  });

  it('renders grid field markup, inline errors and 2-row risk textarea while editing', () => {
    const project = projectRow();
    const allowed = editableFieldsForUser(project, adminUser());
    const html = fieldsHtml({
      project,
      editing: true,
      editableFields: allowed,
      draft: {
        ...draftFromProject(project),
        name: '',
        plan_start_date: '2026-12-20',
        plan_finish_date: '2026-12-18',
      },
      errors: projectDraftFieldErrors({
        ...draftFromProject(project),
        name: '',
        plan_start_date: '2026-12-20',
        plan_finish_date: '2026-12-18',
      }, allowed),
    });
    expect(html).not.toContain('form-fields');
    expect(html).not.toContain('field-pair');
    expect(html).toContain('class="field span-full" data-field="d-name"');
    expect(html).toContain('class="field span-full" data-field="d-risk"');
    expect(html).toMatch(/id="d-name"[^>]*aria-invalid="true"/);
    expect(html).toContain('项目名称不能为空，请填写项目名称（当前为空）');
    expect(html).toMatch(/id="d-name"[^>]*maxlength="60"/i);
    expect(html).toContain(
      '计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）',
    );
    expect(html).toMatch(/id="d-plan"[^>]*aria-invalid="true"/);
    expect(html).toMatch(/id="d-risk"[^>]*rows="2"/);
    expect(html).toMatch(/id="d-risk"[^>]*maxlength="240"/i);
    expect(html).toMatch(/for="d-name">项目名称<span class="req" aria-label="必填">\*<\/span><\/label>/);
    expect(html).toMatch(/for="d-plan-start">计划开始日<span class="req" aria-label="必填">\*<\/span><\/label>/);
    expect(html).toMatch(/for="d-plan">计划完成日<span class="req" aria-label="必填">\*<\/span><\/label>/);
    expect(html).toContain('<span class="field-label">实际开始日</span><div class="ro">');
    expect(html).toContain('<span class="field-label">实际完成日</span><div class="ro">');
    expect(html).not.toContain('输入有误，' + '请检查');
  });
});

describe('project detail edit save, cancel and escape', () => {
  it('builds the admin PATCH body and reports saved toast', async () => {
    const project = projectRow();
    const draft = {
      ...draftFromProject(project),
      name: '新名称',
      plan_finish_date: '2027-01-15',
      risk_note: '注意交期',
    };
    const built = buildProjectSavePatch(project, draft, adminUser());
    expect(built).toEqual({
      patch: { name: '新名称', plan_finish_date: '2027-01-15', risk_note: '注意交期' },
    });
    const updated = detailWith({ name: '新名称', plan_finish_date: '2027-01-15', risk_note: '注意交期' });
    mockedPatchProject.mockResolvedValue(updated);
    const result = await submitProjectPatch(1, built.patch!);
    expect(mockedPatchProject).toHaveBeenCalledWith(1, built.patch, undefined);
    expect(result).toEqual({ ok: true, detail: updated });
    expect(projectSavedToast(false, '进行中')).toBe('已保存');
  });

  it('cancels edit via Escape only when no dialog is prioritized', () => {
    const base = {
      stopConfirmOpen: false,
      nodeEdit: false,
      saving: false,
      nodeSaving: false,
      editing: true,
    };
    expect(detailEscapeAction(base)).toBe('exit-edit');
    expect(detailEscapeAction({ ...base, editing: false })).toBe('none');
    expect(detailEscapeAction({ ...base, stopConfirmOpen: true })).toBe('cancel-stop');
    expect(detailEscapeAction({ ...base, stopConfirmOpen: true, saving: true })).toBe('none');
    expect(detailEscapeAction({ ...base, nodeEdit: true })).toBe('close-node');
    expect(detailEscapeAction({ ...base, nodeEdit: true, nodeAttachConfirm: true })).toBe('none');
    expect(detailEscapeAction({ ...base, nodeEdit: true, nodeAttachConfirm: false })).toBe(
      'close-node',
    );
    expect(detailEscapeAction({ ...base, nodeEdit: true, nodeSaving: true })).toBe('none');
    expect(detailEscapeAction({ ...base, saving: true })).toBe('none');
    const project = projectRow();
    const draft = { ...draftFromProject(project), name: '草稿' };
    expect(draftDiffers(project, draft)).toBe(true);
    expect(draftDiffers(project, draftFromProject(project))).toBe(false);
  });

  it('keeps draft and surfaces the error when PATCH fails', async () => {
    mockedPatchProject.mockRejectedValue(new ApiError(500, null));
    const failed = await submitProjectPatch(1, { name: '新名称' });
    expect(failed).toEqual({ ok: false, confirmRequired: false, error: '操作失败，请重试' });

    mockedPatchProject.mockRejectedValue(
      new ApiError(422, { detail: '计划完成日不能早于计划开始日' }),
    );
    expect(await submitProjectPatch(1, { plan_finish_date: '2026-11-01' })).toEqual({
      ok: false,
      confirmRequired: false,
      error: '计划完成日不能早于计划开始日',
    });
    const project = projectRow();
    const draft = { ...draftFromProject(project), name: '新名称' };
    expect(draft.name).toBe('新名称');
    expect(buildProjectSavePatch(project, draft, adminUser())).toEqual({ patch: { name: '新名称' } });
  });

  it('routes status 停止 through confirm_required, resubmits with confirm, then locks editing', async () => {
    const project = projectRow();
    const draft = { ...draftFromProject(project), status: '停止' as const };
    const built = buildProjectSavePatch(project, draft, adminUser());
    expect(built).toEqual({ patch: { status: '停止' } });
    expect(needsStopConfirm(draft.status)).toBe(true);

    mockedPatchProject.mockRejectedValueOnce(new ApiError(422, { detail: 'confirm_required' }));
    const first = await submitProjectPatch(1, built.patch!, false);
    expect(first).toEqual({
      ok: false,
      confirmRequired: true,
      error: '请再次确认是否终止项目',
    });
    expect(mockedPatchProject).toHaveBeenNthCalledWith(1, 1, { status: '停止' }, undefined);

    const stoppedDetail = detailWith({ status: '停止' });
    mockedPatchProject.mockResolvedValueOnce(stoppedDetail);
    const second = await submitProjectPatch(1, built.patch!, true);
    expect(mockedPatchProject).toHaveBeenNthCalledWith(2, 1, { status: '停止' }, { confirm: true });
    expect(second).toEqual({ ok: true, detail: stoppedDetail });
    expect(projectSavedToast(false, '停止')).toBe('已保存');
    expect(projectSavedToast(true, '停止')).toBe('已保存');
    expect(canEditProject(stoppedDetail.project, adminUser())).toBe(false);
    expect(editableFieldsForUser(stoppedDetail.project, adminUser())).toEqual([]);
  });

  it('shows dirty hint and 保存中… only while editing', () => {
    const editingHtml = renderToStaticMarkup(
      <ProjectHeadActions
        editing
        canEdit
        dirty
        saving={false}
        onEdit={noop}
        onCancel={noop}
        onSave={noop}
      />,
    );
    expect(editingHtml).toContain('有未保存修改');
    expect(editingHtml).toContain('>取消</button>');
    expect(editingHtml).toContain('>保存修改</button>');
    expect(editingHtml).not.toContain('>编辑<');

    const savingHtml = renderToStaticMarkup(
      <ProjectHeadActions
        editing
        canEdit
        dirty={false}
        saving
        onEdit={noop}
        onCancel={noop}
        onSave={noop}
      />,
    );
    expect(savingHtml).not.toContain('有未保存修改');
    expect(savingHtml).toContain('保存中…');
    expect(savingHtml.match(/disabled=""/g)?.length).toBe(2);

    const readOnlyHtml = renderToStaticMarkup(
      <ProjectHeadActions
        editing={false}
        canEdit={false}
        dirty
        saving={false}
        onEdit={noop}
        onCancel={noop}
        onSave={noop}
      />,
    );
    expect(readOnlyHtml).not.toContain('有未保存修改');
  });
});

describe('node group collapse behavior', () => {
  it('renders three expanded node groups with toggle buttons and progress meta by default', () => {
    const groups = groupNodesByPhase(realNodes());
    const html = renderToStaticMarkup(
      <NodeTable {...tableProps({ groups, phaseProgress: projectRow().phase_progress })} />,
    );
    expect(html.match(/class="collapse-toggle"/g)?.length).toBe(3);
    expect(html.match(/aria-expanded="true"/g)?.length).toBe(3);
    expect(html).not.toContain('is-collapsed');
    expect(html).toContain('aria-label="立项节点组"');
    expect(html).toContain('aria-label="EVT节点组"');
    expect(html).toContain('aria-label="DVT节点组"');
    expect(html).toContain('class="collapse-title">立项</span>');
    expect(html).toContain('class="collapse-title">EVT</span>');
    expect(html).toContain('class="collapse-title">DVT</span>');
    expect(html).toContain('已完成 3／3');
    expect(html).toContain('已完成 1／17');
    expect(html).toContain('已完成 0／8');
    expect(html.match(/▾/g)?.length).toBe(3);
  });

  it('invokes onTogglePhase with the clicked group phase and removes rows when closed', () => {
    const groups = groupNodesByPhase(realNodes());
    const onTogglePhase = vi.fn();
    const root = NodeTable(
      tableProps({ groups, onTogglePhase }),
    ) as unknown as TreeEl;
    const collapses = root.props.children as TreeEl[];
    expect(collapses.map((item) => item.props.label)).toEqual([
      '立项节点组',
      'EVT节点组',
      'DVT节点组',
    ]);
    expect(collapses.map((item) => item.props.open)).toEqual([true, true, true]);
    collapses[1].props.onToggle();
    expect(onTogglePhase).toHaveBeenCalledWith('EVT');

    const closedHtml = renderToStaticMarkup(
      <NodeTable {...tableProps({ groups, closedPhases: ['EVT'] })} />,
    );
    expect(closedHtml.match(/aria-expanded="true"/g)?.length).toBe(2);
    expect(closedHtml.match(/aria-expanded="false"/g)?.length).toBe(1);
    expect(closedHtml).toContain('class="collapse is-collapsed node-group"');
    expect(closedHtml).toContain('aria-label="EVT节点组"');
    expect(closedHtml).toContain('class="collapse-title">EVT</span>');
    expect(closedHtml).not.toContain('aria-label="EVT节点明细"');
    expect(closedHtml).toContain('aria-label="立项节点明细"');
    expect(closedHtml).toContain('aria-label="DVT节点明细"');
    expect(closedHtml.match(/▸/g)?.length).toBe(1);
  });

  it('keeps stopped projects collapsible and hides edit buttons in collapsed groups', () => {
    const groups = groupNodesByPhase(realNodes());
    const onTogglePhase = vi.fn();
    const root = NodeTable(
      tableProps({ groups, stopped: true, onTogglePhase }),
    ) as unknown as TreeEl;
    const collapses = root.props.children as TreeEl[];
    expect(collapses[0].props.open).toBe(true);
    collapses[0].props.onToggle();
    expect(onTogglePhase).toHaveBeenCalledWith('立项');

    const html = renderToStaticMarkup(
      <NodeTable {...tableProps({ groups, stopped: true, closedPhases: ['立项'] })} />,
    );
    expect(html).toContain('aria-label="立项节点组"');
    expect(html).toContain('class="collapse is-collapsed node-group"');
    expect(html).not.toContain('aria-label="立项节点明细"');
    expect(html.match(/>编辑<\/button>/g)?.length).toBe(25);
    expect(html.match(/disabled=""/g)?.length).toBe(25);
  });

  it('tracks closed phases per project, defaults open and resets on project switch', () => {
    let state: ClosedPhasesState = null;
    expect(activeClosedPhases(state, 1)).toEqual([]);
    state = toggleClosedPhase(state, 1, 'EVT');
    expect(state).toEqual({ projectId: 1, phases: ['EVT'] });
    expect(activeClosedPhases(state, 1)).toEqual(['EVT']);
    expect(activeClosedPhases(state, 2)).toEqual([]);
    state = toggleClosedPhase(state, 1, '立项');
    expect(activeClosedPhases(state, 1)).toEqual(['EVT', '立项']);
    state = toggleClosedPhase(state, 1, 'EVT');
    expect(activeClosedPhases(state, 1)).toEqual(['立项']);
    expect(activeClosedPhases(state, 2)).toEqual([]);
    state = toggleClosedPhase(state, 2, 'DVT');
    expect(activeClosedPhases(state, 2)).toEqual(['DVT']);
    expect(activeClosedPhases(state, 1)).toEqual([]);
  });

  it('expands a folded phase group when focusing a node inside it', () => {
    const evtNode = node(4, 'EVT');
    const groups = groupNodesByPhase([evtNode]);
    let state: ClosedPhasesState = toggleClosedPhase(
      toggleClosedPhase(null, 1, '立项'),
      1,
      'EVT',
    );
    const closedHtml = renderToStaticMarkup(
      <NodeTable
        {...tableProps({
          groups,
          closedPhases: activeClosedPhases(state, 1),
          focusedNodeNo: 4,
        })}
      />,
    );
    expect(closedHtml).not.toContain('data-node-no="4"');

    const resolved = resolveFocusNode([evtNode], null, 4);
    expect(resolved.status).toBe('found');
    if (resolved.status !== 'found') return;
    state = expandClosedPhase(state, 1, resolved.node.phase);
    expect(activeClosedPhases(state, 1)).toEqual(['立项']);
    expect(expandClosedPhase(state, 2, 'EVT')).toBe(state);

    const openHtml = renderToStaticMarkup(
      <NodeTable
        {...tableProps({
          groups,
          closedPhases: activeClosedPhases(state, 1),
          focusedNodeNo: 4,
        })}
      />,
    );
    expect(openHtml).toContain('data-node-no="4"');
    expect(openHtml).toContain('is-focused');
  });

  it('coexists with phase filter and keeps phase progress counts unchanged when collapsed', () => {
    const groups = filterNodeGroups(groupNodesByPhase(realNodes()), 'EVT');
    expect(groups.map((group) => group.phase)).toEqual(['EVT']);
    const phaseProgress = projectRow().phase_progress;
    const openHtml = renderToStaticMarkup(
      <NodeTable {...tableProps({ groups, phaseProgress })} />,
    );
    const closedHtml = renderToStaticMarkup(
      <NodeTable {...tableProps({ groups, phaseProgress, closedPhases: ['EVT'] })} />,
    );
    expect(openHtml).toContain('已完成 1／17');
    expect(closedHtml).toContain('已完成 1／17');
    expect(closedHtml).not.toContain('aria-label="EVT节点明细"');
    expect(openHtml).toContain('aria-label="EVT节点明细"');
  });
});

function operationLog(overrides: Partial<OperationLogItem> = {}): OperationLogItem {
  return {
    id: 'node-128',
    kind: 'node_field',
    created_at: '2026-12-17T14:17:00Z',
    operator: '张三',
    operator_account_id: 3,
    source: '手动',
    target_type: 'node',
    node_no: 4,
    target: '节点 #4 节点名',
    field: '计划完成日',
    field_key: 'plan_date',
    old_value: '2026-12-20',
    new_value: '2026-12-22',
    ...overrides,
  };
}

const projectStatusLog = operationLog({
  id: 'status-12',
  kind: 'project_status',
  created_at: '2026-12-17T01:00:00Z',
  operator: '导入（显示名）',
  operator_account_id: null,
  source: '导入',
  target_type: 'project',
  node_no: null,
  target: '项目',
  field: '状态',
  field_key: 'status',
  old_value: '进行中',
  new_value: '暂停中',
});

function walkElements(node: ReactNode, out: TreeEl[] = []): TreeEl[] {
  if (Array.isArray(node)) {
    for (const child of node) walkElements(child, out);
    return out;
  }
  if (!isValidElement(node)) return out;
  const el = node as unknown as TreeEl;
  out.push(el);
  walkElements(el.props.children as ReactNode, out);
  return out;
}

function sectionProps(
  overrides: Partial<Parameters<typeof OperationLogSection>[0]> = {},
): Parameters<typeof OperationLogSection>[0] {
  return {
    total: 57,
    items: [operationLog(), projectStatusLog],
    hasMore: false,
    open: false,
    onToggle: () => undefined,
    onRetry: () => undefined,
    onLoadMore: () => undefined,
    ...overrides,
  };
}

describe('operation log display helpers', () => {
  it('formats target, field label and old → new change text', () => {
    expect(operationLogTarget(operationLog())).toBe('节点 #4 节点名');
    expect(operationLogTarget(projectStatusLog)).toBe('项目');
    expect(operationLogChange(operationLog())).toBe('计划完成日：2026-12-20 → 2026-12-22');
    expect(operationLogChange(projectStatusLog)).toBe('状态：进行中 → 暂停中');
    expect(
      operationLogChange(operationLog({ old_value: null, new_value: null })),
    ).toBe('计划完成日：— → —');
  });

  it('renders detail for events without field changes', () => {
    const createLog = {
      ...projectStatusLog,
      id: 'status-13',
      field: '',
      field_key: '',
      old_value: null,
      new_value: null,
      detail: '新增项目，编号：DEMO-001',
    };
    expect(operationLogChange(createLog)).toBe('新增项目，编号：DEMO-001');
    expect(operationLogChange({ ...createLog, detail: null })).toBe('—');
  });

  it('prefers backend field name and falls back to field_key mapping', () => {
    expect(operationFieldLabel({ field: '节点进度', field_key: 'node_progress' })).toBe('节点进度');
    expect(operationFieldLabel({ field: '', field_key: 'status' })).toBe('状态');
    expect(operationFieldLabel({ field: '  ', field_key: 'owner_name' })).toBe('节点负责人');
    expect(operationFieldLabel({ field: '', field_key: 'owner_role' })).toBe('岗位');
    expect(operationFieldLabel({ field: '', field_key: 'node_progress' })).toBe('节点进度%');
    expect(operationFieldLabel({ field: '', field_key: 'plan_start_date' })).toBe('计划开始日');
    expect(operationFieldLabel({ field: '', field_key: 'plan_date' })).toBe('计划完成日');
    expect(operationFieldLabel({ field: '', field_key: 'actual_date' })).toBe('实际完成日');
    expect(operationFieldLabel({ field: '', field_key: 'custom_key' })).toBe('custom_key');
  });

  it('merges load-more pages by id and keeps the original total', () => {
    const current = {
      items: [operationLog({ id: 'a' }), operationLog({ id: 'b' })],
      total: 57,
      limit: 50,
      offset: 0,
      has_more: true,
    };
    const next = {
      items: [operationLog({ id: 'b' }), operationLog({ id: 'c' })],
      total: 57,
      limit: 50,
      offset: 2,
      has_more: false,
    };
    expect(mergeOperationLogs(current, next)).toEqual({
      items: [operationLog({ id: 'a' }), operationLog({ id: 'b' }), operationLog({ id: 'c' })],
      total: 57,
      limit: 50,
      offset: 0,
      has_more: false,
    });
  });
});

describe('operation logs refresh after save', () => {
  it('reloads the first page after a save so new entries and total appear', async () => {
    const oldLog = operationLog();
    const newLog = operationLog({
      id: 'node-129',
      field: '状态',
      field_key: 'status',
      old_value: '未开始',
      new_value: '进行中',
    });
    mockedGetOperationLogs
      .mockResolvedValueOnce({
        items: [oldLog],
        total: 1,
        limit: 50,
        offset: 0,
        has_more: false,
      })
      .mockResolvedValueOnce({
        items: [newLog, oldLog],
        total: 2,
        limit: 50,
        offset: 0,
        has_more: false,
      });
    const before = await loadOperationLogsPage(7);
    expect(mockedGetOperationLogs).toHaveBeenLastCalledWith(7, { limit: 50, offset: 0 });
    const beforeHtml = renderToStaticMarkup(
      <OperationLogSection
        {...sectionProps({
          total: before.total,
          items: before.items,
          hasMore: before.has_more,
          open: true,
        })}
      />,
    );
    expect(beforeHtml).toContain('操作记录（1）');
    expect(beforeHtml).not.toContain('状态：未开始 → 进行中');

    expect(nextOperationLogsTick(0)).toBe(1);
    const after = await loadOperationLogsPage(7);
    expect(mockedGetOperationLogs).toHaveBeenCalledTimes(2);
    const afterHtml = renderToStaticMarkup(
      <OperationLogSection
        {...sectionProps({
          total: after.total,
          items: after.items,
          hasMore: after.has_more,
          open: true,
        })}
      />,
    );
    expect(afterHtml).toContain('操作记录（2）');
    expect(afterHtml).toContain('状态：未开始 → 进行中');
  });

  it('treats a load-more response from an older reload generation as stale', () => {
    expect(isStaleOpLogsRequest(2, 2)).toBe(false);
    expect(isStaleOpLogsRequest(2, 3)).toBe(true);
  });
});

describe('OperationLogSection', () => {
  it('renders the title with total, collapsed by default with no list in the DOM', () => {
    const html = renderToStaticMarkup(<OperationLogSection {...sectionProps()} />);
    expect(html).toContain('操作记录（57）');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('op-log-list');
    expect(html).not.toContain('节点 #4 节点名');
  });

  it('expands to show time, operator, target and change; collapses without refetching', () => {
    mockedGetOperationLogs.mockClear();
    const expanded = renderToStaticMarkup(
      <OperationLogSection {...sectionProps({ open: true })} />,
    );
    expect(expanded).toContain('aria-expanded="true"');
    expect(expanded).toContain('op-log-list');
    expect(expanded).toContain('2026-12-17 22:17');
    expect(expanded).toContain('张三');
    expect(expanded).toContain('节点 #4 节点名');
    expect(expanded).toContain('计划完成日：2026-12-20 → 2026-12-22');
    expect(expanded).toContain('导入（显示名）');
    expect(expanded).toContain('项目');
    expect(expanded).toContain('状态：进行中 → 暂停中');

    const collapsed = renderToStaticMarkup(
      <OperationLogSection {...sectionProps({ open: false })} />,
    );
    expect(collapsed).not.toContain('op-log-list');
    expect(mockedGetOperationLogs).not.toHaveBeenCalled();
  });

  it('renders detail text for project rows without field changes', () => {
    const html = renderToStaticMarkup(
      <OperationLogSection
        {...sectionProps({
          open: true,
          items: [
            {
              ...projectStatusLog,
              id: 'status-13',
              field: '',
              field_key: '',
              old_value: null,
              new_value: null,
              detail: '新增项目，编号：DEMO-001',
            },
          ],
        })}
      />,
    );
    expect(html).toContain('新增项目，编号：DEMO-001');
    expect(html).not.toContain('：— → —');
  });

  it('renders empty state and loading state', () => {
    const empty = renderToStaticMarkup(
      <OperationLogSection {...sectionProps({ open: true, items: [], total: 0 })} />,
    );
    expect(empty).toContain('操作记录（0）');
    expect(empty).toContain('暂无操作记录');
    const loading = renderToStaticMarkup(
      <OperationLogSection {...sectionProps({ open: true, items: [], loading: true })} />,
    );
    expect(loading).toContain('加载中…');
  });

  it('shows load more only when has_more and disables it while loading', () => {
    const more = renderToStaticMarkup(
      <OperationLogSection {...sectionProps({ open: true, hasMore: true })} />,
    );
    expect(more).toContain('加载更多');
    expect(more).not.toContain('disabled=""');

    const loadingMore = renderToStaticMarkup(
      <OperationLogSection
        {...sectionProps({ open: true, hasMore: true, loadingMore: true })}
      />,
    );
    expect(loadingMore).toContain('disabled=""');
    expect(loadingMore).toContain('加载中…');
    expect(loadingMore).not.toContain('>加载更多<');

    const noMore = renderToStaticMarkup(
      <OperationLogSection {...sectionProps({ open: true, hasMore: false, items: [] })} />,
    );
    expect(noMore).not.toContain('加载更多');
  });

  it('wires toggle, retry and load-more callbacks', () => {
    const onToggle = vi.fn();
    const onRetry = vi.fn();
    const onLoadMore = vi.fn();
    const tree = OperationLogSection(
      sectionProps({ open: true, hasMore: true, onToggle, onRetry, onLoadMore }),
    ) as unknown as TreeEl;
    expect(tree.props.onToggle).toBe(onToggle);
    const buttons = walkElements(tree.props.children as ReactNode).filter(
      (el) => el.type === 'button',
    );
    const moreButton = buttons.find((el) => el.props.children === '加载更多')!;
    moreButton.props.onClick();
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    const errorTree = OperationLogSection(
      sectionProps({ open: true, error: '操作记录加载失败', onRetry }),
    ) as unknown as TreeEl;
    const errorButtons = walkElements(errorTree.props.children as ReactNode).filter(
      (el) => el.type === 'button',
    );
    const retryButton = errorButtons.find((el) => el.props.children === '重试')!;
    retryButton.props.onClick();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows error line with retry and load-more error without blocking detail content', () => {
    const html = renderToStaticMarkup(
      <OperationLogSection
        {...sectionProps({ open: true, items: [], error: '操作记录加载失败' })}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('操作记录加载失败');
    expect(html).toContain('>重试</button>');
    expect(html).not.toContain('op-log-list');

    const moreHtml = renderToStaticMarkup(
      <OperationLogSection
        {...sectionProps({ open: true, hasMore: true, moreError: '加载更多失败' })}
      />,
    );
    expect(moreHtml).toContain('加载更多失败');
    expect(moreHtml).toContain('>加载更多</button>');
    expect(moreHtml).toContain('op-log-list');
  });
});

describe('focus node resolution', () => {
  const nodes = [node(4, 'EVT'), node(8, 'DVT')];

  it('returns none when no focus node is requested', () => {
    expect(resolveFocusNode(nodes, '立项', undefined)).toEqual({ status: 'none' });
  });

  it('finds the node and clears the phase filter only when it hides the node', () => {
    expect(resolveFocusNode(nodes, null, 4)).toEqual({
      status: 'found',
      node: nodes[0],
      clearPhaseFilter: false,
    });
    expect(resolveFocusNode(nodes, 'EVT', 4)).toEqual({
      status: 'found',
      node: nodes[0],
      clearPhaseFilter: false,
    });
    expect(resolveFocusNode(nodes, '立项', 4)).toEqual({
      status: 'found',
      node: nodes[0],
      clearPhaseFilter: true,
    });
  });

  it('reports missing nodes', () => {
    expect(resolveFocusNode(nodes, null, 99)).toEqual({ status: 'missing' });
  });

  it('exposes the 2s highlight duration and missing notice', () => {
    expect(FOCUS_HIGHLIGHT_MS).toBe(2000);
    const html = renderToStaticMarkup(<FocusMissingNotice />);
    expect(html).toContain('该节点已不存在');
    expect(html).toContain('role="status"');
  });

  it('adds data-node-no and highlight class without changing unfocused rows', () => {
    const groups = groupNodesByPhase([node(4, 'EVT'), node(5, 'EVT')]);
    const focused = renderToStaticMarkup(
      <NodeTable {...tableProps({ groups, focusedNodeNo: 4 })} />,
    );
    expect(focused).toContain('data-node-no="4"');
    expect(focused).toContain('data-node-no="5"');
    expect(focused).toMatch(/class="node-row is-clickable is-focused"[^>]*data-node-no="4"/);
    expect(focused.match(/is-focused/g)?.length).toBe(1);

    const plain = renderToStaticMarkup(<NodeTable {...tableProps({ groups })} />);
    expect(plain).not.toContain('is-focused');
    expect(plain).toContain('data-node-no="4"');
    expect(plain).toContain('data-node-no="5"');

    const page = renderToStaticMarkup(
      <ProjectDetailPage projectId={1} onBack={() => undefined} />,
    );
    expect(page).not.toContain('该节点已不存在');
    expect(page).not.toContain('is-focused');
  });
});

describe('ProjectDetailPage lag-only wiring (v0.19.0)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function flush() {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  }

  async function settle(h: { render: () => unknown; runEffects: () => void }) {
    for (let i = 0; i < 3; i += 1) {
      h.render();
      h.runEffects();
      await flush();
    }
    h.render();
  }

  async function mountDetailPage(props: Partial<Parameters<typeof ProjectDetailPage>[0]> = {}) {
    const h = createHookHarness(ProjectDetailPage, {
      projectId: 1,
      onBack: noop,
      ...props,
    });
    for (let i = 0; i < 5; i += 1) {
      h.runEffects();
      await flush();
      h.render();
    }
    return h;
  }

  function lagNodes(): ProjectNode[] {
    return [
      { ...realNode(1), status: '未开始', plan_date: '2026-12-20', owner_account_id: 2 },
      { ...realNode(2), status: '未开始', plan_date: '2026-12-24', owner_account_id: 3 },
      { ...realNode(3), status: '已完成', plan_date: '2026-12-01', owner_account_id: 2 },
      { ...realNode(4), status: '进行中', plan_date: '2026-12-21', owner_account_id: 3 },
      { ...realNode(5), status: '未开始', plan_date: '2026-12-30', owner_account_id: 2 },
    ];
  }

  function lagDetail(
    nodes = lagNodes(),
    projectOverrides: Partial<ProjectRow> = {},
  ): ProjectDetail {
    return {
      project: projectRow({ lagging_nodes: 3, ...projectOverrides }),
      nodes,
      status_logs: [],
    };
  }

  function stubDetailDom() {
    const scrollIntoView = vi.fn();
    const querySelector = vi.fn(() => ({ scrollIntoView }));
    vi.stubGlobal('document', {
      querySelector,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    return { scrollIntoView, querySelector };
  }

  function toggles(tree: TestElement) {
    const labels = collectElements(tree).filter((el) => el.type === 'label');
    const onlyMineLabel = labels.find((el) => el.props.className === 'only-mine-toggle')!;
    const onlyLagLabel = labels.find((el) =>
      String(el.props.className ?? '').includes('only-lag-toggle'),
    )!;
    const input = (label: TestElement) =>
      collectElements(label).find((el) => el.type === 'input')!;
    return {
      onlyMineLabel,
      onlyMine: input(onlyMineLabel),
      onlyLagLabel,
      onlyLag: input(onlyLagLabel),
    };
  }

  function check(input: TestElement, checked: boolean) {
    (input.props.onChange as (event: unknown) => void)({ target: { checked } });
  }

  function nodeTables(tree: TestElement): TestElement[] {
    return collectElements(tree).filter((el) => el.type === NodeTable);
  }

  function groupNodeNos(table: TestElement | undefined): number[] {
    const groups = (table?.props.groups ?? []) as { nodes: ProjectNode[] }[];
    return groups.flatMap((group) => group.nodes.map((node) => node.node_no));
  }

  function autoStrip(tree: TestElement): TestElement {
    return collectElements(tree).find((el) => el.type === AutoStrip)!;
  }

  it('applies lagOnly on mount: checks 只看滞后, keeps lagging nodes and centers/highlights the first lagging node for 2s', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T04:00:00Z'));
    const { scrollIntoView, querySelector } = stubDetailDom();
    mockedGetProject.mockResolvedValue(lagDetail());
    mockedGetOperationLogs.mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      has_more: false,
    });

    const h = await mountDetailPage({ lagOnly: true });
    const tree = h.tree();
    expect(toggles(tree).onlyLag.props.checked).toBe(true);
    expect(toggles(tree).onlyLag.props.disabled).toBe(false);
    expect(groupNodeNos(nodeTables(tree)[0])).toEqual([1, 2, 4]);
    expect(nodeTables(tree)[0].props.focusedNodeNo).toBe(1);
    expect(querySelector).toHaveBeenCalledWith('[data-node-no="1"]');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });

    vi.advanceTimersByTime(FOCUS_HIGHLIGHT_MS);
    await settle(h);
    expect(nodeTables(h.tree())[0].props.focusedNodeNo).toBeNull();
  });

  it('toggles 只看滞后 on/off, intersects with phase filter and only-mine, and shows the empty state', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T04:00:00Z'));
    stubDetailDom();
    mockedGetProject.mockResolvedValue(lagDetail());
    mockedGetOperationLogs.mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      has_more: false,
    });

    const h = await mountDetailPage({ user: { ...memberUser, id: 2 } });
    expect(groupNodeNos(nodeTables(h.tree())[0])).toEqual([1, 2, 3, 4, 5]);

    check(toggles(h.tree()).onlyLag, true);
    await settle(h);
    expect(groupNodeNos(nodeTables(h.tree())[0])).toEqual([1, 2, 4]);

    check(toggles(h.tree()).onlyMine, true);
    await settle(h);
    expect(groupNodeNos(nodeTables(h.tree())[0])).toEqual([1]);

    (autoStrip(h.tree()).props.onTogglePhase as (phase: string) => void)('EVT');
    await settle(h);
    expect(nodeTables(h.tree())).toHaveLength(0);
    expect(
      collectElements(h.tree()).some((el) => el.props.children === '暂无节点'),
    ).toBe(true);

    check(toggles(h.tree()).onlyLag, false);
    await settle(h);
    expect(groupNodeNos(nodeTables(h.tree())[0])).toEqual([5]);

    check(toggles(h.tree()).onlyMine, false);
    await settle(h);
    expect(groupNodeNos(nodeTables(h.tree())[0])).toEqual([4, 5]);

    (autoStrip(h.tree()).props.onTogglePhase as (phase: string) => void)('EVT');
    await settle(h);
    expect(groupNodeNos(nodeTables(h.tree())[0])).toEqual([1, 2, 3, 4, 5]);
  });

  it('clicking the detail lag count enables only-lag, clears conflicting filters and focuses the first lagging node', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T04:00:00Z'));
    const { scrollIntoView, querySelector } = stubDetailDom();
    mockedGetProject.mockResolvedValue(lagDetail());
    mockedGetOperationLogs.mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      has_more: false,
    });

    const h = await mountDetailPage({ user: { ...memberUser, id: 3 }, focusNodeNo: 4 });
    expect(nodeTables(h.tree())[0].props.focusedNodeNo).toBe(4);

    check(toggles(h.tree()).onlyMine, true);
    await settle(h);
    (autoStrip(h.tree()).props.onTogglePhase as (phase: string) => void)('EVT');
    await settle(h);
    expect(groupNodeNos(nodeTables(h.tree())[0])).toEqual([4]);

    (autoStrip(h.tree()).props.onOpenLagging as () => void)();
    await settle(h);
    expect(toggles(h.tree()).onlyLag.props.checked).toBe(true);
    expect(toggles(h.tree()).onlyMine.props.checked).toBe(false);
    expect(autoStrip(h.tree()).props.phaseFilter).toBeNull();
    expect(groupNodeNos(nodeTables(h.tree())[0])).toEqual([1, 2, 4]);
    expect(nodeTables(h.tree())[0].props.focusedNodeNo).toBe(1);
    expect(querySelector).toHaveBeenCalledWith('[data-node-no="1"]');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
  });

  it('disables 只看滞后 when there are no lagging nodes and keeps every node visible', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T04:00:00Z'));
    stubDetailDom();
    const nodes: ProjectNode[] = [
      { ...realNode(1), status: '未开始', plan_date: '2026-12-30' },
      { ...realNode(4), status: '已完成', plan_date: '2026-12-01' },
    ];
    mockedGetProject.mockResolvedValue(lagDetail(nodes, { lagging_nodes: 0 }));
    mockedGetOperationLogs.mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      has_more: false,
    });

    const h = await mountDetailPage({ lagOnly: true });
    const t = toggles(h.tree());
    expect(t.onlyLag.props.checked).toBe(false);
    expect(t.onlyLag.props.disabled).toBe(true);
    expect(String(t.onlyLagLabel.props.className)).toContain('is-disabled');
    expect(groupNodeNos(nodeTables(h.tree())[0])).toEqual([1, 4]);
    expect(nodeTables(h.tree())[0].props.focusedNodeNo).toBeNull();
  });
});

describe('ProjectDetailPage 时间线页签 (v0.25.0)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function flush() {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  }

  async function settle(h: { render: () => unknown; runEffects: () => void }) {
    for (let i = 0; i < 3; i += 1) {
      h.render();
      h.runEffects();
      await flush();
    }
    h.render();
  }

  async function mountDetailPage(props: Partial<Parameters<typeof ProjectDetailPage>[0]> = {}) {
    const h = createHookHarness(ProjectDetailPage, {
      projectId: 1,
      onBack: () => undefined,
      ...props,
    });
    for (let i = 0; i < 5; i += 1) {
      h.runEffects();
      await flush();
      h.render();
    }
    return h;
  }

  function timelineNodes(): ProjectNode[] {
    return [
      {
        ...realNode(1),
        status: '已完成',
        actual_date: '2026-12-05',
        owner_name: '张三',
        owner_account_id: 2,
      },
      {
        ...realNode(2),
        status: '已完成',
        actual_date: '2026-12-01',
        owner_name: '李四',
        owner_account_id: 3,
      },
      { ...realNode(3), status: '已完成', actual_date: null, owner_name: '' },
      {
        ...realNode(4),
        status: '进行中',
        plan_date: '2026-12-20',
        owner_account_id: 2,
      },
      {
        ...realNode(5),
        status: '未开始',
        plan_date: '2026-12-30',
        owner_account_id: 3,
      },
    ];
  }

  function detail(nodes = timelineNodes()): ProjectDetail {
    return {
      project: projectRow({ lagging_nodes: 2 }),
      nodes,
      status_logs: [],
    };
  }

  function stubDom() {
    const scrollIntoView = vi.fn();
    const querySelector = vi.fn(() => ({ scrollIntoView }));
    vi.stubGlobal('document', {
      querySelector,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal('window', { scrollTo: vi.fn() });
    return { scrollIntoView, querySelector };
  }

  function findTab(tree: TestElement, text: string): TestElement {
    const tab = collectElements(tree).find(
      (el) => el.type === 'button' && el.props.role === 'tab' && el.props.children === text,
    );
    if (!tab) throw new Error(`tab not found: ${text}`);
    return tab;
  }

  function toggleLabels(tree: TestElement): TestElement[] {
    return collectElements(tree).filter(
      (el) => el.type === 'label' && String(el.props.className ?? '').includes('only-mine-toggle'),
    );
  }

  function checkInput(label: TestElement, checked: boolean) {
    const input = collectElements(label).find((el) => el.type === 'input')!;
    (input.props.onChange as (event: unknown) => void)({ target: { checked } });
  }

  function nodeTables(tree: TestElement): TestElement[] {
    return collectElements(tree).filter((el) => el.type === NodeTable);
  }

  function timelines(tree: TestElement): TestElement[] {
    return collectElements(tree).filter((el) => el.type === ProjectTimeline);
  }

  it('切换节点表与时间线：时间线隐藏节点表与筛选条，切回保留只看滞后/只看我负责状态', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T04:00:00Z'));
    stubDom();
    mockedGetProject.mockResolvedValue(detail());
    mockedGetOperationLogs.mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      has_more: false,
    });

    const h = await mountDetailPage({ user: { ...memberUser, id: 2 } });
    expect(nodeTables(h.tree())).toHaveLength(1);
    expect(findTab(h.tree(), '节点表').props['aria-selected']).toBe(true);
    expect(findTab(h.tree(), '时间线').props['aria-selected']).toBe(false);
    expect(toggleLabels(h.tree())).toHaveLength(2);
    expect(
      collectElements(h.tree()).filter((el) => el.type === AutoStrip),
    ).toHaveLength(1);
    expect(
      collectElements(h.tree()).some(
        (el) => el.type === 'div' && el.props.role === 'tablist',
      ),
    ).toBe(true);

    checkInput(toggleLabels(h.tree())[1], true);
    await settle(h);
    checkInput(toggleLabels(h.tree())[0], true);
    await settle(h);
    expect(toggleLabels(h.tree())[0].props.className).toBe('only-mine-toggle');
    const checkedBefore = collectElements(h.tree())
      .filter((el) => el.type === 'input' && el.props.type === 'checkbox')
      .map((el) => el.props.checked);
    expect(checkedBefore).toContain(true);

    (findTab(h.tree(), '时间线').props.onClick as () => void)();
    await settle(h);
    expect(nodeTables(h.tree())).toHaveLength(0);
    expect(timelines(h.tree())).toHaveLength(1);
    expect(timelines(h.tree())[0].props.nodes).toHaveLength(5);
    expect(toggleLabels(h.tree())).toHaveLength(0);
    expect(
      collectElements(h.tree()).filter((el) => el.type === AutoStrip),
    ).toHaveLength(0);
    expect(findTab(h.tree(), '时间线').props['aria-selected']).toBe(true);
    const html = renderToStaticMarkup(timelines(h.tree())[0]);
    expect(html).toContain('2026-12-01');
    expect(html).toContain('#2 方案论证');
    expect(html).toContain('#1 PRD/MRD');
    expect(html).toContain('日期待补');
    expect(html).not.toContain('#4 节点4');

    (findTab(h.tree(), '节点表').props.onClick as () => void)();
    await settle(h);
    expect(nodeTables(h.tree())).toHaveLength(1);
    expect(timelines(h.tree())).toHaveLength(0);
    expect(toggleLabels(h.tree())).toHaveLength(2);
    expect(
      collectElements(h.tree()).filter((el) => el.type === AutoStrip),
    ).toHaveLength(1);
    const checkedAfter = collectElements(h.tree())
      .filter((el) => el.type === 'input' && el.props.type === 'checkbox')
      .map((el) => el.props.checked);
    expect(checkedAfter).toEqual(checkedBefore);
  });

  it('点击里程碑切回节点表并高亮定位约 2 秒，同时清掉可能筛掉目标的开关', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T04:00:00Z'));
    const { scrollIntoView, querySelector } = stubDom();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockedGetProject.mockResolvedValue(detail());
    mockedGetOperationLogs.mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      has_more: false,
    });

    const h = await mountDetailPage({ user: { ...memberUser, id: 2 } });
    checkInput(toggleLabels(h.tree())[0], true);
    await settle(h);
    checkInput(toggleLabels(h.tree())[1], true);
    await settle(h);
    (findTab(h.tree(), '时间线').props.onClick as () => void)();
    await settle(h);

    const target = timelineNodes().find((item) => item.node_no === 1)!;
    (timelines(h.tree())[0].props.onSelect as (node: ProjectNode) => void)(target);
    await settle(h);
    expect(nodeTables(h.tree())).toHaveLength(1);
    expect(nodeTables(h.tree())[0].props.focusedNodeNo).toBe(1);
    const checked = collectElements(h.tree())
      .filter((el) => el.type === 'input' && el.props.type === 'checkbox')
      .map((el) => el.props.checked);
    expect(checked).toEqual([false, false]);
    expect(querySelector).toHaveBeenCalledWith('[data-node-no="1"]');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });

    vi.advanceTimersByTime(FOCUS_HIGHLIGHT_MS);
    await settle(h);
    expect(nodeTables(h.tree())[0].props.focusedNodeNo).toBeNull();
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('目标节点已不存在时走既有提示', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T04:00:00Z'));
    stubDom();
    mockedGetProject.mockResolvedValue(detail());
    mockedGetOperationLogs.mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      has_more: false,
    });

    const h = await mountDetailPage();
    (findTab(h.tree(), '时间线').props.onClick as () => void)();
    await settle(h);
    const ghost = { ...realNode(1), node_no: 99, status: '已完成' as const, actual_date: '2026-12-05' };
    (timelines(h.tree())[0].props.onSelect as (node: ProjectNode) => void)(ghost);
    await settle(h);
    expect(nodeTables(h.tree())).toHaveLength(1);
    expect(nodeTables(h.tree())[0].props.focusedNodeNo).toBeNull();
    expect(collectElements(h.tree()).filter((el) => el.type === FocusMissingNotice)).toHaveLength(1);
  });
});
