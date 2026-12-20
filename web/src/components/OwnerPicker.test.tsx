import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Account } from '../api/types';
import OwnerPicker, { activeOwnerOptions, ownerOptionLabel } from './OwnerPicker';

function account(overrides: Partial<Account> = {}): Account {
  return {
    id: 2,
    username: 'alice',
    display_name: '爱丽丝',
    job_role: '产品经理',
    role: 'member',
    is_active: true,
    must_change_password: false,
    last_login_at: null,
    ...overrides,
  };
}

const accounts: Account[] = [
  account(),
  account({ id: 3, username: 'bob', display_name: '鲍勃', job_role: '测试', is_active: false }),
  account({ id: 4, username: 'carol', display_name: '卡罗尔', job_role: '结构' }),
];

type El = { props: Record<string, unknown> & { children?: unknown } };

function picker(props: Partial<Parameters<typeof OwnerPicker>[0]> = {}) {
  const onChange = vi.fn();
  const root = OwnerPicker({
    accountId: 'owner-account',
    ownerId: 'owner',
    roleId: 'owner-role',
    value: { owner: '', owner_role: '产品经理', owner_account_id: null },
    accounts,
    onChange,
    ...props,
  }) as unknown as El;
  const children = root.props.children as unknown as El[];
  const byFld = (index: number) => children[index].props.children as El[];
  const accountSelect = byFld(0)[1];
  const ownerInput = byFld(1)[1];
  const roleSelect = byFld(2)[1];
  return { onChange, accountSelect, ownerInput, roleSelect, html: renderToStaticMarkup(<OwnerPicker accountId="owner-account" ownerId="owner" roleId="owner-role" value={{ owner: '', owner_role: '产品经理', owner_account_id: null }} accounts={accounts} onChange={() => {}} {...props} />) };
}

describe('OwnerPicker helpers', () => {
  it('filters inactive accounts and formats labels as 显示名 · 岗位', () => {
    expect(activeOwnerOptions(accounts).map((a) => a.id)).toEqual([2, 4]);
    expect(ownerOptionLabel(accounts[0])).toBe('爱丽丝 · 产品经理');
  });
});

describe('OwnerPicker', () => {
  it('renders active account options, manual last option and blank manual value', () => {
    const { html, ownerInput } = picker();
    expect(html).toContain('负责人账号');
    expect(html).toContain('项目负责人');
    expect(html).toContain('岗位');
    expect(html).toContain('爱丽丝 · 产品经理');
    expect(html).toContain('卡罗尔 · 结构');
    expect(html).not.toContain('鲍勃');
    const manualIndex = html.lastIndexOf('手填其他人员');
    expect(manualIndex).toBeGreaterThan(html.indexOf('卡罗尔'));
    expect(ownerInput.props.disabled).toBe(false);
  });

  it('selecting an account fills owner_account_id, display_name and job_role', () => {
    const { accountSelect, onChange } = picker();
    (accountSelect.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '4' },
    });
    expect(onChange).toHaveBeenCalledWith({
      owner_account_id: 4,
      owner: '卡罗尔',
      owner_role: '结构',
    });

    onChange.mockClear();
    (accountSelect.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '' },
    });
    expect(onChange).toHaveBeenCalledWith({
      owner: '',
      owner_role: '产品经理',
      owner_account_id: null,
    });
  });

  it('locks owner text when an account is selected and keeps role editable', () => {
    const { html, ownerInput, roleSelect, onChange } = picker({
      value: { owner: '爱丽丝', owner_role: '产品经理', owner_account_id: 2 },
    });
    expect(html).toContain('<option value="2" selected="">爱丽丝 · 产品经理</option>');
    expect(ownerInput.props.disabled).toBe(true);
    expect(roleSelect.props.disabled).toBe(false);
    (roleSelect.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '测试' },
    });
    expect(onChange).toHaveBeenCalledWith({
      owner: '爱丽丝',
      owner_role: '测试',
      owner_account_id: 2,
    });
  });

  it('prefills manual owner text when owner_account_id is null', () => {
    const { html, ownerInput } = picker({
      value: { owner: '外部人员', owner_role: '结构', owner_account_id: null },
    });
    expect(html).toContain('value="外部人员"');
    expect(ownerInput.props.disabled).toBe(false);
  });

  it('allows manual owner text up to 64 chars without truncation', () => {
    const name = '人'.repeat(64);
    const { ownerInput, onChange, html } = picker({
      value: { owner: name, owner_role: '产品经理', owner_account_id: null },
    });
    expect(ownerInput.props.maxLength).toBe(64);
    expect(ownerInput.props.value).toBe(name);
    expect(html).toContain(`value="${name}"`);
    (ownerInput.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: name },
    });
    expect(onChange).toHaveBeenCalledWith({
      owner: name,
      owner_role: '产品经理',
      owner_account_id: null,
    });
  });

  it('shows a missing selected account fallback and retryable accounts error', () => {
    const onRetryAccounts = vi.fn();
    const { html, accountSelect } = picker({
      value: { owner: '老王', owner_role: '硬件', owner_account_id: 99 },
      accountsError: '账号列表加载失败，请重试',
      onRetryAccounts,
    });
    expect(html).toContain('老王 · 硬件');
    expect(html).toContain('账号列表加载失败，请重试');
    expect(html).toContain('重试');
    expect(accountSelect.props.value).toBe('99');
  });

  it('disables all controls when disabled prop is set', () => {
    const { html } = picker({ disabled: true });
    expect(html.match(/disabled=""/g)?.length).toBe(3);
  });
});
