import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { ApiError, importProjects } from '../api/client';
import type { ImportErrorItem, ImportResult } from '../api/types';
import './ImportPage.css';

export type ImportSummary = {
  inserted: number;
  updated: number;
  skipped: number;
  errorRows: number;
  message: string;
};

export type ImportErrorResponse = {
  result: ImportResult | null;
  message: string;
};

export function isXlsxFile(fileName: string): boolean {
  const trimmed = fileName.trim().toLowerCase();
  return trimmed.length > 5 && trimmed.endsWith('.xlsx');
}

export function errorRowLabel(row: number | null): string {
  return row === null ? '文件' : `第 ${row} 行`;
}

export function summarizeImport(result: ImportResult): ImportSummary {
  const errorRows = result.error_rows;
  return {
    inserted: result.inserted,
    updated: result.updated,
    skipped: result.skipped,
    errorRows,
    message: errorRows > 0 ? `导入完成，有 ${errorRows} 行错误` : '导入完成',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseImportResult(body: unknown): ImportResult | null {
  if (!isRecord(body) || !Array.isArray(body.errors)) return null;
  const errors: ImportErrorItem[] = [];
  for (const item of body.errors) {
    if (!isRecord(item) || typeof item.message !== 'string') continue;
    errors.push({
      row: typeof item.row === 'number' ? item.row : null,
      column: typeof item.column === 'string' ? item.column : null,
      field: typeof item.field === 'string' ? item.field : null,
      message: item.message,
    });
  }
  const count = (key: keyof ImportResult): number =>
    typeof body[key] === 'number' ? (body[key] as number) : 0;
  return {
    inserted: count('inserted'),
    updated: count('updated'),
    skipped: count('skipped'),
    error_rows: count('error_rows'),
    errors,
  };
}

export function errorsFromApiError(err: unknown): ImportErrorResponse {
  if (err instanceof ApiError) {
    if (err.status === 422) {
      return {
        result: parseImportResult(err.body),
        message: '导入失败，未写入任何数据',
      };
    }
    if (err.status === 401) {
      return { result: null, message: '登录已失效，请重新登录' };
    }
  }
  return { result: null, message: '导入失败，请重试' };
}

export type ImportView =
  | { kind: 'idle' }
  | { kind: 'submitting'; fileName: string }
  | { kind: 'success'; result: ImportResult }
  | { kind: 'failure'; message: string; result: ImportResult | null };

function ErrorTable({ errors }: { errors: ImportErrorItem[] }) {
  if (errors.length === 0) return null;
  return (
    <div className="imp-err-block">
      <h3 className="imp-err-title">错误行明细</h3>
      <table className="mini-table" aria-label="错误行明细">
        <colgroup>
          <col style={{ width: 96 }} />
          <col style={{ width: 72 }} />
          <col />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Excel 行号</th>
            <th scope="col">列</th>
            <th scope="col">问题</th>
          </tr>
        </thead>
        <tbody>
          {errors.map((error, index) => (
            <tr key={`${error.row ?? 'file'}-${error.column ?? ''}-${error.field ?? ''}-${index}`}>
              <td className="c-num">{errorRowLabel(error.row)}</td>
              <td className="c-num">{error.column ?? '—'}</td>
              <td title={error.message}>{error.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Stats({ result }: { result: ImportResult }) {
  const summary = summarizeImport(result);
  const items: { k: string; v: number; err?: boolean }[] = [
    { k: '新增', v: summary.inserted },
    { k: '更新', v: summary.updated },
    { k: '跳过', v: summary.skipped },
    { k: '错误行数', v: summary.errorRows, err: summary.errorRows > 0 },
  ];
  return (
    <div className="imp-stats">
      {items.map((item) => (
        <div className={item.err ? 'imp-stat has-err' : 'imp-stat'} key={item.k}>
          <div className="k">{item.k}</div>
          <div className="v">{item.v}</div>
        </div>
      ))}
    </div>
  );
}

export async function runImportFile(
  file: File,
  handlers: {
    isMounted: () => boolean;
    setView: (view: ImportView) => void;
    onImported?: () => void;
  },
): Promise<void> {
  handlers.setView({ kind: 'submitting', fileName: file.name });
  try {
    const result = await importProjects(file);
    if (!handlers.isMounted()) return;
    handlers.setView({ kind: 'success', result });
    handlers.onImported?.();
  } catch (error) {
    if (!handlers.isMounted()) return;
    const parsed = errorsFromApiError(error);
    handlers.setView({ kind: 'failure', message: parsed.message, result: parsed.result });
  }
}

export default function ImportPage({
  onClose,
  onImported,
}: {
  onClose?: () => void;
  onImported?: () => void;
}) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [view, setView] = useState<ImportView>({ kind: 'idle' });
  const mountedRef = useRef(true);
  const closeRef = useRef<HTMLButtonElement>(null);

  const submitting = view.kind === 'submitting';

  useEffect(() => {
    mountedRef.current = true;
    closeRef.current?.focus();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  function runImport(file: File) {
    return runImportFile(file, {
      isMounted: () => mountedRef.current,
      setView,
      onImported,
    });
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const next = input.files?.[0] ?? null;
    input.value = '';
    if (submitting) return;
    if (!next) {
      setFileName(null);
      return;
    }
    if (!isXlsxFile(next.name)) {
      setFileName(null);
      setFileError('请选择 .xlsx 文件');
      setView({ kind: 'idle' });
      return;
    }
    setFileError(null);
    setFileName(next.name);
    void runImport(next);
  }

  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="imp-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div className="dialog">
        <div className="dlg-hd">
          <h2 id="imp-title">导入项目总览</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭导入弹窗"
            ref={closeRef}
            onClick={() => onClose?.()}
          >
            ×
          </button>
        </div>
        <div className="dlg-bd">
          <div className="imp-upload">
            <input
              id="imp-file"
              className="sr-only"
              type="file"
              accept=".xlsx"
              aria-label="选择 .xlsx 文件"
              onChange={handleFileChange}
              disabled={submitting}
            />
            <label htmlFor="imp-file" className="btn btn-primary">
              选择 .xlsx 文件
            </label>
            <span className="imp-filename" title={fileName ?? undefined}>
              {fileName ?? '未选择文件'}
            </span>
          </div>
          {fileError && (
            <p className="imp-banner err" role="alert">
              {fileError}
            </p>
          )}
          {submitting && (
            <div className="imp-progress" role="status">
              校验并导入中…
            </div>
          )}
          {view.kind === 'success' && (
            <section className="imp-result" aria-live="polite">
              <div className="imp-banner ok" role="status">
                {summarizeImport(view.result).message}
              </div>
              <Stats result={view.result} />
              <ErrorTable errors={view.result.errors} />
            </section>
          )}
          {view.kind === 'failure' && (
            <section className="imp-result">
              <div className="imp-banner err" role="alert">
                {view.message}
              </div>
              {view.result && <Stats result={view.result} />}
              {view.result && <ErrorTable errors={view.result.errors} />}
            </section>
          )}
        </div>
        <div className="dlg-ft">
          <button type="button" className="btn" onClick={() => onClose?.()}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
