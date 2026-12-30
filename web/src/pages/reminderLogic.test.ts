import { describe, expect, it, vi } from 'vitest';
import {
  ADVANCE_DAY_OPTIONS,
  DEFAULT_ADVANCE_DAYS,
  REMINDER_PAGE_SIZE,
  UNREAD_POLL_MS,
  advanceDayText,
  badgeText,
  bellAriaLabel,
  formatReminderTime,
  pollUnreadCount,
  reminderNodeText,
  reminderOwnerText,
  reminderProjectText,
  reminderStageText,
  reminderTagClass,
  reminderTagText,
} from './reminderLogic';

describe('bell badge helpers', () => {
  it('badgeText 处理 0 / 1 / 99 / 100 / 120', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(1)).toBe('1');
    expect(badgeText(99)).toBe('99');
    expect(badgeText(100)).toBe('99+');
    expect(badgeText(120)).toBe('99+');
  });

  it('bellAriaLabel 有无未读文案不同', () => {
    expect(bellAriaLabel(0)).toBe('提醒中心');
    expect(bellAriaLabel(1)).toBe('提醒中心，未读 1 条');
    expect(bellAriaLabel(12)).toBe('提醒中心，未读 12 条');
  });

  it('轮询间隔 60s、每页 50、默认提前 3 天', () => {
    expect(UNREAD_POLL_MS).toBe(60_000);
    expect(REMINDER_PAGE_SIZE).toBe(50);
    expect(DEFAULT_ADVANCE_DAYS).toBe(3);
    expect(ADVANCE_DAY_OPTIONS).toEqual([1, 3, 7]);
    expect(ADVANCE_DAY_OPTIONS.map(advanceDayText)).toEqual(['1 天', '3 天', '7 天']);
  });

  it('pollUnreadCount 成功更新、失败保留当前值', async () => {
    await expect(pollUnreadCount(() => Promise.resolve({ unread_count: 7 }), 3)).resolves.toBe(7);
    const load = vi.fn(() => Promise.reject(new Error('network')));
    await expect(pollUnreadCount(load, 3)).resolves.toBe(3);
  });
});

describe('提醒展示纯函数', () => {
  it('三种类型标签文案与样式类', () => {
    expect(reminderTagText({ type: 'overdue', days: 5 })).toBe('已逾期 5 天');
    expect(reminderTagText({ type: 'today', days: 0 })).toBe('今天到期');
    expect(reminderTagText({ type: 'due_soon', days: 3 })).toBe('即将到期（还有 3 天）');
    expect(reminderTagClass({ type: 'overdue' })).toBe('tag-overdue');
    expect(reminderTagClass({ type: 'today' })).toBe('tag-today');
    expect(reminderTagClass({ type: 'due_soon' })).toBe('tag-soon');
  });

  it('项目、节点、阶段岗位文案', () => {
    expect(
      reminderProjectText({ project_name: '示例项目', project_no: 'P-001', project_model: 'M-1' }),
    ).toBe('示例项目（P-001·M-1）');
    expect(reminderNodeText({ node_no: 5, node_name: 'EVT 样机' })).toBe('#5 EVT 样机');
    expect(reminderStageText({ phase: 'EVT', owner_role: '硬件开发工程师' })).toBe('EVT · 硬件开发工程师');
  });

  it('负责人为空显示未指派，否则姓名·岗位', () => {
    expect(reminderOwnerText({ owner_name: '', owner_role: '硬件开发工程师' })).toBe('未指派');
    expect(reminderOwnerText({ owner_name: '   ', owner_role: '' })).toBe('未指派');
    expect(reminderOwnerText({ owner_name: '张三', owner_role: '硬件开发工程师' })).toBe('张三 · 硬件开发工程师');
    expect(reminderOwnerText({ owner_name: '张三', owner_role: '' })).toBe('张三 · —');
    expect(reminderOwnerText({ owner_name: '—', owner_role: '硬件开发工程师' })).toBe('未指派');
  });

  it('时间按 UTC 解析并显示上海时间 YYYY-MM-DD HH:mm', () => {
    expect(formatReminderTime('2026-12-20T16:10:00')).toBe('2026-12-21 00:10');
    expect(formatReminderTime('2026-12-20T01:05:00')).toBe('2026-12-20 09:05');
    expect(formatReminderTime('')).toBe('—');
    expect(formatReminderTime(null)).toBe('—');
  });
});

describe('ding 提醒展示', () => {
  it('叮一下标签与发送人', () => {
    expect(reminderTagText({ type: 'ding', days: 0 })).toBe('叮一下');
    expect(reminderTagClass({ type: 'ding' })).toBe('tag-ding');
    expect(
      reminderStageText({ type: 'ding', phase: '', owner_role: '', operator_name: '张三' }),
    ).toBe('发送人 张三');
    expect(
      reminderStageText({ type: 'ding', phase: '', owner_role: '', operator_name: ' ' }),
    ).toBe('叮一下');
    expect(reminderStageText({ type: 'ding', phase: '', owner_role: '' })).toBe('叮一下');
  });
});

describe('fill_actual 提醒展示', () => {
  it('补录实际完成日标签与阶段文案', () => {
    expect(reminderTagText({ type: 'fill_actual', days: 3 })).toBe('补录实际完成日');
    expect(reminderTagClass({ type: 'fill_actual' })).toBe('tag-fill');
    expect(
      reminderStageText({ type: 'fill_actual', days: 3, phase: '', owner_role: '' }),
    ).toBe('已完成缺实际完成日 3 个');
    expect(
      reminderStageText({ type: 'fill_actual', days: 12, phase: 'EVT', owner_role: '产品经理' }),
    ).toBe('已完成缺实际完成日 12 个');
  });
});
