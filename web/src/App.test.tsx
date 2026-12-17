import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App, {
  ChangePasswordView,
  DEFAULT_VIEW,
  LoadErrorView,
  LoginView,
  SIDEBAR_STORAGE_KEY,
  ShellView,
  activeNav,
  detailBackView,
  homePathname,
  readSidebarCollapsed,
  writeSidebarCollapsed,
} from './App';

afterEach(() => {
  vi.unstubAllGlobals();
});

const importCapture = vi.hoisted(() => ({
  props: null as { onClose?: () => void } | null,
}));

const pageCapture = vi.hoisted(() => ({
  list: null as { refreshKey?: number } | null,
  home: null as {
    refreshKey?: number;
    onOpenProject?: (projectId: number) => void;
    onViewAll?: () => void;
  } | null,
}));

vi.mock('./pages/ProjectListPage', () => ({
  default: (props: { refreshKey?: number }) => {
    pageCapture.list = props;
    return createElement('div', { 'data-page': 'list' });
  },
}));

vi.mock('./pages/home/HomePage', () => ({
  default: (props: {
    refreshKey?: number;
    onOpenProject?: (projectId: number) => void;
    onViewAll?: () => void;
  }) => {
    pageCapture.home = props;
    return createElement('div', { 'data-page': 'home' });
  },
}));

vi.mock('./pages/ImportPage', () => ({
  default: (props: { onClose?: () => void }) => {
    importCapture.props = props;
    return createElement(
      'div',
      { className: 'overlay', role: 'dialog', 'aria-label': '导入项目总览' },
      createElement(
        'div',
        { className: 'dialog' },
        createElement('div', { className: 'dlg-hd' }, createElement('h2', null, '导入项目总览')),
      ),
    );
  },
}));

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

  it('login view uses the auth panel structure with brand mark and field wrappers', () => {
    const html = renderToStaticMarkup(
      <LoginView submitting={false} error={null} onLogin={() => {}} />,
    );
    expect(html).toContain('class="view auth-view"');
    expect(html).toContain('class="auth-panel"');
    expect(html).toContain('class="auth-brand"');
    expect(html).toContain('class="brand-mark" aria-hidden="true">跟</span>');
    expect(html).toContain('项目跟踪／汇报工具');
    expect(html).toContain('class="fld"');
    expect(html).toContain('<label for="lg-account">账号</label>');
    expect(html).toContain('<label for="lg-password">密码</label>');
    expect(html).toContain('class="btn btn-primary btn-block"');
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
    expect(html).toContain('class="view auth-view"');
    expect(html).toContain('class="auth-panel"');
    expect(html).toContain('class="form-err"');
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
        importOpen={false}
        loggingOut={false}
        logoutError={null}
        onNavigate={() => {}}
        onOpenImport={() => {}}
        onCloseImport={() => {}}
        onOpenProject={() => {}}
        onBack={() => {}}
        onLogout={() => {}}
      />,
    );
    expect(html).toContain('项目总表');
    expect(html).toContain('首页');
    expect(html).toContain('导入');
    expect(html).toContain('demo-admin');
    expect(html).toContain('退出');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('class="topbar-title">项目总表</h1>');
    expect(html.indexOf('首页')).toBeLessThan(html.indexOf('退出'));
    expect(html).not.toContain('汇报视图');
    expect(html).toContain('class="brand-mark" aria-hidden="true">跟</span>');
    expect(html).toContain('项目跟踪／汇报工具');
    expect(html.match(/class="sb-item/g)?.length).toBe(4);
    const homeIdx = html.indexOf('<span>首页</span>');
    const listIdx = html.indexOf('<span>项目总表</span>');
    const ganttIdx = html.indexOf('<span>甘特图</span>');
    const importIdx = html.indexOf('<span>导入</span>');
    expect(homeIdx).toBeGreaterThan(-1);
    expect(homeIdx).toBeLessThan(listIdx);
    expect(listIdx).toBeLessThan(ganttIdx);
    expect(ganttIdx).toBeLessThan(importIdx);
    expect(html).toContain('aria-label="收起侧边栏"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain('is-sb-collapsed');
    expect(html.match(/class="sb-item is-active"/g)?.length).toBe(1);
    expect(html).toMatch(
      /class="sb-item is-active" aria-current="page"[^>]*>[\s\S]*?<span>项目总表<\/span>/,
    );
  });

  it('shell view shows detail title, logout error and busy label', () => {
    const html = renderToStaticMarkup(
      <ShellView
        user={{ username: 'demo-admin', must_change_password: false }}
        view={{ name: 'detail', projectId: 7 }}
        importOpen={false}
        loggingOut={true}
        logoutError="退出失败，请重试"
        onNavigate={() => {}}
        onOpenImport={() => {}}
        onCloseImport={() => {}}
        onOpenProject={() => {}}
        onBack={() => {}}
        onLogout={() => {}}
      />,
    );
    expect(html).toContain('class="topbar-title">项目详情</h1>');
    expect(html).toContain('项目总表');
    expect(html).toContain('退出中…');
    expect(html).toContain('退出失败，请重试');
    expect(html).toMatch(
      /class="sb-item is-active" aria-current="page"[^>]*>[\s\S]*?<span>项目总表<\/span>/,
    );
  });

  it('home view marks the home nav item active and renders HomePage', () => {
    const html = renderToStaticMarkup(
      <ShellView
        user={{ username: 'demo-admin', must_change_password: false }}
        view={{ name: 'home' }}
        importOpen={false}
        loggingOut={false}
        logoutError={null}
        onNavigate={() => {}}
        onOpenImport={() => {}}
        onCloseImport={() => {}}
        onOpenProject={() => {}}
        onBack={() => {}}
        onLogout={() => {}}
      />,
    );
    expect(html).toContain('class="topbar-title">首页</h1>');
    expect(html).toContain('data-page="home"');
    expect(html.match(/class="sb-item is-active"/g)?.length).toBe(1);
    expect(html).toMatch(
      /class="sb-item is-active" aria-current="page"[^>]*>[\s\S]*?<span>首页<\/span>/,
    );
    expect(DEFAULT_VIEW).toEqual({ name: 'home' });
  });

  it('home page onOpenProject and onViewAll wire back to the shell', () => {
    const onOpenProject = vi.fn();
    const onNavigate = vi.fn();
    pageCapture.home = null;
    renderToStaticMarkup(
      <ShellView
        {...shellProps({ view: { name: 'home' }, onOpenProject, onNavigate })}
      />,
    );
    const home = pageCapture.home as {
      onOpenProject?: (projectId: number) => void;
      onViewAll?: () => void;
    } | null;
    home?.onOpenProject?.(7);
    home?.onViewAll?.();
    expect(onOpenProject).toHaveBeenCalledWith(7, 'home');
    expect(onNavigate).toHaveBeenCalledWith('list');
  });

  it('normalizes the legacy /report pathname to the home path', () => {
    expect(homePathname('/report')).toBe('/');
    expect(homePathname('/report/')).toBe('/');
    expect(homePathname('/tracker/report')).toBe('/tracker/');
    expect(homePathname('/tracker/report/')).toBe('/tracker/');
    expect(homePathname('/tracker/')).toBe('/tracker/');
    expect(homePathname('/')).toBe('/');
    expect(homePathname('/tracker/list')).toBe('/tracker/list');
  });

  it('import nav opens the controlled dialog and onClose from ImportPage closes it', () => {
    importCapture.props = null;
    const closed = renderToStaticMarkup(
      <ShellView
        user={{ username: 'demo-admin', must_change_password: false }}
        view={{ name: 'list' }}
        importOpen={false}
        loggingOut={false}
        logoutError={null}
        onNavigate={() => {}}
        onOpenImport={() => {}}
        onCloseImport={() => {}}
        onOpenProject={() => {}}
        onBack={() => {}}
        onLogout={() => {}}
      />,
    );
    expect(closed).not.toContain('role="dialog"');
    expect(closed).toContain('<span>导入</span>');
    expect(closed.match(/class="sb-item is-active"/g)?.length).toBe(1);
    expect(closed).toMatch(
      /class="sb-item is-active" aria-current="page"[^>]*>[\s\S]*?<span>项目总表<\/span>/,
    );

    const onCloseImport = vi.fn();
    const open = renderToStaticMarkup(
      <ShellView
        user={{ username: 'demo-admin', must_change_password: false }}
        view={{ name: 'list' }}
        importOpen={true}
        loggingOut={false}
        logoutError={null}
        onNavigate={() => {}}
        onOpenImport={() => {}}
        onCloseImport={onCloseImport}
        onOpenProject={() => {}}
        onBack={() => {}}
        onLogout={() => {}}
      />,
    );
    expect(open).toContain('role="dialog"');
    expect(open).toContain('导入项目总览');
    const captured = importCapture.props as { onClose?: () => void } | null;
    expect(typeof captured?.onClose).toBe('function');
    captured?.onClose?.();
    expect(onCloseImport).toHaveBeenCalledTimes(1);
  });

  it('passes an onImported callback to ImportPage', () => {
    importCapture.props = null;
    renderToStaticMarkup(
      <ShellView
        user={{ username: 'demo-admin', must_change_password: false }}
        view={{ name: 'list' }}
        importOpen={true}
        loggingOut={false}
        logoutError={null}
        onNavigate={() => {}}
        onOpenImport={() => {}}
        onCloseImport={() => {}}
        onOpenProject={() => {}}
        onBack={() => {}}
        onLogout={() => {}}
      />,
    );
    const captured = importCapture.props as { onImported?: () => void } | null;
    expect(typeof captured?.onImported).toBe('function');
  });

  it('passes refreshKey to ProjectListPage and HomePage', () => {
    pageCapture.list = null;
    pageCapture.home = null;
    renderToStaticMarkup(<ShellView {...shellProps({ view: { name: 'list' } })} />);
    expect((pageCapture.list as { refreshKey?: number } | null)?.refreshKey).toBe(0);
    renderToStaticMarkup(<ShellView {...shellProps({ view: { name: 'home' } })} />);
    expect((pageCapture.home as { refreshKey?: number } | null)?.refreshKey).toBe(0);
  });
});

function shellProps(overrides: Partial<Parameters<typeof ShellView>[0]> = {}) {
  return {
    user: { username: 'demo-admin', must_change_password: false },
    view: { name: 'list' as const },
    importOpen: false,
    loggingOut: false,
    logoutError: null,
    onNavigate: () => {},
    onOpenImport: () => {},
    onCloseImport: () => {},
    onOpenProject: () => {},
    onBack: () => {},
    onLogout: () => {},
    ...overrides,
  };
}

describe('gantt entry and detail return', () => {
  it('renders the gantt view with title and marks gantt nav active', () => {
    const html = renderToStaticMarkup(<ShellView {...shellProps({ view: { name: 'gantt' } })} />);
    expect(html).toContain('class="topbar-title">甘特图</h1>');
    expect(html).toContain('class="view gantt-page" aria-label="甘特图"');
    expect(html).toContain('甘特图加载中…');
    expect(html).toMatch(
      /class="sb-item is-active" aria-current="page"[^>]*>[\s\S]*?<span>甘特图<\/span>/,
    );
    expect(html).toContain('<path d="M3 5h9"></path>');
    expect(html).toContain('<path d="M3 12h15"></path>');
    expect(html).toContain('<path d="M3 19h7"></path>');
  });

  it('shows back to gantt label when detail was opened from gantt', () => {
    const html = renderToStaticMarkup(
      <ShellView {...shellProps({ view: { name: 'detail', projectId: 7, from: 'gantt' } })} />,
    );
    expect(html).toContain('‹ 返回甘特图');
    expect(html).not.toContain('返回项目总表');
    expect(html).toMatch(
      /class="sb-item is-active" aria-current="page"[^>]*>[\s\S]*?<span>甘特图<\/span>/,
    );
    expect(detailBackView({ name: 'detail', projectId: 7, from: 'gantt' })).toEqual({
      name: 'gantt',
    });
    expect(detailBackView({ name: 'detail', projectId: 7 })).toEqual({ name: 'list' });
  });

  it('shows back to home label when detail was opened from home', () => {
    const html = renderToStaticMarkup(
      <ShellView {...shellProps({ view: { name: 'detail', projectId: 7, from: 'home' } })} />,
    );
    expect(html).toContain('‹ 返回首页');
    expect(html).toMatch(
      /class="sb-item is-active" aria-current="page"[^>]*>[\s\S]*?<span>首页<\/span>/,
    );
    expect(detailBackView({ name: 'detail', projectId: 7, from: 'home' })).toEqual({
      name: 'home',
    });
    expect(activeNav({ name: 'home' })).toBe('home');
    expect(activeNav({ name: 'detail', projectId: 1, from: 'home' })).toBe('home');
  });

  it('keeps back to list for detail from list and computes active nav', () => {
    const html = renderToStaticMarkup(
      <ShellView {...shellProps({ view: { name: 'detail', projectId: 7 } })} />,
    );
    expect(html).toContain('‹ 返回项目总表');
    expect(activeNav({ name: 'gantt' })).toBe('gantt');
    expect(activeNav({ name: 'detail', projectId: 1, from: 'gantt' })).toBe('gantt');
    expect(activeNav({ name: 'list' })).toBe('list');
    expect(activeNav({ name: 'detail', projectId: 1 })).toBe('list');
  });
});

describe('sidebar collapse', () => {
  function stubStorage(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial));
    const storage = {
      getItem: vi.fn((key: string) => data.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => {
        data.set(key, value);
      }),
      removeItem: vi.fn((key: string) => {
        data.delete(key);
      }),
    };
    vi.stubGlobal('localStorage', storage);
    return storage;
  }

  it('defaults expanded and persists/reads collapsed state under the storage key', () => {
    const storage = stubStorage();
    expect(SIDEBAR_STORAGE_KEY).toBe('pm-tracker.sidebar-collapsed');
    expect(readSidebarCollapsed()).toBe(false);
    writeSidebarCollapsed(true);
    expect(storage.setItem).toHaveBeenCalledWith('pm-tracker.sidebar-collapsed', 'true');
    expect(readSidebarCollapsed()).toBe(true);
    writeSidebarCollapsed(false);
    expect(readSidebarCollapsed()).toBe(false);
  });

  it('tolerates missing or throwing localStorage', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(readSidebarCollapsed()).toBe(false);
    expect(() => writeSidebarCollapsed(true)).not.toThrow();
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(readSidebarCollapsed()).toBe(false);
    expect(() => writeSidebarCollapsed(true)).not.toThrow();
  });

  it('renders collapsed shell class and expand label when stored collapsed', () => {
    stubStorage({ 'pm-tracker.sidebar-collapsed': 'true' });
    const html = renderToStaticMarkup(<ShellView {...shellProps()} />);
    expect(html).toContain('class="app-shell is-sb-collapsed"');
    expect(html).toContain('aria-label="展开侧边栏"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).not.toContain('aria-label="收起侧边栏"');
  });

  it('keeps expanded shell class and collapse label by default', () => {
    stubStorage();
    const html = renderToStaticMarkup(<ShellView {...shellProps()} />);
    expect(html).toContain('class="app-shell"');
    expect(html).toContain('aria-label="收起侧边栏"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain('is-sb-collapsed');
  });
});
