import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import DateRangeField from './DateRangeField';
import InlineDateRange, { inlineRangePosition } from './InlineDateRange';
import { collectElements, createHookHarness, type TestElement } from '../test-utils/hookHarness';

function applyRef(el: TestElement | undefined, value: unknown) {
  if (!el) throw new Error('ref target not found');
  const ref =
    (el as unknown as { ref?: unknown }).ref ??
    (el.props as unknown as { ref?: unknown }).ref;
  if (typeof ref === 'function') (ref as (next: unknown) => void)(value);
  else if (ref && typeof ref === 'object') (ref as { current: unknown }).current = value;
}

const baseProps = {
  id: 'inline-range',
  anchorId: 'anchor-field',
  startLabel: '计划开始日',
  endLabel: '计划完成日',
  startId: 'inline-start',
  endId: 'inline-end',
  start: '2026-12-01',
  end: '2026-12-10',
  onChangeStart: vi.fn(),
  onChangeEnd: vi.fn(),
  onRangeCommit: vi.fn(),
  onFieldCommit: vi.fn(),
  onClose: vi.fn(),
};

describe('inlineRangePosition', () => {
  it('keeps below placement and clamps horizontally within the viewport', () => {
    expect(
      inlineRangePosition({ left: 100, right: 200, top: 20, bottom: 40 }, 1200, 900, 320, 120),
    ).toEqual({ left: 100, top: 44 });
    expect(
      inlineRangePosition({ left: 1000, right: 1080, top: 20, bottom: 40 }, 1200, 900, 320, 120),
    ).toEqual({ left: 872, top: 44 });
    expect(
      inlineRangePosition({ left: -20, right: 60, top: 20, bottom: 40 }, 1200, 900, 320, 120),
    ).toEqual({ left: 8, top: 44 });
  });

  it('flips above when below overflows and clamps within the viewport', () => {
    expect(
      inlineRangePosition({ left: 100, right: 200, top: 820, bottom: 848 }, 1200, 900, 320, 120),
    ).toEqual({ left: 100, top: 696 });
    expect(
      inlineRangePosition({ left: 100, right: 200, top: 10, bottom: 30 }, 1200, 400, 320, 500),
    ).toEqual({ left: 100, top: 8 });
  });
});

describe('InlineDateRange', () => {
  const g = globalThis as unknown as {
    window?: unknown;
    document?: unknown;
    ResizeObserver?: unknown;
  };
  const savedWindow = g.window;
  const savedDocument = g.document;
  const savedResizeObserver = g.ResizeObserver;
  afterEach(() => {
    g.window = savedWindow;
    g.document = savedDocument;
    g.ResizeObserver = savedResizeObserver;
  });

  it('renders the shared DateRangeField with labels, ids and callbacks', () => {
    const onRangeCommit = vi.fn();
    const onFieldCommit = vi.fn();
    const h = createHookHarness(InlineDateRange, {
      ...baseProps,
      requiredStart: true,
      requiredEnd: true,
      errorStart: '计划开始日不能为空',
      onRangeCommit,
      onFieldCommit,
    });
    const root = collectElements(h.tree()).find((el) => el.props.className === 'inline-range-pop');
    expect(root?.props.id).toBe('inline-range');
    expect(root?.props.role).toBe('dialog');
    const field = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(field?.props.start).toBe('2026-12-01');
    expect(field?.props.end).toBe('2026-12-10');
    expect(field?.props.startLabel).toBe('计划开始日');
    expect(field?.props.endLabel).toBe('计划完成日');
    expect(field?.props.startId).toBe('inline-start');
    expect(field?.props.endId).toBe('inline-end');
    expect(field?.props.requiredStart).toBe(true);
    expect(field?.props.requiredEnd).toBe(true);
    expect(field?.props.errorStart).toBe('计划开始日不能为空');
    expect(field?.props.onRangeCommit).toBe(onRangeCommit);
    expect(field?.props.onFieldCommit).toBe(onFieldCommit);
    const html = renderToStaticMarkup(<InlineDateRange {...baseProps} />);
    expect(html).toContain('class="inline-range-pop"');
    expect(html).toContain('id="inline-range"');
  });

  it('closes on Escape capture and ignores other keys', () => {
    const onClose = vi.fn();
    const h = createHookHarness(InlineDateRange, { ...baseProps, onClose });
    const root = collectElements(h.tree()).find((el) => el.props.className === 'inline-range-pop');
    const keydown = root?.props.onKeyDownCapture as (event: unknown) => void;
    const other = { key: 'Enter', preventDefault: vi.fn(), stopPropagation: vi.fn() };
    keydown(other);
    expect(onClose).not.toHaveBeenCalled();
    const esc = { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() };
    keydown(esc);
    expect(esc.preventDefault).toHaveBeenCalled();
    expect(esc.stopPropagation).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('focuses the initial box and closes on outside mousedown ignoring popup, calendar and anchor', () => {
    const listeners = new Map<string, Set<(event: unknown) => void>>();
    const startEl = { focus: vi.fn() };
    const endEl = { focus: vi.fn() };
    const anchor = { contains: (node: unknown) => node === 'anchor-node' };
    const byId: Record<string, unknown> = {
      'anchor-field': anchor,
      'inline-start': startEl,
      'inline-end': endEl,
    };
    g.window = {
      innerWidth: 1200,
      innerHeight: 800,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    g.document = {
      body: { nodeType: 1 },
      getElementById: (id: string) => byId[id] ?? null,
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners.get(type)?.delete(fn);
      },
    };
    const onClose = vi.fn();
    const h = createHookHarness(InlineDateRange, {
      ...baseProps,
      initialFocus: 'end',
      onClose,
    });
    const root = collectElements(h.tree()).find((el) => el.props.className === 'inline-range-pop');
    const inside = { nodeType: 1 };
    applyRef(root, { contains: (node: unknown) => node === inside });
    h.render();
    h.runEffects();
    expect(endEl.focus).toHaveBeenCalledTimes(1);
    expect(startEl.focus).not.toHaveBeenCalled();

    const docs = Array.from(listeners.get('mousedown') ?? []);
    expect(docs).toHaveLength(1);
    const calendar = { closest: (selector: string) => (selector === '.date-range-cal' ? {} : null) };
    docs[0]({ target: inside });
    docs[0]({ target: calendar });
    docs[0]({ target: 'anchor-node' });
    expect(onClose).not.toHaveBeenCalled();
    docs[0]({ target: { closest: () => null } });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('anchors the range calendar to the pop and recalculates on scroll and height changes', () => {
    let anchorRect = { left: 843, right: 943, top: 756, bottom: 791, width: 100, height: 35 };
    let popRect = { left: 843, right: 1163, top: 795, bottom: 871, width: 320, height: 76 };
    const winListeners = new Map<string, Set<(event: unknown) => void>>();
    const anchor = { getBoundingClientRect: () => anchorRect };
    const startInput = { focus: vi.fn() };
    const endInput = { focus: vi.fn() };
    g.window = {
      innerWidth: 1440,
      innerHeight: 900,
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        winListeners.get(type)?.delete(fn);
      },
    };
    g.document = {
      body: { nodeType: 1 },
      getElementById: (id: string) =>
        id === 'anchor-field' ? anchor : id === 'inline-start' ? startInput : id === 'inline-end' ? endInput : null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    let roCallback: (() => void) | null = null;
    const observed: unknown[] = [];
    class FakeResizeObserver {
      constructor(callback: () => void) {
        roCallback = callback;
      }
      observe(el: unknown) {
        observed.push(el);
      }
      disconnect() {}
    }
    g.ResizeObserver = FakeResizeObserver;

    const h = createHookHarness(InlineDateRange, baseProps);
    let root = collectElements(h.tree()).find((el) => el.props.className === 'inline-range-pop');
    applyRef(root, {
      getBoundingClientRect: () => popRect,
      offsetWidth: 320,
      offsetHeight: 76,
    });
    h.runEffects();
    h.render();
    root = collectElements(h.tree()).find((el) => el.props.className === 'inline-range-pop');
    expect(root?.props.style).toEqual({ left: 843, top: 795 });
    expect(observed.length).toBeGreaterThan(0);

    let fieldEl = collectElements(h.tree()).find((el) => el.type === DateRangeField)!;
    const fh = createHookHarness(
      DateRangeField,
      fieldEl.props as unknown as Parameters<typeof DateRangeField>[0],
    );
    const openCalendar = () => {
      const startEl = collectElements(fh.tree()).find((el) => el.props.id === 'inline-start');
      (startEl!.props.onFocus as () => void)();
      fh.render(fieldEl.props as unknown as Parameters<typeof DateRangeField>[0]);
      const dialog = collectElements(fh.tree()).find((el) => el.props.role === 'dialog');
      applyRef(dialog, { getBoundingClientRect: () => ({ height: 290 }) });
      fh.runEffects();
      fh.render(fieldEl.props as unknown as Parameters<typeof DateRangeField>[0]);
      return collectElements(fh.tree()).find((el) => el.props.role === 'dialog');
    };
    let dialog = openCalendar();
    expect(dialog?.props.style).toEqual({ left: 843, top: 501 });

    anchorRect = { left: 100, right: 200, top: 200, bottom: 236, width: 100, height: 36 };
    popRect = { left: 100, right: 420, top: 240, bottom: 316, width: 320, height: 76 };
    for (const fn of Array.from(winListeners.get('scroll') ?? [])) fn({});
    h.render();
    root = collectElements(h.tree()).find((el) => el.props.className === 'inline-range-pop');
    expect(root?.props.style).toEqual({ left: 100, top: 240 });
    fieldEl = collectElements(h.tree()).find((el) => el.type === DateRangeField)!;
    fh.render(fieldEl.props as unknown as Parameters<typeof DateRangeField>[0]);
    dialog = collectElements(fh.tree()).find((el) => el.props.role === 'dialog');
    applyRef(dialog, { getBoundingClientRect: () => ({ height: 290 }) });
    fh.runEffects();
    fh.render(fieldEl.props as unknown as Parameters<typeof DateRangeField>[0]);
    dialog = collectElements(fh.tree()).find((el) => el.props.role === 'dialog');
    expect(dialog?.props.style).toEqual({ left: 100, top: 320 });

    anchorRect = { left: 843, right: 943, top: 756, bottom: 791, width: 100, height: 35 };
    popRect = { left: 843, right: 1163, top: 611, bottom: 752, width: 320, height: 141 };
    roCallback!();
    h.render();
    root = collectElements(h.tree()).find((el) => el.props.className === 'inline-range-pop');
    expect(root?.props.style).toEqual({ left: 843, top: 611 });
    fieldEl = collectElements(h.tree()).find((el) => el.type === DateRangeField)!;
    fh.render(fieldEl.props as unknown as Parameters<typeof DateRangeField>[0]);
    dialog = collectElements(fh.tree()).find((el) => el.props.role === 'dialog');
    applyRef(dialog, { getBoundingClientRect: () => ({ height: 290 }) });
    fh.runEffects();
    fh.render(fieldEl.props as unknown as Parameters<typeof DateRangeField>[0]);
    dialog = collectElements(fh.tree()).find((el) => el.props.role === 'dialog');
    expect(dialog?.props.style).toEqual({ left: 843, top: 317 });
  });
});

describe('InlineDateRange cancellation', () => {
  const g = globalThis as unknown as {
    window?: unknown;
    document?: unknown;
    ResizeObserver?: unknown;
  };
  const savedWindow = g.window;
  const savedDocument = g.document;
  const savedResizeObserver = g.ResizeObserver;
  afterEach(() => {
    g.window = savedWindow;
    g.document = savedDocument;
    g.ResizeObserver = savedResizeObserver;
  });

  function setupDom() {
    const listeners = new Map<string, Set<(event: unknown) => void>>();
    const anchor = { contains: (node: unknown) => node === 'anchor-node' };
    g.window = {
      innerWidth: 1200,
      innerHeight: 800,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    g.document = {
      body: { nodeType: 1 },
      getElementById: (id: string) => (id === 'anchor-field' ? anchor : null),
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners.get(type)?.delete(fn);
      },
    };
    return {
      docListeners: (type: string) => Array.from(listeners.get(type) ?? []),
    };
  }

  function mountChain() {
    const onClose = vi.fn();
    const onFieldCommit = vi.fn();
    const h = createHookHarness(InlineDateRange, {
      ...baseProps,
      onChangeStart: vi.fn(),
      onChangeEnd: vi.fn(),
      onRangeCommit: vi.fn(),
      onFieldCommit,
      onClose,
    });
    const rootEl = collectElements(h.tree()).find(
      (el) => el.props.className === 'inline-range-pop',
    );
    applyRef(rootEl, {
      getBoundingClientRect: () => ({
        left: 100,
        right: 420,
        top: 44,
        bottom: 120,
        width: 320,
        height: 76,
      }),
      contains: () => false,
      offsetWidth: 320,
      offsetHeight: 76,
    });
    h.runEffects();
    h.render();
    const root = collectElements(h.tree()).find(
      (el) => el.props.className === 'inline-range-pop',
    )!;
    const fieldEl = collectElements(h.tree()).find((el) => el.type === DateRangeField)!;
    const fieldProps = fieldEl.props as unknown as Parameters<typeof DateRangeField>[0];
    const field = createHookHarness(DateRangeField, fieldProps);
    return { root, field, fieldProps, onClose, onFieldCommit };
  }

  function cancelTypedStart(
    chain: ReturnType<typeof mountChain>,
    trigger: () => void,
  ) {
    const { field, fieldProps, onClose, onFieldCommit } = chain;
    const inputFor = (id: string) =>
      collectElements(field.tree()).find((el) => el.props.id === id);
    (inputFor('inline-start')!.props.onFocus as () => void)();
    field.render(fieldProps);
    expect(
      collectElements(field.tree()).some((el) => el.props.role === 'dialog'),
    ).toBe(true);
    (inputFor('inline-start')!.props.onChange as (event: unknown) => void)({
      target: { value: '2026-12-03' },
    });
    field.render(fieldProps);
    let openWhenCloseCalled: boolean | null = null;
    onClose.mockImplementation(() => {
      const rendered = field.render(fieldProps);
      openWhenCloseCalled = collectElements(rendered).some(
        (el) => el.props.role === 'dialog',
      );
      const blurInput = collectElements(rendered).find(
        (el) => el.props.id === 'inline-start',
      );
      (blurInput!.props.onBlur as (event: unknown) => void)({ relatedTarget: null });
      field.render(fieldProps);
    });
    trigger();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(openWhenCloseCalled).toBe(false);
    expect(onFieldCommit).not.toHaveBeenCalled();
  }

  it('cancels the field before closing on Escape capture and suppresses blur commit', () => {
    setupDom();
    const chain = mountChain();
    cancelTypedStart(chain, () => {
      (chain.root.props.onKeyDownCapture as (event: unknown) => void)({
        key: 'Escape',
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
    });
  });

  it('cancels the field before closing on outside mousedown and suppresses blur commit', () => {
    const dom = setupDom();
    const chain = mountChain();
    cancelTypedStart(chain, () => {
      const listeners = dom.docListeners('mousedown');
      expect(listeners.length).toBeGreaterThan(0);
      for (const listener of listeners) listener({ target: { closest: () => null } });
    });
  });

  it('cancels typed input on anchor mousedown without onClose and suppresses blur commit', () => {
    const dom = setupDom();
    const { field, fieldProps, onClose, onFieldCommit } = mountChain();
    const inputFor = (id: string) =>
      collectElements(field.tree()).find((el) => el.props.id === id);
    (inputFor('inline-start')!.props.onFocus as () => void)();
    field.render(fieldProps);
    (inputFor('inline-start')!.props.onChange as (event: unknown) => void)({
      target: { value: '2026-12-03' },
    });
    field.render(fieldProps);
    const listeners = dom.docListeners('mousedown');
    expect(listeners.length).toBeGreaterThan(0);
    for (const listener of listeners) listener({ target: 'anchor-node' });
    expect(onClose).not.toHaveBeenCalled();
    const rendered = field.render(fieldProps);
    expect(
      collectElements(rendered).some((el) => el.props.role === 'dialog'),
    ).toBe(false);
    const input = collectElements(rendered).find((el) => el.props.id === 'inline-start');
    (input!.props.onBlur as (event: unknown) => void)({ relatedTarget: null });
    field.render(fieldProps);
    expect(onFieldCommit).not.toHaveBeenCalled();
  });
});
