import { describe, expect, it } from 'vitest';
import type { ProjectNode } from '../api/types';
import {
  firstLaggingNode,
  isLaggingNode,
  phaseCounts,
  phasePlanRange,
  phaseRangeText,
  phaseState,
  type PhaseTimeNode,
} from './phaseTime';

function pnode(overrides: Partial<PhaseTimeNode> = {}): PhaseTimeNode {
  return {
    phase: '立项',
    status: '未开始',
    plan_start_date: null,
    plan_date: null,
    actual_start_date: null,
    actual_date: null,
    node_progress: null,
    ...overrides,
  };
}

describe('phasePlanRange', () => {
  it('takes earliest non-empty plan start and latest non-empty plan finish within the phase', () => {
    const nodes = [
      pnode({ phase: '立项', plan_start_date: '2026-12-10', plan_date: '2026-12-20' }),
      pnode({ phase: '立项', plan_start_date: '2026-12-03', plan_date: '2026-12-25' }),
      pnode({ phase: '立项', plan_start_date: null, plan_date: '2026-12-18' }),
      pnode({ phase: '立项', plan_start_date: '  ', plan_date: '  ' }),
      pnode({ phase: 'EVT', plan_start_date: '2026-01-01', plan_date: '2027-01-01' }),
    ];
    expect(phasePlanRange(nodes, '立项')).toEqual({
      start: '2026-12-03',
      end: '2026-12-25',
    });
  });

  it('returns null for a missing side and does not guess defaults', () => {
    expect(phasePlanRange([], '立项')).toEqual({ start: null, end: null });
    expect(phasePlanRange([pnode({ plan_start_date: '2026-12-01' })], '立项')).toEqual({
      start: '2026-12-01',
      end: null,
    });
    expect(phasePlanRange([pnode({ plan_date: '2026-12-20' })], '立项')).toEqual({
      start: null,
      end: '2026-12-20',
    });
    expect(phasePlanRange([pnode({ actual_start_date: '2026-12-01' })], '立项')).toEqual({
      start: null,
      end: null,
    });
  });

  it('recomputes when node plan dates change or are cleared', () => {
    const nodes = [
      pnode({ phase: '立项', plan_start_date: '2026-12-01', plan_date: '2026-12-10' }),
      pnode({ phase: '立项', plan_start_date: '2026-12-03', plan_date: '2026-12-20' }),
    ];
    expect(phasePlanRange(nodes, '立项')).toEqual({ start: '2026-12-01', end: '2026-12-20' });
    const shifted = nodes.map((item, index) =>
      index === 1
        ? { ...item, plan_start_date: '2026-11-28', plan_date: '2026-12-31' }
        : item,
    );
    expect(phasePlanRange(shifted, '立项')).toEqual({ start: '2026-11-28', end: '2026-12-31' });
    const cleared = shifted.map((item, index) =>
      index === 1 ? { ...item, plan_start_date: null, plan_date: null } : item,
    );
    expect(phasePlanRange(cleared, '立项')).toEqual({ start: '2026-12-01', end: '2026-12-10' });
  });
});

describe('phaseRangeText', () => {
  it('shows — for missing sides and bare — when both are absent', () => {
    expect(phaseRangeText({ start: null, end: null })).toBe('—');
    expect(phaseRangeText({ start: '2026-12-01', end: null })).toBe('2026-12-01 至 —');
    expect(phaseRangeText({ start: null, end: '2026-12-20' })).toBe('— 至 2026-12-20');
    expect(phaseRangeText({ start: '2026-12-01', end: '2026-12-20' })).toBe(
      '2026-12-01 至 2026-12-20',
    );
  });
});

describe('isLaggingNode and firstLaggingNode', () => {
  const today = '2026-12-25';
  it('matches 未开始/进行中 with plan_date < today only', () => {
    expect(isLaggingNode(pnode({ status: '未开始', plan_date: '2026-12-24' }), today)).toBe(true);
    expect(isLaggingNode(pnode({ status: '进行中', plan_date: '2026-12-24' }), today)).toBe(true);
    expect(isLaggingNode(pnode({ status: '未开始', plan_date: '2026-12-25' }), today)).toBe(false);
    expect(isLaggingNode(pnode({ status: '未开始', plan_date: null }), today)).toBe(false);
    expect(isLaggingNode(pnode({ status: '已完成', plan_date: '2026-12-01' }), today)).toBe(false);
    expect(isLaggingNode(pnode({ status: '不适用', plan_date: '2026-12-01' }), today)).toBe(false);
  });

  it('picks the lowest node_no among lagging nodes', () => {
    const nodes: Pick<ProjectNode, 'node_no' | 'status' | 'plan_date'>[] = [
      { node_no: 8, status: '未开始', plan_date: '2026-12-20' },
      { node_no: 4, status: '进行中', plan_date: '2026-12-23' },
      { node_no: 6, status: '已完成', plan_date: '2026-12-01' },
      { node_no: 2, status: '未开始', plan_date: '2026-12-30' },
    ];
    expect(firstLaggingNode(nodes, today)?.node_no).toBe(4);
    expect(firstLaggingNode([], today)).toBeNull();
    expect(
      firstLaggingNode([{ node_no: 1, status: '已完成', plan_date: '2026-12-01' }], today),
    ).toBeNull();
  });
});

describe('phaseCounts and phaseState', () => {
  const today = '2026-12-25';

  it('counts completed and applicable like backend phase_progress (NA excluded)', () => {
    const nodes = [
      pnode({ status: '已完成' }),
      pnode({ status: '未开始' }),
      pnode({ status: '不适用' }),
      pnode({ phase: 'EVT', status: '已完成' }),
    ];
    expect(phaseCounts(nodes, '立项')).toEqual({ completed: 1, applicable: 2 });
    expect(phaseCounts(nodes, 'EVT')).toEqual({ completed: 1, applicable: 1 });
    expect(phaseCounts([], 'DVT')).toEqual({ completed: 0, applicable: 0 });
  });

  it('red lagging beats other states', () => {
    const nodes = [
      pnode({ status: '已完成' }),
      pnode({ status: '未开始', plan_date: '2026-12-20' }),
    ];
    expect(phaseState(nodes, '立项', today)).toBe('lagging');
  });

  it('green when all applicable nodes are done, ignoring 不适用', () => {
    const nodes = [
      pnode({ status: '已完成' }),
      pnode({ status: '已完成' }),
      pnode({ status: '不适用' }),
    ];
    expect(phaseState(nodes, '立项', today)).toBe('done');
  });

  it('blue when any node started, has actual dates, or is in progress', () => {
    expect(phaseState([pnode({ status: '进行中' })], '立项', today)).toBe('running');
    expect(
      phaseState([pnode({ status: '已完成' }), pnode({ status: '未开始' })], '立项', today),
    ).toBe('running');
    expect(
      phaseState([pnode({ actual_start_date: '2026-12-01' })], '立项', today),
    ).toBe('running');
    expect(phaseState([pnode({ actual_date: '2026-12-01' })], '立项', today)).toBe('running');
    expect(phaseState([pnode({ node_progress: 10 })], '立项', today)).toBe('running');
  });

  it('gray when not started or all 不适用, and other phases do not leak in', () => {
    expect(phaseState([pnode({ status: '未开始' })], '立项', today)).toBe('idle');
    expect(phaseState([pnode({ status: '不适用' })], '立项', today)).toBe('idle');
    expect(phaseState([], '立项', today)).toBe('idle');
    expect(
      phaseState(
        [
          pnode({ phase: 'EVT', status: '进行中' }),
          pnode({ phase: '立项', status: '未开始' }),
        ],
        '立项',
        today,
      ),
    ).toBe('idle');
  });

  it('ignores 不适用 leftover dates and progress when deciding started', () => {
    expect(
      phaseState(
        [
          pnode({
            status: '不适用',
            actual_date: '2026-12-01',
            node_progress: 50,
          }),
        ],
        '立项',
        today,
      ),
    ).toBe('idle');
    expect(
      phaseState(
        [
          pnode({ status: '未开始' }),
          pnode({
            status: '不适用',
            actual_start_date: '2026-12-01',
            actual_date: '2026-12-02',
            node_progress: 100,
          }),
        ],
        '立项',
        today,
      ),
    ).toBe('idle');
  });

  it('lagging boundary uses today strictly (plan_date === today is not lagging)', () => {
    expect(
      phaseState([pnode({ status: '进行中', plan_date: '2026-12-25' })], '立项', today),
    ).toBe('running');
    expect(
      phaseState([pnode({ status: '进行中', plan_date: '2026-12-24' })], '立项', today),
    ).toBe('lagging');
  });
});
