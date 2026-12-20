import type { AdvanceDays, ReminderItem } from '../api/types';
import { formatLogTime } from './ProjectDetailPage';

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
  if (item.type === 'overdue') return `已逾期 ${item.days} 天`;
  if (item.type === 'today') return '今天到期';
  return `即将到期（还有 ${item.days} 天）`;
}

export function reminderTagClass(item: Pick<ReminderItem, 'type'>): string {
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

export function reminderStageText(item: Pick<ReminderItem, 'phase' | 'owner_role'>): string {
  return `${item.phase} · ${item.owner_role}`;
}

export function reminderOwnerText(
  item: Pick<ReminderItem, 'owner_name' | 'owner_role'>,
): string {
  const name = item.owner_name.trim();
  if (!name) return '未指派';
  const role = item.owner_role.trim();
  return role ? `${name} · ${role}` : name;
}

export function formatReminderTime(raw: string | null | undefined): string {
  return formatLogTime(raw);
}

export function advanceDayText(day: AdvanceDays): string {
  return `${day} 天`;
}
