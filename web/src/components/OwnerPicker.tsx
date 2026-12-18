import { OWNER_ROLES } from '../api/types';
import type { Account } from '../api/types';

export type OwnerFields = {
  owner: string;
  owner_role: string;
  owner_account_id: number | null;
};

export function activeOwnerOptions(accounts: Account[]): Account[] {
  return accounts.filter((account) => account.is_active);
}

export function ownerOptionLabel(account: Account): string {
  return `${account.display_name} · ${account.job_role}`;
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
  const roleOptions: string[] = OWNER_ROLES.includes(value.owner_role as (typeof OWNER_ROLES)[number])
    ? [...OWNER_ROLES]
    : [value.owner_role, ...OWNER_ROLES];

  function handleAccountChange(raw: string) {
    if (raw === '') {
      onChange({ ...value, owner_account_id: null });
      return;
    }
    const id = Number(raw);
    const account = options.find((a) => a.id === id);
    if (!account) return;
    onChange({
      owner_account_id: account.id,
      owner: account.display_name,
      owner_role: account.job_role,
    });
  }

  return (
    <>
      <div className="fld">
        <label htmlFor={accountId}>负责人账号</label>
        <select
          id={accountId}
          value={selectedId === null ? '' : String(selectedId)}
          disabled={disabled}
          onChange={(event) => handleAccountChange(event.target.value)}
        >
          {options.map((account) => (
            <option key={account.id} value={String(account.id)}>
              {ownerOptionLabel(account)}
            </option>
          ))}
          {selectedMissing && (
            <option value={String(selectedId)}>
              {value.owner || '未知账号'}
              {value.owner_role ? ` · ${value.owner_role}` : ''}
            </option>
          )}
          <option value="">手填其他人员</option>
        </select>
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
      </div>
      <div className="fld">
        <label htmlFor={ownerId}>{ownerLabel}</label>
        <input
          id={ownerId}
          type="text"
          maxLength={20}
          value={value.owner}
          disabled={disabled || selectedId !== null}
          onChange={(event) => onChange({ ...value, owner: event.target.value })}
        />
      </div>
      <div className="fld">
        <label htmlFor={roleId}>岗位</label>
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
      </div>
    </>
  );
}
