import { ApiError, apiErrorMessage } from '../api/client';
import type { Account, NodePatch, NodeStatus, ProjectNode } from '../api/types';
import { readableValidationMessages } from './formValidation';
import { clearOwner, selectOwnerOption, type OwnerOption } from './OwnerPicker';

export type NodeDateField = 'planStart' | 'planEnd' | 'actualStart' | 'actualEnd';
export type NodeDateApiField = 'plan_start_date' | 'plan_date' | 'actual_start_date' | 'actual_date';
export const NODE_DATE_FIELDS: NodeDateField[] = [
  'planStart',
  'planEnd',
  'actualStart',
  'actualEnd',
];
export const NODE_DATE_API: Record<NodeDateField, NodeDateApiField> = {
  planStart: 'plan_start_date',
  planEnd: 'plan_date',
  actualStart: 'actual_start_date',
  actualEnd: 'actual_date',
};

export type NodeDates = {
  planStart?: string | null;
  planEnd?: string | null;
  actualStart?: string | null;
  actualEnd?: string | null;
};

export function nodeDatePairErrorFor(
  field: NodeDateField,
  value: string,
  dates: NodeDates,
): string {
  if (!value) return '';
  const start = dates.planStart ?? '';
  const end = dates.planEnd ?? '';
  const actualStart = dates.actualStart ?? '';
  const actual = dates.actualEnd ?? '';
  if (field === 'planEnd' && start && value < start) {
    return `计划完成日不能早于计划开始日：请改到 ${start} 或之后（当前输入 ${value}）`;
  }
  if (field === 'planStart' && end && value > end) {
    return `计划开始日不能晚于计划完成日：请改到 ${end} 或之前（当前输入 ${value}）`;
  }
  if (field === 'planStart' && actual && value > actual) {
    return `计划开始日不能晚于实际完成日：请改到 ${actual} 或之前（当前输入 ${value}）`;
  }
  if (field === 'actualEnd' && start && value < start) {
    return `实际完成日不能早于计划开始日：请改到 ${start} 或之后（当前输入 ${value}）`;
  }
  if (field === 'actualEnd' && actualStart && value < actualStart) {
    return `实际完成日不能早于实际开始日：请改到 ${actualStart} 或之后（当前输入 ${value}）`;
  }
  if (field === 'actualStart' && actual && value > actual) {
    return `实际开始日不能晚于实际完成日：请改到 ${actual} 或之前（当前输入 ${value}）`;
  }
  return '';
}

export function nodeDatePairError(
  node: Pick<ProjectNode, 'plan_start_date' | 'plan_date' | 'actual_start_date' | 'actual_date'>,
  field: NodeDateField,
  value: string,
): string {
  return nodeDatePairErrorFor(field, value, {
    planStart: node.plan_start_date,
    planEnd: node.plan_date,
    actualStart: node.actual_start_date,
    actualEnd: node.actual_date,
  });
}

export function nodeFormDatePairErrors(dates: {
  plan_start_date: string;
  plan_date: string;
  actual_start_date: string;
  actual_date: string;
}): Partial<Record<NodeDateApiField, string>> {
  const errors: Partial<Record<NodeDateApiField, string>> = {};
  const start = dates.plan_start_date.trim();
  const end = dates.plan_date.trim();
  const actualStart = dates.actual_start_date.trim();
  const actual = dates.actual_date.trim();
  const range = {
    planStart: start,
    planEnd: end,
    actualStart,
    actualEnd: actual,
  };
  const startErr = nodeDatePairErrorFor('planStart', start, range);
  if (startErr) errors.plan_start_date = startErr;
  const planErr = nodeDatePairErrorFor('planEnd', end, range);
  if (planErr) errors.plan_date = planErr;
  const actualStartErr = nodeDatePairErrorFor('actualStart', actualStart, range);
  if (actualStartErr) errors.actual_start_date = actualStartErr;
  const actualErr = nodeDatePairErrorFor('actualEnd', actual, range);
  if (actualErr) errors.actual_date = actualErr;
  return errors;
}

export function nodeProgressCheck(raw: string): { value: number | null; error: string } {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return {
      value: null,
      error: '节点进度不能为空：请填写 0–100 的整数，如 60（当前为空）',
    };
  }
  if (!/^\d+$/.test(trimmed)) {
    return {
      value: null,
      error: `节点进度须为 0–100 的整数：请填写 0 到 100 之间的整数，如 60（当前输入 ${raw}）`,
    };
  }
  const num = Number(trimmed);
  if (num < 0 || num > 100) {
    return {
      value: null,
      error: `节点进度须在 0–100 之间：请填写 0 到 100 的整数（当前输入 ${raw}）`,
    };
  }
  return { value: num, error: '' };
}

export function nodeStatusProgressValue(status: NodeStatus, currentProgress: string): string {
  if (status === '已完成') return '100';
  if (status === '不适用') return '';
  if (status === '未开始') return '0';
  return currentProgress.trim() === '' ? '0' : currentProgress;
}

export function nodeStatusPatch(
  status: NodeStatus,
  currentProgress: number | null | undefined,
): { patch: NodePatch; toast: string } {
  if (status === '已完成') {
    return {
      patch: { status: '已完成', node_progress: 100 },
      toast: '已保存 · 已完成节点进度固定 100%',
    };
  }
  if (status === '不适用') {
    return { patch: { status: '不适用', node_progress: null }, toast: '已保存' };
  }
  if (status === '未开始') {
    return { patch: { status: '未开始', node_progress: 0 }, toast: '已保存' };
  }
  if (currentProgress === null || currentProgress === undefined) {
    return { patch: { status: '进行中', node_progress: 0 }, toast: '已保存' };
  }
  return { patch: { status: '进行中' }, toast: '已保存' };
}

export type NodeOwnerFields = {
  owner_name: string;
  owner_role: string;
  owner_account_id: number | null;
};

function nodeOwnerAccount(accounts: Account[], name: string): Account | null {
  return (
    accounts.find((item) => item.display_name === name && item.is_active !== false) ??
    accounts.find((item) => item.display_name === name) ??
    null
  );
}

export function nodeOwnerPickFields(
  current: NodeOwnerFields,
  accounts: Account[],
  name: string,
  role: string | null,
  isAccount: boolean,
  defaultRole: string,
  accountId?: number | null,
): NodeOwnerFields {
  if (isAccount && accountId != null) {
    return {
      owner_name: name,
      owner_role: role ?? (current.owner_role || defaultRole),
      owner_account_id: accountId,
    };
  }
  const account = isAccount ? nodeOwnerAccount(accounts, name) : null;
  let option: OwnerOption;
  let baseRole = current.owner_role || defaultRole;
  if (account) {
    option = { kind: 'account', account, label: account.display_name };
  } else {
    if (role) baseRole = role;
    option = { kind: 'manual', name, label: name };
  }
  const next = selectOwnerOption(
    {
      owner: current.owner_name,
      owner_role: baseRole,
      owner_account_id: current.owner_account_id,
    },
    option,
    defaultRole,
  );
  return {
    owner_name: next.owner,
    owner_role: role && account ? role : next.owner_role,
    owner_account_id: next.owner_account_id,
  };
}

export function nodeOwnerClearFields(defaultRole: string): NodeOwnerFields {
  const next = clearOwner(defaultRole);
  return {
    owner_name: next.owner,
    owner_role: next.owner_role,
    owner_account_id: next.owner_account_id,
  };
}

export function saveFailureMessage(reason: string, currentInput: string): string {
  const input = currentInput.trim() === '' ? '空' : currentInput;
  return `保存失败：${reason || '操作失败'}，请重试（当前输入 ${input}）`;
}

function apiDetailCode(body: unknown): string | null {
  if (typeof body === 'string') return body;
  if (body && typeof body === 'object' && 'detail' in body) {
    const detail = (body as { detail: unknown }).detail;
    if (typeof detail === 'string') return detail;
  }
  return null;
}

export function nodeErrorReason(err: unknown): string {
  if (err instanceof ApiError) {
    const mapped = apiErrorMessage(err, '');
    if (mapped) return mapped;
    if (err.status === 409 || apiDetailCode(err.body) === 'project_stopped') {
      return '项目已终止，不能再修改';
    }
    if (err.status === 422) {
      const messages = readableValidationMessages(err.body);
      if (messages.length > 0) return messages.join('；');
    }
    if (err.status === 404) return '项目不存在';
    if (err.status === 401) return '登录已失效，请重新登录';
  }
  return '操作失败';
}

export function nodeSaveErrorMessage(err: unknown, currentInput = ''): string {
  return saveFailureMessage(nodeErrorReason(err), currentInput);
}
