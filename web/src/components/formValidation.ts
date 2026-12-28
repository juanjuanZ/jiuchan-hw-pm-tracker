export const PASSWORD_MIN_LENGTH = 8;
export const ATTACHMENT_EXTENSIONS = [
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'txt',
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'zip',
] as const;
export const ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024;
export const ATTACHMENT_MAX_PER_NODE = 5;
export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export function requiredError(label: string, value: string): string {
  return String(value ?? '').trim()
    ? ''
    : `${label}不能为空，请填写${label}（当前为空）`;
}

export function usernameError(value: string): string {
  const s = String(value ?? '').trim();
  if (!s) return '用户名不能为空，请填写用户名（当前为空）';
  if (!USERNAME_PATTERN.test(s)) {
    return `用户名需为 3–32 位小写字母、数字或 . _ -，请按此规则修改（当前填了「${s}」）`;
  }
  return '';
}

export function displayNameError(value: string): string {
  const s = String(value ?? '').trim();
  if (!s) return '显示名不能为空，请填写显示名（当前为空）';
  if (s.length > 64) return `显示名不能超过 64 个字符，当前 ${s.length} 个`;
  return '';
}

export function postError(value: string): string {
  return String(value ?? '').trim()
    ? ''
    : '岗位不能为空，请选择岗位（当前未选择）';
}

export function progressError(value: string): string {
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (!/^\d+$/.test(s) || Number(s) > 100) {
    return `节点进度需为 0–100 的整数，当前填了 ${s}`;
  }
  return '';
}

export function newPasswordError(value: string): string {
  const s = String(value ?? '');
  if (!s) return '新密码不能为空，请填写新密码（当前为空）';
  if (s.length < PASSWORD_MIN_LENGTH) {
    return `新密码至少 ${PASSWORD_MIN_LENGTH} 位，请改为 ${PASSWORD_MIN_LENGTH} 位以上的新密码（当前 ${s.length} 位）`;
  }
  return '';
}

export function confirmPasswordError(value: string): string {
  return String(value ?? '')
    ? ''
    : '确认新密码不能为空，请再次输入新密码（当前为空）';
}

export function passwordSameAsCurrentError(next: string, current: string): string {
  if (!next || !current) return '';
  return next === current
    ? '新密码不能与当前密码相同，请换一个新密码（当前与当前密码相同）'
    : '';
}

export function passwordMismatchError(next: string, confirm: string): string {
  if (!next || !confirm) return '';
  return next === confirm
    ? ''
    : '两次输入的新密码不一致，请重新输入确认新密码（当前两次不一致）';
}

export function dateFormatError(raw: string): string {
  return `日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「${String(raw ?? '').trim()}」）`;
}

const MATERIAL_URL_INVALID =
  '输出资料链接需以 http:// 或 https:// 开头且是有效地址（如 https://example.com/doc）';

export function materialUrlError(raw: string | null | undefined): string {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  if (text.length > 500) {
    return `输出资料链接不能超过 500 字（当前 ${text.length} 字）`;
  }
  const match = /^(https?):\/\/([^/?#\s]+)([^\s]*)$/i.exec(text);
  if (!match) return MATERIAL_URL_INVALID;
  try {
    new URL(text);
  } catch {
    return MATERIAL_URL_INVALID;
  }
  return '';
}

export function emailError(raw: string | null | undefined): string {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const valid =
    text.length <= 254 &&
    /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(text);
  return valid ? '' : '邮箱格式不正确，例如 name@example.com';
}

export function planDateRangeError(start: string, finish: string): string {
  const s = String(start ?? '').trim();
  const e = String(finish ?? '').trim();
  if (s && e && e < s) {
    return `计划完成日不能早于计划开始日（当前：开始 ${s}、完成 ${e}）`;
  }
  return '';
}

export function rangeDatePairError(
  start: string,
  finish: string,
  startLabel: string,
  finishLabel: string,
): string {
  const s = String(start ?? '').trim();
  const e = String(finish ?? '').trim();
  if (s && e && e < s) {
    return `${finishLabel}不能早于${startLabel}（当前：开始 ${s}、完成 ${e}）`;
  }
  return '';
}

export function readableValidationMessages(body: unknown): string[] {
  const candidates: string[] = [];
  if (body && typeof body === 'object') {
    if ('detail' in body) {
      const detail = (body as { detail: unknown }).detail;
      if (typeof detail === 'string') candidates.push(detail);
      else if (Array.isArray(detail)) {
        for (const item of detail) {
          if (item && typeof item === 'object' && 'msg' in item) {
            candidates.push(String((item as { msg: unknown }).msg));
          } else if (typeof item === 'string') candidates.push(item);
        }
      }
    }
    if ('errors' in body && Array.isArray((body as { errors: unknown }).errors)) {
      for (const item of (body as { errors: unknown[] }).errors) {
        if (item && typeof item === 'object' && 'message' in item) {
          candidates.push(String((item as { message: unknown }).message));
        } else if (typeof item === 'string') candidates.push(item);
      }
    }
  }
  const messages: string[] = [];
  for (const candidate of candidates) {
    const cleaned = candidate.replace(/^Value error,\s*/i, '').trim();
    if (cleaned && /[一-鿿]/.test(cleaned) && !messages.includes(cleaned)) {
      messages.push(cleaned);
    }
  }
  return messages;
}

export function firstErrorKey(
  errors: Record<string, string>,
  order: string[],
): string | null {
  for (const key of order) {
    if (errors[key]) return key;
  }
  return Object.keys(errors).find((key) => errors[key]) ?? null;
}

type FocusTarget = { focus: () => void };

export function focusFirstInvalid(
  root: Pick<ParentNode, 'querySelector'> | null,
  order: string[],
  resolve?: (key: string) => FocusTarget | null,
): boolean {
  const focusFirst = (selector: (key: string) => string): boolean => {
    for (const key of order) {
      const el =
        resolve?.(key) ??
        root?.querySelector<HTMLElement>(selector(key)) ??
        null;
      if (el) {
        el.focus();
        return true;
      }
    }
    return false;
  };
  return (
    focusFirst((key) => `[data-field="${key}"] [aria-invalid="true"]`) ||
    focusFirst(
      (key) =>
        `[data-field="${key}"] input, [data-field="${key}"] select, [data-field="${key}"] textarea`,
    )
  );
}

export function attachmentTypeError(name: string): string {
  const base = String(name ?? '').replace(/\\/g, '/').split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  const ext = dot >= 0 ? base.slice(dot + 1).toLowerCase() : '';
  return (ATTACHMENT_EXTENSIONS as readonly string[]).includes(ext)
    ? ''
    : `不支持的文件类型：${String(name ?? '')}`;
}

export function attachmentSizeError(size: number): string {
  if (size <= ATTACHMENT_MAX_BYTES) return '';
  return `文件不能超过 50MB（当前 ${(size / 1024 / 1024).toFixed(1)} MB）`;
}

export function attachmentCountError(existingCount: number, adding = 1): string {
  return existingCount + adding > ATTACHMENT_MAX_PER_NODE
    ? '每个节点最多 5 个附件'
    : '';
}
