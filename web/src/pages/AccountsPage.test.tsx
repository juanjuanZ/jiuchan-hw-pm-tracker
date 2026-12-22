import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import accountsPageSource from './AccountsPage.tsx?raw';
import { ApiError, createAccount, resetAccountPassword, updateAccount } from '../api/client';
import { OWNER_ROLES, type Account, type AuthUser } from '../api/types';
import Select, { type SelectOption } from '../components/Select';
import { collectElements, createHookHarness, type TestElement } from '../test-utils/hookHarness';
import AccountsPage, {
  ACCOUNT_TOASTS,
  AccountsConfirmDialog,
  AccountsTable,
  AccountFormDialog,
  EMPTY_ACCOUNT_FORM,
  InitialPasswordReveal,
  accountFocusIds,
  accountFormFrom,
  accountFieldOrder,
  buildAccountCreate,
  buildAccountUpdate,
  copyText,
  createAccountAction,
  disableConfirmMessage,
  formatLastLogin,
  resetAccountPasswordAction,
  resetConfirmMessage,
  setAccountActiveAction,
  updateAccountAction,
  validateAccountForm,
} from './AccountsPage';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    createAccount: vi.fn(),
    updateAccount: vi.fn(),
    resetAccountPassword: vi.fn(),
  };
});

const mockedCreate = vi.mocked(createAccount);
const mockedUpdate = vi.mocked(updateAccount);
const mockedReset = vi.mocked(resetAccountPassword);

beforeEach(() => {
  mockedCreate.mockReset();
  mockedUpdate.mockReset();
  mockedReset.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const admin: AuthUser = {
  id: 1,
  username: 'alice-admin',
  display_name: '管理员甲',
  job_role: '产品经理',
  role: 'admin',
  must_change_password: false,
  onboarding_completed: true,
};

function account(overrides: Partial<Account> = {}): Account {
  return {
    id: 2,
    username: 'bob',
    display_name: '鲍勃',
    job_role: '品质主管',
    role: 'member',
    is_active: true,
    must_change_password: false,
    last_login_at: null,
    ...overrides,
  };
}


function selectOptionsFromTree(tree: TestElement, id: string): SelectOption[] {
  const select = collectElements(tree).find(
    (el) => el.type === Select && el.props.id === id,
  );
  if (!select) throw new Error(`select not found: ${id}`);
  return select.props.options as SelectOption[];
}

function dialogSelectOptions(
  props: Parameters<typeof AccountFormDialog>[0],
  id: string,
): SelectOption[] {
  return selectOptionsFromTree(createHookHarness(AccountFormDialog, props).tree(), id);
}

describe('AccountsTable', () => {
  it('renders role labels, active badges, last login dash and row actions', () => {
    const html = renderToStaticMarkup(
      <AccountsTable
        accounts={[
          account(),
          account({
            id: 3,
            username: 'carol',
            display_name: '卡罗尔',
            role: 'admin',
            is_active: false,
            last_login_at: '2026-12-18T03:04:05Z',
          }),
        ]}
        currentUserId={1}
      />,
    );
    expect(html).toContain('账号列表');
    expect(html).toContain('bob');
    expect(html).toContain('成员');
    expect(html).toContain('管理员');
    expect(html).toContain('启用');
    expect(html).toContain('停用');
    expect(html).toContain('—');
    expect(html.match(/>编辑</g)?.length).toBe(2);
    expect(html.match(/>重置口令</g)?.length).toBe(2);
    expect(html).toMatch(/>启用</);
  });

  it('disables 重置口令 on the current account row with hint and keeps other rows enabled', () => {
    const html = renderToStaticMarkup(
      <AccountsTable
        accounts={[
          account({ id: admin.id, username: 'alice-admin', role: 'admin' }),
          account({ id: 3, username: 'bob-admin', role: 'admin' }),
          account(),
        ]}
        currentUserId={admin.id}
      />,
    );
    expect(html.match(/>重置口令</g)?.length).toBe(3);
    expect(
      html.match(
        /<button type="button" class="linkbtn" disabled="" title="修改自己的口令请用修改密码" aria-label="修改自己的口令请用修改密码">重置口令<\/button>/g,
      )?.length,
    ).toBe(1);
    expect(html.match(/修改自己的口令请用修改密码/g)?.length).toBe(2);
  });

  it('disables 停用 on the current account row and keeps other rows enabled', () => {
    const html = renderToStaticMarkup(
      <AccountsTable
        accounts={[
          account({ id: admin.id, username: 'alice-admin', role: 'admin' }),
          account({ id: 3, username: 'bob-admin', role: 'admin' }),
          account(),
        ]}
        currentUserId={admin.id}
      />,
    );
    expect(html).toMatch(/disabled="" title="不能停用自己"[^>]*>停用</);
    expect((html.match(/>停用</g) ?? []).length).toBe(3);
  });

  it('shows last-admin hint on 停用 for the current sole active admin', () => {
    const html = renderToStaticMarkup(
      <AccountsTable
        accounts={[account({ id: admin.id, username: 'alice-admin', role: 'admin' }), account()]}
        currentUserId={admin.id}
      />,
    );
    expect(html).toMatch(/disabled="" title="至少保留一名启用的管理员"[^>]*>停用</);
    expect((html.match(/>停用</g) ?? []).length).toBe(2);
  });

  it('formats null and invalid last login values', () => {
    expect(formatLastLogin(null)).toBe('—');
    expect(formatLastLogin('not-a-date')).toBe('not-a-date');
    expect(formatLastLogin('2026-12-18T03:04:05Z')).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });
});

describe('account form helpers', () => {
  it('defaults create form to 产品经理 and 成员', () => {
    expect(EMPTY_ACCOUNT_FORM).toEqual({
      username: '',
      display_name: '',
      job_role: '产品经理',
      role: 'member',
      is_active: true,
    });
    expect(accountFormFrom(account({ role: 'admin' }))).toEqual({
      username: 'bob',
      display_name: '鲍勃',
      job_role: '品质主管',
      role: 'admin',
      is_active: true,
    });
  });

  it('validates required create fields', () => {
    expect(buildAccountCreate({ ...EMPTY_ACCOUNT_FORM })).toEqual({
      error: '用户名不能为空，请填写用户名（当前为空）',
    });
    expect(buildAccountCreate({ ...EMPTY_ACCOUNT_FORM, username: ' dave ' })).toEqual({
      error: '显示名不能为空，请填写显示名（当前为空）',
    });
    expect(
      buildAccountCreate({ ...EMPTY_ACCOUNT_FORM, username: 'Dave', display_name: '戴夫' }),
    ).toEqual({
      error: '用户名需为 3–32 位小写字母、数字或 . _ -，请按此规则修改（当前填了「Dave」）',
    });
    expect(
      buildAccountCreate({ ...EMPTY_ACCOUNT_FORM, username: 'dave', display_name: '戴夫' }),
    ).toEqual({
      body: { username: 'dave', display_name: '戴夫', job_role: '产品经理', role: 'member' },
    });
  });

  it('enforces display name up to 64 chars in create and update', () => {
    const name64 = '名'.repeat(64);
    const name65 = '名'.repeat(65);
    const base = { ...accountFormFrom(account()), display_name: name64 };
    expect(buildAccountCreate({ ...EMPTY_ACCOUNT_FORM, username: 'dave', display_name: name64 })).toEqual({
      body: { username: 'dave', display_name: name64, job_role: '产品经理', role: 'member' },
    });
    expect(buildAccountCreate({ ...EMPTY_ACCOUNT_FORM, username: 'dave', display_name: name65 })).toEqual({
      error: '显示名不能超过 64 个字符，当前 65 个',
    });
    expect(buildAccountUpdate(base, false)).toEqual({
      body: { display_name: name64, job_role: '品质主管', role: 'member', is_active: true },
    });
    expect(buildAccountUpdate({ ...base, display_name: name65 }, false)).toEqual({
      error: '显示名不能超过 64 个字符，当前 65 个',
    });
  });

  it('rejects 65-char display names before calling the API', async () => {
    const name65 = '名'.repeat(65);
    expect(
      await createAccountAction({ ...EMPTY_ACCOUNT_FORM, username: 'dave', display_name: name65 }),
    ).toEqual({ ok: false, error: '显示名不能超过 64 个字符，当前 65 个' });
    expect(mockedCreate).not.toHaveBeenCalled();

    const form = { ...accountFormFrom(account()), display_name: name65 };
    expect(await updateAccountAction(account(), form, false)).toEqual({
      ok: false,
      error: '显示名不能超过 64 个字符，当前 65 个',
    });
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it('sends the full 64-char display name on update', async () => {
    const name64 = '名'.repeat(64);
    mockedUpdate.mockResolvedValueOnce({ account: account({ display_name: name64 }) });
    expect(
      await updateAccountAction(account(), { ...accountFormFrom(account()), display_name: name64 }, false),
    ).toEqual({ ok: true });
    expect(mockedUpdate).toHaveBeenCalledWith(2, {
      display_name: name64,
      job_role: '品质主管',
      role: 'member',
      is_active: true,
    });
  });

  it('validates update fields and blocks self demotion in the form', () => {
    const values = accountFormFrom(account({ role: 'admin' }));
    expect(buildAccountUpdate({ ...values, display_name: ' ' }, false)).toEqual({
      error: '显示名不能为空，请填写显示名（当前为空）',
    });
    expect(buildAccountUpdate({ ...values, role: 'member' }, true)).toEqual({
      error: '不能把自己降级为成员，请保留管理员角色（当前选择成员）',
    });
    expect(buildAccountUpdate({ ...values, is_active: false }, true)).toEqual({
      error: '不能停用自己，请保留启用状态（当前选择停用）',
    });
    expect(buildAccountUpdate({ ...values, display_name: ' 新名字 ', is_active: false }, false)).toEqual({
      body: { display_name: '新名字', job_role: '品质主管', role: 'admin', is_active: false },
    });
    expect(buildAccountUpdate({ ...values, display_name: ' 新名字 ' }, true)).toEqual({
      body: { display_name: '新名字', job_role: '品质主管', role: 'admin', is_active: true },
    });
  });

  it('returns per-field errors in visual order and focuses the first invalid field', () => {
    expect(validateAccountForm(EMPTY_ACCOUNT_FORM, 'create')).toEqual({
      username: '用户名不能为空，请填写用户名（当前为空）',
      display_name: '显示名不能为空，请填写显示名（当前为空）',
    });
    expect(
      validateAccountForm(
        { ...accountFormFrom(account({ role: 'admin' })), job_role: '', role: 'member', is_active: false },
        'edit',
        true,
      ),
    ).toEqual({
      job_role: '岗位不能为空，请选择岗位（当前未选择）',
      role: '不能把自己降级为成员，请保留管理员角色（当前选择成员）',
      is_active: '不能停用自己，请保留启用状态（当前选择停用）',
    });
    expect(accountFieldOrder('create')).toEqual(['username', 'display_name', 'job_role', 'role']);
    expect(accountFieldOrder('edit')).toEqual([
      'username',
      'display_name',
      'job_role',
      'role',
      'is_active',
    ]);
    expect(accountFocusIds('create')).toEqual([
      'acct-username',
      'acct-display',
      'acct-job',
      'acct-role',
    ]);
    expect(accountFocusIds('edit')).toEqual([
      'acct-username-ro',
      'acct-display',
      'acct-job',
      'acct-role',
      'acct-status',
    ]);
    expect(ACCOUNT_TOASTS).toEqual({
      created: '已新增账号，请复制初始口令',
      saved: '已保存',
      reset: '口令已重置，请复制新初始口令',
      disabled: '已停用',
      enabled: '已启用',
    });
  });
});

describe('account dialogs markup', () => {
  it('create dialog renders shared single-column fields, required marks and new copy', () => {
    const html = renderToStaticMarkup(
      <AccountFormDialog
        mode="create"
        values={EMPTY_ACCOUNT_FORM}
        onChange={() => {}}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    );
    expect(html).toContain('新增账号');
    expect(html).toContain('class="form-fields"');
    expect(html).toContain(
      '<label class="field-label" for="acct-username">用户名<span class="req" aria-label="必填">*</span></label>',
    );
    expect(html).toContain(
      '<label class="field-label" for="acct-display">显示名<span class="req" aria-label="必填">*</span></label>',
    );
    expect(html).toContain(
      '<label class="field-label" for="acct-job">岗位<span class="req" aria-label="必填">*</span></label>',
    );
    expect(html).toContain(
      '<label class="field-label" for="acct-role">角色<span class="opt">选填</span></label>',
    );
    expect(html).toContain('placeholder="小写字母、数字或 . _ -"');
    expect(html).not.toMatch(/id="acct-username"[^>]*maxlength/i);
    expect(html).not.toMatch(/id="acct-display"[^>]*maxlength/i);
    expect(html).toMatch(/id="acct-job"[^>]*aria-required="true"/);
    expect(html).toContain('<span class="sel-txt">产品经理</span>');
    expect(html).toMatch(/id="acct-job-value"[^>]*value="产品经理"/);
    expect(html).toContain('<span class="sel-txt">成员</span>');
    expect(html).toMatch(/id="acct-role-value"[^>]*value="member"/);
    expect(html).not.toContain('<option');
    expect(html).not.toContain('<select');
    const createProps = {
      mode: 'create' as const,
      values: EMPTY_ACCOUNT_FORM,
      onChange: () => {},
      onCancel: () => {},
      onSubmit: () => {},
    };
    expect(
      dialogSelectOptions(createProps, 'acct-job').map((o) => [o.value, o.label]),
    ).toEqual([
      ['', '请选择岗位'],
      ...OWNER_ROLES.map((role) => [role, role]),
    ]);
    const createRoleOptions = dialogSelectOptions(createProps, 'acct-role');
    expect(createRoleOptions.map((o) => [o.value, o.label])).toEqual([
      ['member', '成员'],
      ['admin', '管理员'],
    ]);
    expect(createRoleOptions.some((o) => o.disabled || o.title)).toBe(false);
    expect(html).not.toContain('id="acct-status"');
    expect(html).not.toContain('不能把自己降级为成员');
    expect(html).not.toContain('至少保留一名启用的管理员');
    expect(html).toContain('>取消</button>');
    expect(html).toContain('>新增账号</button>');
    expect(html).not.toContain('>保存</button>');
    expect(html).not.toMatch(/class="steps/);
    expect(html).not.toMatch(new RegExp(['输入有误，' + '请检查', '保存失败，' + '请检查填写内容'].join('|')));
  });

  it('job options are strictly the 15 roles in grouped order and exclude old residual values', () => {
    const expected = [
      '产品经理', '产品总监', '项目经理', '项目经理助理', '交付经理',
      '部门经理', '结构工程师', '硬件开发工程师', '嵌入式软件工程师', '嵌入式开发工程师', 'PCB工程师',
      '生产总监', '生产经理', '品质主管', '仓库主管',
    ];
    expect(OWNER_ROLES).toEqual(expected);
    const residual = account({ id: 9, job_role: '结构' });
    const props = {
      mode: 'edit' as const,
      account: residual,
      values: accountFormFrom(residual),
      onChange: () => {},
      onCancel: () => {},
      onSubmit: () => {},
    };
    const values = dialogSelectOptions(props, 'acct-job').map((o) => o.value);
    expect(values).toEqual(['', ...expected]);
    expect(values).not.toContain('结构');
  });

  it('edit dialog shows readonly username, status field and disables self member/disable options', () => {
    const target = account({ id: 9, username: 'alice-admin', role: 'admin' });
    const html = renderToStaticMarkup(
      <AccountFormDialog
        mode="edit"
        account={target}
        values={accountFormFrom(target)}
        isSelf
        onChange={() => {}}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    );
    expect(html).toContain('编辑账号');
    expect(html).toContain(
      '<label class="field-label" for="acct-username-ro">用户名</label>',
    );
    expect(html).toContain('<div class="ro" id="acct-username-ro">alice-admin</div>');
    expect(html).not.toContain('id="acct-username"');
    expect(html).toContain(
      '<label class="field-label" for="acct-status">状态<span class="opt">选填</span></label>',
    );
    expect(html).toContain('<span class="sel-txt">启用</span>');
    expect(html).toMatch(/id="acct-status-value"[^>]*value="active"/);
    expect(html).toContain('<span class="sel-txt">管理员</span>');
    expect(html).toMatch(/id="acct-role-value"[^>]*value="admin"/);
    expect(html).not.toContain('<option');
    const props = {
      mode: 'edit' as const,
      account: target,
      values: accountFormFrom(target),
      isSelf: true,
      onChange: () => {},
      onCancel: () => {},
      onSubmit: () => {},
    };
    expect(dialogSelectOptions(props, 'acct-role')).toEqual([
      {
        value: 'member',
        label: '成员',
        disabled: true,
        title: '不能把自己降级为成员',
      },
      { value: 'admin', label: '管理员' },
    ]);
    expect(dialogSelectOptions(props, 'acct-status')).toEqual([
      { value: 'active', label: '启用' },
      {
        value: 'inactive',
        label: '停用',
        disabled: true,
        title: '不能停用自己',
      },
    ]);
    expect(html).toContain('>保存修改</button>');
    expect(html).not.toContain('>新增账号</button>');
    expect(html).not.toContain('>保存</button>');
  });

  it('edit dialog shows last-admin hint on disabled self member and status options', () => {
    const target = account({ id: 9, username: 'alice-admin', role: 'admin' });
    const html = renderToStaticMarkup(
      <AccountFormDialog
        mode="edit"
        account={target}
        values={accountFormFrom(target)}
        isSelf
        selfIsLastAdmin
        onChange={() => {}}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    );
    const props = {
      mode: 'edit' as const,
      account: target,
      values: accountFormFrom(target),
      isSelf: true,
      selfIsLastAdmin: true,
      onChange: () => {},
      onCancel: () => {},
      onSubmit: () => {},
    };
    expect(dialogSelectOptions(props, 'acct-role')).toEqual([
      {
        value: 'member',
        label: '成员',
        disabled: true,
        title: '至少保留一名启用的管理员',
      },
      { value: 'admin', label: '管理员' },
    ]);
    expect(dialogSelectOptions(props, 'acct-status')).toEqual([
      { value: 'active', label: '启用' },
      {
        value: 'inactive',
        label: '停用',
        disabled: true,
        title: '至少保留一名启用的管理员',
      },
    ]);
  });

  it('edit dialog keeps member and status options enabled for another account', () => {
    const target = account({ id: 9, username: 'bob', role: 'admin' });
    const html = renderToStaticMarkup(
      <AccountFormDialog
        mode="edit"
        account={target}
        values={accountFormFrom(target)}
        onChange={() => {}}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    );
    const props = {
      mode: 'edit' as const,
      account: target,
      values: accountFormFrom(target),
      onChange: () => {},
      onCancel: () => {},
      onSubmit: () => {},
    };
    const roleOptions = dialogSelectOptions(props, 'acct-role');
    expect(roleOptions.map((o) => [o.value, o.label])).toEqual([
      ['member', '成员'],
      ['admin', '管理员'],
    ]);
    expect(roleOptions.some((o) => o.disabled || o.title)).toBe(false);
    const statusOptions = dialogSelectOptions(props, 'acct-status');
    expect(statusOptions.map((o) => [o.value, o.label])).toEqual([
      ['active', '启用'],
      ['inactive', '停用'],
    ]);
    expect(statusOptions.some((o) => o.disabled || o.title)).toBe(false);
    expect(html).not.toContain('<option');
    expect(html).not.toContain('不能把自己降级为成员');
    expect(html).not.toContain('至少保留一名启用的管理员');
  });

  it('shows duplicate username and other server errors without erasing entered values', () => {
    const values = { ...EMPTY_ACCOUNT_FORM, username: 'bob', display_name: '鲍勃' };
    const duplicate = renderToStaticMarkup(
      <AccountFormDialog
        mode="create"
        values={values}
        error="用户名已存在"
        onChange={() => {}}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    );
    expect(duplicate).toMatch(/id="acct-username"[^>]*aria-invalid="true"/);
    expect(duplicate).toContain('角色<span class="opt">选填</span>');
    expect(duplicate).toContain('<p id="');
    expect(duplicate).toContain('class="field-err" role="alert">用户名已存在</p>');
    expect(duplicate).toContain('value="bob"');
    expect(duplicate).toContain('value="鲍勃"');
    expect(duplicate).not.toContain('class="form-err acct-form-err"');

    const failed = renderToStaticMarkup(
      <AccountFormDialog
        mode="edit"
        account={account()}
        values={{ ...accountFormFrom(account()), display_name: '名'.repeat(65) }}
        error="保存失败：显示名不能超过 64 个字符，当前 65 个"
        onChange={() => {}}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    );
    expect(failed).toContain('保存失败：显示名不能超过 64 个字符，当前 65 个');
    expect(failed).toMatch(/class="form-err acct-form-err" role="alert">/);
    expect(failed).toContain(`value="${'名'.repeat(65)}"`);
  });

  it('initial password reveal stays inline once with copy/save-close and one-time note', () => {
    const html = renderToStaticMarkup(
      <InitialPasswordReveal
        username="dave"
        password="Init#123456"
        onCopy={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html).toContain('class="pwd-reveal"');
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="初始口令"');
    expect(html).toContain('data-autodismiss="false"');
    expect(html).toContain('已新增账号，请复制初始口令');
    expect(html).toContain('<code class="pwd-code" id="init-pwd" aria-label="dave 的初始口令">Init#123456</code>');
    expect(html).toContain('>复制</button>');
    expect(html).toContain('>我已保存，关闭</button>');
    expect(html).not.toContain('>关闭</button>');
    expect(html).toContain(
      '初始口令仅显示这一次；离开或刷新本页、或点击「我已保存，关闭」后即清空，不再显示、不可再查看或重开，成员首登需修改密码。',
    );
    expect(html).not.toContain('class="overlay"');
    expect(html).toContain('ok-check');

    const reset = renderToStaticMarkup(
      <InitialPasswordReveal
        username="dave"
        password="Reset#123456"
        message={ACCOUNT_TOASTS.reset}
        onCopy={() => {}}
        onClose={() => {}}
      />,
    );
    expect(reset).toContain('口令已重置，请复制新初始口令');
    expect(reset).toContain('Reset#123456');
  });

  it('initial password is one-time: no storage or logging, cleared on close, not reopened on remount', () => {
    expect(accountsPageSource).not.toMatch(/localStorage|sessionStorage|document\.cookie/);
    expect(accountsPageSource).not.toMatch(
      /location\.(hash|search)|history\.(pushState|replaceState)/,
    );
    expect(accountsPageSource).not.toMatch(/console\./);
    expect(accountsPageSource).toContain('const [initialPwd, setInitialPwd] = useState<');
    expect(accountsPageSource).toContain('{initialPwd && (');
    expect(accountsPageSource).toContain('onClose={() => setInitialPwd(null)}');

    const setCalls = accountsPageSource.match(/setInitialPwd\([^)]*\)/g) ?? [];
    expect(setCalls).toEqual([
      expect.stringContaining('result.initialPassword'),
      expect.stringContaining('result.initialPassword'),
      'setInitialPwd(null)',
    ]);

    // Fresh mount (reload/leave) starts with initialPwd = null, so the reveal is absent.
    const fresh = renderToStaticMarkup(<AccountsPage user={admin} accounts={[account()]} />);
    expect(fresh).not.toContain('pwd-reveal');
    expect(fresh).not.toContain('init-pwd');
  });

  it('confirm dialog renders message and danger confirm button', () => {
    const html = renderToStaticMarkup(
      <AccountsConfirmDialog
        title="停用账号"
        message={disableConfirmMessage(account())}
        confirmLabel="确认停用"
        danger
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
    );
    expect(html).toContain('停用后「鲍勃」将立即退出登录并无法登录，确定停用吗？');
    expect(html).toContain('btn btn-danger');
    expect(html).toContain('确认停用');
    expect(html).toContain('>取消</button>');
    expect(resetConfirmMessage(account())).toBe('确定重置「鲍勃」的口令？重置后旧口令失效。');
  });
});

describe('account actions', () => {
  it('creates account and returns initial password', async () => {
    mockedCreate.mockResolvedValueOnce({
      account: account({ id: 5, username: 'dave', display_name: '戴夫' }),
      initial_password: 'Init#123456',
    });
    const result = await createAccountAction({
      username: ' dave ',
      display_name: ' 戴夫 ',
      job_role: '品质主管',
      role: 'member',
      is_active: true,
    });
    expect(result).toEqual({ ok: true, username: 'dave', initialPassword: 'Init#123456' });
    expect(mockedCreate).toHaveBeenCalledWith({
      username: 'dave',
      display_name: '戴夫',
      job_role: '品质主管',
      role: 'member',
    });
  });

  it('maps account errors to readable Chinese messages', async () => {
    mockedCreate.mockRejectedValueOnce(new ApiError(409, { detail: 'username_exists' }));
    expect(
      await createAccountAction({ ...EMPTY_ACCOUNT_FORM, username: 'bob', display_name: '鲍勃' }),
    ).toEqual({ ok: false, error: '用户名已存在' });

    mockedUpdate.mockRejectedValueOnce(new ApiError(409, { detail: 'cannot_demote_self' }));
    expect(
      await updateAccountAction(account(), { ...accountFormFrom(account()), role: 'member' }, true),
    ).toEqual({
      ok: false,
      error: '不能把自己降级为成员，请保留管理员角色（当前选择成员）',
    });
    expect(mockedUpdate).not.toHaveBeenCalled();
    expect(
      await updateAccountAction(account(), { ...accountFormFrom(account()), role: 'member' }, false),
    ).toEqual({ ok: false, error: '不能把自己降级为成员' });

    mockedReset.mockRejectedValueOnce(new ApiError(409, { detail: 'last_admin_required' }));
    expect(await resetAccountPasswordAction(account())).toEqual({
      ok: false,
      error: '至少保留一名启用的管理员',
    });

    mockedUpdate.mockRejectedValueOnce(new ApiError(403, { detail: 'cannot_disable_self' }));
    expect(await setAccountActiveAction(account(), false)).toEqual({
      ok: false,
      error: '不能停用自己',
    });

    mockedUpdate.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await setAccountActiveAction(account(), true)).toEqual({
      ok: false,
      error: '启用失败，请重试',
    });
  });

  it('maps reset forbidden/owner errors and never swallows unknown errors', async () => {
    mockedReset.mockRejectedValueOnce(new ApiError(409, { detail: 'cannot_reset_self' }));
    expect(await resetAccountPasswordAction(account())).toEqual({
      ok: false,
      error: '修改自己的口令请用修改密码',
    });
    mockedReset.mockRejectedValueOnce(new ApiError(500, { detail: 'boom' }));
    expect(await resetAccountPasswordAction(account())).toEqual({
      ok: false,
      error: '重置口令失败，请重试',
    });
  });

  it('copies text via clipboard and reports failure', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyText('secret')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('secret');

    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('no')) } });
    expect(await copyText('secret')).toBe(false);
  });
});

describe('AccountsPage rendering', () => {
  it('renders title, add button, table and error retry', () => {
    const html = renderToStaticMarkup(
      <AccountsPage user={admin} accounts={[account()]} onRetryAccounts={() => {}} />,
    );
    expect(html).toContain('id="v-accounts"');
    expect(html).toContain('账号管理');
    expect(html).toContain('新增账号');
    expect(html).toContain('账号列表');

    const errHtml = renderToStaticMarkup(
      <AccountsPage user={admin} accounts={[]} accountsError="账号列表加载失败，请重试" onRetryAccounts={() => {}} />,
    );
    expect(errHtml).toContain('账号列表加载失败，请重试');
    expect(errHtml).toContain('重试');

    const emptyHtml = renderToStaticMarkup(<AccountsPage user={admin} accounts={[]} />);
    expect(emptyHtml).toContain('暂无账号');
  });
});
