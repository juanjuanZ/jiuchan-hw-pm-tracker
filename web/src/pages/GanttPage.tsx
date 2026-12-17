export default function GanttPage({
  onOpenProject,
}: {
  onOpenProject: (projectId: number) => void;
}) {
  void onOpenProject;
  return (
    <div className="view gantt-page" aria-label="甘特图">
      <p className="empty-log">甘特图加载中…</p>
    </div>
  );
}
