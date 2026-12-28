import { describe, expect, it } from 'vitest';
import {
  PASSWORD_MIN_LENGTH,
  attachmentCountError,
  attachmentSizeError,
  attachmentTypeError,
  confirmPasswordError,
  dateFormatError,
  displayNameError,
  firstErrorKey,
  focusFirstInvalid,
  newPasswordError,
  passwordMismatchError,
  passwordSameAsCurrentError,
  planDateRangeError,
  postError,
  progressError,
  rangeDatePairError,
  requiredError,
  usernameError,
} from './formValidation';

describe('formValidation required and account rules', () => {
  it('formats required errors with label and current empty value', () => {
    expect(requiredError('项目编号', '')).toBe(
      '项目编号不能为空，请填写项目编号（当前为空）',
    );
    expect(requiredError('项目名称', '  ')).toBe(
      '项目名称不能为空，请填写项目名称（当前为空）',
    );
    expect(requiredError('项目名称', 'X1')).toBe('');
  });

  it('validates username format with current value', () => {
    expect(usernameError('')).toBe('用户名不能为空，请填写用户名（当前为空）');
    expect(usernameError('Ab')).toBe(
      '用户名需为 3–32 位小写字母、数字或 . _ -，请按此规则修改（当前填了「Ab」）',
    );
    expect(usernameError('-abc')).toContain('当前填了「-abc」');
    expect(usernameError('a'.repeat(33))).toContain('3–32');
    expect(usernameError('alice.admin_1')).toBe('');
    expect(usernameError('a.b')).toBe('');
  });

  it('validates display name length with current count', () => {
    expect(displayNameError('')).toBe('显示名不能为空，请填写显示名（当前为空）');
    const long = '名'.repeat(65);
    expect(displayNameError(long)).toBe('显示名不能超过 64 个字符，当前 65 个');
    expect(displayNameError('名'.repeat(64))).toBe('');
  });

  it('validates post selection', () => {
    expect(postError('')).toBe('岗位不能为空，请选择岗位（当前未选择）');
    expect(postError('   ')).toBe('岗位不能为空，请选择岗位（当前未选择）');
    expect(postError('产品经理')).toBe('');
  });

  it('validates progress 0-100 integer and allows empty', () => {
    expect(progressError('')).toBe('');
    expect(progressError('0')).toBe('');
    expect(progressError('100')).toBe('');
    expect(progressError('101')).toBe('节点进度需为 0–100 的整数，当前填了 101');
    expect(progressError('-1')).toBe('节点进度需为 0–100 的整数，当前填了 -1');
    expect(progressError('5.5')).toBe('节点进度需为 0–100 的整数，当前填了 5.5');
    expect(progressError('abc')).toBe('节点进度需为 0–100 的整数，当前填了 abc');
  });
});

describe('formValidation password rules', () => {
  it('keeps the 8-character minimum and reports current length', () => {
    expect(PASSWORD_MIN_LENGTH).toBe(8);
    expect(newPasswordError('')).toBe('新密码不能为空，请填写新密码（当前为空）');
    expect(newPasswordError('abc')).toBe(
      '新密码至少 8 位，请改为 8 位以上的新密码（当前 3 位）',
    );
    expect(newPasswordError('12345678')).toBe('');
  });

  it('reports empty, same-as-current and mismatch copy', () => {
    expect(confirmPasswordError('')).toBe(
      '确认新密码不能为空，请再次输入新密码（当前为空）',
    );
    expect(confirmPasswordError('x')).toBe('');
    expect(passwordSameAsCurrentError('Abcd1234', 'Abcd1234')).toBe(
      '新密码不能与当前密码相同，请换一个新密码（当前与当前密码相同）',
    );
    expect(passwordSameAsCurrentError('Abcd12345', 'Abcd1234')).toBe('');
    expect(passwordMismatchError('Abcd1234', 'Abcd12345')).toBe(
      '两次输入的新密码不一致，请重新输入确认新密码（当前两次不一致）',
    );
    expect(passwordMismatchError('Abcd1234', 'Abcd1234')).toBe('');
    expect(passwordMismatchError('', 'x')).toBe('');
  });
});

describe('formValidation date pair rules', () => {
  it('dates format error includes the current raw value', () => {
    expect(dateFormatError(' 2026-M/D ')).toBe(
      '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-M/D」）',
    );
  });

  it('plan finish must not precede start; equal and empty are allowed', () => {
    expect(planDateRangeError('2026-12-20', '2026-12-18')).toBe(
      '计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）',
    );
    expect(planDateRangeError('2026-12-20', '2026-12-20')).toBe('');
    expect(planDateRangeError('2026-12-20', '2026-12-21')).toBe('');
    expect(planDateRangeError('', '2026-12-18')).toBe('');
    expect(planDateRangeError('2026-12-20', '')).toBe('');
    expect(planDateRangeError('', '')).toBe('');
  });

  it('rangeDatePairError supports other date pair labels with same format', () => {
    expect(
      rangeDatePairError('2026-12-20', '2026-12-18', '开始日期', '结束日期'),
    ).toBe('结束日期不能早于开始日期（当前：开始 2026-12-20、完成 2026-12-18）');
    expect(rangeDatePairError('2026-12-20', '2026-12-20', '开始日期', '结束日期')).toBe('');
  });
});

describe('formValidation first error focus', () => {
  it('picks the first error following field order', () => {
    expect(
      firstErrorKey({ b: 'err', c: 'err' }, ['a', 'b', 'c']),
    ).toBe('b');
    expect(firstErrorKey({ c: 'err', a: 'err' }, ['a', 'b', 'c'])).toBe('a');
    expect(firstErrorKey({}, ['a'])).toBeNull();
    expect(firstErrorKey({ x: 'err' }, ['a'])).toBe('x');
  });

  it('focuses the first invalid control via data-field lookup', () => {
    const focused: string[] = [];
    const fakeEl = (name: string) => ({
      focus: () => focused.push(name),
    });
    const makeRoot = (
      fields: Record<string, { invalid?: string; control?: string }>,
    ) => ({
      querySelector: (selector: string) => {
        const match = /^\[data-field="([^"]+)"\]/.exec(selector);
        if (!match) return null;
        const spec = fields[match[1]];
        if (!spec) return null;
        const hasControl = / (input|select|textarea)\b/.test(selector);
        const name = hasControl
          ? spec.control
          : selector.includes('[aria-invalid="true"]')
            ? spec.invalid
            : undefined;
        return name ? fakeEl(name) : null;
      },
    });

    const regressionRoot = makeRoot({
      name: { control: 'name' },
      finish: { invalid: 'finish-invalid', control: 'finish' },
    });
    expect(focusFirstInvalid(regressionRoot, ['name', 'finish'])).toBe(true);
    expect(focused).toEqual(['finish-invalid']);

    const bothInvalid = makeRoot({
      name: { invalid: 'name-invalid', control: 'name' },
      finish: { invalid: 'finish-invalid', control: 'finish' },
    });
    expect(focusFirstInvalid(bothInvalid, ['finish', 'name'])).toBe(true);
    expect(focusFirstInvalid(bothInvalid, ['name', 'finish'])).toBe(true);
    expect(focused).toEqual(['finish-invalid', 'finish-invalid', 'name-invalid']);

    const noInvalid = makeRoot({
      name: { control: 'name' },
      finish: { control: 'finish' },
    });
    expect(focusFirstInvalid(noInvalid, ['missing', 'finish', 'name'])).toBe(true);
    expect(focused).toEqual(['finish-invalid', 'finish-invalid', 'name-invalid', 'finish']);

    expect(focusFirstInvalid(noInvalid, ['missing'])).toBe(false);
    expect(
      focusFirstInvalid(null, ['start'], (key) =>
        key === 'start' ? fakeEl('start') : null,
      ),
    ).toBe(true);
    expect(
      focusFirstInvalid(noInvalid, ['finish'], (key) =>
        key === 'finish' ? fakeEl('resolved') : null,
      ),
    ).toBe(true);
    expect(focused).toEqual([
      'finish-invalid',
      'finish-invalid',
      'name-invalid',
      'finish',
      'start',
      'resolved',
    ]);
  });
});

describe('附件校验', () => {
  it('类型白名单（忽略大小写、取路径末段）与错误文案', () => {
    expect(attachmentTypeError('报告.pdf')).toBe('');
    expect(attachmentTypeError('PIC.PNG')).toBe('');
    expect(attachmentTypeError('x.jpeg')).toBe('');
    expect(attachmentTypeError('evil.exe')).toBe('不支持的文件类型：evil.exe');
    expect(attachmentTypeError('a.html')).toBe('不支持的文件类型：a.html');
    expect(attachmentTypeError('noext')).toBe('不支持的文件类型：noext');
    expect(attachmentTypeError('C:\\tmp\\run.bat')).toBe(
      '不支持的文件类型：C:\\tmp\\run.bat',
    );
  });

  it('大小上限与一位小数文案', () => {
    expect(attachmentSizeError(0)).toBe('');
    expect(attachmentSizeError(50 * 1024 * 1024)).toBe('');
    expect(attachmentSizeError(50 * 1024 * 1024 + 1)).toBe(
      '文件不能超过 50MB（当前 50.0 MB）',
    );
    expect(attachmentSizeError(51 * 1024 * 1024)).toBe(
      '文件不能超过 50MB（当前 51.0 MB）',
    );
  });

  it('每节点最多 5 个', () => {
    expect(attachmentCountError(4, 1)).toBe('');
    expect(attachmentCountError(5, 1)).toBe('每个节点最多 5 个附件');
    expect(attachmentCountError(4, 2)).toBe('每个节点最多 5 个附件');
  });
});
