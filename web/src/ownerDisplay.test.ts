import { describe, expect, it } from 'vitest';
import { formatOwnerDisplay } from './ownerDisplay';

describe('formatOwnerDisplay', () => {
  it('formats name and role, dash for blank role, emptyName for blank owner', () => {
    expect(formatOwnerDisplay('张三', '结构')).toBe('张三 · 结构');
    expect(formatOwnerDisplay('张三', '')).toBe('张三 · —');
    expect(formatOwnerDisplay('张三', null)).toBe('张三 · —');
    expect(formatOwnerDisplay('  张三  ', ' 结构 ')).toBe('张三 · 结构');
    expect(formatOwnerDisplay('', '结构')).toBe('—');
    expect(formatOwnerDisplay('—', '结构')).toBe('—');
    expect(formatOwnerDisplay(null, '结构', '未指派')).toBe('未指派');
  });
});
