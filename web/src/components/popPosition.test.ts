import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { placePop, portalToBody } from './popPosition';
import { positionPop } from './Select';

type Rect = { left: number; top: number; bottom: number; width: number; height: number; right: number };

function rect(left: number, top: number, width = 80, height = 32): Rect {
  return { left, top, bottom: top + height, width, height, right: left + width };
}

function makePop(width = 160, height = 180, initial: string[] = []) {
  const classes = new Set<string>(initial);
  const pop = {
    style: {} as Record<string, string>,
    offsetWidth: width,
    offsetHeight: height,
    classList: {
      add: (...names: string[]) => names.forEach((name) => classes.add(name)),
      remove: (...names: string[]) => names.forEach((name) => classes.delete(name)),
      contains: (name: string) => classes.has(name),
    },
  };
  return pop;
}

function makeAnchor(r: Rect, cell?: ReturnType<typeof makeCell>) {
  return {
    getBoundingClientRect: () => r,
    closest: (selector: string) => (selector === '.ncell' ? (cell ?? null) : null),
  };
}

function makeCell(r: Rect) {
  const cell = {
    getBoundingClientRect: () => r,
    closest: (selector: string) => (selector === '.ncell' ? cell : null),
  };
  return cell;
}

const g = globalThis as unknown as { window?: unknown; document?: unknown };
const savedWindow = g.window;
const savedDocument = g.document;

afterEach(() => {
  g.window = savedWindow;
  g.document = savedDocument;
});

function installWindow(width = 1280, height = 800) {
  g.window = { innerWidth: width, innerHeight: height };
}

describe('placePop', () => {
  it('anchors fixed popups below the node cell and keeps them in the viewport', () => {
    installWindow();
    const pop = makePop();
    const cell = makeCell(rect(100, 200));
    placePop(pop as unknown as HTMLElement, cell as unknown as HTMLElement);
    expect(pop.style.position).toBe('fixed');
    expect(pop.style.left).toBe('100px');
    expect(pop.style.top).toBe('236px');
    expect(pop.style.bottom).toBe('auto');
    expect(pop.classList.contains('is-fixed')).toBe(true);
    expect(pop.classList.contains('is-up')).toBe(false);
    expect(pop.classList.contains('is-right')).toBe(false);
  });

  it('flips above when below space is short and clamps horizontally with is-right', () => {
    installWindow();
    const pop = makePop();
    const cell = makeCell(rect(1200, 680));
    placePop(pop as unknown as HTMLElement, cell as unknown as HTMLElement);
    expect(pop.style.left).toBe('1112px');
    expect(pop.style.top).toBe('496px');
    expect(pop.classList.contains('is-up')).toBe(true);
    expect(pop.classList.contains('is-right')).toBe(true);
  });

  it('uses the anchor rect when fixed=true outside a node cell and sizes op-list at 280px', () => {
    installWindow();
    const pop = makePop(280, 180, ['op-list']);
    const input = makeAnchor(rect(1200, 100, 120));
    placePop(pop as unknown as HTMLElement, input as unknown as HTMLElement, true);
    expect(pop.style.position).toBe('fixed');
    expect(pop.style.width).toBe('280px');
    expect(pop.style.left).toBe('992px');
    expect(pop.style.top).toBe('136px');
  });

  it('leaves non-cell absolute popups to CSS classes', () => {
    installWindow();
    const pop = makePop();
    const anchor = makeAnchor(rect(100, 200));
    placePop(pop as unknown as HTMLElement, anchor as unknown as HTMLElement);
    expect(pop.style.position).toBeUndefined();
    expect(pop.style.left).toBe('');
    expect(pop.classList.contains('is-fixed')).toBe(false);
  });
});

describe('Select positionPop', () => {
  it('computes up/right flags for absolute placement and fixed coordinates when fixed', () => {
    installWindow();
    const pop = makePop(160, 180);
    const anchor = makeAnchor(rect(100, 200));
    expect(positionPop(anchor as unknown as HTMLElement, pop as unknown as HTMLElement, false)).toEqual({
      up: false,
      right: false,
    });
    const fixed = positionPop(anchor as unknown as HTMLElement, pop as unknown as HTMLElement, true);
    expect(fixed).toEqual({ up: false, right: false });
    expect(pop.style.left).toBe('100px');
    expect(pop.style.top).toBe('236px');

    const topAnchor = makeAnchor(rect(1200, 680));
    expect(positionPop(topAnchor as unknown as HTMLElement, pop as unknown as HTMLElement, true)).toEqual({
      up: true,
      right: false,
    });
    expect(pop.style.left).toBe('1112px');
    expect(pop.style.top).toBe('496px');
  });
});

describe('portalToBody', () => {
  it('returns inline content without document and a body portal with document', () => {
    const node = createElement('div', null, 'x');
    g.document = undefined;
    expect(portalToBody(node)).toBe(node);
    const body = { nodeType: 1 };
    g.document = { body };
    const portal = portalToBody(node) as unknown as { containerInfo: unknown; children: unknown };
    expect(portal.containerInfo).toBe(body);
    expect(portal.children).toBe(node);
  });
});
