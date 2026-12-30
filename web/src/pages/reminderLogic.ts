import type { AdvanceDays, ReminderItem } from '../api/types';
import { formatLogTime } from './ProjectDetailPage';
import { formatOwnerDisplay } from '../ownerDisplay';

export const REMINDER_PAGE_SIZE = 50;
export const UNREAD_POLL_MS = 60_000;
export const DEFAULT_ADVANCE_DAYS: AdvanceDays = 3;
export const ADVANCE_DAY_OPTIONS: AdvanceDays[] = [1, 3, 7];

export function badgeText(unread: number): string {
  if (!unread || unread <= 0) return '';
  return unread > 99 ? '99+' : String(unread);
}

export function bellAriaLabel(unread: number): string {
  return unread > 0 ? `提醒中心，未读 ${unread} 条` : '提醒中心';
}

export function pollUnreadCount(
  load: () => Promise<{ unread_count: number }>,
  current: number,
): Promise<number> {
  return load()
    .then((result) => result.unread_count)
    .catch(() => current);
}

export function reminderTagText(item: Pick<ReminderItem, 'type' | 'days'>): string {
  if (item.type === 'node_done') return '节点完成通知';
  if (item.type === 'ding') return '叮一下';
  if (item.type === 'fill_actual') return '补录实际完成日';
  if (item.type === 'overdue') return `已逾期 ${item.days} 天`;
  if (item.type === 'today') return '今天到期';
  return `即将到期（还有 ${item.days} 天）`;
}

export function reminderTagClass(item: Pick<ReminderItem, 'type'>): string {
  if (item.type === 'node_done') return 'tag-done';
  if (item.type === 'ding') return 'tag-ding';
  if (item.type === 'fill_actual') return 'tag-fill';
  if (item.type === 'overdue') return 'tag-overdue';
  if (item.type === 'today') return 'tag-today';
  return 'tag-soon';
}

export function reminderProjectText(
  item: Pick<ReminderItem, 'project_name' | 'project_no' | 'project_model'>,
): string {
  return `${item.project_name}（${item.project_no}·${item.project_model}）`;
}

export function reminderNodeText(item: Pick<ReminderItem, 'node_no' | 'node_name'>): string {
  return `#${item.node_no} ${item.node_name}`;
}

export function reminderStageText(
  item: Pick<ReminderItem, 'phase' | 'owner_role'> &
    Partial<Pick<ReminderItem, 'type' | 'operator_name' | 'days'>>,
): string {
  if (item.type === 'node_done') {
    const operator = (item.operator_name ?? '').trim();
    return operator ? `已完成 · 操作人 ${operator}` : '已完成';
  }
  if (item.type === 'ding') {
    const operator = (item.operator_name ?? '').trim();
    return operator ? `发送人 ${operator}` : '叮一下';
  }
  if (item.type === 'fill_actual') {
    return `已完成缺实际完成日 ${item.days} 个`;
  }
  return `${item.phase} · ${item.owner_role}`;
}

export function reminderOwnerText(
  item: Pick<ReminderItem, 'owner_name' | 'owner_role'>,
): string {
  return formatOwnerDisplay(item.owner_name, item.owner_role, '未指派');
}

export function formatReminderTime(raw: string | null | undefined): string {
  return formatLogTime(raw);
}

export function advanceDayText(day: AdvanceDays): string {
  return `${day} 天`;
}
