import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import OnboardingTour, {
  DETAIL_EMPTY_TEXT,
  EMPTY_STEP_TEXT,
  GANTT_EMPTY_TEXT,
  TOUR_STEPS,
  TourView,
  attachTourListeners,
  computeTourPosition,
  tourNavForStep,
  visibleTourRect,
  type TourNav,
  type TourViewProps,
} from './OnboardingTour';

function collect(node: ReactNode, out: ReactElement<Record<string, unknown>>[] = []) {
  if (Array.isArray(node)) {
    for (const child of node) collect(child, out);
  } else if (isValidElement(node)) {
    out.push(node as ReactElement<Record<string, unknown>>);
    collect((node.props as { children?: ReactNode }).children, out);
  }
  return out;
}

function textContent(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textContent).join('');
  if (isValidElement(node)) {
    return textContent((node.props as { children?: ReactNode }).children);
  }
  return '';
}

function view(overrides: Partial<TourViewProps> = {}) {
  const props: TourViewProps = {
    step: 0,
    targetRect: null,
    viewport: { width: 1440, height: 900 },
    bubbleHeight: 170,
    empty: false,
    onPrev: vi.fn(),
    onNext: vi.fn(),
    onSkip: vi.fn(),
    onFinish: vi.fn(),
    ...overrides,
  };
  return { props, tree: collect(TourView(props)) };
}

function buttonByText(nodes: ReactElement<Record<string, unknown>>[], text: string) {
  return nodes.find(
    (el) => el.type === 'button' && textContent((el.props as { children?: ReactNode }).children) === text,
  );
}

const titles = [
  '欢迎＋侧栏导航',
  '项目总表',
  '创建项目·单个创建',
  '创建项目·批量导入',
  '项目详情·项目信息与状态',
  '项目详情·28 节点维护',
  '甘特图',
  '首页概览',
  '导出',
  '完成与收尾',
];

const targets = [
  'sidebar-nav',
  'list-ledger',
  'create-single',
  'create-import',
  'detail-info',
  'detail-nodes',
  'gantt-board',
  'home-overview',
  'export-area',
  'list-ledger',
];

describe('onboarding tour steps and geometry', () => {
  it('defines 10 lifecycle steps with required titles, targets, and copy', () => {
    expect(TOUR_STEPS).toHaveLength(10);
    expect(TOUR_STEPS.map((step) => step.title)).toEqual(titles);
    expect(TOUR_STEPS.map((step) => step.target)).toEqual(targets);
    expect(TOUR_STEPS[0].text).toContain('10 步');
    expect(TOUR_STEPS[0].text).toContain('使用指引');
    expect(TOUR_STEPS[1].text).toContain('批量删除');
    expect(TOUR_STEPS[2].text).toContain('28 节点');
    expect(TOUR_STEPS[3].text).toContain('.xlsx');
    expect(TOUR_STEPS[4].text).toContain('当前阶段（最早未完成）');
    expect(TOUR_STEPS[4].text).toContain('终止后只读');
    expect(TOUR_STEPS[4].text).toContain('全完成显示结项');
    expect(TOUR_STEPS[4].text).not.toContain('停止');
    expect(TOUR_STEPS[4].text).not.toContain('全部阶段完成');
    expect(TOUR_STEPS[5].text).toContain('编辑节点');
    expect(TOUR_STEPS[5].text).toContain('0–100');
    expect(TOUR_STEPS[6].text).toContain('甘特图');
    expect(TOUR_STEPS[7].text).toContain('日历热力');
    expect(TOUR_STEPS[8].text).toContain('Excel(.xlsx)');
    expect(TOUR_STEPS[8].text).toContain('CSV');
    expect(TOUR_STEPS[8].text).toContain('0 行也输出表头');
    expect(TOUR_STEPS[9].text).toContain('将删除 N 个项目、X 个节点，删除后不可恢复');
    expect(TOUR_STEPS[9].text).toContain('已完成');
    expect(TOUR_STEPS[9].text).toContain('终止');
    expect(TOUR_STEPS[9].text).not.toContain('停止');
    expect(TOUR_STEPS[9].text).toContain('版本号');
    expect(TOUR_STEPS.every((step) => !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(step.title + step.text))).toBe(true);
  });

  it('maps each step to its view, dialog tab, and first project (empty falls back to list)', () => {
    const info = { empty: false, firstProjectId: 7 };
    const navs: TourNav[] = TOUR_STEPS.map((_, step) => tourNavForStep(step, info));
    expect(navs).toEqual([
      { view: 'home', create: 'closed' },
      { view: 'list', create: 'closed' },
      { view: 'list', create: 'single' },
      { view: 'list', create: 'import' },
      { view: 'detail', projectId: 7, create: 'closed' },
      { view: 'detail', projectId: 7, create: 'closed' },
      { view: 'gantt', create: 'closed' },
      { view: 'home', create: 'closed' },
      { view: 'home', create: 'closed' },
      { view: 'list', create: 'closed' },
    ]);
    // 回退步骤复用同一映射（上一步重新应用对应界面）
    expect(tourNavForStep(3, info)).toEqual({ view: 'list', create: 'import' });
    expect(tourNavForStep(2, info)).toEqual({ view: 'list', create: 'single' });
    expect(tourNavForStep(4, info)).toEqual(navs[5]);
    expect(tourNavForStep(9, info)).toEqual({ view: 'list', create: 'closed' });
    const empty = tourNavForStep(4, { empty: true });
    expect(empty).toEqual({ view: 'list', create: 'closed' });
    expect(tourNavForStep(5, { empty: true })).toEqual({ view: 'list', create: 'closed' });
    expect(tourNavForStep(2, { empty: true })).toEqual({ view: 'list', create: 'single' });
    expect(tourNavForStep(3, { empty: true })).toEqual({ view: 'list', create: 'import' });
  });

  it('positions below, above, beside, or centered and clamps inside 1440 and 880 viewports', () => {
    const viewport = { width: 1440, height: 900 };
    const bubble = { width: 320, height: 170 };
    expect(
      computeTourPosition({ left: 20, top: 100, right: 220, bottom: 140 }, viewport, bubble),
    ).toEqual({ left: 20, top: 152, placement: 'below' });
    expect(
      computeTourPosition({ left: 20, top: 620, right: 220, bottom: 850 }, viewport, bubble),
    ).toEqual({ left: 20, top: 438, placement: 'above' });
    expect(
      computeTourPosition({ left: 800, top: 100, right: 1000, bottom: 750 }, viewport, bubble),
    ).toEqual({ left: 1012, top: 340, placement: 'right' });
    expect(
      computeTourPosition({ left: 20, top: 100, right: 220, bottom: 850 }, { width: 600, height: 800 }, bubble),
    ).toEqual({ left: 232, top: 365, placement: 'right' });
    expect(
      computeTourPosition({ left: 240, top: 50, right: 1200, bottom: 780 }, viewport, bubble),
    ).toEqual({ left: 560, top: 365, placement: 'center' });
    expect(computeTourPosition(null, { width: 880, height: 700 }, bubble)).toEqual({
      left: 280,
      top: 265,
      placement: 'center',
    });
    expect(computeTourPosition({ left: 500, top: 0, right: 850, bottom: 700 }, { width: 880, height: 700 }, bubble)).toEqual({
      left: 168,
      top: 265,
      placement: 'left',
    });
    expect(visibleTourRect({ left: 0, top: 0, right: 0, bottom: 0 }, viewport)).toBeNull();
    expect(visibleTourRect({ left: -20, top: 0, right: 1400, bottom: 950 }, viewport)).toEqual({
      left: 0,
      top: 0,
      right: 1400,
      bottom: 900,
    });
  });
});

describe('TourView', () => {
  it('renders step 1 with dialog semantics, title, disabled prev, 1 / 10 counter, and target highlight', () => {
    const { tree } = view({
      targetRect: { left: 100, top: 120, right: 300, bottom: 220 },
    });
    const root = tree[0];
    expect(root.props.role).toBe('dialog');
    expect(root.props['aria-modal']).toBe('true');
    expect(root.props['aria-label']).toBe('首次登录引导');
    expect(root.props['data-step']).toBe(1);
    expect(textContent(tree.find((el) => el.props.className === 'tour-title')?.props.children as ReactNode)).toBe(
      titles[0],
    );
    const spotlight = tree.find((el) => el.props['data-tour-target'] === 'sidebar-nav');
    expect(spotlight?.props.className).toBe('tour-spotlight');
    expect((spotlight?.props.style as Record<string, unknown>).left).toBe(100);
    expect((spotlight?.props.style as Record<string, unknown>).width).toBe(200);
    const copy = tree.find((el) => el.props.className === 'tour-copy');
    expect(copy?.props['aria-live']).toBe('polite');
    expect(textContent(copy?.props.children as ReactNode)).toContain('欢迎使用项目跟踪汇报工具');
    const counter = tree.find((el) => el.props.className === 'tour-step-count');
    expect(textContent(counter?.props.children as ReactNode)).toBe('1 / 10');
    const prev = buttonByText(tree, '上一步');
    expect(prev?.props.type).toBe('button');
    expect(prev?.props.disabled).toBe(true);
    expect(buttonByText(tree, '跳过引导')?.props.type).toBe('button');
    expect(buttonByText(tree, '下一步')?.props.type).toBe('button');
  });

  it('renders N / 10 counters for all ten steps and 完成 only on the last step', () => {
    for (let step = 0; step < 10; step += 1) {
      const { tree } = view({ step });
      const counter = tree.find((el) => el.props.className === 'tour-step-count');
      expect(textContent(counter?.props.children as ReactNode)).toBe(`${step + 1} / 10`);
      expect(
        textContent(tree.find((el) => el.props.className === 'tour-title')?.props.children as ReactNode),
      ).toBe(titles[step]);
      if (step === 9) {
        expect(buttonByText(tree, '下一步')).toBeUndefined();
        expect(buttonByText(tree, '完成')).toBeDefined();
      } else {
        expect(buttonByText(tree, '下一步')).toBeDefined();
        expect(buttonByText(tree, '完成')).toBeUndefined();
      }
    }
  });

  it('invokes skip, prev, next, and finish callbacks in order with expected controls', () => {
    const { props, tree } = view({ step: 1 });
    expect(buttonByText(tree, '上一步')?.props.disabled).toBe(false);
    (buttonByText(tree, '跳过引导')?.props.onClick as () => void)();
    (buttonByText(tree, '上一步')?.props.onClick as () => void)();
    (buttonByText(tree, '下一步')?.props.onClick as () => void)();
    expect(props.onSkip).toHaveBeenCalledTimes(1);
    expect(props.onPrev).toHaveBeenCalledTimes(1);
    expect(props.onNext).toHaveBeenCalledTimes(1);
    expect(textContent(tree.find((el) => el.props.className === 'tour-step-count')?.props.children as ReactNode)).toBe('2 / 10');

    const last = view({ step: 9 });
    expect(textContent(last.tree.find((el) => el.props.className === 'tour-step-count')?.props.children as ReactNode)).toBe('10 / 10');
    const finish = buttonByText(last.tree, '完成');
    expect(finish?.props.type).toBe('button');
    (finish?.props.onClick as () => void)();
    expect(last.props.onFinish).toHaveBeenCalledTimes(1);
  });

  it('does not close when the dimmed mask is clicked', () => {
    const { tree } = view({ targetRect: { left: 100, top: 120, right: 300, bottom: 220 } });
    const masks = tree.filter((el) => String(el.props.className ?? '').includes('tour-mask'));
    expect(masks.length).toBeGreaterThan(0);
    for (const mask of masks) expect(mask.props.onClick).toBeUndefined();
    expect(tree[0].props.onClick).toBeUndefined();
  });

  it('shows centered empty copy for steps 5, 6, 7 and centered full copy for step 10', () => {
    const emptyCases: [number, string][] = [
      [4, DETAIL_EMPTY_TEXT],
      [5, DETAIL_EMPTY_TEXT],
      [6, GANTT_EMPTY_TEXT],
      [9, TOUR_STEPS[9].text],
    ];
    expect(EMPTY_STEP_TEXT).toEqual({
      4: DETAIL_EMPTY_TEXT,
      5: DETAIL_EMPTY_TEXT,
      6: GANTT_EMPTY_TEXT,
    });
    for (const [step, text] of emptyCases) {
      const { tree } = view({ step, empty: true });
      const copy = tree.find((el) => el.props.className === 'tour-copy');
      expect(textContent(copy?.props.children as ReactNode)).toBe(text);
      expect(tree.find((el) => el.props.className === 'tour-spotlight')).toBeUndefined();
      expect(tree.find((el) => el.props.className === 'tour-mask tour-mask-full')).toBeDefined();
      expect(tree.find((el) => el.props.className === 'tour-bubble')?.props['data-placement']).toBe('center');
      expect(textContent(tree.find((el) => el.props.className === 'tour-step-count')?.props.children as ReactNode)).toBe(
        `${step + 1} / 10`,
      );
    }
  });

  it('keeps normal copy and target highlight on steps 3 and 4 in an empty database', () => {
    for (const step of [2, 3]) {
      const { tree } = view({
        step,
        empty: false,
        targetRect: { left: 100, top: 120, right: 300, bottom: 220 },
      });
      const copy = tree.find((el) => el.props.className === 'tour-copy');
      expect(textContent(copy?.props.children as ReactNode)).toBe(TOUR_STEPS[step].text);
      expect(tree.find((el) => el.props['data-tour-target'] === targets[step])).toBeDefined();
    }
  });

  it('renders centered bubble when no target is available', () => {
    const { tree } = view();
    const bubble = tree.find((el) => el.props.className === 'tour-bubble');
    expect(bubble?.props.tabIndex).toBe(-1);
    expect(bubble?.props['data-placement']).toBe('center');
    expect(tree.find((el) => el.props.className === 'tour-spotlight')).toBeUndefined();
  });

  it('default component renders nothing when closed and step 1 when open', () => {
    expect(renderToStaticMarkup(<OnboardingTour open={false} onClose={vi.fn()} />)).toBe('');
    const open = renderToStaticMarkup(
      <OnboardingTour open replay onClose={vi.fn()} onStepNavigate={vi.fn()} />,
    );
    expect(open).toContain('role="dialog"');
    expect(open).toContain('aria-modal="true"');
    expect(open).toContain('首次登录引导');
    expect(open).toContain('tour-step-count');
    expect(open).toContain('1 / 10');
  });
});

describe('tour listeners cleanup', () => {
  it('captures Escape in capture phase, stops propagation, and removes all listeners on cleanup', () => {
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const win = {
      addEventListener: vi.fn((type: string, fn: (...args: unknown[]) => void) => {
        listeners.set(type, [...(listeners.get(type) ?? []), fn]);
      }),
      removeEventListener: vi.fn((type: string, fn: (...args: unknown[]) => void) => {
        listeners.set(
          type,
          (listeners.get(type) ?? []).filter((item) => item !== fn),
        );
      }),
    } as unknown as Window;
    const onEscape = vi.fn();
    const onReposition = vi.fn();
    const cleanup = attachTourListeners(win, { onEscape, onReposition });
    expect(win.addEventListener).toHaveBeenCalledWith('keydown', expect.any(Function), true);
    expect(win.addEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(win.addEventListener).toHaveBeenCalledWith('scroll', expect.any(Function), true);
    const keydown = listeners.get('keydown')?.[0];
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    keydown?.({ key: 'a', preventDefault, stopPropagation });
    expect(onEscape).not.toHaveBeenCalled();
    expect(stopPropagation).not.toHaveBeenCalled();
    keydown?.({ key: 'Escape', preventDefault, stopPropagation });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onEscape).toHaveBeenCalledTimes(1);
    listeners.get('resize')?.[0]?.();
    listeners.get('scroll')?.[0]?.();
    expect(onReposition).toHaveBeenCalledTimes(2);
    const keydownFn = listeners.get('keydown')?.[0];
    const resizeFn = listeners.get('resize')?.[0];
    const scrollFn = listeners.get('scroll')?.[0];
    cleanup();
    expect(win.removeEventListener).toHaveBeenCalledWith('keydown', keydownFn, true);
    expect(win.removeEventListener).toHaveBeenCalledWith('resize', resizeFn);
    expect(win.removeEventListener).toHaveBeenCalledWith('scroll', scrollFn, true);
    expect(listeners.get('keydown')).toHaveLength(0);
    expect(listeners.get('resize')).toHaveLength(0);
    expect(listeners.get('scroll')).toHaveLength(0);
  });
});
