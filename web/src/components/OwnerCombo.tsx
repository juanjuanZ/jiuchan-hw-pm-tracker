import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Account, StaffOption } from '../api/types';
import {
  DEFAULT_OWNER_ROLE,
  activeOwnerOptions,
  normalizeOwnerSearch,
  ownerAccountLabel,
  ownerOptionLabel,
  ownerStaffLabel,
  reviewerAccountLabel,
  scrollOwnerOptionIntoView,
  staffPickRole,
  uncoveredOwnerAccounts,
  type OwnerPickerVariant,
} from './OwnerPicker';
import { placePop, portalToBody } from './popPosition';
import './OwnerPicker.css';

export type OwnerComboSelected = { name: string; role?: string; isAccount?: boolean };

type ComboOption =
  | { kind: 'account'; account: Account; label: string; key: string }
  | { kind: 'staff'; staff: StaffOption; label: string; key: string }
  | { kind: 'manual'; name: string; label: string; key: string };

export type OwnerComboProps = {
  mode: 'inline' | 'draft';
  inputId: string;
  ariaLabel: string;
  accounts: Account[];
  staffOptions?: StaffOption[];
  selected: OwnerComboSelected;
  defaultRole?: string;
  onPick: (
    name: string,
    role: string | null,
    isAccount: boolean,
    accountId?: number | null,
  ) => void;
  onClear: () => void;
  onCancel?: () => void;
  query?: string | null;
  variant?: OwnerPickerVariant;
};

function buildOptions(
  accounts: Account[],
  rawQuery: string,
  staffOptions: StaffOption[] = [],
  variant: OwnerPickerVariant = 'owner',
): { options: ComboOption[]; more: number } {
  const active = activeOwnerOptions(accounts);
  const reviewer = variant === 'reviewer';
  const uncovered = reviewer ? active : uncoveredOwnerAccounts(accounts, staffOptions);
  const trimmed = rawQuery.trim();
  const q = normalizeOwnerSearch(rawQuery);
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
  const all: ComboOption[] = [
    ...matchedStaff.map((staff) => ({
      kind: 'staff' as const,
      staff,
      label: ownerStaffLabel(staff, staffOptions, uncovered),
      key: `s-${staff.id}`,
    })),
    ...matchedAccounts.map((account) => ({
      kind: 'account' as const,
      account,
      label: reviewer
        ? reviewerAccountLabel(account, active)
        : ownerAccountLabel(account, active, staffOptions),
      key: `a-${account.id}`,
    })),
  ];
  const shown = all.slice(0, 8);
  const options: ComboOption[] = [...shown];
  if (trimmed) {
    options.push({
      kind: 'manual',
      name: trimmed,
      label: all.length > 0
        ? `仍按手填『${trimmed}』使用`
        : `使用『${trimmed}』作为${reviewer ? '审核人' : '负责人'}（手填，不关联账号）`,
      key: 'manual',
    });
  }
  return { options, more: Math.max(0, all.length - shown.length) };
}

export default function OwnerCombo({
  mode,
  inputId,
  ariaLabel,
  accounts,
  staffOptions = [],
  selected,
  defaultRole = DEFAULT_OWNER_ROLE,
  onPick,
  onClear,
  onCancel,
  query = null,
  variant = 'owner',
}: OwnerComboProps) {
  const active = activeOwnerOptions(accounts);
  const reviewer = variant === 'reviewer';
  const effectiveStaff = reviewer ? [] : staffOptions;
  const labelFor = (name: string) => {
    const exact = active.find((a) => a.display_name === name);
    if (!exact) return name;
    return reviewer
      ? reviewerAccountLabel(exact, active)
      : ownerOptionLabel(exact, active);
  };
  const selectedLabel = selected.isAccount === false ? selected.name : labelFor(selected.name);
  const [open, setOpen] = useState(mode === 'inline');
  const [text, setText] = useState(mode === 'inline' ? (query ?? selectedLabel) : selectedLabel);
  const [filterText, setFilterText] = useState(mode === 'inline' ? (query ?? '') : '');
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const listId = `${inputId}-list`;
  const { options, more } = buildOptions(accounts, filterText, effectiveStaff, variant);
  const hasClear = !!selected.name || text.trim().length > 0;

  useEffect(() => {
    if (!open) {
      setText(selectedLabel);
      setFilterText('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected.name, open]);

  useEffect(() => {
    if (!open || !popRef.current || !inputRef.current) return;
    const place = () => {
      if (popRef.current && inputRef.current) {
        placePop(popRef.current, inputRef.current, mode === 'inline');
      }
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, options.length, more, mode]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        wrapRef.current &&
        !wrapRef.current.contains(target) &&
        !popRef.current?.contains(target)
      ) {
        setOpen(false);
        setFilterText('');
        setText(selectedLabel);
        if (mode === 'inline') onCancel?.();
      }
    };
    document.addEventListener('mousedown', onDoc, true);
    return () => document.removeEventListener('mousedown', onDoc, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, selectedLabel]);

  useEffect(() => {
    if (mode === 'inline') {
      inputRef.current?.focus();
    }
  }, [mode]);

  useEffect(() => {
    if (!open || activeIdx < 0) return;
    scrollOwnerOptionIntoView(inputId, activeIdx);
  }, [open, activeIdx, inputId]);

  function showList(next: string, display = next) {
    setText(display);
    setFilterText(next);
    setOpen(true);
    setActiveIdx(buildOptions(accounts, next, effectiveStaff, variant).options.length > 0 ? 0 : -1);
  }

  function close() {
    setOpen(false);
    setFilterText('');
  }

  function pick(option: ComboOption) {
    close();
    if (option.kind === 'account') {
      onPick(option.account.display_name, option.account.job_role, true, option.account.id);
    } else if (option.kind === 'staff') {
      onPick(
        option.staff.name,
        staffPickRole(option.staff),
        option.staff.account_id !== null,
        option.staff.account_id,
      );
    } else {
      onPick(option.name, null, false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        showList('', mode === 'inline' ? selectedLabel : selectedLabel);
        return;
      }
      if (options.length > 0) {
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        setActiveIdx((prev) => (prev + delta + options.length) % options.length);
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (open && activeIdx >= 0 && options[activeIdx]) {
        pick(options[activeIdx]);
      } else {
        const manual = filterText.trim();
        if (manual) {
          close();
          onPick(manual, null, false);
        }
      }
      return;
    }
    if (event.key === 'Escape') {
      // List closed in a dialog: let Esc bubble so the dialog can close.
      if (!open && mode !== 'inline') return;
      event.preventDefault();
      event.stopPropagation();
      close();
      setText(selectedLabel);
      if (mode === 'inline') onCancel?.();
      return;
    }
    if (event.key === 'Tab') {
      close();
      if (mode === 'inline') onCancel?.();
    }
  }

  function clear() {
    setText('');
    setFilterText('');
    setOpen(false);
    onClear();
    inputRef.current?.focus();
  }

  return (
    <div className={`op is-${mode}`} ref={wrapRef}>
      <input
        ref={inputRef}
        id={inputId}
        className="op-input"
        type="text"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-autocomplete="list"
        aria-controls={listId}
        aria-label={ariaLabel}
        aria-activedescendant={open && activeIdx >= 0 ? `${inputId}-opt-${activeIdx}` : undefined}
        placeholder="搜索账号，或直接输入人名"
        value={text}
        onChange={(event) => {
          showList(event.target.value);
        }}
        onClick={() => {
          if (!open) showList('', mode === 'inline' ? selectedLabel : '');
        }}
        onKeyDown={handleKeyDown}
      />
      <button
        type="button"
        className="op-clear"
        aria-label={reviewer ? '清空审核人' : '清空负责人'}
        hidden={!hasClear}
        onMouseDown={(event) => event.preventDefault()}
        onClick={clear}
      >
        ×
      </button>
      {mode === 'inline' ? portalToBody(
        <div
          ref={popRef}
          id={listId}
          className="op-list"
          role="listbox"
          hidden={!open}
        >
          {open && (
            <>
              {options.length === 0 && <div className="op-empty">无可选项</div>}
              {options.map((option, index) => {
                const selectedAccount =
                  option.kind === 'account' &&
                  option.account.display_name === selected.name &&
                  selected.isAccount !== false;
                const selectedManual =
                  option.kind === 'manual' &&
                  option.name === selected.name &&
                  selected.isAccount !== false
                    ? false
                    : option.kind === 'manual' &&
                      option.name === selected.name &&
                      selected.isAccount === false;
                const isSelected = option.kind === 'account' ? selectedAccount : selectedManual;
                return (
                  <div
                    key={option.key}
                    id={`${inputId}-opt-${index}`}
                    className={`op-opt${index === activeIdx ? ' is-active' : ''}${
                      option.kind === 'manual' ? ' handfill' : ''
                    }`}
                    role="option"
                    data-idx={index}
                    data-kind={option.kind}
                    data-name={
                      option.kind === 'account'
                        ? option.account.display_name
                        : option.kind === 'staff'
                          ? option.staff.name
                          : option.name
                    }
                    aria-selected={isSelected}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActiveIdx(index)}
                    onClick={() => pick(option)}
                  >
                    <span className="op-main">{option.label}</span>
                    <span className="chk" aria-hidden="true">✓</span>
                  </div>
                );
              })}
              {more > 0 && (
                <div className="op-hint">还有 {more} 条，请继续输入缩小范围</div>
              )}
            </>
          )}
        </div>
      ) : (
        <div
          ref={popRef}
          id={listId}
          className="op-list"
          role="listbox"
          hidden={!open}
        >
          {open && (
            <>
              {options.length === 0 && <div className="op-empty">无可选项</div>}
              {options.map((option, index) => {
                const selectedAccount =
                  option.kind === 'account' &&
                  option.account.display_name === selected.name &&
                  selected.isAccount !== false;
                const selectedManual =
                  option.kind === 'manual' &&
                  option.name === selected.name &&
                  selected.isAccount !== false
                    ? false
                    : option.kind === 'manual' &&
                      option.name === selected.name &&
                      selected.isAccount === false;
                const isSelected = option.kind === 'account' ? selectedAccount : selectedManual;
                return (
                  <div
                    key={option.key}
                    id={`${inputId}-opt-${index}`}
                    className={`op-opt${index === activeIdx ? ' is-active' : ''}${
                      option.kind === 'manual' ? ' handfill' : ''
                    }`}
                    role="option"
                    data-idx={index}
                    data-kind={option.kind}
                    data-name={
                      option.kind === 'account'
                        ? option.account.display_name
                        : option.kind === 'staff'
                          ? option.staff.name
                          : option.name
                    }
                    aria-selected={isSelected}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActiveIdx(index)}
                    onClick={() => pick(option)}
                  >
                    <span className="op-main">{option.label}</span>
                    <span className="chk" aria-hidden="true">✓</span>
                  </div>
                );
              })}
              {more > 0 && (
                <div className="op-hint">还有 {more} 条，请继续输入缩小范围</div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function ownerPickRole(
  role: string | null,
  currentRole: string,
  defaultRole: string,
): string {
  if (role) return role;
  return currentRole || defaultRole || DEFAULT_OWNER_ROLE;
}
