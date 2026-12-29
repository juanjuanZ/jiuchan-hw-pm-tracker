import { useEffect, useRef, useState } from 'react';
import DateRangeField from './DateRangeField';
import { portalToBody } from './popPosition';

export type InlineDateRangeProps = {
  id: string;
  anchorId: string;
  startLabel: string;
  endLabel: string;
  startId: string;
  endId: string;
  start: string;
  end: string;
  initialFocus?: 'start' | 'end';
  requiredStart?: boolean;
  requiredEnd?: boolean;
  optionalStart?: boolean;
  optionalEnd?: boolean;
  errorStart?: string;
  errorEnd?: string;
  onChangeStart: (value: string) => void;
  onChangeEnd: (value: string) => void;
  onRangeCommit: (start: string, end: string) => void;
  onFieldCommit: (which: 'start' | 'end', value: string) => void;
  onClose: () => void;
};

export function inlineRangePosition(
  rect: { left: number; right: number; top?: number; bottom: number },
  viewportWidth: number,
  viewportHeight: number,
  popWidth: number,
  popHeight: number,
): { left: number; top: number } {
  const margin = 8;
  const maxLeft = Math.max(margin, viewportWidth - popWidth - margin);
  const left = Math.min(Math.max(rect.left, margin), maxLeft);
  const below = rect.bottom + 4;
  if (below + popHeight <= viewportHeight - margin) return { left, top: below };
  const rectTop = typeof rect.top === 'number' ? rect.top : rect.bottom;
  const above = rectTop - 4 - popHeight;
  if (above >= margin) return { left, top: above };
  return { left, top: Math.max(margin, viewportHeight - popHeight - margin) };
}

export default function InlineDateRange({
  id,
  anchorId,
  startLabel,
  endLabel,
  startId,
  endId,
  start,
  end,
  initialFocus = 'start',
  requiredStart,
  requiredEnd,
  optionalStart,
  optionalEnd,
  errorStart,
  errorEnd,
  onChangeStart,
  onChangeEnd,
  onRangeCommit,
  onFieldCommit,
  onClose,
}: InlineDateRangeProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [pos, setPos] = useState({ left: 8, top: 0 });
  const [layoutTick, setLayoutTick] = useState(0);
  const placeRef = useRef<() => void>(() => {});
  const cancelRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const place = () => {
      const anchor = document.getElementById(anchorId);
      const pop = rootRef.current;
      if (!anchor || !pop) return;
      if (typeof anchor.getBoundingClientRect !== 'function') return;
      const rect = anchor.getBoundingClientRect();
      const popRect =
        typeof pop.getBoundingClientRect === 'function' ? pop.getBoundingClientRect() : null;
      setPos(
        inlineRangePosition(
          rect,
          window.innerWidth,
          window.innerHeight,
          popRect?.width || pop.offsetWidth || 320,
          popRect?.height || pop.offsetHeight || 0,
        ),
      );
      setLayoutTick((tick) => tick + 1);
    };
    placeRef.current = place;
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      placeRef.current = () => {};
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchorId]);

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const pop = rootRef.current;
    if (!pop) return;
    const observer = new ResizeObserver(() => {
      placeRef.current();
    });
    observer.observe(pop);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const el = document.getElementById(initialFocus === 'start' ? startId : endId);
    if (el && typeof (el as HTMLElement).focus === 'function') (el as HTMLElement).focus();
  }, [initialFocus, startId, endId]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onDoc = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (rootRef.current?.contains(target as Node)) return;
      if (typeof target.closest === 'function' && target.closest('.date-range-cal')) return;
      const anchor = document.getElementById(anchorId);
      if (anchor && anchor.contains(target as Node)) {
        cancelRef.current?.();
        return;
      }
      cancelRef.current?.();
      onCloseRef.current();
    };
    document.addEventListener('mousedown', onDoc, true);
    return () => document.removeEventListener('mousedown', onDoc, true);
  }, [anchorId]);

  return portalToBody(
    <div
      ref={rootRef}
      id={id}
      className="inline-range-pop"
      role="dialog"
      aria-label={`${startLabel}~${endLabel}`}
      style={{ left: pos.left, top: pos.top }}
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        cancelRef.current?.();
        onCloseRef.current();
      }}
    >
      <DateRangeField
        start={start}
        end={end}
        onChangeStart={onChangeStart}
        onChangeEnd={onChangeEnd}
        onRangeCommit={onRangeCommit}
        onFieldCommit={onFieldCommit}
        startLabel={startLabel}
        endLabel={endLabel}
        startId={startId}
        endId={endId}
        startAriaLabel={startLabel}
        endAriaLabel={endLabel}
        requiredStart={requiredStart}
        requiredEnd={requiredEnd}
        optionalStart={optionalStart}
        optionalEnd={optionalEnd}
        errorStart={errorStart}
        errorEnd={errorEnd}
        calendarAnchor={() => {
          const pop = rootRef.current;
          if (!pop || typeof pop.getBoundingClientRect !== 'function') return null;
          return pop.getBoundingClientRect();
        }}
        calendarAnchorKey={`${pos.left}:${pos.top}:${layoutTick}`}
        cancelRef={cancelRef}
      />
    </div>,
  );
}
