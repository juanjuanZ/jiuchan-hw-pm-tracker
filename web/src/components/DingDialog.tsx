import { useEffect, useRef, useState } from 'react';
import { apiErrorMessage, errorDetail, sendDing } from '../api/client';
import type { DingPreviewItem, DingSendResult } from '../api/types';
import Field from './Field';
import './DingDialog.css';

export const DING_EMPTY_MSG = '消息内容不能为空';
export const DING_MAX_LEN = 200;

export type DingDialogProps =
  | {
      mode: 'single';
      item: DingPreviewItem;
      onClose: () => void;
      onSent: (message: string) => void;
    }
  | {
      mode: 'batch';
      items: DingPreviewItem[];
      onClose: () => void;
      onDone?: () => void;
    };

function clipCodePoints(text: string): string {
  const chars = Array.from(text);
  return chars.length > DING_MAX_LEN ? chars.slice(0, DING_MAX_LEN).join('') : text;
}

function codePointLength(text: string): number {
  return Array.from(text).length;
}

export function dingKey(item: Pick<DingPreviewItem, 'project_id' | 'node_no'>): string {
  return `${item.project_id}:${item.node_no}`;
}

export function cooldownTip(minutes: number): string {
  return `该节点刚叮过，约 ${minutes} 分钟后再试`;
}

export function dingErrorMessage(error: unknown, fallback = '发送失败，请重试'): string {
  const detail = errorDetail(error);
  if (detail && /[一-鿿]/.test(detail)) return detail;
  return apiErrorMessage(error, fallback);
}

export function summarizeBatch(
  items: DingPreviewItem[],
  results: DingSendResult[],
): { sent: number; inApp: number; skipped: number; failed: number } {
  const sent = results.filter((r) => r.outcome === 'sent').length;
  const inApp = results.filter((r) => r.outcome === 'in_app_only').length;
  const failed = results.filter((r) => r.outcome === 'failed').length;
  const skippedLocal = items.filter((it) => it.cooldown_minutes > 0).length;
  const skippedBackend = results.filter((r) =>
    ['cooldown', 'limit', 'blocked'].includes(r.outcome),
  ).length;
  return { sent, inApp, skipped: skippedLocal + skippedBackend, failed };
}

export default function DingDialog(props: DingDialogProps) {
  const [text, setText] = useState(
    props.mode === 'single' ? props.item.default_message : '',
  );
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    props.mode === 'batch'
      ? Object.fromEntries(props.items.map((it) => [dingKey(it), it.default_message]))
      : {},
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<DingSendResult[] | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const { onClose } = props;

  useEffect(() => {
    if (props.mode === 'single') areaRef.current?.focus?.();
  }, [props.mode]);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || busy) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  async function submitSingle() {
    if (busy || props.mode !== 'single') return;
    if (!text.trim()) {
      setError(DING_EMPTY_MSG);
      return;
    }
    setError('');
    setBusy(true);
    try {
      const res = await sendDing([
        { project_id: props.item.project_id, node_no: props.item.node_no, message: text },
      ]);
      setBusy(false);
      props.onSent(res.results[0]?.message ?? '');
    } catch (err) {
      setBusy(false);
      setError(dingErrorMessage(err));
    }
  }

  async function submitBatch() {
    if (busy || props.mode !== 'batch') return;
    const sendable = props.items.filter(
      (it) => it.cooldown_minutes <= 0 && it.allowed && it.deliverable !== 'blocked',
    );
    if (sendable.length === 0) return;
    if (sendable.some((it) => !(texts[dingKey(it)] ?? '').trim())) {
      setError(DING_EMPTY_MSG);
      return;
    }
    setError('');
    setBusy(true);
    try {
      const res = await sendDing(
        sendable.map((it) => ({
          project_id: it.project_id,
          node_no: it.node_no,
          message: texts[dingKey(it)] ?? '',
        })),
      );
      setResults(res.results);
      setBusy(false);
      props.onDone?.();
    } catch (err) {
      setBusy(false);
      setError(dingErrorMessage(err));
    }
  }

  const batchItems = props.mode === 'batch' ? props.items : [];
  const skipped = batchItems.filter((it) => it.cooldown_minutes > 0);
  const sendable = batchItems.filter(
    (it) => it.cooldown_minutes <= 0 && it.allowed && it.deliverable !== 'blocked',
  );

  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-label={props.mode === 'single' ? '叮一下' : '批量叮一下'}
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="dialog ding-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="dlg-hd">
          <h2>{props.mode === 'single' ? '叮一下' : '批量叮一下'}</h2>
        </div>
        {props.mode === 'single' ? (
          <>
            <div className="dlg-bd">
              <p className="ding-meta">
                {props.item.node_name}（{props.item.project_name} · 节点#
                {props.item.node_no}）
              </p>
              <p className="ding-meta-sub">
                收件人：{props.item.recipient?.display ?? '—'}
              </p>
              <Field label="消息内容" htmlFor="ding-single-message" error={error}>
                <textarea
                  ref={areaRef}
                  id="ding-single-message"
                  rows={4}
                  value={text}
                  disabled={busy}
                  onChange={(event) => {
                    setText(clipCodePoints(event.target.value));
                    if (error) setError('');
                  }}
                />
              </Field>
              <div className="ding-count" aria-live="polite">
                {codePointLength(text)}/{DING_MAX_LEN}
              </div>
            </div>
            <div className="dlg-ft">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  if (!busy) onClose();
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void submitSingle()}
              >
                发送
              </button>
            </div>
          </>
        ) : results !== null ? (
          <>
            <div className="dlg-bd">
              <div className="ding-summary" role="status">
                <p className="ding-summary-line">
                  成功 {summarizeBatch(props.items, results).sent} 条（钉钉＋站内）、
                  站内降级 {summarizeBatch(props.items, results).inApp} 条、跳过{' '}
                  {summarizeBatch(props.items, results).skipped} 条（冷却）、失败{' '}
                  {summarizeBatch(props.items, results).failed} 条（原因）
                </p>
                {results.map((result, index) => {
                  const item = props.items.find(
                    (it) =>
                      it.project_id === result.project_id &&
                      it.node_no === result.node_no,
                  );
                  return (
                    <div
                      className="ding-result-line"
                      key={`${result.project_id}-${result.node_no}-${index}`}
                    >
                      {item?.node_name ?? `节点#${result.node_no}`}：{result.message}
                    </div>
                  );
                })}
                {skipped.map((it) => (
                  <div className="ding-result-line" key={`skip-${dingKey(it)}`}>
                    {it.node_name}：已提醒过（约 {it.cooldown_minutes} 分钟后可再叮）
                  </div>
                ))}
              </div>
            </div>
            <div className="dlg-ft">
              <button type="button" className="btn btn-primary" onClick={onClose}>
                关闭
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="dlg-bd">
              <div className="ding-list">
                {props.items.map((it) => {
                  const key = dingKey(it);
                  const isSkipped = it.cooldown_minutes > 0;
                  const inputId = `ding-msg-${key.replace(':', '-')}`;
                  return (
                    <div
                      className={`ding-row${isSkipped ? ' is-cool' : ''}`}
                      key={key}
                      data-ding-key={key}
                    >
                      <div className="ding-row-head">
                        <span className="ding-row-title">
                          {it.node_name}（{it.project_name}）
                        </span>
                        <span className="ding-state">{it.state_label}</span>
                      </div>
                      <div className="ding-row-meta">
                        负责人：{it.recipient?.display ?? '—'}
                      </div>
                      {isSkipped ? (
                        <div className="ding-row-meta">
                          已提醒过（约 {it.cooldown_minutes} 分钟后可再叮）
                        </div>
                      ) : (
                        <div className="field">
                          <label className="field-label" htmlFor={inputId}>
                            消息内容
                          </label>
                          <textarea
                            id={inputId}
                            rows={2}
                            value={texts[key] ?? ''}
                            disabled={busy}
                            aria-label={`消息内容 ${it.node_name}`}
                            onChange={(event) => {
                              const next = clipCodePoints(event.target.value);
                              setTexts((prev) => ({ ...prev, [key]: next }));
                              if (error) setError('');
                            }}
                          />
                          <div className="ding-count" aria-live="polite">
                            {codePointLength(texts[key] ?? '')}/{DING_MAX_LEN}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {error && (
                <p className="ding-err" role="alert">
                  {error}
                </p>
              )}
            </div>
            <div className="dlg-ft">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  if (!busy) onClose();
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || sendable.length === 0}
                onClick={() => void submitBatch()}
              >
                发送 {sendable.length} 条
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
