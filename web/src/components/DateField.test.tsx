import { renderToStaticMarkup } from 'react-dom/server';
import { collectElements, createHookHarness, type TestElement } from '../test-utils/hookHarness';
import { isValidElement } from 'react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DateField, {
  DateCalendar,
  DateCalendarFooter,
  DateQuickPicker,
  addDaysIso,
  calendarKeyTarget,
  calendarPosition,
  isValidIsoDate,
  monthCells,
  nextMondayIso,
  nextTabIndex,
  normalizeDateInput,
  parseDateText,
  quickYears,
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

  it('normalizes typed date formats to padded ISO', () => {
    expect(normalizeDateInput('2026-12-20')).toBe('2026-12-20');
    expect(normalizeDateInput('20261220')).toBe('2026-12-20');
    expect(normalizeDateInput('2026/12/20')).toBe('2026-12-20');
    expect(normalizeDateInput('2026/1/5')).toBe('2026-01-05');
    expect(normalizeDateInput('2026.12.20')).toBe('2026-12-20');
    expect(normalizeDateInput('2026-M/D')).toBe('');
    expect(normalizeDateInput(' 2026-1/6 ')).toBe('2026-01-06');
    expect(normalizeDateInput('')).toBe('');
  });

  it('reports the exact invalid-date error', () => {
    expect(parseDateText('2026-12-20')).toEqual({ ok: true, value: '2026-12-20' });
    expect(parseDateText('')).toEqual({ ok: true, value: '' });
    expect(parseDateText('', true)).toEqual({
      ok: false,
      error: '日期不能为空，请填写日期（当前为空）',
    });
    const bad = (raw: string) => ({
      ok: false,
      error: `日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「${raw}」）`,
    });
    expect(parseDateText('2026-M/D')).toEqual(bad('2026-M/D'));
    expect(parseDateText('2026-02-30')).toEqual(bad('2026-02-30'));
    expect(parseDateText('2026-13-01')).toEqual(bad('2026-13-01'));
  });

  it('moves calendar focus by day/week and month boundaries', () => {
    expect(calendarKeyTarget('2026-12-18', 'ArrowLeft')).toBe('2026-12-17');
    expect(calendarKeyTarget('2026-12-18', 'ArrowRight')).toBe('2026-12-19');
    expect(calendarKeyTarget('2026-12-18', 'ArrowUp')).toBe('2026-12-11');
    expect(calendarKeyTarget('2026-12-18', 'ArrowDown')).toBe('2026-12-25');
    expect(calendarKeyTarget('2026-12-18', 'Home')).toBe('2026-12-14');
    expect(calendarKeyTarget('2026-12-18', 'End')).toBe('2026-12-20');
    expect(calendarKeyTarget('2026-12-31', 'PageDown')).toBe('2027-01-31');
    expect(calendarKeyTarget('2026-01-31', 'PageUp')).toBe('2025-12-31');
    expect(calendarKeyTarget('2026-03-31', 'PageUp')).toBe('2026-02-28');
    expect(calendarKeyTarget('2026-12-18', 'Enter')).toBeNull();
  });

  it('quickYears returns the 10-year window centered on year', () => {
    expect(quickYears(2026)).toEqual([2021, 2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030]);
    expect(quickYears(2025)).toEqual([2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029]);
  });

  it('adds days and finds next Monday in UTC', () => {
    expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysIso('2026-03-01', -1)).toBe('2026-02-28');
    expect(nextMondayIso('2026-12-18')).toBe('2026-12-21');
    expect(nextMondayIso('2026-12-21')).toBe('2026-12-28');
    expect(nextMondayIso('2026-12-20')).toBe('2026-12-21');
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
    onViewChange: vi.fn(),
    onPick: vi.fn(),
  };

  it('renders Mon-Sun weekdays, selected/today days, nav and quick actions without tooltips', () => {
    const html = renderToStaticMarkup(<DateCalendar {...baseProps} />);
    expect(html).toContain('2026 年 12 月');
    expect(html).toContain('aria-label="上个月"');
    expect(html).toContain('aria-label="下个月"');
    expect(html).toContain('aria-label="选择年月"');
    expect(html).toContain('‹');
    expect(html).toContain('›');
    for (const weekday of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
      expect(html).toContain(`>${weekday}<`);
    }
    expect(html.indexOf('>Mon<')).toBeLessThan(html.indexOf('>Sun<'));
    expect(html).not.toContain('星期一');
    expect(html).toContain('aria-label="2026-12-10"');
    expect(html).toMatch(/aria-label="2026-12-10"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="2026-12-10"/);
    expect(html).toMatch(/aria-label="2026-12-18"[^>]*aria-current="date"|aria-current="date"[^>]*aria-label="2026-12-18"/);
    expect(html).toContain('is-weekend');
    expect(html).toContain('>今天</button>');
    expect(html).toContain('>明天</button>');
    expect(html).toContain('>下周一</button>');
    expect(html).toContain('>清空</button>');
    expect(html).not.toContain('title=');
  });

  it('renders weekday th headers Mon-Sun starting Monday with matching aria-labels', () => {
    const html = renderToStaticMarkup(<DateCalendar {...baseProps} />);
    const headers = [...html.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map(
      (match) => ({
        attrs: match[0],
        text: match[1].replace(/<[^>]+>/g, '').trim(),
      }),
    );
    expect(headers.map((h) => h.text)).toEqual([
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
      'Sun',
    ]);
    for (const header of headers) {
      expect(header.attrs).toContain(`aria-label="${header.text}"`);
    }
    // Dec 1 2026 is a Tuesday: Monday-start grid leaves one empty lead cell.
    const lead = monthCells(2026, 12).findIndex((cell) => cell !== null);
    expect(lead).toBe(1);
    const firstDayIndex = html.indexOf('aria-label="2026-12-01"');
    const firstCellIndex = html.indexOf('rdp-hidden');
    expect(firstCellIndex).toBeGreaterThan(-1);
    expect(firstCellIndex).toBeLessThan(firstDayIndex);
  });

  it('hides clear action when required', () => {
    const html = renderToStaticMarkup(<DateCalendar {...baseProps} required />);
    expect(html).toContain('>今天</button>');
    expect(html).not.toContain('>清空</button>');
  });

  it('wires footer quick actions to the expected ISO values', () => {
    const onPick = vi.fn();
    const tree = DateCalendarFooter({
      today: '2026-12-18',
      onPick,
    }) as ReactNode;
    const clickText = (text: string) => {
      const btn = findElement(
        tree,
        (el) => el.props.children === text && typeof el.props.onClick === 'function',
      );
      (btn!.props.onClick as () => void)();
    };
    clickText('今天');
    expect(onPick).toHaveBeenLastCalledWith('2026-12-18');
    clickText('明天');
    expect(onPick).toHaveBeenLastCalledWith('2026-12-19');
    clickText('下周一');
    expect(onPick).toHaveBeenLastCalledWith('2026-12-21');
    clickText('清空');
    expect(onPick).toHaveBeenLastCalledWith('');
  });

  it('omits footer clear action when required', () => {
    const tree = DateCalendarFooter({
      today: '2026-12-18',
      required: true,
      onPick: vi.fn(),
    }) as ReactNode;
    expect(findElement(tree, (el) => el.props.children === '清空')).toBeNull();
  });
});

describe('DateQuickPicker year/month quick pick', () => {
  const quickProps = {
    view: { year: 2026, month: 12 },
    today: '2026-12-18',
    selected: '2026-12-10',
    qYear: 2026,
    onQYear: vi.fn(),
    onViewChange: vi.fn(),
    onPick: vi.fn(),
  };

  it('renders 10 years (5x2) and 12 months with current selection and today', () => {
    const html = renderToStaticMarkup(<DateQuickPicker {...quickProps} />);
    expect(html).toContain('aria-label="上一年"');
    expect(html).toContain('aria-label="下一年"');
    expect(html).toContain('<span class="date-cal-title">2026 年</span>');
    expect(html).toContain('>2026 年</button>');
    expect(html).toContain('>12 月</button>');
    expect(html).not.toContain('>返回</button>');
    expect(html).not.toContain('2031 年</button>');
    for (let year = 2021; year <= 2030; year++) {
      expect(html).toContain(`aria-label="${year} 年"`);
    }
    for (let month = 1; month <= 12; month++) {
      expect(html).toContain(`aria-label="2026 年 ${month} 月"`);
    }
    expect(html).toMatch(/class="date-cal-qcell is-selected is-today"[^>]*aria-label="2026 年"/);
    expect(html).toMatch(
      /class="date-cal-qcell is-selected is-today"[^>]*aria-label="2026 年 12 月"/,
    );
    const shifted = renderToStaticMarkup(
      <DateQuickPicker {...quickProps} qYear={2025} />,
    );
    expect(shifted).toContain('aria-label="2020 年"');
    expect(shifted).toContain('aria-label="2029 年"');
    expect(shifted).not.toContain('aria-label="2030 年"');
  });

  it('switches quick year window and picks a month back in the day grid', () => {
    const onQYear = vi.fn();
    const onViewChange = vi.fn();
    const tree = DateQuickPicker({ ...quickProps, onQYear, onViewChange }) as ReactNode;
    (findElement(tree, (el) => el.props['aria-label'] === '上一年')!.props
      .onClick as () => void)();
    expect(onQYear).toHaveBeenCalledWith(2025);
    (findElement(tree, (el) => el.props['aria-label'] === '下一年')!.props
      .onClick as () => void)();
    expect(onQYear).toHaveBeenCalledWith(2027);

    const year = findElement(tree, (el) => el.props['aria-label'] === '2025 年');
    (year!.props.onClick as () => void)();
    expect(onQYear).toHaveBeenCalledWith(2025);

    const month = findElement(tree, (el) => el.props['aria-label'] === '2026 年 3 月');
    (month!.props.onClick as () => void)();
    expect(onViewChange).toHaveBeenCalledWith({ year: 2026, month: 3 });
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
    expect(html).toContain('placeholder="—"');
    expect(html).toMatch(/autocomplete="off"/i);
    expect(html).toContain('aria-label="节点 4 计划开始日"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-controls="');
    expect(html).toContain('value="2026-12-10"');
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('date-cal');
    expect(html).not.toContain('title=');
  });

  it('marks required fields for assistive tech without native browser validation', () => {
    const html = renderToStaticMarkup(
      <DateField value="" required onChange={() => undefined} />,
    );
    expect(html).toContain('aria-required="true"');
    expect(html).not.toContain('required=""');
  });

  it('renders an external validation error as alert text with red invalid state', () => {
    const html = renderToStaticMarkup(
      <DateField value="2026-12-15" error="结束不能早于开始" onChange={() => undefined} />,
    );
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('class="date-field-err" role="alert"');
    expect(html).toContain('结束不能早于开始');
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


describe('DateField portal positioning regression', () => {
  const g = globalThis as unknown as { window?: unknown; document?: unknown };
  const savedWindow = g.window;
  const savedDocument = g.document;
  afterEach(() => {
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

  function findPortalContainerFor(tree: TestElement, className: string): unknown[] {
    const out: unknown[] = [];
    const visit = (node: unknown) => {
      if (Array.isArray(node)) {
        node.forEach(visit);
      } else if (node && typeof node === 'object') {
        if ('containerInfo' in node) {
          const portal = node as { containerInfo: unknown; children?: unknown };
          if (collectElements(portal.children as never).some((el) => el.props.className === className)) {
            out.push(portal.containerInfo);
          }
          visit(portal.children);
        } else if ('props' in node) {
          visit((node as TestElement).props.children);
        }
      }
    };
    visit(tree);
    return out;
  }

  it('portals the calendar to body with fixed viewport-clamped coordinates', () => {
    const body = { nodeType: 1 };
    g.document = { body, getElementById: () => null };
    g.window = { innerWidth: 1200, innerHeight: 800 };
    const h = createHookHarness(DateField, {
      id: 'df-portal',
      value: '2026-12-01',
      onChange: vi.fn(),
    });
    const input = collectElements(h.tree()).find((el) => el.props.id === 'df-portal');
    applyRef(input, {
      focus: vi.fn(),
      getBoundingClientRect: () => ({ left: 1000, right: 1080, bottom: 40, width: 80, height: 32 }),
    });
    (input?.props.onFocus as (() => void) | undefined)?.();
    const tree = h.render();
    expect(findPortalContainerFor(tree, 'date-cal')).toEqual([body]);
    const panel = collectElements(tree).find((el) => el.props.className === 'date-cal');
    expect(panel?.props.style).toEqual({ left: 832, top: 44 });
  });
});
