import * as React from 'react';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import Collapse, { type CollapseProps } from './Collapse';

type El = ReactElement<Record<string, unknown>>;

const internals = (
  React as unknown as {
    __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED: {
      ReactCurrentDispatcher: { current: unknown };
    };
  }
).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;

function invoke(props: CollapseProps): El {
  const prev = internals.ReactCurrentDispatcher.current;
  internals.ReactCurrentDispatcher.current = { useId: () => ':r0:' };
  try {
    return (Collapse as unknown as (p: CollapseProps) => El)(props);
  } finally {
    internals.ReactCurrentDispatcher.current = prev;
  }
}

function collect(node: ReactNode, out: El[] = []): El[] {
  if (Array.isArray(node)) {
    for (const child of node) collect(child, out);
  } else if (isValidElement(node)) {
    const el = node as El;
    out.push(el);
    collect(el.props.children as ReactNode, out);
  }
  return out;
}

function tree(props: CollapseProps) {
  const element = invoke(props);
  const elements = collect(element);
  const button = elements.find(
    (el) => el.type === 'button' && String(el.props.className).includes('collapse-toggle'),
  )!;
  const chev = elements.find((el) => el.props.className === 'collapse-chev')!;
  const body = elements.find((el) => el.props.className === 'collapse-body');
  return { element, elements, button, chev, body };
}

describe('Collapse', () => {
  it('renders expanded by default with linked aria-controls and body', () => {
    const html = renderToStaticMarkup(
      <Collapse
        title="标题"
        meta="说明"
        actions={<button type="button">导出</button>}
        open
        onToggle={() => {}}
        label="块"
      >
        <p>内容</p>
      </Collapse>,
    );

    expect(html).toContain('aria-label="块"');
    expect(html).toContain('class="collapse"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('▾');
    expect(html).toContain('aria-controls="');
    const controls = /aria-controls="([^"]+)"/.exec(html)?.[1];
    const bodyId = /<div id="([^"]+)" class="collapse-body">/.exec(html)?.[1];
    expect(controls).toBeTruthy();
    expect(bodyId).toBe(controls);
    expect(html).toContain('标题');
    expect(html).toContain('说明');
    expect(html).toContain('导出');
    expect(html).toContain('<p>内容</p>');
  });

  it('click collapses and re-expands content, chevron and aria-expanded', () => {
    let open = true;
    const onToggle = vi.fn(() => {
      open = !open;
    });
    const props = (): CollapseProps => ({
      title: '标题',
      open,
      onToggle,
      children: <p>内容</p>,
    });

    let rendered = tree(props());
    expect(rendered.body).toBeDefined();
    expect(rendered.chev.props.children).toBe('▾');
    expect(rendered.button.props['aria-expanded']).toBe(true);
    expect(rendered.elements.some((el) => el.type === 'p')).toBe(true);

    (rendered.button.props.onClick as () => void)();
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(open).toBe(false);

    rendered = tree(props());
    expect(rendered.element.props.className).toContain('is-collapsed');
    expect(rendered.button.props['aria-expanded']).toBe(false);
    expect(rendered.chev.props.children).toBe('▸');
    expect(rendered.body).toBeUndefined();
    expect(rendered.elements.some((el) => el.type === 'p')).toBe(false);

    (rendered.button.props.onClick as () => void)();
    expect(onToggle).toHaveBeenCalledTimes(2);
    expect(open).toBe(true);

    rendered = tree(props());
    expect(rendered.element.props.className).not.toContain('is-collapsed');
    expect(rendered.button.props['aria-expanded']).toBe(true);
    expect(rendered.chev.props.children).toBe('▾');
    expect(rendered.body).toBeDefined();
    expect(rendered.elements.some((el) => el.type === 'p')).toBe(true);
  });

  it('actions button runs its handler without toggling, and actions stop propagation', () => {
    const onAction = vi.fn();
    const onToggle = vi.fn();
    const rendered = tree({
      title: '标题',
      open: true,
      onToggle,
      actions: (
        <button type="button" onClick={onAction}>
          导出
        </button>
      ),
      children: <p>内容</p>,
    });

    const actionsWrap = rendered.elements.find(
      (el) => el.props.className === 'collapse-actions',
    )!;
    const stopPropagation = vi.fn();
    (actionsWrap.props.onClick as (e: { stopPropagation: () => void }) => void)({
      stopPropagation,
    });
    expect(stopPropagation).toHaveBeenCalledTimes(1);

    const actionButton = rendered.elements.find(
      (el) => el.type === 'button' && el.props.className === undefined,
    )!;
    (actionButton.props.onClick as () => void)();
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('toggle is a native button so Enter activates it', () => {
    const rendered = tree({ title: '标题', open: true, onToggle: () => {}, children: null });
    expect(rendered.button.type).toBe('button');
    expect(rendered.button.props.type).toBe('button');
  });
});
