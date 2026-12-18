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
  title: string;
  text: string;
};

export type TourNav = {
  view: 'home' | 'list' | 'detail' | 'gantt';
  projectId?: number;
  create: 'closed' | 'single' | 'import';
};

export type TourProjectsInfo = {
  empty: boolean;
  firstProjectId?: number;
};

export const TOUR_STEPS: TourStep[] = [
  {
    target: 'sidebar-nav',
    title: '欢迎＋侧栏导航',
    text: '欢迎使用项目跟踪汇报工具。引导共 10 步，可随时跳过；之后点侧栏底部「使用指引」可重看。左侧导航可切换首页、项目总表、甘特图与统计。',
  },
  {
    target: 'list-ledger',
    title: '项目总表',
    text: '项目总表：可按条件筛选，点任一行进入详情；勾选首列或表头可全选当前筛选结果，再用「批量删除」删除所选项目。',
  },
  {
    target: 'create-single',
    title: '创建项目·单个创建',
    text: '创建项目·单个创建：填写项目编号*、项目名称*、型号、项目负责人、项目状态（五档）、计划开始日、计划完成日、实际完成日、下次跟进日期（点输入框弹日历）与风险备注。保存后自动按模板生成 28 节点；编号＋型号重复会提示。',
  },
  {
    target: 'create-import',
    title: '创建项目·批量导入',
    text: '创建项目·批量导入：上传 .xlsx 文件，型号可空；错误行会给 Excel 行号与原因，整批拒收；成功后总表、首页与日历自动刷新。批量新增项目从这里进入。',
  },
  {
    target: 'detail-info',
    title: '项目详情·项目信息与状态',
    text: '项目详情·项目信息与状态：字段可改，状态为五档；停止需二次确认，停止后只读。自动条「当前阶段（最早未完成）」取最早仍有未开始或进行中节点的阶段（全完成显示全部阶段完成），并显示进度%／滞后与三段进度。',
  },
  {
    target: 'detail-nodes',
    title: '项目详情·28 节点维护',
    text: '项目详情·28 节点维护：自动条三段可点击筛选；点节点行或行尾「编辑」打开「编辑节点」弹窗，可改状态、节点负责人、节点进度%、计划开始日、计划完成日、实际完成日。已完成显示 100%，不适用显示「—」并禁用；计划完成日不早于开始日，进度为 0–100 整数；保存后自动联动进度%、阶段、三段、滞后及甘特图、首页、日历。',
  },
  {
    target: 'gantt-board',
    title: '甘特图',
    text: '甘特图：可切换月／季／年、回到今天、隐藏已完成、收起左表；时间轴从最早计划日期贴边起画。点项目条或节点行进详情，返回时保留当前状态。',
  },
  {
    target: 'home-overview',
    title: '首页概览',
    text: '首页概览：4 张指标卡按全量在跑口径统计；日历热力用蓝阶表示当天到期节点数、红点表示有超期、周末浅灰，点某天查看当天清单；下方是本周要交与项目进度。',
  },
  {
    target: 'export-area',
    title: '导出',
    text: '导出：留在首页，下方清单区可按筛选查看；点「导出」按当前筛选导出，列同项目总表，支持 Excel(.xlsx) 与 CSV，0 行也输出表头。',
  },
  {
    target: 'list-ledger',
    title: '完成与收尾',
    text: '完成与收尾：删除需二次确认，会写明「将删除 N 个项目、X 个节点，删除后不可恢复」，硬删除后各页同步；项目状态可改为「已完成」或「停止」（停止后只读、为终态）。侧栏底部有版本号、「使用指引」与退出。点「完成」结束引导。',
  },
];

export const DETAIL_EMPTY_TEXT =
  '当前还没有项目：创建项目后，在总表点任一行即可进入详情查看项目信息、自动条与 28 节点明细。';
export const GANTT_EMPTY_TEXT =
  '当前还没有项目：创建项目后，甘特图会按计划日期显示项目与 28 节点时间轴。';
export const EMPTY_STEP_TEXT: Record<number, string> = {
  4: DETAIL_EMPTY_TEXT,
  5: DETAIL_EMPTY_TEXT,
  6: GANTT_EMPTY_TEXT,
};

export const TOUR_PROJECT_STEPS = [4, 5, 6, 9];
export const TOUR_TARGET_TIMEOUT_MS = 5000;
const TOUR_POLL_MS = 60;
export const TOUR_MARGIN = 12;
const TOUR_GAP = 12;
export const TOUR_BUBBLE_WIDTH = 320;

export async function loadTourProjects(): Promise<TourProjectsInfo> {
  try {
    const result = await listProjects({});
    return { empty: result.items.length === 0, firstProjectId: result.items[0]?.id };
  } catch {
    return { empty: true };
  }
}

export function tourNavForStep(step: number, info: TourProjectsInfo): TourNav {
  switch (step) {
    case 0:
      return { view: 'home', create: 'closed' };
    case 1:
      return { view: 'list', create: 'closed' };
    case 2:
      return { view: 'list', create: 'single' };
    case 3:
      return { view: 'list', create: 'import' };
    case 4:
    case 5:
      if (info.empty || info.firstProjectId === undefined) {
        return { view: 'list', create: 'closed' };
      }
      return { view: 'detail', projectId: info.firstProjectId, create: 'closed' };
    case 6:
      return { view: 'gantt', create: 'closed' };
    case 7:
    case 8:
      return { view: 'home', create: 'closed' };
    case 9:
      return { view: 'list', create: 'closed' };
    default:
      return { view: 'home', create: 'closed' };
  }
}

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
    event.stopPropagation();
    handlers.onEscape();
  };
  const handleReposition = () => handlers.onReposition();
  // 捕获阶段抢占 Esc，避免弹层自己的 Esc 处理先把弹层关掉
  win.addEventListener('keydown', handleKeyDown, true);
  win.addEventListener('resize', handleReposition);
  win.addEventListener('scroll', handleReposition, true);
  return () => {
    win.removeEventListener('keydown', handleKeyDown, true);
    win.removeEventListener('resize', handleReposition);
    win.removeEventListener('scroll', handleReposition, true);
  };
}

export type TourViewProps = {
  step: number;
  targetRect: TourRect | null;
  viewport: TourSize;
  bubbleHeight: number;
  empty: boolean;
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
  empty,
  onPrev,
  onNext,
  onSkip,
  onFinish,
  bubbleRef,
}: TourViewProps) {
  const total = TOUR_STEPS.length;
  const current = TOUR_STEPS[step] ?? TOUR_STEPS[0];
  const isLast = step === total - 1;
  const copy = (empty && EMPTY_STEP_TEXT[step]) || current.text;
  const rect = empty ? null : visibleTourRect(targetRect, viewport);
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
        <h2 className="tour-title">{current.title}</h2>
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
  onStepNavigate?: (nav: TourNav) => void;
};

function sameRect(a: TourRect, b: TourRect): boolean {
  return (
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
  const [target, setTarget] = useState<{ step: number; el: HTMLElement } | null>(null);
  const [box, setBox] = useState<{ step: number; rect: TourRect } | null>(null);
  const [emptyState, setEmptyState] = useState<{ step: number; value: boolean } | null>(null);
  const [viewport, setViewport] = useState<TourSize>(() => ({
    width: typeof window === 'undefined' ? 1440 : window.innerWidth,
    height: typeof window === 'undefined' ? 900 : window.innerHeight,
  }));
  const [bubbleHeight, setBubbleHeight] = useState(170);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const repositionRef = useRef<() => void>(() => undefined);
  const projectsRef = useRef<Promise<TourProjectsInfo> | null>(null);
  const closeRef = useRef(onClose);
  const navRef = useRef(onStepNavigate);
  closeRef.current = onClose;
  navRef.current = onStepNavigate;

  useEffect(() => {
    if (!open) {
      projectsRef.current = null;
      return;
    }
    setStep(0);
    projectsRef.current = null;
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
    let started = 0;
    const currentStep = step;
    const targetKey = TOUR_STEPS[currentStep]?.target;
    setTarget(null);
    setBox(null);
    setEmptyState(null);

    const poll = () => {
      if (cancelled || !targetKey) return;
      const el = document.querySelector<HTMLElement>(`[data-tour="${targetKey}"]`);
      if (el) {
        setTarget({ step: currentStep, el });
        return;
      }
      if (Date.now() - started >= TOUR_TARGET_TIMEOUT_MS) return;
      timer = window.setTimeout(poll, TOUR_POLL_MS);
    };

    const startPolling = () => {
      started = Date.now();
      poll();
    };

    if (TOUR_PROJECT_STEPS.includes(currentStep)) {
      const pending = projectsRef.current ?? (projectsRef.current = loadTourProjects());
      void pending.then((info) => {
        if (cancelled) return;
        navRef.current?.(tourNavForStep(currentStep, info));
        if (info.empty) {
          setEmptyState({ step: currentStep, value: true });
          return;
        }
        startPolling();
      });
    } else {
      navRef.current?.(tourNavForStep(currentStep, { empty: false }));
      startPolling();
    }

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [open, step]);

  const activeTarget = target && target.step === step ? target.el : null;

  useEffect(() => {
    if (!open || !activeTarget) {
      setBox(null);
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
      const rect = activeTarget.getBoundingClientRect();
      const nextRect = {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      };
      setBox((prev) =>
        prev && prev.step === step && sameRect(prev.rect, nextRect)
          ? prev
          : { step, rect: nextRect },
      );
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
      observer.observe(activeTarget);
      observer.observe(document.body);
    }
    return () => {
      repositionRef.current = () => undefined;
      if (frame !== null) window.cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [open, activeTarget, step]);

  const empty = emptyState?.step === step ? emptyState.value : false;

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
  }, [open, step, empty, viewport.width]);

  if (!open) return null;

  return (
    <TourView
      step={step}
      targetRect={box?.step === step ? box.rect : null}
      viewport={viewport}
      bubbleHeight={bubbleHeight}
      empty={empty}
      bubbleRef={bubbleRef}
      onPrev={() => setStep((current) => Math.max(0, current - 1))}
      onNext={() => setStep((current) => Math.min(TOUR_STEPS.length - 1, current + 1))}
      onSkip={() => closeRef.current('skip')}
      onFinish={() => closeRef.current('done')}
    />
  );
}
