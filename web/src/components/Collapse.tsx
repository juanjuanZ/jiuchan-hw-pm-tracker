import { useId, type ReactNode } from 'react';
import './Collapse.css';

export type CollapseProps = {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  open: boolean;
  onToggle: () => void;
  label?: string;
  className?: string;
  children: ReactNode;
};

export function Collapse({
  title,
  meta,
  actions,
  open,
  onToggle,
  label,
  className,
  children,
}: CollapseProps) {
  const bodyId = useId();
  return (
    <section
      aria-label={label}
      className={`collapse${open ? '' : ' is-collapsed'}${className ? ` ${className}` : ''}`}
    >
      <div className="collapse-head">
        <button
          type="button"
          className="collapse-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
        >
          <i className="collapse-chev" aria-hidden="true">
            {open ? '▾' : '▸'}
          </i>
          <span className="collapse-title">{title}</span>
          {meta != null && <span className="collapse-meta">{meta}</span>}
        </button>
        {actions != null && (
          <div className="collapse-actions" onClick={(e) => e.stopPropagation()}>
            {actions}
          </div>
        )}
      </div>
      {open && (
        <div id={bodyId} className="collapse-body">
          {children}
        </div>
      )}
    </section>
  );
}

export default Collapse;
