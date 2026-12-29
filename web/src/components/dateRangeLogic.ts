import {
  addDaysIso,
  isValidIsoDate,
  nextMondayIso,
  parseDateText,
  type DateTextParse,
} from './DateField';

export type RangeValue = { start: string; end: string };

export type RangeSelectionState = {
  anchor: string;
  current: string;
  dragging: boolean;
};

export const EMPTY_RANGE_SELECTION: RangeSelectionState = {
  anchor: '',
  current: '',
  dragging: false,
};

export function normalizeRange(a: string, b: string): [string, string] {
  return a <= b ? [a, b] : [b, a];
}

export function formatRangeLabel(start: string, end: string): string {
  const s = isValidIsoDate(start) ? start : '';
  const e = isValidIsoDate(end) ? end : '';
  if (s && e) return `${s} ~ ${e}`;
  if (s) return `${s} ~ 请选择结束日`;
  if (e) return `请选择开始日 ~ ${e}`;
  return '请选择日期';
}

export function beginDrag(anchor: string): RangeSelectionState {
  return { anchor, current: anchor, dragging: true };
}

export function dragTo(state: RangeSelectionState, current: string): RangeSelectionState {
  if (!state.anchor || !current) return state;
  return { ...state, current };
}

export function endDrag(
  state: RangeSelectionState,
  current?: string,
): RangeValue | null {
  const last = current || state.current;
  if (!state.anchor || !last) return null;
  const [start, end] = normalizeRange(state.anchor, last);
  return { start, end };
}

export function previewRange(state: RangeSelectionState): RangeValue | null {
  if (!state.anchor) return null;
  const last = state.current || state.anchor;
  const [start, end] = normalizeRange(state.anchor, last);
  return { start, end };
}

export type ClickPickResult =
  | { kind: 'pending'; state: RangeSelectionState }
  | { kind: 'commit'; start: string; end: string; state: RangeSelectionState };

export function clickPick(state: RangeSelectionState, date: string): ClickPickResult {
  if (!isValidIsoDate(date)) return { kind: 'pending', state };
  if (!state.anchor) {
    return {
      kind: 'pending',
      state: { anchor: date, current: date, dragging: false },
    };
  }
  const [start, end] = normalizeRange(state.anchor, date);
  return { kind: 'commit', start, end, state: EMPTY_RANGE_SELECTION };
}

export type QuickRangeKey = 'today' | 'tomorrow' | 'nextMonday' | 'clear';

export function quickRange(key: QuickRangeKey, todayIso: string): RangeValue {
  if (key === 'clear') return { start: '', end: '' };
  const day =
    key === 'tomorrow'
      ? addDaysIso(todayIso, 1)
      : key === 'nextMonday'
        ? nextMondayIso(todayIso)
        : todayIso;
  return { start: day, end: day };
}

export function parseRangeText(raw: string, required = false): DateTextParse {
  return parseDateText(raw, required);
}
