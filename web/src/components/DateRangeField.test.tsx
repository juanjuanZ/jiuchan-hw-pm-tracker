import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { isValidElement, type ReactNode } from 'react';
import DateRangeField, { RangeCalendar, rangePanelPosition } from './DateRangeField';
import {
  collectElements,
  createHookHarness,
  type TestElement,
} from '../test-utils/hookHarness';

function findElement(
  node: ReactNode,
  pred: (el: { props: Record<string, unknown> }) => boolean,
): { props: Record<string, unknown>; type?: unknown } | null {
  if (node === null || node === undefined || typeof node === 'boolean') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, pred);
      if (found) return found;
    }
    return null;
  }
  if (isValidElement(node)) {
    if (pred(node as unknown as { props: Record<string, unknown> })) {
      return node as unknown as { props: Record<string, unknown>; type?: unknown };
    }
    return findElement(
      (node.props as { children?: ReactNode }).children,
      pred,
    );
  }
  if (node && typeof node === 'object' && 'containerInfo' in node) {
    return findElement(
      (node as { children?: ReactNode }).children,
      pred,
    );
  }
  return null;
}

const baseProps = {
  start: '2026-12-01',
  end: '2026-12-10',
  onChangeStart: vi.fn(),
  onChangeEnd: vi.fn(),
  startLabel: '计划开始日',
  endLabel: '计划完成日',
  startId: 'r-start',
  endId: 'r-end',
};

describe('DateRangeField markup', () => {
  it('renders two labeled inputs with required/optional marks and aria wiring', () => {
    const html = renderToStaticMarkup(
      <DateRangeField
        {...baseProps}
        requiredStart
        requiredEnd
        startAriaLabel="区间开始"
        endAriaLabel="区间结束"
      />,
    );
    expect(html).toContain('class="date-range-field"');
    expect(html).toContain('data-field="r-start"');
    expect(html).toContain('data-field="r-end"');
    expect(html).toContain(
      '<label class="field-label" for="r-start">计划开始日<span class="req" aria-label="必填">*</span></label>',
    );
    expect(html).toContain(
      '<label class="field-label" for="r-end">计划完成日<span class="req" aria-label="必填">*</span></label>',
    );
    expect(html).toContain('id="r-start"');
    expect(html).toContain('id="r-end"');
    expect(html).toContain('aria-label="区间开始"');
    expect(html).toContain('aria-label="区间结束"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-required="true"');
    expect(html).toContain('placeholder="—"');
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('date-field-err');
  });

  it('renders optional marks and external errors in child alert lines', () => {
    const html = renderToStaticMarkup(
      <DateRangeField
        {...baseProps}
        optionalStart
        optionalEnd
        errorStart="计划开始日不能为空"
        errorEnd="计划完成日不能早于计划开始日"
      />,
    );
    expect(html).toContain('<span class="opt">选填</span>');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('class="date-field-err" role="alert"');
    expect(html).toContain('计划开始日不能为空');
    expect(html).toContain('计划完成日不能早于计划开始日');
  });
});

describe('DateRangeField shared panel', () => {
  const g = globalThis as unknown as { window?: unknown; document?: unknown };
  const savedWindow = g.window;
  const savedDocument = g.document;
  afterEach(() => {
    vi.useRealTimers();
    g.window = savedWindow;
    g.document = savedDocument;
  });

  function applyRef(el: TestElement | undefined, value: unknown) {
    if (!el) throw new Error('ref target not found');
    const ref =
      (el as unknown as { ref?: unknown }).ref ??
      (el.props as unknown as { ref?: unknown }).ref;
    if (typeof ref === 'function') (ref as (next: unknown) => void)(value);
    else if (ref && typeof ref === 'object') (ref as { current: unknown }).current = value;
  }

  function setupDom() {
    const body = { nodeType: 1 };
    const listeners = new Map<string, Set<(event: unknown) => void>>();
    const doc = {
      body,
      activeElement: null as unknown,
      getElementById: () => null,
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners.get(type)?.delete(fn);
      },
      listenerFor: (type: string) => Array.from(listeners.get(type) ?? []),
    };
    g.document = doc;
    const winListeners = new Map<string, Set<(event: unknown) => void>>();
    const windowListenerFor = (type: string) =>
      Array.from(winListeners.get(type) ?? []);
    g.window = {
      innerWidth: 1200,
      innerHeight: 800,
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        winListeners.get(type)?.delete(fn);
      },
    };
    return { ...doc, windowListenerFor };
  }

  function mount(overrides: Partial<Parameters<typeof DateRangeField>[0]> = {}) {
    const props = {
      ...baseProps,
      onChangeStart: vi.fn(),
      onChangeEnd: vi.fn(),
      ...overrides,
    };
    const h = createHookHarness(DateRangeField, props);
    const inputFor = (id: string) =>
      collectElements(h.tree()).find((el) => el.props.id === id);
    const start = inputFor('r-start');
    const end = inputFor('r-end');
    applyRef(start, {
      focus: vi.fn(),
      getBoundingClientRect: () => ({ left: 100, right: 200, bottom: 40 }),
    });
    applyRef(end, {
      focus: vi.fn(),
      getBoundingClientRect: () => ({ left: 300, right: 400, bottom: 40 }),
    });
    return { h, props, inputFor };
  }

  it('opens one shared dialog panel from either input with range label and quick footer', () => {
    setupDom();
    const { h, inputFor } = mount();
    (inputFor('r-start')!.props.onFocus as () => void)();
    h.render();
    h.runEffects();

    const els = collectElements(h.tree());
    const dialogs = els.filter((el) => el.props.role === 'dialog');
    expect(dialogs).toHaveLength(1);
    const panel = dialogs[0];
    expect(panel.props.className).toBe('date-cal date-range-cal');
    expect(panel.props['aria-label']).toBe('选择日期区间');
    const label = els.find((el) => el.props.className === 'date-range-label');
    expect(label?.props.children).toBe('2026-12-01 ~ 2026-12-10');
    const calendar = els.find(
      (el) => typeof el.type === 'function' && el.type.name === 'RangeCalendar',
    );
    expect(calendar).toBeTruthy();
    expect(calendar?.props.preview).toBeNull();
    const selected = calendar?.props.selected as { from: Date; to: Date };
    expect(selected.from.getDate()).toBe(1);
    expect(selected.to.getDate()).toBe(10);

    // Focusing the other input keeps the same single panel.
    (inputFor('r-end')!.props.onFocus as () => void)();
    h.render();
    const elsAfter = collectElements(h.tree());
    expect(elsAfter.filter((el) => el.props.role === 'dialog')).toHaveLength(1);
  });

  it('quick picks a single-day range and clear, emitting both boxes and closing', () => {
    setupDom();
    const { h, props } = mount();
    (collectElements(h.tree()).find((el) => el.props.id === 'r-start')!.props
      .onFocus as () => void)();
    h.render();
    let calendar = collectElements(h.tree()).find(
      (el) => typeof el.type === 'function' && el.type.name === 'RangeCalendar',
    );
    expect(typeof calendar?.props.onQuickPick).toBe('function');
    (calendar!.props.onQuickPick as (iso: string) => void)('2026-12-20');
    h.render();
    expect(props.onChangeStart).toHaveBeenCalledWith('2026-12-20');
    expect(props.onChangeEnd).toHaveBeenCalledWith('2026-12-20');
    expect(collectElements(h.tree()).filter((el) => el.props.role === 'dialog')).toHaveLength(0);

    (collectElements(h.tree()).find((el) => el.props.id === 'r-end')!.props
      .onFocus as () => void)();
    h.render();
    calendar = collectElements(h.tree()).find(
      (el) => typeof el.type === 'function' && el.type.name === 'RangeCalendar',
    );
    (calendar!.props.onQuickPick as (iso: string) => void)('');
    h.render();
    expect(props.onChangeStart).toHaveBeenLastCalledWith('');
    expect(props.onChangeEnd).toHaveBeenLastCalledWith('');
  });

  it('shows pending prompt in the panel label after first keyboard Enter pick', () => {
    setupDom();
    const { h } = mount({ start: '', end: '' });
    (collectElements(h.tree()).find((el) => el.props.id === 'r-start')!.props
      .onFocus as () => void)();
    h.render();
    const panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    (panel!.props.onKeyDown as (event: unknown) => void)({
      key: 'Enter',
      target: {
        closest: () => ({ dataset: { date: '2026-12-05' } }),
      },
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    h.render();
    const label = collectElements(h.tree()).find((el) => el.props.className === 'date-range-label');
    expect(label?.props.children).toBe('2026-12-05 ~ 请选择结束日');
    const calendar = collectElements(h.tree()).find(
      (el) => typeof el.type === 'function' && el.type.name === 'RangeCalendar',
    );
    expect(calendar?.props.preview).toEqual({ start: '2026-12-05', end: '2026-12-05' });
  });

  it('commits a pointer drag range with normalized endpoints', () => {
    setupDom();
    const { h, props } = mount({ start: '', end: '' });
    (collectElements(h.tree()).find((el) => el.props.id === 'r-start')!.props
      .onFocus as () => void)();
    h.render();
    const panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    const noop = vi.fn();
    const btnDown = { dataset: { date: '2026-12-10' }, closest: () => btnDown, focus: noop };
    const btnUp = { dataset: { date: '2026-12-04' }, closest: () => btnUp, focus: noop };
    const pointerBase = { pointerId: 1, button: 0, preventDefault: noop };
    (panel!.props.onPointerDown as (event: unknown) => void)({
      ...pointerBase,
      target: btnDown,
      currentTarget: { setPointerCapture: noop },
    });
    (g.document as { elementFromPoint?: unknown }).elementFromPoint = () => btnUp;
    (panel!.props.onPointerMove as (event: unknown) => void)({
      pointerId: 1,
      clientX: 0,
      clientY: 0,
      target: btnDown,
    });
    h.render();
    const movedPanel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    (movedPanel!.props.onPointerUp as (event: unknown) => void)({
      pointerId: 1,
      clientX: 0,
      clientY: 0,
      target: btnUp,
    });
    h.render();
    expect(props.onChangeStart).toHaveBeenCalledWith('2026-12-04');
    expect(props.onChangeEnd).toHaveBeenCalledWith('2026-12-10');
  });

  it('keeps panel closed when disabled and surfaces typing errors', () => {
    setupDom();
    const { h, inputFor, props } = mount({ disabled: true });
    (inputFor('r-start')!.props.onFocus as () => void)();
    h.render();
    expect(collectElements(h.tree()).filter((el) => el.props.role === 'dialog')).toHaveLength(0);

    const enabled = mount();
    (enabled.inputFor('r-start')!.props.onChange as (event: unknown) => void)({
      target: { value: '2026-02-30' },
    });
    enabled.h.render();
    const err = collectElements(enabled.h.tree()).find(
      (el) => el.props.className === 'date-field-err',
    );
    expect(err?.props.children).toBe(
      '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-02-30」）',
    );
    expect(enabled.props.onChangeStart).not.toHaveBeenCalled();
    expect(props).toBeTruthy();
  });

  function openPanel(h: ReturnType<typeof mount>['h'], id = 'r-start') {
    const el = collectElements(h.tree()).find((item) => item.props.id === id);
    (el!.props.onFocus as () => void)();
    h.render();
    h.runEffects();
  }

  function setDraft(
    h: ReturnType<typeof mount>['h'],
    id: string,
    value: string,
  ) {
    const el = collectElements(h.tree()).find((item) => item.props.id === id);
    (el!.props.onChange as (event: unknown) => void)({ target: { value } });
    h.render();
  }

  it('keeps internal error when parent echoes the committed invalid raw text, clears on valid/empty', () => {
    setupDom();
    const { h, props } = mount();
    openPanel(h);
    setDraft(h, 'r-start', '2026-02-30');
    const errored = collectElements(h.tree()).find(
      (el) => el.props.className === 'date-field-err',
    );
    expect(errored?.props.children).toBe(
      '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-02-30」）',
    );
    const input = collectElements(h.tree()).find((el) => el.props.id === 'r-start');
    (input!.props.onBlur as (event: unknown) => void)({ relatedTarget: null });
    h.render();
    expect(props.onChangeStart).toHaveBeenCalledWith('2026-02-30');
    (h as unknown as { render: (p: typeof props) => void }).render({
      ...props,
      start: '2026-02-30',
    });
    h.runEffects();
    expect(
      collectElements(h.tree()).find((el) => el.props.className === 'date-field-err')
        ?.props.children,
    ).toBe('日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-02-30」）');

    // Enter path keeps the same error across the echoed invalid prop.
    openPanel(h);
    setDraft(h, 'r-end', '2026-02-30');
    const endInput = collectElements(h.tree()).find((el) => el.props.id === 'r-end');
    (endInput!.props.onKeyDown as (event: unknown) => void)({
      key: 'Enter',
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    h.render();
    (h as unknown as { render: (p: typeof props) => void }).render({
      ...props,
      start: '2026-02-30',
      end: '2026-02-30',
    });
    h.runEffects();
    expect(
      collectElements(h.tree())
        .filter((el) => el.props.className === 'date-field-err')
        .map((el) => el.props.children),
    ).toEqual([
      '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-02-30」）',
      '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-02-30」）',
    ]);

    // A parent reset to a valid value or empty clears the internal error.
    const startInput = collectElements(h.tree()).find((el) => el.props.id === 'r-start');
    (startInput!.props.onBlur as (event: unknown) => void)({ relatedTarget: null });
    h.render();
    (h as unknown as { render: (p: typeof props) => void }).render({
      ...props,
      start: '2026-12-05',
      end: '',
    });
    h.runEffects();
    h.render({ ...props, start: '2026-12-05', end: '' });
    const after = collectElements(h.tree());
    expect(after.find((el) => el.props.id === 'r-start')?.props.value).toBe('2026-12-05');
    expect(after.find((el) => el.props.id === 'r-end')?.props.value).toBe('');
    expect(after.filter((el) => el.props.className === 'date-field-err')).toHaveLength(0);
  });

  it('intercepts Tab inside the panel without bubbling to an outer focus trap', () => {
    setupDom();
    const { h } = mount();
    openPanel(h);
    const panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    const first = { focus: vi.fn() };
    const second = { focus: vi.fn() };
    applyRef(panel, {
      querySelectorAll: () => [first, second],
    });
    (g.document as { activeElement?: unknown }).activeElement = first;
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    (panel!.props.onKeyDown as (event: unknown) => void)({
      key: 'Tab',
      shiftKey: false,
      preventDefault,
      stopPropagation,
    });
    expect(preventDefault).toHaveBeenCalled();
    expect(stopPropagation).toHaveBeenCalled();
    expect(second.focus).toHaveBeenCalled();

    const backPrevent = vi.fn();
    const backStop = vi.fn();
    (g.document as { activeElement?: unknown }).activeElement = second;
    (panel!.props.onKeyDown as (event: unknown) => void)({
      key: 'Tab',
      shiftKey: true,
      preventDefault: backPrevent,
      stopPropagation: backStop,
    });
    expect(backPrevent).toHaveBeenCalled();
    expect(backStop).toHaveBeenCalled();
    expect(first.focus).toHaveBeenCalled();
  });

  it('restores day focus after quick month pick and month navigation, and quick pick exits calendar', () => {
    const focus = vi.fn();
    const querySelector = vi.fn(() => ({ focus }));
    const onViewChange = vi.fn();
    const onRequestDayFocus = vi.fn();
    const h = createHookHarness(RangeCalendar, {
      view: { year: 2026, month: 12 },
      today: '2026-12-29',
      selected: undefined,
      selectedIso: '',
      preview: null,
      initialFocusDay: false,
      onViewChange,
      onQuickPick: vi.fn(),
      onRequestDayFocus,
    });
    const title = collectElements(h.tree()).find(
      (el) => el.props['aria-label'] === '选择年月',
    );
    (title!.props.onClick as () => void)();
    h.render();
    const picker = collectElements(h.tree()).find(
      (el) => typeof el.type === 'function' && el.type.name === 'DateQuickPicker',
    );
    (picker!.props.onViewChange as (next: { year: number; month: number }) => void)({
      year: 2026,
      month: 3,
    });
    expect(onViewChange).toHaveBeenCalledWith({ year: 2026, month: 3 });
    expect(onRequestDayFocus).toHaveBeenCalledTimes(1);
    h.render();
    expect(
      collectElements(h.tree()).some(
        (el) => typeof el.type === 'function' && el.type.name === 'DateQuickPicker',
      ),
    ).toBe(false);

    const prev = collectElements(h.tree()).find((el) => el.props['aria-label'] === '上个月');
    const next = collectElements(h.tree()).find((el) => el.props['aria-label'] === '下个月');
    (prev!.props.onClick as () => void)();
    expect(onViewChange).toHaveBeenLastCalledWith({ year: 2026, month: 11 });
    expect(onRequestDayFocus).toHaveBeenCalledTimes(2);
    (next!.props.onClick as () => void)();
    expect(onViewChange).toHaveBeenLastCalledWith({ year: 2027, month: 1 });
    expect(onRequestDayFocus).toHaveBeenCalledTimes(3);

    // Parent effect focuses the selected/today/1st day button for the new month.
    setupDom();
    const mounted = mount();
    openPanel(mounted.h);
    const panel = collectElements(mounted.h.tree()).find((el) => el.props.role === 'dialog');
    applyRef(panel, { querySelector });
    const calendar = collectElements(mounted.h.tree()).find(
      (el) => typeof el.type === 'function' && el.type.name === 'RangeCalendar',
    );
    (calendar!.props.onViewChange as (next: { year: number; month: number }) => void)({
      year: 2030,
      month: 1,
    });
    (calendar!.props.onRequestDayFocus as () => void)();
    mounted.h.render();
    mounted.h.runEffects();
    expect(querySelector).toHaveBeenLastCalledWith('button[data-date="2030-01-01"]');
    expect(focus).toHaveBeenCalled();
  });

  it('closes the panel on outside pointerdown without partial writes and ignores inside clicks', () => {
    vi.useFakeTimers();
    const doc = setupDom();
    const { h, props } = mount();
    openPanel(h);
    const panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    const root = collectElements(h.tree()).find(
      (el) => el.props.className === 'date-range-field',
    );
    const inside = { nodeType: 1 };
    const insidePanel = { nodeType: 1 };
    const outside = { nodeType: 1 };
    applyRef(root, { contains: (node: unknown) => node === inside });
    applyRef(panel, { contains: (node: unknown) => node === insidePanel });
    // Start a pending first click, then click outside: no value is written.
    const btn = { dataset: { date: '2026-12-05' }, closest: () => btn, focus: vi.fn() };
    const noop = vi.fn();
    (panel!.props.onPointerDown as (event: unknown) => void)({
      pointerId: 1,
      button: 0,
      target: btn,
      preventDefault: noop,
      currentTarget: { setPointerCapture: noop },
    });
    (panel!.props.onPointerUp as (event: unknown) => void)({
      pointerId: 1,
      target: btn,
    });
    h.render();
    const listeners = doc.listenerFor('pointerdown');
    expect(listeners).toHaveLength(1);
    listeners[0]({ target: inside });
    listeners[0]({ target: insidePanel });
    vi.runAllTimers();
    h.render();
    expect(
      collectElements(h.tree()).filter((el) => el.props.role === 'dialog'),
    ).toHaveLength(1);
    listeners[0]({ target: outside });
    vi.runAllTimers();
    h.render();
    h.runEffects();
    expect(
      collectElements(h.tree()).filter((el) => el.props.role === 'dialog'),
    ).toHaveLength(0);
    expect(props.onChangeStart).not.toHaveBeenCalled();
    expect(props.onChangeEnd).not.toHaveBeenCalled();
    expect(doc.listenerFor('pointerdown')).toHaveLength(0);
  });

  it('commits two clicks in either order and same-day ranges, and Esc/blur/cancel write nothing', () => {
    setupDom();
    const { h, props } = mount({ start: '', end: '' });
    openPanel(h);
    const clickDay = (iso: string) => {
      const panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
      const btn = { dataset: { date: iso }, closest: () => btn, focus: vi.fn() };
      const noop = vi.fn();
      (panel!.props.onPointerDown as (event: unknown) => void)({
        pointerId: 1,
        button: 0,
        target: btn,
        preventDefault: noop,
        currentTarget: { setPointerCapture: noop },
      });
      (panel!.props.onPointerUp as (event: unknown) => void)({
        pointerId: 1,
        target: btn,
      });
      h.render();
    };

    clickDay('2026-12-10');
    expect(props.onChangeStart).not.toHaveBeenCalled();
    // Esc closes without changing values.
    const panelEsc = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    const escStop = vi.fn();
    (panelEsc!.props.onKeyDown as (event: unknown) => void)({
      key: 'Escape',
      preventDefault: vi.fn(),
      stopPropagation: escStop,
    });
    h.render();
    expect(escStop).toHaveBeenCalled();
    expect(props.onChangeStart).not.toHaveBeenCalled();
    expect(
      collectElements(h.tree()).filter((el) => el.props.role === 'dialog'),
    ).toHaveLength(0);

    // Reverse-order two clicks normalize endpoints.
    openPanel(h);
    clickDay('2026-12-10');
    clickDay('2026-12-04');
    expect(props.onChangeStart).toHaveBeenCalledWith('2026-12-04');
    expect(props.onChangeEnd).toHaveBeenCalledWith('2026-12-10');

    // Same-day two clicks form a single-day range.
    openPanel(h);
    clickDay('2026-12-04');
    clickDay('2026-12-04');
    expect(props.onChangeStart).toHaveBeenLastCalledWith('2026-12-04');
    expect(props.onChangeEnd).toHaveBeenLastCalledWith('2026-12-04');

    // Pending first click followed by input blur closes without writing.
    openPanel(h);
    clickDay('2026-12-05');
    const startInput = collectElements(h.tree()).find((el) => el.props.id === 'r-start');
    (startInput!.props.onBlur as (event: unknown) => void)({ relatedTarget: null });
    h.render();
    expect(props.onChangeStart).toHaveBeenLastCalledWith('2026-12-04');
    expect(props.onChangeEnd).toHaveBeenLastCalledWith('2026-12-04');

    // pointercancel and lostpointercapture during a drag leave values untouched.
    openPanel(h);
    const dragAndCancel = (kind: 'cancel' | 'lost') => {
      const panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
      const down = { dataset: { date: '2026-12-08' }, closest: () => down, focus: vi.fn() };
      const over = { dataset: { date: '2026-12-12' }, closest: () => over, focus: vi.fn() };
      const noop = vi.fn();
      (panel!.props.onPointerDown as (event: unknown) => void)({
        pointerId: 2,
        button: 0,
        target: down,
        preventDefault: noop,
        currentTarget: { setPointerCapture: noop },
      });
      (g.document as { elementFromPoint?: unknown }).elementFromPoint = () => over;
      (panel!.props.onPointerMove as (event: unknown) => void)({
        pointerId: 2,
        clientX: 0,
        clientY: 0,
        target: over,
      });
      const handler = kind === 'cancel' ? panel!.props.onPointerCancel : panel!.props.onLostPointerCapture;
      (handler as (event: unknown) => void)({ pointerId: 2 });
      h.render();
    };
    dragAndCancel('cancel');
    dragAndCancel('lost');
    expect(props.onChangeStart).toHaveBeenLastCalledWith('2026-12-04');
    expect(props.onChangeEnd).toHaveBeenLastCalledWith('2026-12-04');
  });

  it('emits empty on blur for required fields and shows label-specific required errors', () => {
    setupDom();
    const { h, props } = mount({
      requiredStart: true,
      requiredEnd: true,
      start: '2026-12-01',
      end: '2026-12-10',
    });
    openPanel(h);
    setDraft(h, 'r-start', '');
    const start = collectElements(h.tree()).find((el) => el.props.id === 'r-start');
    (start!.props.onBlur as (event: unknown) => void)({ relatedTarget: null });
    h.render();
    expect(props.onChangeStart).toHaveBeenCalledWith('');
    const startErr = collectElements(h.tree()).find(
      (el) => el.props.className === 'date-field-err',
    );
    expect(startErr?.props.children).toBe('计划开始日不能为空');
    expect(String(startErr?.props.children)).not.toContain('日期不能为空，请填写日期');

    setDraft(h, 'r-end', '');
    const end = collectElements(h.tree()).find((el) => el.props.id === 'r-end');
    (end!.props.onBlur as (event: unknown) => void)({ relatedTarget: null });
    h.render();
    expect(props.onChangeEnd).toHaveBeenCalledWith('');
    expect(
      collectElements(h.tree())
        .filter((el) => el.props.className === 'date-field-err')
        .map((el) => el.props.children),
    ).toEqual(['计划开始日不能为空', '计划完成日不能为空']);
  });

  it('does not submit when a day press is released outside the panel, keeping pending state', () => {
    setupDom();
    const doc = g.document as { elementFromPoint?: unknown };
    const { h, props } = mount({ start: '', end: '' });
    openPanel(h);
    const dayBtn = (iso: string) => {
      const btn = { dataset: { date: iso }, closest: () => btn, focus: vi.fn() };
      return btn;
    };
    const noop = vi.fn();
    const pointerDown = (target: unknown, id = 1) => {
      const panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
      (panel!.props.onPointerDown as (event: unknown) => void)({
        pointerId: id,
        button: 0,
        target,
        preventDefault: noop,
        currentTarget: { setPointerCapture: noop },
      });
    };
    const pointerUp = (target: unknown, id = 1) => {
      const panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
      (panel!.props.onPointerUp as (event: unknown) => void)({
        pointerId: id,
        target,
        clientX: 0,
        clientY: 0,
      });
    };
    const pendingDay = dayBtn('2026-12-05');
    pointerDown(pendingDay);
    pointerUp(pendingDay);
    h.render();
    const label = collectElements(h.tree()).find((el) => el.props.className === 'date-range-label');
    expect(label?.props.children).toBe('2026-12-05 ~ 请选择结束日');

    const outside = { closest: () => null };
    doc.elementFromPoint = () => outside;
    const dayB = dayBtn('2026-12-08');
    pointerDown(dayB, 2);
    const panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    (panel!.props.onPointerMove as (event: unknown) => void)({
      pointerId: 2,
      clientX: 0,
      clientY: 0,
      target: dayB,
    });
    pointerUp(dayB, 2);
    h.render();
    expect(props.onChangeStart).not.toHaveBeenCalled();
    expect(props.onChangeEnd).not.toHaveBeenCalled();
    expect(collectElements(h.tree()).filter((el) => el.props.role === 'dialog')).toHaveLength(1);
    expect(
      collectElements(h.tree()).find((el) => el.props.className === 'date-range-label')?.props
        .children,
    ).toBe('2026-12-05 ~ 请选择结束日');

    // Non-pending drag released outside also does not commit or start a pending pick.
    const fresh = mount({ start: '', end: '' });
    openPanel(fresh.h);
    const dayA = dayBtn('2026-12-06');
    const freshPanel = collectElements(fresh.h.tree()).find((el) => el.props.role === 'dialog');
    (freshPanel!.props.onPointerDown as (event: unknown) => void)({
      pointerId: 3,
      button: 0,
      target: dayA,
      preventDefault: noop,
      currentTarget: { setPointerCapture: noop },
    });
    (freshPanel!.props.onPointerMove as (event: unknown) => void)({
      pointerId: 3,
      clientX: 0,
      clientY: 0,
      target: dayA,
    });
    (freshPanel!.props.onPointerUp as (event: unknown) => void)({
      pointerId: 3,
      clientX: 0,
      clientY: 0,
      target: dayA,
    });
    fresh.h.render();
    expect(fresh.props.onChangeStart).not.toHaveBeenCalled();
    expect(fresh.props.onChangeEnd).not.toHaveBeenCalled();
    expect(
      collectElements(fresh.h.tree()).filter((el) => el.props.role === 'dialog'),
    ).toHaveLength(1);
    expect(
      collectElements(fresh.h.tree()).find((el) => el.props.className === 'date-range-label')
        ?.props.children,
    ).toBe('请选择日期');
  });

  it('restores the last valid saved value and parent on a single Escape after invalid blur', () => {
    setupDom();
    const { h, props } = mount();
    openPanel(h);
    setDraft(h, 'r-start', '2026-02-30');
    const input = collectElements(h.tree()).find((el) => el.props.id === 'r-start');
    (input!.props.onBlur as (event: unknown) => void)({ relatedTarget: null });
    h.render();
    expect(props.onChangeStart).toHaveBeenCalledWith('2026-02-30');
    const echoed = { ...props, start: '2026-02-30' };
    h.render(echoed);
    h.runEffects();
    expect(
      collectElements(h.tree()).find((el) => el.props.className === 'date-field-err')?.props
        .children,
    ).toBe('日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-02-30」）');

    const focused = collectElements(h.tree()).find((el) => el.props.id === 'r-start');
    (focused!.props.onFocus as () => void)();
    h.render(echoed);
    h.runEffects();
    expect(
      collectElements(h.tree()).filter((el) => el.props.role === 'dialog'),
    ).toHaveLength(1);
    const again = collectElements(h.tree()).find((el) => el.props.id === 'r-start');
    const stop = vi.fn();
    (again!.props.onKeyDown as (event: unknown) => void)({
      key: 'Escape',
      preventDefault: vi.fn(),
      stopPropagation: stop,
    });
    h.render(echoed);
    h.render({ ...props, start: '2026-12-01' });
    h.runEffects();
    expect(stop).toHaveBeenCalled();
    expect(props.onChangeStart).toHaveBeenLastCalledWith('2026-12-01');
    expect(
      collectElements(h.tree()).find((el) => el.props.id === 'r-start')?.props.value,
    ).toBe('2026-12-01');
    expect(
      collectElements(h.tree()).filter((el) => el.props.className === 'date-field-err'),
    ).toHaveLength(0);
    expect(
      collectElements(h.tree()).filter((el) => el.props.role === 'dialog'),
    ).toHaveLength(0);
  });

  it('moves focus into the calendar on ArrowDown when focus auto-opened the panel', () => {
    setupDom();
    const focus = vi.fn();
    const querySelector = vi.fn(() => ({ focus }));
    const { h } = mount();
    openPanel(h, 'r-start');
    const panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    applyRef(panel, { querySelector });
    const start = collectElements(h.tree()).find((el) => el.props.id === 'r-start');
    (start!.props.onKeyDown as (event: unknown) => void)({
      key: 'ArrowDown',
      preventDefault: vi.fn(),
    });
    h.render();
    h.runEffects();
    expect(querySelector).toHaveBeenLastCalledWith('button[data-date="2026-12-01"]');
    expect(focus).toHaveBeenCalled();

    const fresh = mount({ start: '', end: '2026-12-10' });
    openPanel(fresh.h, 'r-end');
    const endPanel = collectElements(fresh.h.tree()).find((el) => el.props.role === 'dialog');
    const endFocus = vi.fn();
    const endQuery = vi.fn(() => ({ focus: endFocus }));
    applyRef(endPanel, { querySelector: endQuery });
    const end = collectElements(fresh.h.tree()).find((el) => el.props.id === 'r-end');
    (end!.props.onKeyDown as (event: unknown) => void)({
      key: 'ArrowDown',
      preventDefault: vi.fn(),
    });
    fresh.h.render();
    fresh.h.runEffects();
    expect(endQuery).toHaveBeenLastCalledWith('button[data-date="2026-12-10"]');
    expect(endFocus).toHaveBeenCalled();

    // Closed panel: ArrowDown still opens with the existing autofocus behavior.
    const closed = mount({ start: '', end: '' });
    const closedInput = collectElements(closed.h.tree()).find((el) => el.props.id === 'r-start');
    (closedInput!.props.onKeyDown as (event: unknown) => void)({
      key: 'ArrowDown',
      preventDefault: vi.fn(),
    });
    closed.h.render();
    closed.h.runEffects();
    const calendar = collectElements(closed.h.tree()).find(
      (el) => typeof el.type === 'function' && el.type.name === 'RangeCalendar',
    );
    expect(calendar?.props.initialFocusDay).toBe(true);
  });
  it('closes the panel without changing values when the window resizes or scrolls', () => {
    const doc = setupDom();
    const { h, props } = mount();
    openPanel(h);
    const resizeListeners = (doc as unknown as {
      windowListenerFor: (type: string) => ((event: unknown) => void)[];
    }).windowListenerFor('resize');
    expect(resizeListeners).toHaveLength(1);
    resizeListeners[0]({});
    h.render();
    h.runEffects();
    expect(
      collectElements(h.tree()).filter((el) => el.props.role === 'dialog'),
    ).toHaveLength(0);
    expect(props.onChangeStart).not.toHaveBeenCalled();
    expect(props.onChangeEnd).not.toHaveBeenCalled();

    const scrolled = mount();
    openPanel(scrolled.h);
    const scrollListeners = (doc as unknown as {
      windowListenerFor: (type: string) => ((event: unknown) => void)[];
    }).windowListenerFor('scroll');
    expect(scrollListeners).toHaveLength(1);
    scrollListeners[0]({});
    scrolled.h.render();
    scrolled.h.runEffects();
    expect(
      collectElements(scrolled.h.tree()).filter((el) => el.props.role === 'dialog'),
    ).toHaveLength(0);
    expect(scrolled.props.onChangeStart).not.toHaveBeenCalled();
    expect(scrolled.props.onChangeEnd).not.toHaveBeenCalled();
  });

  it('reports range commits for quick pick, clear and two clicks, and never on pending cancel or release outside', () => {
    vi.useFakeTimers();
    const doc = setupDom();
    const onRangeCommit = vi.fn();
    const onFieldCommit = vi.fn();
    const { h } = mount({ start: '', end: '', onRangeCommit, onFieldCommit });
    const calendar = () =>
      collectElements(h.tree()).find(
        (el) => typeof el.type === 'function' && el.type.name === 'RangeCalendar',
      );
    openPanel(h);
    (calendar()!.props.onQuickPick as (iso: string) => void)('2026-12-20');
    h.render();
    expect(onRangeCommit).toHaveBeenLastCalledWith('2026-12-20', '2026-12-20');
    openPanel(h);
    (calendar()!.props.onQuickPick as (iso: string) => void)('');
    h.render();
    expect(onRangeCommit).toHaveBeenLastCalledWith('', '');

    const clickDay = (iso: string) => {
      const panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
      const btn = { dataset: { date: iso }, closest: () => btn, focus: vi.fn() };
      const noop = vi.fn();
      (panel!.props.onPointerDown as (event: unknown) => void)({
        pointerId: 1,
        button: 0,
        target: btn,
        preventDefault: noop,
        currentTarget: { setPointerCapture: noop },
      });
      (panel!.props.onPointerUp as (event: unknown) => void)({
        pointerId: 1,
        target: btn,
      });
      h.render();
    };
    openPanel(h);
    clickDay('2026-12-06');
    expect(onRangeCommit).toHaveBeenCalledTimes(2);
    clickDay('2026-12-04');
    expect(onRangeCommit).toHaveBeenLastCalledWith('2026-12-04', '2026-12-06');
    expect(onRangeCommit).toHaveBeenCalledTimes(3);

    openPanel(h);
    clickDay('2026-12-05');
    const escPanel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    (escPanel!.props.onKeyDown as (event: unknown) => void)({
      key: 'Escape',
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    h.render();
    expect(onRangeCommit).toHaveBeenCalledTimes(3);

    openPanel(h);
    clickDay('2026-12-05');
    const outsidePanel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    const root = collectElements(h.tree()).find(
      (el) => el.props.className === 'date-range-field',
    );
    applyRef(root, { contains: () => false });
    applyRef(outsidePanel, { contains: () => false });
    const listeners = doc.listenerFor('pointerdown');
    listeners[listeners.length - 1]({ target: { nodeType: 1 } });
    vi.runAllTimers();
    h.render();
    expect(onRangeCommit).toHaveBeenCalledTimes(3);

    openPanel(h);
    const dragPanel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    const down = { dataset: { date: '2026-12-08' }, closest: () => down, focus: vi.fn() };
    const over = { dataset: { date: '2026-12-12' }, closest: () => over, focus: vi.fn() };
    const outside = { closest: () => null };
    const noop = vi.fn();
    (dragPanel!.props.onPointerDown as (event: unknown) => void)({
      pointerId: 2,
      button: 0,
      target: down,
      preventDefault: noop,
      currentTarget: { setPointerCapture: noop },
    });
    (g.document as { elementFromPoint?: unknown }).elementFromPoint = () => over;
    (dragPanel!.props.onPointerMove as (event: unknown) => void)({
      pointerId: 2,
      clientX: 0,
      clientY: 0,
      target: over,
    });
    (g.document as { elementFromPoint?: unknown }).elementFromPoint = () => outside;
    (dragPanel!.props.onPointerUp as (event: unknown) => void)({
      pointerId: 2,
      target: outside,
    });
    h.render();
    expect(onRangeCommit).toHaveBeenCalledTimes(3);
    expect(onFieldCommit).not.toHaveBeenCalled();
  });

  it('reports valid field commits on blur and Enter, skipping invalid and restore paths', () => {
    setupDom();
    const onFieldCommit = vi.fn();
    const onRangeCommit = vi.fn();
    const { h } = mount({ onFieldCommit, onRangeCommit });
    const input = (id: string) =>
      collectElements(h.tree()).find((el) => el.props.id === id);
    const enter = (id: string) =>
      (input(id)!.props.onKeyDown as (event: unknown) => void)({
        key: 'Enter',
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });

    setDraft(h, 'r-start', '2026-12-05');
    enter('r-start');
    h.render();
    expect(onFieldCommit).toHaveBeenLastCalledWith('start', '2026-12-05');
    expect(onRangeCommit).not.toHaveBeenCalled();

    onFieldCommit.mockClear();
    setDraft(h, 'r-start', 'bad');
    enter('r-start');
    h.render();
    expect(onFieldCommit).not.toHaveBeenCalled();

    openPanel(h);
    (input('r-start')!.props.onKeyDown as (event: unknown) => void)({
      key: 'Escape',
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    h.render();
    expect(onFieldCommit).not.toHaveBeenCalled();

    setDraft(h, 'r-end', '2026-12-08');
    (input('r-end')!.props.onBlur as (event: unknown) => void)({ relatedTarget: null });
    h.render();
    expect(onFieldCommit).toHaveBeenLastCalledWith('end', '2026-12-08');

    setDraft(h, 'r-end', '');
    (input('r-end')!.props.onBlur as (event: unknown) => void)({ relatedTarget: null });
    h.render();
    expect(onFieldCommit).toHaveBeenLastCalledWith('end', '');
  });

  it('skips onFieldCommit for untouched blur, fires on Enter and once per real change', () => {
    setupDom();
    const onFieldCommit = vi.fn();
    const { h } = mount({ onFieldCommit });
    const input = (id: string) =>
      collectElements(h.tree()).find((el) => el.props.id === id);
    const blur = (id: string) =>
      (input(id)!.props.onBlur as (event: unknown) => void)({ relatedTarget: null });
    const enter = (id: string) =>
      (input(id)!.props.onKeyDown as (event: unknown) => void)({
        key: 'Enter',
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });

    blur('r-start');
    h.render();
    blur('r-end');
    h.render();
    expect(onFieldCommit).not.toHaveBeenCalled();

    enter('r-end');
    h.render();
    expect(onFieldCommit).toHaveBeenCalledTimes(1);
    expect(onFieldCommit).toHaveBeenLastCalledWith('end', '2026-12-10');
    onFieldCommit.mockClear();

    setDraft(h, 'r-end', '2026-12-08');
    enter('r-end');
    h.render();
    expect(onFieldCommit).toHaveBeenCalledTimes(1);
    expect(onFieldCommit).toHaveBeenLastCalledWith('end', '2026-12-08');

    blur('r-end');
    h.render();
    expect(onFieldCommit).toHaveBeenCalledTimes(1);

    setDraft(h, 'r-start', '2026-12-03');
    blur('r-start');
    h.render();
    expect(onFieldCommit).toHaveBeenCalledTimes(2);
    expect(onFieldCommit).toHaveBeenLastCalledWith('start', '2026-12-03');
  });

  it('keeps input-anchored placement when no calendarAnchor is provided', () => {
    setupDom();
    const { h, inputFor } = mount();
    (inputFor('r-start')!.props.onFocus as () => void)();
    h.render();
    const panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    applyRef(panel, { getBoundingClientRect: () => ({ height: 290 }) });
    h.runEffects();
    h.render();
    const dialog = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    expect(dialog?.props.style).toEqual({ left: 100, top: 44 });
  });

  it('anchors the calendar to an external rect and repositions when the key changes', () => {
    setupDom();
    const win = g.window as { innerWidth: number; innerHeight: number };
    win.innerWidth = 1440;
    win.innerHeight = 900;
    let pop = { left: 843, right: 1163, top: 795, bottom: 871 };
    const { h, props, inputFor } = mount({
      calendarAnchor: () => pop,
      calendarAnchorKey: 'a',
    });
    (inputFor('r-start')!.props.onFocus as () => void)();
    h.render();
    let panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    applyRef(panel, { getBoundingClientRect: () => ({ height: 290 }) });
    h.runEffects();
    h.render();
    let dialog = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    expect(dialog?.props.style).toEqual({ left: 843, top: 501 });

    pop = { left: 100, right: 420, top: 200, bottom: 276 };
    h.render({ ...props, calendarAnchor: () => pop, calendarAnchorKey: 'b' });
    panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    applyRef(panel, { getBoundingClientRect: () => ({ height: 290 }) });
    h.runEffects();
    h.render({ ...props, calendarAnchor: () => pop, calendarAnchorKey: 'b' });
    dialog = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    expect(dialog?.props.style).toEqual({ left: 100, top: 280 });

    pop = { left: 1250, right: 1570, top: 200, bottom: 276 };
    h.render({ ...props, calendarAnchor: () => pop, calendarAnchorKey: 'c' });
    panel = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    applyRef(panel, { getBoundingClientRect: () => ({ height: 290 }) });
    h.runEffects();
    h.render({ ...props, calendarAnchor: () => pop, calendarAnchorKey: 'c' });
    dialog = collectElements(h.tree()).find((el) => el.props.role === 'dialog');
    expect(dialog?.props.style).toEqual({ left: 1322, top: 280 });
  });

  it('suppresses blur commit after cancelRef cancel until typing resumes', () => {
    setupDom();
    const onFieldCommit = vi.fn();
    const cancelRef = { current: null as (() => void) | null };
    const { h } = mount({ onFieldCommit, cancelRef });
    const input = (id: string) =>
      collectElements(h.tree()).find((el) => el.props.id === id);
    const blur = (id: string) =>
      (input(id)!.props.onBlur as (event: unknown) => void)({ relatedTarget: null });
    openPanel(h);
    setDraft(h, 'r-start', '2026-12-03');
    expect(typeof cancelRef.current).toBe('function');
    cancelRef.current!();
    blur('r-start');
    h.render();
    expect(onFieldCommit).not.toHaveBeenCalled();

    setDraft(h, 'r-start', '2026-12-04');
    blur('r-start');
    h.render();
    expect(onFieldCommit).toHaveBeenCalledTimes(1);
    expect(onFieldCommit).toHaveBeenLastCalledWith('start', '2026-12-04');
  });

  it('commits blur normally when no cancelRef prop is supplied', () => {
    setupDom();
    const onFieldCommit = vi.fn();
    const { h } = mount({ onFieldCommit });
    openPanel(h);
    setDraft(h, 'r-start', '2026-12-03');
    const input = collectElements(h.tree()).find((el) => el.props.id === 'r-start');
    (input!.props.onBlur as (event: unknown) => void)({ relatedTarget: null });
    h.render();
    expect(onFieldCommit).toHaveBeenCalledTimes(1);
    expect(onFieldCommit).toHaveBeenLastCalledWith('start', '2026-12-03');
  });

});

describe('rangePanelPosition', () => {
  it('keeps below placement and horizontal clamp when it fits', () => {
    expect(
      rangePanelPosition({ left: 100, right: 200, top: 20, bottom: 40 }, 1200, 900, 300),
    ).toEqual({ left: 100, top: 44 });
    expect(
      rangePanelPosition({ left: 1000, right: 1080, top: 20, bottom: 40 }, 1200, 900, 300),
    ).toEqual({ left: 832, top: 44 });
  });

  it('flips above when below overflows and clamps within the viewport', () => {
    expect(
      rangePanelPosition({ left: 100, right: 200, top: 820, bottom: 848 }, 1200, 900, 180),
    ).toEqual({ left: 100, top: 636 });
    expect(
      rangePanelPosition({ left: 100, right: 200, top: 120, bottom: 148 }, 1200, 900, 800),
    ).toEqual({ left: 100, top: 92 });
    expect(
      rangePanelPosition({ left: 100, right: 200, top: 10, bottom: 30 }, 1200, 400, 500),
    ).toEqual({ left: 100, top: 8 });
  });
});
