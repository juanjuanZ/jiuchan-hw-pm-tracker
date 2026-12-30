import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import DateField, { isValidIsoDate } from './DateField';
import type { GanttScale } from '../pages/gantt/logic';
import './PeriodJump.css';

export type PeriodJumpTarget =
  | { kind: 'month'; year: number; month: number }
  | { kind: 'quarter'; year: number; quarter: number }
  | { kind: 'year'; year: number }
  | { kind: 'day'; date: string };

export type PeriodJumpProps = {
  scale: GanttScale;
  start: string;
  label: string;
  dataMonths: string[];
  onJump: (target: PeriodJumpTarget) => void;
};

export type PeriodJumpViewProps = {
  open: boolean;
  scale: GanttScale;
  label: string;
  currentYear: number;
  currentMonth: number;
  currentQuarter: number;
  panelYear: number;
  dataMonths: string[];
  dayDraft: string;
  onToggle: () => void;
  onPanelYear: (delta: number) => void;
  onMonth: (ym: string) => void;
  onQuarter: (year: number, quarter: number) => void;
  onYear: (year: number) => void;
  onDayChange: (value: string) => void;
  triggerRef?: RefObject<HTMLButtonElement>;
  panelRef?: RefObject<HTMLDivElement>;
  wrapRef?: RefObject<HTMLSpanElement>;
};

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function periodJumpFocusTarget(
  panel: HTMLDivElement | null,
): HTMLButtonElement | null {
  if (!panel) return null;
  return (
    panel.querySelector<HTMLButtonElement>('.gt-jp-item.is-on') ??
    panel.querySelector<HTMLButtonElement>('.gt-jp-item')
  );
}

export function PeriodJumpView({
  open,
  scale,
  label,
  currentYear,
  currentMonth,
  currentQuarter,
  panelYear,
  dataMonths,
  dayDraft,
  onToggle,
  onPanelYear,
  onMonth,
  onQuarter,
  onYear,
  onDayChange,
  triggerRef,
  panelRef,
  wrapRef,
}: PeriodJumpViewProps) {
  const dataSet = new Set(dataMonths);
  const grid =
    scale === 'month' ? (
      <div className="gt-jp-grid" role="group" aria-label="选择月份">
        {Array.from({ length: 12 }, (_, i) => i + 1).map((month) => {
          const ym = `${panelYear}-${pad2(month)}`;
          const on = panelYear === currentYear && month === currentMonth;
          return (
            <button
              key={month}
              type="button"
              className={`gt-jp-item${on ? ' is-on' : ''}`}
              data-ym={ym}
              aria-current={on ? 'true' : undefined}
              onClick={() => onMonth(ym)}
            >
              {month} 月
              {dataSet.has(ym) && <i className="gt-jp-dot" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    ) : scale === 'quarter' ? (
      <div className="gt-jp-grid" role="group" aria-label="选择季度">
        {[1, 2, 3, 4].map((quarter) => {
          const on = panelYear === currentYear && quarter === currentQuarter;
          return (
            <button
              key={quarter}
              type="button"
              className={`gt-jp-item${on ? ' is-on' : ''}`}
              data-year={panelYear}
              data-quarter={quarter}
              aria-current={on ? 'true' : undefined}
              onClick={() => onQuarter(panelYear, quarter)}
            >
              Q{quarter}
            </button>
          );
        })}
      </div>
    ) : (
      <div className="gt-jp-grid is-years" role="group" aria-label="选择年份">
        {Array.from({ length: 10 }, (_, i) => panelYear - 5 + i).map((year) => {
          const on = year === currentYear;
          return (
            <button
              key={year}
              type="button"
              className={`gt-jp-item${on ? ' is-on' : ''}`}
              data-year={year}
              aria-current={on ? 'true' : undefined}
              onClick={() => onYear(year)}
            >
              {year} 年
            </button>
          );
        })}
      </div>
    );
  return (
    <span className="gt-time-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        id="gt-month"
        type="button"
        className="gt-month gt-jp-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="gt-panel"
        onClick={onToggle}
      >
        <span id="gt-month-label">{label}</span>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <div
        ref={panelRef}
        id="gt-panel"
        className="gt-jp-panel"
        role="dialog"
        aria-label="选择时间范围"
        hidden={!open}
      >
        <div className="gt-jp-hd">
          <button
            type="button"
            className="gt-jp-nav"
            data-pnav="-1"
            aria-label="上一年"
            onClick={() => onPanelYear(-1)}
          >
            ‹
          </button>
          <span className="gt-jp-y">{panelYear} 年</span>
          <button
            type="button"
            className="gt-jp-nav"
            data-pnav="1"
            aria-label="下一年"
            onClick={() => onPanelYear(1)}
          >
            ›
          </button>
        </div>
        {grid}
        <div className="gt-jp-jump">
          <label className="gt-jp-jump-l" htmlFor="gt-day-input">
            跳到某天
          </label>
          <DateField
            id="gt-day-input"
            ariaLabel="跳到某天"
            value={dayDraft}
            onChange={onDayChange}
          />
        </div>
      </div>
    </span>
  );
}

export default function PeriodJump({
  scale,
  start,
  label,
  dataMonths,
  onJump,
}: PeriodJumpProps) {
  const [open, setOpen] = useState(false);
  const [panelYear, setPanelYear] = useState(Number(start.slice(0, 4)));
  const [dayDraft, setDayDraft] = useState('');
  const wrapRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const currentYear = Number(start.slice(0, 4));
  const currentMonth = Number(start.slice(5, 7));
  const currentQuarter = Math.floor((currentMonth - 1) / 3) + 1;

  function closePanel(refocus: boolean) {
    setOpen(false);
    setDayDraft('');
    if (refocus) triggerRef.current?.focus();
  }

  function openPanel() {
    setPanelYear(currentYear);
    setDayDraft('');
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    periodJumpFocusTarget(panelRef.current)?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      setDayDraft('');
      triggerRef.current?.focus();
    }
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Element | null;
      if (!target) return;
      if (wrapRef.current?.contains(target) || target.closest('.date-cal')) return;
      closePanel(false);
    }
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  function choose(target: PeriodJumpTarget) {
    setOpen(false);
    setDayDraft('');
    onJump(target);
    triggerRef.current?.focus();
  }

  function changeDay(next: string) {
    setDayDraft(next);
    if (!isValidIsoDate(next)) return;
    choose({ kind: 'day', date: next });
    queueMicrotask(() => triggerRef.current?.focus());
  }

  return (
    <PeriodJumpView
      open={open}
      scale={scale}
      label={label}
      currentYear={currentYear}
      currentMonth={currentMonth}
      currentQuarter={currentQuarter}
      panelYear={panelYear}
      dataMonths={dataMonths}
      dayDraft={dayDraft}
      onToggle={() => (open ? closePanel(false) : openPanel())}
      onPanelYear={(delta) => setPanelYear((year) => year + delta)}
      onMonth={(ym) =>
        choose({
          kind: 'month',
          year: Number(ym.slice(0, 4)),
          month: Number(ym.slice(5, 7)),
        })
      }
      onQuarter={(year, quarter) => choose({ kind: 'quarter', year, quarter })}
      onYear={(year) => choose({ kind: 'year', year })}
      onDayChange={changeDay}
      triggerRef={triggerRef}
      panelRef={panelRef}
      wrapRef={wrapRef}
    />
  );
}
