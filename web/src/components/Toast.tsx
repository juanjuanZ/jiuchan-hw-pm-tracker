import SuccessTick from './SuccessTick';
import './Toast.css';

export const TOAST_MS = 2600;

export function toastDuration(ms: number = TOAST_MS): number {
  if (!Number.isFinite(ms)) return TOAST_MS;
  return Math.min(3000, Math.max(2000, Math.round(ms)));
}

export type ToastProps = {
  message: string | null | undefined;
  /** Initial-password style messages stay until dismissed/acted on. */
  persistent?: boolean;
  duration?: number;
};

export default function Toast({
  message,
  persistent = false,
  duration = TOAST_MS,
}: ToastProps) {
  if (!message) return null;
  const ms = toastDuration(duration);
  return (
    <div
      className="toast"
      role="status"
      aria-live="polite"
      data-autodismiss={persistent ? 'false' : 'true'}
      data-duration={String(ms)}
    >
      <SuccessTick />
      <span className="toast-text">{message}</span>
    </div>
  );
}
