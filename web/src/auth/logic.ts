import { ApiError } from '../api/client';
import type { AuthUser } from '../api/types';

export type AuthScreen = 'login' | 'change-password' | 'shell';

export function resolveAuthScreen(user: AuthUser | null): AuthScreen {
  if (!user) return 'login';
  return user.must_change_password ? 'change-password' : 'shell';
}

export function loginErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.status === 401) return '账号或密码不正确';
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
