import { useState, type ChangeEvent, type FormEvent } from 'react';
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

type ImportView =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'success'; result: ImportResult }
  | { kind: 'failure'; message: string; result: ImportResult | null };

function ErrorTable({ errors }: { errors: ImportErrorItem[] }) {
  if (errors.length === 0) return null;
  return (
    <div className="import-errors">
      <table className="import-errors-table">
        <thead>
          <tr>
            <th scope="col">行号</th>
            <th scope="col">列</th>
            <th scope="col">原因</th>
          </tr>
        </thead>
        <tbody>
          {errors.map((error, index) => (
            <tr key={`${error.row ?? 'file'}-${error.column ?? ''}-${error.field ?? ''}-${index}`}>
              <td className="import-error-row">{errorRowLabel(error.row)}</td>
              <td className="import-error-col">{error.column ?? '—'}</td>
              <td className="import-error-message" title={error.message}>
                {error.message}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [view, setView] = useState<ImportView>({ kind: 'idle' });

  const submitting = view.kind === 'submitting';

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const next = input.files?.[0] ?? null;
    input.value = '';
    setView({ kind: 'idle' });
    if (!next) {
      setFile(null);
      setFileError(null);
      return;
    }
    if (!isXlsxFile(next.name)) {
      setFile(null);
      setFileError('请选择 .xlsx 文件');
      return;
    }
    setFile(next);
    setFileError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || submitting) return;
    setView({ kind: 'submitting' });
    try {
      const result = await importProjects(file);
      setView({ kind: 'success', result });
    } catch (error) {
      const parsed = errorsFromApiError(error);
      setView({ kind: 'failure', message: parsed.message, result: parsed.result });
    }
  }

  const summary = view.kind === 'success' ? summarizeImport(view.result) : null;

  return (
    <div className="import-page">
      <form className="import-panel" onSubmit={handleSubmit} noValidate>
        <h1 className="import-title">导入项目总览</h1>
        <div className="import-upload">
          <label className={`import-pick${submitting ? ' is-disabled' : ''}`}>
            <input
              className="import-pick-input"
              type="file"
              accept=".xlsx"
              onChange={handleFileChange}
              disabled={submitting}
            />
            <span>{file ? '重新选择文件' : '选择 .xlsx 文件'}</span>
          </label>
          {file && (
            <span className="import-file-name" title={file.name}>
              {file.name}
            </span>
          )}
        </div>
        {fileError && (
          <p className="import-file-error" role="alert">
            {fileError}
          </p>
        )}
        <button
          className="import-submit"
          type="submit"
          disabled={!file || submitting}
          aria-busy={submitting || undefined}
        >
          {submitting ? '导入中…' : '开始导入'}
        </button>
        {view.kind === 'success' && summary && (
          <section className="import-result import-result-success" aria-live="polite">
            <h2 className="import-result-headline">{summary.message}</h2>
            <dl className="import-stats">
              <div className="import-stat">
                <dt>新增</dt>
                <dd>{summary.inserted}</dd>
              </div>
              <div className="import-stat">
                <dt>更新</dt>
                <dd>{summary.updated}</dd>
              </div>
              <div className="import-stat">
                <dt>跳过</dt>
                <dd>{summary.skipped}</dd>
              </div>
              <div className={`import-stat${summary.errorRows > 0 ? ' import-stat-danger' : ''}`}>
                <dt>错误行数</dt>
                <dd>{summary.errorRows}</dd>
              </div>
            </dl>
            <ErrorTable errors={view.result.errors} />
          </section>
        )}
        {view.kind === 'failure' && (
          <section className="import-result import-result-error" role="alert">
            <h2 className="import-result-headline">{view.message}</h2>
            {view.result && <ErrorTable errors={view.result.errors} />}
          </section>
        )}
      </form>
    </div>
  );
}
