import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ApiError,
  apiErrorMessage,
  changePassword,
  completeOnboarding,
  followProject,
  getReminderUnreadCount,
  fetchStaffOptions,
  getWorkbenchFollows,
  listAccounts,
  login,
  logout,
  me,
  unfollowProject,
} from './api/client';
import type { Account, AuthUser, StaffOption } from './api/types';
import OnboardingTour, { type TourNav } from './components/OnboardingTour';
import Toast from './components/Toast';
import Field, { FormFields } from './components/Field';
import { firstErrorKey, focusFirstInvalid, requiredError } from './components/formValidation';
import {
  PASSWORD_FIELD_IDS,
  PASSWORD_FIELD_ORDER,
  changePasswordErrorMessage,
  isAdmin,
  loginErrorMessage,
  passwordChangeFieldErrors,
  resolveAuthScreen,
  roleLabel,
  validatePasswordChange,
  type PasswordChangeField,
} from './auth/logic';
import GanttPage from './pages/GanttPage';
import AccountsPage from './pages/AccountsPage';
import OperationLogsPage from './pages/OperationLogsPage';
import ManualPage from './pages/ManualPage';
import StaffPage from './pages/StaffPage';
import HomePage from './pages/home/HomePage';
import CreateProjectDialog, { CREATE_SUCCESS_TOAST, type CreateTab } from './pages/CreateProjectDialog';
import ProjectDetailPage, { TOAST_MS } from './pages/ProjectDetailPage';
import ProjectListPage from './pages/ProjectListPage';
import ReminderCenterPage from './pages/ReminderCenterPage';
import ReminderSettingsPage from './pages/ReminderSettingsPage';
import { badgeText, bellAriaLabel, pollUnreadCount, UNREAD_POLL_MS } from './pages/reminderLogic';
import StatsPage from './pages/StatsPage';
import WorkbenchPage from './pages/WorkbenchPage';
import './App.css';

export type View =
  | { name: 'workbench' }
  | { name: 'home' }
  | { name: 'list' }
  | { name: 'detail'; projectId: number; from?: 'gantt' | 'home' | 'stats' | 'reminders' | 'workbench' | 'operation-logs'; focusNodeNo?: number; lagOnly?: boolean }
  | { name: 'gantt' }
  | { name: 'stats' }
  | { name: 'accounts' }
  | { name: 'staff' }
  | { name: 'operation-logs' }
  | { name: 'reminders' }
  | { name: 'reminder-settings' }
  | { name: 'manual' };

type Screen = 'loading' | 'load-error' | 'login' | 'change-password' | 'shell';

type NavName = 'workbench' | 'home' | 'list' | 'gantt' | 'stats' | 'accounts' | 'staff' | 'operation-logs';

const NAV_ITEMS: { name: NavName; label: string }[] = [
  { name: 'workbench', label: '我的工作台' },
  { name: 'home', label: '首页' },
  { name: 'list', label: '项目总表' },
  { name: 'gantt', label: '甘特图' },
  { name: 'stats', label: '统计' },
];

const NAV_VIEWS: Record<NavName, View> = {
  workbench: { name: 'workbench' },
  home: { name: 'home' },
  list: { name: 'list' },
  gantt: { name: 'gantt' },
  stats: { name: 'stats' },
  accounts: { name: 'accounts' },
  staff: { name: 'staff' },
  'operation-logs': { name: 'operation-logs' },
};

const PAGE_TITLES: Record<View['name'], string> = {
  workbench: '我的工作台',
  home: '首页',
  list: '项目总表',
  detail: '项目详情',
  gantt: '甘特图',
  stats: '统计',
  accounts: '账号管理',
  staff: '人员管理',
  'operation-logs': '操作日志',
  reminders: '提醒中心',
  'reminder-settings': '个人设置',
  manual: '使用说明书',
};

export const DEFAULT_VIEW: View = { name: 'workbench' };

export function homePathname(pathname: string): string {
  const match = /^(.*\/)?report\/?$/.exec(pathname);
  return match ? (match[1] ?? '/') : pathname;
}

export function importsPathname(pathname: string): string | null {
  const match = /^(.*\/)?imports\/?$/.exec(pathname);
  return match ? (match[1] ?? '/') : null;
}

export function staffPathname(pathname: string): string | null {
  const match = /^(.*\/)?staff\/?$/.exec(pathname);
  return match ? (match[1] ?? '/') : null;
}

export function manualPathname(pathname: string): string | null {
  const match = /^(.*\/)?manual\/?$/.exec(pathname);
  return match ? (match[1] ?? '/') : null;
}

export function projectDeepLink(search: string): number | null {
  const raw = new URLSearchParams(search).get('project');
  if (raw === null || !/^[1-9]\d*$/.test(raw)) return null;
  const projectId = Number(raw);
  return Number.isSafeInteger(projectId) ? projectId : null;
}

export const APP_VERSION = '0.25.0';
export const PASSWORD_SAVED_TOAST = '已保存，下次登录请使用新密码';

export function normalizeAuthUser(user: AuthUser): AuthUser {
  return { ...user, onboarding_completed: user.onboarding_completed ?? false };
}

export function refreshAuthUser(fallback: AuthUser): Promise<AuthUser> {
  return me()
    .then((raw) => normalizeAuthUser(raw))
    .catch(() => normalizeAuthUser(fallback));
}

export function shouldAutoStartOnboarding(
  user: AuthUser | null,
  screen: string,
  view: View,
  alreadyShown: boolean,
): boolean {
  return (
    screen === 'shell' &&
    user !== null &&
    !alreadyShown &&
    user.must_change_password === false &&
    user.onboarding_completed === false &&
    (view.name === 'home' || view.name === 'workbench')
  );
}

export async function markOnboardingSeen(replay: boolean): Promise<void> {
  if (replay) return;
  try {
    await completeOnboarding();
  } catch {
    // 标记失败不阻塞关闭，下次登录再提示
  }
}

export type TourSnapshot = {
  view: View;
  createOpen: boolean;
  createTab: CreateTab;
};

export type TourCloseResult = TourSnapshot & { markSeen: boolean };

export function tourStepPatch(nav: TourNav): {
  view: View;
  createOpen: boolean;
  createTab: CreateTab | null;
} {
  const view: View =
    nav.view === 'detail'
      ? nav.projectId !== undefined
        ? { name: 'detail', projectId: nav.projectId }
        : NAV_VIEWS.list
      : NAV_VIEWS[nav.view];
  return {
    view,
    createOpen: nav.create !== 'closed',
    createTab: nav.create === 'closed' ? null : nav.create,
  };
}

export function resolveTourClose(
  snapshot: TourSnapshot | null,
  reason: 'done' | 'skip',
  replay: boolean,
  fallbackView: View,
): TourCloseResult {
  const base = snapshot ?? { view: fallbackView, createOpen: false, createTab: 'single' as CreateTab };
  if (reason === 'done') {
    return { view: NAV_VIEWS.list, createOpen: false, createTab: base.createTab, markSeen: !replay };
  }
  return { ...base, markSeen: !replay };
}

export const SIDEBAR_STORAGE_KEY = 'pm-tracker.sidebar-collapsed';

export function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeSidebarCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? 'true' : 'false');
  } catch {
    // localStorage unavailable: keep default expanded for this session
  }
}

export function activeNav(view: View): NavName | null {
  if (view.name === 'stats' || (view.name === 'detail' && view.from === 'stats')) return 'stats';
  if (view.name === 'accounts') return 'accounts';
  if (view.name === 'staff') return 'staff';
  if (view.name === 'operation-logs' || (view.name === 'detail' && view.from === 'operation-logs')) {
    return 'operation-logs';
  }
  if (view.name === 'gantt' || (view.name === 'detail' && view.from === 'gantt')) return 'gantt';
  if (view.name === 'workbench' || (view.name === 'detail' && view.from === 'workbench')) {
    return 'workbench';
  }
  if (view.name === 'home' || (view.name === 'detail' && view.from === 'home')) return 'home';
  if (view.name === 'reminders' || view.name === 'reminder-settings') return null;
  if (view.name === 'manual') return null;
  if (view.name === 'detail' && view.from === 'reminders') return null;
  return 'list';
}

export function detailBackView(view: View): View {
  if (view.name === 'detail' && view.from === 'stats') return { name: 'stats' };
  if (view.name === 'detail' && view.from === 'gantt') return { name: 'gantt' };
  if (view.name === 'detail' && view.from === 'workbench') return { name: 'workbench' };
  if (view.name === 'detail' && view.from === 'home') return { name: 'home' };
  if (view.name === 'detail' && view.from === 'reminders') return { name: 'reminders' };
  if (view.name === 'detail' && view.from === 'operation-logs') return { name: 'operation-logs' };
  return { name: 'list' };
}

export function detailView(
  projectId: number,
  from?: 'gantt' | 'home' | 'stats' | 'reminders' | 'workbench' | 'operation-logs',
  nodeNo?: number,
  lagOnly?: boolean,
): View {
  const base: View =
    from === 'stats'
      ? { name: 'detail', projectId, from: 'stats' }
      : from === 'gantt'
        ? { name: 'detail', projectId, from: 'gantt' }
        : from === 'workbench'
          ? { name: 'detail', projectId, from: 'workbench' }
          : from === 'home'
            ? { name: 'detail', projectId, from: 'home' }
            : from === 'reminders'
              ? { name: 'detail', projectId, from: 'reminders' }
              : from === 'operation-logs'
                ? { name: 'detail', projectId, from: 'operation-logs' }
                : { name: 'detail', projectId };
  return {
    ...base,
    ...(nodeNo != null ? { focusNodeNo: nodeNo } : {}),
    ...(lagOnly ? { lagOnly: true } : {}),
  };
}

function NavIcon({ name }: { name: NavName }) {
  if (name === 'workbench') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    );
  }
  if (name === 'home') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <polyline points="9 22 9 12 15 12 15 22" />
      </svg>
    );
  }
  if (name === 'stats') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M4 20V10" />
        <path d="M10 20V4" />
        <path d="M16 20v-8" />
        <path d="M2 20h20" />
      </svg>
    );
  }
  if (name === 'accounts') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    );
  }
  if (name === 'staff') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <circle cx="9" cy="10" r="2" />
        <path d="M15 9h4" />
        <path d="M15 13h4" />
        <path d="M5 17c1-2 6-2 8 0" />
      </svg>
    );
  }
  if (name === 'list') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect width="18" height="18" x="3" y="3" rx="2" />
        <path d="M3 9h18" />
        <path d="M3 15h18" />
        <path d="M12 3v18" />
      </svg>
    );
  }
  if (name === 'operation-logs') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6" />
        <path d="M8 13h8" />
        <path d="M8 17h6" />
      </svg>
    );
  }
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 5h9" />
      <path d="M3 12h15" />
      <path d="M3 19h7" />
      <path d="M18 5h3" />
      <path d="M21 12h-3" />
      <path d="M14 19h7" />
    </svg>
  );
}

export function LoadErrorView({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="view auth-view">
      <div className="auth-panel">
        <p className="form-err" role="alert">
          加载失败，请重试
        </p>
        <button type="button" className="btn btn-primary btn-block" onClick={onRetry}>
          重试
        </button>
      </div>
    </div>
  );
}

export type LoginField = 'username' | 'password';
export const LOGIN_FIELD_IDS: Record<LoginField, string> = {
  username: 'lg-account',
  password: 'lg-password',
};
export const LOGIN_FIELD_ORDER: LoginField[] = ['username', 'password'];
export const PASSWORD_MODAL_FIELD_IDS: Record<PasswordChangeField, string> = {
  current: 'cp-old',
  next: 'cp-new',
  confirm: 'cp-confirm',
};

export function loginFieldErrors(values: {
  username: string;
  password: string;
}): Partial<Record<LoginField, string>> {
  const errors: Partial<Record<LoginField, string>> = {};
  const username = requiredError('账号', values.username);
  if (username) errors.username = username;
  const password = requiredError('密码', values.password);
  if (password) errors.password = password;
  return errors;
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
  const [touched, setTouched] = useState<Partial<Record<LoginField, boolean>>>({});
  const [attempted, setAttempted] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const pendingFocus = useRef(false);
  const errors = loginFieldErrors({ username, password });
  const fieldError = (field: LoginField) =>
    attempted || touched[field] ? (errors[field] ?? '') : '';

  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    focusFirstInvalid(formRef.current, LOGIN_FIELD_ORDER.map((field) => LOGIN_FIELD_IDS[field]));
  }, [focusTick]);

  const localShown = LOGIN_FIELD_ORDER.some((field) => fieldError(field));
  const shownError = localShown ? null : error;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setAttempted(true);
    if (firstErrorKey(errors, LOGIN_FIELD_ORDER)) {
      pendingFocus.current = true;
      setFocusTick((n) => n + 1);
      return;
    }
    onLogin(username.trim(), password);
  }

  return (
    <div className="view auth-view">
      <div className="auth-panel">
        <div className="auth-brand">
          <span className="brand-mark" aria-hidden="true">
            跟
          </span>
          <span className="auth-title">项目跟踪／汇报工具</span>
        </div>
        <h1 className="auth-title">登录</h1>
        <form ref={formRef} onSubmit={handleSubmit} noValidate>
          <FormFields>
            <Field label="账号" htmlFor="lg-account" required error={fieldError('username')}>
              <input
                id="lg-account"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                onBlur={() => setTouched((prev) => ({ ...prev, username: true }))}
                disabled={submitting}
              />
            </Field>
            <Field label="密码" htmlFor="lg-password" required error={fieldError('password')}>
              <input
                id="lg-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onBlur={() => setTouched((prev) => ({ ...prev, password: true }))}
                disabled={submitting}
              />
            </Field>
          </FormFields>
          {shownError && (
            <p className="form-err" role="alert">
              {shownError}
            </p>
          )}
          <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
            {submitting ? '登录中…' : '登录'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function ChangePasswordView({
  submitting,
  error,
  onSave,
  onCancel,
}: {
  submitting: boolean;
  error: string | null;
  onSave: (current: string, next: string, confirm: string) => void;
  onCancel?: () => void;
}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState<Partial<Record<PasswordChangeField, boolean>>>({});
  const [attempted, setAttempted] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const pendingFocus = useRef(false);
  const values = { current, next, confirm };
  const errors = passwordChangeFieldErrors(values);
  const fieldError = (field: PasswordChangeField) =>
    attempted || touched[field] ? (errors[field] ?? '') : '';
  const markTouched = (field: PasswordChangeField) =>
    setTouched((prev) => ({ ...prev, [field]: true }));

  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    focusFirstInvalid(
      formRef.current,
      PASSWORD_FIELD_ORDER.map((field) => PASSWORD_FIELD_IDS[field]),
    );
  }, [focusTick]);

  const localShown = PASSWORD_FIELD_ORDER.some((field) => fieldError(field));
  const shownError = localShown ? null : error;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setAttempted(true);
    if (firstErrorKey(errors, PASSWORD_FIELD_ORDER)) {
      pendingFocus.current = true;
      setFocusTick((n) => n + 1);
      return;
    }
    onSave(current, next, confirm);
  }

  return (
    <div className="view auth-view">
      <div className="auth-panel">
        <div className="auth-brand">
          <span className="brand-mark" aria-hidden="true">
            跟
          </span>
          <span className="auth-title">项目跟踪／汇报工具</span>
        </div>
        <h1 className="auth-title">修改密码</h1>
        <form ref={formRef} onSubmit={handleSubmit} noValidate>
          <FormFields>
            <Field label="当前密码" htmlFor="fp-old" required error={fieldError('current')}>
              <input
                id="fp-old"
                type="password"
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                onBlur={() => markTouched('current')}
                disabled={submitting}
              />
            </Field>
            <Field label="新密码" htmlFor="fp-new" required error={fieldError('next')}>
              <input
                id="fp-new"
                type="password"
                autoComplete="new-password"
                value={next}
                onChange={(e) => setNext(e.target.value)}
                onBlur={() => markTouched('next')}
                disabled={submitting}
              />
            </Field>
            <Field label="确认新密码" htmlFor="fp-confirm" required error={fieldError('confirm')}>
              <input
                id="fp-confirm"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                onBlur={() => markTouched('confirm')}
                disabled={submitting}
              />
            </Field>
          </FormFields>
          {shownError && (
            <p className="form-err" role="alert">
              {shownError}
            </p>
          )}
          <div className="auth-actions">
            {onCancel && (
              <button type="button" className="btn" onClick={onCancel} disabled={submitting}>
                取消
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? '修改中…' : '修改密码'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function GuideIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9a2.5 2.5 0 1 1 4.2 1.8c-.9.7-1.7 1.2-1.7 2.7" />
      <circle cx="12" cy="17" r="0.6" fill="currentColor" />
    </svg>
  );
}

export function GuideButton({
  compact = false,
  onClick,
}: {
  compact?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={compact ? 'sb-guide sb-guide-top' : 'sb-guide'}
      aria-label="使用指引"
      title={compact ? '使用指引' : undefined}
      onClick={onClick}
    >
      <GuideIcon />
      {!compact && <span>使用指引</span>}
    </button>
  );
}

export function ReminderBell({
  count,
  onClick,
}: {
  count: number;
  onClick?: () => void;
}) {
  const text = badgeText(count);
  return (
    <button
      type="button"
      className="icon-btn bell-btn"
      aria-label={bellAriaLabel(count)}
      title="提醒中心"
      onClick={onClick}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
      {text && <span className="bell-badge num">{text}</span>}
    </button>
  );
}

export function ShellView({
  user,
  view,
  createOpen,
  createTab,
  loggingOut,
  logoutError,
  accounts = [],
  accountsError = null,
  staffOptions = [],
  onRetryAccounts,
  onAccountsChanged,
  onNavigate,
  onOpenManual,
  onOpenCreate,
  onCloseCreate,
  onOpenProject,
  onBack,
  onLogout,
  onReplayTour,
  onOpenReminders,
  onOpenReminderSettings,
  onToggleFollow,
  followedIds,
  initialToast = null,
  onInitialToastShown,
}: {
  user: AuthUser;
  view: View;
  createOpen: boolean;
  createTab: CreateTab;
  loggingOut: boolean;
  logoutError: string | null;
  accounts?: Account[];
  accountsError?: string | null;
  staffOptions?: StaffOption[];
  onRetryAccounts?: () => void;
  onAccountsChanged?: () => void;
  onNavigate: (name: NavName) => void;
  onOpenManual?: () => void;
  onOpenCreate: (tab: CreateTab) => void;
  onCloseCreate: () => void;
  onOpenProject: (
    projectId: number,
    from?: 'gantt' | 'home' | 'stats' | 'reminders' | 'workbench' | 'operation-logs',
    nodeNo?: number,
    lagOnly?: boolean,
  ) => void;
  onBack: () => void;
  onLogout: () => void;
  onReplayTour?: () => void;
  onOpenReminders?: () => void;
  onOpenReminderSettings?: () => void;
  onToggleFollow?: (projectId: number, followed: boolean) => Promise<void> | void;
  followedIds?: ReadonlySet<number>;
  initialToast?: string | null;
  onInitialToastShown?: () => void;
}) {
  const active = activeNav(view);
  const admin = isAdmin(user);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const [dataRefresh, setDataRefresh] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwdCurrent, setPwdCurrent] = useState('');
  const [pwdNext, setPwdNext] = useState('');
  const [pwdConfirm, setPwdConfirm] = useState('');
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSaving, setPwdSaving] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const unreadRef = useRef(0);

  function applyUnreadCount(next: number) {
    unreadRef.current = next;
    setUnreadCount(next);
  }

  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      void pollUnreadCount(getReminderUnreadCount, unreadRef.current).then((next) => {
        if (!cancelled) applyUnreadCount(next);
      });
    };
    poll();
    const timer = window.setInterval(poll, UNREAD_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);
  const [pwdTouched, setPwdTouched] = useState<Partial<Record<PasswordChangeField, boolean>>>({});
  const [pwdAttempted, setPwdAttempted] = useState(false);
  const [pwdFocusTick, setPwdFocusTick] = useState(0);
  const pwdFormRef = useRef<HTMLFormElement>(null);
  const pwdCloseRef = useRef<HTMLButtonElement>(null);
  const pwdPendingFocus = useRef(false);
  const pwdValues = { current: pwdCurrent, next: pwdNext, confirm: pwdConfirm };
  const pwdErrors = passwordChangeFieldErrors(pwdValues);
  const pwdFieldError = (field: PasswordChangeField) =>
    pwdAttempted || pwdTouched[field] ? (pwdErrors[field] ?? '') : '';
  const pwdLocalShown = PASSWORD_FIELD_ORDER.some((field) => pwdFieldError(field));
  const pwdShownError = pwdLocalShown ? null : pwdError;

  useEffect(() => {
    document.body.classList.add('has-shell');
    return () => document.body.classList.remove('has-shell');
  }, []);

  useEffect(() => {
    writeSidebarCollapsed(sidebarCollapsed);
  }, [sidebarCollapsed]);

  useEffect(
    () => () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  function showToast(message: string) {
    setToast(message);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), TOAST_MS);
  }

  useEffect(() => {
    if (!initialToast) return;
    showToast(initialToast);
    onInitialToastShown?.();
  }, [initialToast]);

  useEffect(() => {
    if (!pwdOpen) return;
    pwdCloseRef.current?.focus();
  }, [pwdOpen]);

  useEffect(() => {
    if (!pwdOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') closePwdDialog();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [pwdOpen, pwdSaving]);

  useEffect(() => {
    if (!pwdPendingFocus.current) return;
    pwdPendingFocus.current = false;
    focusFirstInvalid(
      pwdFormRef.current,
      PASSWORD_FIELD_ORDER.map((field) => PASSWORD_MODAL_FIELD_IDS[field]),
    );
  }, [pwdFocusTick]);

  const bumpData = () => setDataRefresh((n) => n + 1);
  const listProps = {
    onOpenProject: (projectId: number, lagOnly?: boolean) =>
      onOpenProject(projectId, undefined, undefined, lagOnly),
    onCreateProject: admin ? () => onOpenCreate('single') : undefined,
    onOpenCreateImport: admin ? () => onOpenCreate('import') : undefined,
    onChanged: bumpData,
    refreshKey: dataRefresh,
    canManage: admin,
    followedIds,
    onToggleFollow,
  };

  function openPwdDialog() {
    setPwdCurrent('');
    setPwdNext('');
    setPwdConfirm('');
    setPwdError(null);
    setPwdTouched({});
    setPwdAttempted(false);
    setPwdOpen(true);
  }

  function closePwdDialog() {
    if (pwdSaving) return;
    setPwdOpen(false);
    setPwdError(null);
  }

  function submitPwd(e: FormEvent) {
    e.preventDefault();
    if (pwdSaving) return;
    setPwdAttempted(true);
    if (firstErrorKey(pwdErrors, PASSWORD_FIELD_ORDER)) {
      pwdPendingFocus.current = true;
      setPwdFocusTick((n) => n + 1);
      return;
    }
    setPwdError(null);
    setPwdSaving(true);
    changePassword({ current_password: pwdCurrent, new_password: pwdNext })
      .then(() => {
        setPwdOpen(false);
        setPwdCurrent('');
        setPwdNext('');
        setPwdConfirm('');
        setPwdTouched({});
        setPwdAttempted(false);
        showToast(PASSWORD_SAVED_TOAST);
      })
      .catch((err: unknown) => setPwdError(changePasswordErrorMessage(err)))
      .finally(() => setPwdSaving(false));
  }

  return (
    <div className={`app-shell${sidebarCollapsed ? ' is-sb-collapsed' : ''}`}>
      <aside id="sidebar" className="sidebar" aria-label="侧边栏">
        <div className="sb-brand">
          <span className="brand-mark" aria-hidden="true">
            跟
          </span>
          <span className="app-name">项目跟踪／汇报工具</span>
        </div>
        <nav className="sb-nav" aria-label="主导航" data-tour="sidebar-nav">
          {NAV_ITEMS.map((item) => {
            const isActive = item.name === active;
            return (
              <button
                key={item.name}
                type="button"
                className={`sb-item${isActive ? ' is-active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onNavigate(item.name)}
              >
                <NavIcon name={item.name} />
                <span>{item.label}</span>
              </button>
            );
          })}
          {admin && (
            <>
              <button
                type="button"
                className={`sb-item${view.name === 'accounts' ? ' is-active' : ''}`}
                aria-current={view.name === 'accounts' ? 'page' : undefined}
                onClick={() => onNavigate('accounts')}
              >
                <NavIcon name="accounts" />
                <span>账号管理</span>
              </button>
              <button
                type="button"
                className={`sb-item${view.name === 'staff' ? ' is-active' : ''}`}
                aria-current={view.name === 'staff' ? 'page' : undefined}
                onClick={() => onNavigate('staff')}
              >
                <NavIcon name="staff" />
                <span>人员管理</span>
              </button>
              <button
                type="button"
                className={`sb-item${active === 'operation-logs' ? ' is-active' : ''}`}
                aria-current={active === 'operation-logs' ? 'page' : undefined}
                onClick={() => onNavigate('operation-logs')}
              >
                <NavIcon name="operation-logs" />
                <span>操作日志</span>
              </button>
            </>
          )}
        </nav>
        <div className="manual-sb-entry">
          <button
            type="button"
            className={`sb-item${view.name === 'manual' ? ' is-active' : ''}`}
            aria-current={view.name === 'manual' ? 'page' : undefined}
            onClick={() => onOpenManual?.()}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
            </svg>
            <span>使用说明书</span>
          </button>
        </div>
        <div className="sb-foot">
          <span className="acct-pill">
            {user.display_name || user.username}（{roleLabel(user.role)}）
          </span>
          <span className="sb-version">v{APP_VERSION}</span>
          <div className="sb-foot-actions">
            <button type="button" className="sb-guide" onClick={openPwdDialog}>
              <span>修改密码</span>
            </button>
            {!sidebarCollapsed && (
              <GuideButton onClick={() => onReplayTour?.()} />
            )}
            <button
              type="button"
              className="sb-logout"
              onClick={onLogout}
              disabled={loggingOut}
            >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" x2="9" y1="12" y2="12" />
            </svg>
              <span>{loggingOut ? '退出中…' : '退出'}</span>
            </button>
          </div>
        </div>
        {logoutError && (
          <p className="form-err sidebar-error" role="alert">
            {logoutError}
          </p>
        )}
      </aside>
      <div id="main" className="main">
        <header className="topbar">
          <button
            type="button"
            className="sb-toggle"
            aria-label={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
            aria-pressed={sidebarCollapsed}
            onClick={() => setSidebarCollapsed((value) => !value)}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M9 4v16" />
              <path className="sb-toggle-chev" d="M15 9l-3 3 3 3" />
            </svg>
          </button>
          <h1 className="topbar-title">{PAGE_TITLES[view.name]}</h1>
          <div className="topbar-right">
            {sidebarCollapsed && (
              <GuideButton compact onClick={() => onReplayTour?.()} />
            )}
            <ReminderBell count={unreadCount} onClick={onOpenReminders} />
          </div>
        </header>
        <main className="content">
          {view.name === 'workbench' && (
            <WorkbenchPage
              user={user}
              onOpenProject={(projectId, nodeNo) =>
                onOpenProject(projectId, 'workbench', nodeNo)
              }
              onNavigate={onNavigate}
              onToggleFollow={onToggleFollow}
            />
          )}
          {view.name === 'home' && (
            <HomePage
              onOpenProject={(projectId: number, nodeNo?: number, lagOnly?: boolean) =>
                onOpenProject(projectId, 'home', nodeNo, lagOnly)
              }
              onViewAll={() => onNavigate('list')}
              refreshKey={dataRefresh}
            />
          )}
          {view.name === 'list' && <ProjectListPage {...listProps} />}
          {view.name === 'accounts' && admin && (
            <AccountsPage
              user={user}
              accounts={accounts}
              accountsError={accountsError}
              onRetryAccounts={onRetryAccounts}
              onAccountsChanged={onAccountsChanged}
              onToast={showToast}
            />
          )}
          {view.name === 'staff' && admin && (
            <StaffPage
              onToast={showToast}
              onNavigateAccounts={() => onNavigate('accounts')}
            />
          )}
          {view.name === 'operation-logs' && admin && (
            <OperationLogsPage
              onOpenProject={(projectId, nodeNo) =>
                onOpenProject(projectId, 'operation-logs', nodeNo)
              }
            />
          )}
          {view.name === 'detail' && (
            <ProjectDetailPage
              projectId={view.projectId}
              focusNodeNo={view.focusNodeNo}
              lagOnly={view.lagOnly}
              onBack={onBack}
              onChanged={bumpData}
              user={user}
              accounts={accounts}
              accountsError={accountsError}
              staffOptions={staffOptions}
              onRetryAccounts={onRetryAccounts}
              followed={followedIds?.has(view.projectId) ?? false}
              onToggleFollow={onToggleFollow}
              backLabel={
                view.from === 'stats'
                  ? '‹ 返回统计'
                  : view.from === 'gantt'
                    ? '‹ 返回甘特图'
                    : view.from === 'home'
                      ? '‹ 返回首页'
                      : view.from === 'workbench'
                        ? '‹ 返回我的工作台'
                        : view.from === 'reminders'
                          ? '‹ 返回提醒中心'
                          : undefined
              }
            />
          )}
          {view.name === 'gantt' && (
            <GanttPage
              onOpenProject={(projectId, nodeNo, lagOnly) =>
                onOpenProject(projectId, 'gantt', nodeNo, lagOnly)
              }
              user={user}
              accounts={accounts}
              accountsError={accountsError}
              staffOptions={staffOptions}
              onRetryAccounts={onRetryAccounts}
              followedIds={followedIds}
              onToggleFollow={onToggleFollow}
            />
          )}
          {view.name === 'stats' && (
            <StatsPage onOpenProject={(projectId) => onOpenProject(projectId, 'stats')} />
          )}
          {view.name === 'reminders' && (
            <ReminderCenterPage
              unreadCount={unreadCount}
              onUnreadCountChange={applyUnreadCount}
              onOpenSettings={onOpenReminderSettings}
              onOpenProject={(projectId, nodeNo) => onOpenProject(projectId, 'reminders', nodeNo)}
            />
          )}
          {view.name === 'reminder-settings' && (
            <ReminderSettingsPage
              user={user}
              onBack={() => onOpenReminders?.()}
              onUnreadCountChange={applyUnreadCount}
            />
          )}
          {view.name === 'manual' && <ManualPage version={APP_VERSION} />}
        </main>
      </div>
      {createOpen && admin && (
        <CreateProjectDialog
          key={createTab}
          initialTab={createTab}
          onClose={onCloseCreate}
          onChanged={bumpData}
          onCreated={() => {
            bumpData();
            showToast(CREATE_SUCCESS_TOAST);
          }}
          accounts={accounts}
          accountsError={accountsError}
          staffOptions={staffOptions}
          onRetryAccounts={onRetryAccounts}
        />
      )}
      {pwdOpen && (
        <div
          className="overlay"
          role="dialog"
          aria-modal="true"
          aria-label="修改密码"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closePwdDialog();
          }}
        >
          <div className="dialog dialog-sm">
            <div className="dlg-hd">
              <h2>修改密码</h2>
              <button
                ref={pwdCloseRef}
                type="button"
                className="icon-btn"
                aria-label="关闭"
                onClick={closePwdDialog}
                disabled={pwdSaving}
              >
                ×
              </button>
            </div>
            <form ref={pwdFormRef} onSubmit={submitPwd} noValidate>
              <div className="dlg-bd">
                <FormFields>
                  <Field label="当前密码" htmlFor="cp-old" required error={pwdFieldError('current')}>
                    <input
                      id="cp-old"
                      type="password"
                      autoComplete="current-password"
                      value={pwdCurrent}
                      onChange={(e) => setPwdCurrent(e.target.value)}
                      onBlur={() => setPwdTouched((prev) => ({ ...prev, current: true }))}
                      disabled={pwdSaving}
                    />
                  </Field>
                  <Field label="新密码" htmlFor="cp-new" required error={pwdFieldError('next')}>
                    <input
                      id="cp-new"
                      type="password"
                      autoComplete="new-password"
                      value={pwdNext}
                      onChange={(e) => setPwdNext(e.target.value)}
                      onBlur={() => setPwdTouched((prev) => ({ ...prev, next: true }))}
                      disabled={pwdSaving}
                    />
                  </Field>
                  <Field label="确认新密码" htmlFor="cp-confirm" required error={pwdFieldError('confirm')}>
                    <input
                      id="cp-confirm"
                      type="password"
                      autoComplete="new-password"
                      value={pwdConfirm}
                      onChange={(e) => setPwdConfirm(e.target.value)}
                      onBlur={() => setPwdTouched((prev) => ({ ...prev, confirm: true }))}
                      disabled={pwdSaving}
                    />
                  </Field>
                </FormFields>
                {pwdShownError && (
                  <p className="form-err" role="alert" style={{ marginTop: 10 }}>
                    {pwdShownError}
                  </p>
                )}
              </div>
              <div className="dlg-ft">
                <button type="button" className="btn" onClick={closePwdDialog} disabled={pwdSaving}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary" disabled={pwdSaving}>
                  {pwdSaving ? '修改中…' : '修改密码'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {toast && <Toast message={toast} />}
    </div>
  );
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [view, setView] = useState<View>(DEFAULT_VIEW);
  const [createOpen, setCreateOpen] = useState(false);
  const [createTab, setCreateTab] = useState<CreateTab>('single');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shellToast, setShellToast] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [staffOptions, setStaffOptions] = useState<StaffOption[]>([]);
  const [accountsTick, setAccountsTick] = useState(0);
  const [followedIds, setFollowedIds] = useState<ReadonlySet<number>>(new Set());
  const followPendingRef = useRef<Map<number, Promise<void>>>(new Map());
  const [tourOpen, setTourOpen] = useState(false);
  const [tourReplay, setTourReplay] = useState(false);
  const tourAutoShown = useRef(false);
  const tourSnapshot = useRef<TourSnapshot | null>(null);
  const pendingStaffRoute = useRef(false);
  const pendingManualRoute = useRef(false);
  const pendingProjectId = useRef<number | null>(null);

  function takePendingStaffView(u: AuthUser): View {
    const projectId = pendingProjectId.current;
    if (projectId !== null) {
      if (resolveAuthScreen(u) !== 'change-password') {
        pendingProjectId.current = null;
        pendingStaffRoute.current = false;
        pendingManualRoute.current = false;
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${window.location.hash}`,
        );
      }
      return detailView(projectId, 'home');
    }
    if (pendingManualRoute.current) {
      // 首次强制改密时先保留 pending，改密完成后仍进入说明书
      if (resolveAuthScreen(u) !== 'change-password') pendingManualRoute.current = false;
      return { name: 'manual' };
    }
    if (!pendingStaffRoute.current) return DEFAULT_VIEW;
    pendingStaffRoute.current = false;
    return isAdmin(u) ? NAV_VIEWS.staff : DEFAULT_VIEW;
  }

  function loadUser() {
    setScreen('loading');
    me()
      .then((raw) => {
        const u = normalizeAuthUser(raw);
        setUser(u);
        setView(takePendingStaffView(u));
        setScreen(resolveAuthScreen(u));
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status < 500) setScreen('login');
        else setScreen('load-error');
      });
  }

  useEffect(() => {
    if (screen !== 'shell' || !user) {
      setStaffOptions([]);
      return;
    }
    let cancelled = false;
    fetchStaffOptions()
      .then((result) => {
        if (!cancelled) setStaffOptions(result.items);
      })
      .catch(() => {
        if (!cancelled) setStaffOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [screen, user]);

  useEffect(() => {
    if (screen !== 'shell' || !user || !isAdmin(user)) {
      setAccounts([]);
      setAccountsError(null);
      return;
    }
    let cancelled = false;
    setAccountsError(null);
    listAccounts()
      .then((result) => {
        if (!cancelled) setAccounts(result.items);
      })
      .catch((err: unknown) => {
        if (!cancelled) setAccountsError(apiErrorMessage(err, '账号列表加载失败，请重试'));
      });
    return () => {
      cancelled = true;
    };
  }, [screen, user, accountsTick]);

  useEffect(() => {
    if (screen !== 'shell' || !user) {
      setFollowedIds(new Set());
      return;
    }
    let cancelled = false;
    getWorkbenchFollows()
      .then((result) => {
        if (!cancelled) {
          setFollowedIds(new Set(result.items.map((item) => item.project_id)));
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setShellToast(apiErrorMessage(err, '关注状态加载失败，请重试'));
      });
    return () => {
      cancelled = true;
    };
  }, [screen, user]);

  useEffect(() => {
    pendingProjectId.current = projectDeepLink(window.location.search);
    const pathname = window.location.pathname;
    const manualBase = manualPathname(pathname);
    const importsBase = importsPathname(pathname);
    const staffBase = staffPathname(pathname);
    if (manualBase !== null) {
      pendingManualRoute.current = true;
    } else {
      const next = importsBase ?? staffBase ?? homePathname(pathname);
      if (staffBase !== null) pendingStaffRoute.current = true;
      if (next !== pathname) window.history.replaceState(null, '', next);
      if (importsBase !== null) {
        setCreateTab('import');
        setCreateOpen(true);
      }
    }
    loadUser();
  }, []);

  useEffect(() => {
    if (tourOpen) return;
    if (!shouldAutoStartOnboarding(user, screen, view, tourAutoShown.current)) return;
    tourAutoShown.current = true;
    tourSnapshot.current = { view, createOpen, createTab };
    setTourReplay(false);
    setTourOpen(true);
  }, [createOpen, createTab, screen, tourOpen, user, view]);

  function handleLogin(username: string, password: string) {
    setError(null);
    setSubmitting(true);
    login({ username, password })
      .then(refreshAuthUser)
      .then((u) => {
        setUser(u);
        setView(takePendingStaffView(u));
        setShellToast(null);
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
      .then(refreshAuthUser)
      .then((u) => {
        setUser(u);
        setView(takePendingStaffView(u));
        setShellToast(PASSWORD_SAVED_TOAST);
        setScreen(resolveAuthScreen(u));
      })
      .catch((err: unknown) => setError(changePasswordErrorMessage(err)))
      .finally(() => setSubmitting(false));
  }

  function leaveManualUrl() {
    const manualBase = manualPathname(window.location.pathname);
    if (manualBase !== null) window.history.replaceState(null, '', manualBase);
  }

  function handleLogout() {
    setLogoutError(null);
    setLoggingOut(true);
    logout()
      .then(() => {
        leaveManualUrl();
        pendingManualRoute.current = false;
        tourAutoShown.current = false;
        tourSnapshot.current = null;
        setTourOpen(false);
        setTourReplay(false);
        setUser(null);
        setView(DEFAULT_VIEW);
        setCreateOpen(false);
        setAccounts([]);
        setAccountsError(null);
        setError(null);
        setShellToast(null);
        setScreen('login');
      })
      .catch(() => setLogoutError('退出失败，请重试'))
      .finally(() => setLoggingOut(false));
  }

  function handleNavigate(name: NavName) {
    leaveManualUrl();
    if (name === 'accounts') {
      if (isAdmin(user)) setView(NAV_VIEWS.accounts);
      return;
    }
    if (name === 'staff') {
      if (isAdmin(user)) setView(NAV_VIEWS.staff);
      return;
    }
    if (name === 'operation-logs') {
      if (isAdmin(user)) setView(NAV_VIEWS['operation-logs']);
      return;
    }
    if (
      name === 'workbench' ||
      name === 'home' ||
      name === 'list' ||
      name === 'gantt' ||
      name === 'stats'
    ) {
      setView(NAV_VIEWS[name]);
    }
  }

  function handleOpenManual() {
    setView({ name: 'manual' });
    window.history.replaceState(null, '', `${import.meta.env.BASE_URL}manual`);
  }

  function handleToggleFollow(projectId: number, followed: boolean): Promise<void> {
    const pending = followPendingRef.current;
    const existing = pending.get(projectId);
    if (existing) return existing;
    const request = (followed ? followProject(projectId) : unfollowProject(projectId)).then(
      (result) => {
        setFollowedIds((prev) => {
          const next = new Set(prev);
          if (result.followed) next.add(result.project_id);
          else next.delete(result.project_id);
          return next;
        });
      },
    );
    pending.set(projectId, request);
    const cleanup = () => {
      if (pending.get(projectId) === request) pending.delete(projectId);
    };
    request.then(cleanup, cleanup);
    return request;
  }

  function retryAccounts() {
    setAccountsTick((n) => n + 1);
  }

  function handleAccountsChanged() {
    setAccountsTick((n) => n + 1);
    if (user) {
      refreshAuthUser(user).then((next) => {
        setUser(next);
        if (!isAdmin(next)) {
          leaveManualUrl();
          setView((prev) =>
            prev.name === 'accounts' ||
            prev.name === 'staff' ||
            prev.name === 'operation-logs'
              ? NAV_VIEWS.list
              : prev,
          );
        }
      });
    }
  }

  function handleTourClose(reason: 'done' | 'skip') {
    const replay = tourReplay;
    const result = resolveTourClose(tourSnapshot.current, reason, replay, view);
    tourSnapshot.current = null;
    setTourOpen(false);
    setTourReplay(false);
    leaveManualUrl();
    setView(result.view);
    setCreateOpen(result.createOpen);
    setCreateTab(result.createTab);
    if (!result.markSeen) return;
    setUser((prev) => (prev ? { ...prev, onboarding_completed: true } : prev));
    void markOnboardingSeen(false);
  }

  function handleReplayTour() {
    tourSnapshot.current = { view, createOpen, createTab };
    setTourReplay(true);
    setTourOpen(true);
  }

  function handleTourStepNavigate(nav: TourNav) {
    const patch = tourStepPatch(nav);
    leaveManualUrl();
    setView(patch.view);
    setCreateOpen(patch.createOpen);
    if (patch.createTab) setCreateTab(patch.createTab);
  }

  if (screen === 'loading') {
    return (
      <div className="auth-view" aria-busy="true">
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
      <ChangePasswordView
        submitting={submitting || loggingOut}
        error={error ?? logoutError}
        onSave={handleSavePassword}
        onCancel={handleLogout}
      />
    );
  }
  if (screen === 'shell' && user) {
    return (
      <>
        <ShellView
          user={user}
          view={view}
          createOpen={createOpen}
          createTab={createTab}
          loggingOut={loggingOut}
          logoutError={logoutError}
          accounts={accounts}
          accountsError={accountsError}
          staffOptions={staffOptions}
          onRetryAccounts={retryAccounts}
          onAccountsChanged={handleAccountsChanged}
          onNavigate={handleNavigate}
          onOpenManual={handleOpenManual}
          onOpenCreate={(tab) => {
            setCreateTab(tab);
            setCreateOpen(true);
          }}
          onCloseCreate={() => setCreateOpen(false)}
          onOpenProject={(projectId, from, nodeNo, lagOnly) => {
            leaveManualUrl();
            setView(detailView(projectId, from, nodeNo, lagOnly));
          }}
          onBack={() => {
            leaveManualUrl();
            setView(detailBackView(view));
          }}
          onLogout={handleLogout}
          onReplayTour={handleReplayTour}
          onOpenReminders={() => {
            leaveManualUrl();
            setView({ name: 'reminders' });
          }}
          onOpenReminderSettings={() => {
            leaveManualUrl();
            setView({ name: 'reminder-settings' });
          }}
          onToggleFollow={handleToggleFollow}
          followedIds={followedIds}
          initialToast={shellToast}
          onInitialToastShown={() => setShellToast(null)}
        />
        {tourOpen && (
          <OnboardingTour
            open={tourOpen}
            replay={tourReplay}
            onClose={handleTourClose}
            onStepNavigate={handleTourStepNavigate}
          />
        )}
      </>
    );
  }
  return <LoginView submitting={submitting} error={error} onLogin={handleLogin} />;
}
