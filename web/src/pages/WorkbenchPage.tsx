import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import {
  apiErrorMessage,
  createTodo,
  deleteTodo,
  getProject,
  getWorkbench,
  listProjects,
  previewDing,
  pinFollow,
  unfollowProject,
  updateTodo,
} from '../api/client';
import { stageLabel, statusLabel } from '../api/types';
import type {
  AuthUser,
  DingPreviewItem,
  FollowedProject,
  ProjectNode,
  ProjectRow,
  TodoPayload,
  WorkbenchOverview,
  WorkbenchOverdueItem,
  WorkbenchOverdueNodeItem,
  WorkbenchOverdueProjectFollowItem,
  WorkbenchOverdueTodoItem,
  WorkbenchTodayItem,
  WorkbenchTodayNodeItem,
  WorkbenchTodayProjectFollowItem,
  WorkbenchTodayTodoItem,
} from '../api/types';
import StarIcon from '../components/StarIcon';
import Field from '../components/Field';
import Select from '../components/Select';
import DateField, { isValidIsoDate } from '../components/DateField';
import { dateFormatError, firstErrorKey, requiredError } from '../components/formValidation';
import DingDialog, { cooldownTip } from '../components/DingDialog';
import { statusBadgeClass } from './ProjectListPage';
import './WorkbenchPage.css';

export type DingMap = Record<string, DingPreviewItem>;

export type WorkbenchPageProps = {
  user: AuthUser;
  onOpenProject: (projectId: number, nodeNo?: number) => void;
  onNavigate: (name: 'list') => void;
  onToggleFollow?: (projectId: number, followed: boolean) => Promise<void> | void;
};

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const DAY_MS = 86400000;

const CHEV = (
  <svg
    className="chev"
    width="12"
    height="12"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6 3l5 5-5 5" />
  </svg>
);
const PENCIL = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M11.5 2.5l2 2L5 13H3v-2l8.5-8.5z" />
  </svg>
);
const TRASH = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 8.5h6.6l.7-8.5M6.5 7v4M9.5 7v4" />
  </svg>
);
const XICON = (
  <svg
    width="12"
    height="12"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
);

export function greetFor(hour: number): string {
  return hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';
}

export function weekdayLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

function parseDay(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parseDay(to) - parseDay(from)) / DAY_MS);
}

export function addDays(date: string, days: number): string {
  const d = new Date(parseDay(date) + days * DAY_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function mmdd(date: string | null): string {
  return date ? date.slice(5) : '';
}

export type TodoGroupKey = 'overdue' | 'week' | 'later' | 'nodue' | 'done';
export type TodoGroups = Record<TodoGroupKey, TodoPayload[]>;

export function groupTodos(todos: TodoPayload[], today: string): TodoGroups {
  const groups: TodoGroups = { overdue: [], week: [], later: [], nodue: [], done: [] };
  const weekEnd = addDays(today, 7);
  for (const todo of todos) {
    if (todo.completed || todo.completed_at !== null) {
      groups.done.push(todo);
      continue;
    }
    if (todo.due_date === today) continue;
    if (todo.due_date === null) {
      groups.nodue.push(todo);
    } else if (todo.due_date < today) {
      groups.overdue.push(todo);
    } else if (todo.due_date <= weekEnd) {
      groups.week.push(todo);
    } else {
      groups.later.push(todo);
    }
  }
  return groups;
}

export function todoDateTag(
  todo: Pick<TodoPayload, 'due_date' | 'due_time'>,
  group: TodoGroupKey,
): { text: string; cls: string } | null {
  if (!todo.due_date) return null;
  const cls = group === 'overdue' ? 'overdue' : group === 'week' ? 'week' : 'later';
  return {
    text: mmdd(todo.due_date) + (todo.due_time ? ` ${todo.due_time}` : ''),
    cls,
  };
}

export type DueHint = { text: string; cls: '' | 'done' | 'today' | 'overdue' };

export function dueHint(
  project: Pick<ProjectRow, 'status' | 'plan_finish_date'>,
  today: string,
): DueHint {
  const due = project.plan_finish_date;
  if (project.status === '已完成') {
    return { text: due ? `已完成 ${mmdd(due)}` : '已完成', cls: 'done' };
  }
  if (!due) return { text: '无到期日', cls: '' };
  const d = daysBetween(today, due);
  if (d > 0) return { text: `距到期 ${d} 天`, cls: '' };
  if (d === 0) return { text: '今天到期', cls: 'today' };
  return { text: `逾期 ${-d} 天`, cls: 'overdue' };
}

export type WorkbenchBlockKey = 'today' | 'overdue' | 'todo' | 'projects';

export type TodoFieldKey = 'title' | 'due' | 'time';
export type TodoFieldErrors = Partial<Record<TodoFieldKey, string>>;
export type TodoFieldValues = Pick<QuickState, 'title' | 'due' | 'time'>;

export const TODO_FIELD_ORDER: TodoFieldKey[] = ['title', 'due', 'time'];

export function isSubmitEnter(event: {
  key: string;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean; keyCode?: number };
}): boolean {
  if (event.key !== 'Enter') return false;
  const native = event.nativeEvent;
  if (native?.isComposing) return false;
  return event.keyCode !== 229 && native?.keyCode !== 229;
}

export function todoFieldError(field: TodoFieldKey, values: TodoFieldValues): string {
  if (field === 'title') return requiredError('标题', values.title);
  if (field === 'due') {
    const raw = values.due.trim();
    if (!raw) return '';
    return isValidIsoDate(raw) ? '' : dateFormatError(raw);
  }
  return values.time && !values.due.trim() ? '请先选择截止日' : '';
}

export function validateTodoFields(values: TodoFieldValues): TodoFieldErrors {
  const errors: TodoFieldErrors = {};
  for (const field of TODO_FIELD_ORDER) {
    const message = todoFieldError(field, values);
    if (message) errors[field] = message;
  }
  return errors;
}

const TODO_FIELD_IDS: Record<TodoFieldKey, { quick: string; edit: string }> = {
  title: { quick: 'quick-input', edit: 'edit-title' },
  due: { quick: 'q-due', edit: 'edit-due' },
  time: { quick: 'q-time', edit: 'edit-time' },
};

function clearFieldErrors(
  errors: TodoFieldErrors,
  fields: TodoFieldKey[],
): TodoFieldErrors {
  const next = { ...errors };
  for (const field of fields) delete next[field];
  return next;
}

function focusFieldById(id: string) {
  const focus = () => (document.getElementById(id) as HTMLElement | null)?.focus();
  focus();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focus);
}

function focusQuickIfLost() {
  const active = document.activeElement;
  if (!active || active === document.body) {
    (document.getElementById('quick-input') as HTMLElement | null)?.focus();
  }
}

export type QuickState = {
  title: string;
  due: string;
  time: string;
  pid: string;
  nid: string;
  open: boolean;
  errors: TodoFieldErrors;
};

export type TodoEditPayload = Pick<
  TodoPayload,
  'id' | 'title' | 'due_date' | 'due_time' | 'project_id' | 'node_no'
>;

export type EditTodoState = {
  todo: TodoEditPayload;
  title: string;
  due: string;
  time: string;
  pid: string;
  nid: string;
  errors: TodoFieldErrors;
};

export type WorkbenchUiState = {
  todayExpanded: boolean;
  overdueExpanded: boolean;
  doneOpen: boolean;
  projExpanded: boolean;
  flashBlock: WorkbenchBlockKey | null;
  quick: QuickState;
  quickBusy: boolean;
  editing: EditTodoState | null;
  editBusy: boolean;
  deleting: TodoEditPayload | null;
  deleteBusy: boolean;
  toast: string | null;
};

export type WorkbenchActions = {
  onOpenProject: (projectId: number, nodeNo?: number) => void;
  onNavigate: (name: 'list') => void;
  onStatClick: (target: WorkbenchBlockKey) => void;
  onToggleTodayExpand: () => void;
  onToggleOverdueExpand: () => void;
  onAddFromEmpty: () => void;
  onToggleTodo: (todoId: number, completed: boolean) => void;
  onQuickTitleChange: (title: string) => void;
  onQuickFieldChange: (patch: Partial<Pick<QuickState, 'due' | 'time' | 'nid'>>) => void;
  onQuickProjectChange: (pid: string) => void;
  onQuickOptionsToggle: () => void;
  onQuickBlur: (field: TodoFieldKey) => void;
  onQuickSubmit: () => void;
  onToggleDone: () => void;
  onEditTodo: (todo: TodoEditPayload) => void;
  onDeleteTodo: (todo: TodoEditPayload) => void;
  onProjectExpandToggle: () => void;
  onPinProject: (projectId: number, pinned: boolean) => void;
  onUnfollowProject: (projectId: number) => void;
  onEditTitleChange: (title: string) => void;
  onEditFieldChange: (patch: Partial<Pick<EditTodoState, 'due' | 'time' | 'nid'>>) => void;
  onEditProjectChange: (pid: string) => void;
  onEditBlur: (field: TodoFieldKey) => void;
  onEditSave: () => void;
  onEditCancel: () => void;
  onDeleteConfirm: () => void;
  onDeleteCancel: () => void;
  onModalBackdrop: () => void;
  onToggleDing: (key: string) => void;
  onOpenDing: (item: DingPreviewItem) => void;
  onOpenDingBatch: (keys: string[]) => void;
};

export type WorkbenchNodeMap = Record<number, ProjectNode[]>;

function initialQuick(): QuickState {
  return { title: '', due: '', time: '', pid: '', nid: '', open: false, errors: {} };
}

export function initialWorkbenchUi(): WorkbenchUiState {
  return {
    todayExpanded: false,
    overdueExpanded: false,
    doneOpen: false,
    projExpanded: false,
    flashBlock: null,
    quick: initialQuick(),
    quickBusy: false,
    editing: null,
    editBusy: false,
    deleting: null,
    deleteBusy: false,
    toast: null,
  };
}

const DEFAULT_UI: WorkbenchUiState = initialWorkbenchUi();

const noop = () => {};

const DEFAULT_ACTIONS: WorkbenchActions = {
  onOpenProject: noop,
  onNavigate: noop,
  onStatClick: noop,
  onToggleTodayExpand: noop,
  onToggleOverdueExpand: noop,
  onAddFromEmpty: noop,
  onToggleTodo: noop,
  onQuickTitleChange: noop,
  onQuickFieldChange: noop,
  onQuickProjectChange: noop,
  onQuickOptionsToggle: noop,
  onQuickBlur: noop,
  onQuickSubmit: noop,
  onToggleDone: noop,
  onEditTodo: noop,
  onDeleteTodo: noop,
  onProjectExpandToggle: noop,
  onPinProject: noop,
  onUnfollowProject: noop,
  onEditTitleChange: noop,
  onEditFieldChange: noop,
  onEditProjectChange: noop,
  onEditBlur: noop,
  onEditSave: noop,
  onEditCancel: noop,
  onDeleteConfirm: noop,
  onDeleteCancel: noop,
  onModalBackdrop: noop,
  onToggleDing: noop,
  onOpenDing: noop,
  onOpenDingBatch: noop,
};

function TodayRow({
  item,
  today,
  onOpenProject,
  onToggleTodo,
  onEditTodo,
  onDeleteTodo,
  dingMap = {},
  dingSelected = [],
  onToggleDing,
  onOpenDing,
}: {
  item: WorkbenchTodayItem;
  today: string;
  onOpenProject: WorkbenchActions['onOpenProject'];
  onToggleTodo: WorkbenchActions['onToggleTodo'];
  onEditTodo: WorkbenchActions['onEditTodo'];
  onDeleteTodo: WorkbenchActions['onDeleteTodo'];
  dingMap?: DingMap;
  dingSelected?: string[];
  onToggleDing?: (key: string) => void;
  onOpenDing?: (item: DingPreviewItem) => void;
}) {
  if (item.kind === 'todo') {
    const t: WorkbenchTodayTodoItem = item;
    const hasProject = t.project_id !== null;
    const editPayload: TodoEditPayload = {
      id: t.todo_id,
      title: t.title,
      due_date: today,
      due_time: t.time,
      project_id: t.project_id,
      node_no: t.node_no,
    };
    return (
      <div
        className={`today-row${t.completed ? ' done' : ''}`}
        data-kind="todo"
        data-id={t.todo_id}
        data-time={t.time || ''}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('.t-check, .today-actions')) return;
          if (hasProject) onOpenProject(t.project_id as number, t.node_no ?? undefined);
        }}
      >
        <span className="t-time">{t.time || '全天'}</span>
        <span className="t-rail">
          <span className="t-dot todo" />
        </span>
        <span className="t-body">
          <span className="t-type">待办</span>
          {hasProject ? (
            <button
              className="t-title"
              type="button"
              title={t.title}
              onClick={(e) => {
                e.stopPropagation();
                onOpenProject(t.project_id as number, t.node_no ?? undefined);
              }}
            >
              {t.title}
            </button>
          ) : (
            <span className="t-title" title={t.title}>
              {t.title}
            </span>
          )}
          {hasProject && t.project_name && (
            <button
              className="t-proj"
              type="button"
              title={t.project_name}
              onClick={(e) => {
                e.stopPropagation();
                onOpenProject(t.project_id as number, t.node_no ?? undefined);
              }}
            >
              {t.project_name}
            </button>
          )}
        </span>
        <span className="today-actions">
          <button
            className="icon-btn edit-btn"
            type="button"
            aria-label="编辑"
            title="编辑"
            onClick={(e) => {
              e.stopPropagation();
              onEditTodo(editPayload);
            }}
          >
            {PENCIL}
          </button>
          <button
            className="icon-btn del-btn"
            type="button"
            aria-label="删除"
            title="删除"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteTodo(editPayload);
            }}
          >
            {TRASH}
          </button>
        </span>
        <input
          type="checkbox"
          className="t-check"
          checked={t.completed}
          onChange={(e) => onToggleTodo(t.todo_id, e.target.checked)}
          aria-label="完成待办"
        />
      </div>
    );
  }
  if (item.kind === 'project_follow') {
    const f: WorkbenchTodayProjectFollowItem = item;
    const title = `跟进 ${f.project_name}`;
    return (
      <div
        className="today-row"
        data-kind="follow"
        data-id={f.project_id}
        data-time=""
        onClick={() => onOpenProject(f.project_id)}
      >
        <span className="t-time">全天</span>
        <span className="t-rail">
          <span className="t-dot follow" />
        </span>
        <span className="t-body">
          <span className="t-type">项目跟进</span>
          <button
            className="t-title"
            type="button"
            title={title}
            onClick={(e) => {
              e.stopPropagation();
              onOpenProject(f.project_id);
            }}
          >
            {title}
          </button>
        </span>
      </div>
    );
  }
  const n: WorkbenchTodayNodeItem = item;
  const nodeDingKey = `${n.project_id}:${n.node_no}`;
  const ding = dingMap[nodeDingKey];
  const dingVisible = Boolean(
    ding &&
      (ding.allowed ||
        ding.reason === 'no_recipient' ||
        ding.reason === 'recipient_inactive'),
  );
  const dingSelectable = Boolean(ding && ding.allowed && ding.deliverable !== 'blocked');
  const dingBlocked = Boolean(ding && ding.deliverable === 'blocked');
  return (
    <div
      className="today-row"
      data-kind="node"
      data-id={n.key}
      data-open-nid={n.node_no}
      data-time=""
      onClick={(e) => {
        if ((e.target as HTMLElement).closest?.('.t-ding-check, .ding-btn')) return;
        onOpenProject(n.project_id, n.node_no);
      }}
    >
      {dingSelectable && (
        <input
          type="checkbox"
          className="t-ding-check"
          checked={dingSelected.includes(nodeDingKey)}
          aria-label={`选择叮一下 ${n.node_name}`}
          onClick={(e) => e.stopPropagation()}
          onChange={() => onToggleDing?.(nodeDingKey)}
        />
      )}
      <span className="t-time">全天</span>
      <span className="t-rail">
        <span className="t-dot node" />
      </span>
      <span className="t-body">
        <span className="t-type">节点到期</span>
        <button
          className="t-title"
          type="button"
          title={n.node_name}
          onClick={(e) => {
            e.stopPropagation();
            onOpenProject(n.project_id, n.node_no);
          }}
        >
          {n.node_name}
        </button>
        <button
          className="t-proj"
          type="button"
          title={n.project_name}
          onClick={(e) => {
            e.stopPropagation();
            onOpenProject(n.project_id, n.node_no);
          }}
        >
          {n.project_name}
        </button>
      </span>
      {dingVisible && ding && (
        <button
          type="button"
          className="mini-btn node-ding-btn ding-btn"
          aria-disabled={dingBlocked ? 'true' : undefined}
          onClick={(e) => {
            e.stopPropagation();
            onOpenDing?.(ding);
          }}
        >
          叮一下
        </button>
      )}
    </div>
  );
}

function OverdueRow({
  item,
  onOpenProject,
  onToggleTodo,
  dingMap = {},
  dingSelected = [],
  onToggleDing,
  onOpenDing,
}: {
  item: WorkbenchOverdueItem;
  onOpenProject: WorkbenchActions['onOpenProject'];
  onToggleTodo: WorkbenchActions['onToggleTodo'];
  dingMap?: DingMap;
  dingSelected?: string[];
  onToggleDing?: (key: string) => void;
  onOpenDing?: (item: DingPreviewItem) => void;
}) {
  const days = <span className="t-days">{`迟 ${item.overdue_days} 天`}</span>;
  if (item.kind === 'todo') {
    const t: WorkbenchOverdueTodoItem = item;
    const hasProject = t.project_id !== null;
    return (
      <div
        className="today-row"
        data-kind="todo"
        data-id={t.todo_id}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('.t-check')) return;
          if (hasProject) onOpenProject(t.project_id as number, t.node_no ?? undefined);
        }}
      >
        <span className="t-time">逾期</span>
        <span className="t-rail">
          <span className="t-dot todo" />
        </span>
        <span className="t-body">
          <span className="t-type">逾期待办</span>
          {hasProject ? (
            <button
              className="t-title"
              type="button"
              title={t.title}
              onClick={(e) => {
                e.stopPropagation();
                onOpenProject(t.project_id as number, t.node_no ?? undefined);
              }}
            >
              {t.title}
            </button>
          ) : (
            <span className="t-title" title={t.title}>
              {t.title}
            </span>
          )}
          {hasProject && t.project_name && (
            <button
              className="t-proj"
              type="button"
              title={t.project_name}
              onClick={(e) => {
                e.stopPropagation();
                onOpenProject(t.project_id as number, t.node_no ?? undefined);
              }}
            >
              {t.project_name}
            </button>
          )}
        </span>
        {days}
        <input
          type="checkbox"
          className="t-check"
          checked={t.completed}
          onChange={(e) => onToggleTodo(t.todo_id, e.target.checked)}
          aria-label="完成待办"
        />
      </div>
    );
  }
  if (item.kind === 'project_follow') {
    const f: WorkbenchOverdueProjectFollowItem = item;
    const title = `跟进 ${f.project_name}`;
    return (
      <div
        className="today-row"
        data-kind="follow"
        data-id={f.project_id}
        onClick={() => onOpenProject(f.project_id)}
      >
        <span className="t-time">逾期</span>
        <span className="t-rail">
          <span className="t-dot follow" />
        </span>
        <span className="t-body">
          <span className="t-type">逾期跟进</span>
          <button
            className="t-title"
            type="button"
            title={title}
            onClick={(e) => {
              e.stopPropagation();
              onOpenProject(f.project_id);
            }}
          >
            {title}
          </button>
          <button
            className="t-proj"
            type="button"
            title={f.project_name}
            onClick={(e) => {
              e.stopPropagation();
              onOpenProject(f.project_id);
            }}
          >
            {f.project_name}
          </button>
        </span>
        {days}
      </div>
    );
  }
  const n: WorkbenchOverdueNodeItem = item;
  const nodeDingKey = `${n.project_id}:${n.node_no}`;
  const ding = dingMap[nodeDingKey];
  const dingVisible = Boolean(
    ding &&
      (ding.allowed ||
        ding.reason === 'no_recipient' ||
        ding.reason === 'recipient_inactive'),
  );
  const dingSelectable = Boolean(ding && ding.allowed && ding.deliverable !== 'blocked');
  const dingBlocked = Boolean(ding && ding.deliverable === 'blocked');
  return (
    <div
      className="today-row"
      data-kind="node"
      data-id={n.key}
      data-open-nid={n.node_no}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest?.('.t-ding-check, .ding-btn')) return;
        onOpenProject(n.project_id, n.node_no);
      }}
    >
      {dingSelectable && (
        <input
          type="checkbox"
          className="t-ding-check"
          checked={dingSelected.includes(nodeDingKey)}
          aria-label={`选择叮一下 ${n.node_name}`}
          onClick={(e) => e.stopPropagation()}
          onChange={() => onToggleDing?.(nodeDingKey)}
        />
      )}
      <span className="t-time">逾期</span>
      <span className="t-rail">
        <span className="t-dot node" />
      </span>
      <span className="t-body">
        <span className="t-type">逾期节点</span>
        <button
          className="t-title"
          type="button"
          title={n.node_name}
          onClick={(e) => {
            e.stopPropagation();
            onOpenProject(n.project_id, n.node_no);
          }}
        >
          {n.node_name}
        </button>
        <button
          className="t-proj"
          type="button"
          title={n.project_name}
          onClick={(e) => {
            e.stopPropagation();
            onOpenProject(n.project_id, n.node_no);
          }}
        >
          {n.project_name}
        </button>
      </span>
      {dingVisible && ding && (
        <button
          type="button"
          className="mini-btn node-ding-btn ding-btn"
          aria-disabled={dingBlocked ? 'true' : undefined}
          onClick={(e) => {
            e.stopPropagation();
            onOpenDing?.(ding);
          }}
        >
          叮一下
        </button>
      )}
      {days}
    </div>
  );
}

export type TodoCardViewProps = {
  todo: TodoPayload;
  group: TodoGroupKey;
  onToggle?: (todoId: number, completed: boolean) => void;
  onEdit?: (todo: TodoPayload) => void;
  onDelete?: (todo: TodoPayload) => void;
  onOpenProject?: (projectId: number, nodeNo?: number) => void;
};

export function TodoCardView({
  todo,
  group,
  onToggle = noop,
  onEdit = noop,
  onDelete = noop,
  onOpenProject = noop,
}: TodoCardViewProps) {
  const done = todo.completed || todo.completed_at !== null;
  const tag = todoDateTag(todo, group);
  return (
    <article className={`todo-card${done ? ' done' : ''}`} data-id={todo.id}>
      <div className="tc-top">
        <input
          type="checkbox"
          className="todo-check"
          checked={done}
          onChange={(e) => onToggle(todo.id, e.target.checked)}
          aria-label="完成待办"
        />
        <div className="tc-title">{todo.title}</div>
        <div className="tc-actions">
          <button
            className="icon-btn edit-btn"
            type="button"
            aria-label="编辑"
            title="编辑"
            onClick={() => onEdit(todo)}
          >
            {PENCIL}
          </button>
          <button
            className="icon-btn del-btn"
            type="button"
            aria-label="删除"
            title="删除"
            onClick={() => onDelete(todo)}
          >
            {TRASH}
          </button>
        </div>
      </div>
      <div className="tc-tags">
        {tag ? (
          <span className={`tag ${tag.cls}`}>{tag.text}</span>
        ) : (
          <span className="tag nodue">无截止日</span>
        )}
        {todo.project_id !== null && todo.project_name && (
          <button
            className="tag proj"
            type="button"
            onClick={() => onOpenProject(todo.project_id as number, todo.node_no ?? undefined)}
          >
            {todo.project_name}
          </button>
        )}
      </div>
    </article>
  );
}

export type ProjectCardViewProps = {
  project: FollowedProject;
  today: string;
  hidden?: boolean;
  onOpenProject?: (projectId: number) => void;
  onPin?: (projectId: number, pinned: boolean) => void;
  onUnfollow?: (projectId: number) => void;
};

export function ProjectCardView({
  project,
  today,
  hidden = false,
  onOpenProject = noop,
  onPin = noop,
  onUnfollow = noop,
}: ProjectCardViewProps) {
  const due = dueHint(project, today);
  const progress = project.progress_pct;
  return (
    <article
      className={`proj-card${hidden ? ' is-hidden' : ''}`}
      data-id={project.id}
      tabIndex={0}
      role="link"
      aria-label={project.name}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        onOpenProject(project.id);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        if ((e.target as HTMLElement).closest('button')) return;
        e.preventDefault();
        onOpenProject(project.id);
      }}
    >
      <div className="pc-head">
        <div className="pc-title">
          <button
            className="pc-name"
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenProject(project.id);
            }}
          >
            {project.name}
          </button>
          <span className="pc-code">
            {project.project_no} · {project.model}
          </span>
        </div>
        <div className="pc-actions">
          <button
            className="icon-btn pin-btn"
            type="button"
            aria-pressed={project.pinned}
            aria-label={project.pinned ? '取消置顶' : '置顶'}
            title={project.pinned ? '取消置顶' : '置顶'}
            onClick={(e) => {
              e.stopPropagation();
              onPin(project.id, !project.pinned);
            }}
          >
            <StarIcon filled={project.pinned} />
          </button>
          <button
            className="icon-btn unfollow-btn"
            type="button"
            aria-label="取消关注"
            title="取消关注"
            onClick={(e) => {
              e.stopPropagation();
              onUnfollow(project.id);
            }}
          >
            {XICON}
          </button>
        </div>
      </div>
      <div className="pc-row2">
        <span className={`badge ${statusBadgeClass(project.status)}`}>
          {statusLabel(project.status)}
        </span>
        <span className="pc-stage">{stageLabel(project.current_stage)}</span>
        {project.pinned && <span className="pin-mark">置顶</span>}
      </div>
      <div className="pc-progress">
        <div className="bar">
          <i style={{ width: `${progress ?? 0}%` }} />
        </div>
        <span className="pct">{progress === null ? '—' : `${progress}%`}</span>
      </div>
      <div className={['pc-due', due.cls].filter(Boolean).join(' ')}>{due.text}</div>
    </article>
  );
}

export type WorkbenchViewProps = {
  user: AuthUser;
  overview: WorkbenchOverview;
  hour: number;
  projects?: ProjectRow[];
  nodesByProject?: WorkbenchNodeMap;
  ui?: WorkbenchUiState;
  actions?: WorkbenchActions;
  dingMap?: DingMap;
  dingSelected?: string[];
  dingDialog?: ReactNode;
};

export function WorkbenchView({
  user,
  overview,
  hour,
  projects = [],
  nodesByProject = {},
  ui = DEFAULT_UI,
  actions = DEFAULT_ACTIONS,
  dingMap = {},
  dingSelected = [],
  dingDialog = null,
}: WorkbenchViewProps) {
  const name = user.display_name || user.username;
  const items = overview.today_items;
  const visibleToday = ui.todayExpanded ? items : items.slice(0, 4);
  const overdueItems = overview.overdue_items;
  const visibleOverdue = ui.overdueExpanded
    ? overdueItems
    : overdueItems.slice(0, 4);
  const nodeKeyOf = (item: { project_id: number; node_no: number }): string =>
    `${item.project_id}:${item.node_no}`;
  const todayDingKeys = items.flatMap((item) =>
    item.kind === 'node' && dingSelected.includes(nodeKeyOf(item))
      ? [nodeKeyOf(item)]
      : [],
  );
  const overdueDingKeys = overdueItems.flatMap((item) =>
    item.kind === 'node' && dingSelected.includes(nodeKeyOf(item))
      ? [nodeKeyOf(item)]
      : [],
  );
  const groups = groupTodos(overview.todos, overview.today);
  const defs: Array<[Exclude<TodoGroupKey, 'done'>, string]> = [
    ['overdue', '逾期'],
    ['week', '本周'],
    ['later', '以后'],
    ['nodue', '无截止日'],
  ];
  const hasUnfinished = defs.some(([g]) => groups[g].length > 0);
  const todoEmpty = !hasUnfinished && groups.done.length === 0;
  const followed = overview.followed_projects;
  const quickNodes = ui.quick.pid ? nodesByProject[Number(ui.quick.pid)] ?? [] : [];
  const editNodes = ui.editing?.pid ? nodesByProject[Number(ui.editing.pid)] ?? [] : [];
  const modalKind = ui.editing ? 'edit' : ui.deleting ? 'delete' : null;
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!modalKind) return;
    const active = document.activeElement;
    previousFocusRef.current = active instanceof HTMLElement ? active : null;
    const dialog = dialogRef.current;
    const target =
      modalKind === 'edit'
        ? dialog?.querySelector<HTMLElement>('#edit-title')
        : dialog?.querySelector<HTMLElement>('.modal-cancel');
    target?.focus();
    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev?.isConnected) prev.focus();
      else (document.getElementById('quick-input') as HTMLElement | null)?.focus();
    };
  }, [modalKind]);

  function handleDialogKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'Tab') return;
    const root = dialogRef.current;
    if (!root) return;
    const focusables = Array.from(
      root.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (!focusables.length) {
      e.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (e.shiftKey) {
      if (active === first || !root.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="workbench-page">
      <h1 id="greeting">
        <span>
          {greetFor(hour)}，{name}
        </span>
        <span className="greet-sep">｜</span>
        <span className="greet-sub">
          今天 {overview.today} {weekdayLabel(overview.today)}
        </span>
      </h1>
      <div id="stats">
        <button
          className="stat"
          data-target="today"
          type="button"
          onClick={() => actions.onStatClick('today')}
        >
          <span className="stat-num" id="stat-today">
            {overview.counts.today}
          </span>
          <span className="stat-label">今天的事</span>
        </button>
        <button
          className="stat"
          data-target="overdue"
          type="button"
          onClick={() => actions.onStatClick('overdue')}
        >
          <span className="stat-num" id="stat-overdue">
            {overview.counts.overdue}
          </span>
          <span className="stat-label">逾期未处理</span>
        </button>
        <button
          className="stat"
          data-target="todo"
          type="button"
          onClick={() => actions.onStatClick('todo')}
        >
          <span className="stat-num" id="stat-todo">
            {overview.counts.todos}
          </span>
          <span className="stat-label">我的待办</span>
        </button>
        <button
          className="stat"
          data-target="projects"
          type="button"
          onClick={() => actions.onStatClick('projects')}
        >
          <span className="stat-num" id="stat-projects">
            {overview.counts.followed_projects}
          </span>
          <span className="stat-label">我关注的项目</span>
        </button>
      </div>
      <div className="grid3">
        <section
          className={`card block${ui.flashBlock === 'today' ? ' flash' : ''}`}
          id="block-today"
          data-block="today"
        >
          <div className="card-head">
            <h2>今天的事</h2>
          </div>
          <div id="today-list" className="today-list">
            {items.length === 0 ? (
              <div className="empty">
                <div>今天没有日程</div>
                <button
                  className="btn"
                  id="today-add-btn"
                  type="button"
                  onClick={actions.onAddFromEmpty}
                >
                  ＋ 加待办
                </button>
              </div>
            ) : (
              visibleToday.map((item) => (
                <TodayRow
                  key={item.key}
                  item={item}
                  today={overview.today}
                  onOpenProject={actions.onOpenProject}
                  onToggleTodo={actions.onToggleTodo}
                  onEditTodo={actions.onEditTodo}
                  onDeleteTodo={actions.onDeleteTodo}
                  dingMap={dingMap}
                  dingSelected={dingSelected}
                  onToggleDing={actions.onToggleDing}
                  onOpenDing={actions.onOpenDing}
                />
              ))
            )}
          </div>
          <button
            id="today-toggle"
            className={`more-btn${items.length <= 4 ? ' hidden' : ''}`}
            type="button"
            onClick={actions.onToggleTodayExpand}
          >
            {items.length > 4 ? (ui.todayExpanded ? '收起' : `展开全部（${items.length}）`) : ''}
          </button>
          {todayDingKeys.length > 0 && (
            <button
              id="today-ding-batch"
              className="more-btn ding-batch-btn"
              type="button"
              onClick={() => actions.onOpenDingBatch(todayDingKeys)}
            >
              批量叮一下（{todayDingKeys.length}）
            </button>
          )}
        </section>

        <section
          className={`card block${ui.flashBlock === 'overdue' ? ' flash' : ''}`}
          id="block-overdue"
          data-block="overdue"
        >
          <div className="card-head">
            <h2>逾期未处理的事</h2>
          </div>
          <div id="overdue-list" className="today-list">
            {overdueItems.length === 0 ? (
              <div className="empty">没有逾期未处理的事</div>
            ) : (
              visibleOverdue.map((item) => (
                <OverdueRow
                  key={item.key}
                  item={item}
                  onOpenProject={actions.onOpenProject}
                  onToggleTodo={actions.onToggleTodo}
                  dingMap={dingMap}
                  dingSelected={dingSelected}
                  onToggleDing={actions.onToggleDing}
                  onOpenDing={actions.onOpenDing}
                />
              ))
            )}
          </div>
          <button
            id="overdue-toggle"
            className={`more-btn${overdueItems.length <= 4 ? ' hidden' : ''}`}
            type="button"
            onClick={actions.onToggleOverdueExpand}
          >
            {overdueItems.length > 4
              ? ui.overdueExpanded
                ? '收起'
                : `展开全部（${overdueItems.length}）`
              : ''}
          </button>
          {overdueDingKeys.length > 0 && (
            <button
              id="overdue-ding-batch"
              className="more-btn ding-batch-btn"
              type="button"
              onClick={() => actions.onOpenDingBatch(overdueDingKeys)}
            >
              批量叮一下（{overdueDingKeys.length}）
            </button>
          )}
        </section>

        <section
          className={`card block${ui.flashBlock === 'todo' ? ' flash' : ''}`}
          id="block-todo"
          data-block="todo"
        >
          <div className="card-head">
            <h2>我的待办</h2>
          </div>
          <div className="quick-add" aria-busy={ui.quickBusy}>
            <div className="quick-row">
              <Field
                label="标题"
                htmlFor="quick-input"
                required
                error={ui.quick.errors.title}
                errorId="quick-title-err"
              >
                <input
                  id="quick-input"
                  type="text"
                  placeholder="添加待办，按回车创建"
                  autoComplete="off"
                  value={ui.quick.title}
                  disabled={ui.quickBusy}
                  onChange={(e) => actions.onQuickTitleChange(e.target.value)}
                  onBlur={() => actions.onQuickBlur('title')}
                  onKeyDown={(e) => {
                    if (isSubmitEnter(e)) {
                      e.preventDefault();
                      actions.onQuickSubmit();
                    }
                  }}
                />
              </Field>
              <button
                id="opt-toggle"
                type="button"
                aria-expanded={ui.quick.open}
                disabled={ui.quickBusy}
                onClick={actions.onQuickOptionsToggle}
              >
                选项
                {CHEV}
              </button>
              <button
                id="quick-add-btn"
                className="btn btn-primary"
                type="button"
                disabled={ui.quickBusy}
                onClick={actions.onQuickSubmit}
              >
                添加
              </button>
            </div>
            <div id="opt-row" className={ui.quick.open ? 'opt-row' : 'opt-row hidden'}>
              <Field
                label="截止日"
                htmlFor="q-due"
                optional
                error={ui.quick.errors.due}
                errorRenderedByChild
              >
                <DateField
                  id="q-due"
                  value={ui.quick.due}
                  disabled={ui.quickBusy}
                  error={ui.quick.errors.due}
                  onChange={(due) => actions.onQuickFieldChange({ due })}
                  onBlur={() => actions.onQuickBlur('due')}
                />
              </Field>
              <Field
                label="时间"
                htmlFor="q-time"
                optional
                error={ui.quick.errors.time}
                errorId="q-time-err"
              >
                <input
                  type="time"
                  id="q-time"
                  value={ui.quick.time}
                  disabled={ui.quickBusy}
                  onChange={(e) => actions.onQuickFieldChange({ time: e.target.value })}
                  onBlur={() => actions.onQuickBlur('time')}
                />
              </Field>
              <Field label="关联项目" htmlFor="q-project" optional>
                <Select
                  id="q-project"
                  value={ui.quick.pid}
                  disabled={ui.quickBusy}
                  placeholder="不关联"
                  options={[
                    { value: '', label: '不关联' },
                    ...projects.map((p) => ({ value: String(p.id), label: p.name })),
                  ]}
                  onChange={(next) => actions.onQuickProjectChange(next)}
                />
              </Field>
              <Field
                label="节点"
                htmlFor="q-node"
                optional
                className={ui.quick.pid ? undefined : 'hidden'}
              >
                <Select
                  id="q-node"
                  value={ui.quick.nid}
                  disabled={!ui.quick.pid || ui.quickBusy}
                  placeholder="不选择"
                  options={[
                    { value: '', label: '不选择' },
                    ...quickNodes.map((n) => ({ value: String(n.node_no), label: n.name })),
                  ]}
                  onChange={(next) => actions.onQuickFieldChange({ nid: next })}
                />
              </Field>
            </div>
          </div>
          <div id="todo-groups">
            {defs.map(([g, label]) => {
              const list = groups[g];
              if (!list.length) return null;
              return (
                <div className="todo-group" data-group={g} key={g}>
                  <div className={`group-head ${g}`}>
                    {label} <span className="group-count">{list.length}</span>
                  </div>
                  <div className="todo-grid">
                    {list.map((todo) => (
                      <TodoCardView
                        key={todo.id}
                        todo={todo}
                        group={g}
                        onToggle={actions.onToggleTodo}
                        onEdit={actions.onEditTodo}
                        onDelete={actions.onDeleteTodo}
                        onOpenProject={actions.onOpenProject}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
            {groups.done.length > 0 && (
              <div className="todo-group" data-group="done">
                <button
                  className="group-head"
                  type="button"
                  id="done-toggle"
                  aria-expanded={ui.doneOpen}
                  onClick={actions.onToggleDone}
                >
                  {CHEV}已完成 <span className="group-count">{groups.done.length}</span>
                </button>
                {ui.doneOpen && (
                  <div className="todo-grid">
                    {groups.done.map((todo) => (
                      <TodoCardView
                        key={todo.id}
                        todo={todo}
                        group="done"
                        onToggle={actions.onToggleTodo}
                        onEdit={actions.onEditTodo}
                        onDelete={actions.onDeleteTodo}
                        onOpenProject={actions.onOpenProject}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          {todoEmpty && (
            <div id="todo-empty">
              <div>还没有待办</div>
              <div className="empty-sub">在上方输入框回车，就能添加一条</div>
            </div>
          )}
        </section>

        <section
          className={`card block${ui.flashBlock === 'projects' ? ' flash' : ''}`}
          id="block-projects"
          data-block="projects"
        >
          <div className="card-head">
            <h2>我关注的项目</h2>
          </div>
          <div id="proj-grid" className="proj-grid">
            {followed.map((project, i) => (
              <ProjectCardView
                key={project.id}
                project={project}
                today={overview.today}
                hidden={i >= 4 && !ui.projExpanded}
                onOpenProject={(id) => actions.onOpenProject(id)}
                onPin={actions.onPinProject}
                onUnfollow={actions.onUnfollowProject}
              />
            ))}
          </div>
          <button
            id="proj-toggle"
            className={`more-btn${followed.length <= 4 ? ' hidden' : ''}`}
            type="button"
            onClick={actions.onProjectExpandToggle}
          >
            {followed.length > 4
              ? ui.projExpanded
                ? '收起'
                : `展开更多（${followed.length - 4}）`
              : ''}
          </button>
          <div id="proj-empty" className={`empty${followed.length ? ' hidden' : ''}`}>
            <div>还没有关注的项目</div>
            <button
              id="go-projects"
              className="btn"
              type="button"
              onClick={() => actions.onNavigate('list')}
            >
              去项目总表
            </button>
          </div>
        </section>
      </div>

      {ui.editing && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) actions.onModalBackdrop();
          }}
        >
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="编辑待办"
            aria-busy={ui.editBusy}
            ref={dialogRef}
            onKeyDown={handleDialogKeyDown}
          >
            <h3>编辑待办</h3>
            <Field
              label="标题"
              htmlFor="edit-title"
              required
              error={ui.editing.errors.title}
              errorId="edit-title-err"
            >
              <input
                id="edit-title"
                type="text"
                value={ui.editing.title}
                disabled={ui.editBusy}
                onChange={(e) => actions.onEditTitleChange(e.target.value)}
                onBlur={() => actions.onEditBlur('title')}
              />
            </Field>
            <div className="modal-fields">
              <Field
                label="截止日"
                htmlFor="edit-due"
                optional
                error={ui.editing.errors.due}
                errorRenderedByChild
              >
                <DateField
                  id="edit-due"
                  value={ui.editing.due}
                  disabled={ui.editBusy}
                  error={ui.editing.errors.due}
                  onChange={(due) => actions.onEditFieldChange({ due })}
                  onBlur={() => actions.onEditBlur('due')}
                />
              </Field>
              <Field
                label="时间"
                htmlFor="edit-time"
                optional
                error={ui.editing.errors.time}
                errorId="edit-time-err"
              >
                <input
                  type="time"
                  id="edit-time"
                  value={ui.editing.time}
                  disabled={ui.editBusy}
                  onChange={(e) => actions.onEditFieldChange({ time: e.target.value })}
                  onBlur={() => actions.onEditBlur('time')}
                />
              </Field>
              <Field label="关联项目" htmlFor="edit-project" optional>
                <Select
                  id="edit-project"
                  value={ui.editing.pid}
                  disabled={ui.editBusy}
                  placeholder="不关联"
                  options={[
                    { value: '', label: '不关联' },
                    ...projects.map((p) => ({ value: String(p.id), label: p.name })),
                  ]}
                  onChange={(next) => actions.onEditProjectChange(next)}
                />
              </Field>
              <Field
                label="节点"
                htmlFor="edit-node"
                optional
                className={ui.editing.pid ? undefined : 'hidden'}
              >
                <Select
                  id="edit-node"
                  value={ui.editing.nid}
                  disabled={!ui.editing.pid || ui.editBusy}
                  placeholder="不选择"
                  options={[
                    { value: '', label: '不选择' },
                    ...editNodes.map((n) => ({ value: String(n.node_no), label: n.name })),
                  ]}
                  onChange={(next) => actions.onEditFieldChange({ nid: next })}
                />
              </Field>
            </div>
            <div className="modal-foot">
              <button
                className="btn modal-cancel"
                type="button"
                disabled={ui.editBusy}
                onClick={actions.onEditCancel}
              >
                取消
              </button>
              <button
                className="btn btn-primary"
                id="edit-save"
                type="button"
                disabled={ui.editBusy}
                onClick={actions.onEditSave}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {ui.deleting && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) actions.onModalBackdrop();
          }}
        >
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="删除待办"
            aria-busy={ui.deleteBusy}
            ref={dialogRef}
            onKeyDown={handleDialogKeyDown}
          >
            <h3>删除这条待办？</h3>
            <div className="modal-body">删除后不可恢复。</div>
            <div className="modal-foot">
              <button
                className="btn modal-cancel"
                type="button"
                disabled={ui.deleteBusy}
                onClick={actions.onDeleteCancel}
              >
                取消
              </button>
              <button
                className="btn btn-danger modal-danger"
                id="del-confirm"
                type="button"
                disabled={ui.deleteBusy}
                onClick={actions.onDeleteConfirm}
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}

      {dingDialog}

      {ui.toast && (
        <div id="toast" className="toast" role="status" aria-live="polite">
          {ui.toast}
        </div>
      )}
    </div>
  );
}

export default function WorkbenchPage({
  user,
  onOpenProject,
  onNavigate,
  onToggleFollow,
}: WorkbenchPageProps) {
  const [overview, setOverview] = useState<WorkbenchOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [nodesByProject, setNodesByProject] = useState<WorkbenchNodeMap>({});
  const [ui, setUi] = useState<WorkbenchUiState>(() => initialWorkbenchUi());
  const [dingMap, setDingMap] = useState<DingMap>({});
  const [dingSelected, setDingSelected] = useState<string[]>([]);
  const [dingSingle, setDingSingle] = useState<DingPreviewItem | null>(null);
  const [dingBatch, setDingBatch] = useState<DingPreviewItem[] | null>(null);
  const [dingTick, setDingTick] = useState(0);
  const [toast, setToast] = useState<{ text: string; seq: number } | null>(null);
  const toastSeq = useRef(0);
  const flashTimer = useRef<number | null>(null);
  const quickBusyRef = useRef(false);
  const editBusyRef = useRef(false);
  const deleteBusyRef = useRef(false);
  const pendingProjectsRef = useRef<Set<number>>(new Set());

  const loadOverview = useCallback(async () => {
    try {
      const data = await getWorkbench();
      setOverview(data);
      setError(null);
    } catch (err) {
      setError(apiErrorMessage(err, '工作台加载失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
    let cancelled = false;
    listProjects({})
      .then((res) => {
        if (!cancelled) setProjects(res.items);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    };
  }, [loadOverview]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!overview) return;
    const seen = new Set<string>();
    const refs: { project_id: number; node_no: number }[] = [];
    for (const item of [...overview.today_items, ...overview.overdue_items]) {
      if (item.kind !== 'node') continue;
      const key = `${item.project_id}:${item.node_no}`;
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push({ project_id: item.project_id, node_no: item.node_no });
    }
    if (refs.length === 0) {
      setDingMap({});
      return;
    }
    let cancelled = false;
    const chunks: typeof refs[] = [];
    for (let i = 0; i < refs.length; i += 100) chunks.push(refs.slice(i, i + 100));
    // 失败分片跳过（对应入口隐藏），已成功分片结果保留
    Promise.all(chunks.map((chunk) => previewDing(chunk).catch(() => null))).then(
      (responses) => {
        if (cancelled) return;
        const next: DingMap = {};
        for (const res of responses) {
          if (!res) continue;
          for (const item of res.items) {
            next[`${item.project_id}:${item.node_no}`] = item;
          }
        }
        setDingMap(next);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [overview, dingTick]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editBusyRef.current || deleteBusyRef.current) return;
      setUi((prev) =>
        prev.editing || prev.deleting ? { ...prev, editing: null, deleting: null } : prev,
      );
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  function showToast(text: string) {
    toastSeq.current += 1;
    setToast({ text, seq: toastSeq.current });
  }

  function handleToggleDing(key: string) {
    setDingSelected((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  }

  function handleOpenDing(item: DingPreviewItem) {
    if (item.deliverable === 'blocked' || !item.allowed) {
      showToast(item.blocked_message ?? '该节点负责人未关联可用账号，无法叮一下');
      return;
    }
    if (item.cooldown_minutes > 0) {
      showToast(cooldownTip(item.cooldown_minutes));
      return;
    }
    setDingSingle(item);
  }

  function handleOpenDingBatch(keys: string[]) {
    if (keys.length > 20) {
      showToast('单次最多叮 20 条，请减少勾选后重试');
      return;
    }
    const items = keys
      .map((key) => dingMap[key])
      .filter(Boolean) as DingPreviewItem[];
    if (items.length === 0) return;
    setDingBatch(items);
  }

  async function refresh() {
    const data = await getWorkbench();
    setOverview(data);
    setError(null);
  }

  function loadNodes(pid: string) {
    const id = Number(pid);
    if (!pid || !Number.isFinite(id)) return;
    getProject(id)
      .then((detail) => {
        setNodesByProject((prev) => ({ ...prev, [id]: detail.nodes }));
      })
      .catch(() => {});
  }

  function scrollToBlock(target: WorkbenchBlockKey) {
    const block = document.getElementById(`block-${target}`);
    if (!block) return;
    const reduce =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    block.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  function handleStatClick(target: WorkbenchBlockKey) {
    setUi((prev) => ({ ...prev, flashBlock: target }));
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => {
      setUi((prev) => ({ ...prev, flashBlock: null }));
      flashTimer.current = null;
    }, 1200);
    scrollToBlock(target);
  }

  function handleAddFromEmpty() {
    setUi((prev) => ({
      ...prev,
      quick: { ...prev.quick, open: true, errors: {} },
    }));
    scrollToBlock('todo');
    const input = document.getElementById('quick-input') as HTMLInputElement | null;
    input?.focus();
  }

  function handleQuickTitleChange(title: string) {
    setUi((prev) => ({
      ...prev,
      quick: {
        ...prev.quick,
        title,
        errors: clearFieldErrors(prev.quick.errors, ['title']),
      },
    }));
  }

  function handleQuickFieldChange(patch: Partial<Pick<QuickState, 'due' | 'time' | 'nid'>>) {
    setUi((prev) => {
      const clear: TodoFieldKey[] = [];
      if ('due' in patch) clear.push('due', 'time');
      if ('time' in patch) clear.push('time');
      return {
        ...prev,
        quick: {
          ...prev.quick,
          ...patch,
          errors: clearFieldErrors(prev.quick.errors, clear),
        },
      };
    });
  }

  function handleQuickProjectChange(pid: string) {
    setUi((prev) => ({ ...prev, quick: { ...prev.quick, pid, nid: '' } }));
    if (pid) loadNodes(pid);
  }

  function handleQuickOptionsToggle() {
    setUi((prev) => ({ ...prev, quick: { ...prev.quick, open: !prev.quick.open } }));
  }

  function handleQuickBlur(field: TodoFieldKey) {
    setUi((prev) => {
      const errors = { ...prev.quick.errors };
      const fields: TodoFieldKey[] = field === 'due' ? ['due', 'time'] : [field];
      for (const key of fields) {
        const message = todoFieldError(key, prev.quick);
        if (message) errors[key] = message;
        else delete errors[key];
      }
      return { ...prev, quick: { ...prev.quick, errors } };
    });
  }

  async function handleQuickSubmit() {
    if (quickBusyRef.current) return;
    const quick = ui.quick;
    const errors = validateTodoFields(quick);
    const first = firstErrorKey(
      errors as Record<string, string>,
      TODO_FIELD_ORDER,
    ) as TodoFieldKey | null;
    if (first) {
      const openOptions = Boolean(errors.due || errors.time);
      setUi((prev) => ({
        ...prev,
        quick: {
          ...prev.quick,
          open: prev.quick.open || openOptions,
          errors,
        },
      }));
      focusFieldById(TODO_FIELD_IDS[first].quick);
      return;
    }
    const title = quick.title.trim();
    const due = quick.due.trim() || null;
    quickBusyRef.current = true;
    setUi((prev) => ({ ...prev, quickBusy: true }));
    try {
      await createTodo({
        title,
        due_date: due,
        due_time: quick.time || null,
        project_id: quick.pid ? Number(quick.pid) : null,
        node_no: quick.pid && quick.nid ? Number(quick.nid) : null,
      });
      setUi((prev) => ({ ...prev, quick: initialQuick(), quickBusy: false }));
      await refresh();
      showToast(due === overview?.today ? '已加入今天的事' : '已添加');
    } catch (err) {
      setUi((prev) => ({ ...prev, quickBusy: false }));
      showToast(apiErrorMessage(err, '添加失败'));
    } finally {
      quickBusyRef.current = false;
      setUi((prev) => (prev.quickBusy ? { ...prev, quickBusy: false } : prev));
    }
  }

  async function handleToggleTodo(todoId: number, completed: boolean) {
    try {
      await updateTodo(todoId, { completed });
      await refresh();
    } catch (err) {
      showToast(apiErrorMessage(err, '操作失败'));
    }
  }

  function handleEditTodo(todo: TodoEditPayload) {
    if (editBusyRef.current) return;
    setUi((prev) => ({
      ...prev,
      editing: {
        todo,
        title: todo.title,
        due: todo.due_date || '',
        time: todo.due_time || '',
        pid: todo.project_id !== null ? String(todo.project_id) : '',
        nid: todo.node_no !== null ? String(todo.node_no) : '',
        errors: {},
      },
    }));
    if (todo.project_id !== null) loadNodes(String(todo.project_id));
  }

  function handleEditTitleChange(title: string) {
    setUi((prev) =>
      prev.editing
        ? {
            ...prev,
            editing: {
              ...prev.editing,
              title,
              errors: clearFieldErrors(prev.editing.errors, ['title']),
            },
          }
        : prev,
    );
  }

  function handleEditFieldChange(patch: Partial<Pick<EditTodoState, 'due' | 'time' | 'nid'>>) {
    setUi((prev) => {
      if (!prev.editing) return prev;
      const clear: TodoFieldKey[] = [];
      if ('due' in patch) clear.push('due', 'time');
      if ('time' in patch) clear.push('time');
      return {
        ...prev,
        editing: {
          ...prev.editing,
          ...patch,
          errors: clearFieldErrors(prev.editing.errors, clear),
        },
      };
    });
  }

  function handleEditProjectChange(pid: string) {
    setUi((prev) =>
      prev.editing ? { ...prev, editing: { ...prev.editing, pid, nid: '' } } : prev,
    );
    if (pid) loadNodes(pid);
  }

  function handleEditBlur(field: TodoFieldKey) {
    setUi((prev) => {
      if (!prev.editing) return prev;
      const errors = { ...prev.editing.errors };
      const fields: TodoFieldKey[] = field === 'due' ? ['due', 'time'] : [field];
      for (const key of fields) {
        const message = todoFieldError(key, prev.editing);
        if (message) errors[key] = message;
        else delete errors[key];
      }
      return { ...prev, editing: { ...prev.editing, errors } };
    });
  }

  function closeModals() {
    if (editBusyRef.current || deleteBusyRef.current) return;
    setUi((prev) => ({ ...prev, editing: null, deleting: null }));
  }

  async function handleEditSave() {
    if (editBusyRef.current) return;
    const editing = ui.editing;
    if (!editing) return;
    const errors = validateTodoFields(editing);
    const first = firstErrorKey(
      errors as Record<string, string>,
      TODO_FIELD_ORDER,
    ) as TodoFieldKey | null;
    if (first) {
      setUi((prev) =>
        prev.editing ? { ...prev, editing: { ...prev.editing, errors } } : prev,
      );
      focusFieldById(TODO_FIELD_IDS[first].edit);
      return;
    }
    const title = editing.title.trim();
    const due = editing.due.trim() || null;
    editBusyRef.current = true;
    setUi((prev) => ({ ...prev, editBusy: true }));
    try {
      await updateTodo(editing.todo.id, {
        title,
        due_date: due,
        due_time: editing.time || null,
        project_id: editing.pid ? Number(editing.pid) : null,
        node_no: editing.pid && editing.nid ? Number(editing.nid) : null,
      });
      setUi((prev) => ({ ...prev, editing: null, editBusy: false }));
      await refresh();
      focusQuickIfLost();
      showToast(
        due === overview?.today && editing.todo.due_date !== overview?.today
          ? '已加入今天的事'
          : '已保存',
      );
    } catch (err) {
      setUi((prev) => ({ ...prev, editBusy: false }));
      showToast(apiErrorMessage(err, '保存失败'));
    } finally {
      editBusyRef.current = false;
      setUi((prev) => (prev.editBusy ? { ...prev, editBusy: false } : prev));
    }
  }

  function handleDeleteTodo(todo: TodoEditPayload) {
    if (deleteBusyRef.current) return;
    setUi((prev) => ({ ...prev, deleting: todo, deleteBusy: false }));
  }

  async function handleDeleteConfirm() {
    if (deleteBusyRef.current) return;
    const deleting = ui.deleting;
    if (!deleting) return;
    deleteBusyRef.current = true;
    setUi((prev) => ({ ...prev, deleteBusy: true }));
    try {
      await deleteTodo(deleting.id);
      setUi((prev) => ({ ...prev, deleting: null, deleteBusy: false }));
      await refresh();
      focusQuickIfLost();
      showToast('已删除');
    } catch (err) {
      setUi((prev) => ({ ...prev, deleteBusy: false }));
      showToast(apiErrorMessage(err, '删除失败'));
    } finally {
      deleteBusyRef.current = false;
      setUi((prev) => (prev.deleteBusy ? { ...prev, deleteBusy: false } : prev));
    }
  }

  async function handlePinProject(projectId: number, pinned: boolean) {
    const pending = pendingProjectsRef.current;
    if (pending.has(projectId)) return;
    pending.add(projectId);
    try {
      await pinFollow(projectId, pinned);
      await refresh();
    } catch (err) {
      showToast(apiErrorMessage(err, '操作失败'));
    } finally {
      pending.delete(projectId);
    }
  }

  async function handleUnfollowProject(projectId: number) {
    const pending = pendingProjectsRef.current;
    if (pending.has(projectId)) return;
    pending.add(projectId);
    try {
      if (onToggleFollow) await onToggleFollow(projectId, false);
      else await unfollowProject(projectId);
      await refresh();
      showToast('已取消关注');
    } catch (err) {
      showToast(apiErrorMessage(err, '操作失败'));
    } finally {
      pending.delete(projectId);
    }
  }

  const actions: WorkbenchActions = {
    onOpenProject: (projectId, nodeNo) => onOpenProject(projectId, nodeNo),
    onNavigate,
    onStatClick: handleStatClick,
    onToggleTodayExpand: () =>
      setUi((prev) => ({ ...prev, todayExpanded: !prev.todayExpanded })),
    onToggleOverdueExpand: () =>
      setUi((prev) => ({ ...prev, overdueExpanded: !prev.overdueExpanded })),
    onAddFromEmpty: handleAddFromEmpty,
    onToggleTodo: handleToggleTodo,
    onQuickTitleChange: handleQuickTitleChange,
    onQuickFieldChange: handleQuickFieldChange,
    onQuickProjectChange: handleQuickProjectChange,
    onQuickOptionsToggle: handleQuickOptionsToggle,
    onQuickBlur: handleQuickBlur,
    onQuickSubmit: handleQuickSubmit,
    onToggleDone: () => setUi((prev) => ({ ...prev, doneOpen: !prev.doneOpen })),
    onEditTodo: handleEditTodo,
    onDeleteTodo: handleDeleteTodo,
    onProjectExpandToggle: () =>
      setUi((prev) => ({ ...prev, projExpanded: !prev.projExpanded })),
    onPinProject: handlePinProject,
    onUnfollowProject: handleUnfollowProject,
    onEditTitleChange: handleEditTitleChange,
    onEditFieldChange: handleEditFieldChange,
    onEditProjectChange: handleEditProjectChange,
    onEditBlur: handleEditBlur,
    onEditSave: handleEditSave,
    onEditCancel: closeModals,
    onDeleteConfirm: handleDeleteConfirm,
    onDeleteCancel: closeModals,
    onModalBackdrop: closeModals,
    onToggleDing: handleToggleDing,
    onOpenDing: handleOpenDing,
    onOpenDingBatch: handleOpenDingBatch,
  };

  if (loading && !overview) {
    return (
      <div className="workbench-page">
        <div className="state-box" role="status">
          <p className="loading-text">工作台加载中…</p>
          <div className="skel-row" />
          <div className="skel-row" />
          <div className="skel-row" />
        </div>
      </div>
    );
  }
  if (error && !overview) {
    return (
      <div className="workbench-page">
        <div className="state-box err" role="alert">
          <p className="state-title">{error}</p>
          <button
            className="btn"
            type="button"
            onClick={() => {
              setLoading(true);
              void loadOverview();
            }}
          >
            重试
          </button>
        </div>
      </div>
    );
  }
  if (!overview) return null;
  const dingDialog = dingSingle ? (
    <DingDialog
      mode="single"
      key={`${dingSingle.project_id}:${dingSingle.node_no}`}
      item={dingSingle}
      onClose={() => setDingSingle(null)}
      onSent={(message) => {
        setDingSingle(null);
        if (message) showToast(message);
        setDingTick((n) => n + 1);
      }}
    />
  ) : dingBatch ? (
    <DingDialog
      mode="batch"
      items={dingBatch}
      onClose={() => {
        setDingBatch(null);
        setDingSelected([]);
        setDingTick((n) => n + 1);
      }}
      onDone={() => setDingTick((n) => n + 1)}
    />
  ) : null;
  return (
    <WorkbenchView
      user={user}
      overview={overview}
      hour={new Date().getHours()}
      projects={projects}
      nodesByProject={nodesByProject}
      ui={{ ...ui, toast: toast?.text ?? null }}
      actions={actions}
      dingMap={dingMap}
      dingSelected={dingSelected}
      dingDialog={dingDialog}
    />
  );
}
