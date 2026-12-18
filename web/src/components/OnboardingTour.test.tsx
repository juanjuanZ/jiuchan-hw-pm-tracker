import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import OnboardingTour, {
  DETAIL_EMPTY_TEXT,
  TOUR_STEPS,
  TourView,
  attachTourListeners,
  computeTourPosition,
  visibleTourRect,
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
    detailEmpty: false,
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

describe('onboarding tour steps and geometry', () => {
  it('defines 8 steps with the required targets and copy', () => {
    expect(TOUR_STEPS).toHaveLength(8);
    expect(TOUR_STEPS.map((step) => step.target)).toEqual([
      'sidebar-nav',
      'home-kpis',
      'home-calendar',
      'home-cols',
      'ledger-area',
      'create-project',
      'detail-area',
      'gantt-board',
    ]);
    expect(TOUR_STEPS[0].text).toBe(
      '欢迎使用项目跟踪汇报工具。跟着 8 步快速上手，随时可跳过；之后侧栏底部『使用指引』可重看。',
    );
    expect(TOUR_STEPS[1].text).toBe(
      '首页概况：在跑项目、7 天内到期节点、需关注项目、整体完成率 4 张指标卡。',
    );
    expect(TOUR_STEPS[2].text).toBe(
      '日历热力：蓝阶表示当天到期节点多少，红点表示有超期，周末浅灰；点某天查看当天到期节点。',
    );
    expect(TOUR_STEPS[3].text).toBe(
      '左边『本周要交』，右边『项目进度』；下方还有筛选清单与导出。',
    );
    expect(TOUR_STEPS[4].text).toBe('项目总表：可按条件筛选、点某一行进详情、勾选可批量删除。');
    expect(TOUR_STEPS[5].text).toBe('『创建项目』：在这里单个创建，或批量导入 Excel。');
    expect(TOUR_STEPS[6].text).toBe(
      '项目详情：自动条显示『当前阶段（最早未完成）』与三段进度（可点击筛选）；28 节点明细里点节点行或行尾『编辑』可修改。',
    );
    expect(TOUR_STEPS[7].text).toBe(
      '甘特图：可切换月/季/年、回到今天、隐藏已完成、收起左表。侧栏底部可看版本号、『使用指引』重看与退出。点『完成』结束引导。',
    );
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
  it('renders step 1 with dialog semantics, disabled prev, counter, and target highlight', () => {
    const { tree } = view({
      targetRect: { left: 100, top: 120, right: 300, bottom: 220 },
    });
    const root = tree[0];
    expect(root.props.role).toBe('dialog');
    expect(root.props['aria-modal']).toBe('true');
    expect(root.props['aria-label']).toBe('首次登录引导');
    expect(root.props['data-step']).toBe(1);
    const spotlight = tree.find((el) => el.props['data-tour-target'] === 'sidebar-nav');
    expect(spotlight?.props.className).toBe('tour-spotlight');
    expect((spotlight?.props.style as Record<string, unknown>).left).toBe(100);
    expect((spotlight?.props.style as Record<string, unknown>).width).toBe(200);
    const copy = tree.find((el) => el.props.className === 'tour-copy');
    expect(copy?.props['aria-live']).toBe('polite');
    expect(textContent(copy?.props.children as ReactNode)).toContain('欢迎使用项目跟踪汇报工具');
    const counter = tree.find((el) => el.props.className === 'tour-step-count');
    expect(textContent(counter?.props.children as ReactNode)).toBe('1 / 8');
    const prev = buttonByText(tree, '上一步');
    expect(prev?.props.type).toBe('button');
    expect(prev?.props.disabled).toBe(true);
    expect(buttonByText(tree, '跳过引导')?.props.type).toBe('button');
    expect(buttonByText(tree, '下一步')?.props.type).toBe('button');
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
    expect(textContent(tree.find((el) => el.props.className === 'tour-step-count')?.props.children as ReactNode)).toBe('2 / 8');

    const last = view({ step: 7 });
    expect(textContent(last.tree.find((el) => el.props.className === 'tour-step-count')?.props.children as ReactNode)).toBe('8 / 8');
    expect(buttonByText(last.tree, '下一步')).toBeUndefined();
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

  it('falls back to centered detail-empty copy on step 7 without a target', () => {
    const { props, tree } = view({
      step: 6,
      detailEmpty: true,
      targetRect: { left: 100, top: 120, right: 300, bottom: 220 },
    });
    expect(textContent(tree.find((el) => el.props.className === 'tour-copy')?.props.children as ReactNode)).toBe(
      DETAIL_EMPTY_TEXT,
    );
    expect(tree.find((el) => el.props.className === 'tour-spotlight')).toBeUndefined();
    expect(tree.find((el) => el.props.className === 'tour-mask tour-mask-full')).toBeDefined();
    expect(textContent(tree.find((el) => el.props.className === 'tour-step-count')?.props.children as ReactNode)).toBe('7 / 8');
    (buttonByText(tree, '下一步')?.props.onClick as () => void)();
    expect(props.onNext).toHaveBeenCalledTimes(1);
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
    expect(open).toContain('1 / 8');
  });
});

describe('tour listeners cleanup', () => {
  it('handles Escape and removes keydown, resize, and scroll listeners on cleanup', () => {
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
    expect(win.addEventListener).toHaveBeenCalledWith('keydown', expect.any(Function));
    expect(win.addEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(win.addEventListener).toHaveBeenCalledWith('scroll', expect.any(Function), true);
    const keydown = listeners.get('keydown')?.[0];
    const preventDefault = vi.fn();
    keydown?.({ key: 'a', preventDefault });
    expect(onEscape).not.toHaveBeenCalled();
    keydown?.({ key: 'Escape', preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onEscape).toHaveBeenCalledTimes(1);
    listeners.get('resize')?.[0]?.();
    listeners.get('scroll')?.[0]?.();
    expect(onReposition).toHaveBeenCalledTimes(2);
    const keydownFn = listeners.get('keydown')?.[0];
    const resizeFn = listeners.get('resize')?.[0];
    const scrollFn = listeners.get('scroll')?.[0];
    cleanup();
    expect(win.removeEventListener).toHaveBeenCalledWith('keydown', keydownFn);
    expect(win.removeEventListener).toHaveBeenCalledWith('resize', resizeFn);
    expect(win.removeEventListener).toHaveBeenCalledWith('scroll', scrollFn, true);
    expect(listeners.get('keydown')).toHaveLength(0);
    expect(listeners.get('resize')).toHaveLength(0);
    expect(listeners.get('scroll')).toHaveLength(0);
  });
});
