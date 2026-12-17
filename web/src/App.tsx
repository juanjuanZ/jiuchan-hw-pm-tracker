import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, changePassword, login, logout, me } from './api/client';
import type { AuthUser } from './api/types';
import {
  changePasswordErrorMessage,
  loginErrorMessage,
  resolveAuthScreen,
  validatePasswordChange,
} from './auth/logic';
import ImportPage from './pages/ImportPage';
import ProjectDetailPage from './pages/ProjectDetailPage';
import ProjectListPage from './pages/ProjectListPage';
import ReportPage from './pages/ReportPage';

export type View =
  | { name: 'list' }
  | { name: 'detail'; projectId: number }
  | { name: 'report' }
  | { name: 'import' };

type Screen = 'loading' | 'load-error' | 'login' | 'change-password' | 'shell';

type NavName = 'list' | 'report' | 'import';

const NAV_ITEMS: { name: NavName; label: string }[] = [
  { name: 'list', label: '项目总表' },
  { name: 'report', label: '汇报视图' },
  { name: 'import', label: '导入' },
];

const NAV_VIEWS: Record<NavName, View> = {
  list: { name: 'list' },
  report: { name: 'report' },
  import: { name: 'import' },
};

const PAGE_TITLES: Record<View['name'], string> = {
  list: '项目总表',
  detail: '项目详情',
  report: '汇报视图',
  import: '导入',
};

export function LoadErrorView({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="auth-screen">
      <div className="auth-card">
        <p className="form-error" role="alert">
          加载失败，请重试
        </p>
        <button type="button" className="btn btn-primary btn-block" onClick={onRetry}>
          重试
        </button>
      </div>
    </div>
  );
}

export function LoginView({
  submitting,
  error,
  onLogin,
}: {
  submitting: boolean;
  error: string | null;
  onLogin: (username: string, password: string) => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const shownError = localError ?? error;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!username.trim() || !password) {
      setLocalError('请输入账号和密码');
      return;
    }
    setLocalError(null);
    onLogin(username.trim(), password);
  }

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={handleSubmit} noValidate>
        <h1 className="auth-title">登录</h1>
        <label className="field">
          <span className="field-label">账号</span>
          <input
            className="input"
            type="text"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            disabled={submitting}
          />
        </label>
        <label className="field">
          <span className="field-label">密码</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={submitting}
          />
        </label>
        {shownError && (
          <p className="form-error" role="alert">
            {shownError}
          </p>
        )}
        <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
          {submitting ? '登录中…' : '登录'}
        </button>
      </form>
    </div>
  );
}

export function ChangePasswordView({
  submitting,
  error,
  onSave,
}: {
  submitting: boolean;
  error: string | null;
  onSave: (current: string, next: string, confirm: string) => void;
}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    onSave(current, next, confirm);
  }

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={handleSubmit} noValidate>
        <h1 className="auth-title">修改密码</h1>
        <label className="field">
          <span className="field-label">当前密码</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            disabled={submitting}
          />
        </label>
        <label className="field">
          <span className="field-label">新密码</span>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            disabled={submitting}
          />
        </label>
        <label className="field">
          <span className="field-label">确认新密码</span>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            disabled={submitting}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
          {submitting ? '保存中…' : '保存'}
        </button>
      </form>
    </div>
  );
}

export function ShellView({
  user,
  view,
  loggingOut,
  logoutError,
  onNavigate,
  onOpenProject,
  onBack,
  onLogout,
}: {
  user: AuthUser;
  view: View;
  loggingOut: boolean;
  logoutError: string | null;
  onNavigate: (name: NavName) => void;
  onOpenProject: (projectId: number) => void;
  onBack: () => void;
  onLogout: () => void;
}) {
  const active: NavName = view.name === 'detail' ? 'list' : view.name;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <nav className="sidebar-nav" aria-label="主导航">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.name}
              type="button"
              className={`nav-item${active === item.name ? ' nav-item-active' : ''}`}
              aria-current={active === item.name ? 'page' : undefined}
              onClick={() => onNavigate(item.name)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-user">{user.username}</div>
          {logoutError && (
            <p className="form-error sidebar-error" role="alert">
              {logoutError}
            </p>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-block"
            onClick={onLogout}
            disabled={loggingOut}
          >
            {loggingOut ? '退出中…' : '退出'}
          </button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <h1 className="topbar-title">{PAGE_TITLES[view.name]}</h1>
        </header>
        <main className="content">
          {view.name === 'list' && <ProjectListPage onOpenProject={onOpenProject} />}
          {view.name === 'detail' && (
            <ProjectDetailPage projectId={view.projectId} onBack={onBack} />
          )}
          {view.name === 'report' && <ReportPage />}
          {view.name === 'import' && <ImportPage />}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [view, setView] = useState<View>({ name: 'list' });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  function loadUser() {
    setScreen('loading');
    me()
      .then((u) => {
        setUser(u);
        setScreen(resolveAuthScreen(u));
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status < 500) setScreen('login');
        else setScreen('load-error');
      });
  }

  useEffect(() => {
    loadUser();
  }, []);

  function handleLogin(username: string, password: string) {
    setError(null);
    setSubmitting(true);
    login({ username, password })
      .then((u) => {
        setUser(u);
        setView({ name: 'list' });
        setScreen(resolveAuthScreen(u));
      })
      .catch((err: unknown) => setError(loginErrorMessage(err)))
      .finally(() => setSubmitting(false));
  }

  function handleSavePassword(current: string, next: string, confirm: string) {
    const validation = validatePasswordChange({ current, next, confirm });
    if (validation) {
      setError(validation);
      return;
    }
    setError(null);
    setSubmitting(true);
    changePassword({ current_password: current, new_password: next })
      .then((u) => {
        setUser(u);
        setView({ name: 'list' });
        setScreen(resolveAuthScreen(u));
      })
      .catch((err: unknown) => setError(changePasswordErrorMessage(err)))
      .finally(() => setSubmitting(false));
  }

  function handleLogout() {
    setLogoutError(null);
    setLoggingOut(true);
    logout()
      .then(() => {
        setUser(null);
        setView({ name: 'list' });
        setError(null);
        setScreen('login');
      })
      .catch(() => setLogoutError('退出失败，请重试'))
      .finally(() => setLoggingOut(false));
  }

  if (screen === 'loading') {
    return (
      <div className="auth-screen" aria-busy="true">
        <p className="loading-text">加载中…</p>
      </div>
    );
  }
  if (screen === 'load-error') return <LoadErrorView onRetry={loadUser} />;
  if (screen === 'login') {
    return <LoginView submitting={submitting} error={error} onLogin={handleLogin} />;
  }
  if (screen === 'change-password') {
    return (
      <ChangePasswordView submitting={submitting} error={error} onSave={handleSavePassword} />
    );
  }
  if (screen === 'shell' && user) {
    return (
      <ShellView
        user={user}
        view={view}
        loggingOut={loggingOut}
        logoutError={logoutError}
        onNavigate={(name) => setView(NAV_VIEWS[name])}
        onOpenProject={(projectId) => setView({ name: 'detail', projectId })}
        onBack={() => setView({ name: 'list' })}
        onLogout={handleLogout}
      />
    );
  }
  return <LoginView submitting={submitting} error={error} onLogin={handleLogin} />;
}
