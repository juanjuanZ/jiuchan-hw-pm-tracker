import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  ChangeEvent as ReactChangeEvent,
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { DayPicker } from 'react-day-picker';
import type { DateRange, DayButtonProps } from 'react-day-picker';
import { zhCN } from 'react-day-picker/locale';
import Field from './Field';
import {
  DateCalendarFooter,
  DateQuickPicker,
  WEEKDAYS,
  EmptyCaption,
  calendarPosition,
  dateFromIso,
  isValidIsoDate,
  isoFromDate,
  nextTabIndex,
  parseDateText,
  shiftMonth,
  todayShanghai,
  viewOf,
  type DateTextView,
} from './DateField';
import {
  EMPTY_RANGE_SELECTION,
  beginDrag,
  clickPick,
  dragTo,
  endDrag,
  formatRangeLabel,
  normalizeRange,
  previewRange,
  type RangeSelectionState,
  type RangeValue,
} from './dateRangeLogic';
import './DateRangeField.css';

export type CalendarAnchorRect = {
  left: number;
  right: number;
  top?: number;
  bottom: number;
};

export type DateRangeFieldProps = {
  start: string;
  end: string;
  onChangeStart: (value: string) => void;
  onChangeEnd: (value: string) => void;
  onRawChangeStart?: (raw: string) => void;
  onRawChangeEnd?: (raw: string) => void;
  onBlurStart?: () => void;
  onBlurEnd?: () => void;
  startLabel: string;
  endLabel: string;
  startId?: string;
  endId?: string;
  startAriaLabel?: string;
  endAriaLabel?: string;
  requiredStart?: boolean;
  requiredEnd?: boolean;
  optionalStart?: boolean;
  optionalEnd?: boolean;
  disabled?: boolean;
  errorStart?: string;
  errorEnd?: string;
  onOpenChange?: (open: boolean) => void;
  onRangeCommit?: (start: string, end: string) => void;
  onFieldCommit?: (which: 'start' | 'end', value: string) => void;
  calendarAnchor?: () => CalendarAnchorRect | null;
  calendarAnchorKey?: string | number;
  cancelRef?: { current: (() => void) | null };
};

type Side = 'start' | 'end';

const COMPLETE_RE = /^\d{8}$/;
const AUTO_DAY_FOCUS = '__auto_day_focus__';

function isCompleteDateText(text: string): boolean {
  return COMPLETE_RE.test(text) || /^\d{4}[-/.]\d{2}[-/.]\d{2}$/.test(text);
}

export function rangePanelPosition(
  rect: { left: number; right: number; top?: number; bottom: number },
  viewportWidth: number,
  viewportHeight: number,
  panelHeight: number,
): { left: number; top: number } {
  const margin = 8;
  const horizontal = calendarPosition(rect, viewportWidth);
  const maxTop = Math.max(margin, viewportHeight - panelHeight - margin);
  const clampTop = (value: number) => Math.min(Math.max(value, margin), maxTop);
  let top = clampTop(horizontal.top);
  if (horizontal.top + panelHeight > viewportHeight - margin) {
    const rectTop = typeof rect.top === 'number' ? rect.top : rect.bottom;
    const above = rectTop - 4 - panelHeight;
    top = above >= margin ? clampTop(above) : maxTop;
  }
  return { left: horizontal.left, top };
}

function RangeDayButton({ day, modifiers, ...buttonProps }: DayButtonProps) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (modifiers.focused) ref.current?.focus();
  }, [modifiers.focused]);
  const cls = [
    'date-cal-day',
    modifiers.range_start ? 'is-range-start' : '',
    modifiers.range_end ? 'is-range-end' : '',
    modifiers.range_middle ? 'is-range-middle' : '',
    modifiers.selected ? 'is-selected' : '',
    modifiers.preview ? 'is-preview' : '',
    modifiers.today ? 'is-today' : '',
    modifiers.outside ? 'is-outside' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      ref={ref}
      {...buttonProps}
      className={cls}
      data-date={day.isoDate}
      aria-current={modifiers.today ? 'date' : undefined}
      aria-pressed={modifiers.selected ? true : undefined}
    />
  );
}

export function RangeCalendar({
  view,
  today,
  selected,
  selectedIso,
  preview,
  initialFocusDay,
  onViewChange,
  onQuickPick,
  onRequestDayFocus,
}: {
  view: DateTextView;
  today: string;
  selected: DateRange | undefined;
  selectedIso: string;
  preview: RangeValue | null;
  initialFocusDay: boolean;
  onViewChange: (view: DateTextView) => void;
  onQuickPick: (iso: string) => void;
  onRequestDayFocus: () => void;
}) {
  const [quick, setQuick] = useState(false);
  const [qYear, setQYear] = useState(view.year);

  if (quick) {
    return (
      <DateQuickPicker
        view={view}
        today={today}
        selected={selectedIso}
        qYear={qYear}
        onQYear={setQYear}
        onViewChange={(next) => {
          onViewChange(next);
          setQuick(false);
          onRequestDayFocus();
        }}
        onPick={onQuickPick}
      />
    );
  }

  const previewStart = preview?.start ?? '';
  const previewEnd = preview?.end ?? '';

  return (
    <>
      <div className="date-cal-head">
        <button
          type="button"
          className="date-cal-nav"
          aria-label="上个月"
          onClick={() => {
            onViewChange(shiftMonth(view.year, view.month, -1));
            onRequestDayFocus();
          }}
        >
          ‹
        </button>
        <button
          type="button"
          className="date-cal-title-btn"
          aria-label="选择年月"
          onClick={() => {
            setQYear(view.year);
            setQuick(true);
          }}
        >
          {view.year} 年 {view.month} 月
        </button>
        <button
          type="button"
          className="date-cal-nav"
          aria-label="下个月"
          onClick={() => {
            onViewChange(shiftMonth(view.year, view.month, 1));
            onRequestDayFocus();
          }}
        >
          ›
        </button>
      </div>
      <DayPicker
        mode="range"
        selected={selected}
        onSelect={() => undefined}
        month={new Date(view.year, view.month - 1, 1)}
        onMonthChange={(date) =>
          onViewChange({ year: date.getFullYear(), month: date.getMonth() + 1 })
        }
        today={dateFromIso(today)}
        weekStartsOn={1}
        locale={zhCN}
        autoFocus={initialFocusDay}
        formatters={{
          formatWeekdayName: (weekday) => WEEKDAYS[weekday.getDay()],
        }}
        labels={{
          labelDayButton: (date) => isoFromDate(date),
          labelGridcell: (date) => isoFromDate(date),
          labelWeekday: (date) => WEEKDAYS[date.getDay()],
        }}
        hideNavigation
        showOutsideDays={false}
        modifiers={{
          weekend: (date) => date.getDay() === 0 || date.getDay() === 6,
          preview: (date) => {
            if (!previewStart) return false;
            const iso = isoFromDate(date);
            return iso >= previewStart && iso <= previewEnd;
          },
        }}
        modifiersClassNames={{ weekend: 'is-weekend' }}
        classNames={{
          root: 'date-cal-rdp',
          months: 'date-cal-months',
          month: 'date-cal-month',
          month_caption: 'date-cal-empty-caption',
          month_grid: 'date-cal-grid',
          weekdays: 'date-cal-weekdays',
          weekday: 'date-cal-week',
          weeks: 'date-cal-weeks',
          week: 'date-cal-week-row',
          day: 'date-cal-cell',
          day_button: 'date-cal-day',
          selected: 'is-selected',
          range_start: 'is-range-start',
          range_end: 'is-range-end',
          range_middle: 'is-range-middle',
          today: 'is-today',
        }}
        components={{ MonthCaption: EmptyCaption, DayButton: RangeDayButton }}
      />
      <DateCalendarFooter today={today} onPick={onQuickPick} />
    </>
  );
}

export default function DateRangeField({
  start,
  end,
  onChangeStart,
  onChangeEnd,
  onRawChangeStart,
  onRawChangeEnd,
  onBlurStart,
  onBlurEnd,
  startLabel,
  endLabel,
  startId,
  endId,
  startAriaLabel,
  endAriaLabel,
  requiredStart = false,
  requiredEnd = false,
  optionalStart = false,
  optionalEnd = false,
  disabled = false,
  errorStart: externalErrorStart,
  errorEnd: externalErrorEnd,
  onOpenChange,
  onRangeCommit,
  onFieldCommit,
  calendarAnchor,
  calendarAnchorKey,
  cancelRef,
}: DateRangeFieldProps) {
  const [open, setOpen] = useState(false);
  const [startDraft, setStartDraftState] = useState(start);
  const [endDraft, setEndDraftState] = useState(end);
  const [startError, setStartError] = useState('');
  const [endError, setEndError] = useState('');
  const [view, setView] = useState(() => viewOf(start || end, todayShanghai()));
  const [pos, setPos] = useState({ left: 8, top: 0 });
  const [focusDay, setFocusDay] = useState(false);
  const [clickState, setClickState] = useState<RangeSelectionState>(EMPTY_RANGE_SELECTION);
  const [dragState, setDragState] = useState<RangeSelectionState | null>(null);
  const [focusTick, setFocusTick] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);

  const openRef = useRef(false);
  const skipOpenRef = useRef(false);
  const cancelingRef = useRef(false);
  const startFocusedRef = useRef(false);
  const endFocusedRef = useRef(false);
  const activeFieldRef = useRef<Side>('start');
  const openFieldRef = useRef<Side>('start');
  const pendingFieldRef = useRef<Side | null>(null);
  const pendingFocusRef = useRef('');
  const lastStartRef = useRef(start);
  const lastEndRef = useRef(end);
  const savedStartRef = useRef(isValidIsoDate(start) ? start : '');
  const savedEndRef = useRef(isValidIsoDate(end) ? end : '');
  const committedStartRef = useRef(isValidIsoDate(start) ? start : '');
  const committedEndRef = useRef(isValidIsoDate(end) ? end : '');
  const startDraftRef = useRef(start);
  const endDraftRef = useRef(end);
  const clickStateRef = useRef<RangeSelectionState>(EMPTY_RANGE_SELECTION);
  const dragStateRef = useRef<RangeSelectionState | null>(null);
  const pointerDownRef = useRef<{
    pointerId: number;
    anchor: string;
    moved: boolean;
  } | null>(null);

  const reactId = useId();
  const panelId = `${reactId}-panel`;
  const startErrorId = `${reactId}-start-err`;
  const endErrorId = `${reactId}-end-err`;

  const shownStartError = externalErrorStart || startError;
  const shownEndError = externalErrorEnd || endError;

  useEffect(() => {
    lastStartRef.current = start;
    if (isValidIsoDate(start) || start === '') savedStartRef.current = start;
    if (startFocusedRef.current) return;
    if (start !== startDraftRef.current) {
      setStartDraft(start);
      setStartError('');
      return;
    }
    if (isValidIsoDate(start) || start === '') setStartError('');
  }, [start]);

  useEffect(() => {
    lastEndRef.current = end;
    if (isValidIsoDate(end) || end === '') savedEndRef.current = end;
    if (endFocusedRef.current) return;
    if (end !== endDraftRef.current) {
      setEndDraft(end);
      setEndError('');
      return;
    }
    if (isValidIsoDate(end) || end === '') setEndError('');
  }, [end]);

  function setStartDraft(value: string) {
    startDraftRef.current = value;
    setStartDraftState(value);
  }

  function setEndDraft(value: string) {
    endDraftRef.current = value;
    setEndDraftState(value);
  }

  function setClick(next: RangeSelectionState) {
    clickStateRef.current = next;
    setClickState(next);
  }

  function setDrag(next: RangeSelectionState | null) {
    dragStateRef.current = next;
    setDragState(next);
  }

  function setOpenAndNotify(next: boolean) {
    if (openRef.current === next) return;
    openRef.current = next;
    setOpen(next);
    onOpenChange?.(next);
  }

  function emitStart(next: string) {
    if (next === lastStartRef.current) return;
    lastStartRef.current = next;
    onChangeStart(next);
  }

  function emitEnd(next: string) {
    if (next === lastEndRef.current) return;
    lastEndRef.current = next;
    onChangeEnd(next);
  }

  function requestDayFocus() {
    pendingFocusRef.current = AUTO_DAY_FOCUS;
    setFocusTick((tick) => tick + 1);
  }

  function openPanel(which: Side, focusPanel = false) {
    if (disabled || openRef.current || skipOpenRef.current) return;
    cancelingRef.current = false;
    const today = todayShanghai();
    const base = which === 'start' ? startDraftRef.current : endDraftRef.current;
    setView(viewOf(isValidIsoDate(base) ? base : '', today));
    pendingFocusRef.current = '';
    setFocusDay(focusPanel);
    const input = which === 'start' ? startRef.current : endRef.current;
    const rect = calendarAnchor?.() ?? input?.getBoundingClientRect();
    if (rect) setPos(calendarPosition(rect, window.innerWidth));
    openFieldRef.current = which;
    setOpenAndNotify(true);
  }

  function closePanel() {
    setClick(EMPTY_RANGE_SELECTION);
    setDrag(null);
    pointerDownRef.current = null;
    pendingFieldRef.current = null;
    setFocusDay(false);
    setOpenAndNotify(false);
  }

  function focusInputWithoutReopen(which: Side) {
    const input = which === 'start' ? startRef.current : endRef.current;
    if (!input) return;
    skipOpenRef.current = true;
    input.focus();
    skipOpenRef.current = false;
  }

  function restoreInput(which: Side) {
    if (which === 'start') {
      const value = savedStartRef.current;
      setStartDraft(value);
      setStartError('');
      onRawChangeStart?.(value);
      emitStart(value);
    } else {
      const value = savedEndRef.current;
      setEndDraft(value);
      setEndError('');
      onRawChangeEnd?.(value);
      emitEnd(value);
    }
  }

  function cancelEdit() {
    cancelingRef.current = true;
    const which = activeFieldRef.current || openFieldRef.current;
    restoreInput('start');
    restoreInput('end');
    closePanel();
    focusInputWithoutReopen(which);
  }

  if (cancelRef) cancelRef.current = cancelEdit;

  useEffect(() => {
    return () => {
      cancelingRef.current = false;
      if (cancelRef) cancelRef.current = null;
    };
  }, [cancelRef]);

  function commitField(which: Side, callBlur: boolean): boolean {
    if (which === 'start') {
      const raw = startDraftRef.current;
      const parsed = parseDateText(raw, requiredStart);
      if (parsed.ok) {
        setStartDraft(parsed.value);
        setStartError('');
        savedStartRef.current = parsed.value;
        emitStart(parsed.value);
        if (!callBlur || parsed.value !== committedStartRef.current) {
          committedStartRef.current = parsed.value;
          onFieldCommit?.('start', parsed.value);
        }
      } else {
        const text = raw.trim();
        setStartDraft(text);
        const emptyRequired = requiredStart && !text;
        setStartError(emptyRequired ? `${startLabel}不能为空` : parsed.error);
        if (emptyRequired) savedStartRef.current = '';
        emitStart(text);
      }
      if (callBlur) onBlurStart?.();
      return parsed.ok;
    }
    const raw = endDraftRef.current;
    const parsed = parseDateText(raw, requiredEnd);
    if (parsed.ok) {
      setEndDraft(parsed.value);
      setEndError('');
      savedEndRef.current = parsed.value;
      emitEnd(parsed.value);
      if (!callBlur || parsed.value !== committedEndRef.current) {
        committedEndRef.current = parsed.value;
        onFieldCommit?.('end', parsed.value);
      }
    } else {
      const text = raw.trim();
      setEndDraft(text);
      const emptyRequired = requiredEnd && !text;
      setEndError(emptyRequired ? `${endLabel}不能为空` : parsed.error);
      if (emptyRequired) savedEndRef.current = '';
      emitEnd(text);
    }
    if (callBlur) onBlurEnd?.();
    return parsed.ok;
  }

  function commitRange(startValue: string, endValue: string) {
    savedStartRef.current = startValue;
    savedEndRef.current = endValue;
    committedStartRef.current = startValue;
    committedEndRef.current = endValue;
    setStartDraft(startValue);
    setEndDraft(endValue);
    setStartError('');
    setEndError('');
    setClick(EMPTY_RANGE_SELECTION);
    setDrag(null);
    pointerDownRef.current = null;
    emitStart(startValue);
    emitEnd(endValue);
    const which = activeFieldRef.current || openFieldRef.current;
    closePanel();
    focusInputWithoutReopen(which);
    onRangeCommit?.(startValue, endValue);
  }

  function handleDayPick(iso: string) {
    const result = clickPick(clickStateRef.current, iso);
    if (result.kind === 'pending') {
      setClick(result.state);
      return;
    }
    setClick(EMPTY_RANGE_SELECTION);
    commitRange(result.start, result.end);
  }

  function handleQuickPick(iso: string) {
    if (!iso) {
      commitRange('', '');
      return;
    }
    commitRange(iso, iso);
  }

  function handleInputChange(which: Side, event: ReactChangeEvent<HTMLInputElement>) {
    cancelingRef.current = false;
    const raw = event.target.value;
    const required = which === 'start' ? requiredStart : requiredEnd;
    if (which === 'start') {
      onRawChangeStart?.(raw);
      setStartDraft(raw);
      setStartError('');
    } else {
      onRawChangeEnd?.(raw);
      setEndDraft(raw);
      setEndError('');
    }
    const text = raw.trim();
    if (!text) {
      if (which === 'start') setStartError('');
      else setEndError('');
      return;
    }
    if (!isCompleteDateText(text)) {
      if (which === 'start') setStartError('');
      else setEndError('');
      return;
    }
    const parsed = parseDateText(text, required);
    if (!parsed.ok) {
      if (which === 'start') setStartError(parsed.error);
      else setEndError(parsed.error);
      return;
    }
    if (which === 'start') {
      setStartError('');
      setStartDraft(parsed.value);
      savedStartRef.current = parsed.value;
      emitStart(parsed.value);
    } else {
      setEndError('');
      setEndDraft(parsed.value);
      savedEndRef.current = parsed.value;
      emitEnd(parsed.value);
    }
  }

  function handleInputBlur(which: Side, event: ReactFocusEvent<HTMLInputElement>) {
    if (which === 'start') startFocusedRef.current = false;
    else endFocusedRef.current = false;
    if (cancelingRef.current) return;
    const next = event.relatedTarget as Node | null;
    if (next && panelRef.current?.contains(next)) {
      pendingFieldRef.current = which;
      return;
    }
    commitField(which, true);
    if (!(next && rootRef.current?.contains(next))) closePanel();
  }

  function leaveRange() {
    if (!openRef.current) return;
    const which = pendingFieldRef.current || activeFieldRef.current;
    pendingFieldRef.current = null;
    if (cancelingRef.current) return;
    commitField(which, true);
    closePanel();
  }

  function handleRootBlur(event: ReactFocusEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target?.tagName === 'INPUT' && rootRef.current?.contains(target)) return;
    const next = event.relatedTarget as Node | null;
    if (
      next &&
      (rootRef.current?.contains(next) || panelRef.current?.contains(next) || false)
    ) {
      return;
    }
    leaveRange();
  }

  function handlePanelBlur(event: ReactFocusEvent<HTMLDivElement>) {
    event.stopPropagation();
    const next = event.relatedTarget as Node | null;
    if (
      next &&
      (rootRef.current?.contains(next) || panelRef.current?.contains(next) || false)
    ) {
      return;
    }
    leaveRange();
  }

  function handleInputKeyDown(which: Side, event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Tab' && openRef.current) {
      closePanel();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      activeFieldRef.current = which;
      if (!openRef.current) openPanel(which, true);
      else requestDayFocus();
      return;
    }
    if (
      event.key === 'Escape' &&
      (openRef.current || (which === 'start' ? startError : endError))
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (openRef.current) cancelEdit();
      else {
        restoreInput(which);
        (which === 'start' ? startRef : endRef).current?.focus();
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (commitField(which, false) && openRef.current) closePanel();
    }
  }

  function panelButtons(): HTMLButtonElement[] {
    if (!panelRef.current) return [];
    return Array.from(
      panelRef.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
    );
  }

  function handlePanelKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      const buttons = panelButtons();
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const target = nextTabIndex(current, buttons.length, event.shiftKey);
      if (target >= 0) buttons[target].focus();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelEdit();
      return;
    }
    const target = (event.target as HTMLElement).closest?.('button[data-date]');
    const iso = (target as HTMLButtonElement | null)?.dataset?.date ?? '';
    if (event.key === 'Enter' && iso) {
      event.preventDefault();
      handleDayPick(iso);
    }
  }

  function dayButtonAt(target: EventTarget | null): HTMLButtonElement | null {
    const el = target as HTMLElement | null;
    const btn = el?.closest?.('button[data-date]');
    return (btn as HTMLButtonElement | null) ?? null;
  }

  function pointDayIso(event: ReactPointerEvent<HTMLDivElement>): string {
    let el: Element | null = null;
    if (typeof document !== 'undefined' && typeof document.elementFromPoint === 'function') {
      el = document.elementFromPoint(event.clientX, event.clientY);
    }
    if (!el) el = event.target as Element;
    return dayButtonAt(el)?.dataset.date ?? '';
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (disabled) return;
    if (event.button !== undefined && event.button !== 0) return;
    const btn = dayButtonAt(event.target);
    const iso = btn?.dataset.date ?? '';
    if (!btn || !iso) return;
    event.preventDefault();
    btn.focus();
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // pointer capture is best-effort (synthetic/test events may lack it)
    }
    pointerDownRef.current = { pointerId: event.pointerId, anchor: iso, moved: false };
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const pd = pointerDownRef.current;
    if (pd && pd.pointerId === event.pointerId) {
      const iso = pointDayIso(event);
      if (!iso) {
        pd.moved = true;
        return;
      }
      if (iso !== pd.anchor) pd.moved = true;
      if (!pd.moved) return;
      if (!dragStateRef.current) {
        setClick(EMPTY_RANGE_SELECTION);
        setDrag(beginDrag(pd.anchor));
      }
      const current = dragStateRef.current;
      if (current) setDrag(dragTo(current, iso));
      return;
    }
    if (clickStateRef.current.anchor) {
      const iso = pointDayIso(event);
      if (iso && iso !== clickStateRef.current.current) {
        setClick(dragTo(clickStateRef.current, iso));
      }
    }
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const pd = pointerDownRef.current;
    if (!pd || pd.pointerId !== event.pointerId) return;
    pointerDownRef.current = null;
    const iso = pointDayIso(event);
    if (pd.moved) {
      const drag = dragStateRef.current;
      setDrag(null);
      if (!iso || !drag) return;
      const range = endDrag(drag, iso);
      if (range) commitRange(range.start, range.end);
      return;
    }
    if (!iso) return;
    handleDayPick(pd.anchor);
  }

  function handlePointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    const pd = pointerDownRef.current;
    if (!pd || pd.pointerId !== event.pointerId) return;
    pointerDownRef.current = null;
    setDrag(null);
  }

  function handleLostPointerCapture(event: ReactPointerEvent<HTMLDivElement>) {
    const pd = pointerDownRef.current;
    if (!pd || pd.pointerId !== event.pointerId) return;
    pointerDownRef.current = null;
    setDrag(null);
  }

  useEffect(() => {
    if (!open) return;
    const request = pendingFocusRef.current;
    if (!request) return;
    pendingFocusRef.current = '';
    const prefix = `${view.year}-${String(view.month).padStart(2, '0')}-`;
    let iso = request === AUTO_DAY_FOCUS ? '' : request;
    if (!iso) {
      const saved = isValidIsoDate(startDraftRef.current)
        ? startDraftRef.current
        : isValidIsoDate(endDraftRef.current)
          ? endDraftRef.current
          : '';
      iso = [saved, todayShanghai()].find((value) => value.startsWith(prefix)) ?? `${prefix}01`;
    }
    panelRef.current
      ?.querySelector<HTMLButtonElement>(`button[data-date="${iso}"]`)
      ?.focus();
  }, [view, open, focusTick]);

  useEffect(() => {
    if (!open) return;
    const base = isValidIsoDate(startDraft) ? startDraft : isValidIsoDate(endDraft) ? endDraft : '';
    if (!base) return;
    const next = viewOf(base, todayShanghai());
    setView((prev) =>
      prev.year === next.year && prev.month === next.month ? prev : next,
    );
  }, [startDraft, endDraft, open]);

  const anchored = typeof calendarAnchor === 'function';

  useEffect(() => {
    if (!open || anchored) return;
    const closeOnViewport = () => {
      closePanel();
    };
    window.addEventListener('resize', closeOnViewport);
    window.addEventListener('scroll', closeOnViewport, true);
    return () => {
      window.removeEventListener('resize', closeOnViewport);
      window.removeEventListener('scroll', closeOnViewport, true);
    };
  }, [open, anchored]);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const input = (openFieldRef.current === 'start' ? startRef : endRef).current;
    if (!panel || typeof panel.getBoundingClientRect !== 'function') return;
    const rect =
      calendarAnchor?.() ??
      (input && typeof input.getBoundingClientRect === 'function'
        ? input.getBoundingClientRect()
        : null);
    if (!rect) return;
    const { height } = panel.getBoundingClientRect();
    if (!height) return;
    setPos(rangePanelPosition(rect, window.innerWidth, window.innerHeight, height));
  }, [open, view, calendarAnchorKey]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onOutsidePointerDown = (event: Event) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      // 延后一拍关闭，避免同一次点击的 mousedown 看到面板已关而误关外层弹窗
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        closePanel();
      }, 0);
    };
    document.addEventListener('pointerdown', onOutsidePointerDown);
    return () => {
      document.removeEventListener('pointerdown', onOutsidePointerDown);
      if (timer !== null) clearTimeout(timer);
    };
  }, [open]);

  const today = todayShanghai();
  let preview: RangeValue | null = null;
  if (dragState) preview = previewRange(dragState);
  else if (clickState.anchor) preview = previewRange(clickState);
  const pendingState = dragState ?? (clickState.anchor ? clickState : null);

  let rangeLabel = formatRangeLabel(startDraft, endDraft);
  if (pendingState && preview) {
    rangeLabel =
      pendingState.anchor === pendingState.current
        ? formatRangeLabel(pendingState.anchor, '')
        : formatRangeLabel(preview.start, preview.end);
  }

  let fromIso = '';
  let toIso = '';
  if (preview) {
    fromIso = preview.start;
    toIso = preview.end;
  } else {
    const savedStart = isValidIsoDate(startDraft) ? startDraft : '';
    const savedEnd = isValidIsoDate(endDraft) ? endDraft : '';
    if (savedStart && savedEnd) {
      [fromIso, toIso] = normalizeRange(savedStart, savedEnd);
    } else if (savedStart) {
      fromIso = savedStart;
    } else if (savedEnd) {
      fromIso = savedEnd;
    }
  }
  const pickerSelected: DateRange | undefined = fromIso
    ? { from: dateFromIso(fromIso), ...(toIso ? { to: dateFromIso(toIso) } : {}) }
    : undefined;
  const selectedIso = isValidIsoDate(startDraft)
    ? startDraft
    : isValidIsoDate(endDraft)
      ? endDraft
      : '';

  function inputProps(which: Side) {
    const isStart = which === 'start';
    const shownError = isStart ? shownStartError : shownEndError;
    return {
      ref: isStart ? startRef : endRef,
      id: isStart ? startId : endId,
      className: undefined,
      type: 'text' as const,
      inputMode: 'numeric' as const,
      placeholder: '—',
      autoComplete: 'off',
      'aria-label': isStart ? startAriaLabel : endAriaLabel,
      'aria-expanded': open,
      'aria-haspopup': 'dialog' as const,
      'aria-controls': panelId,
      'aria-invalid': shownError ? (true as const) : undefined,
      'aria-describedby': shownError ? (isStart ? startErrorId : endErrorId) : undefined,
      'aria-required': (isStart ? requiredStart : requiredEnd) || undefined,
      value: isStart ? startDraft : endDraft,
      disabled,
      onFocus: () => {
        if (isStart) startFocusedRef.current = true;
        else endFocusedRef.current = true;
        activeFieldRef.current = which;
        openPanel(which);
      },
      onClick: () => {
        activeFieldRef.current = which;
        openPanel(which);
      },
      onChange: (event: ReactChangeEvent<HTMLInputElement>) =>
        handleInputChange(which, event),
      onBlur: (event: ReactFocusEvent<HTMLInputElement>) => handleInputBlur(which, event),
      onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) =>
        handleInputKeyDown(which, event),
    };
  }

  return (
    <div
      className="date-range-field"
      ref={rootRef}
      onBlur={handleRootBlur}
    >
      <Field
        label={startLabel}
        htmlFor={startId}
        required={requiredStart}
        optional={optionalStart}
        error={shownStartError}
        errorRenderedByChild
      >
        <div className="date-field">
          <input {...inputProps('start')} />
          {shownStartError && (
            <p id={startErrorId} className="date-field-err" role="alert">
              {shownStartError}
            </p>
          )}
        </div>
      </Field>
      <Field
        label={endLabel}
        htmlFor={endId}
        required={requiredEnd}
        optional={optionalEnd}
        error={shownEndError}
        errorRenderedByChild
      >
        <div className="date-field">
          <input {...inputProps('end')} />
          {shownEndError && (
            <p id={endErrorId} className="date-field-err" role="alert">
              {shownEndError}
            </p>
          )}
        </div>
      </Field>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="dialog"
            aria-label="选择日期区间"
            className="date-cal date-range-cal"
            style={{ left: pos.left, top: pos.top }}
            onKeyDown={handlePanelKeyDown}
            onBlur={handlePanelBlur}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onLostPointerCapture={handleLostPointerCapture}
          >
            <div className="date-range-label" aria-live="polite">
              {rangeLabel}
            </div>
            <RangeCalendar
              view={view}
              today={today}
              selected={pickerSelected}
              selectedIso={selectedIso}
              preview={preview}
              initialFocusDay={focusDay}
              onViewChange={setView}
              onQuickPick={handleQuickPick}
              onRequestDayFocus={requestDayFocus}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
