import { cloneElement, isValidElement, useId, type ReactNode } from 'react';
import './Field.css';

export type FieldProps = {
  label: string;
  htmlFor?: string;
  required?: boolean;
  optional?: boolean;
  error?: string;
  errorId?: string;
  hint?: string;
  className?: string;
  /** Child (DateField) renders its own error line and aria wiring. */
  errorRenderedByChild?: boolean;
  children: ReactNode;
};

export default function Field({
  label,
  htmlFor,
  required = false,
  optional = false,
  error = '',
  errorId: errorIdProp,
  hint,
  className,
  errorRenderedByChild = false,
  children,
}: FieldProps) {
  const autoId = useId();
  const errorId = errorIdProp ?? `${autoId}-err`;
  const control =
    !errorRenderedByChild && isValidElement<Record<string, unknown>>(children)
      ? cloneElement(children, {
          ...(error ? { 'aria-invalid': true, 'aria-describedby': errorId } : {}),
          ...(required ? { 'aria-required': true } : {}),
        })
      : children;
  return (
    <div className={className ? `field ${className}` : 'field'} data-field={htmlFor}>
      <label className="field-label" htmlFor={htmlFor}>
        {label}
        {required && (
          <span className="req" aria-label="必填">
            *
          </span>
        )}
        {optional && !required && <span className="opt">选填</span>}
      </label>
      {control}
      {hint && <p className="field-hint">{hint}</p>}
      {error && !errorRenderedByChild && (
        <p id={errorId} className="field-err" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function FieldPair({ children }: { children: ReactNode }) {
  return <div className="field-pair">{children}</div>;
}

export function FormFields({ children }: { children: ReactNode }) {
  return <div className="form-fields">{children}</div>;
}
