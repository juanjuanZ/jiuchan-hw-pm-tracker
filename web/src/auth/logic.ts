import { ApiError } from '../api/client';
import type { AuthUser, Role } from '../api/types';
import {
  confirmPasswordError,
  newPasswordError,
  passwordMismatchError,
  passwordSameAsCurrentError,
  requiredError,
} from '../components/formValidation';

export type AuthScreen = 'login' | 'change-password' | 'shell';

export function resolveAuthScreen(user: AuthUser | null): AuthScreen {
  if (!user) return 'login';
  return user.must_change_password ? 'change-password' : 'shell';
}

export const ROLE_LABELS: Record<Role, string> = { admin: '管理员', member: '成员' };

export function roleLabel(role: Role): string {
  return ROLE_LABELS[role] ?? role;
}

export function isAdmin(user: AuthUser | null): boolean {
  return user?.role === 'admin';
}

export function loginErrorMessage(err: unknown): string {
  const detail = errorDetail(err);
  if (detail === 'account_disabled') return '账号已停用，请联系管理员启用（当前账号已停用）';
  if (detail === 'invalid_credentials') {
    return '用户名或口令错误，请核对后重新输入（当前输入不匹配）';
  }
  if (err instanceof ApiError && err.status === 401) {
    return '用户名或口令错误，请核对后重新输入（当前输入不匹配）';
  }
  return '登录失败，请重试';
}

export type PasswordChangeField = 'current' | 'next' | 'confirm';
export type PasswordChangeInput = Record<PasswordChangeField, string>;

export const PASSWORD_FIELD_ORDER: PasswordChangeField[] = ['current', 'next', 'confirm'];
export const PASSWORD_FIELD_IDS: Record<PasswordChangeField, string> = {
  current: 'fp-old',
  next: 'fp-new',
  confirm: 'fp-confirm',
};

export function passwordChangeFieldErrors(
  input: PasswordChangeInput,
): Partial<Record<PasswordChangeField, string>> {
  const errors: Partial<Record<PasswordChangeField, string>> = {};
  const current = requiredError('当前密码', input.current);
  if (current) errors.current = current;
  const next =
    newPasswordError(input.next) || passwordSameAsCurrentError(input.next, input.current);
  if (next) errors.next = next;
  const confirm = confirmPasswordError(input.confirm) || passwordMismatchError(input.next, input.confirm);
  if (confirm) errors.confirm = confirm;
  return errors;
}

export function validatePasswordChange(input: PasswordChangeInput): string | null {
  const errors = passwordChangeFieldErrors(input);
  for (const key of PASSWORD_FIELD_ORDER) {
    if (errors[key]) return errors[key]!;
  }
  return null;
}

function errorDetail(err: unknown): string | null {
  if (!(err instanceof ApiError)) return null;
  const body = err.body;
  if (body && typeof body === 'object' && 'detail' in body) {
    const detail = (body as { detail: unknown }).detail;
    if (typeof detail === 'string') return detail;
  }
  return null;
}

export function changePasswordErrorMessage(err: unknown): string {
  switch (errorDetail(err)) {
    case 'invalid_current_password':
      return '当前密码不正确，请重新输入当前密码（当前密码不匹配）';
    case 'password_too_short':
      return '新密码至少 8 位，请改为 8 位以上的新密码（当前长度不足）';
    case 'password_unchanged':
      return '新密码不能与当前密码相同，请换一个新密码（当前与当前密码相同）';
    default:
      return '修改失败，请重试';
  }
}
