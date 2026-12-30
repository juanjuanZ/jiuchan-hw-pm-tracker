import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { changePassword, login } from './api/client';
import App, {
  ChangePasswordView,
  DEFAULT_VIEW,
  LoadErrorView,
  LoginView,
  SIDEBAR_STORAGE_KEY,
  ShellView,
  APP_VERSION,
  PASSWORD_SAVED_TOAST,
  loginFieldErrors,
  GuideButton,
  ReminderBell,
  markOnboardingSeen,
  normalizeAuthUser,
  refreshAuthUser,
  resolveTourClose,
  shouldAutoStartOnboarding,
  tourStepPatch,
  type TourSnapshot,
  activeNav,
  detailBackView,
  detailView,
  homePathname,
  importsPathname,
  manualPathname,
  projectDeepLink,
  staffPathname,
  readSidebarCollapsed,
  writeSidebarCollapsed,
} from './App';
import { collectElements, createHookHarness } from './test-utils/hookHarness';
import type { AuthUser } from './api/types';
import OnboardingTour, {
  TOUR_STEPS,
  TourView,
  loadTourProjects,
  tourNavForStep,
} from './components/OnboardingTour';

afterEach(() => {
  vi.unstubAllGlobals();
});

const adminUser: AuthUser = {
  id: 1,
  username: 'demo-admin',
  display_name: 'demo-admin',
  job_role: '产品经理',
  role: 'admin',
  must_change_password: false,
  onboarding_completed: false,
};

const createCapture = vi.hoisted(() => ({
  props: null as {
    initialTab?: 'single' | 'import';
    onClose?: () => void;
    onChanged?: () => void;
    onCreated?: () => void;
  } | null,
}));

const pageCapture = vi.hoisted(() => ({
  list: null as {
    refreshKey?: number;
    onCreateProject?: () => void;
    onOpenCreateImport?: () => void;
    canManage?: boolean;
    onChanged?: () => void;
    onOpenProject?: (projectId: number, lagOnly?: boolean) => void;
  } | null,
  home: null as {
    refreshKey?: number;
    onOpenProject?: (projectId: number, nodeNo?: number, lagOnly?: boolean) => void;
    onViewAll?: () => void;
  } | null,
}));

vi.mock('./pages/ProjectListPage', () => ({
  default: (props: {
    refreshKey?: number;
    onCreateProject?: () => void;
    onOpenCreateImport?: () => void;
    canManage?: boolean;
    onChanged?: () => void;
  }) => {
    pageCapture.list = props;
    return createElement('div', { 'data-page': 'list' });
  },
}));

vi.mock('./pages/home/HomePage', () => ({
  default: (props: {
    refreshKey?: number;
    onOpenProject?: (projectId: number, nodeNo?: number, lagOnly?: boolean) => void;
    onViewAll?: () => void;
  }) => {
    pageCapture.home = props;
    return createElement('div', { 'data-page': 'home' });
  },
}));

vi.mock('./pages/CreateProjectDialog', () => ({
  default: (props: {
    initialTab?: 'single' | 'import';
    onClose?: () => void;
    onChanged?: () => void;
    onCreated?: () => void;
  }) => {
    createCapture.props = props;
    return createElement(
      'div',
      {
        className: 'overlay',
        role: 'dialog',
        'aria-label': '创建项目弹层',
        'data-tab': props.initialTab ?? 'single',
      },
      createElement(
        'div',
        { className: 'dialog' },
        createElement('div', { className: 'dlg-hd' }, createElement('h2', null, '创建项目')),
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
    expect(html).toContain('class="form-fields"');
    expect(html).toContain('<label class="field-label" for="lg-account">账号<span class="req" aria-label="必填">*</span></label>');
    expect(html).toContain('<label class="field-label" for="lg-password">密码<span class="req" aria-label="必填">*</span></label>');
    expect(html).toContain('class="btn btn-primary btn-block"');
  });

  it('change password view renders three required password fields and action button', () => {
    const html = renderToStaticMarkup(
      <ChangePasswordView
        submitting={true}
        error="新密码至少 8 位，请改为 8 位以上的新密码（当前 6 位）"
        onSave={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(html).toContain('<h1 class="auth-title">修改密码</h1>');
    expect(html).toContain('<label class="field-label" for="fp-old">当前密码<span class="req" aria-label="必填">*</span></label>');
    expect(html).toContain('<label class="field-label" for="fp-new">新密码<span class="req" aria-label="必填">*</span></label>');
    expect(html).toContain('<label class="field-label" for="fp-confirm">确认新密码<span class="req" aria-label="必填">*</span></label>');
    expect(html.match(/type="password"/g)?.length).toBe(3);
    expect(html).toContain('修改中…');
    expect(html).not.toContain('保存中…');
    expect(html).toContain('>取消</button>');
    expect(html).toContain('disabled');
    expect(html).toContain('class="view auth-view"');
    expect(html).toContain('class="auth-panel"');
    expect(html).toContain('class="form-err"');
    expect(html).toContain('新密码至少 8 位，请改为 8 位以上的新密码（当前 6 位）');
  });

  it('login validates required fields with concrete copy and change-password has success copy', () => {
    expect(loginFieldErrors({ username: '', password: '' })).toEqual({
      username: '账号不能为空，请填写账号（当前为空）',
      password: '密码不能为空，请填写密码（当前为空）',
    });
    expect(PASSWORD_SAVED_TOAST).toBe('已保存，下次登录请使用新密码');
    const forced = renderToStaticMarkup(
      <ChangePasswordView submitting={false} error={null} onSave={() => {}} />,
    );
    expect(forced).toContain('修改密码');
    expect(forced).not.toContain('>取消</button>');
    expect(forced).toContain('aria-required="true"');
  });

  it('load error view shows friendly message and retry button', () => {
    const html = renderToStaticMarkup(<LoadErrorView onRetry={() => {}} />);
    expect(html).toContain('加载失败，请重试');
    expect(html).toContain('重试');
  });

  it('shell view renders sidebar nav, account, logout button and topbar title', () => {
    const html = renderToStaticMarkup(
      <ShellView
        user={adminUser}
        view={{ name: 'list' }}
        createOpen={false}
        createTab={'single'}
        loggingOut={false}
        logoutError={null}
        onNavigate={() => {}}
        onOpenCreate={() => {}}
        onCloseCreate={() => {}}
        onOpenProject={() => {}}
        onBack={() => {}}
        onLogout={() => {}}
      />,
    );
    expect(html).toContain('项目总表');
    expect(html).toContain('首页');
    expect(html).not.toContain('<span>导入</span>');
    expect(html).toContain('demo-admin');
    expect(html).toContain(`v${APP_VERSION}`);
    expect(APP_VERSION).toBe('0.25.0');
    expect(html).toContain('退出');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('class="topbar-title">项目总表</h1>');
    expect(html.indexOf('首页')).toBeLessThan(html.indexOf('退出'));
    expect(html).not.toContain('汇报视图');
    expect(html).toContain('class="brand-mark" aria-hidden="true">跟</span>');
    expect(html).toContain('项目跟踪／汇报工具');
    expect(html.match(/class="sb-item/g)?.length).toBe(9);
    expect(html).toContain('<span>账号管理</span>');
    expect(html).toContain('<span>人员管理</span>');
    expect(html).toContain('<span>操作日志</span>');
    expect(html).toContain('<span>使用说明书</span>');
    const manualEntryIdx = html.indexOf('class="manual-sb-entry"');
    expect(manualEntryIdx).toBeGreaterThan(html.indexOf('<span>操作日志</span>'));
    expect(manualEntryIdx).toBeLessThan(html.indexOf('class="sb-foot"'));
    const accountsIdx = html.indexOf('<span>账号管理</span>');
    const staffIdx = html.indexOf('<span>人员管理</span>');
    const opLogsIdx = html.indexOf('<span>操作日志</span>');
    expect(accountsIdx).toBeGreaterThan(-1);
    expect(staffIdx).toBeGreaterThan(accountsIdx);
    expect(opLogsIdx).toBeGreaterThan(staffIdx);
    const workbenchIdx = html.indexOf('<span>我的工作台</span>');
    const homeIdx = html.indexOf('<span>首页</span>');
    const listIdx = html.indexOf('<span>项目总表</span>');
    const ganttIdx = html.indexOf('<span>甘特图</span>');
    const statsIdx = html.indexOf('<span>统计</span>');
    expect(workbenchIdx).toBeGreaterThan(-1);
    expect(workbenchIdx).toBeLessThan(homeIdx);
    expect(homeIdx).toBeGreaterThan(-1);
    expect(homeIdx).toBeLessThan(listIdx);
    expect(listIdx).toBeLessThan(ganttIdx);
    expect(ganttIdx).toBeLessThan(statsIdx);
    const versionPattern = APP_VERSION.replace(/\./g, '\\.');
    expect(html).toMatch(
      new RegExp(
        `class="sb-foot"[\\s\\S]*class="sb-version">v${versionPattern}<\\/span>[\\s\\S]*退出`,
      ),
    );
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
        user={adminUser}
        view={{ name: 'detail', projectId: 7 }}
        createOpen={false}
        createTab={'single'}
        loggingOut={true}
        logoutError="退出失败，请重试"
        onNavigate={() => {}}
        onOpenCreate={() => {}}
        onCloseCreate={() => {}}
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
        user={adminUser}
        view={{ name: 'home' }}
        createOpen={false}
        createTab={'single'}
        loggingOut={false}
        logoutError={null}
        onNavigate={() => {}}
        onOpenCreate={() => {}}
        onCloseCreate={() => {}}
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
    expect(DEFAULT_VIEW).toEqual({ name: 'workbench' });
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
      onOpenProject?: (projectId: number, nodeNo?: number, lagOnly?: boolean) => void;
      onViewAll?: () => void;
    } | null;
    home?.onOpenProject?.(7);
    home?.onOpenProject?.(7, 4);
    home?.onOpenProject?.(7, 4, true);
    home?.onViewAll?.();
    expect(onOpenProject).toHaveBeenNthCalledWith(1, 7, 'home', undefined, undefined);
    expect(onOpenProject).toHaveBeenNthCalledWith(2, 7, 'home', 4, undefined);
    expect(onOpenProject).toHaveBeenNthCalledWith(3, 7, 'home', 4, true);
    expect(onNavigate).toHaveBeenCalledWith('list');
  });

  it('detailView carries focusNodeNo only when nodeNo is provided', () => {
    expect(detailView(7)).toEqual({ name: 'detail', projectId: 7 });
    expect(detailView(7, 'home')).toEqual({ name: 'detail', projectId: 7, from: 'home' });
    expect(detailView(7, 'operation-logs', 4)).toEqual({
      name: 'detail',
      projectId: 7,
      from: 'operation-logs',
      focusNodeNo: 4,
    });
    expect(detailView(7, 'gantt', 4)).toEqual({
      name: 'detail',
      projectId: 7,
      from: 'gantt',
      focusNodeNo: 4,
    });
    expect(detailView(7, 'stats', 0)).toEqual({
      name: 'detail',
      projectId: 7,
      from: 'stats',
      focusNodeNo: 0,
    });
    expect(detailView(7, undefined, 4)).toEqual({
      name: 'detail',
      projectId: 7,
      focusNodeNo: 4,
    });
  });

  it('detailView carries lagOnly only when requested and list forwards the lagOnly marker', () => {
    expect(detailView(7, 'gantt', 4, true)).toEqual({
      name: 'detail',
      projectId: 7,
      from: 'gantt',
      focusNodeNo: 4,
      lagOnly: true,
    });
    expect(detailView(7, undefined, undefined, true)).toEqual({
      name: 'detail',
      projectId: 7,
      lagOnly: true,
    });
    expect(detailView(7, undefined, undefined, false)).toEqual({
      name: 'detail',
      projectId: 7,
    });

    const onOpenProject = vi.fn();
    pageCapture.list = null;
    renderToStaticMarkup(
      <ShellView {...shellProps({ view: { name: 'list' }, onOpenProject })} />,
    );
    const listProps = pageCapture.list as {
      onOpenProject?: (projectId: number, lagOnly?: boolean) => void;
    } | null;
    listProps?.onOpenProject?.(5);
    expect(onOpenProject).toHaveBeenLastCalledWith(5, undefined, undefined, undefined);
    listProps?.onOpenProject?.(5, true);
    expect(onOpenProject).toHaveBeenLastCalledWith(5, undefined, undefined, true);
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

  it('normalizes legacy /imports pathnames to the app base path', () => {
    expect(importsPathname('/imports')).toBe('/');
    expect(importsPathname('/imports/')).toBe('/');
    expect(importsPathname('/tracker/imports')).toBe('/tracker/');
    expect(importsPathname('/tracker/imports/')).toBe('/tracker/');
    expect(importsPathname('/tracker/list')).toBeNull();
    expect(importsPathname('/')).toBeNull();
  });

  it('normalizes staff pathnames to the app base path', () => {
    expect(staffPathname('/staff')).toBe('/');
    expect(staffPathname('/staff/')).toBe('/');
    expect(staffPathname('/tracker/staff')).toBe('/tracker/');
    expect(staffPathname('/tracker/staff/')).toBe('/tracker/');
    expect(staffPathname('/tracker/list')).toBeNull();
    expect(staffPathname('/')).toBeNull();
  });

  it('normalizes manual pathnames to the app base path', () => {
    expect(manualPathname('/manual')).toBe('/');
    expect(manualPathname('/manual/')).toBe('/');
    expect(manualPathname('/tracker/manual')).toBe('/tracker/');
    expect(manualPathname('/tracker/manual/')).toBe('/tracker/');
    expect(manualPathname('/tracker/list')).toBeNull();
    expect(manualPathname('/tracker/')).toBeNull();
    expect(manualPathname('/')).toBeNull();
  });

  it('list header opens the create dialog on the single tab and empty state opens the import tab', () => {
    createCapture.props = null;
    const onOpenCreate = vi.fn();
    const closed = renderToStaticMarkup(
      <ShellView {...shellProps({ view: { name: 'list' }, onOpenCreate })} />,
    );
    expect(closed).not.toContain('role="dialog"');
    expect(closed).not.toContain('<span>导入</span>');
    const listProps = pageCapture.list;
    expect(typeof listProps?.onCreateProject).toBe('function');
    expect(typeof listProps?.onOpenCreateImport).toBe('function');
    listProps?.onCreateProject?.();
    expect(onOpenCreate).toHaveBeenLastCalledWith('single');
    listProps?.onOpenCreateImport?.();
    expect(onOpenCreate).toHaveBeenLastCalledWith('import');
    expect(closed.match(/class="sb-item is-active"/g)?.length).toBe(1);
    expect(closed).toMatch(
      /class="sb-item is-active" aria-current="page"[^>]*>[\s\S]*?<span>项目总表<\/span>/,
    );
  });

  it('renders the create dialog with its tab and closes through onCloseCreate', () => {
    createCapture.props = null;
    const onCloseCreate = vi.fn();
    const open = renderToStaticMarkup(
      <ShellView
        {...shellProps({ createOpen: true, createTab: 'import', onCloseCreate })}
      />,
    );
    expect(open).toContain('role="dialog"');
    expect(open).toContain('创建项目');
    const captured = createCapture.props as {
      initialTab?: 'single' | 'import';
      onClose?: () => void;
    } | null;
    expect(captured?.initialTab).toBe('import');
    expect(typeof captured?.onClose).toBe('function');
    captured?.onClose?.();
    expect(onCloseCreate).toHaveBeenCalledTimes(1);
  });

  it('create and import callbacks bump refresh and expose a create success handler', () => {
    createCapture.props = null;
    pageCapture.list = null;
    renderToStaticMarkup(
      <ShellView {...shellProps({ createOpen: true, view: { name: 'list' } })} />,
    );
    const captured = createCapture.props as {
      onChanged?: () => void;
      onCreated?: () => void;
    } | null;
    expect(typeof captured?.onChanged).toBe('function');
    expect(typeof captured?.onCreated).toBe('function');
    const listProps = pageCapture.list as { onChanged?: () => void } | null;
    expect(typeof listProps?.onChanged).toBe('function');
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
    user: adminUser,
    view: { name: 'list' as const },
    createOpen: false,
    createTab: 'single' as const,
    loggingOut: false,
    logoutError: null,
    onNavigate: () => {},
    onOpenCreate: () => {},
    onCloseCreate: () => {},
    onOpenProject: () => {},
    onBack: () => {},
    onLogout: () => {},
    ...overrides,
  };
}

const memberUser: AuthUser = {
  id: 2,
  username: 'alice',
  display_name: '爱丽丝',
  job_role: '产品经理',
  role: 'member',
  must_change_password: false,
  onboarding_completed: true,
};

describe('account display, password entry and admin-only accounts', () => {
  it('admin sidebar shows display name with role, change password and accounts entry', () => {
    const html = renderToStaticMarkup(
      <ShellView {...shellProps({ user: adminUser, view: { name: 'list' } })} />,
    );
    expect(html).toContain('demo-admin（管理员）');
    expect(html).toContain('修改密码');
    expect(html).toContain('<span>账号管理</span>');
    expect(pageCapture.list?.canManage).toBe(true);
    expect(typeof pageCapture.list?.onCreateProject).toBe('function');
    expect(typeof pageCapture.list?.onOpenCreateImport).toBe('function');
  });

  it('member sidebar shows member role and change password but no accounts entry', () => {
    const html = renderToStaticMarkup(
      <ShellView {...shellProps({ user: memberUser, view: { name: 'list' } })} />,
    );
    expect(html).toContain('爱丽丝（成员）');
    expect(html).toContain('修改密码');
    expect(html).not.toContain('账号管理');
    expect(html).not.toContain('人员管理');
    expect(html).not.toContain('操作日志');
    expect(pageCapture.list?.canManage).toBe(false);
    expect(pageCapture.list?.onCreateProject).toBeUndefined();
    expect(pageCapture.list?.onOpenCreateImport).toBeUndefined();
  });

  it('member cannot render accounts view or create dialog', () => {
    const accountsHtml = renderToStaticMarkup(
      <ShellView {...shellProps({ user: memberUser, view: { name: 'accounts' } })} />,
    );
    expect(accountsHtml).not.toContain('id="v-accounts"');
    expect(accountsHtml).not.toContain('class="view accounts-page"');

    const staffHtml = renderToStaticMarkup(
      <ShellView {...shellProps({ user: memberUser, view: { name: 'staff' } })} />,
    );
    expect(staffHtml).not.toContain('id="v-staff"');
    expect(staffHtml).not.toContain('class="view staff-page"');
    expect(staffHtml).not.toContain('aria-label="人员管理"');

    createCapture.props = null;
    const createHtml = renderToStaticMarkup(
      <ShellView
        {...shellProps({ user: memberUser, view: { name: 'list' }, createOpen: true })}
      />,
    );
    expect(createHtml).not.toContain('创建项目弹层');
    expect(createCapture.props).toBeNull();
  });

  it('admin renders accounts view when navigated', () => {
    const html = renderToStaticMarkup(
      <ShellView {...shellProps({ user: adminUser, view: { name: 'accounts' } })} />,
    );
    expect(html).toContain('id="v-accounts"');
    expect(html).toContain('class="view accounts-page"');
    expect(html).toContain('账号管理');
  });

  it('admin renders staff view when navigated and marks staff nav active', () => {
    const html = renderToStaticMarkup(
      <ShellView {...shellProps({ user: adminUser, view: { name: 'staff' } })} />,
    );
    expect(html).toContain('id="v-staff"');
    expect(html).toContain('class="view staff-page"');
    expect(html).toContain('class="topbar-title">人员管理</h1>');
    expect(html).toMatch(
      /class="sb-item is-active" aria-current="page"[^>]*>[\s\S]*?<span>人员管理<\/span>/,
    );
  });

  it('admin renders operation logs view and marks operation logs nav active', () => {
    const html = renderToStaticMarkup(
      <ShellView {...shellProps({ user: adminUser, view: { name: 'operation-logs' } })} />,
    );
    expect(html).toContain('id="v-operation-logs"');
    expect(html).toContain('class="view operation-logs-page"');
    expect(html).toContain('class="topbar-title">操作日志</h1>');
    expect(html).toMatch(
      /class="sb-item is-active" aria-current="page"[^>]*>[\s\S]*?<span>操作日志<\/span>/,
    );
  });

  it('member cannot render operation logs view', () => {
    const html = renderToStaticMarkup(
      <ShellView {...shellProps({ user: memberUser, view: { name: 'operation-logs' } })} />,
    );
    expect(html).not.toContain('id="v-operation-logs"');
    expect(html).not.toContain('class="view operation-logs-page"');
  });
});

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
    expect(detailBackView({ name: 'detail', projectId: 7, from: 'operation-logs' })).toEqual({
      name: 'operation-logs',
    });
    expect(activeNav({ name: 'operation-logs' })).toBe('operation-logs');
    expect(activeNav({ name: 'detail', projectId: 1, from: 'operation-logs' })).toBe(
      'operation-logs',
    );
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

  it('renders the stats view, marks stats nav active and returns from detail', () => {
    const html = renderToStaticMarkup(<ShellView {...shellProps({ view: { name: 'stats' } })} />);
    expect(html).toContain('class="topbar-title">统计</h1>');
    expect(html).toContain('class="view stats-page" aria-label="统计"');
    expect(html).toContain('统计加载中…');
    expect(html).toMatch(
      /class="sb-item is-active" aria-current="page"[^>]*>[\s\S]*?<span>统计<\/span>/,
    );
    expect(html).toContain('<path d="M4 20V10"></path>');
    const detail = renderToStaticMarkup(
      <ShellView {...shellProps({ view: { name: 'detail', projectId: 7, from: 'stats' } })} />,
    );
    expect(detail).toContain('‹ 返回统计');
    expect(detail).toMatch(
      /class="sb-item is-active" aria-current="page"[^>]*>[\s\S]*?<span>统计<\/span>/,
    );
    expect(detailBackView({ name: 'detail', projectId: 7, from: 'stats' })).toEqual({ name: 'stats' });
    expect(activeNav({ name: 'stats' })).toBe('stats');
    expect(activeNav({ name: 'detail', projectId: 1, from: 'stats' })).toBe('stats');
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

describe('onboarding auto-start and replay wiring', () => {
  const unseenUser: AuthUser = {
    id: 1,
    username: 'demo-admin',
    display_name: 'demo-admin',
    job_role: '产品经理',
    role: 'admin',
    must_change_password: false,
    onboarding_completed: false,
  };
  const seenUser = { ...unseenUser, onboarding_completed: true };

  function expectStepOneOfTen() {
    expect(TOUR_STEPS).toHaveLength(10);
    const html = renderToStaticMarkup(<OnboardingTour open replay onClose={vi.fn()} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('1 / 10');
  }

  it('normalizes missing onboarding flags to false and preserves true', () => {
    expect(
      normalizeAuthUser({ username: 'legacy', must_change_password: false } as unknown as Parameters<
        typeof normalizeAuthUser
      >[0]),
    ).toEqual({ username: 'legacy', must_change_password: false, onboarding_completed: false });
    expect(normalizeAuthUser(seenUser).onboarding_completed).toBe(true);
  });

  function stubAuthFetch(meBody: unknown) {
    const fetchMock = vi.fn((url: string) => {
      const body = String(url).includes('/api/auth/me')
        ? meBody
        : { username: 'demo-admin', must_change_password: false };
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => JSON.stringify(body),
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('refreshes onboarding flag via me() after login so seen accounts do not auto-start', async () => {
    expectStepOneOfTen();
    const fetchMock = stubAuthFetch(seenUser);
    const u = await login({ username: 'demo-admin', password: 'secret' }).then(refreshAuthUser);
    expect(u).toEqual(seenUser);
    expect(shouldAutoStartOnboarding(u, 'shell', { name: 'home' }, false)).toBe(false);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      expect.stringContaining('/api/auth/login'),
      expect.stringContaining('/api/auth/me'),
    ]);
  });

  it('auto-starts onboarding after login when me() returns an unseen account', async () => {
    expectStepOneOfTen();
    stubAuthFetch(unseenUser);
    const u = await login({ username: 'demo-admin', password: 'secret' }).then(refreshAuthUser);
    expect(u).toEqual(unseenUser);
    expect(shouldAutoStartOnboarding(u, 'shell', { name: 'home' }, false)).toBe(true);
  });

  it('does not auto-start onboarding after password change for seen accounts', async () => {
    expectStepOneOfTen();
    stubAuthFetch(seenUser);
    const u = await changePassword({ current_password: 'old', new_password: 'new' }).then(
      refreshAuthUser,
    );
    expect(u.onboarding_completed).toBe(true);
    expect(shouldAutoStartOnboarding(u, 'shell', { name: 'home' }, false)).toBe(false);
  });

  it('falls back to the auth response when me() fails', async () => {
    expectStepOneOfTen();
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (String(url).includes('/api/auth/me')) return Promise.reject(new Error('network down'));
        return Promise.resolve({
          ok: true,
          status: 200,
          text: async () => '{"username":"demo-admin","must_change_password":false}',
        });
      }),
    );
    const u = await login({ username: 'demo-admin', password: 'secret' }).then(refreshAuthUser);
    expect(u).toEqual({ username: 'demo-admin', must_change_password: false, onboarding_completed: false });
  });

  it('auto-starts only on shell home for unseen users after password change and only once', () => {
    expect(shouldAutoStartOnboarding(unseenUser, 'shell', { name: 'home' }, false)).toBe(true);
    expect(shouldAutoStartOnboarding(unseenUser, 'shell', { name: 'home' }, true)).toBe(false);
    expect(shouldAutoStartOnboarding(seenUser, 'shell', { name: 'home' }, false)).toBe(false);
    expect(
      shouldAutoStartOnboarding(
        { ...unseenUser, must_change_password: true },
        'change-password',
        { name: 'home' },
        false,
      ),
    ).toBe(false);
    expect(shouldAutoStartOnboarding(unseenUser, 'shell', { name: 'list' }, false)).toBe(false);
    expect(shouldAutoStartOnboarding(unseenUser, 'shell', { name: 'gantt' }, false)).toBe(false);
    expect(
      shouldAutoStartOnboarding(unseenUser, 'shell', { name: 'detail', projectId: 1 }, false),
    ).toBe(false);
    expect(shouldAutoStartOnboarding(null, 'shell', { name: 'home' }, false)).toBe(false);
  });

  it('marks onboarding complete once for non-replay and skips the API for replay', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '{"onboarding_completed":true}',
    });
    vi.stubGlobal('fetch', fetchMock);

    await markOnboardingSeen(true);
    expect(fetchMock).not.toHaveBeenCalled();

    await markOnboardingSeen(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/api/auth/onboarding/complete');
    expect(init?.method).toBe('POST');
    expect(shouldAutoStartOnboarding(seenUser, 'shell', { name: 'home' }, false)).toBe(false);
  });

  it('ignores completion API failures without console errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    await expect(markOnboardingSeen(false)).resolves.toBeUndefined();
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('renders the guide entry in the sidebar and a compact aria-labeled one when collapsed', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    const expanded = renderToStaticMarkup(
      <ShellView {...shellProps({ onReplayTour: () => {} })} />,
    );
    expect(expanded).toContain('class="sb-guide" aria-label="使用指引"');
    expect(expanded.match(/aria-label="使用指引"/g)?.length).toBe(1);

    storage.set('pm-tracker.sidebar-collapsed', 'true');
    const collapsed = renderToStaticMarkup(
      <ShellView {...shellProps({ onReplayTour: () => {} })} />,
    );
    expect(collapsed).toContain('class="sb-guide sb-guide-top" aria-label="使用指引"');
    expect(collapsed.match(/aria-label="使用指引"/g)?.length).toBe(1);
  });

  it('guide buttons are type=button and invoke replay when clicked', () => {
    for (const compact of [false, true]) {
      const onReplay = vi.fn();
      const el = GuideButton({ compact, onClick: onReplay });
      expect(el.props.type).toBe('button');
      expect(el.props['aria-label']).toBe('使用指引');
      expect(el.props.className).toBe(compact ? 'sb-guide sb-guide-top' : 'sb-guide');
      el.props.onClick();
      expect(onReplay).toHaveBeenCalledTimes(1);
    }
  });
  it('drives views, dialog, and tabs across steps 1 to 10 with projects and ends at list', () => {
    const info = { empty: false, firstProjectId: 7 };
    type State = TourSnapshot;
    let state: State = { view: DEFAULT_VIEW, createOpen: false, createTab: 'single' };
    const snapshots: State[] = [];
    const expected = [
      { view: { name: 'home' }, createOpen: false, createTab: 'single' },
      { view: { name: 'list' }, createOpen: false, createTab: 'single' },
      { view: { name: 'list' }, createOpen: true, createTab: 'single' },
      { view: { name: 'list' }, createOpen: true, createTab: 'import' },
      { view: { name: 'detail', projectId: 7 }, createOpen: false, createTab: 'import' },
      { view: { name: 'detail', projectId: 7 }, createOpen: false, createTab: 'import' },
      { view: { name: 'gantt' }, createOpen: false, createTab: 'import' },
      { view: { name: 'home' }, createOpen: false, createTab: 'import' },
      { view: { name: 'home' }, createOpen: false, createTab: 'import' },
      { view: { name: 'list' }, createOpen: false, createTab: 'import' },
    ];
    for (let step = 0; step < TOUR_STEPS.length; step += 1) {
      const patch = tourStepPatch(tourNavForStep(step, info));
      state = {
        view: patch.view,
        createOpen: patch.createOpen,
        createTab: patch.createTab ?? state.createTab,
      };
      snapshots.push(state);
      expect(state.view).toEqual(expected[step].view);
      expect(state.createOpen).toBe(expected[step].createOpen);
      expect(state.createTab).toBe(expected[step].createTab);
    }
    // 3→4 同一弹层切 tab 不重开；4→5 关闭弹层进同一项目详情
    expect(snapshots[2].createOpen && snapshots[3].createOpen).toBe(true);
    expect(snapshots[4].createOpen).toBe(false);
    expect(snapshots[4].view).toEqual(snapshots[5].view);
  });

  it('skip or Esc at steps 3 and 4 closes the tour-opened dialog and restores the start view', () => {
    const start: TourSnapshot = { view: DEFAULT_VIEW, createOpen: false, createTab: 'single' };
    const info = { empty: false, firstProjectId: 7 };
    for (const step of [2, 3]) {
      const patch = tourStepPatch(tourNavForStep(step, info));
      expect(patch.createOpen).toBe(true);
      for (const reason of ['skip', 'done'] as const) {
        const result = resolveTourClose(start, reason, false, patch.view);
        if (reason === 'skip') {
          expect(result).toEqual({
            view: DEFAULT_VIEW,
            createOpen: false,
            createTab: 'single',
            markSeen: true,
          });
        } else {
          expect(result.view).toEqual({ name: 'list' });
          expect(result.createOpen).toBe(false);
          expect(result.markSeen).toBe(true);
        }
      }
    }
    // 回放时跳过恢复点击「使用指引」时的项目详情与原已打开弹层
    const replayStart: TourSnapshot = {
      view: { name: 'detail', projectId: 5 },
      createOpen: true,
      createTab: 'import',
    };
    expect(resolveTourClose(replayStart, 'skip', true, DEFAULT_VIEW)).toEqual({
      ...replayStart,
      markSeen: false,
    });
  });

  it('done on step 10 calls completeOnboarding once and stays on list; replay never calls it', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '{"onboarding_completed":true}',
    });
    vi.stubGlobal('fetch', fetchMock);
    const start: TourSnapshot = { view: DEFAULT_VIEW, createOpen: false, createTab: 'single' };
    const done = resolveTourClose(start, 'done', false, { name: 'list' });
    expect(done).toEqual({
      view: { name: 'list' },
      createOpen: false,
      createTab: 'single',
      markSeen: true,
    });
    if (done.markSeen) await markOnboardingSeen(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/auth/onboarding/complete');

    fetchMock.mockClear();
    for (const reason of ['done', 'skip'] as const) {
      const replayResult = resolveTourClose(start, reason, true, { name: 'list' });
      expect(replayResult.markSeen).toBe(false);
      if (replayResult.markSeen) await markOnboardingSeen(false);
      await markOnboardingSeen(true);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('empty database falls back to centered hints on steps 5-7 and 10 while 3-4 keep dialog', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => '{"items":[]}',
      }),
    );
    const empty = await loadTourProjects();
    expect(empty).toEqual({ empty: true, firstProjectId: undefined });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    expect(await loadTourProjects()).toEqual({ empty: true, firstProjectId: undefined });

    for (const step of [4, 5, 6, 9]) {
      const nav = tourNavForStep(step, empty);
      expect(nav.create).toBe('closed');
      expect(nav.view).toBe(step === 6 ? 'gantt' : 'list');
    }
    const detailHtml = renderToStaticMarkup(
      TourView({
        step: 4,
        targetRect: { left: 100, top: 120, right: 300, bottom: 220 },
        viewport: { width: 1440, height: 900 },
        bubbleHeight: 170,
        empty: true,
        onPrev: vi.fn(),
        onNext: vi.fn(),
        onSkip: vi.fn(),
        onFinish: vi.fn(),
      }),
    );
    expect(detailHtml).toContain('tour-mask-full');
    expect(detailHtml).toContain('data-placement="center"');
    expect(detailHtml).not.toContain('tour-spotlight');
    const listHtml = renderToStaticMarkup(
      TourView({
        step: 9,
        targetRect: null,
        viewport: { width: 1440, height: 900 },
        bubbleHeight: 170,
        empty: true,
        onPrev: vi.fn(),
        onNext: vi.fn(),
        onSkip: vi.fn(),
        onFinish: vi.fn(),
      }),
    );
    expect(listHtml).toContain(TOUR_STEPS[9].text);
    expect(listHtml).toContain('tour-mask-full');
    expect(listHtml).toContain('10 / 10');

    for (const step of [2, 3]) {
      const patch = tourStepPatch(tourNavForStep(step, empty));
      expect(patch.createOpen).toBe(true);
      expect(patch.createTab).toBe(step === 2 ? 'single' : 'import');
      const html = renderToStaticMarkup(
        TourView({
          step,
          targetRect: { left: 100, top: 120, right: 300, bottom: 220 },
          viewport: { width: 1440, height: 900 },
          bubbleHeight: 170,
          empty: false,
          onPrev: vi.fn(),
          onNext: vi.fn(),
          onSkip: vi.fn(),
          onFinish: vi.fn(),
        }),
      );
      expect(html).toContain(TOUR_STEPS[step].text);
      expect(html).toContain(`data-tour-target="${TOUR_STEPS[step].target}"`);
    }
  });
});

describe('reminders shell entries', () => {
  it('ReminderBell 渲染铃铛与未读红点，aria-label 含未读数', () => {
    const zero = renderToStaticMarkup(<ReminderBell count={0} />);
    expect(zero).toContain('aria-label="提醒中心"');
    expect(zero).toContain('stroke-width="2"');
    expect(zero).not.toContain('bell-badge');
    const three = renderToStaticMarkup(<ReminderBell count={3} />);
    expect(three).toContain('aria-label="提醒中心，未读 3 条"');
    expect(three).toContain('class="bell-badge num">3</span>');
    const many = renderToStaticMarkup(<ReminderBell count={120} />);
    expect(many).toContain('aria-label="提醒中心，未读 120 条"');
    expect(many).toContain('class="bell-badge num">99+</span>');
  });

  it('提醒中心/个人设置标题、导航高亮与返回', () => {
    const reminders = renderToStaticMarkup(
      <ShellView {...shellProps({ view: { name: 'reminders' } })} />,
    );
    expect(reminders).toContain('class="topbar-title">提醒中心</h1>');
    expect(reminders).not.toContain('sb-item is-active');

    const settings = renderToStaticMarkup(
      <ShellView {...shellProps({ view: { name: 'reminder-settings' } })} />,
    );
    expect(settings).toContain('class="topbar-title">个人设置</h1>');
    expect(settings).not.toContain('sb-item is-active');

    expect(detailView(7, 'reminders', 4)).toEqual({
      name: 'detail',
      projectId: 7,
      from: 'reminders',
      focusNodeNo: 4,
    });
    expect(detailBackView({ name: 'detail', projectId: 7, from: 'reminders' })).toEqual({
      name: 'reminders',
    });
    expect(activeNav({ name: 'reminders' })).toBeNull();
    expect(activeNav({ name: 'reminder-settings' })).toBeNull();
    expect(activeNav({ name: 'detail', projectId: 7, from: 'reminders' })).toBeNull();
  });
});

describe('built-in manual entry and view', () => {
  it('admin and member shells both show the manual entry at the sidebar bottom', () => {
    const adminHtml = renderToStaticMarkup(<ShellView {...shellProps({ user: adminUser })} />);
    expect(adminHtml).toContain('<span>使用说明书</span>');
    expect(adminHtml.indexOf('class="manual-sb-entry"')).toBeLessThan(
      adminHtml.indexOf('class="sb-foot"'),
    );

    const memberHtml = renderToStaticMarkup(
      <ShellView {...shellProps({ user: memberUser, view: { name: 'list' } })} />,
    );
    expect(memberHtml.match(/class="sb-item/g)?.length).toBe(6);
    expect(memberHtml).toContain('<span>使用说明书</span>');
    expect(memberHtml.indexOf('class="manual-sb-entry"')).toBeGreaterThan(
      memberHtml.indexOf('<span>统计</span>'),
    );
    expect(memberHtml.indexOf('class="manual-sb-entry"')).toBeLessThan(
      memberHtml.indexOf('class="sb-foot"'),
    );
  });

  it('manual view renders ManualPage, highlights only the manual entry and skips onboarding auto-start', () => {
    const html = renderToStaticMarkup(
      <ShellView {...shellProps({ user: memberUser, view: { name: 'manual' } })} />,
    );
    expect(html).toContain('class="topbar-title">使用说明书</h1>');
    expect(html).toContain('class="view manual-page"');
    expect(html).toContain('class="manual-article"');
    expect(html).toContain('v0.25.0');
    expect(html.match(/class="sb-item is-active"/g)?.length).toBe(1);
    expect(html).toMatch(
      /class="sb-item is-active" aria-current="page"[^>]*>[\s\S]*?<span>使用说明书<\/span>/,
    );
    expect(activeNav({ name: 'manual' })).toBeNull();
    expect(
      shouldAutoStartOnboarding(adminUser, 'shell', { name: 'manual' }, false),
    ).toBe(false);
  });

  it('unauthenticated login screen has no manual entry or content', () => {
    const html = renderToStaticMarkup(
      <LoginView submitting={false} error={null} onLogin={() => {}} />,
    );
    expect(html).not.toContain('使用说明书');
    expect(html).not.toContain('manual-sb-entry');
  });
});

describe('项目详情深链 ?project=<id> (v0.25.0)', () => {
  const seenMember: AuthUser = {
    id: 2,
    username: 'alice',
    display_name: '爱丽丝',
    job_role: '产品经理',
    role: 'member',
    must_change_password: false,
    onboarding_completed: true,
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function shellViewOf(h: { tree: () => ReactNode }) {
    const shell = collectElements(h.tree()).find((el) => el.type === ShellView);
    return shell?.props.view as { name: string; projectId?: number } | undefined;
  }

  function stubWindow(search: string, pathname = '/tracker/') {
    const location = { pathname, search, hash: '' };
    const replaceState = vi.fn((_state: unknown, _title: string, next?: string) => {
      if (typeof next !== 'string') return;
      const hashIndex = next.indexOf('#');
      location.hash = hashIndex >= 0 ? next.slice(hashIndex) : '';
      const beforeHash = hashIndex >= 0 ? next.slice(0, hashIndex) : next;
      const queryIndex = beforeHash.indexOf('?');
      location.search = queryIndex >= 0 ? beforeHash.slice(queryIndex) : '';
      location.pathname = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;
    });
    vi.stubGlobal('window', {
      location,
      history: { replaceState },
      localStorage: { getItem: () => null, setItem: vi.fn() },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
      scrollTo: vi.fn(),
    });
    return { location, replaceState };
  }

  function stubAppFetch(options: { loginRequired?: boolean } = {}) {
    let meCalls = 0;
    const fetchMock = vi.fn((url: string) => {
      const target = String(url);
      if (target.includes('/api/auth/me')) {
        meCalls += 1;
        if (options.loginRequired && meCalls === 1) {
          return Promise.resolve({
            ok: false,
            status: 401,
            text: async () => JSON.stringify({ detail: 'not_authenticated' }),
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          text: async () => JSON.stringify(seenMember),
        });
      }
      if (target.includes('/api/auth/login')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          text: async () => JSON.stringify(seenMember),
        });
      }
      if (target.includes('/api/reminders/unread-count')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ unread_count: 0 }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({ items: [], total: 0, has_more: false, unread_count: 0 }),
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  async function runApp() {
    const h = createHookHarness(App, undefined as never);
    for (let i = 0; i < 8; i += 1) {
      h.runEffects();
      for (let j = 0; j < 8; j += 1) await Promise.resolve();
      h.render();
    }
    return h;
  }

  it('projectDeepLink 只接受正整数', () => {
    expect(projectDeepLink('?project=123')).toBe(123);
    expect(projectDeepLink('a=1&project=7&b=2')).toBe(7);
    expect(projectDeepLink('')).toBeNull();
    expect(projectDeepLink('?project=')).toBeNull();
    expect(projectDeepLink('?project=0')).toBeNull();
    expect(projectDeepLink('?project=-1')).toBeNull();
    expect(projectDeepLink('?project=abc')).toBeNull();
    expect(projectDeepLink('?project=1.5')).toBeNull();
    expect(projectDeepLink('?project=012')).toBeNull();
    expect(projectDeepLink('?project=999999999999999999999')).toBeNull();
  });

  it('已登录时 ?project=123 直接进入项目详情并清掉 query', async () => {
    const { location, replaceState } = stubWindow('?project=123');
    stubAppFetch();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = await runApp();
    expect(shellViewOf(h)).toEqual({ name: 'detail', projectId: 123, from: 'home' });
    expect(location.search).toBe('');
    expect(location.pathname).toBe('/tracker/');
    expect(replaceState).toHaveBeenCalledWith(null, '', '/tracker/');
    expect(collectElements(h.tree()).filter((el) => el.type === LoginView)).toHaveLength(0);
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('未登录先登录，登录后补跳详情并清掉 query', async () => {
    const { location } = stubWindow('?project=456');
    stubAppFetch({ loginRequired: true });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = await runApp();
    expect(shellViewOf(h)).toBeUndefined();
    const loginView = collectElements(h.tree()).find((el) => el.type === LoginView);
    expect(loginView).toBeDefined();
    expect(location.search).toBe('?project=456');
    (loginView!.props.onLogin as (username: string, password: string) => void)(
      'alice',
      'secret',
    );
    for (let i = 0; i < 6; i += 1) {
      h.runEffects();
      for (let j = 0; j < 8; j += 1) await Promise.resolve();
      h.render();
    }
    expect(shellViewOf(h)).toEqual({ name: 'detail', projectId: 456, from: 'home' });
    expect(location.search).toBe('');
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('非法 ?project= 值忽略，停留在默认工作台且不改 query', async () => {
    const { location, replaceState } = stubWindow('?project=abc');
    stubAppFetch();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = await runApp();
    expect(shellViewOf(h)?.name).toBe('workbench');
    expect(location.search).toBe('?project=abc');
    expect(replaceState).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
