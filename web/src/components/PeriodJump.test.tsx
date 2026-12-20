import { renderToStaticMarkup } from 'react-dom/server';
import { isValidElement } from 'react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import PeriodJump, { PeriodJumpView, periodJumpFocusTarget } from './PeriodJump';
import type { PeriodJumpViewProps } from './PeriodJump';

function findElement(
  node: ReactNode,
  pred: (el: { type?: unknown; props: Record<string, unknown> }) => boolean,
): { type?: unknown; props: Record<string, unknown> } | null {
  if (node === null || node === undefined || typeof node === 'boolean') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, pred);
      if (found) return found;
    }
    return null;
  }
  if (isValidElement(node)) {
    if (pred(node as unknown as { type?: unknown; props: Record<string, unknown> })) {
      return node as unknown as { type?: unknown; props: Record<string, unknown> };
    }
    return findElement((node.props as { children?: ReactNode }).children, pred);
  }
  return null;
}

function viewProps(overrides: Partial<PeriodJumpViewProps> = {}): PeriodJumpViewProps {
  return {
    open: false,
    scale: 'month',
    label: '2026 年 11 月',
    currentYear: 2026,
    currentMonth: 11,
    currentQuarter: 4,
    panelYear: 2026,
    dataMonths: ['2026-12'],
    dayDraft: '',
    onToggle: vi.fn(),
    onPanelYear: vi.fn(),
    onMonth: vi.fn(),
    onQuarter: vi.fn(),
    onYear: vi.fn(),
    onDayChange: vi.fn(),
    ...overrides,
  };
}

describe('PeriodJump', () => {
  it('renders closed trigger and dialog shell', () => {
    const html = renderToStaticMarkup(
      <PeriodJump
        scale="month"
        start="2026-11-15"
        label="2026 年 11 月"
        dataMonths={['2026-12']}
        onJump={() => undefined}
      />,
    );
    expect(html).toContain('class="gt-time-wrap"');
    expect(html).toContain('id="gt-month"');
    expect(html).toContain('class="gt-month gt-jp-btn"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="gt-panel"');
    expect(html).toContain('id="gt-month-label">2026 年 11 月</span>');
    expect(html).toContain('id="gt-panel"');
    expect(html).toContain('class="gt-jp-panel"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="选择时间范围"');
    expect(html).toMatch(/id="gt-panel"[^>]*hidden=""/);
  });

  it('renders month grid with current item, data dots and shared DateField jump row', () => {
    const html = renderToStaticMarkup(
      <PeriodJumpView {...viewProps({ open: true })} />,
    );
    expect(html).not.toMatch(/id="gt-panel"[^>]*hidden=""/);
    expect(html).toContain('class="gt-jp-panel"');
    expect(html).toContain('class="gt-jp-y">2026 年</span>');
    expect(html.match(/data-ym="/g)?.length).toBe(12);
    expect(html).toContain('class="gt-jp-item is-on" data-ym="2026-11" aria-current="true"');
    expect(html).toContain('data-ym="2026-11" aria-current="true">11 月</button>');
    expect(html).toContain('data-ym="2026-12">12 月<i class="gt-jp-dot" aria-hidden="true"></i>');
    expect(html).toContain('for="gt-day-input">跳到某天</label>');
    expect(html).toContain('id="gt-day-input"');
    expect(html).toContain('aria-label="跳到某天"');
    expect(html).toContain('data-pnav="-1"');
    expect(html).toContain('data-pnav="1"');
  });

  it('renders quarter grid with 4 items and current quarter highlighted', () => {
    const html = renderToStaticMarkup(
      <PeriodJumpView {...viewProps({ scale: 'quarter', open: true })} />,
    );
    expect(html.match(/data-quarter="/g)?.length).toBe(4);
    expect(html).toContain('class="gt-jp-item is-on" data-year="2026" data-quarter="4" aria-current="true"');
    expect(html).toContain('data-year="2026" data-quarter="4" aria-current="true">Q4</button>');
    expect(html).toContain('aria-label="选择季度"');
  });

  it('renders 10-year window around panel year and current year highlighted', () => {
    const html = renderToStaticMarkup(
      <PeriodJumpView {...viewProps({ scale: 'year', open: true, panelYear: 2027 })} />,
    );
    expect(html).toContain('class="gt-jp-grid is-years"');
    expect(html.match(/data-year="/g)?.length).toBe(10);
    expect(html).toContain('data-year="2022"');
    expect(html).toContain('data-year="2031"');
    expect(html).toContain('class="gt-jp-item is-on" data-year="2026" aria-current="true"');
    expect(html).toContain('data-year="2026" aria-current="true">2026 年</button>');
    expect(html).not.toContain('data-year="2021"');
    expect(html).not.toContain('data-year="2032"');
  });

  it('wires view callbacks for navigation, selection and day input', () => {
    const props = viewProps({ open: true });
    const tree = PeriodJumpView(props);
    const byClass = (cls: string, index = 0) =>
      findElement(
        tree,
        (el) => typeof el.props.className === 'string' && (el.props.className as string).split(' ').includes(cls),
      );
    (findElement(tree, (el) => el.props.id === 'gt-month')!.props.onClick as () => void)();
    expect(props.onToggle).toHaveBeenCalledTimes(1);

    const panelYearButtons = [
      findElement(tree, (el) => el.props['data-pnav'] === '-1'),
      findElement(tree, (el) => el.props['data-pnav'] === '1'),
    ];
    (panelYearButtons[0]!.props.onClick as () => void)();
    (panelYearButtons[1]!.props.onClick as () => void)();
    expect(props.onPanelYear).toHaveBeenNthCalledWith(1, -1);
    expect(props.onPanelYear).toHaveBeenNthCalledWith(2, 1);

    const monthButton = findElement(tree, (el) => el.props['data-ym'] === '2026-03');
    (monthButton!.props.onClick as () => void)();
    expect(props.onMonth).toHaveBeenCalledWith('2026-03');

    const dayField = findElement(tree, (el) => el.props.id === 'gt-day-input');
    (dayField!.props.onChange as (value: string) => void)('2026-12-15');
    expect(props.onDayChange).toHaveBeenCalledWith('2026-12-15');

    const quarterProps = viewProps({ scale: 'quarter', open: true });
    const quarterTree = PeriodJumpView(quarterProps);
    const quarterButton = findElement(quarterTree, (el) => el.props['data-quarter'] === 2);
    (quarterButton!.props.onClick as () => void)();
    expect(quarterProps.onQuarter).toHaveBeenCalledWith(2026, 2);

    const yearProps = viewProps({ scale: 'year', open: true });
    const yearTree = PeriodJumpView(yearProps);
    const yearButton = findElement(yearTree, (el) => el.props['data-year'] === 2027);
    (yearButton!.props.onClick as () => void)();
    expect(yearProps.onYear).toHaveBeenCalledWith(2027);

    expect(byClass('gt-jp-dot')).not.toBeNull();
  });

  it('focus target prefers the highlighted item and falls back to the first item', () => {
    const on = { focus: vi.fn() } as unknown as HTMLButtonElement;
    const first = { focus: vi.fn() } as unknown as HTMLButtonElement;
    const makePanel = (onResult: HTMLButtonElement | null, firstResult: HTMLButtonElement | null) =>
      ({
        querySelector: vi.fn((selector: string) =>
          selector === '.gt-jp-item.is-on' ? onResult : firstResult,
        ),
      }) as unknown as HTMLDivElement;

    expect(periodJumpFocusTarget(null)).toBeNull();

    const withOn = makePanel(on, first);
    expect(periodJumpFocusTarget(withOn)).toBe(on);
    expect(withOn.querySelector).toHaveBeenCalledTimes(1);
    expect(withOn.querySelector).toHaveBeenCalledWith('.gt-jp-item.is-on');

    const fallback = makePanel(null, first);
    expect(periodJumpFocusTarget(fallback)).toBe(first);
    expect(fallback.querySelector).toHaveBeenNthCalledWith(1, '.gt-jp-item.is-on');
    expect(fallback.querySelector).toHaveBeenNthCalledWith(2, '.gt-jp-item');

    expect(periodJumpFocusTarget(makePanel(null, null))).toBeNull();
  });
});
