import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AuthUser,
  DingPreviewItem,
  FollowedProject,
  ProjectRow,
  TodoPayload,
  WorkbenchOverdueItem,
  WorkbenchOverview,
  WorkbenchTodayItem,
} from '../api/types';
import WorkbenchPage, {
  ProjectCardView,
  TodoCardView,
  WorkbenchView,
  type WorkbenchViewProps,
  addDays,
  dueHint,
  greetFor,
  groupTodos,
  initialWorkbenchUi,
  isSubmitEnter,
  todoDateTag,
  todoFieldError,
  validateTodoFields,
  weekdayLabel,
} from './WorkbenchPage';

const user: AuthUser = {
  id: 1,
  username: 'u1',
  display_name: '张三',
  job_role: '产品经理',
  role: 'member',
  must_change_password: false,
  onboarding_completed: true,
};

const TODAY = '2026-12-21';

function makeTodo(over: Partial<TodoPayload>): TodoPayload {
  return {
    id: 1,
    title: '待办',
    due_date: null,
    due_time: null,
    project_id: null,
    project_no: null,
    project_name: null,
    project_model: null,
    node_no: null,
    node_name: null,
    completed: false,
    completed_at: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...over,
  } as TodoPayload;
}

function makeProject(over: Partial<FollowedProject>): FollowedProject {
  return {
    id: 1,
    project_no: 'P-001',
    name: '项目一',
    model: '标准',
    status: '进行中',
    owner: '李四',
    owner_role: '产品经理',
    owner_account_id: null,
    plan_start_date: '2026-12-01',
    plan_finish_date: '2026-12-25',
    actual_finish_date: null,
    risk_note: null,
    next_follow_up: null,
    current_stage: '需求',
    progress_pct: 40,
    lagging_nodes: 0,
    phase_progress: {} as ProjectRow['phase_progress'],
    node_count: 2,
    is_lagging: false,
    is_overdue: false,
    is_due_soon: false,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    pinned: false,
    ...over,
  } as FollowedProject;
}

function overview(over: Partial<WorkbenchOverview> = {}): WorkbenchOverview {
  return {
    today: TODAY,
    counts: { today: 0, overdue: 0, todos: 0, followed_projects: 0 },
    today_items: [],
    overdue_items: [],
    todos: [],
    followed_projects: [],
    ...over,
  };
}

function renderView(ov: WorkbenchOverview, hour = 9, ui = initialWorkbenchUi(), projects: ProjectRow[] = []) {
  return renderToStaticMarkup(
    <WorkbenchView user={user} overview={ov} hour={hour} ui={ui} projects={projects} />,
  );
}

type HookSlot = StateSlot | RefSlot | CallbackSlot | EffectSlot;
type StateSlot = { kind: 'state'; value: unknown; setter?: (next: unknown) => void };
type RefSlot = { kind: 'ref'; ref: { current: unknown } };
type CallbackSlot = { kind: 'callback'; value: (...args: unknown[]) => unknown; deps: unknown[] | undefined };
type EffectSlot = {
  kind: 'effect';
  deps: unknown[] | undefined;
  create: () => unknown;
  cleanup: (() => void) | undefined;
};

type El = { type?: unknown; props?: Record<string, any> };

const hosts: Array<{ unmount: () => void }> = [];

afterEach(() => {
  hosts.splice(0).forEach((host) => host.unmount());
  vi.unstubAllGlobals();
});

function createHookHost() {
  const internals = (
    React as unknown as {
      __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED: {
        ReactCurrentDispatcher: { current: unknown };
      };
    }
  ).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
  const previous = internals.ReactCurrentDispatcher.current;
  const slots: Array<HookSlot | undefined> = [];
  let index = 0;
  let pendingEffects: EffectSlot[] = [];

  const sameDeps = (a?: unknown[], b?: unknown[]) =>
    a !== undefined &&
    b !== undefined &&
    a.length === b.length &&
    a.every((value, i) => Object.is(value, b[i]));

  const dispatcher = {
    useState(initial: unknown) {
      const i = index++;
      const current = slots[i];
      let slot: StateSlot;
      if (current && current.kind === 'state') {
        slot = current;
      } else {
        const value =
          typeof initial === 'function' ? (initial as () => unknown)() : initial;
        slot = { kind: 'state', value };
        slots[i] = slot;
      }
      if (!slot.setter) {
        slot.setter = (next: unknown) => {
          slot.value =
            typeof next === 'function'
              ? (next as (prev: unknown) => unknown)(slot.value)
              : next;
        };
      }
      return [slot.value, slot.setter];
    },
    useRef(initial: unknown) {
      const i = index++;
      const current = slots[i];
      if (current && current.kind === 'ref') return current.ref;
      const slot: RefSlot = { kind: 'ref', ref: { current: initial } };
      slots[i] = slot;
      return slot.ref;
    },
    useCallback(fn: (...args: unknown[]) => unknown, deps?: unknown[]) {
      const i = index++;
      const current = slots[i];
      if (current && current.kind === 'callback' && sameDeps(current.deps, deps)) {
        return current.value;
      }
      const slot: CallbackSlot = { kind: 'callback', value: fn, deps };
      slots[i] = slot;
      return fn;
    },
    useEffect(create: () => unknown, deps?: unknown[]) {
      const i = index++;
      const current = slots[i];
      if (current && current.kind === 'effect' && sameDeps(current.deps, deps)) {
        return;
      }
      const slot: EffectSlot = {
        kind: 'effect',
        deps,
        create,
        cleanup: current?.kind === 'effect' ? current.cleanup : undefined,
      };
      slots[i] = slot;
      pendingEffects.push(slot);
    },
  };

  function invoke(component: (props: any) => unknown, props: any, runEffects: boolean) {
    internals.ReactCurrentDispatcher.current = dispatcher;
    index = 0;
    pendingEffects = [];
    try {
      const output = component(props);
      if (runEffects) {
        for (const slot of pendingEffects) {
          slot.cleanup?.();
          const cleanup = slot.create();
          slot.cleanup = typeof cleanup === 'function' ? (cleanup as () => void) : undefined;
        }
      }
      return output;
    } finally {
      pendingEffects = [];
      internals.ReactCurrentDispatcher.current = previous;
    }
  }

  function unmount() {
    for (const slot of slots) {
      if (slot?.kind === 'effect') {
        slot.cleanup?.();
        slot.cleanup = undefined;
      }
    }
  }

  return { invoke, unmount };
}

function collectEls(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) {
    node.forEach((child) => collectEls(child, out));
    return out;
  }
  if (node && typeof node === 'object' && 'props' in (node as El)) {
    const el = node as El;
    out.push(el);
    collectEls(el.props?.children, out);
  }
  return out;
}

function textOfEl(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOfEl).join('');
  if (node && typeof node === 'object' && 'props' in (node as El)) {
    return textOfEl((node as El).props?.children);
  }
  return '';
}

function findButton(root: unknown, test: (el: El) => boolean): El {
  const found = collectEls(root).find((el) => el.type === 'button' && test(el));
  expect(found, 'missing button').toBeTruthy();
  return found!;
}

function jsonResponse(body: unknown) {
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
}

function stubBrowserEnv() {
  vi.stubGlobal('document', {
    activeElement: null,
    body: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getElementById: vi.fn(() => null),
  });
  vi.stubGlobal('window', {
    setTimeout: vi.fn(() => 1),
    clearTimeout: vi.fn(),
    matchMedia: vi.fn(() => ({ matches: false })),
  });
}

async function flushPromises() {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function mountWorkbench() {
  stubBrowserEnv();
  const onOpenProject = vi.fn();
  const onNavigate = vi.fn();
  const host = createHookHost();
  hosts.push(host);
  const props = { user, onOpenProject, onNavigate };
  const render = () => {
    const output = host.invoke(
      WorkbenchPage as unknown as (props: any) => unknown,
      props,
      true,
    ) as El;
    return output?.type === WorkbenchView ? (output.props as Record<string, any>) : null;
  };
  return { render, onOpenProject, onNavigate };
}

function viewTree(viewProps: Record<string, any>) {
  const host = createHookHost();
  hosts.push(host);
  return host.invoke(
    WorkbenchView as unknown as (props: any) => unknown,
    viewProps,
    false,
  );
}

function markupOf(viewProps: Record<string, any>) {
  return renderToStaticMarkup(<WorkbenchView {...(viewProps as WorkbenchViewProps)} />);
}

function todayRowTree(viewProps: Record<string, any>, todoId: number) {
  const tree = viewTree(viewProps);
  const rowEl = collectEls(tree).find(
    (el) => el.props?.item?.kind === 'todo' && el.props.item.todo_id === todoId,
  );
  expect(rowEl, `missing today todo row ${todoId}`).toBeTruthy();
  return (rowEl!.type as (props: Record<string, any>) => unknown)(rowEl!.props!);
}

function overdueRowTree(viewProps: Record<string, any>, key: string) {
  const tree = viewTree(viewProps);
  const rowEl = collectEls(tree).find((el) => el.props?.item?.key === key);
  expect(rowEl, `missing overdue row ${key}`).toBeTruthy();
  return (rowEl!.type as (props: Record<string, any>) => unknown)(rowEl!.props!);
}

function clickEl(el: El) {
  const stopPropagation = vi.fn();
  const result = el.props?.onClick?.({
    stopPropagation,
    target: { closest: () => null },
  });
  return { stopPropagation, result };
}

describe('WorkbenchPage helpers', () => {
  it('greets by three periods', () => {
    expect(greetFor(8)).toBe('早上好');
    expect(greetFor(14)).toBe('下午好');
    expect(greetFor(20)).toBe('晚上好');
  });

  it('renders greeting with display name and weekday', () => {
    const html = renderView(overview(), 9);
    expect(html).toContain('早上好，张三');
    expect(html).toContain('今天 2026-12-21 周一');
    expect(weekdayLabel(TODAY)).toBe('周一');
    expect(renderView(overview(), 14)).toContain('下午好，张三');
    expect(renderView(overview(), 20)).toContain('晚上好，张三');
  });

  it('renders four stat numbers', () => {
    const html = renderView(
      overview({ counts: { today: 7, overdue: 2, todos: 3, followed_projects: 5 } }),
    );
    expect(html).toContain('id="stat-today">7<');
    expect(html).toContain('id="stat-overdue">2<');
    expect(html).toContain('id="stat-todo">3<');
    expect(html).toContain('id="stat-projects">5<');
    expect(html).toContain('今天的事');
    expect(html).toContain('逾期未处理');
    expect(html).toContain('我的待办');
    expect(html).toContain('我关注的项目');
  });

  it('groups todos by rules and skips due-today unfinished', () => {
    const todos = [
      makeTodo({ id: 1, title: '逾期', due_date: addDays(TODAY, -1) }),
      makeTodo({ id: 2, title: '本周边界', due_date: addDays(TODAY, 7) }),
      makeTodo({ id: 3, title: '以后', due_date: addDays(TODAY, 8) }),
      makeTodo({ id: 4, title: '无截止', due_date: null }),
      makeTodo({ id: 5, title: '今天未完成', due_date: TODAY }),
      makeTodo({ id: 6, title: '已完成', due_date: TODAY, completed: true, completed_at: '2026-12-21T01:00:00Z' }),
    ];
    const groups = groupTodos(todos, TODAY);
    expect(groups.overdue.map((t) => t.title)).toEqual(['逾期']);
    expect(groups.week.map((t) => t.title)).toEqual(['本周边界']);
    expect(groups.later.map((t) => t.title)).toEqual(['以后']);
    expect(groups.nodue.map((t) => t.title)).toEqual(['无截止']);
    expect(groups.done.map((t) => t.title)).toEqual(['已完成']);
    expect(addDays(TODAY, 7)).toBe('2026-12-28');
    expect(addDays(TODAY, 8)).toBe('2026-12-29');
  });

  it('formats todo date tags', () => {
    expect(todoDateTag({ due_date: '2026-12-22', due_time: '10:00' }, 'week')).toEqual({
      text: '12-22 10:00',
      cls: 'week',
    });
    expect(todoDateTag({ due_date: '2026-12-20', due_time: null }, 'overdue')).toEqual({
      text: '12-20',
      cls: 'overdue',
    });
    expect(todoDateTag({ due_date: null, due_time: '14:00' }, 'nodue')).toBeNull();
    const html = renderToStaticMarkup(
      <TodoCardView todo={makeTodo({ due_date: null, due_time: null })} group="nodue" />,
    );
    expect(html).toContain('无截止日');
    const withTime = renderToStaticMarkup(
      <TodoCardView
        todo={makeTodo({ due_date: '2026-12-22', due_time: '14:00' })}
        group="week"
      />,
    );
    expect(withTime).toContain('12-22 14:00');
  });

  it('ignores IME composing Enter for quick add', () => {
    expect(isSubmitEnter({ key: 'Enter', keyCode: 13 })).toBe(true);
    expect(isSubmitEnter({ key: 'Enter', nativeEvent: { isComposing: false, keyCode: 13 } })).toBe(
      true,
    );
    expect(isSubmitEnter({ key: 'Enter', nativeEvent: { isComposing: true, keyCode: 13 } })).toBe(
      false,
    );
    expect(isSubmitEnter({ key: 'Enter', keyCode: 229 })).toBe(false);
    expect(isSubmitEnter({ key: 'Enter', nativeEvent: { keyCode: 229 } })).toBe(false);
    expect(isSubmitEnter({ key: 'a', keyCode: 65 })).toBe(false);
  });

  it('validates todo fields per form standard', () => {
    expect(validateTodoFields({ title: '   ', due: '', time: '' })).toEqual({
      title: '标题不能为空，请填写标题（当前为空）',
    });
    expect(todoFieldError('due', { title: '待办', due: '2026-13-40', time: '' })).toContain(
      '日期格式应为 YYYY-MM-DD',
    );
    expect(todoFieldError('due', { title: '待办', due: '2026-13-40', time: '' })).toContain(
      '2026-13-40',
    );
    expect(validateTodoFields({ title: '待办', due: '', time: '09:00' })).toEqual({
      time: '请先选择截止日',
    });
    expect(validateTodoFields({ title: '待办', due: '2026-12-22', time: '09:00' })).toEqual({});
    expect(validateTodoFields({ title: '待办', due: '', time: '' })).toEqual({});
  });

  it('computes project due hint in four states', () => {
    expect(dueHint({ status: '已完成', plan_finish_date: '2026-12-10' }, TODAY)).toEqual({
      text: '已完成 12-10',
      cls: 'done',
    });
    expect(dueHint({ status: '进行中', plan_finish_date: '2026-12-25' }, TODAY)).toEqual({
      text: '距到期 4 天',
      cls: '',
    });
    expect(dueHint({ status: '进行中', plan_finish_date: TODAY }, TODAY)).toEqual({
      text: '今天到期',
      cls: 'today',
    });
    expect(dueHint({ status: '进行中', plan_finish_date: '2026-12-19' }, TODAY)).toEqual({
      text: '逾期 2 天',
      cls: 'overdue',
    });
    expect(dueHint({ status: '已完成', plan_finish_date: null }, TODAY).text).toBe('已完成');
    expect(dueHint({ status: '进行中', plan_finish_date: null }, TODAY).text).toBe('无到期日');
  });
});

describe('WorkbenchPage view', () => {
  it('renders today empty state with add button', () => {
    const html = renderView(overview());
    expect(html).toContain('今天没有日程');
    expect(html).toContain('＋ 加待办');
  });

  it('shows default 4 today items and expands all', () => {
    const items: WorkbenchTodayItem[] = Array.from({ length: 6 }, (_, i) => ({
      kind: 'project_follow',
      key: `k${i}`,
      project_id: i + 1,
      project_no: `P-${i}`,
      project_name: `项目${i}`,
      project_model: '标准',
      next_follow_up: TODAY,
      plan_finish_date: null,
    })) as WorkbenchTodayItem[];
    const collapsed = renderView(overview({ today_items: items }));
    expect(collapsed).toContain('跟进 项目3');
    expect(collapsed).not.toContain('跟进 项目4');
    expect(collapsed).toContain('展开全部（6）');
    const expanded = renderView(
      overview({ today_items: items }),
      9,
      { ...initialWorkbenchUi(), todayExpanded: true },
    );
    expect(expanded).toContain('跟进 项目5');
    expect(expanded).toContain('收起');
  });

  it('renders today rows for todo, follow and node kinds', () => {
    const items: WorkbenchTodayItem[] = [
      {
        kind: 'todo',
        key: 'a',
        todo_id: 1,
        time: '09:30',
        title: '待办丁',
        project_id: null,
        project_no: null,
        project_name: null,
        project_model: null,
        node_no: null,
        node_name: null,
        completed: false,
      },
      {
        kind: 'todo',
        key: 'b',
        todo_id: 2,
        time: null,
        title: '待办戊',
        project_id: null,
        project_no: null,
        project_name: null,
        project_model: null,
        node_no: null,
        node_name: null,
        completed: false,
      },
      {
        kind: 'project_follow',
        key: 'c',
        project_id: 2,
        project_no: 'P-2',
        project_name: '项目甲',
        project_model: '标准',
        next_follow_up: TODAY,
        plan_finish_date: null,
      },
      {
        kind: 'node',
        key: 'd',
        project_id: 3,
        project_no: 'P-3',
        project_name: '项目丙',
        project_model: '标准',
        node_no: 1,
        node_name: '节点乙',
        phase: '需求',
        status: '进行中',
      },
    ];
    const html = renderView(overview({ today_items: items }));
    expect(html).toContain('待办丁');
    expect(html).toContain('09:30');
    expect(html).toContain('待办戊');
    expect(html).toContain('全天');
    expect(html).toContain('跟进 项目甲');
    expect(html).toContain('节点到期');
    expect(html).toContain('节点乙');
    expect(html).toContain('项目丙');
  });

  it('renders todo empty state copy', () => {
    const html = renderView(overview());
    expect(html).toContain('id="todo-empty"');
    expect(html).toContain('还没有待办');
    expect(html).toContain('在上方输入框回车，就能添加一条');
  });

  it('hides todo empty state when todos exist', () => {
    const unfinished = renderView(
      overview({ todos: [makeTodo({ id: 1, title: '待办甲' })] }),
    );
    expect(unfinished).not.toContain('id="todo-empty"');
    expect(unfinished).not.toContain('还没有待办');
    expect(unfinished).not.toContain('在上方输入框回车，就能添加一条');
    const doneOnly = renderView(
      overview({
        todos: [
          makeTodo({
            id: 2,
            title: '已完成待办',
            completed: true,
            completed_at: '2026-12-21T01:00:00Z',
          }),
        ],
      }),
    );
    expect(doneOnly).not.toContain('id="todo-empty"');
    expect(doneOnly).not.toContain('还没有待办');
    expect(doneOnly).not.toContain('在上方输入框回车，就能添加一条');
  });

  it('collapses done todos by default and expands when opened', () => {
    const done = makeTodo({ id: 9, title: '已完成待办', completed: true, completed_at: 'x' });
    const collapsed = renderView(overview({ todos: [done] }));
    expect(collapsed).toContain('已完成 ');
    expect(collapsed).not.toContain('已完成待办');
    const opened = renderView(overview({ todos: [done] }), 9, {
      ...initialWorkbenchUi(),
      doneOpen: true,
    });
    expect(opened).toContain('已完成待办');
  });

  it('renders project empty state with go-to-list button', () => {
    const html = renderView(overview());
    expect(html).toContain('还没有关注的项目');
    expect(html).toContain('去项目总表');
  });

  it('renders followed project cards and hides beyond four', () => {
    const followed = Array.from({ length: 5 }, (_, i) =>
      makeProject({ id: i + 1, name: `关注项目${i + 1}`, pinned: i === 0 }),
    );
    const html = renderView(overview({ followed_projects: followed }));
    expect(html).toContain('关注项目1');
    expect(html).toContain('关注项目4');
    expect(html).toContain('关注项目5');
    expect(html).toContain('展开更多（1）');
    expect(html).toContain('is-hidden');
    const card = renderToStaticMarkup(
      <ProjectCardView project={followed[0]} today={TODAY} />,
    );
    expect(card).toContain('aria-pressed="true"');
    expect(card).toContain('置顶');
    const noProgress = renderToStaticMarkup(
      <ProjectCardView project={{ ...followed[0], progress_pct: null }} today={TODAY} />,
    );
    expect(noProgress).toContain('<span class="pct">—</span>');
    expect(noProgress).toContain('width:0%');
  });

  it('has no customization, sort or card-library entries', () => {
    const html = renderView(overview());
    expect(html).not.toContain('自定义');
    expect(html).not.toContain('排序');
    expect(html).not.toContain('卡片库');
    expect(html).not.toContain('添加快捷入口');
  });

  it('renders labeled quick add fields with required, optional and alert errors', () => {
    const base = initialWorkbenchUi();
    const html = renderView(overview(), 9, {
      ...base,
      quick: {
        ...base.quick,
        open: true,
        due: '2026-13-40',
        time: '09:00',
        errors: {
          title: '标题不能为空，请填写标题（当前为空）',
          due: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-13-40」）',
          time: '请先选择截止日',
        },
      },
    });
    expect(html).toContain('for="quick-input"');
    expect(html).toContain('aria-required="true"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="quick-title-err"');
    expect(html).toContain('id="quick-title-err"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('标题不能为空，请填写标题（当前为空）');
    expect(html).toContain('选填');
    expect(html).toContain('for="q-due"');
    expect(html).toContain('id="q-due"');
    expect(html).toContain('for="q-time"');
    expect(html).toContain('id="q-time"');
    expect(html).toContain('for="q-project"');
    expect(html).toMatch(/id="q-project"[^>]*role="combobox"/);
    expect(html).toContain('<span class="sel-txt">不关联</span>');
    expect(html).toMatch(/id="q-node"[^>]*role="combobox"[^>]*disabled=""/);
    expect(html).not.toContain('<select');
    expect(html).toContain('日期格式应为 YYYY-MM-DD');
    expect(html).toContain('请先选择截止日');
  });

  it('renders visible 添加 button beside quick input, disabled while busy, Enter placeholder kept', () => {
    const base = initialWorkbenchUi();
    const html = renderView(overview(), 9, base);
    expect(html).toContain('placeholder="添加待办，按回车创建"');
    expect(html).toMatch(/<button id="quick-add-btn" class="btn btn-primary" type="button">添加<\/button>/);
    const row = html.slice(html.indexOf('class="quick-row"'), html.indexOf('id="opt-row"'));
    expect(row.indexOf('id="quick-input"')).toBeLessThan(row.indexOf('id="quick-add-btn"'));
    expect(row.indexOf('id="opt-toggle"')).toBeLessThan(row.indexOf('id="quick-add-btn"'));

    const busy = renderView(overview(), 9, { ...base, quickBusy: true });
    expect(busy).toMatch(/<button id="quick-add-btn"[^>]*disabled=""/);
  });

  it('renders edit and delete dialogs with field errors and busy state', () => {
    const base = initialWorkbenchUi();
    const editHtml = renderView(overview(), 9, {
      ...base,
      editing: {
        todo: makeTodo({ id: 7, title: '待办' }),
        title: '',
        due: '2026-13-40',
        time: '09:00',
        pid: '',
        nid: '',
        errors: {
          title: '标题不能为空，请填写标题（当前为空）',
          due: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-13-40」）',
          time: '请先选择截止日',
        },
      },
    });
    expect(editHtml).toContain('role="dialog"');
    expect(editHtml).toContain('aria-modal="true"');
    expect(editHtml).toContain('for="edit-title"');
    expect(editHtml).toContain('aria-describedby="edit-title-err"');
    expect(editHtml).toContain('id="edit-title-err"');
    expect(editHtml).toContain('for="edit-due"');
    expect(editHtml).toContain('id="edit-due"');
    expect(editHtml).toContain('for="edit-time"');
    expect(editHtml).toContain('id="edit-time"');
    expect(editHtml).toContain('for="edit-project"');
    expect(editHtml).toMatch(/id="edit-project"[^>]*role="combobox"/);
    expect(editHtml).toContain('<span class="sel-txt">不关联</span>');
    expect(editHtml).toContain('for="edit-node"');
    expect(editHtml).not.toContain('<select');
    expect(editHtml).toContain('id="edit-time-err"');
    expect(editHtml).toContain('选填');
    expect(editHtml).toContain('标题不能为空，请填写标题（当前为空）');
    expect(editHtml).toContain('请先选择截止日');
    const busyEditHtml = renderView(overview(), 9, {
      ...base,
      editBusy: true,
      editing: {
        todo: makeTodo({ id: 7, title: '待办' }),
        title: '待办',
        due: '',
        time: '',
        pid: '',
        nid: '',
        errors: {},
      },
    });
    expect(busyEditHtml).toContain('aria-busy="true"');
    expect(busyEditHtml).toMatch(/id="edit-title"[^>]*disabled/);
    const deleteHtml = renderView(overview(), 9, {
      ...base,
      deleting: makeTodo({ id: 8, title: '待办' }),
      deleteBusy: true,
    });
    expect(deleteHtml).toContain('aria-busy="true"');
    expect(deleteHtml).toMatch(/id="del-confirm"[^>]*disabled/);
  });
});

describe('WorkbenchPage component', () => {
  it('keeps existing loading shell renderable', () => {
    const html = renderToStaticMarkup(
      <WorkbenchPage
        user={user}
        onOpenProject={() => {}}
        onNavigate={() => {}}
      />,
    );
    expect(html).toContain('工作台加载中');
  });
});

describe('WorkbenchPage today todo edit and delete', () => {
  const todayItem = (todo: TodoPayload): WorkbenchTodayItem => ({
    kind: 'todo',
    key: `todo-${todo.id}`,
    todo_id: todo.id,
    time: todo.due_time,
    title: todo.title,
    project_id: todo.project_id,
    project_no: todo.project_no,
    project_name: todo.project_name,
    project_model: todo.project_model,
    node_no: todo.node_no,
    node_name: todo.node_name,
    completed: todo.completed,
  });

  it('renders edit and delete buttons on today todo rows without opening the project', async () => {
    const todo = makeTodo({
      id: 11,
      title: '关联项目待办',
      due_date: TODAY,
      due_time: '09:30',
      project_id: 5,
      project_no: 'P-5',
      project_name: '项目甲',
      project_model: '标准',
      node_no: 2,
      node_name: '节点一',
    });
    const initial = overview({
      counts: { today: 1, overdue: 0, todos: 0, followed_projects: 0 },
      today_items: [todayItem(todo)],
      todos: [todo],
    });
    const fetchMock = vi.fn(async (url: string) => {
      const text = String(url);
      if (text.endsWith('/api/workbench')) return jsonResponse(initial);
      if (text.endsWith('/api/projects')) return jsonResponse({ items: [] });
      if (text.endsWith('/api/projects/5')) return jsonResponse({ id: 5, nodes: [] });
      throw new Error(`unexpected GET ${text}`);
    });
    const wb = mountWorkbench();
    vi.stubGlobal('fetch', fetchMock);
    expect(wb.render()).toBeNull();
    await flushPromises();
    let viewProps = wb.render()!;
    expect(viewProps).toBeTruthy();

    const html = markupOf(viewProps);
    expect(html.match(/aria-label="编辑"/g)).toHaveLength(1);
    expect(html.match(/aria-label="删除"/g)).toHaveLength(1);
    expect(html).toContain('class="today-actions"');

    const rowTree = todayRowTree(viewProps, 11);
    const editBtn = findButton(rowTree, (el) => el.props?.['aria-label'] === '编辑');
    const delBtn = findButton(rowTree, (el) => el.props?.['aria-label'] === '删除');
    expect(editBtn.props?.title).toBe('编辑');
    expect(delBtn.props?.title).toBe('删除');
    expect(editBtn.props?.type).toBe('button');
    expect(delBtn.props?.type).toBe('button');

    const editClick = clickEl(editBtn);
    expect(editClick.stopPropagation).toHaveBeenCalledTimes(1);
    expect(wb.onOpenProject).not.toHaveBeenCalled();
    await flushPromises();
    viewProps = wb.render()!;
    expect(viewProps.ui.editing).toMatchObject({
      title: '关联项目待办',
      due: TODAY,
      time: '09:30',
      pid: '5',
      nid: '2',
    });
    expect(viewProps.ui.editing.todo).toEqual({
      id: 11,
      title: '关联项目待办',
      due_date: TODAY,
      due_time: '09:30',
      project_id: 5,
      node_no: 2,
    });
    expect(markupOf(viewProps)).toContain('aria-label="编辑待办"');

    const editCancel = findButton(
      viewTree(viewProps),
      (el) =>
        String(el.props?.className ?? '').includes('modal-cancel') &&
        textOfEl(el.props?.children).trim() === '取消',
    );
    clickEl(editCancel);
    viewProps = wb.render()!;
    expect(viewProps.ui.editing).toBeNull();

    const deleteClick = clickEl(
      findButton(todayRowTree(viewProps, 11), (el) => el.props?.['aria-label'] === '删除'),
    );
    expect(deleteClick.stopPropagation).toHaveBeenCalledTimes(1);
    expect(wb.onOpenProject).not.toHaveBeenCalled();
    viewProps = wb.render()!;
    expect(viewProps.ui.deleting).toMatchObject({ id: 11, title: '关联项目待办' });
    const deleteHtml = markupOf(viewProps);
    expect(deleteHtml).toContain('aria-label="删除待办"');
    expect(deleteHtml).toContain('删除这条待办？');
    expect(deleteHtml).toContain('删除后不可恢复。');
    expect(wb.onOpenProject).not.toHaveBeenCalled();

    const delCancel = findButton(
      viewTree(viewProps),
      (el) =>
        String(el.props?.className ?? '').includes('modal-cancel') &&
        textOfEl(el.props?.children).trim() === '取消',
    );
    clickEl(delCancel);
    viewProps = wb.render()!;
    expect(viewProps.ui.deleting).toBeNull();

    const titleBtn = findButton(
      todayRowTree(viewProps, 11),
      (el) => el.props?.className === 't-title',
    );
    clickEl(titleBtn);
    expect(wb.onOpenProject).toHaveBeenCalledWith(5, 2);
  });

  it('moves a today todo to the week group and updates stats after editing its due date', async () => {
    const tomorrow = addDays(TODAY, 1);
    const todo = makeTodo({
      id: 7,
      title: '今天待办',
      due_date: TODAY,
      due_time: '09:30',
    });
    const initial = overview({
      counts: { today: 1, overdue: 0, todos: 0, followed_projects: 0 },
      today_items: [todayItem(todo)],
      todos: [todo],
    });
    let current = initial;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const text = String(url);
      if (text.endsWith('/api/workbench') && method === 'GET') return jsonResponse(current);
      if (text.endsWith('/api/projects') && method === 'GET') {
        return jsonResponse({ items: [] });
      }
      if (text.endsWith('/api/workbench/todos/7') && method === 'PATCH') {
        const patch = JSON.parse(String(init?.body ?? '{}'));
        const updated = { ...current.todos[0], ...patch };
        current = {
          ...current,
          counts: { today: 0, overdue: 0, todos: 1, followed_projects: 0 },
          today_items: [],
          todos: [updated],
        };
        return jsonResponse({ todo: updated });
      }
      throw new Error(`unexpected ${method} ${text}`);
    });
    const wb = mountWorkbench();
    vi.stubGlobal('fetch', fetchMock);
    wb.render();
    await flushPromises();
    let viewProps = wb.render()!;

    const editBtn = findButton(
      todayRowTree(viewProps, 7),
      (el) => el.props?.['aria-label'] === '编辑',
    );
    const editClick = clickEl(editBtn);
    expect(editClick.stopPropagation).toHaveBeenCalledTimes(1);
    expect(wb.onOpenProject).not.toHaveBeenCalled();
    viewProps = wb.render()!;
    expect(viewProps.ui.editing).toMatchObject({
      title: '今天待办',
      due: TODAY,
      time: '09:30',
    });
    expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit)?.method === 'PATCH')).toBe(
      false,
    );
    const editHtml = markupOf(viewProps);
    expect(editHtml).toContain('aria-label="编辑待办"');
    expect(editHtml).toContain('value="今天待办"');
    expect(editHtml).toContain(`value="${TODAY}"`);
    expect(editHtml).toContain('value="09:30"');

    const dueField = collectEls(viewTree(viewProps)).find(
      (el) => el.props?.id === 'edit-due' && typeof el.props?.onChange === 'function',
    );
    expect(dueField, 'missing edit due field').toBeTruthy();
    dueField!.props!.onChange(tomorrow);
    viewProps = wb.render()!;
    expect(viewProps.ui.editing?.due).toBe(tomorrow);

    const saveBtn = findButton(viewTree(viewProps), (el) => el.props?.id === 'edit-save');
    await saveBtn.props?.onClick?.();
    viewProps = wb.render()!;

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/workbench/todos/7') &&
        (init as RequestInit)?.method === 'PATCH',
    );
    expect(patchCall).toBeTruthy();
    expect(JSON.parse(String((patchCall![1] as RequestInit).body))).toEqual({
      title: '今天待办',
      due_date: tomorrow,
      due_time: '09:30',
      project_id: null,
      node_no: null,
    });
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          String(url).endsWith('/api/workbench') &&
          ((init as RequestInit | undefined)?.method ?? 'GET') === 'GET',
      ),
    ).toHaveLength(2);
    expect(viewProps.ui.editing).toBeNull();
    expect(viewProps.ui.toast).toBe('已保存');
    expect(viewProps.overview.counts).toEqual({
      today: 0,
      overdue: 0,
      todos: 1,
      followed_projects: 0,
    });

    const html = markupOf(viewProps);
    expect(html).toContain('id="stat-today">0<');
    expect(html).toContain('id="stat-todo">1<');
    const todayHtml = html.slice(
      html.indexOf('id="today-list"'),
      html.indexOf('id="today-toggle"'),
    );
    expect(todayHtml).toContain('今天没有日程');
    expect(todayHtml).not.toContain('今天待办');
    const weekStart = html.indexOf('data-group="week"');
    expect(weekStart).toBeGreaterThan(-1);
    const weekHtml = html.slice(weekStart, html.indexOf('</section>', weekStart));
    expect(weekHtml).toContain('今天待办');
    expect(html).toContain('id="toast"');
    expect(html).toContain('已保存');
  });

  it('deletes a today todo after confirmation and sends no delete on cancel', async () => {
    const todo = makeTodo({
      id: 8,
      title: '要删除的待办',
      due_date: TODAY,
      due_time: null,
    });
    const initial = overview({
      counts: { today: 1, overdue: 0, todos: 0, followed_projects: 0 },
      today_items: [todayItem(todo)],
      todos: [todo],
    });
    let current = initial;
    let deleteCount = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const text = String(url);
      if (text.endsWith('/api/workbench') && method === 'GET') return jsonResponse(current);
      if (text.endsWith('/api/projects') && method === 'GET') {
        return jsonResponse({ items: [] });
      }
      if (text.endsWith('/api/workbench/todos/8') && method === 'DELETE') {
        deleteCount += 1;
        current = {
          ...current,
          counts: { today: 0, overdue: 0, todos: 0, followed_projects: 0 },
          today_items: [],
          todos: [],
        };
        return jsonResponse({ deleted: true });
      }
      throw new Error(`unexpected ${method} ${text}`);
    });
    const wb = mountWorkbench();
    vi.stubGlobal('fetch', fetchMock);
    wb.render();
    await flushPromises();
    let viewProps = wb.render()!;

    const deleteBtn = findButton(
      todayRowTree(viewProps, 8),
      (el) => el.props?.['aria-label'] === '删除',
    );
    const deleteClick = clickEl(deleteBtn);
    expect(deleteClick.stopPropagation).toHaveBeenCalledTimes(1);
    expect(wb.onOpenProject).not.toHaveBeenCalled();
    viewProps = wb.render()!;
    expect(viewProps.ui.deleting).toMatchObject({ id: 8, title: '要删除的待办' });
    const deleteHtml = markupOf(viewProps);
    expect(deleteHtml).toContain('aria-label="删除待办"');
    expect(deleteHtml).toContain('删除这条待办？');
    expect(deleteHtml).toContain('删除后不可恢复。');
    expect(deleteCount).toBe(0);

    const cancelBtn = findButton(
      viewTree(viewProps),
      (el) =>
        String(el.props?.className ?? '').includes('modal-cancel') &&
        textOfEl(el.props?.children).trim() === '取消',
    );
    clickEl(cancelBtn);
    viewProps = wb.render()!;
    expect(viewProps.ui.deleting).toBeNull();
    expect(deleteCount).toBe(0);
    expect(
      fetchMock.mock.calls.some(([, init]) => (init as RequestInit)?.method === 'DELETE'),
    ).toBe(false);

    const deleteBtn2 = findButton(
      todayRowTree(viewProps, 8),
      (el) => el.props?.['aria-label'] === '删除',
    );
    clickEl(deleteBtn2);
    viewProps = wb.render()!;
    expect(viewProps.ui.deleting).toMatchObject({ id: 8 });
    const confirmBtn = findButton(
      viewTree(viewProps),
      (el) => el.props?.id === 'del-confirm',
    );
    await confirmBtn.props?.onClick?.();
    viewProps = wb.render()!;

    expect(deleteCount).toBe(1);
    const deleteCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/workbench/todos/8') &&
        (init as RequestInit)?.method === 'DELETE',
    );
    expect(deleteCall).toBeTruthy();
    expect(viewProps.ui.deleting).toBeNull();
    expect(viewProps.ui.toast).toBe('已删除');
    expect(viewProps.overview.counts).toEqual({
      today: 0,
      overdue: 0,
      todos: 0,
      followed_projects: 0,
    });
    const html = markupOf(viewProps);
    expect(html).toContain('id="stat-today">0<');
    expect(html).toContain('id="stat-todo">0<');
    expect(html).not.toContain('要删除的待办');
    expect(html).toContain('id="toast"');
    expect(html).toContain('已删除');
  });
});

describe('WorkbenchPage quick add button submission', () => {
  it('clicks 添加 to create a todo, keeps Enter submit and reports empty title inline', async () => {
    let current = overview();
    let postCount = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const text = String(url);
      if (text.endsWith('/api/workbench') && method === 'GET') return jsonResponse(current);
      if (text.endsWith('/api/projects') && method === 'GET') return jsonResponse({ items: [] });
      if (text.endsWith('/api/workbench/todos') && method === 'POST') {
        postCount += 1;
        const body = JSON.parse(String(init?.body ?? '{}'));
        const todo = makeTodo({
          id: 20 + postCount,
          title: body.title,
          due_date: body.due_date,
          due_time: body.due_time,
        });
        current = overview({
          counts: { today: 0, overdue: 0, todos: current.todos.length + 1, followed_projects: 0 },
          todos: [...current.todos, todo],
        });
        return jsonResponse({ todo });
      }
      throw new Error(`unexpected ${method} ${text}`);
    });
    const wb = mountWorkbench();
    vi.stubGlobal('fetch', fetchMock);
    wb.render();
    await flushPromises();
    let viewProps = wb.render()!;

    const addBtn = findButton(viewTree(viewProps), (el) => el.props?.id === 'quick-add-btn');
    expect(textOfEl(addBtn.props?.children).trim()).toBe('添加');
    expect(addBtn.props?.type).toBe('button');

    await addBtn.props?.onClick?.();
    viewProps = wb.render()!;
    expect(postCount).toBe(0);
    expect(viewProps.ui.quick.errors.title).toBeTruthy();
    expect(markupOf(viewProps)).toContain('标题不能为空');

    const input = collectEls(viewTree(viewProps)).find(
      (el) => el.props?.id === 'quick-input' && typeof el.props?.onChange === 'function',
    );
    expect(input, 'missing quick input').toBeTruthy();
    input!.props!.onChange({ target: { value: '按钮添加待办' } });
    viewProps = wb.render()!;
    const addBtn2 = findButton(viewTree(viewProps), (el) => el.props?.id === 'quick-add-btn');
    await addBtn2.props?.onClick?.();
    await flushPromises();
    viewProps = wb.render()!;
    expect(postCount).toBe(1);
    expect(viewProps.ui.toast).toBe('已添加');
    expect(viewProps.ui.quickBusy).toBe(false);
    expect(viewProps.ui.quick.title).toBe('');
    const postCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/workbench/todos') &&
        (init as RequestInit)?.method === 'POST',
    );
    expect(JSON.parse(String((postCall![1] as RequestInit).body))).toMatchObject({
      title: '按钮添加待办',
      due_date: null,
      due_time: null,
    });

    const input2 = collectEls(viewTree(viewProps)).find(
      (el) => el.props?.id === 'quick-input' && typeof el.props?.onChange === 'function',
    );
    input2!.props!.onChange({ target: { value: '回车添加待办' } });
    viewProps = wb.render()!;
    const input3 = collectEls(viewTree(viewProps)).find(
      (el) => el.props?.id === 'quick-input' && typeof el.props?.onKeyDown === 'function',
    );
    const preventDefault = vi.fn();
    input3!.props!.onKeyDown({
      key: 'Enter',
      keyCode: 13,
      preventDefault,
      nativeEvent: { isComposing: false, keyCode: 13 },
    });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    await flushPromises();
    viewProps = wb.render()!;
    expect(postCount).toBe(2);
    expect(viewProps.ui.toast).toBe('已添加');
  });

  it('disables 添加 while quickBusy and ignores disabled submission', async () => {    const deferred: { resolve?: () => void } = {};
    let postCount = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const text = String(url);
      if (text.endsWith('/api/workbench') && method === 'GET') return jsonResponse(overview());
      if (text.endsWith('/api/projects') && method === 'GET') return jsonResponse({ items: [] });
      if (text.endsWith('/api/workbench/todos') && method === 'POST') {
        postCount += 1;
        return await new Promise((resolve) => {
          deferred.resolve = () =>
            resolve(jsonResponse({ todo: makeTodo({ id: 30, title: '忙时待办' }) }));
        });
      }
      throw new Error(`unexpected ${method} ${text}`);
    });
    const wb = mountWorkbench();
    vi.stubGlobal('fetch', fetchMock);
    wb.render();
    await flushPromises();
    let viewProps = wb.render()!;
    const input = collectEls(viewTree(viewProps)).find(
      (el) => el.props?.id === 'quick-input' && typeof el.props?.onChange === 'function',
    );
    input!.props!.onChange({ target: { value: '忙时待办' } });
    viewProps = wb.render()!;
    const addBtn = findButton(viewTree(viewProps), (el) => el.props?.id === 'quick-add-btn');
    addBtn.props?.onClick?.();
    addBtn.props?.onClick?.();
    viewProps = wb.render()!;
    expect(viewProps.ui.quickBusy).toBe(true);
    const busyHtml = markupOf(viewProps);
    expect(busyHtml).toMatch(/<button id="quick-add-btn"[^>]*disabled=""/);
    expect(busyHtml).toMatch(/id="quick-input"[^>]*disabled=""/);
    deferred.resolve?.();
    await flushPromises();
    expect(postCount).toBe(1);
  });
});

describe('WorkbenchPage overdue block', () => {
  function makeOverdueItems() {
    const node: WorkbenchOverdueItem = {
      kind: 'node',
      key: 'node-3-2',
      project_id: 3,
      project_no: 'P-3',
      project_name: '项目丙',
      project_model: '标准',
      node_no: 2,
      node_name: '节点乙',
      phase: '需求',
      status: '进行中',
      plan_date: '2026-12-18',
      overdue_days: 3,
    };
    const follow: WorkbenchOverdueItem = {
      kind: 'project_follow',
      key: 'project-2',
      project_id: 2,
      project_no: 'P-2',
      project_name: '项目甲',
      project_model: '标准',
      next_follow_up: '2026-12-20',
      plan_finish_date: null,
      overdue_days: 2,
    };
    const todo: WorkbenchOverdueItem = {
      kind: 'todo',
      key: 'todo-5',
      todo_id: 5,
      time: null,
      title: '逾期待办甲',
      project_id: 1,
      project_no: 'P-1',
      project_name: '项目丁',
      project_model: '标准',
      node_no: 2,
      node_name: '节点甲',
      completed: false,
      due_date: '2026-12-19',
      overdue_days: 4,
    };
    return { node, follow, todo };
  }

  it('renders four stats and four blocks in order with overdue rows', () => {
    const { node, follow, todo } = makeOverdueItems();
    const html = renderView(
      overview({
        counts: { today: 1, overdue: 3, todos: 2, followed_projects: 4 },
        overdue_items: [node, follow, todo],
      }),
    );
    for (const id of ['stat-today', 'stat-overdue', 'stat-todo', 'stat-projects']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('id="stat-overdue">3<');
    expect(html).toContain('逾期未处理');
    const statPositions = ['stat-today', 'stat-overdue', 'stat-todo', 'stat-projects'].map((id) =>
      html.indexOf(`id="${id}"`),
    );
    expect(statPositions).toEqual([...statPositions].sort((a, b) => a - b));
    const blockPositions = ['block-today', 'block-overdue', 'block-todo', 'block-projects'].map(
      (id) => html.indexOf(`id="${id}"`),
    );
    expect(blockPositions.every((pos) => pos > -1)).toBe(true);
    expect(blockPositions).toEqual([...blockPositions].sort((a, b) => a - b));

    const blockStart = html.indexOf('id="block-overdue"');
    const overdueHtml = html.slice(blockStart, html.indexOf('</section>', blockStart));
    expect(overdueHtml).toContain('逾期节点');
    expect(overdueHtml).toContain('逾期跟进');
    expect(overdueHtml).toContain('逾期待办');
    expect(overdueHtml).toContain('节点乙');
    expect(overdueHtml).toContain('项目丙');
    expect(overdueHtml).toContain('跟进 项目甲');
    expect(overdueHtml).toContain('项目甲');
    expect(overdueHtml).toContain('逾期待办甲');
    expect(overdueHtml).toContain('项目丁');
    expect(overdueHtml).toContain('迟 3 天');
    expect(overdueHtml).toContain('迟 2 天');
    expect(overdueHtml).toContain('迟 4 天');
    expect(overdueHtml).not.toContain('aria-label="编辑"');
    expect(overdueHtml).not.toContain('aria-label="删除"');
    expect(overdueHtml.indexOf('逾期节点')).toBeLessThan(overdueHtml.indexOf('逾期跟进'));
    expect(overdueHtml.indexOf('逾期跟进')).toBeLessThan(overdueHtml.indexOf('逾期待办'));
  });

  it('shows default four overdue rows with expand-all and empty state', () => {
    const items: WorkbenchOverdueItem[] = Array.from(
      { length: 6 },
      (_, i) =>
        ({
          kind: 'node',
          key: `node-1-${i + 1}`,
          project_id: 1,
          project_no: 'P-1',
          project_name: '项目一',
          project_model: '标准',
          node_no: i + 1,
          node_name: `逾期节点${i + 1}`,
          phase: '需求',
          status: '进行中',
          plan_date: '2026-12-20',
          overdue_days: 6 - i,
        }) as WorkbenchOverdueItem,
    );
    const collapsed = renderView(overview({ overdue_items: items }));
    expect(collapsed).toContain('逾期节点4');
    expect(collapsed).not.toContain('逾期节点5');
    expect(collapsed).toContain('展开全部（6）');
    const expanded = renderView(overview({ overdue_items: items }), 9, {
      ...initialWorkbenchUi(),
      overdueExpanded: true,
    });
    expect(expanded).toContain('逾期节点5');
    expect(expanded).toContain('收起');

    const empty = renderView(overview());
    const emptyBlock = empty.slice(
      empty.indexOf('id="block-overdue"'),
      empty.indexOf('</section>', empty.indexOf('id="block-overdue"')),
    );
    expect(emptyBlock).toContain('没有逾期未处理的事');
    expect(emptyBlock).not.toContain('逾期节点');
  });

  it('scrolls and highlights overdue, opens project nodes and completes overdue todos', async () => {
    const { node, follow, todo } = makeOverdueItems();
    const todoPayload = makeTodo({
      id: 5,
      title: '逾期待办甲',
      due_date: '2026-12-19',
      project_id: 1,
      project_no: 'P-1',
      project_name: '项目丁',
      project_model: '标准',
      node_no: 2,
      node_name: '节点甲',
    });
    const initial = overview({
      counts: { today: 0, overdue: 3, todos: 1, followed_projects: 0 },
      overdue_items: [node, follow, todo],
      todos: [todoPayload],
    });
    let current = initial;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const text = String(url);
      if (text.endsWith('/api/workbench') && method === 'GET') return jsonResponse(current);
      if (text.endsWith('/api/projects') && method === 'GET') return jsonResponse({ items: [] });
      if (text.endsWith('/api/workbench/todos/5') && method === 'PATCH') {
        const patch = JSON.parse(String(init?.body ?? '{}'));
        const updated = { ...current.todos[0], ...patch };
        current = {
          ...current,
          counts: { today: 0, overdue: 2, todos: 0, followed_projects: 0 },
          overdue_items: current.overdue_items.filter((item) => item.kind !== 'todo'),
          todos: [updated],
        };
        return jsonResponse({ todo: updated });
      }
      throw new Error(`unexpected ${method} ${text}`);
    });
    const wb = mountWorkbench();
    vi.stubGlobal('fetch', fetchMock);
    wb.render();
    await flushPromises();
    let viewProps = wb.render()!;
    expect(viewProps).toBeTruthy();

    const scrollIntoView = vi.fn();
    (document.getElementById as any).mockImplementation((id: string) =>
      id === 'block-overdue' ? { scrollIntoView } : null,
    );
    const statBtn = findButton(
      viewTree(viewProps),
      (el) => el.props?.['data-target'] === 'overdue',
    );
    expect(textOfEl(statBtn.props?.children)).toContain('逾期未处理');
    clickEl(statBtn);
    viewProps = wb.render()!;
    expect(viewProps.ui.flashBlock).toBe('overdue');
    expect(document.getElementById).toHaveBeenCalledWith('block-overdue');
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    expect(markupOf(viewProps)).toContain('class="card block flash"');

    const nodeTitle = findButton(
      overdueRowTree(viewProps, node.key),
      (el) => el.props?.className === 't-title',
    );
    clickEl(nodeTitle);
    expect(wb.onOpenProject).toHaveBeenCalledWith(3, 2);

    clickEl(overdueRowTree(viewProps, follow.key) as El);
    expect(wb.onOpenProject).toHaveBeenLastCalledWith(2, undefined);

    const todoRow = overdueRowTree(viewProps, todo.key) as El;
    const todoTitle = findButton(todoRow, (el) => el.props?.className === 't-title');
    clickEl(todoTitle);
    expect(wb.onOpenProject).toHaveBeenCalledWith(1, 2);

    const checkbox = collectEls(todoRow).find(
      (el) => el.props?.className === 't-check' && typeof el.props?.onChange === 'function',
    );
    expect(checkbox, 'missing overdue todo checkbox').toBeTruthy();
    checkbox!.props!.onChange({ target: { checked: true } });
    await flushPromises();
    viewProps = wb.render()!;

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/workbench/todos/5') &&
        (init as RequestInit)?.method === 'PATCH',
    );
    expect(patchCall).toBeTruthy();
    expect(JSON.parse(String((patchCall![1] as RequestInit).body))).toEqual({ completed: true });
    expect(viewProps.overview.counts).toEqual({
      today: 0,
      overdue: 2,
      todos: 0,
      followed_projects: 0,
    });
    const html = markupOf(viewProps);
    expect(html).toContain('id="stat-overdue">2<');
    expect(html).toContain('id="stat-todo">0<');
    expect(html).not.toContain('逾期待办甲');
    const overdueHtml = html.slice(
      html.indexOf('id="block-overdue"'),
      html.indexOf('</section>', html.indexOf('id="block-overdue"')),
    );
    expect(overdueHtml).not.toContain('逾期待办');
    expect(overdueHtml).toContain('逾期节点');
    expect(overdueHtml).toContain('逾期跟进');
    expect(html).toContain('id="block-today"');
    expect(html).toContain('id="block-todo"');
    expect(html).toContain('id="block-projects"');
  });
});

function dingPreview(overrides: Partial<DingPreviewItem> = {}): DingPreviewItem {
  return {
    project_id: 3,
    node_no: 2,
    project_no: 'P-3',
    project_name: '项目丙',
    project_model: '标准',
    node_id: 32,
    node_name: '节点乙',
    phase: '需求',
    node_status: '进行中',
    plan_date: '2026-12-21',
    state: 'today',
    state_label: '今天到期',
    days: 0,
    recipient: {
      account_id: 2,
      name: '李四',
      job_role: '品质主管',
      display: '李四 · 品质主管',
    },
    allowed: true,
    reason: null,
    blocked_message: null,
    deliverable: 'both',
    default_message: '李四，节点「节点乙」今天到期，请尽快推进。—— 张三',
    cooldown_minutes: 0,
    ...overrides,
  };
}

describe('WorkbenchPage view 叮一下', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    const errorCalls = errorSpy.mock.calls.length;
    errorSpy.mockRestore();
    expect(errorCalls).toBe(0);
  });

  const todayNode: WorkbenchTodayItem = {
    kind: 'node',
    key: 'node-3-2',
    project_id: 3,
    project_no: 'P-3',
    project_name: '项目丙',
    project_model: '标准',
    node_no: 2,
    node_name: '节点乙',
    phase: '需求',
    status: '进行中',
  };
  const todayTodo: WorkbenchTodayItem = {
    kind: 'todo',
    key: 'todo-9',
    todo_id: 9,
    time: '09:30',
    title: '待办甲',
    project_id: null,
    project_no: null,
    project_name: null,
    project_model: null,
    node_no: null,
    node_name: null,
    completed: false,
  };
  const overdueNode: WorkbenchOverdueItem = {
    kind: 'node',
    key: 'node-4-5',
    project_id: 4,
    project_no: 'P-4',
    project_name: '项目丁',
    project_model: '标准',
    node_no: 5,
    node_name: '节点戊',
    phase: 'EVT',
    status: '进行中',
    plan_date: '2026-12-18',
    overdue_days: 3,
  };
  const overdueFollow: WorkbenchOverdueItem = {
    kind: 'project_follow',
    key: 'project-2',
    project_id: 2,
    project_no: 'P-2',
    project_name: '项目甲',
    project_model: '标准',
    next_follow_up: '2026-12-20',
    plan_finish_date: null,
    overdue_days: 2,
  };

  it('节点行渲染勾选框与叮一下按钮，待办/项目跟进不参与，置灰与批量按钮按选择显示', () => {
    const dingMap: Record<string, DingPreviewItem> = {
      '3:2': dingPreview(),
      '4:5': dingPreview({
        project_id: 4,
        node_no: 5,
        project_no: 'P-4',
        project_name: '项目丁',
        node_name: '节点戊',
        allowed: false,
        reason: 'no_recipient',
        deliverable: 'blocked',
        blocked_message: '该节点负责人未关联可用账号，无法叮一下',
        recipient: null,
      }),
    };
    const html = renderToStaticMarkup(
      <WorkbenchView
        user={user}
        overview={overview({
          today_items: [todayNode, todayTodo],
          overdue_items: [overdueNode, overdueFollow],
        })}
        hour={9}
        dingMap={dingMap}
        dingSelected={['3:2']}
      />,
    );
    expect((html.match(/class="t-ding-check"/g) ?? []).length).toBe(1);
    expect(html).toContain('aria-label="选择叮一下 节点乙"');
    expect((html.match(/class="mini-btn node-ding-btn ding-btn"/g) ?? []).length).toBe(2);
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('id="today-ding-batch"');
    expect(html).toContain('批量叮一下（1）');
    expect(html).not.toContain('id="overdue-ding-batch"');
    const todoRow = html.match(/<div class="today-row" data-kind="todo"[\s\S]*?<\/div>/)?.[0] ?? '';
    expect(todoRow).not.toContain('ding-btn');
  });

  it('勾选今天与逾期节点、批量弹窗、单个冷却/打开与 >20 提示', async () => {
    const initial = overview({
      counts: { today: 2, overdue: 1, todos: 0, followed_projects: 0 },
      today_items: [todayNode, todayTodo],
      overdue_items: [overdueNode],
    });
    const previews = [
      dingPreview(),
      dingPreview({
        project_id: 4,
        node_no: 5,
        project_no: 'P-4',
        project_name: '项目丁',
        node_name: '节点戊',
        deliverable: 'in_app_only',
        cooldown_minutes: 8,
      }),
    ];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const text = String(url);
      if (text.endsWith('/api/workbench') && method === 'GET') return jsonResponse(initial);
      if (text.endsWith('/api/projects') && method === 'GET') return jsonResponse({ items: [] });
      if (text.endsWith('/api/ding/preview') && method === 'POST') {
        return jsonResponse({ sender_name: '张三', today: TODAY, items: previews });
      }
      throw new Error(`unexpected ${method} ${text}`);
    });
    const wb = mountWorkbench();
    vi.stubGlobal('fetch', fetchMock);
    wb.render();
    await flushPromises();
    wb.render();
    await flushPromises();
    let viewProps = wb.render()!;
    expect(viewProps).toBeTruthy();

    const nodeRow = (projectId: number) => {
      const rowEl = collectEls(viewTree(viewProps)).find(
        (el) => el.props?.item?.kind === 'node' && el.props.item.project_id === projectId,
      );
      expect(rowEl, `missing node row ${projectId}`).toBeTruthy();
      return collectEls((rowEl!.type as (p: Record<string, unknown>) => unknown)(rowEl!.props!));
    };
    const checkboxes = [...nodeRow(3), ...nodeRow(4)].filter(
      (el) => el.props?.type === 'checkbox' && String(el.props?.className ?? '').includes('t-ding-check'),
    );
    expect(checkboxes).toHaveLength(2);

    wb.onOpenProject.mockClear();
    const todayBox = checkboxes.find((el) => el.props?.['aria-label'] === '选择叮一下 节点乙');
    const stopBox = vi.fn();
    todayBox!.props?.onClick?.({ stopPropagation: stopBox });
    expect(stopBox).toHaveBeenCalled();
    todayBox!.props?.onChange?.();
    viewProps = wb.render()!;
    const todayRowEl = collectEls(viewTree(viewProps)).find(
      (el) => el.props?.item?.kind === 'node' && el.props.item.project_id === 3,
    );
    const todayRowRoot = (todayRowEl!.type as (p: Record<string, unknown>) => unknown)(
      todayRowEl!.props!,
    ) as El;
    const closest = vi.fn(() => ({}));
    todayRowRoot.props?.onClick?.({ target: { closest } });
    expect(closest).toHaveBeenCalledWith('.t-ding-check, .ding-btn');
    expect(wb.onOpenProject).not.toHaveBeenCalled();
    expect(viewProps.dingSelected).toEqual(['3:2']);
    let todayBatch = collectEls(viewTree(viewProps)).find(
      (el) => el.props?.id === 'today-ding-batch',
    );
    expect(todayBatch).toBeTruthy();
    expect(textOfEl(todayBatch!.props?.children).trim()).toBe('批量叮一下（1）');

    const overdueBox = nodeRow(4).find((el) => el.props?.['aria-label'] === '选择叮一下 节点戊');
    overdueBox!.props?.onChange?.();
    viewProps = wb.render()!;
    const overdueBatch = collectEls(viewTree(viewProps)).find(
      (el) => el.props?.id === 'overdue-ding-batch',
    );
    expect(overdueBatch).toBeTruthy();
    expect(textOfEl(overdueBatch!.props?.children).trim()).toBe('批量叮一下（1）');

    todayBatch = collectEls(viewTree(viewProps)).find((el) => el.props?.id === 'today-ding-batch');
    todayBatch!.props?.onClick?.();
    viewProps = wb.render()!;
    expect(viewProps.dingDialog).toBeTruthy();
    expect(viewProps.dingDialog.props.mode).toBe('batch');
    expect(viewProps.dingDialog.props.items).toHaveLength(1);
    expect(viewProps.dingDialog.props.items[0].node_no).toBe(2);
    viewProps.dingDialog.props.onClose();
    wb.render();
    await flushPromises();
    viewProps = wb.render()!;
    expect(viewProps.dingSelected).toEqual([]);
    expect(
      collectEls(viewTree(viewProps)).some((el) => el.props?.id === 'today-ding-batch'),
    ).toBe(false);

    const rowButton = (projectId: number) => {
      const btn = nodeRow(projectId).find((el) =>
        String(el.props?.className ?? '').includes('ding-btn'),
      );
      const stop = vi.fn();
      btn!.props?.onClick?.({ stopPropagation: stop });
      expect(stop).toHaveBeenCalled();
      viewProps = wb.render()!;
    };

    rowButton(4);
    expect(viewProps.ui.toast).toBe('该节点刚叮过，约 8 分钟后再试');
    expect(viewProps.dingDialog).toBeNull();
    expect(wb.onOpenProject).not.toHaveBeenCalled();

    rowButton(3);
    expect(wb.onOpenProject).not.toHaveBeenCalled();
    expect(viewProps.dingDialog).toBeTruthy();
    expect(viewProps.dingDialog.props.mode).toBe('single');
    expect(viewProps.dingDialog.props.item.node_no).toBe(2);
    viewProps.dingDialog.props.onClose();
    viewProps = wb.render()!;
    expect(viewProps.dingDialog).toBeNull();

    viewProps.actions.onOpenDingBatch(Array.from({ length: 21 }, (_, i) => `9:${i + 1}`));
    viewProps = wb.render()!;
    expect(viewProps.ui.toast).toBe('单次最多叮 20 条，请减少勾选后重试');
    expect(viewProps.dingDialog).toBeNull();
  });

  function manyNodeItems() {
    const items: WorkbenchTodayItem[] = Array.from({ length: 101 }, (_, i) => ({
      kind: 'node',
      key: `node-${i + 1}-1`,
      project_id: i + 1,
      project_no: `P-${i + 1}`,
      project_name: `项目${i + 1}`,
      project_model: '标准',
      node_no: 1,
      node_name: `节点${i + 1}`,
      phase: '需求',
      status: '进行中',
    }));
    return overview({
      counts: { today: 101, overdue: 0, todos: 0, followed_projects: 0 },
      today_items: items,
    });
  }

  it('超过 100 条节点条目按 100 分片 preview 并全部有勾选框', async () => {
    const initial = manyNodeItems();
    const previewBodies: number[][] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const text = String(url);
      if (text.endsWith('/api/workbench') && method === 'GET') return jsonResponse(initial);
      if (text.endsWith('/api/projects') && method === 'GET') return jsonResponse({ items: [] });
      if (text.endsWith('/api/ding/preview') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          items: { project_id: number; node_no: number }[];
        };
        previewBodies.push(body.items.map((it) => it.project_id));
        return jsonResponse({
          sender_name: '张三',
          today: TODAY,
          items: body.items.map((it) =>
            dingPreview({
              project_id: it.project_id,
              node_no: it.node_no,
              project_no: `P-${it.project_id}`,
              project_name: `项目${it.project_id}`,
              node_name: `节点${it.project_id}`,
            }),
          ),
        });
      }
      throw new Error(`unexpected ${method} ${text}`);
    });
    const wb = mountWorkbench();
    vi.stubGlobal('fetch', fetchMock);
    wb.render();
    await flushPromises();
    wb.render();
    await flushPromises();
    let viewProps = wb.render()!;
    expect(viewProps).toBeTruthy();
    expect(previewBodies.map((body) => body.length)).toEqual([100, 1]);
    expect(Object.keys(viewProps.dingMap)).toHaveLength(101);

    viewProps.actions.onToggleTodayExpand();
    viewProps = wb.render()!;
    const rows = collectEls(viewTree(viewProps)).filter(
      (el) => el.props?.item?.kind === 'node',
    );
    expect(rows).toHaveLength(101);
    let checkboxCount = 0;
    for (const row of rows) {
      const rowTree = (row.type as (p: Record<string, unknown>) => unknown)(row.props!);
      checkboxCount += collectEls(rowTree).filter(
        (el) =>
          el.props?.type === 'checkbox' &&
          String(el.props?.className ?? '').includes('t-ding-check'),
      ).length;
    }
    expect(checkboxCount).toBe(101);
  });

  it('分片 preview 某片失败不清空已成功分片', async () => {
    const initial = manyNodeItems();
    let previewCall = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const text = String(url);
      if (text.endsWith('/api/workbench') && method === 'GET') return jsonResponse(initial);
      if (text.endsWith('/api/projects') && method === 'GET') return jsonResponse({ items: [] });
      if (text.endsWith('/api/ding/preview') && method === 'POST') {
        previewCall += 1;
        if (previewCall === 2) {
          return new Response(JSON.stringify({ detail: 'too_many' }), {
            status: 422,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          items: { project_id: number; node_no: number }[];
        };
        return jsonResponse({
          sender_name: '张三',
          today: TODAY,
          items: body.items.map((it) =>
            dingPreview({
              project_id: it.project_id,
              node_no: it.node_no,
              project_no: `P-${it.project_id}`,
              project_name: `项目${it.project_id}`,
              node_name: `节点${it.project_id}`,
            }),
          ),
        });
      }
      throw new Error(`unexpected ${method} ${text}`);
    });
    const wb = mountWorkbench();
    vi.stubGlobal('fetch', fetchMock);
    wb.render();
    await flushPromises();
    wb.render();
    await flushPromises();
    const viewProps = wb.render()!;
    expect(previewCall).toBe(2);
    expect(Object.keys(viewProps.dingMap)).toHaveLength(100);
    expect(viewProps.dingMap['1:1']).toBeTruthy();
    expect(viewProps.dingMap['101:1']).toBeUndefined();
  });
});
