import { useEffect, useState, type KeyboardEvent } from 'react';
import { getReminderSettings, listReminders, markAllRemindersRead, markReminderRead } from '../api/client';
import type { ReminderFilter, ReminderItem } from '../api/types';
import {
  REMINDER_PAGE_SIZE,
  formatReminderTime,
  reminderNodeText,
  reminderOwnerText,
  reminderProjectText,
  reminderStageText,
  reminderTagClass,
  reminderTagText,
} from './reminderLogic';
import './ReminderCenterPage.css';

export const DEFAULT_REMINDER_FILTER: ReminderFilter = 'all';

export type ReminderCenterViewProps = {
  filter: ReminderFilter;
  items: ReminderItem[];
  total: number;
  hasMore: boolean;
  unreadCount: number;
  inAppEnabled?: boolean;
  loading: boolean;
  loadingMore?: boolean;
  markingAll?: boolean;
  error?: boolean;
  onFilterChange: (filter: ReminderFilter) => void;
  onRetry: () => void;
  onLoadMore: () => void;
  onMarkAllRead: () => void;
  onOpenReminder: (item: ReminderItem) => void;
  onOpenSettings?: () => void;
};

function rowKeyHandler(fn: () => void) {
  return (event: KeyboardEvent<HTMLTableRowElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    fn();
  };
}

function ReminderSkeleton() {
  return (
    <div className="table-scroll" aria-busy="true">
      <div className="rem-skel">
        {Array.from({ length: 8 }, (_, row) => (
          <div className="sk-row" key={row}>
            <span className="sk s1" />
            <span className="sk s2" />
            <span className="sk s3" />
            <span className="sk s4" />
            <span className="sk s5" />
            <span className="sk s6" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ReminderCenterView({
  filter,
  items,
  total,
  hasMore,
  unreadCount,
  inAppEnabled = true,
  loading,
  loadingMore = false,
  markingAll = false,
  error = false,
  onFilterChange,
  onRetry,
  onLoadMore,
  onMarkAllRead,
  onOpenReminder,
  onOpenSettings,
}: ReminderCenterViewProps) {
  return (
    <section id="v-reminders" className="view reminders-page" aria-label="提醒中心">
      <div className="page-head">
        <div className="ph-left">
          <h1 className="page-title">提醒中心</h1>
          <span className="page-sub num">
            {inAppEnabled ? `未读 ${unreadCount} 条` : '站内提醒已关闭'}
          </span>
        </div>
        <div className="ph-right">
          <button type="button" className="btn btn-sm rem-settings-btn" onClick={onOpenSettings}>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            <span>设置</span>
          </button>
        </div>
      </div>

      <div className="panel rem-panel">
        <div className="panel-head">
          <div className="seg" role="group" aria-label="未读与全部切换">
            <button
              type="button"
              className="seg-btn"
              aria-pressed={filter === 'unread'}
              onClick={() => onFilterChange('unread')}
            >
              未读
            </button>
            <button
              type="button"
              className="seg-btn"
              aria-pressed={filter === 'all'}
              onClick={() => onFilterChange('all')}
            >
              全部
            </button>
          </div>
          <span className="panel-spacer" />
          <button
            type="button"
            className="btn btn-sm"
            disabled={unreadCount === 0 || markingAll}
            onClick={onMarkAllRead}
          >
            全部标为已读
          </button>
        </div>

        {loading ? (
          <ReminderSkeleton />
        ) : error ? (
          <div className="state-box err" role="alert">
            <p className="state-title">加载失败</p>
            <p className="state-sub">提醒列表暂时无法加载</p>
            <button type="button" className="btn" onClick={onRetry}>
              重试
            </button>
          </div>
        ) : (
          <>
            {items.length === 0 ? (
              <div className="state-box">
                <p className="state-title">暂无提醒</p>
              </div>
            ) : (
              <div className="table-scroll">
                <table className="data-table rem-table" aria-label="提醒列表">
                  <colgroup>
                    <col style={{ width: 184 }} />
                    <col />
                    <col style={{ width: 172 }} />
                    <col style={{ width: 168 }} />
                    <col style={{ width: 112 }} />
                    <col style={{ width: 168 }} />
                    <col style={{ width: 148 }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">类型</th>
                      <th scope="col">项目名称（编号·型号）</th>
                      <th scope="col">节点</th>
                      <th scope="col">阶段/岗位</th>
                      <th scope="col" className="num">
                        计划完成日
                      </th>
                      <th scope="col">当前负责人</th>
                      <th scope="col" className="num">
                        时间
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => (
                      <tr
                        key={item.id}
                        className={`rem-row ${item.is_read ? 'is-read' : 'is-unread'}`}
                        tabIndex={0}
                        role="button"
                        aria-label={`${reminderTagText(item)}，${item.project_name}，节点 ${reminderNodeText(item)}`}
                        onClick={() => onOpenReminder(item)}
                        onKeyDown={rowKeyHandler(() => onOpenReminder(item))}
                      >
                        <td className="c-type">
                          <span className="rem-type">
                            {!item.is_read && <span className="udot" aria-hidden="true" />}
                            <span className={`tag ${reminderTagClass(item)}`}>
                              {reminderTagText(item)}
                            </span>
                          </span>
                        </td>
                        <td className="c-proj">{reminderProjectText(item)}</td>
                        <td className="c-node">
                          <div>{reminderNodeText(item)}</div>
                          {(item.type === 'ding' || item.type === 'fill_actual') &&
                            item.message && (
                              <div className="rem-message">{item.message}</div>
                            )}
                          {item.type === 'node_done' && item.material_url && (
                            <a
                              className="rem-link"
                              href={item.material_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(event) => event.stopPropagation()}
                            >
                              {item.material_url}
                            </a>
                          )}
                          {item.type === 'node_done' &&
                            (item.attachment_count ?? 0) > 0 && (
                              <div className="rem-attach-note">
                                资料附件：{item.attachment_count} 个（到项目详情查看）
                              </div>
                            )}
                        </td>
                        <td className="c-stage">{reminderStageText(item)}</td>
                        <td className="c-date num">{item.plan_date}</td>
                        <td className="c-owner">{reminderOwnerText(item)}</td>
                        <td className="c-time num">{formatReminderTime(item.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="table-foot">
              <span className="num">
                {items.length === 0 ? '共 0 条' : `已显示 ${items.length} / ${total} 条`}
              </span>
              {items.length > 0 && hasMore && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={loadingMore}
                  onClick={onLoadMore}
                >
                  加载更多
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

export type ReminderCenterPageProps = {
  unreadCount?: number;
  onUnreadCountChange?: (count: number) => void;
  onOpenSettings?: () => void;
  onOpenProject: (projectId: number, nodeNo: number) => void;
};

export default function ReminderCenterPage({
  unreadCount = 0,
  onUnreadCountChange,
  onOpenSettings,
  onOpenProject,
}: ReminderCenterPageProps) {
  const [filter, setFilter] = useState<ReminderFilter>(DEFAULT_REMINDER_FILTER);
  const [items, setItems] = useState<ReminderItem[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [inAppEnabled, setInAppEnabled] = useState(true);

  useEffect(() => {
    let cancelled = false;
    getReminderSettings()
      .then((res) => {
        if (!cancelled) setInAppEnabled(res.in_app_enabled);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(false);
    listReminders({ filter, limit: REMINDER_PAGE_SIZE, offset: 0 })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setTotal(res.total);
        setHasMore(res.has_more);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filter, reloadTick]);

  function loadMore() {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    listReminders({ filter, limit: REMINDER_PAGE_SIZE, offset: items.length })
      .then((res) => {
        setItems((prev) => [...prev, ...res.items]);
        setTotal(res.total);
        setHasMore(res.has_more);
      })
      .catch(() => {})
      .finally(() => setLoadingMore(false));
  }

  async function markAllRead() {
    if (unreadCount <= 0 || markingAll) return;
    setMarkingAll(true);
    try {
      const res = await markAllRemindersRead();
      onUnreadCountChange?.(res.unread_count);
      if (filter === 'unread') {
        setItems([]);
        setTotal(0);
        setHasMore(false);
      } else {
        setItems((prev) =>
          prev.map((item) => (item.is_read ? item : { ...item, is_read: true })),
        );
      }
    } catch {
      // keep current state on failure
    } finally {
      setMarkingAll(false);
    }
  }

  async function openReminder(item: ReminderItem) {
    if (!item.is_read) {
      try {
        const res = await markReminderRead(item.id);
        onUnreadCountChange?.(res.unread_count);
        if (filter === 'unread') {
          setItems((prev) => prev.filter((row) => row.id !== item.id));
          setTotal((prev) => Math.max(0, prev - 1));
        } else {
          setItems((prev) =>
            prev.map((row) => (row.id === item.id ? res.reminder : row)),
          );
        }
      } catch {
        // navigation still works if marking read fails
      }
    }
    onOpenProject(item.project_id, item.node_no);
  }

  return (
    <ReminderCenterView
      filter={filter}
      items={items}
      total={total}
      hasMore={hasMore}
      unreadCount={unreadCount}
      inAppEnabled={inAppEnabled}
      loading={loading}
      loadingMore={loadingMore}
      markingAll={markingAll}
      error={error}
      onFilterChange={setFilter}
      onRetry={() => setReloadTick((n) => n + 1)}
      onLoadMore={loadMore}
      onMarkAllRead={() => void markAllRead()}
      onOpenReminder={(item) => void openReminder(item)}
      onOpenSettings={onOpenSettings}
    />
  );
}
