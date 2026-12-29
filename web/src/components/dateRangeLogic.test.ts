import { describe, expect, it } from 'vitest';
import {
  EMPTY_RANGE_SELECTION,
  beginDrag,
  clickPick,
  dragTo,
  endDrag,
  formatRangeLabel,
  normalizeRange,
  parseRangeText,
  previewRange,
  quickRange,
} from './dateRangeLogic';

describe('range normalization and label', () => {
  it('normalizes left-to-right and right-to-left ranges', () => {
    expect(normalizeRange('2026-12-01', '2026-12-10')).toEqual([
      '2026-12-01',
      '2026-12-10',
    ]);
    expect(normalizeRange('2026-12-10', '2026-12-01')).toEqual([
      '2026-12-01',
      '2026-12-10',
    ]);
  });

  it('keeps same-day ranges as a single day', () => {
    expect(normalizeRange('2026-12-05', '2026-12-05')).toEqual([
      '2026-12-05',
      '2026-12-05',
    ]);
  });

  it('formats the three range label states', () => {
    expect(formatRangeLabel('2026-12-01', '2026-12-31')).toBe(
      '2026-12-01 ~ 2026-12-31',
    );
    expect(formatRangeLabel('2026-12-01', '')).toBe('2026-12-01 ~ 请选择结束日');
    expect(formatRangeLabel('', '2026-12-31')).toBe('请选择开始日 ~ 2026-12-31');
    expect(formatRangeLabel('', '')).toBe('请选择日期');
    expect(formatRangeLabel('bad', '2026-12-31')).toBe('请选择开始日 ~ 2026-12-31');
  });
});

describe('drag state machine', () => {
  it('previews the dragged range left-to-right and commits the normalized pair', () => {
    let state = beginDrag('2026-12-02');
    expect(state).toEqual({ anchor: '2026-12-02', current: '2026-12-02', dragging: true });
    state = dragTo(state, '2026-12-06');
    expect(previewRange(state)).toEqual({ start: '2026-12-02', end: '2026-12-06' });
    expect(endDrag(state)).toEqual({ start: '2026-12-02', end: '2026-12-06' });
  });

  it('normalizes right-to-left drags', () => {
    const state = dragTo(beginDrag('2026-12-10'), '2026-12-03');
    expect(previewRange(state)).toEqual({ start: '2026-12-03', end: '2026-12-10' });
    expect(endDrag(state)).toEqual({ start: '2026-12-03', end: '2026-12-10' });
  });

  it('commits a same-day drag as a single-day range', () => {
    const state = beginDrag('2026-12-04');
    expect(endDrag(state)).toEqual({ start: '2026-12-04', end: '2026-12-04' });
    expect(endDrag(dragTo(state, '2026-12-04'), '2026-12-04')).toEqual({
      start: '2026-12-04',
      end: '2026-12-04',
    });
  });

  it('uses the release date override and returns null without an anchor', () => {
    const state = dragTo(beginDrag('2026-12-05'), '2026-12-06');
    expect(endDrag(state, '2026-12-09')).toEqual({
      start: '2026-12-05',
      end: '2026-12-09',
    });
    expect(endDrag(EMPTY_RANGE_SELECTION)).toBeNull();
    expect(previewRange(EMPTY_RANGE_SELECTION)).toBeNull();
  });

  it('ignores drag updates without an anchor and keeps preview in sync', () => {
    expect(dragTo(EMPTY_RANGE_SELECTION, '2026-12-05')).toEqual(EMPTY_RANGE_SELECTION);
    const state = dragTo(beginDrag('2026-12-05'), '2026-12-08');
    expect(dragTo(state, '')).toEqual(state);
  });
});

describe('click-pick state machine', () => {
  it('sets the first click as anchor with a single-day preview and waits', () => {
    const result = clickPick(EMPTY_RANGE_SELECTION, '2026-12-05');
    expect(result.kind).toBe('pending');
    if (result.kind === 'pending') {
      expect(result.state).toEqual({ anchor: '2026-12-05', current: '2026-12-05', dragging: false });
      expect(previewRange(result.state)).toEqual({ start: '2026-12-05', end: '2026-12-05' });
    }
  });

  it('commits the second click in either direction and normalizes the pair', () => {
    const first = clickPick(EMPTY_RANGE_SELECTION, '2026-12-05');
    if (first.kind !== 'pending') throw new Error('expected pending');
    const hover = dragTo(first.state, '2026-12-12');
    expect(previewRange(hover)).toEqual({ start: '2026-12-05', end: '2026-12-12' });

    const forward = clickPick(hover, '2026-12-12');
    expect(forward).toMatchObject({ kind: 'commit', start: '2026-12-05', end: '2026-12-12' });
    expect(forward.state).toEqual(EMPTY_RANGE_SELECTION);

    const reverse = clickPick(hover, '2026-12-02');
    expect(reverse).toMatchObject({ kind: 'commit', start: '2026-12-02', end: '2026-12-05' });
  });

  it('commits same-day double clicks as a single-day range', () => {
    const first = clickPick(EMPTY_RANGE_SELECTION, '2026-12-05');
    if (first.kind !== 'pending') throw new Error('expected pending');
    const second = clickPick(first.state, '2026-12-05');
    expect(second).toMatchObject({ kind: 'commit', start: '2026-12-05', end: '2026-12-05' });
  });

  it('ignores invalid dates without losing pending state', () => {
    const first = clickPick(EMPTY_RANGE_SELECTION, '2026-12-05');
    if (first.kind !== 'pending') throw new Error('expected pending');
    expect(clickPick(first.state, '')).toEqual({ kind: 'pending', state: first.state });
    expect(clickPick(first.state, '2026-02-30')).toEqual({ kind: 'pending', state: first.state });
  });
});

describe('quick ranges and text parsing', () => {
  it('maps quick keys to single-day ranges and clear to empty both ends', () => {
    expect(quickRange('today', '2026-12-29')).toEqual({
      start: '2026-12-29',
      end: '2026-12-29',
    });
    expect(quickRange('tomorrow', '2026-12-29')).toEqual({
      start: '2026-12-30',
      end: '2026-12-30',
    });
    expect(quickRange('nextMonday', '2026-12-29')).toEqual({
      start: '2027-01-04',
      end: '2027-01-04',
    });
    expect(quickRange('nextMonday', '2026-12-21')).toEqual({
      start: '2026-12-28',
      end: '2026-12-28',
    });
    expect(quickRange('clear', '2026-12-29')).toEqual({ start: '', end: '' });
  });

  it('reuses DateField text rules for valid, normalized and invalid input', () => {
    expect(parseRangeText('2026-12-20')).toEqual({ ok: true, value: '2026-12-20' });
    expect(parseRangeText('20261220')).toEqual({ ok: true, value: '2026-12-20' });
    expect(parseRangeText('2026/1/5')).toEqual({ ok: true, value: '2026-01-05' });
    expect(parseRangeText(' 2026.12.20 ')).toEqual({ ok: true, value: '2026-12-20' });
    expect(parseRangeText('')).toEqual({ ok: true, value: '' });
    expect(parseRangeText('', true)).toEqual({
      ok: false,
      error: '日期不能为空，请填写日期（当前为空）',
    });
    expect(parseRangeText('2026-02-30')).toEqual({
      ok: false,
      error: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-02-30」）',
    });
  });
});
