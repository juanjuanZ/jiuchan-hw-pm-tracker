import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { patchNode } from '../api/client';
import type {
  Account,
  AuthUser,
  Phase,
  PhaseProgress,
  ProjectNode,
  ReminderItem,
  Staff,
} from '../api/types';
import { emailError, materialUrlError } from '../components/formValidation';
import OwnerCombo from '../components/OwnerCombo';
import OwnerPicker, { ownerInputLabel, ownerOptionsFor } from '../components/OwnerPicker';
import { collectElements, createHookHarness, type TestElement } from '../test-utils/hookHarness';
import ProjectDetailPage, {
  NodeEditDialog,
  buildNodePatch,
  nodeEditFormFromNode,
  nodeFormFieldErrors,
} from './ProjectDetailPage';
import ProjectNodeTable, {
  NODE_INLINE_FIELD_LABELS,
  reviewerDisplayText,
} from './ProjectNodeTable';
import ReminderCenterPage, { ReminderCenterView } from './ReminderCenterPage';
import ReminderSettingsPage, {
  DEFAULT_REMINDER_SETTINGS,
  ReminderSettingsView,
} from './ReminderSettingsPage';
import StaffPage, {
  EMPTY_STAFF_FORM,
  StaffFormDialog,
  StaffTable,
  buildStaffCreate,
  buildStaffUpdate,
  staffFormFrom,
  validateStaffForm,
} from './StaffPage';
import {
  reminderStageText,
  reminderTagClass,
  reminderTagText,
} from './reminderLogic';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, patchNode: vi.fn() };
});

const mockedPatchNode = vi.mocked(patchNode);

beforeEach(() => {
  mockedPatchNode.mockReset();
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

const member: AuthUser = {
  ...admin,
  id: 3,
  username: 'alice',
  display_name: '爱丽丝',
  role: 'member',
  job_role: '结构工程师',
};

const accounts: Account[] = [
  {
    id: 2,
    username: 'lisi',
    display_name: '李四',
    job_role: '品质主管',
    role: 'member',
    is_active: true,
    must_change_password: false,
    last_login_at: null,
  },
  {
    id: 3,
    username: 'alice',
    display_name: '爱丽丝',
    job_role: '结构工程师',
    role: 'member',
    is_active: true,
    must_change_password: false,
    last_login_at: null,
  },
  {
    id: 4,
    username: 'lisi2',
    display_name: '李四',
    job_role: '产品经理',
    role: 'member',
    is_active: true,
    must_change_password: false,
    last_login_at: null,
  },
  {
    id: 5,
    username: 'inactive',
    display_name: '停用甲',
    job_role: '产品经理',
    role: 'member',
    is_active: false,
    must_change_password: false,
    last_login_at: null,
  },
];

function node(overrides: Partial<ProjectNode> = {}): ProjectNode {
  return {
    node_no: 7,
    name: '设计图纸',
    phase: 'EVT',
    owner_role: '结构工程师',
    owner_name: '爱丽丝',
    owner_account_id: 3,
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

function formOf(overrides: Partial<Parameters<typeof buildNodePatch>[0]> = {}) {
  return {
    ...nodeEditFormFromNode(node()),
    ...overrides,
  };
}

const phaseProgress: Record<Phase, PhaseProgress> = {
  立项: { completed: 0, applicable: 0 },
  EVT: { completed: 0, applicable: 1 },
  DVT: { completed: 0, applicable: 0 },
};

function tableHarness(overrides: Partial<Parameters<typeof ProjectNodeTable>[0]> = {}) {
  const showToast = vi.fn();
  const onSaved = vi.fn();
  const h = createHookHarness(ProjectNodeTable, {
    groups: [{ phase: 'EVT' as Phase, nodes: [node()] }],
    phaseProgress,
    stopped: false,
    today: '2026-12-20',
    projectId: 7,
    accounts,
    user: admin,
    member: false,
    onSaved,
    showToast,
    ...overrides,
  });
  return { ...h, showToast, onSaved };
}

function byId(tree: TestElement, id: string): TestElement {
  const found = collectElements(tree).find((el) => el.props.id === id);
  if (!found) throw new Error(`#${id} not found`);
  return found;
}

function byClass(tree: TestElement, cls: string): TestElement[] {
  return collectElements(tree).filter((el) =>
    String(el.props.className ?? '').split(/\s+/).includes(cls),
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

function key(el: TestElement, keyName: string) {
  (el.props.onKeyDown as ((event: unknown) => void) | undefined)?.({
    key: keyName,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  });
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('节点完成通知共享校验', () => {
  it('materialUrlError 与后端同口径', () => {
    expect(materialUrlError('')).toBe('');
    expect(materialUrlError('  ')).toBe('');
    expect(materialUrlError('https://example.com/doc')).toBe('');
    expect(materialUrlError('http://example.com/a?b=1')).toBe('');
    expect(materialUrlError('https://example.com/' + 'a'.repeat(480))).toBe('');
    expect(materialUrlError('https://example.com/' + 'a'.repeat(481))).toBe(
      '输出资料链接不能超过 500 字（当前 501 字）',
    );
    const bad = '输出资料链接需以 http:// 或 https:// 开头且是有效地址（如 https://example.com/doc）';
    expect(materialUrlError('javascript:alert(1)')).toBe(bad);
    expect(materialUrlError('ftp://example.com/a')).toBe(bad);
    expect(materialUrlError('纯文本')).toBe(bad);
    expect(materialUrlError('http://')).toBe(bad);
    expect(materialUrlError('https://exa mple.com/a')).toBe(bad);
    expect(materialUrlError('https://[::1')).toBe(bad);
    expect(materialUrlError('http://[::1')).toBe(bad);
    expect(materialUrlError('https://[::1]/doc')).toBe('');
  });

  it('emailError 与后端同口径', () => {
    expect(emailError('')).toBe('');
    expect(emailError('  ')).toBe('');
    expect(emailError('name@example.com')).toBe('');
    expect(emailError('a@b')).toBe('邮箱格式不正确，例如 name@example.com');
    expect(emailError('not-email')).toBe('邮箱格式不正确，例如 name@example.com');
    expect(emailError('a b@c.com')).toBe('邮箱格式不正确，例如 name@example.com');
    expect(emailError('a@' + 'b'.repeat(250) + '.com')).toBe(
      '邮箱格式不正确，例如 name@example.com',
    );
  });
});

describe('节点编辑弹窗两字段', () => {
  it('nodeEditFormFromNode 映射资料链接与审核人字段', () => {
    const form = nodeEditFormFromNode(
      node({
        material_url: 'https://example.com/a',
        reviewer_account_id: 2,
        reviewer_name: '李四',
      }),
    );
    expect(form.material_url).toBe('https://example.com/a');
    expect(form.reviewer_account_id).toBe(2);
    expect(form.reviewer_name).toBe('李四');
    expect(nodeEditFormFromNode(node()).material_url).toBe('');
    expect(nodeEditFormFromNode(node()).reviewer_account_id).toBeNull();
  });

  it('buildNodePatch 管理员含 reviewer + material_url，成员只加 material_url', () => {
    const form = formOf({
      material_url: ' https://example.com/doc ',
      reviewer_name: '李四',
      reviewer_account_id: 2,
    });
    expect(buildNodePatch(form).patch).toMatchObject({
      material_url: 'https://example.com/doc',
      reviewer_name: '李四',
      reviewer_account_id: 2,
    });
    const memberPatch = buildNodePatch(form, { member: true }).patch!;
    expect(memberPatch.material_url).toBe('https://example.com/doc');
    expect(memberPatch).not.toHaveProperty('reviewer_name');
    expect(memberPatch).not.toHaveProperty('reviewer_account_id');

    const cleared = buildNodePatch(
      formOf({ material_url: '  ', reviewer_name: '', reviewer_account_id: null }),
    ).patch!;
    expect(cleared.material_url).toBeNull();
    expect(cleared.reviewer_name).toBeNull();
    expect(cleared.reviewer_account_id).toBeNull();

    expect(buildNodePatch(formOf({ material_url: 'javascript:alert(1)' }))).toEqual({
      error: '输出资料链接需以 http:// 或 https:// 开头且是有效地址（如 https://example.com/doc）',
    });
  });

  it('nodeFormFieldErrors 给资料链接中文红字，不拦审核人', () => {
    const errors = nodeFormFieldErrors(
      formOf({ material_url: 'not a url', reviewer_name: '外部审核' }),
    );
    expect(errors.material_url).toBe(
      '输出资料链接需以 http:// 或 https:// 开头且是有效地址（如 https://example.com/doc）',
    );
    expect(nodeFormFieldErrors(formOf({ material_url: 'https://example.com/a' }))).toEqual({});
  });

  it('管理员弹窗渲染两新字段为单列选填（标签上方）', () => {
    const html = renderToStaticMarkup(
      <NodeEditDialog
        node={node()}
        form={formOf()}
        error={null}
        saving={false}
        onChange={() => {}}
        onCancel={() => {}}
        onSave={() => {}}
        user={admin}
        accounts={accounts}
      />,
    );
    expect(html).toContain(
      '<label class="field-label" for="n-edit-reviewer-account">审核人<span class="opt">选填</span></label>',
    );
    expect(html).toContain(
      '<label class="field-label" for="n-edit-material">输出资料链接<span class="opt">选填</span></label>',
    );
    expect(html).toContain('id="n-edit-reviewer-account"');
    expect(html).toContain('id="n-edit-material"');
    expect(html).toContain('class="form-fields"');
    // 审核人选择器不渲染第二个「岗位」下拉
    expect((html.match(/for="n-role-btn"/g) ?? []).length).toBe(1);
  });

  it('成员弹窗审核人只读 disabled，资料链接可编辑', () => {
    const form = formOf({
      material_url: 'https://example.com/a',
      reviewer_name: '李四',
      reviewer_account_id: 2,
    });
    const onSave = vi.fn();
    const h = createHookHarness(NodeEditDialog, {
      node: node(),
      form,
      error: null,
      saving: false,
      onChange: vi.fn(),
      onCancel: () => {},
      onSave,
      user: member,
      accounts,
    });
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('id="n-edit-reviewer"');
    expect(html).toMatch(/id="n-edit-reviewer"[^>]*disabled=""/);
    expect(html).not.toContain('id="n-edit-reviewer-account"');
    expect(html).toContain('id="n-edit-material"');
    expect(html).not.toMatch(/id="n-edit-material"[^>]*disabled=""/);
    expect(html).toContain('value="李四"');
    expect(html).toContain('value="https://example.com/a"');
  });

  it('OwnerPicker 审核人变体只列启用账号「显示名 · 岗位」（重名附用户名），无岗位下拉', () => {
    const options = ownerOptionsFor(accounts, '', [], 'reviewer');
    expect(options.map((o) => (o.kind === 'account' ? o.account.id : 'manual'))).toEqual([
      2,
      3,
      4,
    ]);
    expect(options.map((o) => o.label)).toEqual([
      '李四 · 品质主管（lisi）',
      '爱丽丝 · 结构工程师',
      '李四 · 产品经理（lisi2）',
    ]);
    const manual = ownerOptionsFor(accounts, '外部王工', [], 'reviewer');
    expect(manual).toEqual([
      {
        kind: 'manual',
        name: '外部王工',
        label: '使用『外部王工』作为审核人（手填，不关联账号）',
      },
    ]);
    expect(
      ownerInputLabel(
        { owner: '李四', owner_role: '', owner_account_id: 2 },
        accounts,
        [],
        'reviewer',
      ),
    ).toBe('李四 · 品质主管（lisi）');
    expect(
      ownerInputLabel(
        { owner: '外部王工', owner_role: '', owner_account_id: null },
        accounts,
        [],
        'reviewer',
      ),
    ).toBe('外部王工');
    const html = renderToStaticMarkup(
      <OwnerPicker
        variant="reviewer"
        ownerLabel="审核人"
        accountId="rv"
        ownerId="rv-name"
        roleId="rv-role"
        value={{ owner: '李四', owner_role: '', owner_account_id: 2 }}
        accounts={accounts}
        onChange={() => {}}
      />,
    );
    expect(html).toContain('审核人');
    expect(html).not.toContain('岗位');
    expect(html).toContain('aria-label="清空审核人"');
  });
});

describe('节点行内两字段显示与权限', () => {
  it('NODE_INLINE_FIELD_LABELS 扩两字段', () => {
    expect(NODE_INLINE_FIELD_LABELS.reviewer).toBe('审核人');
    expect(NODE_INLINE_FIELD_LABELS.material_url).toBe('输出资料链接');
  });

  it('reviewerDisplayText 账号用显示名·岗位（重名附用户名），手填用人名，空为空', () => {
    expect(
      reviewerDisplayText({ reviewer_account_id: 2, reviewer_name: '李四' }, accounts),
    ).toBe('李四 · 品质主管（lisi）');
    expect(
      reviewerDisplayText({ reviewer_account_id: null, reviewer_name: '外部审核' }, accounts),
    ).toBe('外部审核');
    expect(reviewerDisplayText({ reviewer_account_id: null, reviewer_name: null }, accounts)).toBe(
      '',
    );
  });

  it('管理员行显示审核人与完整可点链接并有编辑入口', () => {
    const html = renderToStaticMarkup(
      <ProjectNodeTable
        groups={[
          {
            phase: 'EVT',
            nodes: [
              node({
                reviewer_account_id: 2,
                reviewer_name: '李四',
                material_url: 'https://example.com/a/very/long/path?x=1',
              }),
            ],
          },
        ]}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-20"
        projectId={7}
        accounts={accounts}
        user={admin}
        member={false}
      />,
    );
    expect(html).toContain('审核人：');
    expect(html).toContain('李四 · 品质主管（lisi）');
    expect(html).toContain('输出资料链接：');
    expect(html).toContain(
      'href="https://example.com/a/very/long/path?x=1" target="_blank" rel="noopener noreferrer"',
    );
    expect(html).toContain('修改审核人');
    expect(html).toContain('修改输出资料链接');
    // 不新增列：仍是 10 列 grid，表头不变
    expect(html).toContain('节点名称');
    expect((html.match(/class="nrow/g) ?? []).length).toBe(2);
  });

  it('成员负责人：审核人只读，资料链接可改；非负责人两者皆只读', () => {
    const owned = renderToStaticMarkup(
      <ProjectNodeTable
        groups={[
          {
            phase: 'EVT',
            nodes: [
              node({
                material_url: 'https://example.com/a',
                reviewer_account_id: 2,
                reviewer_name: '李四',
              }),
            ],
          },
        ]}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-20"
        projectId={7}
        accounts={accounts}
        user={member}
        member
        canEditNode={(n) => n.owner_account_id === member.id}
      />,
    );
    expect(owned).toContain('李四');
    expect(owned).not.toContain('修改审核人');
    expect(owned).toContain('修改输出资料链接');
    expect(owned).toContain(
      'href="https://example.com/a" target="_blank" rel="noopener noreferrer"',
    );
    expect(owned).not.toContain('class="nv edit" id="nf-p7-n7-reviewer"');

    const notOwned = renderToStaticMarkup(
      <ProjectNodeTable
        groups={[
          {
            phase: 'EVT',
            nodes: [
              node({
                owner_account_id: 99,
                reviewer_account_id: 2,
                reviewer_name: '李四',
                material_url: 'https://example.com/a',
              }),
            ],
          },
        ]}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-20"
        projectId={7}
        accounts={accounts}
        user={member}
        member
        canEditNode={(n) => n.owner_account_id === member.id}
      />,
    );
    expect(notOwned).not.toContain('修改输出资料链接');
    expect(notOwned).not.toContain('修改审核人');
    expect(notOwned).toContain('李四 · 品质主管（lisi）');
  });

  it('不填审核人/链接时行内显示「—」', () => {
    const html = renderToStaticMarkup(
      <ProjectNodeTable
        groups={[{ phase: 'EVT', nodes: [node()] }]}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-20"
        projectId={7}
        accounts={accounts}
        user={admin}
        member={false}
      />,
    );
    expect(html).toContain('>审核人：</span>');
    expect(html).toContain('>输出资料链接：</span>');
    expect((html.match(/class="empty-v">—<\/span>/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it('行内审核人选择/手填/清空走 patchNode({reviewer_account_id, reviewer_name})', async () => {
    mockedPatchNode.mockResolvedValue(node({ reviewer_account_id: 2, reviewer_name: '李四' }));
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n7-reviewer'));
    h.render();
    let combo = collectElements(h.tree()).find(
      (el) => el.type === OwnerCombo && el.props.inputId === 'nin-p7-n7-reviewer',
    );
    expect(combo).toBeTruthy();
    expect(combo?.props.variant).toBe('reviewer');
    expect(combo?.props.staffOptions).toBeUndefined();
    (combo?.props.onPick as (n: string, r: string | null, a: boolean, id?: number) => void)(
      '李四',
      '品质主管',
      true,
      2,
    );
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 7, {
      reviewer_account_id: 2,
      reviewer_name: '李四',
    });

    mockedPatchNode.mockReset();
    mockedPatchNode.mockResolvedValue(node({ reviewer_account_id: null, reviewer_name: '外部王工' }));
    const h2 = tableHarness();
    click(byId(h2.tree(), 'nf-p7-n7-reviewer'));
    h2.render();
    combo = collectElements(h2.tree()).find(
      (el) => el.type === OwnerCombo && el.props.inputId === 'nin-p7-n7-reviewer',
    );
    (combo?.props.onPick as (n: string, r: string | null, a: boolean, id?: number) => void)(
      '外部王工',
      null,
      false,
    );
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 7, {
      reviewer_account_id: null,
      reviewer_name: '外部王工',
    });

    mockedPatchNode.mockReset();
    mockedPatchNode.mockResolvedValue(node({ reviewer_account_id: null, reviewer_name: null }));
    const h3 = tableHarness();
    click(byId(h3.tree(), 'nf-p7-n7-reviewer'));
    h3.render();
    combo = collectElements(h3.tree()).find(
      (el) => el.type === OwnerCombo && el.props.inputId === 'nin-p7-n7-reviewer',
    );
    (combo?.props.onClear as () => void)();
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 7, {
      reviewer_account_id: null,
      reviewer_name: null,
    });
  });

  it('行内资料链接：非法中文红字不提交，合法 Enter/blur 提交，Esc 取消', async () => {
    mockedPatchNode.mockResolvedValue(node({ material_url: 'https://example.com/new' }));
    const h = tableHarness();
    click(byId(h.tree(), 'nf-p7-n7-material_url'));
    h.render();
    let input = byId(h.tree(), 'nin-p7-n7-material_url');
    expect(input.props.value).toBe('');
    (input.props.onChange as (e: unknown) => void)({ target: { value: 'ftp://bad' } });
    h.render();
    key(byId(h.tree(), 'nin-p7-n7-material_url'), 'Enter');
    h.render();
    expect(mockedPatchNode).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(h.tree())).toContain(
      '输出资料链接需以 http:// 或 https:// 开头且是有效地址（如 https://example.com/doc）',
    );

    input = byId(h.tree(), 'nin-p7-n7-material_url');
    (input.props.onChange as (e: unknown) => void)({
      target: { value: ' https://example.com/new ' },
    });
    h.render();
    key(byId(h.tree(), 'nin-p7-n7-material_url'), 'Enter');
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 7, {
      material_url: 'https://example.com/new',
    });

    // blur 提交 + Esc 取消
    mockedPatchNode.mockReset();
    mockedPatchNode.mockResolvedValue(node({ material_url: 'https://example.com/blur' }));
    const h2 = tableHarness({ groups: [{ phase: 'EVT', nodes: [node()] }] });
    click(byId(h2.tree(), 'nf-p7-n7-material_url'));
    h2.render();
    (byId(h2.tree(), 'nin-p7-n7-material_url').props.onChange as (e: unknown) => void)({
      target: { value: 'https://example.com/blur' },
    });
    h2.render();
    (byId(h2.tree(), 'nin-p7-n7-material_url').props.onBlur as () => void)();
    await flush();
    expect(mockedPatchNode).toHaveBeenCalledWith(7, 7, {
      material_url: 'https://example.com/blur',
    });

    mockedPatchNode.mockReset();
    const h3 = tableHarness();
    click(byId(h3.tree(), 'nf-p7-n7-material_url'));
    h3.render();
    (byId(h3.tree(), 'nin-p7-n7-material_url').props.onChange as (e: unknown) => void)({
      target: { value: 'https://example.com/nope' },
    });
    h3.render();
    key(byId(h3.tree(), 'nin-p7-n7-material_url'), 'Escape');
    h3.render();
    expect(mockedPatchNode).not.toHaveBeenCalled();
    expect(
      collectElements(h3.tree()).some((el) => el.props.id === 'nin-p7-n7-material_url'),
    ).toBe(false);
  });
});

describe('人员管理邮箱', () => {
  function staff(overrides: Partial<Staff> = {}): Staff {
    return {
      id: 1,
      name: '张三',
      department: '研发部',
      job_role: '嵌入式软件工程师',
      system_role: 'member',
      status: 'active',
      dingtalk_userid: 'ding-1',
      email: 'zhang@example.com',
      account_id: null,
      account_username: null,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      ...overrides,
    };
  }

  it('列表显示邮箱列，空邮箱显示 —', () => {
    const html = renderToStaticMarkup(
      <StaffTable staff={[staff(), staff({ id: 2, name: '李四', email: null })]} />,
    );
    expect(html).toContain('>邮箱</th>');
    expect(html).toContain('zhang@example.com');
    expect(html).toContain('—');
  });

  it('表单校验邮箱、创建/更新/读回映射正确、可清空', () => {
    const base = { ...EMPTY_STAFF_FORM, name: '张三' };
    expect(validateStaffForm({ ...base, email: 'bad@' }).email).toBe(
      '邮箱格式不正确，例如 name@example.com',
    );
    expect(validateStaffForm({ ...base, email: 'ok@example.com' })).toEqual({});
    expect(buildStaffCreate({ ...base, email: ' ok@example.com ' })).toEqual({
      body: { name: '张三', email: 'ok@example.com', status: 'active' },
    });
    expect(buildStaffCreate(base)).toEqual({
      body: { name: '张三', status: 'active' },
    });
    expect(buildStaffUpdate({ ...base, status: 'left', email: '' })).toEqual({
      body: { name: '张三', department: '', job_role: '', status: 'left', email: null },
    });
    expect(buildStaffUpdate({ ...base, email: 'a@b.co' })).toEqual({
      body: { name: '张三', department: '', job_role: '', status: 'active', email: 'a@b.co' },
    });
    expect(staffFormFrom(staff()).email).toBe('zhang@example.com');
    expect(staffFormFrom(staff({ email: null })).email).toBe('');
    const dialogHtml = renderToStaticMarkup(
      <StaffFormDialog
        mode="create"
        values={{ ...base, email: 'bad' }}
        onChange={() => {}}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    );
    expect(dialogHtml).toContain('for="staff-email"');
    expect(dialogHtml).toContain('>邮箱<span class="opt">选填</span></label>');
  });

  it('人员页与表单导出可见', () => {
    expect(StaffPage).toBeTruthy();
  });
});

function reminderItem(overrides: Partial<ReminderItem> = {}): ReminderItem {
  return {
    id: 1,
    type: 'node_done',
    days: 0,
    project_id: 7,
    project_no: 'P-001',
    project_name: '示例项目',
    project_model: 'M-1',
    node_id: 11,
    node_no: 5,
    node_name: 'EVT 样机',
    phase: 'EVT',
    owner_role: '结构工程师',
    owner_name: '张三',
    plan_date: '2026-12-20',
    created_at: '2026-12-20T01:05:00',
    read_at: null,
    is_read: false,
    material_url: 'https://example.com/doc',
    operator_name: '管理员',
    ...overrides,
  };
}

describe('提醒中心节点完成通知', () => {
  it('reminderLogic 新类型文案/颜色/阶段操作人', () => {
    expect(reminderTagText({ type: 'node_done', days: 0 })).toBe('节点完成通知');
    expect(reminderTagClass({ type: 'node_done' })).toBe('tag-done');
    expect(
      reminderStageText({
        phase: 'EVT',
        owner_role: '结构工程师',
        type: 'node_done',
        operator_name: '管理员',
      }),
    ).toBe('已完成 · 操作人 管理员');
    expect(
      reminderStageText({
        phase: 'EVT',
        owner_role: '结构工程师',
        type: 'node_done',
        operator_name: null,
      }),
    ).toBe('已完成');
    expect(reminderStageText({ phase: 'EVT', owner_role: '结构工程师' })).toBe(
      'EVT · 结构工程师',
    );
  });

  it('node_done 行显示 tag、完成日期、操作人、可点链接，行点击仍跳详情', () => {
    const opened: number[][] = [];
    const h = createHookHarness(ReminderCenterView, {
      filter: 'all',
      items: [reminderItem()],
      total: 1,
      hasMore: false,
      unreadCount: 1,
      loading: false,
      onFilterChange: () => {},
      onRetry: () => {},
      onLoadMore: () => {},
      onMarkAllRead: () => {},
      onOpenReminder: (item: ReminderItem) => opened.push([item.project_id, item.node_no]),
    });
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('tag tag-done');
    expect(html).toContain('节点完成通知');
    expect(html).toContain('已完成 · 操作人 管理员');
    expect(html).toContain('2026-12-20');
    expect(html).toContain(
      'class="rem-link" href="https://example.com/doc" target="_blank" rel="noopener noreferrer"',
    );
    expect(html).toContain('>https://example.com/doc</a>');
    expect(html).toContain('udot');
    const row = byClass(h.tree(), 'rem-row')[0];
    click(row);
    expect(opened).toEqual([[7, 5]]);
    const link = byClass(h.tree(), 'rem-link')[0];
    click(link);
    const linkEvent = { stopPropagation: vi.fn() };
    (link.props.onClick as (e: unknown) => void)(linkEvent);
    expect(linkEvent.stopPropagation).toHaveBeenCalled();
    expect(opened).toEqual([[7, 5]]);
  });

  it('node_done 无链接/无操作人时不渲染空链接，原三类提醒渲染不变', () => {
    const html = renderToStaticMarkup(
      <ReminderCenterView
        filter="all"
        items={[
          reminderItem({ id: 2, material_url: null, operator_name: null }),
          reminderItem({
            id: 3,
            type: 'overdue',
            days: 5,
            material_url: null,
            operator_name: null,
            plan_date: '2026-12-15',
          }),
        ]}
        total={2}
        hasMore={false}
        unreadCount={2}
        loading={false}
        onFilterChange={() => {}}
        onRetry={() => {}}
        onLoadMore={() => {}}
        onMarkAllRead={() => {}}
        onOpenReminder={() => {}}
      />,
    );
    expect(html).not.toContain('rem-link');
    expect(html).toContain('>已完成</td>');
    expect(html).toContain('tag tag-overdue');
    expect(html).toContain('已逾期 5 天');
    expect(ReminderCenterPage).toBeTruthy();
  });
});

describe('个人设置站内提醒说明', () => {
  function renderSettings(overrides: Partial<Parameters<typeof ReminderSettingsView>[0]> = {}) {
    return renderToStaticMarkup(
      <ReminderSettingsView
        user={admin}
        settings={DEFAULT_REMINDER_SETTINGS}
        loading={false}
        onBack={() => {}}
        onRetry={() => {}}
        onAdvanceDaysChange={() => {}}
        onToggleInApp={() => {}}
        {...overrides}
      />,
    ).replace(/<!-- -->/g, '');
  }

  it('开关下方说明文案在开/关时都显示，开关名与 aria 不变', () => {
    const on = renderSettings();
    const off = renderSettings({ settings: { advance_days: 7, in_app_enabled: false } });
    const hint = '仅含到期/逾期提醒；节点完成通知始终显示在站内铃铛';
    expect(on).toContain(hint);
    expect(off).toContain(hint);
    expect(on).toContain('class="set-hint"');
    expect(on).toContain('aria-label="站内提醒"');
    expect(on).toContain('aria-checked="true"');
    expect(on).toContain('>开</span>');
    expect(off).toContain('aria-label="站内提醒"');
    expect(off).toContain('aria-checked="false"');
    expect(off).toContain('>关</span>');
    expect((on.match(/role="switch"/g) ?? []).length).toBe(1);
    expect(on).not.toContain('确认');
  });

  it('设置页导出仍可用', () => {
    expect(ReminderSettingsPage).toBeTruthy();
    expect(ProjectDetailPage).toBeTruthy();
  });
});
