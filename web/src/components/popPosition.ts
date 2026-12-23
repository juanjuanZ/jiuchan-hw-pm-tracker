import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';

// Mount popups on document.body so hover transforms and overflow containers
// cannot become their fixed containing block or clip them.
export function portalToBody(node: ReactNode): ReactNode {
  return typeof document !== 'undefined' ? createPortal(node, document.body) : node;
}

// Anchor a popup to an inline trigger; inside node cells use fixed positioning so
// the table's overflow container never clips it.
export function placePop(pop: HTMLElement, anchor: HTMLElement, fixed = false) {
  pop.classList.remove('is-right', 'is-up');
  pop.style.left = '';
  pop.style.top = '';
  pop.style.bottom = '';
  pop.style.right = '';
  pop.style.width = '';
  const cell = anchor.closest('.ncell') as HTMLElement | null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (cell || fixed) {
    pop.style.position = 'fixed';
    pop.classList.add('is-fixed');
    if (pop.classList.contains('op-list')) pop.style.width = '280px';
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const c = (cell ?? anchor).getBoundingClientRect();
    const left = Math.max(8, Math.min(c.left, Math.max(8, vw - w - 8)));
    if (left < c.left - 0.5) pop.classList.add('is-right');
    let top = c.bottom + 4;
    if (top + h > vh - 8 && c.top - h - 4 > 8) {
      top = c.top - h - 4;
      pop.classList.add('is-up');
    }
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
    pop.style.bottom = 'auto';
    pop.style.right = 'auto';
    return;
  }
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  const a = anchor.getBoundingClientRect();
  if (a.left + Math.max(w, a.width) > vw - 8) pop.classList.add('is-right');
  if (a.bottom + 6 + h > vh - 8 && a.top - 6 - h > 8) pop.classList.add('is-up');
}
