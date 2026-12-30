import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, patchNode, previewDing, sendDing } from '../api/client';
import type { Account, AuthUser, DingPreviewItem, Phase, PhaseProgress, ProjectNode, StaffOption } from '../api/types';
import { OWNER_ROLES } from '../api/types';
import OwnerCombo from '../components/OwnerCombo';
import DateBox, { parseLoose } from '../components/DateBox';
import DateRangeField from '../components/DateRangeField';
import InlineDateRange from '../components/InlineDateRange';
import ProjectNodeTable, {
  nodeDatePairError,
  nodeDomId,
  nodeProgressCheck,
  nodeProgressText,
} from './ProjectNodeTable';
import { collectElements, createHookHarness, type TestElement } from '../test-utils/hookHarness';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, patchNode: vi.fn(), previewDing: vi.fn(), sendDing: vi.fn() };
});

const mockedPatchNode = vi.mocked(patchNode);
const mockedPreviewDing = vi.mocked(previewDing);
const mockedSendDing = vi.mocked(sendDing);

beforeEach(() => {
  mockedPatchNode.mockReset();
  mockedPreviewDing.mockReset();
  mockedPreviewDing.mockResolvedValue({ sender_name: '', today: '', items: [] });
  mockedSendDing.mockReset();
});

const admin: AuthUser = {
  id: 1,
  username: 'admin',
  display_name: '管理员',
  job_role: '产品经理',
  role: 'admin',
  must_change_password: false,
  onboarding_completed: true,
};
const member: AuthUser = { ...admin, id: 1, username: 'zhangsan', display_name: '张三', role: 'member' };
const otherMember: AuthUser = { ...member, id: 2, username: 'lisi', display_name: '李四' };

const accounts: Account[] = [
  { id: 1, username: 'zhangsan', display_name: '张三', job_role: '产品经理', role: 'member', is_active: true, must_change_password: false, last_login_at: null },
  { id: 2, username: 'lisi', display_name: '李四', job_role: '品质主管', role: 'member', is_active: true, must_change_password: false, last_login_at: null },
  ...Array.from({ length: 8 }, (_, i) => ({
    id: 10 + i,
    username: `user${i}`,
    display_name: `用户${i}`,
    job_role: '部门经理',
    role: 'member' as const,
    is_active: true,
    must_change_password: false,
    last_login_at: null,
  })),
];

function node(overrides: Partial<ProjectNode> = {}): ProjectNode {
  return {
    node_no: 1,
    name: '需求评审',
    phase: '立项',
    owner_role: '产品经理',
    owner_name: '张三',
    owner_account_id: 1,
    updated_by: null,
    status: '进行中',
    plan_start_date: '2026-12-01',
    plan_date: '2026-12-10',
    actual_start_date: null,
    actual_date: null,
    node_progress: 40,
    material_url: null,
    reviewer_account_id: null,
    reviewer_name: null,
    ...overrides,
  };
}

function makeGroups(nodes: ProjectNode[] = [node()]): { phase: Phase; nodes: ProjectNode[] }[] {
  return [{ phase: '立项', nodes }];
}

const phaseProgress: Record<Phase, PhaseProgress> = {
  立项: { completed: 0, applicable: 1 },
  EVT: { completed: 0, applicable: 0 },
  DVT: { completed: 0, applicable: 0 },
};

function byId(tree: TestElement, id: string): TestElement {
  const el = collectElements(tree).find((item) => item.props.id === id);
  if (!el) throw new Error(`element #${id} not found`);
  return el;
}

function allByClass(tree: TestElement, cls: string): TestElement[] {
  return collectElements(tree).filter((item) =>
    String(item.props.className ?? '').split(/\s+/).includes(cls),
  );
}

function click(el: TestElement) {
  (el.props.onClick as ((event?: unknown) => void) | undefined)?.({
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    target: {},
    currentTarget: {},
  });
}

function key(el: TestElement, keyName: string, extra: Record<string, unknown> = {}) {
  (el.props.onKeyDown as ((event: unknown) => void) | undefined)?.({
    key: keyName,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...extra,
  });
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

function tableHarness(props: Partial<Parameters<typeof ProjectNodeTable>[0]> = {}) {
  const showToast = vi.fn();
  const onSaved = vi.fn();
  const onEdit = vi.fn();
  const h = createHookHarness(ProjectNodeTable, {
    groups: makeGroups(),
    phaseProgress,
    stopped: false,
    today: '2026-12-22',
    projectId: 7,
    accounts,
    user: admin,
    member: false,
    onEdit,
    onSaved,
    showToast,
    ...props,
  });
  return { ...h, showToast, onSaved, onEdit };
}

describe('node inline helpers', () => {
  it('formats progress, validates progress with exact messages and date pairs', () => {
    expect(nodeDomId(7, 1)).toBe('p7-n1');
    expect(nodeProgressText(node({ node_progress: 40 }))).toBe('40%');
    expect(nodeProgressText(node({ status: '已完成', node_progress: 40 }))).toBe('100%');
    expect(nodeProgressText(node({ status: '不适用', node_progress: 40 }))).toBe('—');
    expect(nodeProgressText(node({ node_progress: null }))).toBe('—');
    expect(nodeProgressCheck('')).toEqual({
      value: null,
      error: '节点进度不能为空：请填写 0–100 的整数，如 60（当前为空）',
    });
    expect(nodeProgressCheck('6.5')).toEqual({
      value: null,
      error: '节点进度须为 0–100 的整数：请填写 0 到 100 之间的整数，如 60（当前输入 6.5）',
    });
    expect(nodeProgressCheck('101')).toEqual({
      value: null,
      error: '节点进度须在 0–100 之间：请填写 0 到 100 的整数（当前输入 101）',
    });
    expect(nodeProgressCheck('60')).toEqual({ value: 60, error: '' });
    const n = node();
    expect(nodeDatePairError(n, 'planEnd', '2026-11-30')).toBe(
      '计划完成日不能早于计划开始日：请改到 2026-12-01 或之后（当前输入 2026-11-30）',
    );
    expect(nodeDatePairError(n, 'planStart', '2026-12-11')).toBe(
      '计划开始日不能晚于计划完成日：请改到 2026-12-10 或之前（当前输入 2026-12-11）',
    );
    expect(nodeDatePairError(node({ plan_date: null, actual_date: '2026-12-05' }), 'planStart', '2026-12-06')).toBe(
      '计划开始日不能晚于实际完成日：请改到 2026-12-05 或之前（当前输入 2026-12-06）',
    );
    expect(nodeDatePairError(node({ plan_date: null }), 'actualEnd', '2026-11-30')).toBe(
      '实际完成日不能早于计划开始日：请改到 2026-12-01 或之后（当前输入 2026-11-30）',
    );
  });

  it('parses loose dates and rejects invalid formats in DateBox', () => {
    expect(parseLoose('')).toBe('');
    expect(parseLoose('2026/12/5')).toBe('2026-12-05');
    expect(parseLoose('20261205')).toBe('2026-12-05');
    expect(parseLoose('2026年12月5日')).toBe('2026-12-05');
    expect(parseLoose('2026-13-40')).toBeNull();
    expect(parseLoose('abc')).toBeNull();
    const h = createHookHarness(DateBox, {
      id: 'd',
      value: '2026-12-01',
      onCommit: vi.fn(),
    });
    (byId(h.tree(), 'd').props.onChange as (event: unknown) => void)({ target: { value: 'bad' } });
    h.render();
    key(byId(h.tree(), 'd'), 'Enter');
    h.render();
    expect(
      collectElements(h.tree()).some(
        (el) => el.props.className === 'mf-err' && el.props.children === '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「bad」）',
      ),
    ).toBe(true);
  });

  it('portals inline DateBox panel to document.body', () => {
    const g = globalThis as unknown as { document?: { body: { nodeType: number } } };
    const prev = g.document;
    const body = { nodeType: 1 };
    g.document = { body };
    const hasPortal = (node: TestElement) => {
      const raw = node.props.children as unknown;
      const list = (Array.isArray(raw) ? raw : [raw]) as { containerInfo?: unknown }[];
      return list.some((child) => child?.containerInfo === body);
    };
    try {
      const inline = createHookHarness(DateBox, {
        id: 'd-inline',
        value: '2026-12-01',
        inline: true,
        onCommit: vi.fn(),
      });
      expect(hasPortal(inline.tree())).toBe(true);
      const normal = createHookHarness(DateBox, {
        id: 'd-normal',
        value: '2026-12-01',
        onCommit: vi.fn(),
      });
      expect(hasPortal(normal.tree())).toBe(false);
    } finally {
      if (prev === undefined) delete g.document;
      else g.document = prev;
    }
  });
});

describe('ProjectNodeTable layout and permissions', () => {
  it('renders full YYYY-MM-DD dates in all four date cells for editable and read-only rows', () => {
    const dates = {
      plan_start_date: '2026-09-27',
      plan_date: '2026-09-28',
      actual_start_date: '2026-12-23',
      actual_date: '2026-12-30',
    };
    const props = {
      groups: makeGroups([node(dates)]),
      phaseProgress,
      today: '2026-12-22',
      projectId: 7,
      accounts,
      user: admin,
      member: false,
      onEdit: () => undefined,
    };
    const editable = renderToStaticMarkup(<ProjectNodeTable {...props} stopped={false} />);
    expect((editable.match(/<div class="ncell n-date"/g) ?? []).length).toBe(4);
    expect(editable).toContain('class="nv edit" id="nf-p7-n1-planStart"');
    for (const value of Object.values(dates)) {
      expect(editable).toContain(`<span class="v-txt">${value}</span>`);
    }

    const readonly = renderToStaticMarkup(<ProjectNodeTable {...props} stopped={true} />);
    expect((readonly.match(/<div class="ncell n-date"/g) ?? []).length).toBe(4);
    expect(readonly).toContain('class="nv ro" id="nf-p7-n1-planStart"');
    expect(readonly).not.toContain('class="nv edit"');
    for (const value of Object.values(dates)) {
      expect(readonly).toContain(`<span class="v-txt">${value}</span>`);
    }
  });

  it('renders 9 columns, owner name + role cell, no row click handler and admin edit button', () => {
    const onEdit = vi.fn();
    const html = renderToStaticMarkup(
      <ProjectNodeTable
        groups={makeGroups()}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-22"
        projectId={7}
        accounts={accounts}
        user={admin}
        member={false}
        onEdit={onEdit}
      />,
    );
    const headers = ['序号', '节点名称', '节点负责人', '状态', '节点进度%', '计划开始日', '计划完成日', '实际开始日期', '实际完成日', '操作'];
    let last = -1;
    for (const label of headers) {
      const index = html.indexOf(`>${label}</div>`);
      expect(index, label).toBeGreaterThan(last);
      last = index;
    }
    expect(html).toContain('class="ncell ncell-owner n-owner"');
    expect(html).toContain('class="role-dot">· </span>');
    expect(html).toContain('class="badge nd-run"');
    expect(html).toContain('class="mini-btn node-edit-btn"');
    expect(html).toContain('data-node="p7-n1"');
    expect(html).toContain('aria-label="修改节点负责人"');

    const h = tableHarness();
    const rows = allByClass(h.tree(), 'nrow').filter((el) => el.props['data-node'] === 'p7-n1');
    expect(rows).toHaveLength(1);
    expect(rows[0].props.onClick).toBeUndefined();
  });

  it('member edits own node only 5 fields, admin-only owner/role readonly spans', () => {
    const ownHtml = renderToStaticMarkup(
      <ProjectNodeTable
        groups={makeGroups()}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-22"
        projectId={7}
        accounts={accounts}
        user={member}
        member
        onEdit={vi.fn()}
      />,
    );
    expect(ownHtml).toContain('class="mini-btn node-edit-btn"');
    expect(ownHtml).toContain('class="nv ro" id="nf-p7-n1-owner"');
    expect(ownHtml).toContain('class="nv ro" id="nf-p7-n1-role"');
    for (const field of ['status', 'progress', 'planStart', 'planEnd', 'actualStart', 'actualEnd']) {
      expect(ownHtml).toContain(`class="nv edit" id="nf-p7-n1-${field}"`);
    }

    const otherHtml = renderToStaticMarkup(
      <ProjectNodeTable
        groups={makeGroups()}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-22"
        projectId={7}
        accounts={accounts}
        user={otherMember}
        member
        onEdit={vi.fn()}
      />,
    );
    expect(otherHtml).not.toContain('class="nv edit"');
    expect(otherHtml).not.toContain('node-edit-btn');

    const stoppedHtml = renderToStaticMarkup(
      <ProjectNodeTable
        groups={makeGroups()}
        phaseProgress={phaseProgress}
        stopped
        today="2026-12-22"
        projectId={7}
        accounts={accounts}
        user={admin}
        member={false}
        onEdit={vi.fn()}
      />,
    );
    expect(stoppedHtml).not.toContain('node-edit-btn');
    expect(stoppedHtml).not.toContain('class="nv edit"');
    expect((stoppedHtml.match(/class="nv ro"/g) ?? []).length).toBeGreaterThanOrEqual(7);
  });

  it('opens full node edit dialog only via operation column button', () => {
    const h = tableHarness();
    const row = allByClass(h.tree(), 'nrow').find((el) => el.props['data-node'] === 'p7-n1')!;
    expect(row.props.onClick).toBeUndefined();
    const btn = collectElements(h.tree()).find((el) => el.props.className === 'mini-btn node-edit-btn')!;
    click(btn);
    expect(h.onEdit).toHaveBeenCalledWith(expect.objectContaining({ node_no: 1 }));

    const own = tableHarness({ user: member, member: true });
    const ownBtn = collectElements(own.tree()).find(
      (el) => el.props.className === 'mini-btn node-edit-btn',
    )!;
    click(ownBtn);
    expect(own.onEdit).toHaveBeenCalledWith(expect.objectContaining({ node_no: 1 }));
  });

  it('shows empty owner/role and progress states as specified', () => {
    const html = renderToStaticMarkup(
      <ProjectNodeTable
        groups={makeGroups([
          node({ owner_name: '', owner_role: '', node_progress: null, status: '未开始' }),
          node({ node_no: 2, name: 'n2', status: '已完成', node_progress: 80 }),
          node({ node_no: 3, name: 'n3', status: '不适用', node_progress: 30 }),
        ])}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-22"
        projectId={7}
        accounts={accounts}
        user={admin}
        member={false}
      />,
    );
    expect(html).toContain('class="empty-v">未指定</span>');
    expect(html).toContain('class="empty-v">未指定岗位</span>');
    expect(html).toContain('100%');
    expect(html).toContain('class="empty-v">—</span>');
  });

  it('marks only the focused interactive row with nrow is-focused', () => {
    const h = tableHarness({
      groups: makeGroups([node({ node_no: 4 }), node({ node_no: 5, name: '节点5' })]),
      focusedNodeNo: 4,
    });
    const rows = allByClass(h.tree(), 'nrow').filter((el) =>
      String(el.props['data-node']).startsWith('p7-n'),
    );
    expect(rows.map((el) => el.props['data-node'])).toEqual(['p7-n4', 'p7-n5']);
    expect(rows[0].props.className).toBe('nrow is-focused');
    expect(rows[1].props.className).toBe('nrow');

    const html = renderToStaticMarkup(
      <ProjectNodeTable
        groups={makeGroups([node({ node_no: 4 }), node({ node_no: 5, name: '节点5' })])}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-22"
        projectId={7}
        accounts={accounts}
        user={admin}
        member={false}
        focusedNodeNo={4}
      />,
    );
    expect(html).toContain('class="nrow is-focused"');
    expect((html.match(/is-focused/g) ?? []).length).toBe(1);
  });
});

describe('ProjectNodeTable inline editing', () => {
  it('owner inline constructs OwnerCombo with immediate open/prefill and saves account pick/clear/manual with toast', async () => {
    const updated = node({ owner_name: '李四', owner_role: '品质主管', owner_account_id: 2 });
    mockedPatchNode.mockResolvedValue(updated);
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n1-owner'));
    h.render();
    const combo = collectElements(h.tree()).find((el) => el.props.inputId === 'node-inline-owner');
    expect(combo).toBeTruthy();
    expect(combo?.props.mode).toBe('inline');
    expect(combo?.props.ariaLabel).toBe('节点负责人');
    expect(combo?.props.selected).toEqual({ name: '张三', role: '产品经理', isAccount: true });
    (combo?.props.onPick as (name: string, role: string | null, isAccount: boolean) => void)('李四', '品质主管', true);
    await flush();
    h.render();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
      owner_name: '李四',
      owner_role: '品质主管',
      owner_account_id: 2,
    });
    expect(h.showToast).toHaveBeenCalledWith('已保存');
    expect(h.onSaved).toHaveBeenCalledWith(expect.objectContaining({ owner_name: '李四' }));
    expect(collectElements(h.tree()).some((el) => el.props.inputId === 'node-inline-owner')).toBe(false);

    mockedPatchNode.mockReset();
    mockedPatchNode.mockResolvedValue(node({ owner_name: '手填人', owner_role: '产品经理', owner_account_id: null }));
    const h2 = tableHarness();
    click(byId(h2.tree(), 'nf-p7-n1-owner'));
    h2.render();
    const combo2 = collectElements(h2.tree()).find((el) => el.props.inputId === 'node-inline-owner');
    (combo2?.props.onPick as (name: string, role: string | null, isAccount: boolean) => void)('手填人', null, false);
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
      owner_name: '手填人',
      owner_role: '产品经理',
      owner_account_id: null,
    });
    expect(h2.showToast).toHaveBeenCalledWith('已保存');

    mockedPatchNode.mockReset();
    mockedPatchNode.mockResolvedValue(node({ owner_name: '', owner_role: '产品经理', owner_account_id: null }));
    const h3 = tableHarness();
    click(byId(h3.tree(), 'nf-p7-n1-owner'));
    h3.render();
    const combo3 = collectElements(h3.tree()).find((el) => el.props.inputId === 'node-inline-owner');
    (combo3?.props.onClear as () => void)();
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
      owner_name: '',
      owner_role: '产品经理',
      owner_account_id: null,
    });
    expect(h3.showToast).toHaveBeenCalledWith('已保存');

    const h4 = tableHarness();
    click(byId(h4.tree(), 'nf-p7-n1-owner'));
    h4.render();
    const combo4 = collectElements(h4.tree()).find((el) => el.props.inputId === 'node-inline-owner');
    (combo4?.props.onCancel as () => void)();
    h4.render();
    expect(collectElements(h4.tree()).some((el) => el.props.inputId === 'node-inline-owner')).toBe(false);
    expect(mockedPatchNode).toHaveBeenCalledTimes(1);
  });

  it('owner inline forwards staff options and saves linked or unlinked staff picks', async () => {
    const staffOptions: StaffOption[] = [
      {
        id: 21,
        name: '员工丁',
        job_role: '结构工程师',
        system_role: '品质主管',
        department: '生产部',
        account_id: 8,
      },
      {
        id: 22,
        name: '员工丙',
        job_role: '结构工程师',
        system_role: '非系统岗位',
        department: '外协部',
        account_id: null,
      },
    ];
    mockedPatchNode.mockResolvedValue(
      node({ owner_name: '员工丁', owner_role: '品质主管', owner_account_id: 8 }),
    );
    const h = tableHarness({ staffOptions });
    click(byId(h.tree(), 'nf-p7-n1-owner'));
    h.render();
    const combo = collectElements(h.tree()).find((el) => el.props.inputId === 'node-inline-owner');
    expect(combo?.props.staffOptions).toEqual(staffOptions);
    (
      combo?.props.onPick as (
        name: string,
        role: string | null,
        isAccount: boolean,
        accountId?: number | null,
      ) => void
    )('员工丁', '品质主管', true, 8);
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
      owner_name: '员工丁',
      owner_role: '品质主管',
      owner_account_id: 8,
    });

    mockedPatchNode.mockReset();
    mockedPatchNode.mockResolvedValue(
      node({ owner_name: '员工丙', owner_role: '产品经理', owner_account_id: null }),
    );
    const h2 = tableHarness({ staffOptions });
    click(byId(h2.tree(), 'nf-p7-n1-owner'));
    h2.render();
    const combo2 = collectElements(h2.tree()).find((el) => el.props.inputId === 'node-inline-owner');
    (
      combo2?.props.onPick as (
        name: string,
        role: string | null,
        isAccount: boolean,
        accountId?: number | null,
      ) => void
    )('员工丙', null, false, null);
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
      owner_name: '员工丙',
      owner_role: '产品经理',
      owner_account_id: null,
    });
  });

  it('owner combo lists all options with fixed hand-fill entry and no more hint, no .op-sub', () => {
    const manyAccounts = [...accounts];
    const html = renderToStaticMarkup(
      <OwnerCombo
        mode="inline"
        inputId="node-inline-owner"
        ariaLabel="节点负责人"
        accounts={manyAccounts}
        selected={{ name: '', role: '产品经理', isAccount: false }}
        defaultRole="产品经理"
        onPick={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    expect(html).not.toContain('op-sub');
    expect(html).toContain('id="node-inline-owner"');
    expect(html).toContain('aria-label="节点负责人"');
    expect((html.match(/class="op-opt/g) ?? []).length).toBe(manyAccounts.length + 1);
    expect(html).toContain('找不到？直接手填');
    expect(html).not.toContain('还有');
  });

  it('role inline uses custom popup, skips same value, saves changed and supports keyboard', async () => {
    mockedPatchNode.mockResolvedValue(node({ owner_role: OWNER_ROLES[1] }));
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n1-role'));
    h.render();
    const trigger = byId(h.tree(), 'nf-p7-n1-role');
    expect(trigger.props['aria-expanded']).toBe('true');
    expect(trigger.props['aria-activedescendant']).toBe('npop-p7-n1-role-o0');
    const pop = byId(h.tree(), 'npop-p7-n1-role');
    expect(pop.props.role).toBe('listbox');
    expect(pop.props['aria-label']).toBe('岗位');
    const opts = collectElements(pop).filter((el) => el.props.role === 'option');
    expect(opts).toHaveLength(OWNER_ROLES.length);
    click(opts[0]);
    h.render();
    expect(mockedPatchNode).not.toHaveBeenCalled();
    expect(collectElements(h.tree()).some((el) => el.props.id === 'npop-p7-n1-role')).toBe(false);
    click(byId(h.tree(), 'nf-p7-n1-role'));
    h.render();
    const pop2 = byId(h.tree(), 'npop-p7-n1-role');
    key(pop2, 'ArrowDown');
    h.render();
    key(byId(h.tree(), 'npop-p7-n1-role'), 'Enter');
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, { owner_role: OWNER_ROLES[1] });
    expect(h.showToast).toHaveBeenCalledWith('已保存');

    const h2 = tableHarness();
    click(byId(h2.tree(), 'nf-p7-n1-role'));
    h2.render();
    key(byId(h2.tree(), 'npop-p7-n1-role'), 'Escape');
    h2.render();
    expect(collectElements(h2.tree()).some((el) => el.props.id === 'npop-p7-n1-role')).toBe(false);
    expect(byId(h2.tree(), 'nf-p7-n1-role').props['aria-expanded']).toBe('false');
    expect(mockedPatchNode).toHaveBeenCalledTimes(1);
  });

  it('status inline saves values, forces progress rules, skips same value and supports keyboard', async () => {
    mockedPatchNode.mockResolvedValue(node({ status: '已完成', node_progress: 100 }));
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n1-status'));
    h.render();
    const pop = byId(h.tree(), 'npop-p7-n1-status');
    expect(pop.props.role).toBe('listbox');
    expect(pop.props['aria-label']).toBe('节点状态');
    const opts = collectElements(pop).filter((el) => el.props.role === 'option');
    expect(opts.map((o) => o.props['data-val'])).toEqual(['未开始', '进行中', '已完成', '不适用']);
    expect(collectElements(pop).some((el) => String(el.props.className).includes('badge nd-run'))).toBe(true);
    click(opts[2]);
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, { status: '已完成', node_progress: 100 });
    expect(h.showToast).toHaveBeenCalledWith('已保存 · 已完成节点进度固定 100%');

    mockedPatchNode.mockReset();
    mockedPatchNode.mockResolvedValue(node({ status: '不适用', node_progress: null }));
    const h2 = tableHarness();
    click(byId(h2.tree(), 'nf-p7-n1-status'));
    h2.render();
    const opts2 = collectElements(byId(h2.tree(), 'npop-p7-n1-status')).filter((el) => el.props.role === 'option');
    click(opts2[3]);
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, { status: '不适用', node_progress: null });
    expect(h2.showToast).toHaveBeenCalledWith('已保存');

    mockedPatchNode.mockReset();
    mockedPatchNode.mockResolvedValue(node({ status: '进行中', node_progress: 0 }));
    const h3 = tableHarness({ groups: makeGroups([node({ status: '未开始', node_progress: null })]) });
    click(byId(h3.tree(), 'nf-p7-n1-status'));
    h3.render();
    const opts3 = collectElements(byId(h3.tree(), 'npop-p7-n1-status')).filter((el) => el.props.role === 'option');
    click(opts3[1]);
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, { status: '进行中', node_progress: 0 });

    mockedPatchNode.mockReset();
    const h4 = tableHarness();
    click(byId(h4.tree(), 'nf-p7-n1-status'));
    h4.render();
    const opts4 = collectElements(byId(h4.tree(), 'npop-p7-n1-status')).filter((el) => el.props.role === 'option');
    click(opts4[1]);
    h4.render();
    expect(mockedPatchNode).not.toHaveBeenCalled();

    const h5 = tableHarness();
    click(byId(h5.tree(), 'nf-p7-n1-status'));
    h5.render();
    key(byId(h5.tree(), 'npop-p7-n1-status'), 'Escape');
    h5.render();
    expect(collectElements(h5.tree()).some((el) => el.props.id === 'npop-p7-n1-status')).toBe(false);
  });

  it('progress inline validates exact messages, shows invalid without toast, saves valid value once', async () => {
    mockedPatchNode.mockResolvedValue(node({ node_progress: 60 }));
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n1-progress'));
    h.render();
    const input = byId(h.tree(), 'nin-p7-n1-progress');
    expect(input.props['aria-label']).toBe('节点进度%');
    expect(input.props['aria-expanded']).toBe('true');
    expect(input.props.value).toBe('40');
    (input.props.onChange as (event: unknown) => void)({ target: { value: '' } });
    h.render();
    key(byId(h.tree(), 'nin-p7-n1-progress'), 'Enter');
    h.render();
    expect(mockedPatchNode).not.toHaveBeenCalled();
    expect(
      collectElements(h.tree()).some(
        (el) => el.props.className === 'fld-err' && el.props.children === '节点进度不能为空：请填写 0–100 的整数，如 60（当前为空）',
      ),
    ).toBe(true);
    expect(String(byId(h.tree(), 'nin-p7-n1-progress').props.className)).toContain('invalid');
    expect(byId(h.tree(), 'nin-p7-n1-progress').props['aria-invalid']).toBe('true');
    expect(h.showToast).not.toHaveBeenCalled();

    (byId(h.tree(), 'nin-p7-n1-progress').props.onChange as (event: unknown) => void)({ target: { value: '6.5' } });
    h.render();
    key(byId(h.tree(), 'nin-p7-n1-progress'), 'Enter');
    h.render();
    expect(
      collectElements(h.tree()).some(
        (el) => el.props.className === 'fld-err' && el.props.children === '节点进度须为 0–100 的整数：请填写 0 到 100 之间的整数，如 60（当前输入 6.5）',
      ),
    ).toBe(true);
    (byId(h.tree(), 'nin-p7-n1-progress').props.onChange as (event: unknown) => void)({ target: { value: '101' } });
    h.render();
    expect(collectElements(h.tree()).some((el) => el.props.className === 'fld-err')).toBe(false);
    key(byId(h.tree(), 'nin-p7-n1-progress'), 'Enter');
    h.render();
    expect(
      collectElements(h.tree()).some(
        (el) => el.props.className === 'fld-err' && el.props.children === '节点进度须在 0–100 之间：请填写 0 到 100 的整数（当前输入 101）',
      ),
    ).toBe(true);

    (byId(h.tree(), 'nin-p7-n1-progress').props.onChange as (event: unknown) => void)({ target: { value: '60' } });
    h.render();
    key(byId(h.tree(), 'nin-p7-n1-progress'), 'Enter');
    await flush();
    h.render();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, { node_progress: 60 });
    expect(h.showToast).toHaveBeenCalledWith('已保存');
    expect(collectElements(h.tree()).some((el) => el.props.id === 'nin-p7-n1-progress')).toBe(false);

    mockedPatchNode.mockReset();
    mockedPatchNode.mockResolvedValue(node({ node_progress: 40 }));
    const h2 = tableHarness();
    click(byId(h2.tree(), 'nf-p7-n1-progress'));
    h2.render();
    (byId(h2.tree(), 'nin-p7-n1-progress').props.onChange as (event: unknown) => void)({ target: { value: '40' } });
    h2.render();
    key(byId(h2.tree(), 'nin-p7-n1-progress'), 'Enter');
    h2.render();
    expect(mockedPatchNode).not.toHaveBeenCalled();
    expect(h2.showToast).not.toHaveBeenCalled();

    const h3 = tableHarness({ groups: makeGroups([node({ status: '已完成', node_progress: 100 })]) });
    expect(byId(h3.tree(), 'nf-p7-n1-progress').props.className).toBe('nv ro');
    const h4 = tableHarness({ groups: makeGroups([node({ status: '不适用', node_progress: null })]) });
    expect(byId(h4.tree(), 'nf-p7-n1-progress').props.className).toBe('nv ro');
  });

  it('progress inline cancels on Escape without saving and saves on blur', async () => {
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n1-progress'));
    h.render();
    (byId(h.tree(), 'nin-p7-n1-progress').props.onChange as (event: unknown) => void)({ target: { value: '60' } });
    h.render();
    key(byId(h.tree(), 'nin-p7-n1-progress'), 'Escape');
    h.render();
    expect(collectElements(h.tree()).some((el) => el.props.id === 'nin-p7-n1-progress')).toBe(false);
    expect(mockedPatchNode).not.toHaveBeenCalled();

    mockedPatchNode.mockResolvedValue(node({ node_progress: 70 }));
    const h2 = tableHarness();
    click(byId(h2.tree(), 'nf-p7-n1-progress'));
    h2.render();
    (byId(h2.tree(), 'nin-p7-n1-progress').props.onChange as (event: unknown) => void)({ target: { value: '70' } });
    h2.render();
    (byId(h2.tree(), 'nin-p7-n1-progress').props.onBlur as () => void)();
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, { node_progress: 70 });
    expect(h2.showToast).toHaveBeenCalledWith('已保存');
  });

  it('node plan date cells open one shared range panel, save the pair once and validate or cancel', async () => {
    mockedPatchNode.mockResolvedValue(node({ plan_start_date: '2026-12-04', plan_date: '2026-12-08' }));
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n1-planStart'));
    h.render();
    let range = byId(h.tree(), 'ndfp-p7-n1-plan');
    expect(range.type).toBe(InlineDateRange);
    expect(range.props.startLabel).toBe('计划开始日');
    expect(range.props.endLabel).toBe('计划完成日');
    expect(range.props.startId).toBe('ndf-p7-n1-planStart');
    expect(range.props.endId).toBe('ndf-p7-n1-planEnd');
    expect(range.props.initialFocus).toBe('start');
    expect(range.props.anchorId).toBe('nf-p7-n1-planStart');
    expect(range.props.start).toBe('2026-12-01');
    expect(range.props.end).toBe('2026-12-10');
    expect(byId(h.tree(), 'nf-p7-n1-planStart').props['aria-expanded']).toBe('true');
    expect(byId(h.tree(), 'nf-p7-n1-planEnd').props['aria-expanded']).toBe('true');
    expect(byId(h.tree(), 'nf-p7-n1-actualStart').props['aria-expanded']).toBe('false');
    expect(byId(h.tree(), 'nf-p7-n1-planStart').props['aria-controls']).toBe('ndfp-p7-n1-plan');
    expect(byId(h.tree(), 'nf-p7-n1-planEnd').props['aria-controls']).toBe('ndfp-p7-n1-plan');
    (range.props.onChangeStart as (v: string) => void)('2026-12-03');
    h.render();
    range = byId(h.tree(), 'ndfp-p7-n1-plan');
    expect(range.props.start).toBe('2026-12-03');
    expect(mockedPatchNode).not.toHaveBeenCalled();
    (range.props.onRangeCommit as (s: string, e: string) => void)('2026-12-04', '2026-12-08');
    await flush();
    h.render();
    expect(mockedPatchNode).toHaveBeenCalledTimes(1);
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
      plan_start_date: '2026-12-04',
      plan_date: '2026-12-08',
    });
    expect(h.showToast).toHaveBeenCalledWith('已保存');
    expect(collectElements(h.tree()).some((el) => el.props.id === 'ndfp-p7-n1-plan')).toBe(false);

    mockedPatchNode.mockReset();
    const h2 = tableHarness();
    click(byId(h2.tree(), 'nf-p7-n1-planEnd'));
    h2.render();
    range = byId(h2.tree(), 'ndfp-p7-n1-plan');
    expect(range.type).toBe(InlineDateRange);
    expect(range.props.initialFocus).toBe('end');
    expect(range.props.anchorId).toBe('nf-p7-n1-planEnd');
    (range.props.onFieldCommit as (w: 'start' | 'end', v: string) => void)('end', '2026-11-30');
    h2.render();
    expect(mockedPatchNode).not.toHaveBeenCalled();
    expect(byId(h2.tree(), 'ndfp-p7-n1-plan')).toBeTruthy();
    const errs = collectElements(h2.tree())
      .filter((el) => el.props.className === 'fld-err')
      .map((el) => el.props.children);
    expect(errs).toContain(
      '计划完成日不能早于计划开始日：请改到 2026-12-01 或之后（当前输入 2026-11-30）',
    );
    expect(errs).toContain(
      '计划开始日不能晚于计划完成日：请改到 2026-11-30 或之前（当前输入 2026-12-01）',
    );
    mockedPatchNode.mockResolvedValue(node({ plan_date: '2026-12-08' }));
    range = byId(h2.tree(), 'ndfp-p7-n1-plan');
    (range.props.onFieldCommit as (w: 'start' | 'end', v: string) => void)('end', '2026-12-08');
    await flush();
    h2.render();
    expect(mockedPatchNode).toHaveBeenCalledTimes(1);
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-08',
    });
    expect(collectElements(h2.tree()).some((el) => el.props.id === 'ndfp-p7-n1-plan')).toBe(false);

    mockedPatchNode.mockReset();
    const h3 = tableHarness();
    click(byId(h3.tree(), 'nf-p7-n1-planStart'));
    h3.render();
    range = byId(h3.tree(), 'ndfp-p7-n1-plan');
    (range.props.onClose as () => void)();
    h3.render();
    expect(collectElements(h3.tree()).some((el) => el.props.id === 'ndfp-p7-n1-plan')).toBe(false);
    expect(mockedPatchNode).not.toHaveBeenCalled();
  });

  it('keeps the inline plan range open when focus moves between untouched boxes and saves after changing one', async () => {
    mockedPatchNode.mockResolvedValue(node({ plan_start_date: '2026-12-01', plan_date: '2026-12-08' }));
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n1-planStart'));
    h.render();
    const range = byId(h.tree(), 'ndfp-p7-n1-plan');
    const field = createHookHarness(
      DateRangeField,
      range.props as unknown as Parameters<typeof DateRangeField>[0],
    );
    const inputEl = (id: string) => byId(field.tree(), id);
    (inputEl('ndf-p7-n1-planStart').props.onBlur as (event: unknown) => void)({
      relatedTarget: null,
    });
    field.render();
    h.render();
    expect(byId(field.tree(), 'ndf-p7-n1-planStart')).toBeTruthy();
    expect(byId(field.tree(), 'ndf-p7-n1-planEnd')).toBeTruthy();
    expect(byId(h.tree(), 'ndfp-p7-n1-plan')).toBeTruthy();
    expect(mockedPatchNode).not.toHaveBeenCalled();
    (inputEl('ndf-p7-n1-planEnd').props.onBlur as (event: unknown) => void)({ relatedTarget: null });
    field.render();
    h.render();
    expect(byId(h.tree(), 'ndfp-p7-n1-plan')).toBeTruthy();
    expect(mockedPatchNode).not.toHaveBeenCalled();

    (inputEl('ndf-p7-n1-planEnd').props.onChange as (event: unknown) => void)({
      target: { value: '2026-12-08' },
    });
    field.render();
    h.render();
    (inputEl('ndf-p7-n1-planEnd').props.onKeyDown as (event: unknown) => void)({
      key: 'Enter',
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    field.render();
    h.render();
    await flush();
    h.render();
    expect(mockedPatchNode).toHaveBeenCalledTimes(1);
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-08',
    });
    expect(collectElements(h.tree()).some((el) => el.props.id === 'ndfp-p7-n1-plan')).toBe(false);
  });

  it('node actual date cells open one shared actual range panel and save or validate both dates', async () => {
    mockedPatchNode.mockResolvedValue(node({ actual_start_date: null, actual_date: null }));
    const h = tableHarness({
      groups: makeGroups([node({ actual_start_date: '2026-12-02', actual_date: '2026-12-09' })]),
    });
    click(byId(h.tree(), 'nf-p7-n1-actualStart'));
    h.render();
    let range = byId(h.tree(), 'ndfp-p7-n1-actual');
    expect(range.type).toBe(InlineDateRange);
    expect(range.props.startLabel).toBe('实际开始日期');
    expect(range.props.endLabel).toBe('实际完成日');
    expect(range.props.startId).toBe('ndf-p7-n1-actualStart');
    expect(range.props.endId).toBe('ndf-p7-n1-actualEnd');
    expect(range.props.initialFocus).toBe('start');
    expect(range.props.start).toBe('2026-12-02');
    expect(range.props.end).toBe('2026-12-09');
    expect(byId(h.tree(), 'nf-p7-n1-actualStart').props['aria-expanded']).toBe('true');
    expect(byId(h.tree(), 'nf-p7-n1-actualEnd').props['aria-expanded']).toBe('true');
    expect(byId(h.tree(), 'nf-p7-n1-actualStart').props['aria-controls']).toBe('ndfp-p7-n1-actual');
    (range.props.onRangeCommit as (s: string, e: string) => void)('', '');
    await flush();
    h.render();
    expect(mockedPatchNode).toHaveBeenCalledTimes(1);
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
      actual_start_date: null,
      actual_date: null,
    });
    expect(collectElements(h.tree()).some((el) => el.props.id === 'ndfp-p7-n1-actual')).toBe(false);

    mockedPatchNode.mockReset();
    const h2 = tableHarness({
      groups: makeGroups([node({ actual_start_date: '2026-12-02', actual_date: '2026-12-09' })]),
    });
    click(byId(h2.tree(), 'nf-p7-n1-actualEnd'));
    h2.render();
    range = byId(h2.tree(), 'ndfp-p7-n1-actual');
    expect(range.props.initialFocus).toBe('end');
    (range.props.onFieldCommit as (w: 'start' | 'end', v: string) => void)('end', '2026-11-30');
    h2.render();
    expect(mockedPatchNode).not.toHaveBeenCalled();
    expect(byId(h2.tree(), 'ndfp-p7-n1-actual')).toBeTruthy();
    const errs = collectElements(h2.tree())
      .filter((el) => el.props.className === 'fld-err')
      .map((el) => el.props.children);
    expect(errs).toContain(
      '实际完成日不能早于计划开始日：请改到 2026-12-01 或之后（当前输入 2026-11-30）',
    );
    expect(errs).toContain(
      '实际开始日不能晚于实际完成日：请改到 2026-11-30 或之前（当前输入 2026-12-02）',
    );
  });

  it('clearing completed node actual dates shows server auto-filled actual_date and reports it to onSaved', async () => {
    const completed = node({
      status: '已完成',
      node_progress: 100,
      actual_start_date: '2026-12-02',
      actual_date: '2026-12-09',
    });
    mockedPatchNode.mockResolvedValue({
      ...completed,
      actual_start_date: null,
      actual_date: '2026-12-22',
    });
    const h = tableHarness({ groups: makeGroups([completed]) });
    click(byId(h.tree(), 'nf-p7-n1-actualStart'));
    h.render();
    const range = byId(h.tree(), 'ndfp-p7-n1-actual');
    (range.props.onRangeCommit as (s: string, e: string) => void)('', '');
    await flush();
    h.render();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
      actual_start_date: null,
      actual_date: null,
    });
    expect(h.onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ actual_start_date: null, actual_date: '2026-12-22' }),
    );
    const endHtml = renderToStaticMarkup(byId(h.tree(), 'nf-p7-n1-actualEnd'));
    expect(endHtml).toContain('2026-12-22');
    expect(endHtml).not.toContain('empty-v');
  });

  it('clearing incomplete node actual dates shows empty when server returns null', async () => {
    const active = node({
      status: '进行中',
      actual_start_date: '2026-12-02',
      actual_date: '2026-12-09',
    });
    mockedPatchNode.mockResolvedValue({
      ...active,
      actual_start_date: null,
      actual_date: null,
    });
    const h = tableHarness({ groups: makeGroups([active]) });
    click(byId(h.tree(), 'nf-p7-n1-actualStart'));
    h.render();
    const range = byId(h.tree(), 'ndfp-p7-n1-actual');
    (range.props.onRangeCommit as (s: string, e: string) => void)('', '');
    await flush();
    h.render();
    expect(h.onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ actual_start_date: null, actual_date: null }),
    );
    const endHtml = renderToStaticMarkup(byId(h.tree(), 'nf-p7-n1-actualEnd'));
    expect(endHtml).toContain('empty-v');
    expect(endHtml).not.toContain('2026-12-09');
  });

  it('status inline to 已完成 displays server auto-filled actual_date', async () => {
    mockedPatchNode.mockResolvedValue(
      node({ status: '已完成', node_progress: 100, actual_date: '2026-12-22' }),
    );
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n1-status'));
    h.render();
    const opts = collectElements(byId(h.tree(), 'npop-p7-n1-status')).filter(
      (el) => el.props.role === 'option',
    );
    click(opts[2]);
    await flush();
    h.render();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
      status: '已完成',
      node_progress: 100,
    });
    expect(h.onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ status: '已完成', actual_date: '2026-12-22' }),
    );
    expect(renderToStaticMarkup(byId(h.tree(), 'nf-p7-n1-actualEnd'))).toContain(
      '2026-12-22',
    );
  });

  it('keeps status input, error and retry after patch failure', async () => {
    mockedPatchNode.mockRejectedValue(new ApiError(409, { detail: 'project_stopped' }));
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n1-status'));
    h.render();
    const opts = collectElements(byId(h.tree(), 'npop-p7-n1-status')).filter((el) => el.props.role === 'option');
    click(opts[2]);
    await flush();
    h.render();
    expect(h.showToast).not.toHaveBeenCalled();
    expect(h.onSaved).not.toHaveBeenCalled();
    expect(
      collectElements(h.tree()).some(
        (el) =>
          el.props.className === 'fld-err' &&
          el.props.children === '保存失败：项目已终止，不能再修改，请重试（当前输入 已完成）',
      ),
    ).toBe(true);
    const pop = byId(h.tree(), 'npop-p7-n1-status');
    expect(pop.props.role).toBe('listbox');
    expect(byId(h.tree(), 'nf-p7-n1-status').props['aria-activedescendant']).toBe('npop-p7-n1-status-o2');
    const row = allByClass(h.tree(), 'nrow').find((el) => el.props['data-node'] === 'p7-n1')!;
    const rowText = collectElements(row)
      .map((el) => (typeof el.props.children === 'string' ? el.props.children : ''))
      .join('');
    expect(rowText).toContain('进行中');

    mockedPatchNode.mockReset();
    mockedPatchNode.mockResolvedValue(node({ status: '已完成', node_progress: 100 }));
    click(opts[2]);
    await flush();
    h.render();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, { status: '已完成', node_progress: 100 });
    expect(h.showToast).toHaveBeenCalledWith('已保存 · 已完成节点进度固定 100%');
    expect(h.onSaved).toHaveBeenCalled();
    expect(collectElements(h.tree()).some((el) => el.props.id === 'npop-p7-n1-status')).toBe(false);
  });

  it('keeps progress input, error and retry after patch failure', async () => {
    mockedPatchNode.mockRejectedValue(new ApiError(409, { detail: 'project_stopped' }));
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n1-progress'));
    h.render();
    const input = byId(h.tree(), 'nin-p7-n1-progress');
    (input.props.onChange as (event: unknown) => void)({ target: { value: '60' } });
    h.render();
    key(byId(h.tree(), 'nin-p7-n1-progress'), 'Enter');
    await flush();
    h.render();
    expect(h.showToast).not.toHaveBeenCalled();
    expect(byId(h.tree(), 'nin-p7-n1-progress').props.value).toBe('60');
    expect(
      collectElements(h.tree()).some(
        (el) =>
          el.props.className === 'fld-err' &&
          el.props.children === '保存失败：项目已终止，不能再修改，请重试（当前输入 60）',
      ),
    ).toBe(true);

    mockedPatchNode.mockReset();
    mockedPatchNode.mockResolvedValue(node({ node_progress: 60 }));
    key(byId(h.tree(), 'nin-p7-n1-progress'), 'Enter');
    await flush();
    h.render();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, { node_progress: 60 });
    expect(h.showToast).toHaveBeenCalledWith('已保存');
    expect(collectElements(h.tree()).some((el) => el.props.id === 'nin-p7-n1-progress')).toBe(false);
  });

  it('keeps date range editor, error and retries on Enter after patch failure', async () => {
    mockedPatchNode
      .mockRejectedValueOnce(new ApiError(409, { detail: 'project_stopped' }))
      .mockResolvedValueOnce(node({ plan_date: '2026-12-08' }));
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n1-planEnd'));
    h.render();
    const range = byId(h.tree(), 'ndfp-p7-n1-plan');
    expect(range.type).toBe(InlineDateRange);
    const field = createHookHarness(
      DateRangeField,
      range.props as unknown as Parameters<typeof DateRangeField>[0],
    );
    const inputEl = (id: string) => byId(field.tree(), id);
    const enterEnd = () =>
      (inputEl('ndf-p7-n1-planEnd').props.onKeyDown as (event: unknown) => void)({
        key: 'Enter',
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
    (inputEl('ndf-p7-n1-planEnd').props.onChange as (event: unknown) => void)({
      target: { value: '2026-12-08' },
    });
    field.render();
    h.render();
    enterEnd();
    field.render();
    h.render();
    await flush();
    h.render();
    expect(mockedPatchNode).toHaveBeenCalledTimes(1);
    expect(h.showToast).not.toHaveBeenCalled();
    expect(byId(h.tree(), 'ndfp-p7-n1-plan')).toBeTruthy();
    expect(
      collectElements(h.tree()).some(
        (el) =>
          el.props.className === 'fld-err' &&
          el.props.children ===
            '保存失败：项目已终止，不能再修改，请重试（当前输入 2026-12-01 ~ 2026-12-08）',
      ),
    ).toBe(true);

    enterEnd();
    field.render();
    h.render();
    await flush();
    h.render();
    expect(mockedPatchNode).toHaveBeenCalledTimes(2);
    expect(mockedPatchNode).toHaveBeenLastCalledWith(7, 1, {
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-08',
    });
    expect(h.showToast).toHaveBeenCalledWith('已保存');
    expect(collectElements(h.tree()).some((el) => el.props.id === 'ndfp-p7-n1-plan')).toBe(false);
  });

  it('rejects an invalid sibling date format before saving a node date pair', async () => {
    mockedPatchNode.mockResolvedValue(
      node({ plan_start_date: '2026-12-03', plan_date: '2026-12-08' }),
    );
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n1-planStart'));
    h.render();
    const range = byId(h.tree(), 'ndfp-p7-n1-plan');
    const field = createHookHarness(
      DateRangeField,
      range.props as unknown as Parameters<typeof DateRangeField>[0],
    );
    const inputEl = (id: string) => byId(field.tree(), id);
    (inputEl('ndf-p7-n1-planStart').props.onChange as (event: unknown) => void)({
      target: { value: '2026-1' },
    });
    field.render();
    h.render();
    (inputEl('ndf-p7-n1-planStart').props.onBlur as (event: unknown) => void)({
      relatedTarget: null,
    });
    field.render();
    h.render();
    (inputEl('ndf-p7-n1-planEnd').props.onChange as (event: unknown) => void)({
      target: { value: '2026-12-08' },
    });
    field.render();
    h.render();
    (inputEl('ndf-p7-n1-planEnd').props.onKeyDown as (event: unknown) => void)({
      key: 'Enter',
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    field.render();
    h.render();
    await flush();
    h.render();
    expect(mockedPatchNode).not.toHaveBeenCalled();
    expect(byId(h.tree(), 'ndfp-p7-n1-plan')).toBeTruthy();
    const errs = collectElements(h.tree())
      .filter((el) => el.props.className === 'fld-err')
      .map((el) => el.props.children);
    expect(errs).toContain(
      '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-1」）',
    );

    (inputEl('ndf-p7-n1-planStart').props.onChange as (event: unknown) => void)({
      target: { value: '2026-12-03' },
    });
    field.render();
    h.render();
    (inputEl('ndf-p7-n1-planStart').props.onKeyDown as (event: unknown) => void)({
      key: 'Enter',
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    field.render();
    h.render();
    await flush();
    h.render();
    expect(mockedPatchNode).toHaveBeenCalledTimes(1);
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
      plan_start_date: '2026-12-03',
      plan_date: '2026-12-08',
    });
    expect(collectElements(h.tree()).some((el) => el.props.id === 'ndfp-p7-n1-plan')).toBe(false);
  });

  it('keeps owner draft, error and retry after patch failure', async () => {
    mockedPatchNode.mockRejectedValue(new ApiError(409, { detail: 'project_stopped' }));
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n1-owner'));
    h.render();
    let combo = collectElements(h.tree()).find((el) => el.props.inputId === 'node-inline-owner');
    (combo?.props.onPick as (n: string, r: string | null, a: boolean) => void)('李四', '品质主管', true);
    await flush();
    h.render();
    expect(h.showToast).not.toHaveBeenCalled();
    combo = collectElements(h.tree()).find((el) => el.props.inputId === 'node-inline-owner');
    expect(combo?.props.query).toBe('李四');
    expect(
      collectElements(h.tree()).some(
        (el) =>
          el.props.className === 'fld-err' &&
          el.props.children === '保存失败：项目已终止，不能再修改，请重试（当前输入 李四）',
      ),
    ).toBe(true);

    mockedPatchNode.mockReset();
    mockedPatchNode.mockResolvedValue(node({ owner_name: '李四', owner_role: '品质主管', owner_account_id: 2 }));
    (combo?.props.onPick as (n: string, r: string | null, a: boolean) => void)('李四', '品质主管', true);
    await flush();
    h.render();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
      owner_name: '李四',
      owner_role: '品质主管',
      owner_account_id: 2,
    });
    expect(h.showToast).toHaveBeenCalledWith('已保存');
    expect(collectElements(h.tree()).some((el) => el.type === OwnerCombo)).toBe(false);
  });
});

describe('ProjectNodeTable inline popup positioning', () => {
  type FakeRect = { left: number; top: number; bottom: number; width: number; height: number; right: number };

  function makeRect(left: number, top: number, width = 80, height = 32): FakeRect {
    return { left, top, bottom: top + height, width, height, right: left + width };
  }

  function makePop(width = 160, height = 180) {
    const classes = new Set<string>();
    const pop = {
      style: {} as Record<string, string>,
      offsetWidth: width,
      offsetHeight: height,
      classList: {
        add: (...names: string[]) => names.forEach((name) => classes.add(name)),
        remove: (...names: string[]) => names.forEach((name) => classes.delete(name)),
        contains: (name: string) => classes.has(name),
      },
      contains: (target: unknown) => target === pop,
    };
    return pop;
  }

  function makeCell(r: FakeRect) {
    const cell = {
      getBoundingClientRect: () => r,
      closest: (selector: string) => (selector === '.ncell' ? cell : null),
      contains: (target: unknown) => target === cell,
    };
    return cell;
  }

  function installEnv() {
    const g = globalThis as unknown as {
      window?: unknown;
      document?: unknown;
      innerWidth?: number;
      innerHeight?: number;
    };
    const prev = { window: g.window, document: g.document, innerWidth: g.innerWidth, innerHeight: g.innerHeight };
    const winListeners = new Map<string, ((event: unknown) => void)[]>();
    const docListeners = new Map<string, ((event: unknown) => void)[]>();
    const body = { nodeType: 1 };
    const add = (map: Map<string, ((event: unknown) => void)[]>) =>
      (type: string, handler: (event: unknown) => void) => {
        const list = map.get(type) ?? [];
        list.push(handler);
        map.set(type, list);
      };
    const remove = (map: Map<string, ((event: unknown) => void)[]>) =>
      (type: string, handler: (event: unknown) => void) => {
        map.set(type, (map.get(type) ?? []).filter((item) => item !== handler));
      };
    g.document = {
      body,
      getElementById: () => null,
      addEventListener: add(docListeners),
      removeEventListener: remove(docListeners),
    };
    g.window = {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener: add(winListeners),
      removeEventListener: remove(winListeners),
    };
    g.innerWidth = 1280;
    g.innerHeight = 800;
    return {
      body,
      docListeners,
      restore: () => {
        g.window = prev.window;
        g.document = prev.document;
        g.innerWidth = prev.innerWidth;
        g.innerHeight = prev.innerHeight;
      },
    };
  }

  function applyRef(el: TestElement | undefined, value: unknown) {
    if (!el) throw new Error('ref target not found');
    const ref =
      (el as unknown as { ref?: unknown }).ref ??
      (el.props as unknown as { ref?: unknown }).ref;
    if (typeof ref === 'function') (ref as (next: unknown) => void)(value);
    else if (ref && typeof ref === 'object') (ref as { current: unknown }).current = value;
    else throw new Error('element has no ref');
  }

  function portalContainersOf(tree: TestElement, id: string): unknown[] {
    const out: unknown[] = [];
    const visit = (node: unknown) => {
      if (Array.isArray(node)) {
        node.forEach(visit);
      } else if (node && typeof node === 'object') {
        if ('containerInfo' in node) {
          const portal = node as { containerInfo: unknown; children?: unknown };
          const found = collectElements(portal.children as never).some((el) => el.props.id === id);
          if (found) out.push(portal.containerInfo);
          visit(portal.children);
        } else if ('props' in node) {
          visit((node as TestElement).props.children);
        }
      }
    };
    visit(tree);
    return out;
  }

  it('portals status popup to body, anchors it below the cell, clamps in viewport and closes on outside click only outside popup', async () => {
    const env = installEnv();
    try {
      mockedPatchNode.mockResolvedValue(node({ status: '已完成', node_progress: 100 }));
      const h = tableHarness();
      click(byId(h.tree(), 'nf-p7-n1-status'));
      const tree = h.render();
      const popEl = byId(tree, 'npop-p7-n1-status');
      expect(portalContainersOf(tree, 'npop-p7-n1-status')).toEqual([env.body]);
      const pop = makePop();
      applyRef(popEl, pop);
      const cellEl = collectElements(tree).find((el) => el.props['data-ncell'] === 'status');
      applyRef(cellEl, makeCell(makeRect(100, 200)));
      h.runEffects();
      expect(pop.style.position).toBe('fixed');
      expect(pop.style.left).toBe('100px');
      expect(pop.style.top).toBe('236px');
      expect(pop.classList.contains('is-fixed')).toBe(true);

      const docMousedown = env.docListeners.get('mousedown') ?? [];
      docMousedown.forEach((handler) => handler({ target: pop }));
      h.render();
      expect(byId(h.tree(), 'npop-p7-n1-status')).toBeTruthy();

      docMousedown.forEach((handler) => handler({ target: {} }));
      h.render();
      expect(collectElements(h.tree()).some((el) => el.props.id === 'npop-p7-n1-status')).toBe(false);
      expect(byId(h.tree(), 'nf-p7-n1-status').props['aria-expanded']).toBe('false');

      mockedPatchNode.mockReset();
      click(byId(h.tree(), 'nf-p7-n1-status'));
      const reopened = h.render();
      const opts = collectElements(byId(reopened, 'npop-p7-n1-status')).filter(
        (el) => el.props.role === 'option',
      );
      click(opts[2]);
      await flush();
      expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, { status: '已完成', node_progress: 100 });
    } finally {
      env.restore();
    }
  });

  it('portals role popup, flips above and clamps right, and closes on Esc', () => {
    const env = installEnv();
    try {
      const h = tableHarness();
      click(byId(h.tree(), 'nf-p7-n1-role'));
      const tree = h.render();
      const popEl = byId(tree, 'npop-p7-n1-role');
      expect(portalContainersOf(tree, 'npop-p7-n1-role')).toEqual([env.body]);
      const pop = makePop();
      applyRef(popEl, pop);
      const cellEl = collectElements(tree).find((el) => el.props['data-ncell'] === 'owner');
      applyRef(cellEl, makeCell(makeRect(1200, 680)));
      h.runEffects();
      expect(pop.style.left).toBe('1112px');
      expect(pop.style.top).toBe('496px');
      expect(pop.classList.contains('is-up')).toBe(true);
      expect(pop.classList.contains('is-right')).toBe(true);

      key(byId(h.tree(), 'npop-p7-n1-role'), 'Escape');
      h.render();
      expect(collectElements(h.tree()).some((el) => el.props.id === 'npop-p7-n1-role')).toBe(false);
    } finally {
      env.restore();
    }
  });
});

describe('ProjectNodeTable inline date range cancellation', () => {
  const g = globalThis as unknown as { window?: unknown; document?: unknown };

  function applyRef(el: TestElement | undefined, value: unknown) {
    if (!el) throw new Error('ref target not found');
    const ref =
      (el as unknown as { ref?: unknown }).ref ??
      (el.props as unknown as { ref?: unknown }).ref;
    if (typeof ref === 'function') (ref as (next: unknown) => void)(value);
    else if (ref && typeof ref === 'object') (ref as { current: unknown }).current = value;
  }

  function setupDom(anchorId: string, inputIds: string[]) {
    const prev = { window: g.window, document: g.document };
    const docListeners = new Map<string, Set<(event: unknown) => void>>();
    const winListeners = new Map<string, Set<(event: unknown) => void>>();
    const anchor = {
      getBoundingClientRect: () => ({ left: 100, right: 200, top: 20, bottom: 40, width: 100, height: 20 }),
      contains: () => false,
    };
    const inputs: Record<string, unknown> = {};
    for (const id of inputIds) inputs[id] = { focus: vi.fn(), contains: () => false };
    const byId: Record<string, unknown> = { [anchorId]: anchor, ...inputs };
    g.window = {
      innerWidth: 1440,
      innerHeight: 900,
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        winListeners.get(type)?.delete(fn);
      },
    };
    g.document = {
      body: { nodeType: 1 },
      getElementById: (id: string) => byId[id] ?? null,
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        docListeners.get(type)?.delete(fn);
      },
    };
    return {
      docListeners: (type: string) => Array.from(docListeners.get(type) ?? []),
      restore: () => {
        if (prev.window === undefined) delete g.window;
        else g.window = prev.window;
        if (prev.document === undefined) delete g.document;
        else g.document = prev.document;
      },
    };
  }

  function mountChain(range: TestElement) {
    const inline = createHookHarness(
      InlineDateRange,
      range.props as unknown as Parameters<typeof InlineDateRange>[0],
    );
    const rootEl = collectElements(inline.tree()).find(
      (el) => el.props.className === 'inline-range-pop',
    );
    applyRef(rootEl, {
      getBoundingClientRect: () => ({
        left: 100,
        right: 420,
        top: 44,
        bottom: 120,
        width: 320,
        height: 76,
      }),
      contains: () => false,
    });
    inline.runEffects();
    const tree = inline.render();
    const root = collectElements(tree).find(
      (el) => el.props.className === 'inline-range-pop',
    )!;
    const fieldEl = collectElements(tree).find((el) => el.type === DateRangeField)!;
    const fieldProps = fieldEl.props as unknown as Parameters<typeof DateRangeField>[0];
    const field = createHookHarness(DateRangeField, fieldProps);
    return { inline, field, fieldProps, root };
  }

  function typeInto(
    field: ReturnType<typeof createHookHarness<Parameters<typeof DateRangeField>[0]>>,
    fieldProps: Parameters<typeof DateRangeField>[0],
    id: string,
    value: string,
  ) {
    (byId(field.tree(), id).props.onChange as (event: unknown) => void)({
      target: { value },
    });
    field.render(fieldProps);
  }

  function blurInput(
    field: ReturnType<typeof createHookHarness<Parameters<typeof DateRangeField>[0]>>,
    fieldProps: Parameters<typeof DateRangeField>[0],
    id: string,
  ) {
    (byId(field.tree(), id).props.onBlur as (event: unknown) => void)({
      relatedTarget: null,
    });
    field.render(fieldProps);
  }

  it('cancels a typed plan start on Esc without patching or clearing the end date', async () => {
    mockedPatchNode.mockResolvedValue(node({}));
    const h = tableHarness();
    const dom = setupDom('nf-p7-n1-planStart', ['ndf-p7-n1-planStart', 'ndf-p7-n1-planEnd']);
    try {
      click(byId(h.tree(), 'nf-p7-n1-planStart'));
      h.render();
      const { field, fieldProps, root } = mountChain(byId(h.tree(), 'ndfp-p7-n1-plan'));
      typeInto(field, fieldProps, 'ndf-p7-n1-planStart', '2026-12-05');
      h.render();
      const preventDefault = vi.fn();
      const stopPropagation = vi.fn();
      (root.props.onKeyDownCapture as (event: unknown) => void)({
        key: 'Escape',
        preventDefault,
        stopPropagation,
      });
      expect(preventDefault).toHaveBeenCalled();
      expect(stopPropagation).toHaveBeenCalled();
      blurInput(field, fieldProps, 'ndf-p7-n1-planStart');
      await flush();
      h.render();
      expect(mockedPatchNode).not.toHaveBeenCalled();
      expect(
        collectElements(h.tree()).some((el) => el.props.id === 'ndfp-p7-n1-plan'),
      ).toBe(false);
      expect(renderToStaticMarkup(byId(h.tree(), 'nf-p7-n1-planStart'))).toContain('2026-12-01');
      expect(renderToStaticMarkup(byId(h.tree(), 'nf-p7-n1-planEnd'))).toContain('2026-12-10');
    } finally {
      dom.restore();
    }
  });

  it('cancels a typed plan start on outside mousedown without patching or clearing the end date', async () => {
    mockedPatchNode.mockResolvedValue(node({}));
    const h = tableHarness();
    const dom = setupDom('nf-p7-n1-planStart', ['ndf-p7-n1-planStart', 'ndf-p7-n1-planEnd']);
    try {
      click(byId(h.tree(), 'nf-p7-n1-planStart'));
      h.render();
      const { field, fieldProps } = mountChain(byId(h.tree(), 'ndfp-p7-n1-plan'));
      typeInto(field, fieldProps, 'ndf-p7-n1-planStart', '2026-12-04');
      h.render();
      const listeners = dom.docListeners('mousedown');
      expect(listeners.length).toBeGreaterThan(0);
      for (const listener of listeners) listener({ target: { closest: () => null } });
      blurInput(field, fieldProps, 'ndf-p7-n1-planStart');
      await flush();
      h.render();
      expect(mockedPatchNode).not.toHaveBeenCalled();
      expect(
        collectElements(h.tree()).some((el) => el.props.id === 'ndfp-p7-n1-plan'),
      ).toBe(false);
      expect(renderToStaticMarkup(byId(h.tree(), 'nf-p7-n1-planStart'))).toContain('2026-12-01');
      expect(renderToStaticMarkup(byId(h.tree(), 'nf-p7-n1-planEnd'))).toContain('2026-12-10');
    } finally {
      dom.restore();
    }
  });

  it('cancels typed actual date boxes on Esc without writing or losing the sibling date', async () => {
    const cases = [
      {
        anchor: 'nf-p7-n1-actualStart',
        inputId: 'ndf-p7-n1-actualStart',
        value: '2026-12-03',
      },
      {
        anchor: 'nf-p7-n1-actualEnd',
        inputId: 'ndf-p7-n1-actualEnd',
        value: '2026-12-30',
      },
    ];
    for (const item of cases) {
      mockedPatchNode.mockReset();
      mockedPatchNode.mockResolvedValue(node({}));
      const h = tableHarness({
        groups: makeGroups([node({ actual_start_date: '2026-12-02', actual_date: '2026-12-09' })]),
      });
      const dom = setupDom(item.anchor, ['ndf-p7-n1-actualStart', 'ndf-p7-n1-actualEnd']);
      try {
        click(byId(h.tree(), item.anchor));
        h.render();
        const { field, fieldProps, root } = mountChain(
          byId(h.tree(), 'ndfp-p7-n1-actual'),
        );
        typeInto(field, fieldProps, item.inputId, item.value);
        h.render();
        (root.props.onKeyDownCapture as (event: unknown) => void)({
          key: 'Escape',
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
        });
        blurInput(field, fieldProps, item.inputId);
        await flush();
        h.render();
        expect(mockedPatchNode).not.toHaveBeenCalled();
        expect(
          collectElements(h.tree()).some((el) => el.props.id === 'ndfp-p7-n1-actual'),
        ).toBe(false);
        expect(renderToStaticMarkup(byId(h.tree(), 'nf-p7-n1-actualStart'))).toContain('2026-12-02');
        expect(renderToStaticMarkup(byId(h.tree(), 'nf-p7-n1-actualEnd'))).toContain('2026-12-09');
      } finally {
        dom.restore();
      }
    }
  });

  it('cancels invalid format input on Esc without writing or leaving errors', async () => {
    mockedPatchNode.mockResolvedValue(node({}));
    const h = tableHarness();
    const dom = setupDom('nf-p7-n1-planStart', ['ndf-p7-n1-planStart', 'ndf-p7-n1-planEnd']);
    try {
      click(byId(h.tree(), 'nf-p7-n1-planStart'));
      h.render();
      const { field, fieldProps, root } = mountChain(byId(h.tree(), 'ndfp-p7-n1-plan'));
      typeInto(field, fieldProps, 'ndf-p7-n1-planStart', '2026-02-30');
      h.render();
      (root.props.onKeyDownCapture as (event: unknown) => void)({
        key: 'Escape',
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
      blurInput(field, fieldProps, 'ndf-p7-n1-planStart');
      await flush();
      h.render();
      expect(mockedPatchNode).not.toHaveBeenCalled();
      expect(
        collectElements(h.tree()).some((el) => el.props.id === 'ndfp-p7-n1-plan'),
      ).toBe(false);
      expect(
        collectElements(h.tree())
          .filter((el) => el.props.className === 'fld-err')
          .map((el) => el.props.children)
          .filter(Boolean),
      ).toEqual([]);
      expect(renderToStaticMarkup(byId(h.tree(), 'nf-p7-n1-planStart'))).toContain('2026-12-01');
      expect(renderToStaticMarkup(byId(h.tree(), 'nf-p7-n1-planEnd'))).toContain('2026-12-10');
    } finally {
      dom.restore();
    }
  });

  it('still saves the full pair when a changed box blurs', async () => {
    mockedPatchNode.mockResolvedValue(
      node({ plan_start_date: '2026-12-05', plan_date: '2026-12-10' }),
    );
    const h = tableHarness();
    const dom = setupDom('nf-p7-n1-planStart', ['ndf-p7-n1-planStart', 'ndf-p7-n1-planEnd']);
    try {
      click(byId(h.tree(), 'nf-p7-n1-planStart'));
      h.render();
      const { field, fieldProps } = mountChain(byId(h.tree(), 'ndfp-p7-n1-plan'));
      typeInto(field, fieldProps, 'ndf-p7-n1-planStart', '2026-12-05');
      h.render();
      blurInput(field, fieldProps, 'ndf-p7-n1-planStart');
      await flush();
      h.render();
      expect(mockedPatchNode).toHaveBeenCalledTimes(1);
      expect(mockedPatchNode).toHaveBeenCalledWith(7, 1, {
        plan_start_date: '2026-12-05',
        plan_date: '2026-12-10',
      });
      expect(
        collectElements(h.tree()).some((el) => el.props.id === 'ndfp-p7-n1-plan'),
      ).toBe(false);
    } finally {
      dom.restore();
    }
  });

  it('cancels before switching to another node date pair without writing a half pair', async () => {
    mockedPatchNode.mockResolvedValue(node({}));
    const h = tableHarness({
      groups: makeGroups([
        node(),
        node({ node_no: 2, plan_start_date: '2026-12-05', plan_date: '2026-12-15' }),
      ]),
    });
    const dom = setupDom('nf-p7-n1-planStart', ['ndf-p7-n1-planStart', 'ndf-p7-n1-planEnd']);
    try {
      click(byId(h.tree(), 'nf-p7-n1-planStart'));
      h.render();
      const { field, fieldProps } = mountChain(byId(h.tree(), 'ndfp-p7-n1-plan'));
      typeInto(field, fieldProps, 'ndf-p7-n1-planStart', '2026-12-04');
      h.render();
      const listeners = dom.docListeners('mousedown');
      for (const listener of listeners) listener({ target: { closest: () => null } });
      blurInput(field, fieldProps, 'ndf-p7-n1-planStart');
      await flush();
      h.render();
      expect(mockedPatchNode).not.toHaveBeenCalled();

      click(byId(h.tree(), 'nf-p7-n2-planStart'));
      h.render();
      const range2 = byId(h.tree(), 'ndfp-p7-n2-plan');
      expect(range2.props.start).toBe('2026-12-05');
      expect(range2.props.end).toBe('2026-12-15');
      expect(renderToStaticMarkup(byId(h.tree(), 'nf-p7-n1-planStart'))).toContain('2026-12-01');
      expect(renderToStaticMarkup(byId(h.tree(), 'nf-p7-n1-planEnd'))).toContain('2026-12-10');
    } finally {
      dom.restore();
    }
  });
});

function previewOf(overrides: Partial<DingPreviewItem> = {}): DingPreviewItem {
  return {
    project_id: 7,
    node_no: 1,
    project_no: 'P-001',
    project_name: '示例项目',
    project_model: 'M-1',
    node_id: 11,
    node_name: '需求评审',
    phase: '立项',
    node_status: '进行中',
    plan_date: '2026-12-10',
    state: 'general',
    state_label: '一般提醒',
    days: null,
    recipient: {
      account_id: 2,
      name: '李四',
      job_role: '品质主管',
      display: '李四 · 品质主管',
    },
    allowed: true,
    reason: null,
    blocked_message: null,
    deliverable: 'both',
    default_message: '李四，节点「需求评审」计划 2026-12-10 完成，请关注进展。—— 管理员',
    cooldown_minutes: 0,
    ...overrides,
  };
}

function dingButtons(tree: TestElement): TestElement[] {
  return allByClass(tree, 'node-ding-btn');
}

describe('ProjectNodeTable 叮一下', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    const errorCalls = errorSpy.mock.calls.length;
    errorSpy.mockRestore();
    expect(errorCalls).toBe(0);
  });

  it('项目状态或负责人变化后重新 preview 并更新按钮', async () => {
    const baseProps = {
      groups: makeGroups([node({ node_no: 1, name: '需求评审' })]),
      phaseProgress,
      stopped: false,
      projectStatus: '进行中',
      projectOwnerAccountId: 1,
      today: '2026-12-22',
      projectId: 7,
      accounts,
      user: admin,
      member: false,
      onEdit: vi.fn(),
      onSaved: vi.fn(),
      showToast: vi.fn(),
    };
    mockedPreviewDing
      .mockResolvedValueOnce({
        sender_name: '管理员',
        today: '2026-12-22',
        items: [previewOf()],
      })
      .mockResolvedValueOnce({
        sender_name: '管理员',
        today: '2026-12-22',
        items: [
          previewOf({
            allowed: false,
            reason: 'project_closed',
            deliverable: 'blocked',
          }),
        ],
      })
      .mockResolvedValueOnce({
        sender_name: '管理员',
        today: '2026-12-22',
        items: [
          previewOf({ allowed: false, reason: 'forbidden', deliverable: 'blocked' }),
        ],
      });
    const h = createHookHarness(ProjectNodeTable, baseProps);
    h.runEffects();
    await flush();
    h.render(baseProps);
    expect(dingButtons(h.tree())).toHaveLength(1);

    // 项目状态变为不可叮：立即隐藏旧按钮并重新 preview
    const closedProps = { ...baseProps, projectStatus: '已完成' };
    h.render(closedProps);
    h.runEffects();
    h.render(closedProps);
    expect(dingButtons(h.tree())).toHaveLength(0);
    await flush();
    h.render(closedProps);
    expect(mockedPreviewDing).toHaveBeenCalledTimes(2);
    expect(dingButtons(h.tree())).toHaveLength(0);

    // 负责人变更也会重新 preview
    const ownerProps = {
      ...closedProps,
      projectStatus: '进行中',
      projectOwnerAccountId: 2,
    };
    h.render(ownerProps);
    h.runEffects();
    await flush();
    h.render(ownerProps);
    expect(mockedPreviewDing).toHaveBeenCalledTimes(3);
    expect(dingButtons(h.tree())).toHaveLength(0);
  });

  it('按预览结果显示、隐藏与置灰按钮', async () => {
    const nodes = [
      node({ node_no: 1, name: '需求评审' }),
      node({ node_no: 2, name: '立项评审' }),
      node({ node_no: 3, name: '样机验证' }),
      node({ node_no: 4, name: '量产准备' }),
    ];
    mockedPreviewDing.mockResolvedValue({
      sender_name: '管理员',
      today: '2026-12-22',
      items: [
        previewOf({ node_no: 1 }),
        previewOf({ node_no: 2, allowed: false, reason: 'forbidden', deliverable: 'blocked' }),
        previewOf({
          node_no: 3,
          allowed: false,
          reason: 'no_recipient',
          deliverable: 'blocked',
          blocked_message: '该节点负责人未关联可用账号，无法叮一下',
          recipient: null,
        }),
        previewOf({ node_no: 4, allowed: false, reason: 'node_done', deliverable: 'blocked' }),
      ],
    });
    const h = tableHarness({ groups: makeGroups(nodes) });
    h.runEffects();
    await flush();
    h.render();
    expect(mockedPreviewDing).toHaveBeenCalledWith([
      { project_id: 7, node_no: 1 },
      { project_id: 7, node_no: 2 },
      { project_id: 7, node_no: 3 },
      { project_id: 7, node_no: 4 },
    ]);
    const buttons = dingButtons(h.tree());
    expect(buttons).toHaveLength(2);
    expect(buttons.map((el) => el.props['data-node'])).toEqual(['p7-n1', 'p7-n3']);
    expect(buttons[0].props['aria-disabled']).toBeUndefined();
    expect(buttons[1].props['aria-disabled']).toBe('true');
  });

  it('置灰按钮点击提示 blocked_message 且不打开弹窗', async () => {
    mockedPreviewDing.mockResolvedValue({
      sender_name: '管理员',
      today: '2026-12-22',
      items: [
        previewOf({
          allowed: false,
          reason: 'no_recipient',
          deliverable: 'blocked',
          blocked_message: '该节点负责人未关联可用账号，无法叮一下',
          recipient: null,
        }),
      ],
    });
    const h = tableHarness();
    h.runEffects();
    await flush();
    h.render();
    click(dingButtons(h.tree())[0]);
    h.render();
    expect(h.showToast).toHaveBeenCalledWith('该节点负责人未关联可用账号，无法叮一下');
    expect(collectElements(h.tree()).some((el) => el.props.mode === 'single')).toBe(false);
  });

  it('冷却中点击提示剩余分钟且不打开弹窗', async () => {
    mockedPreviewDing.mockResolvedValue({
      sender_name: '管理员',
      today: '2026-12-22',
      items: [previewOf({ cooldown_minutes: 12 })],
    });
    const h = tableHarness();
    h.runEffects();
    await flush();
    h.render();
    click(dingButtons(h.tree())[0]);
    h.render();
    expect(h.showToast).toHaveBeenCalledWith('该节点刚叮过，约 12 分钟后再试');
    expect(collectElements(h.tree()).some((el) => el.props.mode === 'single')).toBe(false);
  });

  it('点击打开单条面板，发送成功提示并刷新预览，关闭可收起面板', async () => {
    mockedPreviewDing.mockResolvedValue({
      sender_name: '管理员',
      today: '2026-12-22',
      items: [previewOf()],
    });
    const h = tableHarness();
    h.runEffects();
    await flush();
    h.render();
    click(dingButtons(h.tree())[0]);
    h.render();
    let dialog = collectElements(h.tree()).find((el) => el.props.mode === 'single');
    expect(dialog).toBeTruthy();
    expect(dialog!.props.item).toMatchObject({ project_id: 7, node_no: 1 });
    expect(typeof dialog!.props.onClose).toBe('function');
    (dialog!.props.onClose as () => void)();
    h.render();
    expect(collectElements(h.tree()).some((el) => el.props.mode === 'single')).toBe(false);

    click(dingButtons(h.tree())[0]);
    h.render();
    dialog = collectElements(h.tree()).find((el) => el.props.mode === 'single');
    (dialog!.props.onSent as (message: string) => void)('已叮 李四');
    h.render();
    expect(h.showToast).toHaveBeenCalledWith('已叮 李四');
    expect(collectElements(h.tree()).some((el) => el.props.mode === 'single')).toBe(false);
    h.runEffects();
    await flush();
    h.render();
    expect(mockedPreviewDing).toHaveBeenCalledTimes(2);
  });
});
