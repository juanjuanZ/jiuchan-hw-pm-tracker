import { useState } from 'react';
import { OWNER_ROLES } from '../api/types';
import type { Account } from '../api/types';
import Field from './Field';
import './OwnerPicker.css';

export type OwnerFields = {
  owner: string;
  owner_role: string;
  owner_account_id: number | null;
};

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

export function applyOwnerAccountChange(
  value: OwnerFields,
  raw: string,
  options: Account[],
): OwnerFields {
  if (raw === '') {
    return { ...value, owner: '', owner_account_id: null };
  }
  if (raw === 'manual') {
    return {
      ...value,
      owner: value.owner_account_id === null ? value.owner : '',
      owner_account_id: null,
    };
  }
  const id = Number(raw);
  const account = options.find((a) => a.id === id);
  if (!account) return value;
  return {
    owner_account_id: account.id,
    owner: account.display_name,
    owner_role: account.job_role,
  };
}

export default function OwnerPicker({
  accountId,
  ownerId,
  roleId,
  value,
  accounts,
  accountsError,
  onRetryAccounts,
  disabled = false,
  ownerLabel = '项目负责人',
  onChange,
}: {
  accountId: string;
  ownerId: string;
  roleId: string;
  value: OwnerFields;
  accounts: Account[];
  accountsError?: string | null;
  onRetryAccounts?: () => void;
  disabled?: boolean;
  ownerLabel?: string;
  onChange: (next: OwnerFields) => void;
}) {
  const options = activeOwnerOptions(accounts);
  const selectedId = value.owner_account_id;
  const selectedAccount = selectedId === null ? undefined : options.find((a) => a.id === selectedId);
  const selectedMissing = selectedId !== null && !selectedAccount;
  const [manualMode, setManualMode] = useState(selectedId === null && value.owner.trim() !== '');
  const showManual = selectedId === null && (manualMode || value.owner.trim() !== '');
  const roleOptions: string[] = OWNER_ROLES.includes(value.owner_role as (typeof OWNER_ROLES)[number])
    ? [...OWNER_ROLES]
    : [value.owner_role, ...OWNER_ROLES];

  function handleAccountChange(raw: string) {
    setManualMode(raw === 'manual');
    onChange(applyOwnerAccountChange(value, raw, options));
  }

  return (
    <>
      <Field label={ownerLabel} htmlFor={accountId} optional>
        <div className="owner-control">
          <select
            id={accountId}
            value={selectedId === null ? (showManual ? 'manual' : '') : String(selectedId)}
            disabled={disabled}
            onChange={(event) => handleAccountChange(event.target.value)}
          >
            <option value="">请选择账号，或选「手填其他人员」</option>
            {options.map((account) => (
              <option key={account.id} value={String(account.id)}>
                {ownerOptionLabel(account, options)}
              </option>
            ))}
            {selectedMissing && (
              <option value={String(selectedId)}>
                {value.owner || '未知账号'}
              </option>
            )}
            <option value="manual">手填其他人员</option>
          </select>
          {showManual && (
            <input
              id={ownerId}
              className="manual-owner"
              type="text"
              maxLength={64}
              placeholder="填写人名"
              aria-label="手填负责人姓名"
              value={value.owner}
              disabled={disabled}
              onChange={(event) => onChange({ ...value, owner: event.target.value })}
              onBlur={(event) => onChange({ ...value, owner: event.target.value.trim() })}
            />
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
      <Field label="岗位" htmlFor={roleId} optional>
        <select
          id={roleId}
          value={value.owner_role}
          disabled={disabled}
          onChange={(event) => onChange({ ...value, owner_role: event.target.value })}
        >
          {roleOptions.map((role) => (
            <option key={role} value={role}>
              {role}
            </option>
          ))}
        </select>
      </Field>
    </>
  );
}
