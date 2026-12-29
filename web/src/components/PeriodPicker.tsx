import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { isValidIsoDate } from './DateField';
import DateRangeField from './DateRangeField';
import './PeriodPicker.css';

export type PeriodOption = { key: string; label: string };
export type PeriodValue = { key: string; start: string; end: string };

export type PeriodPickerProps = {
  value: PeriodValue;
  options: PeriodOption[];
  onChange: (next: PeriodValue) => void;
};

export function customPeriodError(start: string, end: string): string {
  if (isValidIsoDate(start) && isValidIsoDate(end) && start > end) {
    return '结束不能早于开始';
  }
  return '';
}

export function customPeriodPatch(start: string, end: string): PeriodValue | null {
  if (!isValidIsoDate(start) || !isValidIsoDate(end) || start > end) return null;
  return { key: 'custom', start, end };
}

export function periodPickerLabel(value: PeriodValue, options: PeriodOption[]): string {
  if (value.key === 'custom') return '自定义';
  return options.find((option) => option.key === value.key)?.label ?? '';
}

export function periodRangeText(value: PeriodValue): string {
  if (value.key === 'all') return '全部';
  if (isValidIsoDate(value.start) && isValidIsoDate(value.end)) {
    return `${value.start} ~ ${value.end}`;
  }
  return '';
}

export type PeriodPickerViewProps = {
  open: boolean;
  value: PeriodValue;
  options: PeriodOption[];
  draftStart: string;
  draftEnd: string;
  error: string;
  onToggle: () => void;
  onQuick: (key: string) => void;
  onStartChange: (value: string) => void;
  onEndChange: (value: string) => void;
  triggerRef?: RefObject<HTMLButtonElement>;
  panelRef?: RefObject<HTMLDivElement>;
};

export function PeriodPickerView({
  open,
  value,
  options,
  draftStart,
  draftEnd,
  error,
  onToggle,
  onQuick,
  onStartChange,
  onEndChange,
  triggerRef,
  panelRef,
}: PeriodPickerViewProps) {
  return (
    <div className={`period-picker${open ? ' is-open' : ''}`}>
      <div className="period-head">
        <button
          ref={triggerRef}
          type="button"
          className="period-trigger"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls="period-panel"
          onClick={onToggle}
        >
          <span>{periodPickerLabel(value, options)}</span>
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
      </div>
      <div className="period-cur">
        <span className="period-range-label">当前范围</span>
        <button
          type="button"
          className="period-range-btn"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls="period-panel"
          onClick={onToggle}
        >
          {periodRangeText(value)}
        </button>
      </div>
      <div
        ref={panelRef}
        id="period-panel"
        className="period-panel"
        role="dialog"
        aria-label="选择时间范围"
        hidden={!open}
      >
        <div className="period-quick" role="group" aria-label="快捷时间范围">
          {options.map((option) => {
            const on = value.key === option.key;
            return (
              <button
                key={option.key}
                type="button"
                className={`period-btn${on ? ' is-active' : ''}`}
                aria-pressed={on}
                onClick={() => onQuick(option.key)}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <div className="period-custom">
          <span className="period-custom-k">自定义起止</span>
          <DateRangeField
            startLabel="开始日期"
            endLabel="结束日期"
            startId="period-custom-start"
            endId="period-custom-end"
            startAriaLabel="自定义开始日期"
            endAriaLabel="自定义结束日期"
            start={draftStart}
            end={draftEnd}
            errorEnd={error}
            onChangeStart={onStartChange}
            onChangeEnd={onEndChange}
          />
        </div>
      </div>
    </div>
  );
}

export default function PeriodPicker({
  value,
  options,
  onChange,
}: PeriodPickerProps) {
  const [open, setOpen] = useState(false);
  const [draftStart, setDraftStart] = useState(value.start);
  const [draftEnd, setDraftEnd] = useState(value.end);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const latestDrafts = useRef({ start: draftStart, end: draftEnd });
  latestDrafts.current = { start: draftStart, end: draftEnd };
  const error = customPeriodError(draftStart, draftEnd);

  useEffect(() => {
    setDraftStart(value.start);
    setDraftEnd(value.end);
  }, [value.key, value.start, value.end]);

  useEffect(() => {
    if (!open) return;
    const first = panelRef.current?.querySelector<HTMLButtonElement>(
      '.period-btn.is-active, .period-btn',
    );
    first?.focus();
  }, [open]);

  function resetDrafts() {
    setDraftStart(value.start);
    setDraftEnd(value.end);
  }

  function closePanel(refocus: boolean) {
    setOpen(false);
    resetDrafts();
    if (refocus) triggerRef.current?.focus();
  }

  function chooseQuick(key: string) {
    setDraftStart('');
    setDraftEnd('');
    onChange({ key, start: '', end: '' });
    setOpen(false);
    triggerRef.current?.focus();
  }

  function changeDraft(nextStart: string, nextEnd: string) {
    latestDrafts.current = { start: nextStart, end: nextEnd };
    setDraftStart(nextStart);
    setDraftEnd(nextEnd);
    const patch = customPeriodPatch(nextStart, nextEnd);
    if (!patch) return;
    if (
      value.key === 'custom' &&
      value.start === patch.start &&
      value.end === patch.end
    ) {
      return;
    }
    onChange(patch);
  }

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (error) {
        event.preventDefault();
        setDraftStart(value.start);
        setDraftEnd(value.end);
        return;
      }
      setOpen(false);
      resetDrafts();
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
  }, [open, error, value.start, value.end]);

  return (
    <div className="period-picker-wrap" ref={wrapRef}>
      <PeriodPickerView
        open={open}
        value={value}
        options={options}
        draftStart={draftStart}
        draftEnd={draftEnd}
        error={error}
        onToggle={() => (open ? closePanel(false) : setOpen(true))}
        onQuick={chooseQuick}
        onStartChange={(next) => changeDraft(next, latestDrafts.current.end)}
        onEndChange={(next) => changeDraft(latestDrafts.current.start, next)}
        triggerRef={triggerRef}
        panelRef={panelRef}
      />
    </div>
  );
}
