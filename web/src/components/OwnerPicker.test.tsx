import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Account } from '../api/types';
import OwnerPicker, {
  activeOwnerOptions,
  applyOwnerAccountChange,
  ownerOptionLabel,
  type OwnerFields,
} from './OwnerPicker';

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

const active = activeOwnerOptions(accounts);

function html(props: Partial<Parameters<typeof OwnerPicker>[0]> = {}): string {
  return renderToStaticMarkup(
    <OwnerPicker
      accountId="owner-account"
      ownerId="owner"
      roleId="owner-role"
      value={{ owner: '', owner_role: '产品经理', owner_account_id: null }}
      accounts={accounts}
      onChange={() => {}}
      ownerLabel="负责人"
      {...props}
    />,
  );
}

describe('OwnerPicker helpers', () => {
  it('filters inactive accounts and labels options by display name, username only on duplicates', () => {
    expect(active.map((a) => a.id)).toEqual([2, 4]);
    expect(ownerOptionLabel(accounts[0])).toBe('爱丽丝');
    expect(ownerOptionLabel(accounts[0], active)).toBe('爱丽丝');
    expect(ownerOptionLabel(active[1], active)).toBe('卡罗尔');

    const duplicated = [
      ...active,
      account({ id: 5, username: 'alice2', display_name: '爱丽丝', job_role: '结构' }),
    ];
    expect(ownerOptionLabel(duplicated[0], duplicated)).toBe('爱丽丝（alice）');
    expect(ownerOptionLabel(duplicated[2], duplicated)).toBe('爱丽丝（alice2）');
    expect(ownerOptionLabel(duplicated[1], duplicated)).toBe('卡罗尔');
  });

  it('selecting an account fills owner_account_id, display_name and job_role', () => {
    const value: OwnerFields = { owner: '', owner_role: '产品经理', owner_account_id: null };
    expect(applyOwnerAccountChange(value, '4', active)).toEqual({
      owner_account_id: 4,
      owner: '卡罗尔',
      owner_role: '结构',
    });
    const fromCarol: OwnerFields = {
      owner: '卡罗尔',
      owner_role: '结构',
      owner_account_id: 4,
    };
    expect(applyOwnerAccountChange(fromCarol, '2', active)).toEqual({
      owner_account_id: 2,
      owner: '爱丽丝',
      owner_role: '产品经理',
    });
    expect(applyOwnerAccountChange(value, '', active)).toEqual({
      owner: '',
      owner_role: '产品经理',
      owner_account_id: null,
    });
  });

  it('switching from account to manual clears the auto-filled name but keeps manual text', () => {
    const fromAccount: OwnerFields = {
      owner: '爱丽丝',
      owner_role: '产品经理',
      owner_account_id: 2,
    };
    expect(applyOwnerAccountChange(fromAccount, 'manual', active)).toEqual({
      owner: '',
      owner_role: '产品经理',
      owner_account_id: null,
    });
    const manual: OwnerFields = { owner: '外部人员', owner_role: '结构', owner_account_id: null };
    expect(applyOwnerAccountChange(manual, 'manual', active)).toEqual(manual);
    expect(applyOwnerAccountChange(manual, 'unknown', active)).toEqual(manual);
  });
});

describe('OwnerPicker markup', () => {
  it('renders 负责人/岗位 as optional fields with placeholder and manual option', () => {
    const out = html();
    expect(out).toContain('<label class="field-label" for="owner-account">负责人<span class="opt">选填</span></label>');
    expect(out).toContain('<label class="field-label" for="owner-role">岗位<span class="opt">选填</span></label>');
    expect(out).toContain('请选择账号，或选「手填其他人员」');
    expect(out).toContain('<option value="2">爱丽丝</option>');
    expect(out).toContain('<option value="4">卡罗尔</option>');
    expect(out).not.toContain('爱丽丝 · ');
    expect(out).not.toContain('卡罗尔 · ');
    expect(out).not.toContain('鲍勃');
    expect(out.lastIndexOf('手填其他人员')).toBeGreaterThan(out.indexOf('卡罗尔'));
    expect(out).not.toContain('id="owner"');
  });

  it('shows username only when active accounts share the same display name', () => {
    const out = html({
      accounts: [
        ...accounts,
        account({ id: 5, username: 'alice2', display_name: '爱丽丝', job_role: '结构' }),
      ],
    });
    expect(out).toContain('<option value="2">爱丽丝（alice）</option>');
    expect(out).toContain('<option value="5">爱丽丝（alice2）</option>');
    expect(out).toContain('<option value="4">卡罗尔</option>');
  });

  it('selects an account and hides the manual input when an account is chosen', () => {
    const out = html({
      value: { owner: '爱丽丝', owner_role: '产品经理', owner_account_id: 2 },
    });
    expect(out).toContain('<option value="2" selected="">爱丽丝</option>');
    expect(out).not.toContain('id="owner"');
    expect(out).toContain('id="owner-role"');
    expect(out).not.toMatch(/id="owner-role"[^>]*disabled/);
    expect(out).toMatch(/<option value="产品经理" selected="">产品经理<\/option>/);
  });

  it('shows the manual owner input only for manual mode and prefills existing manual text', () => {
    const prefilled = html({
      value: { owner: '外部人员', owner_role: '结构', owner_account_id: null },
    });
    expect(prefilled).toContain('<option value="manual" selected="">手填其他人员</option>');
    expect(prefilled).toContain('id="owner"');
    expect(prefilled).toContain('placeholder="填写人名"');
    expect(prefilled).toContain('aria-label="手填负责人姓名"');
    expect(prefilled).toContain('value="外部人员"');
    expect(prefilled).toMatch(/<option value="结构" selected="">结构<\/option>/);
    expect(prefilled).not.toMatch(/id="owner-role"[^>]*disabled/);
  });

  it('allows manual owner text up to 64 chars without truncation', () => {
    const name = '人'.repeat(64);
    const out = html({
      value: { owner: name, owner_role: '产品经理', owner_account_id: null },
    });
    expect(out).toMatch(/maxlength="64"/i);
    expect(out).toContain(`value="${name}"`);
  });

  it('shows a missing selected account fallback and retryable accounts error', () => {
    const out = html({
      value: { owner: '老王', owner_role: '硬件', owner_account_id: 99 },
      accountsError: '账号列表加载失败，请重试',
      onRetryAccounts: () => {},
    });
    expect(out).toContain('<option value="99" selected="">老王</option>');
    expect(out).not.toContain('老王 · 硬件');
    expect(out).toContain('账号列表加载失败，请重试');
    expect(out).toContain('重试');
  });

  it('disables all controls when disabled prop is set', () => {
    const out = html({
      disabled: true,
      value: { owner: '外部人员', owner_role: '产品经理', owner_account_id: null },
    });
    expect(out.match(/disabled=""/g)?.length).toBe(3);
  });
});
