import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { detailBackView, detailView } from '../App';
import type { ReminderItem } from '../api/types';
import ReminderCenterPage, {
  DEFAULT_REMINDER_FILTER,
  ReminderCenterView,
  type ReminderCenterViewProps,
} from './ReminderCenterPage';

function item(overrides: Partial<ReminderItem> = {}): ReminderItem {
  return {
    id: 1,
    type: 'overdue',
    days: 5,
    project_id: 7,
    project_no: 'P-001',
    project_name: '示例项目',
    project_model: 'M-1',
    node_id: 11,
    node_no: 5,
    node_name: 'EVT 样机',
    phase: 'EVT',
    owner_role: '硬件开发工程师',
    owner_name: '张三',
    plan_date: '2026-12-15',
    created_at: '2026-12-20T01:05:00',
    read_at: null,
    is_read: false,
    ...overrides,
  };
}

const noop = () => undefined;

function renderView(overrides: Partial<ReminderCenterViewProps> = {}) {
  const props: ReminderCenterViewProps = {
    filter: 'all',
    items: [],
    total: 0,
    hasMore: false,
    unreadCount: 0,
    loading: false,
    onFilterChange: noop,
    onRetry: noop,
    onLoadMore: noop,
    onMarkAllRead: noop,
    onOpenReminder: noop,
    ...overrides,
  };
  return renderToStaticMarkup(<ReminderCenterView {...props} />).replace(/<!-- -->/g, '');
}

describe('ReminderCenterView 状态与布局', () => {
  it('默认筛选为全部，未读 0 时禁用全部标为已读，显示设置入口', () => {
    expect(DEFAULT_REMINDER_FILTER).toBe('all');
    const html = renderView({ unreadCount: 0 });
    expect(html).toMatch(/aria-pressed="false">未读</);
    expect(html).toMatch(/aria-pressed="true">全部</);
    expect((html.match(/aria-pressed="true"/g) ?? []).length).toBe(1);
    expect(html).toContain('提醒中心');
    expect(html).toContain('未读 0 条');
    expect(html).toMatch(/<button type="button" class="btn btn-sm" disabled="">全部标为已读<\/button>/);
    expect(html).toContain('设置');
  });

  it('未读大于 0 时显示未读数和可点击的全部标为已读', () => {
    const html = renderView({ unreadCount: 4 });
    expect(html).toContain('未读 4 条');
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>全部标为已读</);
  });

  it('空列表显示暂无提醒与共 0 条', () => {
    const html = renderView({ hasMore: true });
    expect(html).toContain('暂无提醒');
    expect(html).toContain('table-foot');
    expect(html).toContain('共 0 条');
    expect(html).not.toContain('state-sub');
    expect(html).not.toContain('提醒列表');
    expect(html).not.toContain('加载更多');
  });

  it('站内提醒关闭时页头显示站内提醒已关闭', () => {
    const html = renderView({ inAppEnabled: false, unreadCount: 3 });
    expect(html).toContain('站内提醒已关闭');
    expect(html).not.toContain('未读 3 条');
  });

  it('加载态显示 8 行骨架', () => {
    const html = renderView({ loading: true });
    expect(html).toContain('aria-busy="true"');
    expect((html.match(/class="sk-row"/g) ?? []).length).toBe(8);
    expect((html.match(/class="sk s\d"/g) ?? []).length).toBe(48);
    expect(html).not.toContain('提醒列表');
    expect(html).not.toContain('table-foot');
  });

  it('错误态显示加载失败与重试', () => {
    const html = renderView({ error: true });
    expect(html).toContain('加载失败');
    expect(html).toContain('提醒列表暂时无法加载');
    expect(html).toContain('重试');
    expect(html).not.toContain('暂无提醒');
    expect(html).not.toContain('table-foot');
  });
});

describe('ReminderCenterView 七列表格', () => {
  it('渲染 7 个表头与三种提醒行字段', () => {
    const html = renderView({
      unreadCount: 2,
      total: 3,
      items: [
        item(),
        item({
          id: 2,
          type: 'today',
          days: 0,
          project_id: 8,
          project_no: 'P-002',
          project_name: '二号项目',
          project_model: 'M-2',
          node_no: 6,
          node_name: 'DVT 样机',
          phase: 'DVT',
          owner_role: '软件',
          owner_name: '李四',
          plan_date: '2026-12-20',
          created_at: '2026-12-20T16:10:00',
        }),
        item({
          id: 3,
          type: 'due_soon',
          days: 3,
          project_id: 9,
          project_no: 'P-003',
          project_name: '三号项目',
          project_model: 'M-3',
          node_no: 7,
          node_name: 'PVT 样机',
          phase: 'PVT',
          owner_role: '结构工程师',
          owner_name: '',
          plan_date: '2026-12-23',
          created_at: '2026-12-19T01:05:00',
          read_at: '2026-12-19T02:00:00',
          is_read: true,
        }),
      ],
    });
    for (const header of [
      '类型',
      '项目名称（编号·型号）',
      '节点',
      '阶段/岗位',
      '计划完成日',
      '当前负责人',
      '时间',
    ]) {
      expect(html).toContain(`>${header}</th>`);
    }
    expect(html.match(/class="rem-row is-unread"/g)?.length).toBe(2);
    expect(html.match(/class="rem-row is-read"/g)?.length).toBe(1);
    expect(html.match(/class="udot"/g)?.length).toBe(2);

    expect(html).toContain('tag tag-overdue');
    expect(html).toContain('已逾期 5 天');
    expect(html).toContain('tag tag-today');
    expect(html).toContain('今天到期');
    expect(html).toContain('tag tag-soon');
    expect(html).toContain('即将到期（还有 3 天）');

    expect(html).toContain('示例项目（P-001·M-1）');
    expect(html).toContain('#5 EVT 样机');
    expect(html).toContain('EVT · 硬件开发工程师');
    expect(html).toContain('张三 · 硬件开发工程师');
    expect(html).toContain('2026-12-15');
    expect(html).toContain('2026-12-20 09:05');
    expect(html).toContain('2026-12-21 00:10');
    expect(html).toContain('未指派');

    const readRow = html.match(/<tr class="rem-row is-read"[\s\S]*?<\/tr>/)?.[0] ?? '';
    expect(readRow).not.toContain('udot');
    expect(readRow).toContain('未指派');

    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain(
      'aria-label="已逾期 5 天，示例项目，节点 #5 EVT 样机"',
    );
  });

  it('分页脚显示已显示数量，has_more 控制加载更多显隐', () => {
    const more = renderView({ items: [item()], total: 60, hasMore: true });
    expect(more).toContain('已显示 1 / 60 条');
    expect(more).toContain('加载更多');

    const done = renderView({ items: [item()], total: 1, hasMore: false });
    expect(done).toContain('已显示 1 / 1 条');
    expect(done).not.toContain('加载更多');
  });

  it('默认页面首屏为加载骨架', () => {
    const html = renderToStaticMarkup(
      <ReminderCenterPage onOpenProject={noop} />,
    );
    expect((html.match(/class="sk-row"/g) ?? []).length).toBe(8);
  });

  it('点击条目的跳转目标进入提醒来源详情并支持返回提醒中心', () => {
    const target = detailView(7, 'reminders', 5);
    expect(target).toEqual({
      name: 'detail',
      projectId: 7,
      from: 'reminders',
      focusNodeNo: 5,
    });
    expect(detailBackView(target)).toEqual({ name: 'reminders' });
  });
});

describe('ReminderCenterView 叮一下提醒', () => {
  it('渲染叮一下标签、消息内容与发送人', () => {
    const html = renderView({
      unreadCount: 1,
      total: 1,
      items: [
        item({
          type: 'ding',
          days: 0,
          operator_name: '张三',
          message: '李四，节点「EVT 样机」计划 2026-12-15 完成，请尽快推进',
          is_read: false,
          read_at: null,
        }),
      ],
    });
    expect(html).toContain('tag tag-ding');
    expect(html).toContain('叮一下');
    expect(html).toContain('发送人 张三');
    expect(html).toContain('class="rem-message"');
    expect(html).toContain('李四，节点「EVT 样机」计划 2026-12-15 完成，请尽快推进');
    expect(html).toContain('rem-row is-unread');
  });
});
