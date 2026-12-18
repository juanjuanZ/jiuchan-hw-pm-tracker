import { ApiError } from '../api/client';
import type { AuthUser, Role } from '../api/types';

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
  if (detail === 'account_disabled') return '账号已停用，请联系管理员';
  if (detail === 'invalid_credentials') return '用户名或口令错误';
  if (err instanceof ApiError && err.status === 401) return '用户名或口令错误';
  return '登录失败，请重试';
}

export function validatePasswordChange(input: {
  current: string;
  next: string;
  confirm: string;
}): string | null {
  if (!input.current) return '请输入当前密码';
  if (input.next.length < 8) return '新密码至少 8 位';
  if (input.next === input.current) return '新密码不能与当前密码相同';
  if (input.next !== input.confirm) return '两次输入的新密码不一致';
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
      return '当前密码不正确';
    case 'password_too_short':
      return '新密码至少 8 位';
    case 'password_unchanged':
      return '新密码不能与当前密码相同';
    default:
      return '修改失败，请重试';
  }
}
