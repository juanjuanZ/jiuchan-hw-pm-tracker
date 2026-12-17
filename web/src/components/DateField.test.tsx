import { renderToStaticMarkup } from 'react-dom/server';
import { isValidElement } from 'react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import DateField, {
  DateCalendar,
  calendarPosition,
  isValidIsoDate,
  monthCells,
  nextTabIndex,
  shiftMonth,
  todayShanghai,
  viewOf,
} from './DateField';

function findElement(
  node: ReactNode,
  pred: (el: { props: Record<string, unknown> }) => boolean,
): { props: Record<string, unknown> } | null {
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
      return node as unknown as { props: Record<string, unknown> };
    }
    return findElement((node.props as { children?: ReactNode }).children, pred);
  }
  return null;
}

describe('DateField helpers', () => {
  it('todayShanghai uses Asia/Shanghai date', () => {
    expect(todayShanghai(new Date('2026-12-17T15:59:00Z'))).toBe('2026-12-17');
    expect(todayShanghai(new Date('2026-12-17T16:01:00Z'))).toBe('2026-12-18');
  });

  it('validates strict ISO dates', () => {
    expect(isValidIsoDate('2026-12-18')).toBe(true);
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2026-2-3')).toBe(false);
    expect(isValidIsoDate('')).toBe(false);
  });

  it('monthCells starts Monday and omits neighbouring months', () => {
    const dec = monthCells(2026, 12);
    expect(dec[0]).toBeNull();
    expect(dec.filter(Boolean)[0]).toBe('2026-12-01');
    expect(dec.filter(Boolean).at(-1)).toBe('2026-12-31');
    expect(dec.filter(Boolean)).toHaveLength(31);
    const lead = dec.findIndex((cell) => cell !== null);
    expect(lead).toBe((new Date(Date.UTC(2026, 11, 1)).getUTCDay() + 6) % 7);
  });

  it('shiftMonth rolls years both ways', () => {
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth(2026, 6, -1)).toEqual({ year: 2026, month: 5 });
  });

  it('viewOf follows valid value month, else today month', () => {
    expect(viewOf('2027-03-09', '2026-12-18')).toEqual({ year: 2027, month: 3 });
    expect(viewOf('', '2026-12-18')).toEqual({ year: 2026, month: 12 });
    expect(viewOf('2026-13-01', '2026-12-18')).toEqual({ year: 2026, month: 12 });
  });

  it('calendarPosition opens below input and keeps 8px viewport margin', () => {
    expect(calendarPosition({ left: 100, right: 200, bottom: 40 }, 1200)).toEqual({
      left: 100,
      top: 44,
    });
    expect(calendarPosition({ left: 1000, right: 1080, bottom: 40 }, 1200)).toEqual({
      left: 832,
      top: 44,
    });
    expect(calendarPosition({ left: 0, right: 80, bottom: 10 }, 1200).left).toBe(8);
  });
});

describe('DateCalendar rendering and callbacks', () => {
  const baseProps = {
    view: { year: 2026, month: 12 },
    today: '2026-12-18',
    selected: '2026-12-10',
    onPrev: vi.fn(),
    onNext: vi.fn(),
    onPick: vi.fn(),
    onToday: vi.fn(),
    onClear: vi.fn(),
  };

  it('renders title, weekdays, selected/today days, nav and action buttons without tooltips', () => {
    const html = renderToStaticMarkup(<DateCalendar {...baseProps} />);
    expect(html).toContain('2026年12月');
    expect(html).toContain('aria-label="上个月"');
    expect(html).toContain('aria-label="下个月"');
    expect(html).toContain('‹');
    expect(html).toContain('›');
    for (const weekday of ['一', '二', '三', '四', '五', '六', '日']) {
      expect(html).toContain(`>${weekday}</span>`);
    }
    expect(html).toContain('aria-label="2026-12-10"');
    expect(html).toMatch(/class="date-cal-day is-selected"[^>]*aria-label="2026-12-10"/);
    expect(html).toMatch(/class="date-cal-day is-today"[^>]*aria-label="2026-12-18"/);
    expect(html).toContain('>今天</button>');
    expect(html).toContain('>清除</button>');
    expect(html).not.toContain('title=');
  });

  it('wires day, nav, today and clear buttons to their callbacks', () => {
    const props = {
      ...baseProps,
      onPrev: vi.fn(),
      onNext: vi.fn(),
      onPick: vi.fn(),
      onToday: vi.fn(),
      onClear: vi.fn(),
    };
    const tree = DateCalendar(props) as ReactNode;
    const day = findElement(tree, (el) => el.props['aria-label'] === '2026-12-15');
    expect(day).not.toBeNull();
    const preventDefault = vi.fn();
    (day!.props.onMouseDown as (e: { preventDefault: () => void }) => void)({ preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    (day!.props.onClick as () => void)();
    expect(props.onPick).toHaveBeenCalledWith('2026-12-15');

    (findElement(tree, (el) => el.props['aria-label'] === '上个月')!.props.onClick as () => void)();
    expect(props.onPrev).toHaveBeenCalled();
    (findElement(tree, (el) => el.props['aria-label'] === '下个月')!.props.onClick as () => void)();
    expect(props.onNext).toHaveBeenCalled();

    const todayBtn = findElement(
      tree,
      (el) => el.props.children === '今天' && typeof el.props.onClick === 'function',
    );
    (todayBtn!.props.onClick as () => void)();
    expect(props.onToday).toHaveBeenCalled();

    const clearBtn = findElement(
      tree,
      (el) => el.props.children === '清除' && typeof el.props.onClick === 'function',
    );
    (clearBtn!.props.onClick as () => void)();
    expect(props.onClear).toHaveBeenCalled();
  });
});

describe('DateField input rendering', () => {
  it('renders a controlled text input with numeric inputMode and no tooltips', () => {
    const html = renderToStaticMarkup(
      <DateField
        id="d-plan"
        className="n-owner-input"
        ariaLabel="节点 4 计划开始日"
        value="2026-12-10"
        disabled
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('class="date-field"');
    expect(html).toContain('id="d-plan"');
    expect(html).toContain('class="n-owner-input"');
    expect(html).toContain('type="text"');
    expect(html).toMatch(/inputmode="numeric"/i);
    expect(html).toContain('placeholder="YYYY-MM-DD"');
    expect(html).toMatch(/autocomplete="off"/i);
    expect(html).toContain('aria-label="节点 4 计划开始日"');
    expect(html).toContain('value="2026-12-10"');
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('date-cal');
    expect(html).not.toContain('title=');
  });
});

describe('DateField keyboard focus traversal', () => {
  it('maps Tab from input to first button and Shift+Tab to last', () => {
    expect(nextTabIndex(-1, 5, false)).toBe(0);
    expect(nextTabIndex(-1, 5, true)).toBe(4);
  });

  it('cycles forward and backward through panel buttons with wrap-around', () => {
    expect(nextTabIndex(0, 5, false)).toBe(1);
    expect(nextTabIndex(4, 5, false)).toBe(0);
    expect(nextTabIndex(0, 5, true)).toBe(4);
    expect(nextTabIndex(2, 5, true)).toBe(1);
    expect(nextTabIndex(0, 0, false)).toBe(-1);
  });
});
