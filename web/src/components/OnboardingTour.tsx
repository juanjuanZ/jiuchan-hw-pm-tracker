import { useEffect, useRef, useState, type CSSProperties, type Ref } from 'react';
import { listProjects } from '../api/client';
import './OnboardingTour.css';

export type TourRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export type TourSize = {
  width: number;
  height: number;
};

export type TourPlacement = 'below' | 'above' | 'right' | 'left' | 'center';

export type TourPosition = {
  left: number;
  top: number;
  placement: TourPlacement;
};

export type TourStep = {
  target: string;
  text: string;
};

export const TOUR_STEPS: TourStep[] = [
  {
    target: 'sidebar-nav',
    text: '欢迎使用项目跟踪汇报工具。跟着 8 步快速上手，随时可跳过；之后侧栏底部『使用指引』可重看。',
  },
  {
    target: 'home-kpis',
    text: '首页概况：在跑项目、7 天内到期节点、需关注项目、整体完成率 4 张指标卡。',
  },
  {
    target: 'home-calendar',
    text: '日历热力：蓝阶表示当天到期节点多少，红点表示有超期，周末浅灰；点某天查看当天到期节点。',
  },
  {
    target: 'home-cols',
    text: '左边『本周要交』，右边『项目进度』；下方还有筛选清单与导出。',
  },
  {
    target: 'ledger-area',
    text: '项目总表：可按条件筛选、点某一行进详情、勾选可批量删除。',
  },
  {
    target: 'create-project',
    text: '『创建项目』：在这里单个创建，或批量导入 Excel。',
  },
  {
    target: 'detail-area',
    text: '项目详情：自动条显示『当前阶段（最早未完成）』与三段进度（可点击筛选）；28 节点明细里点节点行或行尾『编辑』可修改。',
  },
  {
    target: 'gantt-board',
    text: '甘特图：可切换月/季/年、回到今天、隐藏已完成、收起左表。侧栏底部可看版本号、『使用指引』重看与退出。点『完成』结束引导。',
  },
];

export const DETAIL_EMPTY_TEXT =
  '当前还没有项目：创建项目后，在总表点任一行即可进入详情查看自动条与 28 节点明细。';

export const TOUR_TARGET_TIMEOUT_MS = 3000;
const TOUR_POLL_MS = 60;
export const TOUR_MARGIN = 12;
const TOUR_GAP = 12;
export const TOUR_BUBBLE_WIDTH = 320;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function visibleTourRect(rect: TourRect | null, viewport: TourSize): TourRect | null {
  if (!rect) return null;
  const left = clamp(rect.left, 0, viewport.width);
  const top = clamp(rect.top, 0, viewport.height);
  const right = clamp(rect.right, 0, viewport.width);
  const bottom = clamp(rect.bottom, 0, viewport.height);
  if (right <= left || bottom <= top) return null;
  return { left, top, right, bottom };
}

export function computeTourPosition(
  target: TourRect | null,
  viewport: TourSize,
  bubble: TourSize,
  margin = TOUR_MARGIN,
  gap = TOUR_GAP,
): TourPosition {
  const maxLeft = Math.max(margin, viewport.width - bubble.width - margin);
  const maxTop = Math.max(margin, viewport.height - bubble.height - margin);
  const centerLeft = clamp((viewport.width - bubble.width) / 2, margin, maxLeft);
  const centerTop = clamp((viewport.height - bubble.height) / 2, margin, maxTop);
  const rect = visibleTourRect(target, viewport);
  if (!rect) return { left: centerLeft, top: centerTop, placement: 'center' };

  const belowTop = rect.bottom + gap;
  if (belowTop + bubble.height <= viewport.height - margin) {
    return {
      left: clamp(rect.left, margin, maxLeft),
      top: belowTop,
      placement: 'below',
    };
  }

  const aboveTop = rect.top - gap - bubble.height;
  if (aboveTop >= margin) {
    return {
      left: clamp(rect.left, margin, maxLeft),
      top: aboveTop,
      placement: 'above',
    };
  }

  const rightLeft = rect.right + gap;
  if (rightLeft + bubble.width <= viewport.width - margin) {
    return {
      left: rightLeft,
      top: clamp((rect.top + rect.bottom - bubble.height) / 2, margin, maxTop),
      placement: 'right',
    };
  }

  const leftLeft = rect.left - gap - bubble.width;
  if (leftLeft >= margin) {
    return {
      left: leftLeft,
      top: clamp((rect.top + rect.bottom - bubble.height) / 2, margin, maxTop),
      placement: 'left',
    };
  }

  return { left: centerLeft, top: centerTop, placement: 'center' };
}

export function attachTourListeners(
  win: Window,
  handlers: { onEscape: () => void; onReposition: () => void },
): () => void {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    handlers.onEscape();
  };
  const handleReposition = () => handlers.onReposition();
  win.addEventListener('keydown', handleKeyDown);
  win.addEventListener('resize', handleReposition);
  win.addEventListener('scroll', handleReposition, true);
  return () => {
    win.removeEventListener('keydown', handleKeyDown);
    win.removeEventListener('resize', handleReposition);
    win.removeEventListener('scroll', handleReposition, true);
  };
}

export type TourViewProps = {
  step: number;
  targetRect: TourRect | null;
  viewport: TourSize;
  bubbleHeight: number;
  detailEmpty: boolean;
  onPrev: () => void;
  onNext: () => void;
  onSkip: () => void;
  onFinish: () => void;
  bubbleRef?: Ref<HTMLDivElement>;
};

export function TourView({
  step,
  targetRect,
  viewport,
  bubbleHeight,
  detailEmpty,
  onPrev,
  onNext,
  onSkip,
  onFinish,
  bubbleRef,
}: TourViewProps) {
  const total = TOUR_STEPS.length;
  const current = TOUR_STEPS[step] ?? TOUR_STEPS[0];
  const isLast = step === total - 1;
  const emptyDetail = step === total - 2 && detailEmpty;
  const copy = emptyDetail ? DETAIL_EMPTY_TEXT : current.text;
  const rect = emptyDetail ? null : visibleTourRect(targetRect, viewport);
  const bubbleWidth = Math.min(
    TOUR_BUBBLE_WIDTH,
    Math.max(200, viewport.width - TOUR_MARGIN * 2),
  );
  const position = computeTourPosition(rect, viewport, {
    width: bubbleWidth,
    height: bubbleHeight,
  });
  const bubbleStyle: CSSProperties = {
    left: position.left,
    top: position.top,
    width: bubbleWidth,
  };

  return (
    <div
      className="tour-root"
      role="dialog"
      aria-modal="true"
      aria-label="首次登录引导"
      data-step={step + 1}
    >
      {rect ? (
        <>
          <div
            className="tour-mask tour-mask-top"
            style={{ left: 0, top: 0, width: '100vw', height: rect.top }}
          />
          <div
            className="tour-mask tour-mask-bottom"
            style={{
              left: 0,
              top: rect.bottom,
              width: '100vw',
              height: Math.max(0, viewport.height - rect.bottom),
            }}
          />
          <div
            className="tour-mask tour-mask-left"
            style={{
              left: 0,
              top: rect.top,
              width: rect.left,
              height: Math.max(0, rect.bottom - rect.top),
            }}
          />
          <div
            className="tour-mask tour-mask-right"
            style={{
              left: rect.right,
              top: rect.top,
              width: Math.max(0, viewport.width - rect.right),
              height: Math.max(0, rect.bottom - rect.top),
            }}
          />
          <div
            className="tour-spotlight"
            data-tour-target={current.target}
            style={{
              left: rect.left,
              top: rect.top,
              width: Math.max(0, rect.right - rect.left),
              height: Math.max(0, rect.bottom - rect.top),
            }}
          />
        </>
      ) : (
        <div className="tour-mask tour-mask-full" />
      )}
      <div
        ref={bubbleRef}
        className="tour-bubble"
        tabIndex={-1}
        style={bubbleStyle}
        data-placement={position.placement}
      >
        <p className="tour-copy" aria-live="polite">
          {copy}
        </p>
        <div className="tour-actions">
          <button type="button" className="btn tour-skip" onClick={onSkip}>
            跳过引导
          </button>
          <button type="button" className="btn" onClick={onPrev} disabled={step === 0}>
            上一步
          </button>
          <span className="tour-step-count" aria-live="polite">
            {step + 1} / {total}
          </span>
          {isLast ? (
            <button type="button" className="btn btn-primary" onClick={onFinish}>
              完成
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={onNext}>
              下一步
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export type OnboardingTourProps = {
  open: boolean;
  replay?: boolean;
  onClose: (reason: 'done' | 'skip') => void;
  onStepNavigate?: (step: number, projectId?: number) => void;
};

function sameRect(a: TourRect | null, b: TourRect): boolean {
  return (
    a !== null &&
    a.left === b.left &&
    a.top === b.top &&
    a.right === b.right &&
    a.bottom === b.bottom
  );
}

export default function OnboardingTour({
  open,
  replay = false,
  onClose,
  onStepNavigate,
}: OnboardingTourProps) {
  const [step, setStep] = useState(0);
  const [targetEl, setTargetEl] = useState<HTMLElement | null>(null);
  const [targetRect, setTargetRect] = useState<TourRect | null>(null);
  const [detailEmpty, setDetailEmpty] = useState(false);
  const [viewport, setViewport] = useState<TourSize>(() => ({
    width: typeof window === 'undefined' ? 1440 : window.innerWidth,
    height: typeof window === 'undefined' ? 900 : window.innerHeight,
  }));
  const [bubbleHeight, setBubbleHeight] = useState(170);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const repositionRef = useRef<() => void>(() => undefined);
  const closeRef = useRef(onClose);
  const navRef = useRef(onStepNavigate);
  closeRef.current = onClose;
  navRef.current = onStepNavigate;

  useEffect(() => {
    if (!open) return;
    setStep(0);
  }, [open, replay]);

  useEffect(() => {
    if (!open) return;
    return attachTourListeners(window, {
      onEscape: () => closeRef.current('skip'),
      onReposition: () => repositionRef.current(),
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    previousFocusRef.current =
      active instanceof HTMLElement && active !== document.body ? active : null;
    return () => {
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous && previous.isConnected) previous.focus();
    };
  }, [open]);

  useEffect(() => {
    if (open) bubbleRef.current?.focus({ preventScroll: true });
  }, [open, step]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let timer: number | null = null;
    const targetKey = TOUR_STEPS[step]?.target;
    let started = Date.now();
    setTargetEl(null);
    setTargetRect(null);
    setDetailEmpty(false);

    const poll = () => {
      if (cancelled || !targetKey) return;
      const el = document.querySelector<HTMLElement>(`[data-tour="${targetKey}"]`);
      if (el) {
        setTargetEl(el);
        return;
      }
      if (Date.now() - started >= TOUR_TARGET_TIMEOUT_MS) return;
      timer = window.setTimeout(poll, TOUR_POLL_MS);
    };

    if (step === TOUR_STEPS.length - 2) {
      listProjects({})
        .then((result) => {
          if (cancelled) return;
          if (result.items.length === 0) {
            setDetailEmpty(true);
            return;
          }
          navRef.current?.(TOUR_STEPS.length - 1, result.items[0].id);
          started = Date.now();
          poll();
        })
        .catch(() => {
          // 列表取不到时停留原地，气泡居中兜底
          if (!cancelled) setDetailEmpty(true);
        });
    } else {
      navRef.current?.(step + 1);
      poll();
    }

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [open, step]);

  useEffect(() => {
    if (!open || !targetEl) {
      setTargetRect(null);
      repositionRef.current = () => undefined;
      return;
    }
    let frame: number | null = null;
    const update = () => {
      frame = null;
      const nextViewport = { width: window.innerWidth, height: window.innerHeight };
      setViewport((prev) =>
        prev.width === nextViewport.width && prev.height === nextViewport.height
          ? prev
          : nextViewport,
      );
      const rect = targetEl.getBoundingClientRect();
      const nextRect = {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      };
      setTargetRect((prev) => (prev && sameRect(prev, nextRect) ? prev : nextRect));
    };
    const schedule = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(update);
    };
    repositionRef.current = schedule;
    update();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(schedule);
      observer.observe(targetEl);
      observer.observe(document.body);
    }
    return () => {
      repositionRef.current = () => undefined;
      if (frame !== null) window.cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [open, targetEl]);

  useEffect(() => {
    if (!open) return;
    const el = bubbleRef.current;
    if (!el) return;
    const update = () => {
      const height = el.getBoundingClientRect().height;
      if (height > 0) setBubbleHeight(height);
    };
    update();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update);
      observer.observe(el);
    }
    return () => observer?.disconnect();
  }, [open, step, detailEmpty, viewport.width]);

  if (!open) return null;

  return (
    <TourView
      step={step}
      targetRect={targetRect}
      viewport={viewport}
      bubbleHeight={bubbleHeight}
      detailEmpty={detailEmpty}
      bubbleRef={bubbleRef}
      onPrev={() => setStep((current) => Math.max(0, current - 1))}
      onNext={() => setStep((current) => Math.min(TOUR_STEPS.length - 1, current + 1))}
      onSkip={() => closeRef.current('skip')}
      onFinish={() => closeRef.current('done')}
    />
  );
}
