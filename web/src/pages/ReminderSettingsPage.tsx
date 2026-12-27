import { useEffect, useRef, useState } from 'react';
import {
  apiErrorMessage,
  getReminderSettings,
  getReminderUnreadCount,
  patchReminderSettings,
} from '../api/client';
import type {
  AdvanceDays,
  AuthUser,
  ReminderSettings,
  ReminderSettingsPatch,
} from '../api/types';
import { roleLabel } from '../auth/logic';
import { ADVANCE_DAY_OPTIONS, DEFAULT_ADVANCE_DAYS, advanceDayText } from './reminderLogic';
import './ReminderSettingsPage.css';

export const SETTINGS_TOAST_MS = 2400;

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  advance_days: DEFAULT_ADVANCE_DAYS,
  in_app_enabled: true,
};

export type ReminderSettingsViewProps = {
  user: AuthUser;
  settings: ReminderSettings;
  loading: boolean;
  saving?: boolean;
  loadError?: boolean;
  saveError?: string | null;
  toast?: string | null;
  onBack: () => void;
  onRetry: () => void;
  onAdvanceDaysChange: (day: AdvanceDays) => void;
  onToggleInApp: (enabled: boolean) => void;
};

export function ReminderSettingsView({
  user,
  settings,
  loading,
  saving = false,
  loadError = false,
  saveError = null,
  toast = null,
  onBack,
  onRetry,
  onAdvanceDaysChange,
  onToggleInApp,
}: ReminderSettingsViewProps) {
  const disabled = loading || saving;
  const accountText = user.display_name
    ? `${user.display_name}（${user.username}）`
    : user.username;
  return (
    <section id="v-reminder-settings" className="view reminder-settings-page" aria-label="个人设置">
      <div className="page-head">
        <div className="ph-left">
          <button type="button" className="btn btn-sm set-back-btn" onClick={onBack}>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M19 12H5" />
              <path d="M12 19l-7-7 7-7" />
            </svg>
            <span>提醒中心</span>
          </button>
          <h1 className="page-title">个人设置</h1>
        </div>
      </div>

      <section className="set-panel" aria-label="账号">
        <div className="panel-head">
          <h2 className="panel-title">账号</h2>
        </div>
        <div className="set-row">
          <span className="set-label">账号</span>
          <span className="set-val">{accountText}</span>
        </div>
        <div className="set-row">
          <span className="set-label">角色</span>
          <span className="set-val">{roleLabel(user.role)}</span>
        </div>
      </section>

      <section
        className="set-panel"
        aria-label="提醒设置"
        aria-busy={loading || saving}
      >
        <div className="panel-head">
          <h2 className="panel-title">提醒设置</h2>
        </div>
        {loadError ? (
          <div className="state-box err" role="alert">
            <p className="state-title">加载失败</p>
            <p className="state-sub">提醒设置暂时无法加载</p>
            <button type="button" className="btn" onClick={onRetry}>
              重试
            </button>
          </div>
        ) : (
          <>
            <div className="set-row">
              <span className="set-label">提前提醒天数</span>
              <div className="seg" role="group" aria-label="提前提醒天数">
                {ADVANCE_DAY_OPTIONS.map((day) => (
                  <button
                    key={day}
                    type="button"
                    className="seg-btn num"
                    data-day={day}
                    aria-pressed={settings.advance_days === day}
                    disabled={disabled}
                    onClick={() => onAdvanceDaysChange(day)}
                  >
                    {advanceDayText(day)}
                  </button>
                ))}
              </div>
            </div>
            <div className="set-row">
              <span className="set-label">站内提醒</span>
              <div className="set-switch">
                <button
                  type="button"
                  className="switch"
                  role="switch"
                  aria-checked={settings.in_app_enabled}
                  aria-label="站内提醒"
                  disabled={disabled}
                  onClick={() => onToggleInApp(!settings.in_app_enabled)}
                />
                <span className="switch-txt">{settings.in_app_enabled ? '开' : '关'}</span>
              </div>
              <p className="set-hint">仅含到期/逾期提醒；节点完成通知始终显示在站内铃铛</p>
            </div>
          </>
        )}
        {saveError && (
          <p className="set-error" role="alert">
            {saveError}
          </p>
        )}
      </section>

      {toast && (
        <div id="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </section>
  );
}

export type ReminderSettingsPageProps = {
  user: AuthUser;
  onBack: () => void;
  onUnreadCountChange?: (count: number) => void;
};

export default function ReminderSettingsPage({
  user,
  onBack,
  onUnreadCountChange,
}: ReminderSettingsPageProps) {
  const [settings, setSettings] = useState<ReminderSettings>(DEFAULT_REMINDER_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const toastTimer = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    getReminderSettings()
      .then((res) => {
        if (!cancelled) setSettings(res);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  useEffect(
    () => () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  function showToast(message: string) {
    setToast(message);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), SETTINGS_TOAST_MS);
  }

  async function refreshUnreadCount(immediate?: number) {
    if (immediate !== undefined) onUnreadCountChange?.(immediate);
    try {
      const res = await getReminderUnreadCount();
      onUnreadCountChange?.(res.unread_count);
    } catch {
      // keep the current badge until the next poll
    }
  }

  async function savePatch(
    patch: ReminderSettingsPatch,
    previous: ReminderSettings,
    refreshUnread: boolean,
  ) {
    setSaving(true);
    setSaveError(null);
    try {
      const res = await patchReminderSettings(patch);
      setSettings(res);
      showToast('保存成功');
      if (refreshUnread) {
        void refreshUnreadCount(res.in_app_enabled ? undefined : 0);
      }
    } catch (err) {
      setSettings(previous);
      setSaveError(apiErrorMessage(err, '保存失败，请稍后重试'));
      if (refreshUnread) void refreshUnreadCount();
    } finally {
      setSaving(false);
    }
  }

  function changeAdvanceDays(day: AdvanceDays) {
    if (loading || saving || settings.advance_days === day) return;
    const previous = settings;
    setSettings({ ...settings, advance_days: day });
    void savePatch({ advance_days: day }, previous, false);
  }

  function toggleInApp(enabled: boolean) {
    if (loading || saving || settings.in_app_enabled === enabled) return;
    const previous = settings;
    setSettings({ ...settings, in_app_enabled: enabled });
    if (!enabled) onUnreadCountChange?.(0);
    void savePatch({ in_app_enabled: enabled }, previous, true);
  }

  return (
    <ReminderSettingsView
      user={user}
      settings={settings}
      loading={loading}
      saving={saving}
      loadError={loadError}
      saveError={saveError}
      toast={toast}
      onBack={onBack}
      onRetry={() => setReloadTick((n) => n + 1)}
      onAdvanceDaysChange={changeAdvanceDays}
      onToggleInApp={toggleInApp}
    />
  );
}
