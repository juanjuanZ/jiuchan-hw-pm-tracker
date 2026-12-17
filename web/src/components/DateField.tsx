import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FocusEvent as ReactFocusEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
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
};

const CAL_WIDTH = 248;
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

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

export function viewOf(value: string, today: string): { year: number; month: number } {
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

export function DateCalendar({
  view,
  today,
  selected,
  onPrev,
  onNext,
  onPick,
  onToday,
  onClear,
}: {
  view: { year: number; month: number };
  today: string;
  selected: string;
  onPrev: () => void;
  onNext: () => void;
  onPick: (iso: string) => void;
  onToday: () => void;
  onClear: () => void;
}) {
  const stopFocusLoss = (event: { preventDefault: () => void }) => event.preventDefault();
  return (
    <>
      <div className="date-cal-head">
        <button
          type="button"
          className="date-cal-nav"
          aria-label="上个月"
          onMouseDown={stopFocusLoss}
          onClick={onPrev}
        >
          ‹
        </button>
        <span className="date-cal-title">
          {view.year}年{view.month}月
        </span>
        <button
          type="button"
          className="date-cal-nav"
          aria-label="下个月"
          onMouseDown={stopFocusLoss}
          onClick={onNext}
        >
          ›
        </button>
      </div>
      <div className="date-cal-grid">
        {WEEKDAYS.map((weekday) => (
          <span key={weekday} className="date-cal-week">
            {weekday}
          </span>
        ))}
        {monthCells(view.year, view.month).map((iso, index) => {
          if (!iso) return <span key={`blank-${index}`} className="date-cal-blank" />;
          const day = Number(iso.slice(8, 10));
          const cls = [
            'date-cal-day',
            iso === selected ? 'is-selected' : '',
            iso === today ? 'is-today' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button
              key={iso}
              type="button"
              className={cls}
              aria-label={iso}
              onMouseDown={stopFocusLoss}
              onClick={() => onPick(iso)}
            >
              {day}
            </button>
          );
        })}
      </div>
      <div className="date-cal-foot">
        <button
          type="button"
          className="date-cal-act"
          onMouseDown={stopFocusLoss}
          onClick={onToday}
        >
          今天
        </button>
        <button
          type="button"
          className="date-cal-act"
          onMouseDown={stopFocusLoss}
          onClick={onClear}
        >
          清除
        </button>
      </div>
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
}: DateFieldProps) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => viewOf(value, todayShanghai()));
  const [pos, setPos] = useState({ left: 8, top: 0 });
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  function openPanel() {
    if (disabled) return;
    setView(viewOf(value, todayShanghai()));
    const rect = inputRef.current?.getBoundingClientRect();
    if (rect) setPos(calendarPosition(rect, window.innerWidth));
    setOpen(true);
  }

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

  function pick(iso: string) {
    onChange(iso);
    inputRef.current?.focus();
    setOpen(false);
  }

  function panelButtons(): HTMLButtonElement[] {
    if (!panelRef.current) return [];
    return Array.from(
      panelRef.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
    );
  }

  function handleInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Tab' && open) {
      event.preventDefault();
      const buttons = panelButtons();
      const target = nextTabIndex(-1, buttons.length, event.shiftKey);
      if (target >= 0) buttons[target].focus();
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    onKeyDown?.(event);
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
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    // focus first so the triggered onFocus's setOpen(true) is superseded by setOpen(false)
    inputRef.current?.focus();
    setOpen(false);
  }

  function handleBlur(event: ReactFocusEvent<HTMLDivElement>) {
    const next = event.relatedTarget as Node | null;
    if (
      next &&
      (wrapRef.current?.contains(next) || panelRef.current?.contains(next) || false)
    ) {
      return;
    }
    if (open) setOpen(false);
    onBlur?.();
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
        placeholder="YYYY-MM-DD"
        autoComplete="off"
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        onFocus={openPanel}
        onClick={openPanel}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleInputKeyDown}
      />
      {open &&
        createPortal(
          <div
            ref={panelRef}
            className="date-cal"
            style={{ left: pos.left, top: pos.top }}
            onKeyDown={handlePanelKeyDown}
          >
            <DateCalendar
              view={view}
              today={today}
              selected={selected}
              onPrev={() => setView((prev) => shiftMonth(prev.year, prev.month, -1))}
              onNext={() => setView((prev) => shiftMonth(prev.year, prev.month, 1))}
              onPick={pick}
              onToday={() => pick(today)}
              onClear={() => pick('')}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
