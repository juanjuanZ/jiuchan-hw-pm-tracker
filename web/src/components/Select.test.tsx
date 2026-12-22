import { isValidElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import Select, { type SelectOption, type SelectProps } from './Select';
import {
  collectElements,
  createHookHarness,
  type TestElement,
} from '../test-utils/hookHarness';

const options: SelectOption[] = [
  { value: 'a', label: '甲' },
  { value: 'b', label: '乙' },
];

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) {
    return textOf((node as TestElement).props.children as ReactNode);
  }
  return '';
}

function renderSelect(overrides: Partial<SelectProps> = {}) {
  const props: SelectProps = {
    id: 'sel',
    value: '',
    options,
    onChange: vi.fn(),
    ...overrides,
  };
  const harness = createHookHarness(Select, props);
  return { ...harness, props, onChange: props.onChange as ReturnType<typeof vi.fn> };
}

function trigger(tree: TestElement): TestElement {
  const found = collectElements(tree).find(
    (el) => el.type === 'button' && el.props.role === 'combobox',
  );
  if (!found) throw new Error('combobox trigger not found');
  return found;
}

function popup(tree: TestElement): TestElement | undefined {
  return collectElements(tree).find((el) => el.props.role === 'listbox');
}

function optionEls(tree: TestElement): TestElement[] {
  const pop = popup(tree);
  if (!pop) return [];
  return collectElements(pop).filter((el) => el.props.role === 'option');
}

function keyEvent(key: string) {
  return {
    key,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  };
}

function openByClick(h: ReturnType<typeof renderSelect>) {
  (trigger(h.tree()).props.onClick as () => void)();
  h.render();
}

describe('Select', () => {
  it('renders a combobox trigger, label text and hidden value input', () => {
    const h = renderSelect({ value: 'b', placeholder: '请选择' });
    const button = trigger(h.tree());
    expect(button.props.id).toBe('sel');
    expect(button.props['aria-haspopup']).toBe('listbox');
    expect(button.props['aria-expanded']).toBe(false);
    expect(String(button.props.className)).toContain('is-set');
    expect(textOf(button)).toBe('乙');

    const hidden = collectElements(h.tree()).find(
      (el) => el.type === 'input' && el.props.id === 'sel-value',
    );
    expect(hidden?.props.type).toBe('hidden');
    expect(hidden?.props.value).toBe('b');

    const empty = renderSelect();
    expect(textOf(trigger(empty.tree()))).toBe('请选择');
  });

  it('opens the list and selects an option by mouse click', () => {
    const h = renderSelect();
    openByClick(h);
    expect(popup(h.tree())).toBeTruthy();
    expect(trigger(h.tree()).props['aria-expanded']).toBe(true);
    expect(optionEls(h.tree()).map(textOf)).toEqual(['甲', '乙']);

    (optionEls(h.tree())[1].props.onClick as () => void)();
    h.render();
    expect(h.onChange).toHaveBeenCalledWith('b');
    expect(h.onChange).toHaveBeenCalledTimes(1);
    expect(popup(h.tree())).toBeUndefined();
    expect(trigger(h.tree()).props['aria-expanded']).toBe(false);
  });

  it('navigates with arrow keys and selects with Enter', () => {
    const h = renderSelect();
    (trigger(h.tree()).props.onKeyDown as (e: unknown) => void)(keyEvent('Enter'));
    h.render();
    expect(popup(h.tree())).toBeTruthy();
    expect(trigger(h.tree()).props['aria-activedescendant']).toBe('sel-listbox-opt-0');

    (trigger(h.tree()).props.onKeyDown as (e: unknown) => void)(keyEvent('ArrowDown'));
    h.render();
    expect(trigger(h.tree()).props['aria-activedescendant']).toBe('sel-listbox-opt-1');

    (trigger(h.tree()).props.onKeyDown as (e: unknown) => void)(keyEvent('Enter'));
    h.render();
    expect(h.onChange).toHaveBeenCalledWith('b');
    expect(popup(h.tree())).toBeUndefined();
  });

  it('closes without choosing when Escape is pressed', () => {
    const h = renderSelect();
    openByClick(h);
    expect(popup(h.tree())).toBeTruthy();
    const esc = keyEvent('Escape');
    (trigger(h.tree()).props.onKeyDown as (e: unknown) => void)(esc);
    h.render();
    expect(esc.preventDefault).toHaveBeenCalled();
    expect(esc.stopPropagation).toHaveBeenCalled();
    expect(popup(h.tree())).toBeUndefined();
    expect(h.onChange).not.toHaveBeenCalled();
  });

  it('ignores disabled options and exposes their title', () => {
    const h = renderSelect({
      options: [
        { value: 'a', label: '甲' },
        { value: 'b', label: '乙', disabled: true, title: '不可选' },
      ],
    });
    openByClick(h);
    const opts = optionEls(h.tree());
    expect(opts[1].props['aria-disabled']).toBe(true);
    expect(opts[1].props.title).toBe('不可选');
    (opts[1].props.onClick as () => void)();
    h.render();
    expect(h.onChange).not.toHaveBeenCalled();
    expect(popup(h.tree())).toBeTruthy();

    (optionEls(h.tree())[0].props.onClick as () => void)();
    h.render();
    expect(h.onChange).toHaveBeenCalledWith('a');
  });

  it('skips disabled options with arrow keys', () => {
    const h = renderSelect({
      options: [
        { value: 'a', label: '甲' },
        { value: 'b', label: '乙', disabled: true },
        { value: 'c', label: '丙' },
      ],
    });
    openByClick(h);
    (trigger(h.tree()).props.onKeyDown as (e: unknown) => void)(keyEvent('ArrowDown'));
    h.render();
    expect(trigger(h.tree()).props['aria-activedescendant']).toBe('sel-listbox-opt-2');
  });

  it('shows the empty state when there are no options', () => {
    const h = renderSelect({ options: [] });
    openByClick(h);
    expect(popup(h.tree())).toBeTruthy();
    expect(optionEls(h.tree())).toEqual([]);
    const empty = collectElements(popup(h.tree())!).find(
      (el) => el.props.className === 'pop-empty',
    );
    expect(textOf(empty)).toBe('无可选项');
  });
});
