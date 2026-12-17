import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ApiError, getProject, patchNodeOwner, patchProject } from '../api/client';
import type {
  ApiErrorBody,
  Phase,
  ProjectDetail,
  ProjectNode,
  ProjectPatch,
  ProjectRow,
  ProjectStatus,
} from '../api/types';
import './ProjectDetailPage.css';

export type ProjectFieldKey =
  | 'name'
  | 'owner'
  | 'status'
  | 'plan_finish_date'
  | 'actual_finish_date'
  | 'risk_note'
  | 'next_follow_up';

const PROJECT_STATUSES: ProjectStatus[] = ['进行中', '后续工作', '暂停中', '已完成', '停止'];
const PHASES: Phase[] = ['立项', 'EVT', 'DVT'];

const PROJECT_FIELDS: { key: ProjectFieldKey; label: string }[] = [
  { key: 'name', label: '名称' },
  { key: 'owner', label: '项目负责人' },
  { key: 'status', label: '项目状态' },
  { key: 'plan_finish_date', label: '计划完成日' },
  { key: 'actual_finish_date', label: '实际完成日' },
  { key: 'risk_note', label: '风险备注' },
  { key: 'next_follow_up', label: '下次跟进' },
];

const ALL_PROJECT_FIELDS = PROJECT_FIELDS.map((field) => field.key);

export function editableProjectFields(status: ProjectStatus): ProjectFieldKey[] {
  return status === '停止' ? [] : [...ALL_PROJECT_FIELDS];
}

export function needsStopConfirm(nextStatus: string): boolean {
  return nextStatus === '停止';
}

export function normalizeOwnerInput(raw: string | null | undefined): string {
  return (raw ?? '').trim();
}

export function toDateInputValue(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : '';
}

export function fromDateInputValue(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

export function groupNodesByPhase(
  nodes: ProjectNode[],
): { phase: Phase; nodes: ProjectNode[] }[] {
  const groups = PHASES.map((phase) => ({
    phase,
    nodes: nodes.filter((node) => node.phase === phase).sort((a, b) => a.node_no - b.node_no),
  }));
  return groups.filter((group) => group.nodes.length > 0);
}

export function buildProjectPatch(
  field: ProjectFieldKey,
  raw: string,
): { patch?: ProjectPatch; error?: string } {
  if (field === 'name') {
    const name = raw.trim();
    if (!name) return { error: '名称不能为空' };
    return { patch: { name } };
  }
  if (field === 'owner') return { patch: { owner: normalizeOwnerInput(raw) } };
  if (field === 'status') return { patch: { status: raw as ProjectStatus } };
  if (field === 'risk_note') return { patch: { risk_note: raw.trim() } };
  const date = fromDateInputValue(raw);
  if (field === 'plan_finish_date') return { patch: { plan_finish_date: date } };
  if (field === 'actual_finish_date') return { patch: { actual_finish_date: date } };
  return { patch: { next_follow_up: date } };
}

function detailCode(body: ApiErrorBody): string | null {
  if (typeof body === 'string') return body;
  if (body && typeof body === 'object' && 'detail' in body) {
    const detail = (body as { detail: unknown }).detail;
    if (typeof detail === 'string') return detail;
  }
  return null;
}

function readableMessages(body: ApiErrorBody): string[] {
  const candidates: string[] = [];
  if (typeof body === 'string') {
    candidates.push(body);
  } else if (body && typeof body === 'object') {
    if ('detail' in body) {
      const detail = (body as { detail: unknown }).detail;
      if (typeof detail === 'string') candidates.push(detail);
      if (Array.isArray(detail)) {
        for (const item of detail) {
          if (item && typeof item === 'object' && 'msg' in item) {
            candidates.push(String((item as { msg: unknown }).msg));
          } else if (typeof item === 'string') {
            candidates.push(item);
          }
        }
      }
    }
    if ('errors' in body && Array.isArray((body as { errors: unknown }).errors)) {
      for (const item of (body as { errors: unknown[] }).errors) {
        if (item && typeof item === 'object' && 'message' in item) {
          candidates.push(String((item as { message: unknown }).message));
        } else if (typeof item === 'string') {
          candidates.push(item);
        }
      }
    }
  }
  const messages: string[] = [];
  for (const candidate of candidates) {
    const cleaned = candidate.replace(/^Value error,\s*/i, '').trim();
    if (cleaned && /[\u4e00-\u9fff]/.test(cleaned) && !messages.includes(cleaned)) {
      messages.push(cleaned);
    }
  }
  return messages;
}

export function friendlyDetailError(err: unknown): string {
  if (err instanceof ApiError) {
    const code = detailCode(err.body);
    if (err.status === 409 || code === 'project_stopped') return '项目已停止，不能再修改';
    if (code === 'confirm_required') return '请再次确认是否停止项目';
    if (err.status === 404) return '项目不存在';
    if (err.status === 401) return '登录已失效，请重新登录';
    if (err.status === 422) {
      const messages = readableMessages(err.body);
      return messages.length > 0 ? `输入有误：${messages.join('；')}` : '输入有误，请检查';
    }
    return '操作失败，请重试';
  }
  return '操作失败，请重试';
}

function isConfirmRequired(err: unknown): boolean {
  return err instanceof ApiError && err.status === 422 && detailCode(err.body) === 'confirm_required';
}

function displayText(value: string | null | undefined): string {
  return value && value.trim() !== '' ? value : '—';
}

function fieldDisplay(project: ProjectRow, field: ProjectFieldKey): string {
  if (field === 'status') return project.status;
  if (field === 'name') return displayText(project.name);
  if (field === 'owner') return displayText(project.owner);
  if (field === 'risk_note') return displayText(project.risk_note);
  return displayText(project[field]);
}

function fieldEditStartValue(project: ProjectRow, field: ProjectFieldKey): string {
  if (field === 'status') return project.status;
  if (field === 'name') return project.name;
  if (field === 'owner') return project.owner === '—' ? '' : project.owner;
  if (field === 'risk_note') return project.risk_note ?? '';
  return toDateInputValue(project[field]);
}

function nodeOwnerDisplay(node: ProjectNode): string {
  return displayText(node.owner_name);
}

function formatLogTime(raw: string): string {
  return raw ? raw.replace('T', ' ').slice(0, 19) : '—';
}

function isDateField(field: ProjectFieldKey): boolean {
  return field === 'plan_finish_date' || field === 'actual_finish_date' || field === 'next_follow_up';
}

export default function ProjectDetailPage({
  projectId,
  onBack,
}: {
  projectId: number;
  onBack: () => void;
}) {
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [editingField, setEditingField] = useState<ProjectFieldKey | null>(null);
  const [editValue, setEditValue] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [stopConfirmOpen, setStopConfirmOpen] = useState(false);

  const [nodeEditingNo, setNodeEditingNo] = useState<number | null>(null);
  const [nodeEditValue, setNodeEditValue] = useState('');
  const [nodeSaving, setNodeSaving] = useState<number | null>(null);
  const [nodeErrors, setNodeErrors] = useState<Record<number, string>>({});

  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setDetail(null);
    setEditingField(null);
    setEditValue('');
    setFieldError(null);
    setSaving(false);
    setStopConfirmOpen(false);
    setNodeEditingNo(null);
    setNodeEditValue('');
    setNodeSaving(null);
    setNodeErrors({});
    getProject(projectId)
      .then((data) => {
        if (cancelled) return;
        setDetail(data);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(friendlyDetailError(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, reloadTick]);

  useEffect(() => {
    if (!stopConfirmOpen) return;
    cancelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!saving) setStopConfirmOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [stopConfirmOpen, saving]);

  function startFieldEdit(field: ProjectFieldKey) {
    if (!detail || saving) return;
    setEditingField(field);
    setEditValue(fieldEditStartValue(detail.project, field));
    setFieldError(null);
  }

  function cancelFieldEdit() {
    if (saving) return;
    setEditingField(null);
    setEditValue('');
    setFieldError(null);
    setStopConfirmOpen(false);
  }

  async function submitField(field: ProjectFieldKey, raw: string, confirmStop: boolean) {
    if (!detail || saving) return;
    const built = buildProjectPatch(field, raw);
    if (built.error || !built.patch) {
      setFieldError(built.error ?? '输入有误，请检查');
      return;
    }
    setSaving(true);
    setFieldError(null);
    try {
      const updated = await patchProject(
        projectId,
        built.patch,
        confirmStop ? { confirm: true } : undefined,
      );
      setDetail(updated);
      setEditingField(null);
      setEditValue('');
      setStopConfirmOpen(false);
      setNodeEditingNo(null);
      setNodeEditValue('');
      setNodeErrors({});
    } catch (err: unknown) {
      if (isConfirmRequired(err)) {
        setFieldError(null);
        setStopConfirmOpen(true);
      } else {
        setStopConfirmOpen(false);
        setFieldError(friendlyDetailError(err));
      }
    } finally {
      setSaving(false);
    }
  }

  function handleSaveField() {
    if (!detail || saving || editingField === null) return;
    if (editingField === 'status' && needsStopConfirm(editValue)) {
      setFieldError(null);
      setStopConfirmOpen(true);
      return;
    }
    void submitField(editingField, editValue, false);
  }

  function handleConfirmStop() {
    if (saving) return;
    void submitField('status', editValue, true);
  }

  function cancelStopConfirm() {
    if (saving) return;
    setStopConfirmOpen(false);
  }

  function handleDialogKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab') return;
    const cancel = cancelRef.current;
    const confirm = confirmRef.current;
    if (!cancel || !confirm) return;
    if (event.shiftKey && document.activeElement === cancel) {
      event.preventDefault();
      confirm.focus();
    } else if (!event.shiftKey && document.activeElement === confirm) {
      event.preventDefault();
      cancel.focus();
    }
  }

  function startNodeEdit(node: ProjectNode) {
    if (nodeSaving !== null) return;
    setNodeEditingNo(node.node_no);
    setNodeEditValue(node.owner_name === '—' ? '' : node.owner_name);
    setNodeErrors((prev) => {
      if (!(node.node_no in prev)) return prev;
      const next = { ...prev };
      delete next[node.node_no];
      return next;
    });
  }

  function cancelNodeEdit(nodeNo: number) {
    if (nodeSaving === nodeNo) return;
    setNodeEditingNo(null);
    setNodeEditValue('');
    setNodeErrors((prev) => {
      if (!(nodeNo in prev)) return prev;
      const next = { ...prev };
      delete next[nodeNo];
      return next;
    });
  }

  async function saveNodeOwner(nodeNo: number) {
    if (nodeSaving !== null) return;
    setNodeSaving(nodeNo);
    setNodeErrors((prev) => ({ ...prev, [nodeNo]: '' }));
    try {
      const updated = await patchNodeOwner(projectId, nodeNo, normalizeOwnerInput(nodeEditValue));
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              nodes: prev.nodes.map((node) =>
                node.node_no === updated.node_no ? updated : node,
              ),
            }
          : prev,
      );
      setNodeEditingNo(null);
      setNodeEditValue('');
    } catch (err: unknown) {
      setNodeErrors((prev) => ({ ...prev, [nodeNo]: friendlyDetailError(err) }));
    } finally {
      setNodeSaving(null);
    }
  }

  if (loading) {
    return (
      <div className="project-detail">
        <div className="detail-topbar">
          <button type="button" className="detail-back" onClick={onBack}>
            返回
          </button>
        </div>
        <p className="detail-state">加载中…</p>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="project-detail">
        <div className="detail-topbar">
          <button type="button" className="detail-back" onClick={onBack}>
            返回
          </button>
        </div>
        <div className="detail-error" role="alert">
          <p className="detail-error-text">{loadError ?? '操作失败，请重试'}</p>
          <button
            type="button"
            className="primary-button"
            onClick={() => setReloadTick((tick) => tick + 1)}
          >
            重试
          </button>
        </div>
      </div>
    );
  }

  const { project, nodes, status_logs: statusLogs } = detail;
  const editableFields = editableProjectFields(project.status);
  const canEditNodes = editableFields.length > 0;
  const groups = groupNodesByPhase(nodes);

  return (
    <div className="project-detail">
      <div className="detail-topbar">
        <button type="button" className="detail-back" onClick={onBack}>
          返回
        </button>
        <div className="detail-identity">
          <span className="meta-item">
            <span className="meta-label">项目编号</span>
            <span className="readonly-value">{displayText(project.project_no)}</span>
          </span>
          <span className="meta-item">
            <span className="meta-label">型号</span>
            <span className="readonly-value">{displayText(project.model)}</span>
          </span>
        </div>
      </div>

      <section className="detail-section auto-metrics" aria-label="自动口径">
        <div className="metric">
          <span className="metric-label">当前阶段</span>
          <span className="metric-value">{project.current_stage}</span>
        </div>
        <div className="metric">
          <span className="metric-label">进度%</span>
          <span className="metric-value">
            {project.progress_pct === null ? '—' : `${project.progress_pct}%`}
          </span>
        </div>
        <div className="metric">
          <span className="metric-label">滞后节点数</span>
          <span className={project.lagging_nodes > 0 ? 'metric-value metric-alert' : 'metric-value'}>
            {project.lagging_nodes}
          </span>
        </div>
        {PHASES.map((phase) => {
          const progress = project.phase_progress[phase] ?? { completed: 0, applicable: 0 };
          return (
            <div className="metric" key={phase}>
              <span className="metric-label">{phase}</span>
              <span className="metric-value">
                {progress.completed}/{progress.applicable}
              </span>
            </div>
          );
        })}
      </section>

      <section className="detail-section field-grid" aria-label="项目字段">
        {PROJECT_FIELDS.map(({ key, label }) => {
          const editable = editableFields.includes(key);
          const isEditing = editingField === key;
          const display = fieldDisplay(project, key);
          return (
            <div className="field-item" key={key}>
              <span className="field-label">{label}</span>
              {isEditing ? (
                <div className="field-editor">
                  <div className="field-control-row">
                    {key === 'status' ? (
                      <select
                        className="field-input"
                        aria-label={label}
                        value={editValue}
                        disabled={saving}
                        autoFocus
                        onChange={(event) => setEditValue(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            handleSaveField();
                          } else if (event.key === 'Escape') {
                            event.preventDefault();
                            cancelFieldEdit();
                          }
                        }}
                      >
                        {PROJECT_STATUSES.map((status) => (
                          <option key={status} value={status}>
                            {status}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        className="field-input"
                        type={isDateField(key) ? 'date' : 'text'}
                        aria-label={label}
                        value={editValue}
                        disabled={saving}
                        autoFocus
                        onChange={(event) => setEditValue(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            handleSaveField();
                          } else if (event.key === 'Escape') {
                            event.preventDefault();
                            cancelFieldEdit();
                          }
                        }}
                      />
                    )}
                    <button
                      type="button"
                      className="primary-button"
                      onClick={handleSaveField}
                      disabled={saving}
                    >
                      {saving ? '保存中…' : '保存'}
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={cancelFieldEdit}
                      disabled={saving}
                    >
                      取消
                    </button>
                  </div>
                  {fieldError && (
                    <span className="field-error" role="alert">
                      {fieldError}
                    </span>
                  )}
                </div>
              ) : editable ? (
                <button
                  type="button"
                  className="editable-value"
                  title={display}
                  disabled={saving}
                  onClick={() => startFieldEdit(key)}
                >
                  <span className="value-text">{display}</span>
                </button>
              ) : (
                <span className="readonly-value" title={display}>
                  {display}
                </span>
              )}
            </div>
          );
        })}
      </section>

      <section className="detail-section">
        <h2 className="section-title">节点明细</h2>
        {groups.map((group) => (
          <div className="node-group" key={group.phase}>
            <h3 className="node-group-title">{group.phase}</h3>
            <div className="table-scroll">
              <table className="node-table">
                <thead>
                  <tr>
                    <th>序号</th>
                    <th>节点名称</th>
                    <th>节点负责人</th>
                    <th>状态</th>
                    <th>计划完成日</th>
                    <th>实际完成日</th>
                  </tr>
                </thead>
                <tbody>
                  {group.nodes.map((node) => {
                    const isEditingNode = nodeEditingNo === node.node_no;
                    const ownerDisplay = nodeOwnerDisplay(node);
                    const nodeError = nodeErrors[node.node_no];
                    return (
                      <tr key={node.node_no}>
                        <td className="col-no">{node.node_no}</td>
                        <td className="col-name" title={node.name}>
                          <span className="cell-text">{node.name}</span>
                        </td>
                        <td className="col-owner">
                          {isEditingNode ? (
                            <div className="node-owner-editor">
                              <input
                                className="inline-input"
                                type="text"
                                aria-label={`节点 ${node.node_no} 节点负责人`}
                                value={nodeEditValue}
                                maxLength={64}
                                disabled={nodeSaving === node.node_no}
                                autoFocus
                                onChange={(event) => setNodeEditValue(event.target.value)}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter') {
                                    event.preventDefault();
                                    void saveNodeOwner(node.node_no);
                                  } else if (event.key === 'Escape') {
                                    event.preventDefault();
                                    cancelNodeEdit(node.node_no);
                                  }
                                }}
                              />
                              <div className="inline-actions">
                                <button
                                  type="button"
                                  className="primary-button small"
                                  onClick={() => void saveNodeOwner(node.node_no)}
                                  disabled={nodeSaving === node.node_no}
                                >
                                  {nodeSaving === node.node_no ? '保存中…' : '保存'}
                                </button>
                                <button
                                  type="button"
                                  className="secondary-button small"
                                  onClick={() => cancelNodeEdit(node.node_no)}
                                  disabled={nodeSaving === node.node_no}
                                >
                                  取消
                                </button>
                              </div>
                              {nodeError && (
                                <span className="node-error" role="alert">
                                  {nodeError}
                                </span>
                              )}
                            </div>
                          ) : canEditNodes ? (
                            <button
                              type="button"
                              className="editable-value node-owner-button"
                              title={ownerDisplay}
                              disabled={nodeSaving !== null}
                              onClick={() => startNodeEdit(node)}
                            >
                              <span className="cell-text">{ownerDisplay}</span>
                            </button>
                          ) : (
                            <span className="readonly-value cell-text" title={ownerDisplay}>
                              {ownerDisplay}
                            </span>
                          )}
                        </td>
                        <td className="col-status">
                          <span className="cell-text">{node.status}</span>
                        </td>
                        <td className="col-date">
                          <span className="cell-text">{displayText(node.plan_date)}</span>
                        </td>
                        <td className="col-date">
                          <span className="cell-text">{displayText(node.actual_date)}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </section>

      <section className="detail-section">
        <h2 className="section-title">状态变更记录</h2>
        {statusLogs.length === 0 ? (
          <p className="empty-log">暂无记录</p>
        ) : (
          <ul className="status-logs">
            {statusLogs.map((log) => (
              <li key={log.id} className="status-log">
                <span className="log-time">{formatLogTime(log.created_at)}</span>
                <span className="log-change">
                  {log.old_status} → {log.new_status}
                </span>
                <span className="log-operator">{log.operator}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {stopConfirmOpen && (
        <div
          className="modal-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) cancelStopConfirm();
          }}
        >
          <div
            className="modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="stop-confirm-title"
            onKeyDown={handleDialogKeyDown}
          >
            <h2 id="stop-confirm-title" className="modal-title">
              确认将项目状态改为「停止」？停止后不能再修改。
            </h2>
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-button"
                ref={cancelRef}
                onClick={cancelStopConfirm}
                disabled={saving}
              >
                取消
              </button>
              <button
                type="button"
                className="danger-button"
                ref={confirmRef}
                onClick={handleConfirmStop}
                disabled={saving}
              >
                {saving ? '保存中…' : '确认停止'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
