import * as React from 'react';
import { isValidElement, type ReactElement, type ReactNode } from 'react';

export type TestElement = ReactElement<Record<string, unknown>>;

type EffectEntry = {
  deps?: unknown[];
  effect?: () => void | (() => void);
  cleanup?: void | (() => void);
};
type HookFrame = { values: unknown[]; slot: number; pendingEffects: EffectEntry[] };

const reactInternals = (
  React as unknown as {
    __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED: {
      ReactCurrentDispatcher: { current: unknown };
    };
  }
).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;

function makeHookDispatcher(frame: HookFrame) {
  const useEffect = (effect: () => void | (() => void), deps?: unknown[]) => {
    const index = frame.slot++;
    const previous = frame.values[index] as EffectEntry | undefined;
    const changed =
      !previous ||
      deps === undefined ||
      !previous.deps ||
      deps.length !== previous.deps.length ||
      deps.some((dep, i) => !Object.is(dep, previous.deps![i]));
    const entry: EffectEntry = previous ?? {};
    entry.effect = effect;
    entry.deps = deps;
    frame.values[index] = entry;
    if (changed) frame.pendingEffects.push(entry);
  };
  return {
    useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
      const index = frame.slot++;
      let entry = frame.values[index] as { value: T } | undefined;
      if (!entry) {
        entry = {
          value: typeof initial === 'function' ? (initial as () => T)() : initial,
        };
        frame.values[index] = entry;
      }
      const set = (next: T | ((prev: T) => T)) => {
        entry!.value =
          typeof next === 'function' ? (next as (prev: T) => T)(entry!.value) : next;
      };
      return [entry.value, set];
    },
    useReducer<S, A, I>(
      reducer: (state: S, action: A) => S,
      initialArg: I,
      init?: (arg: I) => S,
    ): [S, (action: A) => void] {
      const index = frame.slot++;
      let entry = frame.values[index] as
        | { state: S; dispatch: (action: A) => void }
        | undefined;
      if (!entry) {
        const created = {
          state: init ? init(initialArg) : (initialArg as unknown as S),
          dispatch: (action: A) => {
            created.state = reducer(created.state, action);
          },
        };
        entry = created;
        frame.values[index] = entry;
      }
      return [entry.state, entry.dispatch];
    },
    useRef<T>(initial: T): { current: T } {
      const index = frame.slot++;
      let entry = frame.values[index] as { current: T } | undefined;
      if (!entry) {
        entry = { current: initial };
        frame.values[index] = entry;
      }
      return entry;
    },
    useId(): string {
      const index = frame.slot++;
      let entry = frame.values[index] as { value: string } | undefined;
      if (!entry) {
        entry = { value: `:r${index}:` };
        frame.values[index] = entry;
      }
      return entry.value;
    },
    useEffect,
    useLayoutEffect: useEffect,
  };
}

export function collectElements(node: ReactNode, out: TestElement[] = []): TestElement[] {
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out);
  } else if (isValidElement(node)) {
    const el = node as TestElement;
    out.push(el);
    collectElements(el.props.children as ReactNode, out);
  } else if (node && typeof node === 'object' && 'containerInfo' in node) {
    collectElements((node as { children?: ReactNode }).children, out);
  }
  return out;
}

export function createHookHarness<P>(
  component: (props: P) => ReactNode,
  initialProps: P,
) {
  const frame: HookFrame = { values: [], slot: 0, pendingEffects: [] };
  let current: ReactNode = null;
  const render = (props: P = initialProps) => {
    const prev = reactInternals.ReactCurrentDispatcher.current;
    reactInternals.ReactCurrentDispatcher.current = makeHookDispatcher(frame);
    frame.slot = 0;
    try {
      current = component(props);
    } finally {
      reactInternals.ReactCurrentDispatcher.current = prev;
    }
    return current as TestElement;
  };
  const runEffects = () => {
    const pending = frame.pendingEffects;
    frame.pendingEffects = [];
    for (const entry of pending) {
      if (typeof entry.cleanup === 'function') entry.cleanup();
      entry.cleanup = entry.effect?.();
    }
  };
  render();
  return { render, tree: () => current as TestElement, runEffects };
}
