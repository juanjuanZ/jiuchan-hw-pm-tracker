import type { NodeStatus, Phase, ProjectNode } from '../api/types';

export type PhaseState = 'lagging' | 'done' | 'running' | 'idle';

export type PhasePlanRange = { start: string | null; end: string | null };

export type PhaseTimeNode = Pick<
  ProjectNode,
  | 'phase'
  | 'status'
  | 'plan_start_date'
  | 'plan_date'
  | 'actual_start_date'
  | 'actual_date'
  | 'node_progress'
>;

function nonEmpty(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** 滞后节点：未开始／进行中，且计划完成日早于今天（与后端 metrics.lagging_nodes 同口径）。 */
export function isLaggingNode(
  node: Pick<ProjectNode, 'status' | 'plan_date'>,
  today: string,
): boolean {
  const plan = nonEmpty(node.plan_date);
  return (
    (node.status === '未开始' || node.status === '进行中') &&
    plan !== null &&
    plan < today
  );
}

/** 阶段计划开始＝阶段节点最早非空计划开始日；阶段计划完成＝最晚非空计划完成日；未填为 null。 */
export function phasePlanRange(
  nodes: readonly PhaseTimeNode[],
  phase: Phase,
): PhasePlanRange {
  let start: string | null = null;
  let end: string | null = null;
  for (const node of nodes) {
    if (node.phase !== phase) continue;
    const ps = nonEmpty(node.plan_start_date);
    if (ps !== null && (start === null || ps < start)) start = ps;
    const pe = nonEmpty(node.plan_date);
    if (pe !== null && (end === null || pe > end)) end = pe;
  }
  return { start, end };
}

/** 阶段「已完成／适用」计数（与后端 metrics.phase_progress 同口径）。 */
export function phaseCounts(
  nodes: readonly PhaseTimeNode[],
  phase: Phase,
): { completed: number; applicable: number } {
  let completed = 0;
  let applicable = 0;
  for (const node of nodes) {
    if (node.phase !== phase) continue;
    if (node.status !== '不适用') applicable += 1;
    if (node.status === '已完成') completed += 1;
  }
  return { completed, applicable };
}

/**
 * 阶段状态四色（优先级：滞后红 > 全部完成绿 > 进行中蓝 > 未开始灰）。
 * 滞后口径同 isLaggingNode；完成口径同 phaseCounts。
 */
export function phaseState(
  nodes: readonly PhaseTimeNode[],
  phase: Phase,
  today: string,
): PhaseState {
  const phaseNodes = nodes.filter((node) => node.phase === phase);
  if (phaseNodes.some((node) => isLaggingNode(node, today))) return 'lagging';
  const counts = phaseCounts(phaseNodes, phase);
  if (counts.applicable > 0 && counts.completed === counts.applicable) {
    return 'done';
  }
  const started = phaseNodes.some(
    (node) =>
      node.status !== '不适用' &&
      (node.status === '进行中' ||
        node.status === '已完成' ||
        nonEmpty(node.actual_start_date) !== null ||
        nonEmpty(node.actual_date) !== null ||
        (node.node_progress ?? 0) > 0),
  );
  return started ? 'running' : 'idle';
}

/** 阶段起止文字：缺一侧显示「—」，两侧都未填只显示「—」。 */
export function phaseRangeText(range: PhasePlanRange): string {
  if (range.start === null && range.end === null) return '—';
  return `${range.start ?? '—'} 至 ${range.end ?? '—'}`;
}

/** 第一个滞后节点（按节点号升序取最小）。 */
export function firstLaggingNode<
  T extends { node_no: number; status: NodeStatus; plan_date: string | null },
>(nodes: readonly T[], today: string): T | null {
  let first: T | null = null;
  for (const node of nodes) {
    if (!isLaggingNode(node, today)) continue;
    if (first === null || node.node_no < first.node_no) first = node;
  }
  return first;
}
