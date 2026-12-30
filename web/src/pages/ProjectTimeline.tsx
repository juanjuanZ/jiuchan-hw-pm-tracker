import type { ProjectNode } from '../api/types';

export function timelineNodes(nodes: ProjectNode[]): ProjectNode[] {
  const done = nodes.filter((node) => node.status === '已完成');
  const dated = done
    .filter((node) => node.actual_date)
    .sort(
      (a, b) =>
        (a.actual_date as string).localeCompare(b.actual_date as string) ||
        a.node_no - b.node_no,
    );
  const undated = done
    .filter((node) => !node.actual_date)
    .sort((a, b) => a.node_no - b.node_no);
  return [...dated, ...undated];
}

export function timelineOwnerText(node: Pick<ProjectNode, 'owner_name'>): string {
  return node.owner_name.trim() || '—';
}

export default function ProjectTimeline({
  nodes,
  onSelect,
}: {
  nodes: ProjectNode[];
  onSelect: (node: ProjectNode) => void;
}) {
  const items = timelineNodes(nodes);
  if (items.length === 0) {
    return (
      <div className="state-box timeline-empty">
        <p className="state-title">暂无已完成节点</p>
      </div>
    );
  }
  return (
    <div className="timeline-wrap">
      <ol className="timeline-list">
        {items.map((node) => {
          const dateText = node.actual_date ?? '日期待补';
          const owner = timelineOwnerText(node);
          return (
            <li key={node.node_no} className="timeline-item">
              <button
                type="button"
                className="timeline-btn"
                aria-label={`${dateText}，节点 #${node.node_no} ${node.name}，负责人 ${owner}`}
                onClick={() => onSelect(node)}
              >
                <span className="timeline-dot" aria-hidden="true" />
                <span
                  className={`timeline-date${node.actual_date ? '' : ' is-missing'}`}
                >
                  {dateText}
                </span>
                <span className="timeline-name">
                  #{node.node_no} {node.name}
                </span>
                <span className="timeline-owner">{owner}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
