import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import type { ProjectNode } from '../api/types';
import ProjectDetailPage, {
  NODE_PLAN_LABEL,
  NodeProgressCell,
  buildNodeProgressPatch,
  TOAST_MS,
  buildDraftPatch,
  buildNodePlanPatch,
  buildProjectPatch,
  changedProjectFields,
  draftDiffers,
  draftFromProject,
  editableProjectFields,
  formatLogTime,
  friendlyDetailError,
  fromDateInputValue,
  groupNodesByPhase,
  isNodeOverdue,
  isValidIsoDate,
  needsStopConfirm,
  nodePlanAriaLabel,
  nodePlanDisplay,
  nodeProgressDisplay,
  normalizeOwnerInput,
  shanghaiToday,
  toDateInputValue,
} from './ProjectDetailPage';
import type { ProjectRow } from '../api/types';

function projectRow(overrides: Partial<ProjectRow> = {}): ProjectRow {
  return {
    id: 1,
    project_no: 'P-0001',
    name: '假项目',
    model: 'M-1',
    status: '进行中',
    owner: '张三',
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
    owner_role: '岗位',
    owner_name: ownerName,
    status: '未开始',
    plan_start_date: null,
    plan_date: null,
    actual_date: null,
  };
}

describe('friendlyDetailError', () => {
  it('maps project_stopped / 409 to Chinese', () => {
    expect(friendlyDetailError(new ApiError(409, { detail: 'project_stopped' }))).toBe(
      '项目已停止，不能再修改',
    );
    expect(friendlyDetailError(new ApiError(409, null))).toBe('项目已停止，不能再修改');
  });

  it('recognizes confirm_required and never leaks the code', () => {
    const message = friendlyDetailError(new ApiError(422, { detail: 'confirm_required' }));
    expect(message).toContain('确认');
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
      'status',
      'plan_start_date',
      'plan_finish_date',
      'actual_finish_date',
      'risk_note',
      'next_follow_up',
    ];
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

  it('builds node plan_start_date patch with null clearing and date validation', () => {
    expect(buildNodePlanPatch('2026-12-10')).toEqual({
      patch: { plan_start_date: '2026-12-10' },
    });
    expect(buildNodePlanPatch('')).toEqual({ patch: { plan_start_date: null } });
    expect(buildNodePlanPatch('   ')).toEqual({ patch: { plan_start_date: null } });
    expect(buildNodePlanPatch('2026-02-30')).toEqual({
      error: '计划开始日格式应为 YYYY-MM-DD',
    });
    expect(buildNodePlanPatch('2026/12/10')).toEqual({
      error: '计划开始日格式应为 YYYY-MM-DD',
    });
  });

  it('exposes node plan start column label, aria-label and empty display', () => {
    expect(NODE_PLAN_LABEL).toBe('计划开始日');
    expect(nodePlanAriaLabel(4)).toBe('节点 4 计划开始日');
    expect(nodePlanDisplay(node(4, 'EVT'))).toBe('—');
    expect(nodePlanDisplay({ ...node(4, 'EVT'), plan_start_date: '2026-12-10' })).toBe(
      '2026-12-10',
    );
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


describe('node progress% entry', () => {
  it('builds valid progress patches and clears empty input', () => {
    expect(buildNodeProgressPatch('0')).toEqual({ patch: { node_progress: 0 } });
    expect(buildNodeProgressPatch('50')).toEqual({ patch: { node_progress: 50 } });
    expect(buildNodeProgressPatch('100')).toEqual({ patch: { node_progress: 100 } });
    expect(buildNodeProgressPatch(' 42 ')).toEqual({ patch: { node_progress: 42 } });
    expect(buildNodeProgressPatch('')).toEqual({ patch: { node_progress: null } });
    expect(buildNodeProgressPatch('   ')).toEqual({ patch: { node_progress: null } });
  });

  it('rejects non-integers and out-of-range values', () => {
    const error = { error: '节点进度需为 0–100 的整数' };
    for (const raw of ['101', '-1', '1.5', 'abc', '+5', '1e2', '50%', '4 2']) {
      expect(buildNodeProgressPatch(raw)).toEqual(error);
    }
  });

  it('derives display text by status and value', () => {
    expect(nodeProgressDisplay({ status: '已完成', node_progress: 40 })).toBe('100%');
    expect(nodeProgressDisplay({ status: '不适用', node_progress: 40 })).toBe('—');
    expect(nodeProgressDisplay({ status: '进行中', node_progress: 0 })).toBe('0%');
    expect(nodeProgressDisplay({ status: '进行中', node_progress: 75 })).toBe('75%');
    expect(nodeProgressDisplay({ status: '进行中', node_progress: null })).toBe('—');
    expect(nodeProgressDisplay({ status: '未开始' })).toBe('—');
  });

  const cellProps = {
    stopped: false,
    editing: false,
    inputValue: '',
    disabled: false,
    onStart: () => undefined,
    onChange: () => undefined,
    onBlur: () => undefined,
    onSaveKey: () => undefined,
    onCancelKey: () => undefined,
  };

  function cellHtml(
    overrides: Partial<Omit<Parameters<typeof NodeProgressCell>[0], 'node'>> & { node: ProjectNode },
  ) {
    return renderToStaticMarkup(
      <table>
        <tbody>
          <tr>
            <NodeProgressCell {...cellProps} {...overrides} />
          </tr>
        </tbody>
      </table>,
    );
  }

  it('renders completed and not-applicable nodes as readonly', () => {
    const done = cellHtml({ node: { ...node(4, 'EVT'), status: '已完成', node_progress: 20 } });
    expect(done).toContain('>100%</span>');
    expect(done).not.toContain('<button');
    expect(done).not.toContain('<input');

    const na = cellHtml({ node: { ...node(5, 'EVT'), status: '不适用', node_progress: 20 } });
    expect(na).toContain('class="muted">—</span>');
    expect(na).not.toContain('<button');
    expect(na).not.toContain('<input');
  });

  it('renders stopped project nodes readonly even while in progress', () => {
    const html = cellHtml({
      node: { ...node(4, 'EVT'), status: '进行中', node_progress: 30 },
      stopped: true,
    });
    expect(html).toContain('>30%</span>');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('<input');
  });

  it('renders editable value or dash as a clickable button with aria-label', () => {
    const value = cellHtml({
      node: { ...node(4, 'EVT'), status: '进行中', node_progress: 45 },
    });
    expect(value).toContain('<button');
    expect(value).toContain('n-owner is-edit');
    expect(value).toContain('aria-label="节点 4 节点进度%"');
    expect(value).toContain('>45%</span>');
    expect(value).not.toContain('title=');

    const empty = cellHtml({ node: { ...node(6, 'EVT'), status: '未开始', node_progress: null } });
    expect(empty).toContain('<button');
    expect(empty).toContain('aria-label="节点 6 节点进度%"');
    expect(empty).toContain('>—</span>');

    const disabled = cellHtml({
      node: { ...node(4, 'EVT'), status: '进行中', node_progress: 45 },
      disabled: true,
    });
    expect(disabled).toContain('disabled=""');
  });

  it('renders the inline input with numeric inputMode and error alert', () => {
    const html = cellHtml({
      node: { ...node(4, 'EVT'), status: '进行中', node_progress: 45 },
      editing: true,
      inputValue: '120',
      error: '节点进度需为 0–100 的整数',
    });
    expect(html).toContain('class="n-owner-input"');
    expect(html).toContain('type="text"');
    expect(html).toMatch(/inputmode="numeric"/i);
    expect(html).toContain('aria-label="节点 4 节点进度%"');
    expect(html).toContain('value="120"');
    expect(html).toContain('autofocus=""');
    expect(html).toContain('class="node-error" role="alert"');
    expect(html).toContain('节点进度需为 0–100 的整数');
    expect(html).not.toContain('<button');
  });

  it('wires input key handlers: Enter saves, Escape cancels and stops propagation', () => {
    const onSaveKey = vi.fn();
    const onCancelKey = vi.fn();
    const onStart = vi.fn();
    const onBlur = vi.fn();
    const el = NodeProgressCell({
      ...cellProps,
      node: { ...node(4, 'EVT'), status: '进行中', node_progress: 45 },
      editing: true,
      inputValue: '50',
      onSaveKey,
      onCancelKey,
      onStart,
      onBlur,
    });
    const input = el.props.children[0] as {
      props: {
        onKeyDown: (e: {
          key: string;
          preventDefault: () => void;
          stopPropagation: () => void;
        }) => void;
      };
    };
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    input.props.onKeyDown({ key: 'Enter', preventDefault, stopPropagation });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onSaveKey).toHaveBeenCalledTimes(1);
    expect(onCancelKey).not.toHaveBeenCalled();

    preventDefault.mockClear();
    input.props.onKeyDown({ key: 'Escape', preventDefault, stopPropagation });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onCancelKey).toHaveBeenCalledTimes(1);
  });

  it('wires the cell button click to onStart', () => {
    const onStart = vi.fn();
    const el = NodeProgressCell({
      ...cellProps,
      node: { ...node(4, 'EVT'), status: '进行中', node_progress: 45 },
      onStart,
    });
    const button = el.props.children[0] as { props: { onClick: () => void } };
    button.props.onClick();
    expect(onStart).toHaveBeenCalledTimes(1);
  });
});
