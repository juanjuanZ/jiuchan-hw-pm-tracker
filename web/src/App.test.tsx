import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import App, {
  ChangePasswordView,
  LoadErrorView,
  LoginView,
  ShellView,
} from './App';

describe('App shell views', () => {
  it('renders the loading state on first mount', () => {
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain('加载中…');
  });

  it('login view renders account/password inputs and submitting state disables the button', () => {
    const idle = renderToStaticMarkup(
      <LoginView submitting={false} error={null} onLogin={() => {}} />,
    );
    expect(idle).toContain('登录');
    expect(idle).toContain('账号');
    expect(idle).toContain('密码');
    expect(idle).toContain('type="password"');
    expect(idle).not.toContain('登录中…');

    const busy = renderToStaticMarkup(
      <LoginView submitting={true} error="账号或密码不正确" onLogin={() => {}} />,
    );
    expect(busy).toContain('登录中…');
    expect(busy).toContain('disabled');
    expect(busy).toContain('账号或密码不正确');
  });

  it('change password view renders three password inputs and save state', () => {
    const html = renderToStaticMarkup(
      <ChangePasswordView submitting={true} error="新密码至少 8 位" onSave={() => {}} />,
    );
    expect(html).toContain('修改密码');
    expect(html).toContain('当前密码');
    expect(html).toContain('新密码');
    expect(html).toContain('确认新密码');
    expect(html.match(/type="password"/g)?.length).toBe(3);
    expect(html).toContain('保存中…');
    expect(html).toContain('disabled');
  });

  it('load error view shows friendly message and retry button', () => {
    const html = renderToStaticMarkup(<LoadErrorView onRetry={() => {}} />);
    expect(html).toContain('加载失败，请重试');
    expect(html).toContain('重试');
  });

  it('shell view renders sidebar nav, account, logout button and topbar title', () => {
    const html = renderToStaticMarkup(
      <ShellView
        user={{ username: 'demo-admin', must_change_password: false }}
        view={{ name: 'list' }}
        loggingOut={false}
        logoutError={null}
        onNavigate={() => {}}
        onOpenProject={() => {}}
        onBack={() => {}}
        onLogout={() => {}}
      />,
    );
    expect(html).toContain('项目总表');
    expect(html).toContain('汇报视图');
    expect(html).toContain('导入');
    expect(html).toContain('demo-admin');
    expect(html).toContain('退出');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('class="topbar-title">项目总表</h1>');
    expect(html.indexOf('汇报视图')).toBeLessThan(html.indexOf('退出'));
  });

  it('shell view shows detail title, logout error and busy label', () => {
    const html = renderToStaticMarkup(
      <ShellView
        user={{ username: 'demo-admin', must_change_password: false }}
        view={{ name: 'detail', projectId: 7 }}
        loggingOut={true}
        logoutError="退出失败，请重试"
        onNavigate={() => {}}
        onOpenProject={() => {}}
        onBack={() => {}}
        onLogout={() => {}}
      />,
    );
    expect(html).toContain('class="topbar-title">项目详情</h1>');
    expect(html).toContain('项目总表');
    expect(html).toContain('退出中…');
    expect(html).toContain('退出失败，请重试');
  });
});
