import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { DayPicker } from 'react-day-picker';
import type { DayButtonProps } from 'react-day-picker';
import { zhCN } from 'react-day-picker/locale';
import './DateField.css';

export type DateFieldProps = {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  id?: string;
  ariaLabel?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  className?: string;
  required?: boolean;
  error?: string;
};

export type DateTextView = { year: number; month: number };

const CAL_WIDTH = 248;
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function todayShanghai(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(now);
}

export function isValidIsoDate(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const [y, m, d] = raw.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
  );
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function isoFromDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function dateFromIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export type DateTextParse =
  | { ok: true; value: string }
  | { ok: false; error: string };

export function parseDateText(raw: string, required = false): DateTextParse {
  const text = raw.trim();
  if (!text) {
    return required
      ? { ok: false, error: '日期不能为空，请填写日期（当前为空）' }
      : { ok: true, value: '' };
  }
  const bad = {
    ok: false as const,
    error: `日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「${text}」）`,
  };
  let match = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (!match) match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (!match) {
    return bad;
  }
  const [, y, m, d] = match;
  const iso = `${y}-${pad2(Number(m))}-${pad2(Number(d))}`;
  if (!isValidIsoDate(iso)) {
    return bad;
  }
  return { ok: true, value: iso };
}

export function normalizeDateInput(raw: string): string {
  const parsed = parseDateText(raw);
  return parsed.ok ? parsed.value : '';
}

export function addDaysIso(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + delta));
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

export function nextMondayIso(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const delta = dow === 1 ? 7 : (8 - dow) % 7;
  return addDaysIso(iso, delta);
}

export function monthCells(year: number, month: number): (string | null)[] {
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let day = 1; day <= days; day++) {
    cells.push(`${year}-${pad2(month)}-${pad2(day)}`);
  }
  return cells;
}

export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export function calendarKeyTarget(iso: string, key: string): string | null {
  if (!isValidIsoDate(iso)) return null;
  if (key === 'ArrowLeft') return addDaysIso(iso, -1);
  if (key === 'ArrowRight') return addDaysIso(iso, 1);
  if (key === 'ArrowUp') return addDaysIso(iso, -7);
  if (key === 'ArrowDown') return addDaysIso(iso, 7);
  if (key === 'Home' || key === 'End') {
    const [y, m, d] = iso.split('-').map(Number);
    const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
    return addDaysIso(iso, key === 'Home' ? -dow : 6 - dow);
  }
  if (key === 'PageUp' || key === 'PageDown') {
    const [y, m, d] = iso.split('-').map(Number);
    const next = shiftMonth(y, m, key === 'PageUp' ? -1 : 1);
    const lastDay = new Date(Date.UTC(next.year, next.month, 0)).getUTCDate();
    return `${next.year}-${pad2(next.month)}-${pad2(Math.min(d, lastDay))}`;
  }
  return null;
}

export function viewOf(value: string, today: string): DateTextView {
  const base = isValidIsoDate(value) ? value : today;
  const [year, month] = base.split('-').map(Number);
  return { year, month };
}

export function calendarPosition(
  rect: { left: number; right: number; bottom: number },
  viewportWidth: number,
): { left: number; top: number } {
  let left = rect.left;
  if (left + CAL_WIDTH + 8 > viewportWidth) left = rect.right - CAL_WIDTH;
  if (left < 8) left = 8;
  return { left, top: rect.bottom + 4 };
}

function CalendarDayButton({ day, modifiers, ...buttonProps }: DayButtonProps) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (modifiers.focused) ref.current?.focus();
  }, [modifiers.focused]);
  const cls = [
    'date-cal-day',
    modifiers.selected ? 'is-selected' : '',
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

export function EmptyCaption() {
  return <></>;
}

export function DateCalendarFooter({
  today,
  required = false,
  onPick,
}: {
  today: string;
  required?: boolean;
  onPick: (iso: string) => void;
}) {
  return (
    <div className="date-cal-foot">
      <button type="button" className="date-cal-act" onClick={() => onPick(today)}>
        今天
      </button>
      <button
        type="button"
        className="date-cal-act"
        onClick={() => onPick(addDaysIso(today, 1))}
      >
        明天
      </button>
      <button
        type="button"
        className="date-cal-act"
        onClick={() => onPick(nextMondayIso(today))}
      >
        下周一
      </button>
      {!required && (
        <button type="button" className="date-cal-act" onClick={() => onPick('')}>
          清空
        </button>
      )}
    </div>
  );
}

export function quickYears(year: number): number[] {
  return Array.from({ length: 10 }, (_, index) => year - 5 + index);
}

export function DateQuickPicker({
  view,
  today,
  selected = '',
  qYear,
  required = false,
  onQYear,
  onViewChange,
  onPick,
}: {
  view: DateTextView;
  today: string;
  selected?: string;
  qYear: number;
  required?: boolean;
  onQYear: (year: number) => void;
  onViewChange: (view: DateTextView) => void;
  onPick: (iso: string) => void;
}) {
  const [todayYear, todayMonth] = today.split('-').map(Number);
  const hasSelected = isValidIsoDate(selected);
  const selectedYear = hasSelected ? Number(selected.slice(0, 4)) : 0;
  const selectedMonth = hasSelected ? Number(selected.slice(5, 7)) : 0;
  const years = quickYears(qYear);
  const months = Array.from({ length: 12 }, (_, index) => index + 1);

  return (
    <>
      <div className="date-cal-head">
        <button
          type="button"
          className="date-cal-nav"
          aria-label="上一年"
          onClick={() => onQYear(qYear - 1)}
        >
          ‹
        </button>
        <span className="date-cal-title">{qYear} 年</span>
        <button
          type="button"
          className="date-cal-nav"
          aria-label="下一年"
          onClick={() => onQYear(qYear + 1)}
        >
          ›
        </button>
      </div>
      <div className="date-cal-qgrid date-cal-ygrid" role="group" aria-label="选择年份">
        {years.map((year) => {
          const on = year === qYear;
          const cls = [
            'date-cal-qcell',
            on ? 'is-selected' : '',
            year === todayYear ? 'is-today' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button
              key={year}
              type="button"
              className={cls}
              aria-label={`${year} 年`}
              aria-pressed={on}
              autoFocus={on}
              onClick={() => onQYear(year)}
            >
              {year} 年
            </button>
          );
        })}
      </div>
      <div className="date-cal-qgrid date-cal-mgrid" role="group" aria-label="选择月份">
        {months.map((month) => {
          const on = selectedYear === qYear && selectedMonth === month;
          const cls = [
            'date-cal-qcell',
            on ? 'is-selected' : '',
            qYear === todayYear && month === todayMonth ? 'is-today' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button
              key={month}
              type="button"
              className={cls}
              aria-label={`${qYear} 年 ${month} 月`}
              aria-pressed={on}
              onClick={() => {
                onViewChange({ year: qYear, month });
              }}
            >
              {month} 月
            </button>
          );
        })}
      </div>
      <DateCalendarFooter today={today} required={required} onPick={onPick} />
    </>
  );
}

export function DateCalendar({
  view,
  today,
  selected,
  required = false,
  initialFocusDay = false,
  onViewChange,
  onPick,
}: {
  view: DateTextView;
  today: string;
  selected: string;
  required?: boolean;
  initialFocusDay?: boolean;
  onViewChange: (view: DateTextView) => void;
  onPick: (iso: string) => void;
}) {
  const [quick, setQuick] = useState(false);
  const [qYear, setQYear] = useState(view.year);
  const [focusDay, setFocusDay] = useState(initialFocusDay);
  const footer = <DateCalendarFooter today={today} required={required} onPick={onPick} />;

  function openQuick() {
    setQYear(view.year);
    setFocusDay(false);
    setQuick(true);
  }

  if (quick) {
    return (
      <DateQuickPicker
        view={view}
        today={today}
        selected={selected}
        qYear={qYear}
        required={required}
        onQYear={setQYear}
        onViewChange={(next) => {
          onViewChange(next);
          setQuick(false);
          setFocusDay(true);
        }}
        onPick={onPick}
      />
    );
  }

  return (
    <>
      <div className="date-cal-head">
        <button
          type="button"
          className="date-cal-nav"
          aria-label="上个月"
          onClick={() => onViewChange(shiftMonth(view.year, view.month, -1))}
        >
          ‹
        </button>
        <button
          type="button"
          className="date-cal-title-btn"
          aria-label="选择年月"
          onClick={openQuick}
        >
          {view.year} 年 {view.month} 月
        </button>
        <button
          type="button"
          className="date-cal-nav"
          aria-label="下个月"
          onClick={() => onViewChange(shiftMonth(view.year, view.month, 1))}
        >
          ›
        </button>
      </div>
      <DayPicker
        mode="single"
        selected={selected ? dateFromIso(selected) : undefined}
        onSelect={(date) => {
          if (date) onPick(isoFromDate(date));
        }}
        month={new Date(view.year, view.month - 1, 1)}
        onMonthChange={(date) =>
          onViewChange({ year: date.getFullYear(), month: date.getMonth() + 1 })
        }
        today={dateFromIso(today)}
        weekStartsOn={1}
        locale={zhCN}
        autoFocus={focusDay}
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
          today: 'is-today',
        }}
        components={{ MonthCaption: EmptyCaption, DayButton: CalendarDayButton }}
      />
      {footer}
    </>
  );
}

export function nextTabIndex(current: number, count: number, shift: boolean): number {
  if (count <= 0) return -1;
  if (shift) return current <= 0 ? count - 1 : current - 1;
  return current < 0 || current >= count - 1 ? 0 : current + 1;
}

export default function DateField({
  value,
  onChange,
  onBlur,
  onKeyDown,
  id,
  ariaLabel,
  autoFocus,
  disabled,
  className,
  required = false,
  error: externalError,
}: DateFieldProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState('');
  const [view, setView] = useState(() => viewOf(value, todayShanghai()));
  const [pos, setPos] = useState({ left: 8, top: 0 });
  const [focusDay, setFocusDay] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const focusedRef = useRef(false);
  const skipOpenRef = useRef(false);
  const lastValueRef = useRef(value);
  const pendingFocusRef = useRef('');
  const reactId = useId();
  const panelId = `${reactId}-panel`;
  const errorId = `${reactId}-err`;
  const shownError = externalError || error;

  useEffect(() => {
    lastValueRef.current = value;
    if (!focusedRef.current) {
      setDraft(value);
      setError('');
    }
  }, [value]);

  function emit(next: string) {
    if (next === lastValueRef.current) return;
    lastValueRef.current = next;
    onChange(next);
  }

  function openPanel(focusPanel = false) {
    if (disabled || open || skipOpenRef.current) return;
    const today = todayShanghai();
    setView(viewOf(isValidIsoDate(value) ? value : '', today));
    pendingFocusRef.current = '';
    setFocusDay(focusPanel);
    const rect = inputRef.current?.getBoundingClientRect();
    if (rect) setPos(calendarPosition(rect, window.innerWidth));
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const iso = pendingFocusRef.current;
    if (!iso) return;
    pendingFocusRef.current = '';
    const button = panelRef.current?.querySelector<HTMLButtonElement>(
      `button[data-date="${iso}"]`,
    );
    button?.focus();
  }, [view, open]);

  useEffect(() => {
    if (!open) return;
    if (!isValidIsoDate(value)) return;
    const next = viewOf(value, todayShanghai());
    setView((prev) =>
      prev.year === next.year && prev.month === next.month ? prev : next,
    );
  }, [value, open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);

  function commitDraft(raw: string): boolean {
    const parsed = parseDateText(raw, required);
    if (!parsed.ok) {
      setError(parsed.error);
      return false;
    }
    setError('');
    setDraft(parsed.value);
    emit(parsed.value);
    return true;
  }

  function focusInputWithoutReopen() {
    const input = inputRef.current;
    if (!input) return;
    skipOpenRef.current = true;
    input.focus();
    skipOpenRef.current = false;
  }

  function pick(iso: string) {
    setDraft(iso);
    setError('');
    emit(iso);
    setOpen(false);
    focusInputWithoutReopen();
  }

  function cancelEdit() {
    setDraft(value);
    setError('');
    setOpen(false);
    setFocusDay(false);
    focusInputWithoutReopen();
  }

  function panelButtons(): HTMLButtonElement[] {
    if (!panelRef.current) return [];
    return Array.from(
      panelRef.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
    );
  }

  function handleInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Tab' && open) {
      setOpen(false);
      setFocusDay(false);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) openPanel(true);
      return;
    }
    if (event.key === 'Escape' && (open || error)) {
      event.preventDefault();
      event.stopPropagation();
      if (open) cancelEdit();
      else {
        setDraft(value);
        setError('');
        inputRef.current?.focus();
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (commitDraft(draft)) setOpen(false);
      onKeyDown?.(event);
      return;
    }
    onKeyDown?.(event);
  }

  function focusCalendarDay(iso: string) {
    const next = viewOf(iso, today);
    if (next.year !== view.year || next.month !== view.month) {
      pendingFocusRef.current = iso;
      setView(next);
      return;
    }
    panelRef.current
      ?.querySelector<HTMLButtonElement>(`button[data-date="${iso}"]`)
      ?.focus();
  }

  function handlePanelKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Tab') {
      event.preventDefault();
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
    if (event.key === 'Enter') return;
    const target = event.target as HTMLElement;
    const iso = target.dataset?.date;
    if (!iso || !target.classList.contains('date-cal-day')) return;
    const nextIso = calendarKeyTarget(iso, event.key);
    if (!nextIso) return;
    event.preventDefault();
    focusCalendarDay(nextIso);
  }

  function handleBlur(event: ReactFocusEvent<HTMLDivElement>) {
    const next = event.relatedTarget as Node | null;
    if (
      next &&
      (wrapRef.current?.contains(next) || panelRef.current?.contains(next) || false)
    ) {
      return;
    }
    focusedRef.current = false;
    const parsed = parseDateText(draft, required);
    if (parsed.ok) {
      setDraft(parsed.value);
      setError('');
      emit(parsed.value);
    } else {
      const raw = draft.trim();
      setDraft(raw);
      setError(parsed.error);
      if (raw) emit(raw);
    }
    setOpen(false);
    setFocusDay(false);
    onBlur?.();
  }

  function handleInputChange(event: React.ChangeEvent<HTMLInputElement>) {
    const raw = event.target.value;
    setDraft(raw);
    const text = raw.trim();
    if (!text) {
      setError('');
      return;
    }
    const complete = /^\d{8}$/.test(text) || /^\d{4}[-/.]\d{2}[-/.]\d{2}$/.test(text);
    if (!complete) {
      setError('');
      return;
    }
    const parsed = parseDateText(text, required);
    if (parsed.ok) {
      setError('');
      setDraft(parsed.value);
      emit(parsed.value);
    } else {
      setError(parsed.error);
    }
  }

  const today = todayShanghai();
  const selected = isValidIsoDate(value) ? value : '';

  return (
    <div className="date-field" ref={wrapRef} onBlur={handleBlur}>
      <input
        ref={inputRef}
        id={id}
        className={className}
        type="text"
        inputMode="numeric"
        placeholder="—"
        autoComplete="off"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={panelId}
        aria-invalid={shownError ? true : undefined}
        aria-describedby={shownError ? errorId : undefined}
        aria-required={required || undefined}
        value={draft}
        disabled={disabled}
        autoFocus={autoFocus}
        onFocus={() => {
          focusedRef.current = true;
          openPanel();
        }}
        onClick={() => openPanel()}
        onChange={handleInputChange}
        onKeyDown={handleInputKeyDown}
      />
      {shownError && (
        <p id={errorId} className="date-field-err" role="alert">
          {shownError}
        </p>
      )}
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="dialog"
            aria-label="选择日期"
            className="date-cal"
            style={{ left: pos.left, top: pos.top }}
            onKeyDown={handlePanelKeyDown}
            onBlur={handleBlur}
          >
            <DateCalendar
              view={view}
              today={today}
              selected={selected}
              required={required}
              initialFocusDay={focusDay}
              onViewChange={setView}
              onPick={pick}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
