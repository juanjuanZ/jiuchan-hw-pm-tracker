import type { ReactNode } from 'react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';

const useIsoLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
  title?: string;
};

export type SelectProps = {
  id?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  placeholder?: string;
  onBlur?: () => void;
  fixed?: boolean;
  emptyText?: string;
  block?: boolean;
  'aria-required'?: boolean;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  buttonId?: string;
  inputId?: string;
  listId?: string;
  showCheck?: boolean;
  renderOption?: (option: SelectOption) => ReactNode;
};

// Position a popup under its trigger: flip up when below space is short, clamp
// inside the viewport; `fixed` mode anchors to the trigger rect so ancestor
// overflow containers (table cells) never clip it.
export function positionPop(
  anchor: HTMLElement,
  pop: HTMLElement,
  fixed: boolean,
  margin = 4,
) {
  const a = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const below = vh - a.bottom - margin - 8;
  const up = below < h && a.top - margin - 8 >= h;
  if (fixed) {
    const left = Math.min(Math.max(a.left, 8), Math.max(8, vw - w - 8));
    const top = up ? a.top - h - margin : a.bottom + margin;
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
    return { up, right: false };
  }
  return { up, right: a.left + Math.max(w, a.width) > vw - 8 };
}

export default function Select({
  id,
  value,
  options,
  onChange,
  disabled = false,
  ariaLabel,
  className = '',
  placeholder = '请选择',
  onBlur,
  fixed = false,
  emptyText = '无可选项',
  block = true,
  'aria-required': ariaRequired,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  buttonId,
  inputId,
  listId,
  showCheck = false,
  renderOption,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [up, setUp] = useState(false);
  const [right, setRight] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const listboxId = listId ?? `${id ?? ariaLabel ?? 'select'}-listbox`;
  const btnId = buttonId ?? id;
  const hiddenId = inputId ?? (id ? `${id}-value` : undefined);
  const selectedIndex = options.findIndex((o) => o.value === value);
  const current = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const isSet = value !== '';
  const optId = (index: number) => `${listboxId}-opt-${index}`;

  function close(blur = false) {
    setOpen(false);
    setActive(-1);
    if (blur) onBlur?.();
  }

  function openList(startIndex?: number) {
    if (disabled || open) return;
    const first = startIndex ?? (selectedIndex >= 0 ? selectedIndex : firstEnabled(0));
    setActive(first);
    setOpen(true);
  }

  function firstEnabled(from: number) {
    for (let i = from; i < options.length; i += 1) {
      if (!options[i].disabled) return i;
    }
    return -1;
  }

  function move(delta: number) {
    if (options.length === 0) return;
    let next = active;
    for (let step = 0; step < options.length; step += 1) {
      next = (next + delta + options.length) % options.length;
      if (!options[next].disabled) {
        setActive(next);
        return;
      }
    }
  }

  function choose(option: SelectOption) {
    if (option.disabled) return;
    setOpen(false);
    setActive(-1);
    if (option.value !== value) onChange(option.value);
  }

  useEffect(() => {
    if (!open) return;
    function outside(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        close(true);
      }
    }
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);

  useIsoLayoutEffect(() => {
    if (!open) return;
    function place() {
      if (!btnRef.current || !popRef.current) return;
      const result = positionPop(btnRef.current, popRef.current, fixed);
      setUp(result.up);
      setRight(result.right);
    }
    place();
    if (!fixed) return;
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, fixed, options.length]);

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        openList();
        return;
      }
      move(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!open) {
        openList();
      } else if (active >= 0 && options[active]) {
        choose(options[active]);
      }
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'Tab' && open) close(true);
  }

  const popStyle: CSSProperties | undefined = fixed
    ? { position: 'fixed' }
    : undefined;

  return (
    <div
      className={`sel-wrap${block ? ' is-block' : ''}${className ? ` ${className}` : ''}`}
      ref={wrapRef}
    >
      <button
        type="button"
        id={btnId}
        ref={btnRef}
        className={`sel${isSet ? ' is-set' : ''}${open ? ' is-open' : ''}${
          className && !block ? ` ${className}` : ''
        }`}
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={open && active >= 0 ? optId(active) : undefined}
        aria-required={ariaRequired || undefined}
        aria-invalid={ariaInvalid || undefined}
        aria-describedby={ariaDescribedBy}
        disabled={disabled}
        onClick={() => (open ? close(true) : openList())}
        onKeyDown={handleKeyDown}
        onBlur={(event) => {
          if (!wrapRef.current?.contains(event.relatedTarget as Node)) close(true);
        }}
      >
        <span className="sel-txt">{current ? current.label : placeholder}</span>
      </button>
      <input type="hidden" id={hiddenId} value={value} readOnly />
      {open && (
        <div
          ref={popRef}
          id={listboxId}
          className={`pop${up ? ' is-up' : ''}${right ? ' is-right' : ''}${
            fixed ? ' is-fixed' : ''
          }`}
          role="listbox"
          aria-label={ariaLabel}
          style={popStyle}
        >
          {options.length === 0 ? (
            <div className="pop-empty">{emptyText}</div>
          ) : (
            options.map((option, index) => (
              <div
                key={option.value}
                id={optId(index)}
                role="option"
                aria-selected={option.value === value}
                aria-disabled={option.disabled || undefined}
                title={option.title}
                className={`pop-opt${index === active ? ' is-active' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => {
                  if (!option.disabled) setActive(index);
                }}
                onClick={() => choose(option)}
              >
                {renderOption ? renderOption(option) : option.label}
                {showCheck && (
                  <span className="chk" aria-hidden="true">✓</span>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
