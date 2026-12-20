import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import {
  PASSWORD_FIELD_ORDER,
  changePasswordErrorMessage,
  loginErrorMessage,
  passwordChangeFieldErrors,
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
  it('maps 401 to a specific credential message with fix hint', () => {
    expect(loginErrorMessage(new ApiError(401, { detail: 'invalid_credentials' }))).toBe(
      '用户名或口令错误，请核对后重新输入（当前输入不匹配）',
    );
    expect(loginErrorMessage(new ApiError(403, { detail: 'account_disabled' }))).toBe(
      '账号已停用，请联系管理员启用（当前账号已停用）',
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
  it('requires the current password with a specific message', () => {
    expect(validatePasswordChange({ current: '', next: 'NewPassw0rd!', confirm: 'NewPassw0rd!' })).toBe(
      '当前密码不能为空，请填写当前密码（当前为空）',
    );
  });

  it('rejects short new passwords with current length', () => {
    expect(validatePasswordChange({ current: 'OldPassw0rd!', next: 'short', confirm: 'short' })).toBe(
      '新密码至少 8 位，请改为 8 位以上的新密码（当前 5 位）',
    );
  });

  it('rejects a new password identical to the current one', () => {
    expect(
      validatePasswordChange({
        current: 'SamePassw0rd!',
        next: 'SamePassw0rd!',
        confirm: 'SamePassw0rd!',
      }),
    ).toBe('新密码不能与当前密码相同，请换一个新密码（当前与当前密码相同）');
  });

  it('rejects mismatched confirmation', () => {
    expect(
      validatePasswordChange({
        current: 'OldPassw0rd!',
        next: 'NewPassw0rd!',
        confirm: 'OtherPassw0rd!',
      }),
    ).toBe('两次输入的新密码不一致，请重新输入确认新密码（当前两次不一致）');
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

describe('passwordChangeFieldErrors', () => {
  it('returns errors in visual order with concrete messages', () => {
    const errors = passwordChangeFieldErrors({
      current: 'oldpass1',
      next: 'abc123',
      confirm: 'abc124',
    });
    expect(PASSWORD_FIELD_ORDER.map((key) => Boolean(errors[key]))).toEqual([false, true, true]);
    expect(errors.next).toBe('新密码至少 8 位，请改为 8 位以上的新密码（当前 6 位）');
    expect(errors.confirm).toBe('两次输入的新密码不一致，请重新输入确认新密码（当前两次不一致）');
  });

  it('reports empty required fields and same-as-current password', () => {
    const empty = passwordChangeFieldErrors({ current: '', next: '', confirm: '' });
    expect(empty).toEqual({
      current: '当前密码不能为空，请填写当前密码（当前为空）',
      next: '新密码不能为空，请填写新密码（当前为空）',
      confirm: '确认新密码不能为空，请再次输入新密码（当前为空）',
    });
    const same = passwordChangeFieldErrors({
      current: 'SamePassw0rd!',
      next: 'SamePassw0rd!',
      confirm: 'SamePassw0rd!',
    });
    expect(same).toEqual({
      next: '新密码不能与当前密码相同，请换一个新密码（当前与当前密码相同）',
    });
  });
});

describe('changePasswordErrorMessage', () => {
  it('maps backend detail codes to specific Chinese messages', () => {
    expect(changePasswordErrorMessage(new ApiError(400, { detail: 'invalid_current_password' }))).toBe(
      '当前密码不正确，请重新输入当前密码（当前密码不匹配）',
    );
    expect(changePasswordErrorMessage(new ApiError(400, { detail: 'password_too_short' }))).toBe(
      '新密码至少 8 位，请改为 8 位以上的新密码（当前长度不足）',
    );
    expect(changePasswordErrorMessage(new ApiError(400, { detail: 'password_unchanged' }))).toBe(
      '新密码不能与当前密码相同，请换一个新密码（当前与当前密码相同）',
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
