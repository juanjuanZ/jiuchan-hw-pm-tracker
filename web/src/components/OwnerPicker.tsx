import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { OWNER_ROLES } from '../api/types';
import type { Account, StaffOption } from '../api/types';
import Field from './Field';
import Select from './Select';
import './OwnerPicker.css';

export type OwnerFields = {
  owner: string;
  owner_role: string;
  owner_account_id: number | null;
};

export type OwnerOption =
  | { kind: 'account'; account: Account; label: string }
  | { kind: 'staff'; staff: StaffOption; label: string }
  | { kind: 'manual'; name: string; label: string };

export const DEFAULT_OWNER_ROLE = '产品经理';

export function activeOwnerOptions(accounts: Account[]): Account[] {
  return accounts.filter((account) => account.is_active);
}

export function ownerOptionLabel(account: Account, options: Account[] = []): string {
  const duplicated = options.some(
    (a) => a.id !== account.id && a.display_name === account.display_name,
  );
  return duplicated
    ? `${account.display_name}（${account.username}）`
    : account.display_name;
}

export function reviewerAccountLabel(account: Account, options: Account[] = []): string {
  const duplicated = options.some(
    (a) => a.id !== account.id && a.display_name === account.display_name,
  );
  const role = account.job_role || '—';
  const base = `${account.display_name} · ${role}`;
  return duplicated ? `${base}（${account.username}）` : base;
}

export type OwnerPickerVariant = 'owner' | 'reviewer';

export function normalizeOwnerSearch(raw: string): string {
  return raw.normalize('NFKC').trim().toLowerCase();
}

export function staffOptionRole(staff: StaffOption): string {
  return staff.system_role || staff.job_role || '';
}

export function staffPickRole(staff: StaffOption): string | null {
  const role = staff.system_role;
  return role && (OWNER_ROLES as readonly string[]).includes(role) ? role : null;
}

export function uncoveredOwnerAccounts(accounts: Account[], staffOptions: StaffOption[]): Account[] {
  const covered = new Set(
    staffOptions
      .map((staff) => staff.account_id)
      .filter((id): id is number => id !== null),
  );
  return activeOwnerOptions(accounts).filter((account) => !covered.has(account.id));
}

export function ownerStaffLabel(
  staff: StaffOption,
  staffOptions: StaffOption[] = [],
  accounts: Account[] = [],
): string {
  const role = staffOptionRole(staff);
  const base = role ? `${staff.name} · ${role}` : staff.name;
  const collides =
    staffOptions.some((other) => other.id !== staff.id && other.name === staff.name) ||
    accounts.some((account) => account.display_name === staff.name);
  if (!collides) return base;
  const extra = staff.department || `#${staff.id}`;
  return `${base}（${extra}）`;
}

export function ownerAccountLabel(
  account: Account,
  activeAccounts: Account[],
  staffOptions: StaffOption[],
): string {
  const label = ownerOptionLabel(account, activeAccounts);
  const collides = staffOptions.some((staff) => staff.name === account.display_name);
  if (!collides || label.includes('（')) return label;
  return `${account.display_name}（${account.username}）`;
}

export function ownerOptionsFor(
  accounts: Account[],
  query: string,
  staffOptions: StaffOption[] = [],
  variant: OwnerPickerVariant = 'owner',
): OwnerOption[] {
  const active = activeOwnerOptions(accounts);
  const reviewer = variant === 'reviewer';
  const uncovered = reviewer ? active : uncoveredOwnerAccounts(accounts, staffOptions);
  const q = normalizeOwnerSearch(query);
  const matchedStaff = reviewer
    ? []
    : q
      ? staffOptions.filter((staff) =>
          [staff.name, staff.job_role, staff.system_role, staff.department].some((field) =>
            normalizeOwnerSearch(field ?? '').includes(q),
          ),
        )
      : staffOptions;
  const matchedAccounts = q
    ? uncovered.filter((account) =>
        [account.display_name, account.username, account.job_role].some((field) =>
          normalizeOwnerSearch(field).includes(q),
        ),
      )
    : uncovered;
  const options: OwnerOption[] = [
    ...matchedStaff.map((staff) => ({
      kind: 'staff' as const,
      staff,
      label: ownerStaffLabel(staff, staffOptions, uncovered),
    })),
    ...matchedAccounts.map((account) => ({
      kind: 'account' as const,
      account,
      label: reviewer
        ? reviewerAccountLabel(account, active)
        : ownerAccountLabel(account, active, staffOptions),
    })),
  ];
  const manualName = query.trim();
  if (!reviewer) {
    options.push({
      kind: 'manual',
      name: manualName,
      label: manualName
        ? options.length > 0
          ? `找不到？直接手填『${manualName}』`
          : `使用『${manualName}』作为负责人（手填，不关联账号）`
        : '找不到？直接手填',
    });
  } else if (options.length === 0 && manualName) {
    options.unshift({
      kind: 'manual',
      name: manualName,
      label: `使用『${manualName}』作为审核人（手填，不关联账号）`,
    });
  }
  return options;
}

export function ownerInputLabel(
  value: OwnerFields,
  accounts: Account[],
  staffOptions: StaffOption[] = [],
  variant: OwnerPickerVariant = 'owner',
): string {
  if (value.owner_account_id !== null) {
    const active = activeOwnerOptions(accounts);
    const account = active.find((a) => a.id === value.owner_account_id);
    if (account) {
      return variant === 'reviewer'
        ? reviewerAccountLabel(account, active)
        : ownerAccountLabel(account, active, staffOptions);
    }
    return value.owner || '未知账号';
  }
  return value.owner;
}

export function selectOwnerOption(
  value: OwnerFields,
  option: OwnerOption,
  defaultRole: string = DEFAULT_OWNER_ROLE,
): OwnerFields {
  if (option.kind === 'account') {
    return {
      owner: option.account.display_name,
      owner_role: option.account.job_role,
      owner_account_id: option.account.id,
    };
  }
  if (option.kind === 'staff') {
    return {
      owner: option.staff.name,
      owner_role: staffPickRole(option.staff) ?? (value.owner_role || defaultRole || DEFAULT_OWNER_ROLE),
      owner_account_id: option.staff.account_id,
    };
  }
  return {
    owner: option.name.trim(),
    owner_role: value.owner_role || defaultRole || DEFAULT_OWNER_ROLE,
    owner_account_id: null,
  };
}

export function clearOwner(defaultRole: string = DEFAULT_OWNER_ROLE): OwnerFields {
  return {
    owner: '',
    owner_role: defaultRole || DEFAULT_OWNER_ROLE,
    owner_account_id: null,
  };
}

export function moveOwnerActiveIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return delta > 0 ? 0 : count - 1;
  return (current + delta + count) % count;
}

export function scrollOwnerOptionIntoView(accountId: string, active: number): void {
  if (active < 0 || typeof document === 'undefined') return;
  const option = document.getElementById(`${accountId}-opt-${active}`);
  if (option && typeof option.scrollIntoView === 'function') {
    option.scrollIntoView({ block: 'nearest' });
  }
}

export default function OwnerPicker({
  accountId,
  ownerId,
  roleId,
  roleButtonId,
  roleInputId,
  roleListId,
  value,
  accounts,
  staffOptions = [],
  accountsError,
  onRetryAccounts,
  disabled = false,
  ownerLabel = '项目负责人',
  defaultRole = DEFAULT_OWNER_ROLE,
  variant = 'owner',
  onChange,
}: {
  accountId: string;
  ownerId: string;
  roleId: string;
  roleButtonId?: string;
  roleInputId?: string;
  roleListId?: string;
  value: OwnerFields;
  accounts: Account[];
  staffOptions?: StaffOption[];
  accountsError?: string | null;
  onRetryAccounts?: () => void;
  disabled?: boolean;
  ownerLabel?: string;
  defaultRole?: string;
  variant?: OwnerPickerVariant;
  onChange: (next: OwnerFields) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = `${accountId}-listbox`;
  const reviewer = variant === 'reviewer';
  const noun = reviewer ? '审核人' : '负责人';
  const effectiveStaff = reviewer ? [] : staffOptions;
  const selectedLabel = ownerInputLabel(value, accounts, effectiveStaff, variant);
  const listOptions = open ? ownerOptionsFor(accounts, query ?? '', effectiveStaff, variant) : [];
  const active =
    listOptions.length > 0 ? Math.min(activeIndex, listOptions.length - 1) : -1;
  const hasValue = value.owner.trim() !== '' || value.owner_account_id !== null;
  const roleOptions: string[] = [...OWNER_ROLES];

  useEffect(() => {
    if (!open) return;
    scrollOwnerOptionIntoView(accountId, active);
  }, [open, active, accountId]);

  useEffect(() => {
    if (!open) return;
    function onOutsidePointerDown(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery(null);
      }
    }
    document.addEventListener('mousedown', onOutsidePointerDown);
    return () => document.removeEventListener('mousedown', onOutsidePointerDown);
  }, [open]);

  function closeList() {
    setOpen(false);
    setQuery(null);
    setActiveIndex(0);
  }

  function openList() {
    if (disabled) return;
    setOpen(true);
    setActiveIndex(0);
  }

  function choose(option: OwnerOption) {
    if (option.kind === 'manual' && !option.name) {
      // 固定手填入口：空输入时把焦点交回输入框并清空查询，不生成空负责人
      setQuery('');
      setOpen(true);
      inputRef.current?.focus();
      return;
    }
    onChange(selectOwnerOption(value, option, defaultRole));
    closeList();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        openList();
        return;
      }
      const next = moveOwnerActiveIndex(
        active,
        event.key === 'ArrowDown' ? 1 : -1,
        listOptions.length,
      );
      if (next >= 0) setActiveIndex(next);
      return;
    }
    if (event.key === 'Enter') {
      if (open && active >= 0 && listOptions[active]) {
        event.preventDefault();
        choose(listOptions[active]);
      }
      return;
    }
    if (event.key === 'Escape') {
      if (open) {
        event.preventDefault();
        closeList();
      }
      return;
    }
    if (event.key === 'Tab') closeList();
  }

  return (
    <>
      <Field label={ownerLabel} htmlFor={accountId} optional>
        <div className="owner-control" ref={rootRef}>
          <div className="owner-input-wrap">
            <input
              ref={inputRef}
              id={accountId}
              type="text"
              role="combobox"
              aria-expanded={open}
              aria-controls={listboxId}
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-activedescendant={
                open && active >= 0 ? `${accountId}-opt-${active}` : undefined
              }
              autoComplete="off"
              maxLength={64}
              placeholder="搜索账号或直接输入姓名"
              value={open && query !== null ? query : selectedLabel}
              disabled={disabled}
              onFocus={openList}
              onChange={(event) => {
                setOpen(true);
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleKeyDown}
              onBlur={closeList}
            />
            {hasValue && (
              <button
                type="button"
                className="owner-clear"
                aria-label={`清空${noun}`}
                disabled={disabled}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onChange(clearOwner(defaultRole));
                  closeList();
                }}
              >
                ×
              </button>
            )}
          </div>
          <input id={ownerId} type="hidden" value={value.owner} readOnly />
          {open && (
            <ul
              id={listboxId}
              className="owner-listbox"
              role="listbox"
              aria-label={`${ownerLabel}候选`}
            >
              {listOptions.map((option, index) => (
                <li
                  key={
                    option.kind === 'account'
                      ? `a-${option.account.id}`
                      : option.kind === 'staff'
                        ? `s-${option.staff.id}`
                        : 'manual'
                  }
                  id={`${accountId}-opt-${index}`}
                  role="option"
                  aria-selected={index === active}
                  className={`owner-option${index === active ? ' is-active' : ''}${
                    option.kind === 'manual' ? ' is-manual' : ''
                  }`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(option)}
                >
                  {option.label}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Field>
      {accountsError && (
        <p className="field-err" role="alert">
          {accountsError}
          {onRetryAccounts && (
            <button
              type="button"
              className="linkbtn"
              onClick={onRetryAccounts}
              disabled={disabled}
            >
              重试
            </button>
          )}
        </p>
      )}
      {!reviewer && (
        <Field label="岗位" htmlFor={roleButtonId ?? roleId} optional>
          <Select
            id={roleId}
            inputId={roleInputId}
            buttonId={roleButtonId}
            listId={roleListId}
            value={value.owner_role}
            disabled={disabled}
            options={roleOptions.map((role) => ({ value: role, label: role }))}
            placeholder="请选择岗位"
            onChange={(next) => onChange({ ...value, owner_role: next })}
          />
        </Field>
      )}
    </>
  );
}
