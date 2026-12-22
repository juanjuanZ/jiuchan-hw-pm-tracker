import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  addDaysIso,
  nextMondayIso,
  shiftMonth,
  todayShanghai,
  isValidIsoDate,
} from './DateField';
import { dateFormatError } from './formValidation';
import { placePop } from './popPosition';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function parseLoose(raw: string): string | null {
  const text = raw.trim();
  if (!text) return '';
  const normalized =
    /^\d{8}$/.test(text)
      ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`
      : /^\d{4}年\d{1,2}月\d{1,2}日$/.test(text)
        ? text.replace(/年|月/g, '-').replace(/日$/, '')
        : text.replace(/[./]/g, '-');
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(normalized);
  if (!match) return null;
  const iso = `${match[1]}-${pad2(Number(match[2]))}-${pad2(Number(match[3]))}`;
  return isValidIsoDate(iso) ? iso : null;
}

function viewOf(value: string, today: string) {
  const base = value && isValidIsoDate(value) ? value : today;
  return { year: Number(base.slice(0, 4)), month: Number(base.slice(5, 7)) };
}

function monthGrid(year: number, month: number): (string | null)[] {
  const lead = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let day = 1; day <= days; day++) {
    cells.push(`${year}-${pad2(month)}-${pad2(day)}`);
  }
  while (cells.length < 42) cells.push(null);
  return cells;
}

export type DateBoxProps = {
  id: string;
  ariaLabel?: string;
  value: string;
  inline?: boolean;
  inputClass?: string;
  panelId?: string;
  error?: string;
  errorClass?: 'mf-err' | 'fld-err' | 'none';
  onErrorChange?: (message: string) => void;
  onInputChange?: (raw: string) => void;
  placeholder?: string;
  onCommit: (value: string) => string | null | void;
  onCancel?: () => void;
  onEscapeClosed?: () => void;
  onOpenChange?: (open: boolean) => void;
  autoFocus?: boolean;
};

export default function DateBox({
  id,
  ariaLabel,
  value,
  inline = false,
  inputClass = 'ctl df-input',
  panelId,
  error: externalError,
  errorClass = 'mf-err',
  onErrorChange,
  onInputChange,
  placeholder = 'YYYY-MM-DD',
  onCommit,
  onCancel,
  onEscapeClosed,
  onOpenChange,
  autoFocus = false,
}: DateBoxProps) {
  const today = todayShanghai();
  const [committed, setCommitted] = useState(value);
  const [sel, setSel] = useState(value);
  const [text, setText] = useState(value);
  const [open, setOpenState] = useState(inline);
  const [quick, setQuick] = useState(false);
  const [view, setView] = useState(() => viewOf(value, today));
  const [qYear, setQYear] = useState(() => viewOf(value, today).year);
  const [localError, setLocalError] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCommitted(value);
    setSel(value);
    setText(value);
    const v = viewOf(value, today);
    setView(v);
    setQYear(v.year);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  function setOpen(next: boolean) {
    setOpenState(next);
    onOpenChange?.(next);
  }

  useEffect(() => {
    if (!open || !panelRef.current || !inputRef.current || typeof window === 'undefined') return;
    const place = () => {
      if (panelRef.current && inputRef.current) placePop(panelRef.current, inputRef.current);
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, quick, view.year, view.month, qYear]);

  useEffect(() => {
    if (!inline || typeof document === 'undefined') return;
    const onDoc = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) onCancel?.();
    };
    document.addEventListener('mousedown', onDoc, true);
    return () => document.removeEventListener('mousedown', onDoc, true);
  }, [inline, onCancel]);

  useEffect(() => {
    if (inline && inputRef.current && typeof window !== 'undefined') inputRef.current.focus();
  }, [inline]);

  useEffect(() => {
    if (!inline || !autoFocus || typeof window === 'undefined') return;
    const frame = window.setTimeout(() => {
      inputRef.current?.focus();
      const el = inputRef.current;
      if (el) el.setSelectionRange(el.value.length, el.value.length);
    }, 0);
    return () => window.clearTimeout(frame);
  }, [inline, autoFocus]);

  function setErr(msg: string) {
    setLocalError(msg);
    onErrorChange?.(msg);
  }

  function openPanel() {
    setQuick(false);
    const v = viewOf(sel || committed, today);
    setView(v);
    setQYear(v.year);
    setOpen(true);
  }

  function closePanel(refocus: boolean) {
    setOpen(false);
    if (refocus) inputRef.current?.focus();
  }

  function accepted(result: string | null | void): boolean {
    if (typeof result === 'string' && result) {
      setErr(result);
      return false;
    }
    setErr('');
    return true;
  }

  function applyValue(next: string, refocus = false) {
    const result = onCommit(next);
    if (!accepted(result)) return false;
    setCommitted(next);
    setSel(next);
    setText(next);
    if (!inline) closePanel(refocus);
    if (refocus) inputRef.current?.focus();
    return true;
  }

  function commitInput(refocus: boolean): boolean {
    const raw = inputRef.current?.value ?? text;
    const parsed = parseLoose(raw);
    if (parsed === null) {
      setErr(dateFormatError(raw.trim()));
      if (refocus) inputRef.current?.focus();
      return false;
    }
    return applyValue(parsed, refocus);
  }

  function cancelPanel() {
    setText(committed);
    setSel(committed);
    setLocalError('');
    setOpen(false);
    if (inline) onCancel?.();
    else inputRef.current?.focus();
  }

  function handleCalendarValue(next: string) {
    const result = onCommit(next);
    if (!accepted(result)) return;
    setCommitted(next);
    setSel(next);
    setText(next);
    if (!inline) {
      closePanel(false);
      inputRef.current?.focus();
    }
  }

  function moveDay(target: string) {
    setSel(target);
    setView(viewOf(target, today));
    if (typeof window === 'undefined') return 0;
    const raf = window.setTimeout(() => {
      const btn = panelRef.current?.querySelector<HTMLButtonElement>(
        `.df-day[data-date="${target}"]`,
      );
      btn?.focus();
    }, 0);
    return raf;
  }

  function focusCalendar() {
    if (open) {
      panelRef.current?.querySelector<HTMLButtonElement>('.df-day.is-on, .df-day')?.focus();
    }
  }

  function dayKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (!target.classList.contains('df-day')) return;
    const iso = target.getAttribute('data-date');
    if (!iso) return;
    let next: string | null = null;
    if (event.key === 'ArrowLeft') next = addDaysIso(iso, -1);
    else if (event.key === 'ArrowRight') next = addDaysIso(iso, 1);
    else if (event.key === 'ArrowUp') next = addDaysIso(iso, -7);
    else if (event.key === 'ArrowDown') next = addDaysIso(iso, 7);
    else if (event.key === 'PageUp' || event.key === 'PageDown') {
      const [y, m, d] = iso.split('-').map(Number);
      const shifted = shiftMonth(y, m, event.key === 'PageUp' ? -1 : 1);
      const last = new Date(Date.UTC(shifted.year, shifted.month, 0)).getUTCDate();
      next = `${shifted.year}-${pad2(shifted.month)}-${pad2(Math.min(d, last))}`;
    } else if (event.key === 'Home' || event.key === 'End') {
      const [y, m, d] = iso.split('-').map(Number);
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      next = addDaysIso(iso, event.key === 'Home' ? -dow : 6 - dow);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleCalendarValue(iso);
      return;
    }
    if (next) {
      event.preventDefault();
      moveDay(next);
    }
  }

  function inputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (inline) {
        const raw = inputRef.current?.value ?? text;
        const parsed = parseLoose(raw);
        if (parsed === null) {
          setErr(dateFormatError(raw.trim()));
          return;
        }
        applyValue(parsed, false);
      } else if (open) {
        commitInput(true);
      } else if ((inputRef.current?.value ?? text).trim() !== committed) {
        commitInput(true);
      } else {
        openPanel();
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (open && !inline) cancelPanel();
      else if (inline) onCancel?.();
      else onEscapeClosed?.();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) openPanel();
      window.setTimeout(focusCalendar, 0);
    } else if (event.key === 'Tab' && inline) {
      const raw = inputRef.current?.value ?? text;
      const parsed = parseLoose(raw);
      if (parsed === null) {
        setErr(dateFormatError(raw.trim()));
        event.preventDefault();
      } else if (parsed !== committed) {
        event.preventDefault();
        applyValue(parsed, false);
      } else {
        onCancel?.();
      }
    }
  }

  function inputChange(next: string) {
    setText(next);
    onInputChange?.(next);
    const parsed = parseLoose(next);
    if (parsed) {
      setSel(parsed);
      setView(viewOf(parsed, today));
      setQuick(false);
    }
    if (parsed !== null) setErr('');
  }

  function inputBlur() {
    if (inline) return;
    window.setTimeout(() => {
      if (!inputRef.current || !inputRef.current.isConnected) return;
      if (wrapRef.current?.contains(document.activeElement)) return;
      if (open) {
        closePanel(false);
        commitInput(false);
      } else if ((inputRef.current?.value ?? text).trim() !== committed) {
        commitInput(false);
      }
    }, 0);
  }

  const shownError = localError || externalError || '';
  const selectedYear = sel ? Number(sel.slice(0, 4)) : 0;
  const selectedMonth = sel ? Number(sel.slice(5, 7)) : 0;
  const cells = monthGrid(view.year, view.month);
  const years = Array.from({ length: 10 }, (_, index) => qYear - 5 + index);
  const months = Array.from({ length: 12 }, (_, index) => index + 1);

  return (
    <div className="df-wrap" ref={wrapRef}>
      <input
        ref={inputRef}
        id={id}
        className={`${inputClass}${shownError ? ' invalid' : ''}`}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-invalid={shownError ? 'true' : undefined}
        value={text}
        onChange={(event) => inputChange(event.target.value)}
        onClick={() => {
          if (!open && !inline) openPanel();
        }}
        onKeyDown={inputKeyDown}
        onBlur={inputBlur}
      />
      <div
        ref={panelRef}
        id={panelId ?? `${id}-panel`}
        className="df-panel"
        role="dialog"
        aria-label="选择日期"
        hidden={!open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          const target = event.target as HTMLElement;
          const nav = target.closest<HTMLElement>('[data-dnav]');
          if (nav) {
            const next = shiftMonth(view.year, view.month, Number(nav.dataset.dnav));
            setView(next);
            return;
          }
          const qnav = target.closest<HTMLElement>('[data-qnav]');
          if (qnav) {
            setQYear((prev) => prev + Number(qnav.dataset.qnav));
            return;
          }
          const ym = target.closest<HTMLElement>('.df-ym');
          if (ym) {
            if (!quick) {
              setQYear(view.year);
              setQuick(true);
            }
            return;
          }
          const yearBtn = target.closest<HTMLElement>('.df-qyear');
          if (yearBtn) {
            setQYear(Number(yearBtn.dataset.year));
            return;
          }
          const monthBtn = target.closest<HTMLElement>('.df-qmonth');
          if (monthBtn) {
            setView({ year: qYear, month: Number(monthBtn.dataset.month) + 1 });
            setQuick(false);
            return;
          }
          const dayBtn = target.closest<HTMLElement>('.df-day');
          if (dayBtn && dayBtn.dataset.date) {
            handleCalendarValue(dayBtn.dataset.date);
            return;
          }
          const quickBtn = target.closest<HTMLElement>('.df-qbtn');
          if (quickBtn) {
            const q = quickBtn.dataset.q;
            if (q === 'today') handleCalendarValue(today);
            else if (q === 'tomorrow') handleCalendarValue(addDaysIso(today, 1));
            else if (q === 'nextmon') handleCalendarValue(nextMondayIso(today));
            else if (q === 'clear') handleCalendarValue('');
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (inline) onCancel?.();
            else cancelPanel();
            return;
          }
          if (event.key === 'Enter' && (event.target as HTMLElement).classList.contains('df-qbtn')) {
            event.preventDefault();
            (event.target as HTMLElement).click();
            return;
          }
          dayKey(event);
        }}
      >
        {open && (
          <>
            <div className="df-hd">
              <button
                type="button"
                className="df-nav"
                data-dnav={quick ? undefined : -1}
                data-qnav={quick ? -1 : undefined}
                aria-label={quick ? '上一年' : '上个月'}
              >
                ‹
              </button>
              <button
                type="button"
                className="df-ym"
                aria-label={quick ? `返回日历 ${qYear} 年` : '选择年月'}
              >
                {quick ? `${qYear} 年` : `${view.year} 年 ${view.month} 月`}
              </button>
              <button
                type="button"
                className="df-nav"
                data-dnav={quick ? undefined : 1}
                data-qnav={quick ? 1 : undefined}
                aria-label={quick ? '下一年' : '下个月'}
              >
                ›
              </button>
            </div>
            {quick ? (
              <div className="df-quick">
                <div className="df-ygrid">
                  {years.map((year) => (
                    <button
                      key={year}
                      type="button"
                      className={`df-qi df-qyear${year === qYear ? ' is-on' : ''}`}
                      data-year={year}
                    >
                      {year}
                    </button>
                  ))}
                </div>
                <div className="df-mgrid">
                  {months.map((month) => (
                    <button
                      key={month}
                      type="button"
                      className={`df-qi df-qmonth${
                        selectedYear === qYear && selectedMonth === month ? ' is-on' : ''
                      }`}
                      data-month={month - 1}
                    >
                      {month} 月
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div className="df-wd">
                  {WEEKDAYS.map((day, index) => (
                    <span key={day} className={index === 0 || index === 6 ? 'is-weekend' : undefined}>
                      {day}
                    </span>
                  ))}
                </div>
                <div className="df-grid">
                  {cells.map((iso, index) => (
                    <div key={index} className="df-cell">
                      {iso && (
                        <button
                          type="button"
                          className={`df-day${
                            index % 7 === 0 || index % 7 === 6 ? ' is-weekend' : ''
                          }${iso === today ? ' is-today' : ''}${iso === sel ? ' is-on' : ''}`}
                          data-date={iso}
                          aria-label={iso}
                          aria-current={iso === today ? 'date' : undefined}
                          aria-pressed={iso === sel ? 'true' : undefined}
                        >
                          {Number(iso.slice(8, 10))}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
            <div className="df-foot">
              <button type="button" className="df-qbtn" data-q="today">
                今天
              </button>
              <button type="button" className="df-qbtn" data-q="tomorrow">
                明天
              </button>
              <button type="button" className="df-qbtn" data-q="nextmon">
                下周一
              </button>
              <button type="button" className="df-qbtn" data-q="clear">
                清空
              </button>
            </div>
          </>
        )}
      </div>
      {shownError && errorClass === 'mf-err' && (
        <div className="mf-err" role="alert">
          {shownError}
        </div>
      )}
      {shownError && errorClass === 'fld-err' && (
        <div className="fld-err" role="alert">
          {shownError}
        </div>
      )}
    </div>
  );
}
