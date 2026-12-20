import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createAccount, resetAccountPassword, updateAccount } from '../api/client';
import type { Account, AuthUser } from '../api/types';
import AccountsPage, {
  AccountsConfirmDialog,
  AccountsTable,
  AccountFormDialog,
  EMPTY_ACCOUNT_FORM,
  InitialPasswordDialog,
  accountFormFrom,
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
    job_role: '测试',
    role: 'member',
    is_active: true,
    must_change_password: false,
    last_login_at: null,
    ...overrides,
  };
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
    });
    expect(accountFormFrom(account({ role: 'admin' }))).toEqual({
      username: 'bob',
      display_name: '鲍勃',
      job_role: '测试',
      role: 'admin',
    });
  });

  it('validates required create fields', () => {
    expect(buildAccountCreate({ ...EMPTY_ACCOUNT_FORM })).toEqual({ error: '请填写用户名' });
    expect(buildAccountCreate({ ...EMPTY_ACCOUNT_FORM, username: ' dave ' })).toEqual({
      error: '请填写显示名',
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
      error: '显示名不能超过 64 个字符',
    });
    expect(buildAccountUpdate(base, false)).toEqual({
      body: { display_name: name64, job_role: '测试', role: 'member' },
    });
    expect(buildAccountUpdate({ ...base, display_name: name65 }, false)).toEqual({
      error: '显示名不能超过 64 个字符',
    });
  });

  it('rejects 65-char display names before calling the API', async () => {
    const name65 = '名'.repeat(65);
    expect(
      await createAccountAction({ ...EMPTY_ACCOUNT_FORM, username: 'dave', display_name: name65 }),
    ).toEqual({ ok: false, error: '显示名不能超过 64 个字符' });
    expect(mockedCreate).not.toHaveBeenCalled();

    const form = { ...accountFormFrom(account()), display_name: name65 };
    expect(await updateAccountAction(account(), form, false)).toEqual({
      ok: false,
      error: '显示名不能超过 64 个字符',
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
      job_role: '测试',
      role: 'member',
    });
  });

  it('validates update fields and blocks self demotion in the form', () => {
    const values = accountFormFrom(account({ role: 'admin' }));
    expect(buildAccountUpdate({ ...values, display_name: ' ' }, false)).toEqual({
      error: '请填写显示名',
    });
    expect(buildAccountUpdate({ ...values, role: 'member' }, true)).toEqual({
      error: '不能把自己降级为成员',
    });
    expect(buildAccountUpdate({ ...values, display_name: ' 新名字 ' }, true)).toEqual({
      body: { display_name: '新名字', job_role: '测试', role: 'admin' },
    });
  });
});

describe('account dialogs markup', () => {
  it('create dialog renders username/display/job/role fields with defaults', () => {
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
    expect(html).toContain('<label for="acct-username">用户名*</label>');
    expect(html).toContain('<label for="acct-display">显示名*</label>');
    expect(html).toContain('<label for="acct-job">岗位*</label>');
    expect(html).toContain('<label for="acct-role">角色</label>');
    expect(html).toMatch(/id="acct-username"[^>]*maxlength="40"/i);
    expect(html).toMatch(/id="acct-display"[^>]*maxlength="64"/i);
    expect(html).toContain('<option value="member"');
    expect(html).toContain('<option value="admin">管理员</option>');
    expect(html).not.toContain('不能把自己降级为成员');
    expect(html).not.toContain('至少保留一名启用的管理员');
  });

  it('edit dialog shows username and disables self member option', () => {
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
    expect(html).toContain('用户名：alice-admin');
    expect(html).toContain(
      '<option value="member" disabled="" title="不能把自己降级为成员">成员</option>',
    );
    expect(html).not.toContain('acct-username');
  });

  it('edit dialog shows last-admin hint on disabled self member option', () => {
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
    expect(html).toContain(
      '<option value="member" disabled="" title="至少保留一名启用的管理员">成员</option>',
    );
  });

  it('edit dialog keeps member option enabled for another account', () => {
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
    expect(html).toContain('<option value="member">成员</option>');
    expect(html).not.toContain('不能把自己降级为成员');
    expect(html).not.toContain('至少保留一名启用的管理员');
  });

  it('edit dialog shows display name length error', () => {
    const html = renderToStaticMarkup(
      <AccountFormDialog
        mode="edit"
        account={account()}
        values={{ ...accountFormFrom(account()), display_name: '名'.repeat(65) }}
        error="显示名不能超过 64 个字符"
        onChange={() => {}}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    );
    expect(html).toContain('显示名不能超过 64 个字符');
    expect(html).toMatch(/role="alert"[^>]*>显示名不能超过 64 个字符</);
  });

  it('initial password dialog shows one-time hint and copy button', () => {
    const html = renderToStaticMarkup(
      <InitialPasswordDialog
        username="dave"
        password="Init#123456"
        onCopy={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html).toContain('初始口令');
    expect(html).toContain('dave 的初始口令：');
    expect(html).toContain('Init#123456');
    expect(html).toContain('复制');
    expect(html).toContain('仅显示一次，关闭后无法再查看');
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
      job_role: '测试',
      role: 'member',
    });
    expect(result).toEqual({ ok: true, username: 'dave', initialPassword: 'Init#123456' });
    expect(mockedCreate).toHaveBeenCalledWith({
      username: 'dave',
      display_name: '戴夫',
      job_role: '测试',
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
    ).toEqual({ ok: false, error: '不能把自己降级为成员' });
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
