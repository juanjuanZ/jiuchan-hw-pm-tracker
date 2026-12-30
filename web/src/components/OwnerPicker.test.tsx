import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OWNER_ROLES, type Account, type StaffOption } from '../api/types';
import OwnerPicker, {
  activeOwnerOptions,
  clearOwner,
  moveOwnerActiveIndex,
  normalizeOwnerSearch,
  ownerInputLabel,
  ownerOptionLabel,
  ownerOptionsFor,
  scrollOwnerOptionIntoView,
  selectOwnerOption,
  ownerStaffLabel,
  staffPickRole,
  uncoveredOwnerAccounts,
  type OwnerFields,
} from './OwnerPicker';
import Select, { type SelectOption } from './Select';
import OwnerCombo from './OwnerCombo';
import { collectElements, createHookHarness, type TestElement } from '../test-utils/hookHarness';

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
  account({ id: 3, username: 'bob', display_name: '鲍勃', job_role: '品质主管', is_active: false }),
  account({ id: 4, username: 'carol', display_name: '卡罗尔', job_role: '结构工程师' }),
];

const active = activeOwnerOptions(accounts);

const staffOptions: StaffOption[] = [
  {
    id: 11,
    name: '卡罗尔',
    job_role: '结构工程师',
    system_role: '结构工程师',
    department: '研发部',
    account_id: 4,
  },
  {
    id: 12,
    name: '员工乙',
    job_role: '品质主管',
    system_role: null,
    department: '品质部',
    account_id: null,
  },
  {
    id: 13,
    name: '员工丙',
    job_role: '结构工程师',
    system_role: '非系统岗位',
    department: '外协部',
    account_id: null,
  },
  {
    id: 14,
    name: '员工丁',
    job_role: '结构工程师',
    system_role: '品质主管',
    department: '生产部',
    account_id: null,
  },
  {
    id: 15,
    name: '员工乙',
    job_role: '结构工程师',
    system_role: '结构工程师',
    department: '结构部',
    account_id: null,
  },
  {
    id: 16,
    name: '员工戊',
    job_role: '',
    system_role: null,
    department: '',
    account_id: null,
  },
];

function staffOption(id: number): StaffOption {
  const found = staffOptions.find((item) => item.id === id);
  if (!found) throw new Error(`staff ${id} not found`);
  return found;
}

function pickerProps(props: Partial<Parameters<typeof OwnerPicker>[0]> = {}) {
  return {
    accountId: 'owner-account',
    ownerId: 'owner',
    roleId: 'owner-role',
    value: { owner: '', owner_role: '产品经理', owner_account_id: null },
    accounts,
    onChange: () => {},
    ownerLabel: '负责人',
    ...props,
  };
}

function html(props: Partial<Parameters<typeof OwnerPicker>[0]> = {}): string {
  return renderToStaticMarkup(<OwnerPicker {...pickerProps(props)} />);
}

function roleSelectOptions(
  props: Partial<Parameters<typeof OwnerPicker>[0]> = {},
): SelectOption[] {
  const tree = createHookHarness(OwnerPicker, pickerProps(props)).tree();
  const select = collectElements(tree).find(
    (el) => el.type === Select && el.props.id === 'owner-role',
  );
  if (!select) throw new Error('owner role select not found');
  return select.props.options as SelectOption[];
}

describe('OwnerPicker pure helpers', () => {
  it('filters inactive accounts and labels options by display name, username only on duplicates', () => {
    expect(active.map((a) => a.id)).toEqual([2, 4]);
    expect(ownerOptionLabel(accounts[0])).toBe('爱丽丝');
    expect(ownerOptionLabel(accounts[0], active)).toBe('爱丽丝');
    expect(ownerOptionLabel(active[1], active)).toBe('卡罗尔');

    const duplicated = [
      ...active,
      account({ id: 5, username: 'alice2', display_name: '爱丽丝', job_role: '结构工程师' }),
    ];
    expect(ownerOptionLabel(duplicated[0], duplicated)).toBe('爱丽丝（alice）');
    expect(ownerOptionLabel(duplicated[2], duplicated)).toBe('爱丽丝（alice2）');
    expect(ownerOptionLabel(duplicated[1], duplicated)).toBe('卡罗尔');
  });

  it('lists only active accounts when the query is empty, then the fixed manual entry', () => {
    const options = ownerOptionsFor(accounts, '');
    expect(options.map((o) => (o.kind === 'account' ? o.account.id : o.kind))).toEqual([
      2,
      4,
      'manual',
    ]);
    expect(options[2]).toEqual({ kind: 'manual', name: '', label: '找不到？直接手填' });
  });

  it('filters by display name, username or job role, ignoring case, width and outer spaces', () => {
    expect(normalizeOwnerSearch('  ＡＬＩＣＥ  ')).toBe('alice');
    const accountIds = (options: ReturnType<typeof ownerOptionsFor>) =>
      options.filter((o) => o.kind === 'account').map((o) => o.account.id);
    const byName = ownerOptionsFor(accounts, '丽');
    expect(accountIds(byName)).toEqual([2]);
    expect(byName.at(-1)).toMatchObject({ kind: 'manual', name: '丽' });
    const byUsername = ownerOptionsFor(accounts, ' CAROL ');
    expect(accountIds(byUsername)).toEqual([4]);
    const byFullWidth = ownerOptionsFor(accounts, 'ＡＬＩＣＥ');
    expect(accountIds(byFullWidth)).toEqual([2]);
    const byRole = ownerOptionsFor(accounts, '结构工程师');
    expect(accountIds(byRole)).toEqual([4]);
    const inactive = ownerOptionsFor(accounts, '鲍勃');
    expect(inactive).toHaveLength(1);
    expect(inactive[0]).toMatchObject({ kind: 'manual', name: '鲍勃' });
  });

  it('keeps a fixed manual entry at the end for blank, matched and unmatched queries', () => {
    const none = ownerOptionsFor(accounts, ' 外部人员 ');
    expect(none).toHaveLength(1);
    expect(none[0]).toMatchObject({
      kind: 'manual',
      name: '外部人员',
      label: '使用『外部人员』作为负责人（手填，不关联账号）',
    });
    const blank = ownerOptionsFor(accounts, '   ');
    expect(blank).toHaveLength(3);
    expect(blank.slice(0, 2).every((o) => o.kind === 'account')).toBe(true);
    expect(blank[2]).toEqual({ kind: 'manual', name: '', label: '找不到？直接手填' });
    const matched = ownerOptionsFor(accounts, '爱丽丝');
    expect(matched).toHaveLength(2);
    expect(matched[0]).toMatchObject({ kind: 'account', account: { id: 2 } });
    expect(matched[1]).toEqual({
      kind: 'manual',
      name: '爱丽丝',
      label: '找不到？直接手填『爱丽丝』',
    });
  });

  it('selecting an account fills owner_account_id, display_name and job_role', () => {
    const value: OwnerFields = { owner: '', owner_role: '产品经理', owner_account_id: null };
    const option = ownerOptionsFor(accounts, 'carol')[0];
    expect(selectOwnerOption(value, option)).toEqual({
      owner_account_id: 4,
      owner: '卡罗尔',
      owner_role: '结构工程师',
    });
  });

  it('manual selection trims the name, clears account id and keeps current or default role', () => {
    const option = ownerOptionsFor(accounts, '外部人员')[0];
    const value: OwnerFields = { owner: '', owner_role: '品质主管', owner_account_id: 2 };
    expect(selectOwnerOption(value, option)).toEqual({
      owner_account_id: null,
      owner: '外部人员',
      owner_role: '品质主管',
    });
    const emptyRole: OwnerFields = { owner: '', owner_role: '', owner_account_id: null };
    expect(selectOwnerOption(emptyRole, option, '结构工程师')).toEqual({
      owner_account_id: null,
      owner: '外部人员',
      owner_role: '结构工程师',
    });
  });

  it('clearing resets owner fields and restores the default role', () => {
    expect(clearOwner('结构工程师')).toEqual({
      owner: '',
      owner_role: '结构工程师',
      owner_account_id: null,
    });
    expect(clearOwner('')).toEqual({
      owner: '',
      owner_role: '产品经理',
      owner_account_id: null,
    });
  });

  it('input label shows only the display name, annotating duplicate names with username', () => {
    const value: OwnerFields = { owner: '爱丽丝', owner_role: '产品经理', owner_account_id: 2 };
    expect(ownerInputLabel(value, accounts)).toBe('爱丽丝');
    expect(
      ownerInputLabel(value, [
        ...active,
        account({ id: 5, username: 'alice2', display_name: '爱丽丝', job_role: '结构工程师' }),
      ]),
    ).toBe('爱丽丝（alice）');
    expect(
      ownerInputLabel({ owner: '外部人员', owner_role: '结构工程师', owner_account_id: null }, accounts),
    ).toBe('外部人员');
    expect(
      ownerInputLabel({ owner: '老王', owner_role: '硬件开发工程师', owner_account_id: 99 }, accounts),
    ).toBe('老王');
  });

  it('moves the active option cyclically and stays empty without options', () => {
    expect(moveOwnerActiveIndex(-1, 1, 3)).toBe(0);
    expect(moveOwnerActiveIndex(2, 1, 3)).toBe(0);
    expect(moveOwnerActiveIndex(0, -1, 3)).toBe(2);
    expect(moveOwnerActiveIndex(0, 1, 0)).toBe(-1);
  });
});

describe('OwnerPicker active option visibility', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('scrolls the active option into view with nearest block, guarding missing nodes or API', () => {
    const scrollIntoView = vi.fn();
    const option: { scrollIntoView?: (options?: ScrollIntoViewOptions) => void } = {
      scrollIntoView,
    };
    const getElementById = vi.fn(
      (id: string): { scrollIntoView?: (options?: ScrollIntoViewOptions) => void } | null =>
        id === 'owner-account-opt-2' ? option : null,
    );
    vi.stubGlobal('document', { getElementById });

    scrollOwnerOptionIntoView('owner-account', 2);
    expect(getElementById).toHaveBeenCalledWith('owner-account-opt-2');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });

    scrollOwnerOptionIntoView('owner-account', -1);
    expect(getElementById).toHaveBeenCalledTimes(1);

    getElementById.mockReturnValueOnce(null);
    expect(() => scrollOwnerOptionIntoView('owner-account', 3)).not.toThrow();
    getElementById.mockReturnValueOnce({});
    expect(() => scrollOwnerOptionIntoView('owner-account', 4)).not.toThrow();
  });
});

describe('OwnerPicker markup', () => {
  it('renders a searchable combobox for 负责人 and keeps the role select', () => {
    const out = html();
    expect(out).toContain(
      '<label class="field-label" for="owner-account">负责人<span class="opt">选填</span></label>',
    );
    expect(out).toContain(
      '<label class="field-label" for="owner-role">岗位<span class="opt">选填</span></label>',
    );
    expect(out).toMatch(/id="owner-account"[^>]*role="combobox"/);
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain('aria-controls="owner-account-listbox"');
    expect(out).toContain('aria-autocomplete="list"');
    expect(out).toContain('placeholder="搜索账号或直接输入姓名"');
    expect(out).toContain('id="owner"');
    expect(out).toContain('id="owner-role"');
    expect(out).toMatch(/id="owner-role"[^>]*role="combobox"/);
    expect(out).toContain('<span class="sel-txt">产品经理</span>');
    expect(out).toMatch(/id="owner-role-value"[^>]*value="产品经理"/);
    expect(out).not.toContain('<select id="owner-account"');
    expect(out).not.toContain('手填其他人员');
    expect(out).not.toContain('role="listbox"');
    expect(out).not.toContain('aria-label="清空负责人"');
    expect(out).not.toContain('<option');
    expect(roleSelectOptions().map((o) => o.value)).toEqual([...OWNER_ROLES]);
    expect(roleSelectOptions().every((o) => o.label === o.value)).toBe(true);
  });

  it('exposes exactly the 15 owner roles in grouped order and no old residual option', () => {
    const expected = [
      '产品经理', '产品总监', '项目经理', '项目经理助理', '交付经理',
      '部门经理', '结构工程师', '硬件开发工程师', '嵌入式软件工程师', '嵌入式开发工程师', 'PCB工程师',
      '生产总监', '生产经理', '品质主管', '仓库主管',
    ];
    expect(OWNER_ROLES).toEqual(expected);
    expect(roleSelectOptions().map((o) => o.value)).toEqual(expected);
    const residual = { owner: '外部人员', owner_role: '结构', owner_account_id: null };
    expect(roleSelectOptions({ value: residual }).map((o) => o.value)).toEqual(expected);
    expect(roleSelectOptions({ value: residual }).some((o) => o.value === '结构')).toBe(false);
  });

  it('shows only the selected name in the input for an account, without role text', () => {
    const out = html({
      value: { owner: '爱丽丝', owner_role: '产品经理', owner_account_id: 2 },
    });
    expect(out).toContain('value="爱丽丝"');
    expect(out).not.toContain('爱丽丝 · 产品经理');
    expect(out).not.toContain('爱丽丝 · ');
    expect(out).toContain('aria-label="清空负责人"');
    expect(out).toMatch(/id="owner-role"[^>]*/);
    expect(out).not.toMatch(/id="owner-role"[^>]*disabled/);
  });

  it('annotates duplicate selected display names with username in the input', () => {
    const out = html({
      accounts: [
        ...accounts,
        account({ id: 5, username: 'alice2', display_name: '爱丽丝', job_role: '结构工程师' }),
      ],
      value: { owner: '爱丽丝', owner_role: '产品经理', owner_account_id: 2 },
    });
    expect(out).toContain('value="爱丽丝（alice）"');
    expect(out).not.toContain('= "爱丽丝 · 产品经理"');
  });

  it('prefills manual owner text up to 64 chars and keeps the role select editable', () => {
    const name = '人'.repeat(64);
    const out = html({
      value: { owner: name, owner_role: '结构工程师', owner_account_id: null },
    });
    expect(out).toMatch(/maxlength="64"/i);
    expect(out).toContain(`value="${name}"`);
    expect(out).toContain('aria-label="清空负责人"');
    expect(out).toContain('<span class="sel-txt">结构工程师</span>');
    expect(out).toMatch(/id="owner-role-value"[^>]*value="结构工程师"/);
    expect(out).not.toMatch(/id="owner-role"[^>]*disabled/);
    expect(roleSelectOptions({ value: { owner: name, owner_role: '结构工程师', owner_account_id: null } }).map((o) => o.value)).toEqual([...OWNER_ROLES]);
  });

  it('shows a missing selected account fallback and retryable accounts error', () => {
    const out = html({
      value: { owner: '老王', owner_role: '硬件开发工程师', owner_account_id: 99 },
      accountsError: '账号列表加载失败，请重试',
      onRetryAccounts: () => {},
    });
    expect(out).toContain('value="老王"');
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

describe('OwnerCombo Escape handling', () => {
  const props = {
    mode: 'draft' as const,
    inputId: 'oc-esc',
    ariaLabel: '负责人',
    accounts: [account()],
    selected: { name: '' },
    onPick: vi.fn(),
    onClear: vi.fn(),
  };
  const inputOf = (h: { tree: () => TestElement }) =>
    collectElements(h.tree()).find((el) => el.props.id === 'oc-esc');

  it('closes the open list and swallows Esc', () => {
    const onCancel = vi.fn();
    const h = createHookHarness(OwnerCombo, { ...props, onCancel });
    (inputOf(h)?.props.onClick as () => void)();
    h.render();
    expect(inputOf(h)?.props['aria-expanded']).toBe(true);
    const ev = { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() };
    (inputOf(h)?.props.onKeyDown as (e: unknown) => void)(ev);
    h.render();
    expect(ev.preventDefault).toHaveBeenCalledTimes(1);
    expect(ev.stopPropagation).toHaveBeenCalledTimes(1);
    expect(inputOf(h)?.props['aria-expanded']).toBe(false);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('lets Esc bubble when closed in a dialog and still cancels inline', () => {
    const closed = createHookHarness(OwnerCombo, props);
    expect(inputOf(closed)?.props['aria-expanded']).toBe(false);
    const closedEv = { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() };
    (inputOf(closed)?.props.onKeyDown as (e: unknown) => void)(closedEv);
    expect(closedEv.preventDefault).not.toHaveBeenCalled();
    expect(closedEv.stopPropagation).not.toHaveBeenCalled();

    const onCancel = vi.fn();
    const inline = createHookHarness(OwnerCombo, { ...props, mode: 'inline', onCancel });
    expect(inputOf(inline)?.props['aria-expanded']).toBe(true);
    const inlineEv = { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() };
    (inputOf(inline)?.props.onKeyDown as (e: unknown) => void)(inlineEv);
    inline.render();
    expect(inlineEv.preventDefault).toHaveBeenCalledTimes(1);
    expect(inlineEv.stopPropagation).toHaveBeenCalledTimes(1);
    expect(inputOf(inline)?.props['aria-expanded']).toBe(false);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('OwnerCombo clear button', () => {
  it('shows clear when a draft is typed without a selected owner', () => {
    const props = {
      mode: 'draft' as const,
      inputId: 'oc-test',
      ariaLabel: '负责人',
      accounts: [account()],
      selected: { name: '' },
      onPick: vi.fn(),
      onClear: vi.fn(),
    };
    const h = createHookHarness(OwnerCombo, props);
    const clearBtn = () =>
      collectElements(h.tree()).find((el) => el.props.className === 'op-clear');
    expect(clearBtn()?.props.hidden).toBe(true);
    const input = collectElements(h.tree()).find((el) => el.props.id === 'oc-test');
    (input?.props.onChange as (event: unknown) => void)({ target: { value: '张三' } });
    h.render();
    expect(clearBtn()?.props.hidden).toBe(false);
    (clearBtn()?.props.onClick as () => void)();
    h.render();
    expect(props.onClear).toHaveBeenCalledTimes(1);
    expect(clearBtn()?.props.hidden).toBe(true);

    const picked = createHookHarness(OwnerCombo, {
      ...props,
      selected: { name: '爱丽丝' },
    });
    const pickedClear = collectElements(picked.tree()).find(
      (el) => el.props.className === 'op-clear',
    );
    expect(pickedClear?.props.hidden).toBe(false);
  });
});

describe('OwnerCombo inline positioning', () => {
  function makePop() {
    const classes = new Set<string>(['op-list']);
    const pop = {
      style: {} as Record<string, string>,
      offsetWidth: 280,
      offsetHeight: 180,
      classList: {
        add: (...names: string[]) => names.forEach((name) => classes.add(name)),
        remove: (...names: string[]) => names.forEach((name) => classes.delete(name)),
        contains: (name: string) => classes.has(name),
      },
      contains: (target: unknown) => target === pop,
    };
    return pop;
  }

  function applyRef(el: TestElement | undefined, value: unknown) {
    if (!el) throw new Error('ref target not found');
    const ref =
      (el as unknown as { ref?: unknown }).ref ??
      (el.props as unknown as { ref?: unknown }).ref;
    if (ref && typeof ref === 'object') (ref as { current: unknown }).current = value;
    else if (typeof ref === 'function') (ref as (next: unknown) => void)(value);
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
          if (collectElements(portal.children as never).some((el) => el.props.id === id)) {
            out.push(portal.containerInfo);
          }
          visit(portal.children);
        } else if ('props' in node) {
          visit((node as TestElement).props.children);
        }
      }
    };
    visit(tree);
    return out;
  }

  it('portals the inline list to body, anchors fixed under the input, keeps option clicks and outside dismiss', () => {
    const g = globalThis as unknown as { window?: unknown; document?: unknown };
    const prevWindow = g.window;
    const prevDocument = g.document;
    const body = { nodeType: 1 };
    const docListeners = new Map<string, ((event: unknown) => void)[]>();
    g.document = {
      body,
      getElementById: () => null,
      addEventListener: (type: string, handler: (event: unknown) => void) => {
        const list = docListeners.get(type) ?? [];
        list.push(handler);
        docListeners.set(type, list);
      },
      removeEventListener: (type: string, handler: (event: unknown) => void) => {
        docListeners.set(type, (docListeners.get(type) ?? []).filter((item) => item !== handler));
      },
    };
    g.window = {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    try {
      const onPick = vi.fn();
      const onCancel = vi.fn();
      const h = createHookHarness(OwnerCombo, {
        mode: 'inline',
        inputId: 'oc-pos',
        ariaLabel: '负责人',
        accounts: [account()],
        selected: { name: '爱丽丝' },
        onPick,
        onClear: vi.fn(),
        onCancel,
      });
      const tree = h.tree();
      expect(portalContainersOf(tree, 'oc-pos-list')).toEqual([body]);
      const pop = makePop();
      applyRef(collectElements(tree).find((el) => el.props.id === 'oc-pos-list'), pop);
      const input = {
        focus: vi.fn(),
        getBoundingClientRect: () => ({ left: 1200, top: 100, bottom: 132, width: 120, height: 32 }),
        closest: () => null,
      };
      applyRef(collectElements(tree).find((el) => el.props.id === 'oc-pos'), input);
      const wrap = {
        contains: (target: unknown) => target === wrap,
      };
      applyRef(collectElements(tree).find((el) => el.props.className === 'op is-inline'), wrap);
      h.runEffects();
      expect(pop.style.position).toBe('fixed');
      expect(pop.style.width).toBe('280px');
      expect(pop.style.left).toBe('992px');
      expect(pop.style.top).toBe('136px');

      const docMousedown = docListeners.get('mousedown') ?? [];
      docMousedown.forEach((handler) => handler({ target: pop }));
      h.render();
      expect(collectElements(h.tree()).find((el) => el.props.id === 'oc-pos')?.props['aria-expanded']).toBe(true);

      docMousedown.forEach((handler) => handler({ target: {} }));
      h.render();
      expect(collectElements(h.tree()).find((el) => el.props.id === 'oc-pos')?.props['aria-expanded']).toBe(false);
      expect(onCancel).toHaveBeenCalledTimes(1);

      const picked = createHookHarness(OwnerCombo, {
        mode: 'inline',
        inputId: 'oc-pos2',
        ariaLabel: '负责人',
        accounts: [account()],
        selected: { name: '爱丽丝' },
        onPick,
        onClear: vi.fn(),
      });
      const option = collectElements(picked.tree()).find(
        (el) => el.props.role === 'option' && el.props['data-name'] === '爱丽丝',
      );
      (option?.props.onClick as (() => void) | undefined)?.();
      expect(onPick).toHaveBeenCalledWith('爱丽丝', '产品经理', true, 2);
    } finally {
      g.window = prevWindow;
      g.document = prevDocument;
    }
  });
});

describe('OwnerPicker staff options', () => {
  it('merges active staff with uncovered active accounts and dedupes by account_id', () => {
    const options = ownerOptionsFor(accounts, '', staffOptions);
    expect(
      options.map((option) =>
        option.kind === 'staff'
          ? `s${option.staff.id}`
          : option.kind === 'account'
            ? `a${option.account.id}`
            : 'manual',
      ),
    ).toEqual(['s11', 's12', 's13', 's14', 's15', 's16', 'a2', 'manual']);
    expect(options.some((option) => option.kind === 'account' && option.account.id === 4)).toBe(false);
    const linked = options.find((option) => option.kind === 'staff' && option.staff.id === 11);
    expect(linked).toMatchObject({ kind: 'staff', label: '卡罗尔 · 结构工程师' });
    expect(uncoveredOwnerAccounts(accounts, staffOptions).map((a) => a.id)).toEqual([2]);
  });

  it('labels staff by name · role, prefers system_role, falls back to job_role and marks duplicate names', () => {
    expect(ownerStaffLabel(staffOption(11), staffOptions, uncoveredOwnerAccounts(accounts, staffOptions))).toBe(
      '卡罗尔 · 结构工程师',
    );
    expect(ownerStaffLabel(staffOption(14), staffOptions)).toBe('员工丁 · 品质主管');
    expect(ownerStaffLabel(staffOption(13), staffOptions)).toBe('员工丙 · 非系统岗位');
    expect(ownerStaffLabel(staffOption(12), staffOptions)).toBe('员工乙 · 品质主管（品质部）');
    expect(ownerStaffLabel(staffOption(15), staffOptions)).toBe('员工乙 · 结构工程师（结构部）');
    expect(ownerStaffLabel(staffOption(16), staffOptions)).toBe('员工戊');
  });

  it('searches staff by name, job_role, system_role and department with normalized text', () => {
    const ids = (query: string) =>
      ownerOptionsFor(accounts, query, staffOptions).map((option) =>
        option.kind === 'staff' ? option.staff.id : option.kind,
      );
    expect(ids('研发部')).toEqual([11, 'manual']);
    expect(ids(' 品质部 ')).toEqual([12, 'manual']);
    expect(ids('非系统岗位')).toEqual([13, 'manual']);
    expect(ids('品质主管')).toEqual([12, 14, 'manual']);
    expect(ids('结构工程师')).toEqual([11, 13, 14, 15, 'manual']);
    expect(ids('员工丙')).toEqual([13, 'manual']);
  });

  it('only auto-fills roles that are in the 15 owner roles and keeps the current role otherwise', () => {
    const linked = ownerOptionsFor(accounts, '卡罗尔', staffOptions)[0];
    expect(selectOwnerOption({ owner: '', owner_role: '产品经理', owner_account_id: null }, linked)).toEqual({
      owner: '卡罗尔',
      owner_role: '结构工程师',
      owner_account_id: 4,
    });

    const matchedSystemRole = ownerOptionsFor(accounts, '员工丁', staffOptions)[0];
    expect(selectOwnerOption({ owner: '', owner_role: '交付经理', owner_account_id: null }, matchedSystemRole)).toEqual({
      owner: '员工丁',
      owner_role: '品质主管',
      owner_account_id: null,
    });

    const noSystemRole = ownerOptionsFor(accounts, '员工乙', staffOptions).find(
      (option) => option.kind === 'staff' && option.staff.id === 12,
    );
    expect(noSystemRole).toBeTruthy();
    expect(selectOwnerOption({ owner: '', owner_role: '交付经理', owner_account_id: null }, noSystemRole!)).toEqual({
      owner: '员工乙',
      owner_role: '交付经理',
      owner_account_id: null,
    });

    const unmatchedSystemRole = ownerOptionsFor(accounts, '员工丙', staffOptions)[0];
    expect(staffPickRole(staffOption(13))).toBeNull();
    expect(selectOwnerOption({ owner: '', owner_role: '交付经理', owner_account_id: null }, unmatchedSystemRole)).toEqual({
      owner: '员工丙',
      owner_role: '交付经理',
      owner_account_id: null,
    });
  });

  it('keeps manual entry when no candidate matches and falls back to accounts when staff options are absent', () => {
    expect(ownerOptionsFor(accounts, '外部人员', staffOptions)).toEqual([
      {
        kind: 'manual',
        name: '外部人员',
        label: '使用『外部人员』作为负责人（手填，不关联账号）',
      },
    ]);
    const fallback = ownerOptionsFor(accounts, '', []);
    expect(fallback.map((option) => (option.kind === 'account' ? option.account.id : option.kind))).toEqual([2, 4, 'manual']);
  });

  it('opens filtered staff options in the picker and emits linked or unlinked selections', () => {
    const changes: OwnerFields[] = [];
    const h = createHookHarness(
      OwnerPicker,
      pickerProps({
        staffOptions,
        value: { owner: '', owner_role: '结构工程师', owner_account_id: null },
        onChange: (next) => changes.push(next),
      }),
    );
    const inputOf = () =>
      collectElements(h.tree()).find((el) => el.props.id === 'owner-account')!;
    (inputOf().props.onFocus as () => void)();
    h.render();
    (inputOf().props.onChange as (event: unknown) => void)({ target: { value: '研发部' } });
    h.render();
    const options = () => collectElements(h.tree()).filter((el) => el.type === 'li');
    expect(options().map((el) => el.props.children)).toEqual([
      '卡罗尔 · 结构工程师',
      '找不到？直接手填『研发部』',
    ]);
    (options()[0].props.onClick as () => void)();
    expect(changes).toEqual([
      { owner: '卡罗尔', owner_role: '结构工程师', owner_account_id: 4 },
    ]);

    const unlinkedChanges: OwnerFields[] = [];
    const h2 = createHookHarness(
      OwnerPicker,
      pickerProps({
        staffOptions,
        value: { owner: '', owner_role: '交付经理', owner_account_id: null },
        onChange: (next) => unlinkedChanges.push(next),
      }),
    );
    const inputOf2 = () =>
      collectElements(h2.tree()).find((el) => el.props.id === 'owner-account')!;
    (inputOf2().props.onFocus as () => void)();
    h2.render();
    (inputOf2().props.onChange as (event: unknown) => void)({ target: { value: '员工丙' } });
    h2.render();
    const unlinked = collectElements(h2.tree()).filter((el) => el.type === 'li');
    expect(unlinked.map((el) => el.props.children)).toEqual([
      '员工丙 · 非系统岗位',
      '找不到？直接手填『员工丙』',
    ]);
    (unlinked[0].props.onClick as () => void)();
    expect(unlinkedChanges).toEqual([
      { owner: '员工丙', owner_role: '交付经理', owner_account_id: null },
    ]);
  });

  it('shows account candidates when staff options are missing', () => {
    const h = createHookHarness(OwnerPicker, pickerProps());
    const input = collectElements(h.tree()).find((el) => el.props.id === 'owner-account')!;
    (input.props.onFocus as () => void)();
    h.render();
    expect(
      collectElements(h.tree())
        .filter((el) => el.type === 'li')
        .map((el) => el.props.children),
    ).toEqual(['爱丽丝', '卡罗尔', '找不到？直接手填']);
  });
});

describe('OwnerCombo full candidates and fixed manual entry', () => {
  const manyStaff: StaffOption[] = Array.from({ length: 26 }, (_, i) => ({
    id: 100 + i,
    name: `员工${String(i + 1).padStart(2, '0')}`,
    job_role: '结构工程师',
    system_role: null,
    department: '研发部',
    account_id: null,
  }));

  function comboProps(overrides: Record<string, unknown> = {}) {
    return {
      mode: 'inline' as const,
      inputId: 'oc-many',
      ariaLabel: '负责人',
      accounts: [] as Account[],
      staffOptions: manyStaff,
      selected: { name: '', role: '产品经理', isAccount: false },
      onPick: vi.fn(),
      onClear: vi.fn(),
      ...overrides,
    };
  }

  it('renders all 26 candidates in the scroll list with a fixed hand-fill entry and no more hint', () => {
    const html = renderToStaticMarkup(<OwnerCombo {...comboProps()} />);
    expect((html.match(/data-kind="staff"/g) ?? []).length).toBe(26);
    expect((html.match(/data-kind="manual"/g) ?? []).length).toBe(1);
    expect(html).toContain('找不到？直接手填');
    expect(html).not.toContain('还有');
    expect(html).not.toContain('请继续输入缩小范围');
  });

  it('filters across all candidates and keeps the hand-fill entry last; non-empty pick emits unlinked name', () => {
    const onPick = vi.fn();
    const h = createHookHarness(OwnerCombo, comboProps({ onPick }));
    const input = () => collectElements(h.tree()).find((el) => el.props.id === 'oc-many')!;
    (input().props.onChange as (event: unknown) => void)({ target: { value: '员工2' } });
    h.render();
    const options = () => collectElements(h.tree()).filter((el) => el.props.role === 'option');
    expect(options().map((el) => el.props['data-name'])).toEqual([
      '员工20',
      '员工21',
      '员工22',
      '员工23',
      '员工24',
      '员工25',
      '员工26',
      '员工2',
    ]);
    const last = options().at(-1)!;
    expect(last.props['data-kind']).toBe('manual');
    expect(last.props['data-name']).toBe('员工2');
    const main = collectElements(last).find((el) => el.props.className === 'op-main');
    expect(main?.props.children).toBe('找不到？直接手填『员工2』');
    (last.props.onClick as () => void)();
    expect(onPick).toHaveBeenCalledWith('员工2', null, false);
  });

  it('empty owner does not mark the blank hand-fill entry as selected in inline or draft', () => {
    for (const mode of ['inline', 'draft'] as const) {
      for (const staffOptions of [manyStaff, [] as StaffOption[]]) {
        const h = createHookHarness(OwnerCombo, comboProps({ mode, staffOptions }));
        if (mode === 'draft') {
          const input = collectElements(h.tree()).find((el) => el.props.id === 'oc-many')!;
          (input.props.onClick as () => void)();
          h.render();
        }
        const manual = collectElements(h.tree()).find(
          (el) => el.props.role === 'option' && el.props['data-kind'] === 'manual',
        )!;
        expect(manual.props['data-name']).toBe('');
        expect(manual.props['aria-selected']).toBe(false);
      }
    }
  });

  it('named manual selection still marks the typed hand-fill entry selected', () => {
    const h = createHookHarness(
      OwnerCombo,
      comboProps({
        selected: { name: '外部王工', role: '产品经理', isAccount: false },
      }),
    );
    const input = () => collectElements(h.tree()).find((el) => el.props.id === 'oc-many')!;
    (input().props.onChange as (event: unknown) => void)({ target: { value: '外部王工' } });
    h.render();
    const manual = collectElements(h.tree()).find(
      (el) => el.props.role === 'option' && el.props['data-kind'] === 'manual',
    )!;
    expect(manual.props['data-name']).toBe('外部王工');
    expect(manual.props['aria-selected']).toBe(true);
  });

  it('blank fixed hand-fill entry focuses input without clearing selected text and emits no pick', () => {
    const onPick = vi.fn();
    const h = createHookHarness(
      OwnerCombo,
      comboProps({
        selected: { name: '张三', role: '产品经理', isAccount: false },
        onPick,
      }),
    );
    const input = () => collectElements(h.tree()).find((el) => el.props.id === 'oc-many')!;
    const focus = vi.fn();
    const ref = (input() as unknown as { ref?: { current: unknown } }).ref;
    if (ref) ref.current = { focus };
    h.render();
    const manual = collectElements(h.tree()).find(
      (el) => el.props.role === 'option' && el.props['data-kind'] === 'manual',
    )!;
    expect(manual.props['data-name']).toBe('');
    (manual.props.onClick as () => void)();
    h.render();
    expect(onPick).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(input().props['aria-expanded']).toBe(true);
    expect(input().props.value).toBe('张三');
  });

  it('reviewer variant keeps account-only candidates and the old manual label behavior', () => {
    const html = renderToStaticMarkup(
      <OwnerCombo
        mode="inline"
        variant="reviewer"
        inputId="oc-reviewer"
        ariaLabel="审核人"
        accounts={accounts}
        selected={{ name: '', isAccount: false }}
        onPick={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    expect((html.match(/data-kind="account"/g) ?? []).length).toBe(2);
    expect(html).not.toContain('data-kind="manual"');
    const matched = ownerOptionsFor(accounts, '爱丽丝', [], 'reviewer');
    expect(matched).toHaveLength(1);
    expect(matched[0]).toMatchObject({ kind: 'account', account: { id: 2 } });
    const h = createHookHarness(
      OwnerCombo,
      comboProps({ variant: 'reviewer', accounts, staffOptions: [] }),
    );
    (collectElements(h.tree()).find((el) => el.props.id === 'oc-many')!.props
      .onChange as (event: unknown) => void)({ target: { value: '爱丽丝' } });
    h.render();
    const reviewerOptions = () =>
      collectElements(h.tree()).filter((el) => el.props.role === 'option');
    expect(reviewerOptions().map((el) => el.props['data-kind'])).toEqual([
      'account',
      'manual',
    ]);
    expect(
      collectElements(reviewerOptions().at(-1)!).find(
        (el) => el.props.className === 'op-main',
      )?.props.children,
    ).toBe('仍按手填『爱丽丝』使用');
    const none = ownerOptionsFor(accounts, '外部王工', [], 'reviewer');
    expect(none).toEqual([
      {
        kind: 'manual',
        name: '外部王工',
        label: '使用『外部王工』作为审核人（手填，不关联账号）',
      },
    ]);
  });

  it('OwnerPicker opens with a fixed hand-fill entry; blank entry focuses input, typed entry emits unlinked owner', () => {
    const changes: OwnerFields[] = [];
    const h = createHookHarness(
      OwnerPicker,
      pickerProps({ onChange: (next) => changes.push(next) }),
    );
    const input = () => collectElements(h.tree()).find((el) => el.props.id === 'owner-account')!;
    (input().props.onFocus as () => void)();
    h.render();
    const items = () => collectElements(h.tree()).filter((el) => el.type === 'li');
    expect(items().map((el) => el.props.children)).toEqual([
      '爱丽丝',
      '卡罗尔',
      '找不到？直接手填',
    ]);
    const focus = vi.fn();
    const ref = (input() as unknown as { ref?: { current: unknown } }).ref;
    if (ref) ref.current = { focus };
    (items()[2].props.onClick as () => void)();
    h.render();
    expect(changes).toEqual([]);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(input().props.value).toBe('');
    (input().props.onChange as (event: unknown) => void)({ target: { value: '外部人员' } });
    h.render();
    expect(items().map((el) => el.props.children)).toEqual([
      '使用『外部人员』作为负责人（手填，不关联账号）',
    ]);
    (items()[0].props.onClick as () => void)();
    expect(changes).toEqual([
      { owner: '外部人员', owner_role: '产品经理', owner_account_id: null },
    ]);
  });
});

describe('OwnerCombo staff options', () => {
  it('picks linked and unlinked staff with account linkage only when account_id exists', () => {
    const onPick = vi.fn();
    const h = createHookHarness(OwnerCombo, {
      mode: 'inline' as const,
      inputId: 'oc-staff',
      ariaLabel: '负责人',
      accounts,
      staffOptions,
      selected: { name: '', role: '结构工程师', isAccount: false },
      onPick,
      onClear: vi.fn(),
    });
    const options = () => collectElements(h.tree()).filter((el) => el.props.role === 'option');
    const linked = options().find(
      (el) => el.props['data-kind'] === 'staff' && el.props['data-name'] === '卡罗尔',
    );
    expect(linked).toBeTruthy();
    expect(
      options().some((el) => el.props['data-kind'] === 'account' && el.props['data-name'] === '卡罗尔'),
    ).toBe(false);
    (linked!.props.onClick as () => void)();
    expect(onPick).toHaveBeenLastCalledWith('卡罗尔', '结构工程师', true, 4);

    const onPickUnlinked = vi.fn();
    const h2 = createHookHarness(OwnerCombo, {
      mode: 'inline' as const,
      inputId: 'oc-staff-2',
      ariaLabel: '负责人',
      accounts,
      staffOptions: [staffOption(12)],
      selected: { name: '', role: '产品经理', isAccount: false },
      onPick: onPickUnlinked,
      onClear: vi.fn(),
    });
    const unlinked = collectElements(h2.tree()).find(
      (el) => el.props['data-kind'] === 'staff' && el.props['data-name'] === '员工乙',
    );
    expect(unlinked).toBeTruthy();
    (unlinked!.props.onClick as () => void)();
    expect(onPickUnlinked).toHaveBeenLastCalledWith('员工乙', null, false, null);
  });
});
