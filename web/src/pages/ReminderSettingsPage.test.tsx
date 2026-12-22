import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from '../api/types';
import ReminderSettingsPage, {
  DEFAULT_REMINDER_SETTINGS,
  ReminderSettingsView,
  SETTINGS_TOAST_MS,
  type ReminderSettingsViewProps,
} from './ReminderSettingsPage';

const user: AuthUser = {
  id: 1,
  username: 'zhangsan',
  display_name: '张三',
  job_role: '硬件开发工程师',
  role: 'admin',
  must_change_password: false,
  onboarding_completed: true,
};

const noop = () => undefined;

function renderView(overrides: Partial<ReminderSettingsViewProps> = {}) {
  const props: ReminderSettingsViewProps = {
    user,
    settings: DEFAULT_REMINDER_SETTINGS,
    loading: false,
    onBack: noop,
    onRetry: noop,
    onAdvanceDaysChange: noop,
    onToggleInApp: noop,
    ...overrides,
  };
  return renderToStaticMarkup(<ReminderSettingsView {...props} />).replace(/<!-- -->/g, '');
}

describe('ReminderSettingsView 默认展示', () => {
  it('默认提前 3 天、站内提醒开启，仅展示返回/天数/开关，无保存与确认控件', () => {
    expect(DEFAULT_REMINDER_SETTINGS).toEqual({ advance_days: 3, in_app_enabled: true });
    const html = renderView();
    expect(html).toContain('个人设置');
    expect(html).toContain('提醒中心');
    expect(html).toContain('账号');
    expect(html).toContain('张三（zhangsan）');
    expect(html).toContain('角色');
    expect(html).toContain('管理员');
    expect(html).toContain('提醒设置');
    expect(html).toContain('提前提醒天数');
    expect(html).toContain('站内提醒');

    expect(html).toContain('data-day="1"');
    expect(html).toContain('data-day="3"');
    expect(html).toContain('data-day="7"');
    expect(html).toContain('>1 天</button>');
    expect(html).toContain('>3 天</button>');
    expect(html).toContain('>7 天</button>');
    expect((html.match(/aria-pressed="true"/g) ?? []).length).toBe(1);
    expect(html).toMatch(/data-day="3"[^>]*aria-pressed="true"[^>]*>3 天<\/button>/);

    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-label="站内提醒"');
    expect(html).toContain('>开</span>');

    expect(html).not.toContain('确认');
    expect(html).not.toContain('保存');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<textarea');
    expect(html).not.toContain('id="toast"');
  });

  it('关闭站内提醒时显示关，选择 7 天时选中 7 天', () => {
    const html = renderView({ settings: { advance_days: 7, in_app_enabled: false } });
    expect(html).toMatch(/data-day="7"[^>]*aria-pressed="true"[^>]*>7 天<\/button>/);
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"/);
    expect(html).toContain('>关</span>');
  });
});

describe('ReminderSettingsView 加载、错误与反馈', () => {
  it('加载与保存中禁用天数和开关', () => {
    for (const overrides of [{ loading: true }, { loading: false, saving: true }]) {
      const html = renderView(overrides);
      expect(html).toContain('aria-busy="true"');
      expect((html.match(/disabled=""/g) ?? []).length).toBe(4);
    }
  });

  it('加载失败显示加载失败与重试', () => {
    const html = renderView({ loadError: true });
    expect(html).toContain('加载失败');
    expect(html).toContain('提醒设置暂时无法加载');
    expect(html).toContain('重试');
    expect(html).not.toContain('提前提醒天数');
  });

  it('保存失败显示具体错误，保存成功显示 toast 且时长在 2–3 秒内', () => {
    expect(SETTINGS_TOAST_MS).toBeGreaterThanOrEqual(2000);
    expect(SETTINGS_TOAST_MS).toBeLessThanOrEqual(3000);
    const errHtml = renderView({ saveError: '保存失败，请稍后重试' });
    expect(errHtml).toContain('role="alert"');
    expect(errHtml).toContain('保存失败，请稍后重试');
    const toastHtml = renderView({ toast: '保存成功' });
    expect(toastHtml).toContain('id="toast"');
    expect(toastHtml).toContain('role="status"');
    expect(toastHtml).toContain('保存成功');
  });

  it('设置页首屏按默认 3 天渲染并处于加载禁用态', () => {
    const html = renderToStaticMarkup(
      <ReminderSettingsPage user={user} onBack={noop} />,
    ).replace(/<!-- -->/g, '');
    expect(html).toMatch(/data-day="3"[^>]*aria-pressed="true"/);
    expect(html).toContain('aria-checked="true"');
    expect(html).not.toContain('确认');
    expect(html).not.toContain('保存');
  });
});
