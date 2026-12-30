import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, sendDing } from '../api/client';
import type { DingPreviewItem, DingSendResponse, DingSendResult } from '../api/types';
import DingDialog, {
  DING_EMPTY_MSG,
  DING_MAX_LEN,
  cooldownTip,
  dingErrorMessage,
  dingKey,
  summarizeBatch,
  type DingDialogProps,
} from './DingDialog';
import { collectElements, createHookHarness, type TestElement } from '../test-utils/hookHarness';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, sendDing: vi.fn() };
});

const mockedSendDing = vi.mocked(sendDing);
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  mockedSendDing.mockReset();
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  const errorCalls = consoleError.mock.calls.length;
  consoleError.mockRestore();
  vi.unstubAllGlobals();
  expect(errorCalls).toBe(0);
});

function dingItem(overrides: Partial<DingPreviewItem> = {}): DingPreviewItem {
  return {
    project_id: 7,
    node_no: 1,
    project_no: 'P-001',
    project_name: '示例项目',
    project_model: 'M-1',
    node_id: 11,
    node_name: '需求评审',
    phase: '立项',
    node_status: '进行中',
    plan_date: '2026-12-10',
    state: 'general',
    state_label: '一般提醒',
    days: null,
    recipient: {
      account_id: 2,
      name: '李四',
      job_role: '品质主管',
      display: '李四 · 品质主管',
    },
    allowed: true,
    reason: null,
    blocked_message: null,
    deliverable: 'both',
    default_message: '李四，节点「需求评审」计划 2026-12-10 完成，请关注进展。—— 管理员',
    cooldown_minutes: 0,
    ...overrides,
  };
}

function textOf(children: unknown): string {
  if (Array.isArray(children)) return children.map(textOf).join('');
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (children && typeof children === 'object' && 'props' in children) {
    return textOf((children as TestElement).props.children);
  }
  return '';
}

type AnyEl = { type?: unknown; props: Record<string, any> };

function byType(tree: TestElement, type: string): AnyEl[] {
  return collectElements(tree).filter((el) => el.type === type) as unknown as AnyEl[];
}

function button(tree: TestElement, label: string): AnyEl {
  const found = byType(tree, 'button').find((el) => textOf(el.props.children).includes(label));
  if (!found) throw new Error(`button ${label} not found`);
  return found;
}

function fieldError(tree: TestElement): unknown {
  return collectElements(tree).find(
    (el) => typeof el.type === 'function' && el.props.label === '消息内容' && 'error' in el.props,
  )?.props.error;
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function sendResult(outcome: DingSendResult['outcome'], message: string, over: Partial<DingSendResult> = {}): DingSendResult {
  return { project_id: 7, node_no: 1, outcome, message, recipient_name: '李四', ...over };
}

describe('DingDialog helpers', () => {
  it('cooldownTip / dingKey', () => {
    expect(cooldownTip(12)).toBe('该节点刚叮过，约 12 分钟后再试');
    expect(dingKey({ project_id: 7, node_no: 5 })).toBe('7:5');
  });

  it('dingErrorMessage 优先中文 detail，其次映射，最后兜底', () => {
    expect(dingErrorMessage(new ApiError(400, { detail: '消息内容不能为空' }))).toBe(
      '消息内容不能为空',
    );
    expect(dingErrorMessage(new ApiError(403, { detail: 'forbidden' }))).toBe('无权限修改');
    expect(dingErrorMessage(new ApiError(500, { detail: 'boom' }))).toBe('发送失败，请重试');
    expect(dingErrorMessage(new Error('network'))).toBe('发送失败，请重试');
  });

  it('summarizeBatch 统计成功/降级/跳过/失败', () => {
    const items = [
      dingItem(),
      dingItem({ node_no: 2, cooldown_minutes: 12 }),
      dingItem({ node_no: 3 }),
    ];
    const results = [
      sendResult('sent', '已叮 李四'),
      sendResult('in_app_only', '已叮 李四（未关联钉钉账号，已发站内提醒）'),
      sendResult('failed', '钉钉发送失败：timeout（已发站内提醒）'),
      sendResult('cooldown', '该节点刚叮过', { node_no: 4 }),
      sendResult('limit', '今日上限', { node_no: 5 }),
      sendResult('blocked', '不可叮', { node_no: 6 }),
    ];
    expect(summarizeBatch(items, results)).toEqual({
      sent: 1,
      inApp: 1,
      skipped: 4,
      failed: 1,
    });
  });
});

describe('DingDialog single', () => {
  it('静态渲染预填默认消息、收件人、字数与按钮', () => {
    const item = dingItem();
    const html = renderToStaticMarkup(
      <DingDialog mode="single" item={item} onClose={() => {}} onSent={() => {}} />,
    );
    expect(html).toContain('aria-label="叮一下"');
    expect(html).toContain('需求评审');
    expect(html).toContain('示例项目');
    expect(html).toContain('节点#1');
    expect(html).toContain('收件人：李四 · 品质主管');
    expect(html).toContain(item.default_message);
    expect(html).toContain(`${item.default_message.length}/${DING_MAX_LEN}`);
    expect(html).toContain('取消');
    expect(html).toContain('发送');
  });

  it('空内容校验、改字发送成功与发送中禁用', async () => {
    const onClose = vi.fn();
    const onSent = vi.fn();
    const item = dingItem();
    const h = createHookHarness<DingDialogProps>(
      DingDialog as (props: DingDialogProps) => ReturnType<typeof DingDialog>,
      { mode: 'single', item, onClose, onSent },
    );
    h.runEffects();
    let textarea = byType(h.tree(), 'textarea')[0];
    expect(textarea.props.value).toBe(item.default_message);

    textarea.props.onChange({ target: { value: '   ' } });
    h.render();
    button(h.tree(), '发送').props.onClick();
    await flush();
    h.render();
    expect(fieldError(h.tree())).toBe(DING_EMPTY_MSG);
    expect(mockedSendDing).not.toHaveBeenCalled();

    textarea = byType(h.tree(), 'textarea')[0];
    textarea.props.onChange({ target: { value: '请今天下班前更新进度' } });
    h.render();
    expect(byType(h.tree(), 'textarea')[0].props.value).toBe('请今天下班前更新进度');
    expect(
      textOf(collectElements(h.tree()).find((el) => el.props.className === 'ding-count')!.props.children),
    ).toBe(`${'请今天下班前更新进度'.length}/${DING_MAX_LEN}`);

    mockedSendDing.mockImplementation(() => new Promise(() => {}));
    button(h.tree(), '发送').props.onClick();
    h.render();
    expect(byType(h.tree(), 'textarea')[0].props.disabled).toBe(true);
    for (const el of byType(h.tree(), 'button')) {
      expect(el.props.disabled).toBe(true);
    }
    h.render();
    expect(mockedSendDing).toHaveBeenCalledWith([
      { project_id: 7, node_no: 1, message: '请今天下班前更新进度' },
    ]);

    mockedSendDing.mockResolvedValue({
      results: [sendResult('sent', '已叮 李四')],
      sender_today_count: 1,
    });
    const h2 = createHookHarness<DingDialogProps>(
      DingDialog as (props: DingDialogProps) => ReturnType<typeof DingDialog>,
      { mode: 'single', item, onClose, onSent },
    );
    button(h2.tree(), '发送').props.onClick();
    await flush();
    expect(mockedSendDing).toHaveBeenLastCalledWith([
      { project_id: 7, node_no: 1, message: item.default_message },
    ]);
    expect(onSent).toHaveBeenCalledWith('已叮 李四');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('接口失败显示错误文案并恢复可编辑', async () => {
    const onClose = vi.fn();
    const onSent = vi.fn();
    mockedSendDing.mockRejectedValue(new ApiError(400, { detail: '该节点已完成，无需叮一下' }));
    const h = createHookHarness<DingDialogProps>(
      DingDialog as (props: DingDialogProps) => ReturnType<typeof DingDialog>,
      { mode: 'single', item: dingItem(), onClose, onSent },
    );
    button(h.tree(), '发送').props.onClick();
    await flush();
    h.render();
    expect(fieldError(h.tree())).toBe('该节点已完成，无需叮一下');
    expect(byType(h.tree(), 'textarea')[0].props.disabled).toBe(false);
    expect(onSent).not.toHaveBeenCalled();
  });

  it('按 Unicode 码点计数与截断 200 字（emoji 边界）', async () => {
    const item = dingItem();
    const onClose = vi.fn();
    const onSent = vi.fn();
    const emoji = '😀';
    const h = createHookHarness<DingDialogProps>(
      DingDialog as (props: DingDialogProps) => ReturnType<typeof DingDialog>,
      { mode: 'single', item, onClose, onSent },
    );
    let textarea = byType(h.tree(), 'textarea')[0];
    expect(textarea.props.maxLength).toBeUndefined();
    textarea.props.onChange({ target: { value: emoji.repeat(101) } });
    h.render();
    textarea = byType(h.tree(), 'textarea')[0];
    expect(Array.from(textarea.props.value as string)).toHaveLength(101);
    expect(textarea.props.value).toBe(emoji.repeat(101));
    expect(
      textOf(
        collectElements(h.tree()).find((el) => el.props.className === 'ding-count')!.props
          .children,
      ),
    ).toBe('101/200');

    textarea.props.onChange({ target: { value: emoji.repeat(201) } });
    h.render();
    textarea = byType(h.tree(), 'textarea')[0];
    expect(Array.from(textarea.props.value as string)).toHaveLength(200);
    expect(textarea.props.value).toBe(emoji.repeat(200));
    expect(
      textOf(
        collectElements(h.tree()).find((el) => el.props.className === 'ding-count')!.props
          .children,
      ),
    ).toBe('200/200');

    mockedSendDing.mockResolvedValue({
      results: [sendResult('sent', '已叮 李四')],
      sender_today_count: 1,
    });
    button(h.tree(), '发送').props.onClick();
    await flush();
    expect(mockedSendDing).toHaveBeenCalledWith([
      { project_id: 7, node_no: 1, message: emoji.repeat(200) },
    ]);
  });

  it('实际点击取消按钮、遮罩关闭，点面板内部不关闭', () => {
    const onClose = vi.fn();
    const onSent = vi.fn();
    const h = createHookHarness<DingDialogProps>(
      DingDialog as (props: DingDialogProps) => ReturnType<typeof DingDialog>,
      { mode: 'single', item: dingItem(), onClose, onSent },
    );
    button(h.tree(), '取消').props.onClick();
    expect(onClose).toHaveBeenCalledTimes(1);
    const overlay = collectElements(h.tree()).find(
      (el) => el.props.className === 'overlay',
    ) as unknown as AnyEl;
    overlay.props.onClick();
    expect(onClose).toHaveBeenCalledTimes(2);
    const panel = collectElements(h.tree()).find(
      (el) => el.props.className === 'dialog ding-dialog',
    ) as unknown as AnyEl;
    const stop = vi.fn();
    panel.props.onClick({ stopPropagation: stop });
    expect(stop).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(2);

    const b = createHookHarness<DingDialogProps>(
      DingDialog as (props: DingDialogProps) => ReturnType<typeof DingDialog>,
      { mode: 'batch', items: [dingItem()], onClose, onDone: vi.fn() },
    );
    button(b.tree(), '取消').props.onClick();
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('Esc 关闭，发送中 Esc 不关闭，取消按钮关闭', () => {
    const listeners: Record<string, (event: unknown) => void> = {};
    vi.stubGlobal('document', {
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners[type] = fn;
      },
      removeEventListener: (type: string) => {
        delete listeners[type];
      },
    });
    const onClose = vi.fn();
    const onSent = vi.fn();
    const item = dingItem();
    const h = createHookHarness<DingDialogProps>(
      DingDialog as (props: DingDialogProps) => ReturnType<typeof DingDialog>,
      { mode: 'single', item, onClose, onSent },
    );
    h.runEffects();
    expect(listeners.keydown).toBeTruthy();
    const preventDefault = vi.fn();
    listeners.keydown({ key: 'Escape', preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    mockedSendDing.mockImplementation(() => new Promise(() => {}));
    button(h.tree(), '发送').props.onClick();
    h.render();
    h.runEffects();
    listeners.keydown({ key: 'Escape', preventDefault });
    expect(onClose).toHaveBeenCalledTimes(1);

    h.render();
    expect(mockedSendDing).toHaveBeenCalled();
  });
});

describe('DingDialog batch', () => {
  it('静态渲染逐条消息、冷却跳过标注与发送数量', () => {
    const items = [
      dingItem(),
      dingItem({
        node_no: 2,
        node_name: 'EVT 样机',
        state_label: '已逾期 2 天',
        cooldown_minutes: 12,
      }),
    ];
    const html = renderToStaticMarkup(
      <DingDialog mode="batch" items={items} onClose={() => {}} onDone={() => {}} />,
    );
    expect(html).toContain('aria-label="批量叮一下"');
    expect(html).toContain('需求评审（示例项目）');
    expect(html).toContain('EVT 样机（示例项目）');
    expect(html).toContain('已逾期 2 天');
    expect(html).toContain('已提醒过（约 12 分钟后可再叮）');
    expect(html).toContain('ding-row is-cool');
    // 冷却行不渲染输入框，仅可发送的 1 条渲染
    expect((html.match(/<textarea/g) ?? []).length).toBe(1);
    expect(html).toContain('发送 1 条');
    expect(html).toContain('取消');
  });

  it('逐条改字空内容校验、发送后显示结果汇总并回调 onDone，关闭回调 onClose', async () => {
    const onClose = vi.fn();
    const onDone = vi.fn();
    const items = [
      dingItem(),
      dingItem({ node_no: 2, node_name: 'EVT 样机', cooldown_minutes: 12 }),
    ];
    const h = createHookHarness<DingDialogProps>(
      DingDialog as (props: DingDialogProps) => ReturnType<typeof DingDialog>,
      { mode: 'batch', items, onClose, onDone },
    );
    let textarea = byType(h.tree(), 'textarea')[0];
    textarea.props.onChange({ target: { value: '' } });
    h.render();
    button(h.tree(), '发送 1 条').props.onClick();
    await flush();
    h.render();
    expect(
      collectElements(h.tree()).find((el) => el.props.className === 'ding-err')?.props.children,
    ).toBe(DING_EMPTY_MSG);
    expect(mockedSendDing).not.toHaveBeenCalled();

    textarea = byType(h.tree(), 'textarea')[0];
    textarea.props.onChange({ target: { value: '批量消息一' } });
    h.render();
    mockedSendDing.mockResolvedValue({
      results: [
        sendResult('in_app_only', '已叮 李四（未关联钉钉账号，已发站内提醒）'),
      ],
      sender_today_count: 1,
    });
    button(h.tree(), '发送 1 条').props.onClick();
    await flush();
    h.render();
    expect(mockedSendDing).toHaveBeenCalledWith([
      { project_id: 7, node_no: 1, message: '批量消息一' },
    ]);
    expect(onDone).toHaveBeenCalledTimes(1);
    const summaryLine = textOf(
      collectElements(h.tree()).find((el) => el.props.className === 'ding-summary-line')!.props
        .children,
    ).replace(/\s+/g, '');
    expect(summaryLine).toBe(
      '成功0条（钉钉＋站内）、站内降级1条、跳过1条（冷却）、失败0条（原因）',
    );
    const lines = collectElements(h.tree())
      .filter((el) => el.props.className === 'ding-result-line')
      .map((el) => textOf(el.props.children));
    expect(lines).toContain('需求评审：已叮 李四（未关联钉钉账号，已发站内提醒）');
    expect(lines).toContain('EVT 样机：已提醒过（约 12 分钟后可再叮）');
    expect(byType(h.tree(), 'textarea')).toHaveLength(0);
    button(h.tree(), '关闭').props.onClick();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('批量输入按码点计数不截断 101 emoji', () => {
    const emoji = '😀';
    const h = createHookHarness<DingDialogProps>(
      DingDialog as (props: DingDialogProps) => ReturnType<typeof DingDialog>,
      { mode: 'batch', items: [dingItem()], onClose: vi.fn(), onDone: vi.fn() },
    );
    const textarea = byType(h.tree(), 'textarea')[0];
    expect(textarea.props.maxLength).toBeUndefined();
    textarea.props.onChange({ target: { value: emoji.repeat(101) } });
    h.render();
    const next = byType(h.tree(), 'textarea')[0];
    expect(Array.from(next.props.value as string)).toHaveLength(101);
    expect(
      textOf(
        collectElements(h.tree()).find((el) => el.props.className === 'ding-count')!.props
          .children,
      ),
    ).toBe('101/200');
  });

  it('批量发送中禁用按钮，失败显示错误文案', async () => {
    const onClose = vi.fn();
    const onDone = vi.fn();
    const items = [dingItem()];
    const h = createHookHarness<DingDialogProps>(
      DingDialog as (props: DingDialogProps) => ReturnType<typeof DingDialog>,
      { mode: 'batch', items, onClose, onDone },
    );
    mockedSendDing.mockImplementation(
      () => new Promise<DingSendResponse>(() => {}),
    );
    button(h.tree(), '发送 1 条').props.onClick();
    h.render();
    expect(byType(h.tree(), 'textarea')[0].props.disabled).toBe(true);
    expect(button(h.tree(), '发送 1 条').props.disabled).toBe(true);

    mockedSendDing.mockRejectedValue(new ApiError(400, { detail: '消息内容不能超过 200 字' }));
    const h2 = createHookHarness<DingDialogProps>(
      DingDialog as (props: DingDialogProps) => ReturnType<typeof DingDialog>,
      { mode: 'batch', items, onClose, onDone },
    );
    button(h2.tree(), '发送 1 条').props.onClick();
    await flush();
    h2.render();
    expect(
      collectElements(h2.tree()).find((el) => el.props.className === 'ding-err')?.props.children,
    ).toBe('消息内容不能超过 200 字');
    expect(onDone).not.toHaveBeenCalled();
  });
});
