import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import SuccessTick, { SUCCESS_TICK_MS } from './SuccessTick';
import Toast, { TOAST_MS, toastDuration } from './Toast';

describe('SuccessTick and Toast', () => {
  it('draws a light check in at most 250ms', () => {
    expect(SUCCESS_TICK_MS).toBeLessThanOrEqual(250);
    const html = renderToStaticMarkup(<SuccessTick />);
    expect(html).toContain('class="ok-check"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('class="ck-path"');
    expect(html).not.toContain('title=');
  });

  it('renders toast with check, text and 2-3s auto dismiss metadata', () => {
    expect(TOAST_MS).toBeGreaterThanOrEqual(2000);
    expect(TOAST_MS).toBeLessThanOrEqual(3000);
    expect(toastDuration(100)).toBe(2000);
    expect(toastDuration(9000)).toBe(3000);
    expect(toastDuration(2600)).toBe(2600);
    const html = renderToStaticMarkup(
      <Toast message="已创建，可继续维护节点" />,
    );
    expect(html).toContain('class="toast"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('data-autodismiss="true"');
    expect(html).toContain(`data-duration="${TOAST_MS}"`);
    expect(html).toContain('class="ok-check"');
    expect(html).toContain('<span class="toast-text">已创建，可继续维护节点</span>');
  });

  it('keeps persistent toasts (initial password) without auto dismiss', () => {
    const html = renderToStaticMarkup(
      <Toast message="口令已重置，请复制新初始口令" persistent />,
    );
    expect(html).toContain('data-autodismiss="false"');
    expect(html).toContain('口令已重置，请复制新初始口令');
  });

  it('renders nothing without a message', () => {
    expect(renderToStaticMarkup(<Toast message="" />)).toBe('');
  });
});
