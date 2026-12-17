import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import type { ProjectNode } from '../api/types';
import ProjectDetailPage, {
  buildProjectPatch,
  editableProjectFields,
  friendlyDetailError,
  fromDateInputValue,
  groupNodesByPhase,
  needsStopConfirm,
  normalizeOwnerInput,
  toDateInputValue,
} from './ProjectDetailPage';

function node(nodeNo: number, phase: ProjectNode['phase'], ownerName = '张三'): ProjectNode {
  return {
    node_no: nodeNo,
    name: `节点${nodeNo}`,
    phase,
    owner_role: '岗位',
    owner_name: ownerName,
    status: '未开始',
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
    expect(buildProjectPatch('actual_finish_date', '2026-12-30')).toEqual({
      patch: { actual_finish_date: '2026-12-30' },
    });
    expect(buildProjectPatch('next_follow_up', '2027-01-05')).toEqual({
      patch: { next_follow_up: '2027-01-05' },
    });
    expect(buildProjectPatch('risk_note', '')).toEqual({ patch: { risk_note: '' } });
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
