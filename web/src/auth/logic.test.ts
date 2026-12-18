import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import {
  changePasswordErrorMessage,
  loginErrorMessage,
  resolveAuthScreen,
  validatePasswordChange,
} from './logic';

describe('resolveAuthScreen', () => {
  it('maps no user to login', () => {
    expect(resolveAuthScreen(null)).toBe('login');
  });

  it('maps must_change_password to change-password and false to shell', () => {
    const base = {
      id: 1,
      username: 'admin',
      display_name: '管理员',
      job_role: '产品经理',
      role: 'admin' as const,
    };
    expect(resolveAuthScreen({ ...base, must_change_password: true, onboarding_completed: false })).toBe(
      'change-password',
    );
    expect(resolveAuthScreen({ ...base, must_change_password: false, onboarding_completed: false })).toBe('shell');
  });
});

describe('loginErrorMessage', () => {
  it('maps 401 to a friendly credential message', () => {
    expect(loginErrorMessage(new ApiError(401, { detail: 'invalid_credentials' }))).toBe(
      '用户名或口令错误',
    );
    expect(loginErrorMessage(new ApiError(403, { detail: 'account_disabled' }))).toBe(
      '账号已停用，请联系管理员',
    );
  });

  it('maps network and other failures to a generic message without internal codes', () => {
    const network = loginErrorMessage(new TypeError('Failed to fetch'));
    const server = loginErrorMessage(new ApiError(500, { detail: 'internal_trace_xyz' }));
    expect(network).toBe('登录失败，请重试');
    expect(server).toBe('登录失败，请重试');
    expect(server).not.toContain('internal_trace_xyz');
  });
});

describe('validatePasswordChange', () => {
  it('requires the current password', () => {
    expect(validatePasswordChange({ current: '', next: 'NewPassw0rd!', confirm: 'NewPassw0rd!' })).toBe(
      '请输入当前密码',
    );
  });

  it('rejects short new passwords', () => {
    expect(validatePasswordChange({ current: 'OldPassw0rd!', next: 'short', confirm: 'short' })).toBe(
      '新密码至少 8 位',
    );
  });

  it('rejects a new password identical to the current one', () => {
    expect(
      validatePasswordChange({
        current: 'SamePassw0rd!',
        next: 'SamePassw0rd!',
        confirm: 'SamePassw0rd!',
      }),
    ).toBe('新密码不能与当前密码相同');
  });

  it('rejects mismatched confirmation', () => {
    expect(
      validatePasswordChange({
        current: 'OldPassw0rd!',
        next: 'NewPassw0rd!',
        confirm: 'OtherPassw0rd!',
      }),
    ).toBe('两次输入的新密码不一致');
  });

  it('accepts a valid change', () => {
    expect(
      validatePasswordChange({
        current: 'OldPassw0rd!',
        next: 'NewPassw0rd!',
        confirm: 'NewPassw0rd!',
      }),
    ).toBeNull();
  });
});

describe('changePasswordErrorMessage', () => {
  it('maps backend detail codes to Chinese messages', () => {
    expect(changePasswordErrorMessage(new ApiError(400, { detail: 'invalid_current_password' }))).toBe(
      '当前密码不正确',
    );
    expect(changePasswordErrorMessage(new ApiError(400, { detail: 'password_too_short' }))).toBe(
      '新密码至少 8 位',
    );
    expect(changePasswordErrorMessage(new ApiError(400, { detail: 'password_unchanged' }))).toBe(
      '新密码不能与当前密码相同',
    );
  });

  it('maps unknown and network errors to a generic message without leaking details', () => {
    const unknown = changePasswordErrorMessage(new ApiError(500, { detail: 'db_error_stack' }));
    const network = changePasswordErrorMessage(new Error('Failed to fetch'));
    expect(unknown).toBe('修改失败，请重试');
    expect(network).toBe('修改失败，请重试');
    expect(unknown).not.toContain('db_error_stack');
  });
});
