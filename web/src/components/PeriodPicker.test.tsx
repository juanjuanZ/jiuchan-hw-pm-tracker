import { renderToStaticMarkup } from 'react-dom/server';
import { isValidElement } from 'react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import DateRangeField from './DateRangeField';
import PeriodPicker, {
  PeriodPickerView,
  customPeriodError,
  customPeriodPatch,
  periodPickerLabel,
  periodRangeText,
} from './PeriodPicker';

const SIX = [
  { key: 'week', label: '本周' },
  { key: 'month', label: '本月' },
  { key: 'quarter', label: '本季' },
  { key: 'year', label: '本年' },
  { key: '30d', label: '最近 30 天' },
  { key: 'all', label: '全部' },
];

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

describe('PeriodPicker helpers', () => {
  it('builds a custom patch only for valid ordered ISO ranges', () => {
    expect(customPeriodPatch('2026-12-01', '2026-12-15')).toEqual({
      key: 'custom',
      start: '2026-12-01',
      end: '2026-12-15',
    });
    expect(customPeriodPatch('2026-12-15', '2026-12-15')).toEqual({
      key: 'custom',
      start: '2026-12-15',
      end: '2026-12-15',
    });
    expect(customPeriodPatch('2026-12-16', '2026-12-15')).toBeNull();
    expect(customPeriodPatch('2026-12-01', '')).toBeNull();
    expect(customPeriodPatch('2026-02-30', '2026-03-01')).toBeNull();
  });

  it('reports start > end with the exact error text', () => {
    expect(customPeriodError('2026-12-01', '2026-12-15')).toBe('');
    expect(customPeriodError('', '2026-12-15')).toBe('');
    expect(customPeriodError('2026-12-16', '2026-12-15')).toBe('结束不能早于开始');
  });

  it('derives labels and range text from caller options', () => {
    expect(
      periodPickerLabel({ key: 'year', start: '2026-01-01', end: '2026-12-31' }, SIX),
    ).toBe('本年');
    expect(periodPickerLabel({ key: 'custom', start: '', end: '' }, SIX)).toBe('自定义');
    expect(periodPickerLabel({ key: 'missing', start: '', end: '' }, SIX)).toBe('');
    expect(
      periodRangeText({ key: 'year', start: '2026-01-01', end: '2026-12-31' }),
    ).toBe('2026-01-01 ~ 2026-12-31');
    expect(periodRangeText({ key: 'all', start: '', end: '' })).toBe('全部');
    expect(periodRangeText({ key: 'custom', start: '2026-12-01', end: '' })).toBe('');
  });
});

describe('PeriodPicker rendering', () => {
  it('renders trigger, external current range, dialog and caller-supplied options', () => {
    const html = renderToStaticMarkup(
      <PeriodPicker
        value={{ key: 'year', start: '2026-01-01', end: '2026-12-31' }}
        options={SIX}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('class="period-range-label">当前范围</span>');
    expect(html).toContain('>2026-01-01 ~ 2026-12-31</button>');
    for (const label of ['本周', '本月', '本季', '本年', '最近 30 天', '全部']) {
      expect(html).toContain(`>${label}</button>`);
    }
    expect(html).toMatch(/class="period-btn is-active"[^>]*aria-pressed="true"[^>]*>本年</);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="选择时间范围"');
    expect(html).toMatch(/id="period-panel"[^>]*hidden/);
    expect(html).not.toContain('本周</button></div>');
  });

  it('does not hardcode quick options for StatsPage four-item callers', () => {
    const html = renderToStaticMarkup(
      <PeriodPicker
        value={{ key: 'month', start: '2026-12-01', end: '2026-12-31' }}
        options={[
          { key: 'month', label: '本月' },
          { key: 'quarter', label: '本季' },
          { key: 'year', label: '本年' },
          { key: 'all', label: '全部' },
        ]}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('>本月</button>');
    expect(html).not.toContain('本周');
    expect(html).not.toContain('最近 30 天');
    expect(html).toContain('>2026-12-01 ~ 2026-12-31</button>');
  });

  it('shows one shared DateRangeField and the committed custom range when custom is active', () => {
    const html = renderToStaticMarkup(
      <PeriodPicker
        value={{ key: 'custom', start: '2026-12-01', end: '2026-12-15' }}
        options={SIX}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('class="date-range-field"');
    expect(html).toContain('id="period-custom-start"');
    expect(html).toContain('id="period-custom-end"');
    expect(html).toContain('>开始日期</label>');
    expect(html).toContain('>结束日期</label>');
    expect(html).toContain('aria-label="自定义开始日期"');
    expect(html).toContain('aria-label="自定义结束日期"');
    expect(html).toContain('value="2026-12-01"');
    expect(html).toContain('value="2026-12-15"');
    expect(html.match(/role="dialog"/g)?.length ?? 0).toBe(1);
    expect(html).toContain('>2026-12-01 ~ 2026-12-15</button>');
    expect(html).toContain('>自定义</span>');
  });

  it('shows 全部 as the external range text for all', () => {
    const html = renderToStaticMarkup(
      <PeriodPicker
        value={{ key: 'all', start: '', end: '' }}
        options={SIX}
        onChange={() => undefined}
      />,
    );
    expect(html).toMatch(/class="period-range-btn"[^>]*>全部</);
    expect(html).toMatch(/class="period-btn is-active"[^>]*aria-pressed="true"[^>]*>全部</);
  });
});

describe('PeriodPickerView callbacks', () => {
  const viewProps = {
    open: true,
    value: { key: 'year', start: '2026-01-01', end: '2026-12-31' },
    options: SIX,
    draftStart: '2026-12-01',
    draftEnd: '2026-12-15',
    error: '',
    onToggle: vi.fn(),
    onQuick: vi.fn(),
    onStartChange: vi.fn(),
    onEndChange: vi.fn(),
  };

  it('wires trigger, range button and quick buttons', () => {
    const tree = PeriodPickerView(viewProps) as ReactNode;
    const trigger = findElement(
      tree,
      (el) => el.type === 'button' && el.props.className === 'period-trigger',
    );
    expect(trigger!.props['aria-haspopup']).toBe('dialog');
    expect(trigger!.props['aria-expanded']).toBe(true);
    expect(trigger!.props['aria-controls']).toBe('period-panel');
    (trigger!.props.onClick as () => void)();
    expect(viewProps.onToggle).toHaveBeenCalled();

    const range = findElement(
      tree,
      (el) => el.type === 'button' && el.props.className === 'period-range-btn',
    );
    (range!.props.onClick as () => void)();
    expect(viewProps.onToggle).toHaveBeenCalledTimes(2);

    const quick = findElement(
      tree,
      (el) => el.type === 'button' && el.props.children === '本月',
    );
    (quick!.props.onClick as () => void)();
    expect(viewProps.onQuick).toHaveBeenCalledWith('month');
  });

  it('wires start and end DateRangeField changes', () => {
    const tree = PeriodPickerView(viewProps) as ReactNode;
    const range = findElement(tree, (el) => el.type === DateRangeField);
    expect(range!.props.startId).toBe('period-custom-start');
    expect(range!.props.endId).toBe('period-custom-end');
    (range!.props.onChangeStart as (value: string) => void)('2026-12-02');
    expect(viewProps.onStartChange).toHaveBeenCalledWith('2026-12-02');
    (range!.props.onChangeEnd as (value: string) => void)('2026-12-20');
    expect(viewProps.onEndChange).toHaveBeenCalledWith('2026-12-20');
  });

  it('shows the exact range error under the end field as an alert', () => {
    const html = renderToStaticMarkup(
      <PeriodPickerView {...viewProps} error="结束不能早于开始" />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('>结束不能早于开始</p>');
    const endMatch = html.match(
      /aria-label="自定义结束日期"[\s\S]*?<p id="[^"]+-end-err" class="date-field-err" role="alert">结束不能早于开始<\/p>/,
    );
    expect(endMatch).not.toBeNull();
    const range = findElement(
      PeriodPickerView({ ...viewProps, error: '结束不能早于开始' }) as ReactNode,
      (el) => el.type === DateRangeField,
    );
    expect(range!.props.errorEnd).toBe('结束不能早于开始');
    expect(range!.props.errorStart).toBeUndefined();
  });
});
