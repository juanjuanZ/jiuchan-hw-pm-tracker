import './SuccessTick.css';

export const SUCCESS_TICK_MS = 220;

export default function SuccessTick({ className }: { className?: string }) {
  return (
    <svg
      className={className ? `ok-check ${className}` : 'ok-check'}
      viewBox="0 0 20 20"
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="8" />
      <path className="ck-path" d="M5.8 10.4l2.8 2.8 5.6-6.2" />
    </svg>
  );
}
