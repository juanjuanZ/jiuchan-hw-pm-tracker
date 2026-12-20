import { ApiError, exportReport } from '../api/client';
import type { ExportFormat, ProjectFilters } from '../api/types';
import './ReportPage.css';

function localDateStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

export function reportDateLabel(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `截至 ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function reportCountText(shown: number, active: boolean): string {
  return active ? `当前筛选 · ${shown} 行` : `全部项目 · ${shown} 行`;
}

export function exportFilename(
  format: ExportFormat,
  filename: string | null,
  now: Date = new Date(),
): string {
  const trimmed = filename?.trim();
  if (trimmed) return trimmed;
  return `项目跟踪-${localDateStamp(now)}.${format}`;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function friendlyError(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status === 401) return '登录已失效，请重新登录';
  return fallback;
}

export type ExportNotice = { kind: 'success' | 'error'; text: string };

export async function runReportExport(
  format: ExportFormat,
  filters: ProjectFilters,
  exportFn: typeof exportReport = exportReport,
  download: typeof triggerBlobDownload = triggerBlobDownload,
  now: Date = new Date(),
): Promise<ExportNotice> {
  try {
    const result = await exportFn(format, filters);
    download(result.blob, exportFilename(format, result.filename, now));
    return { kind: 'success', text: '已导出，请在下载目录查看' };
  } catch (err) {
    return { kind: 'error', text: friendlyError(err, '导出失败，请重试') };
  }
}

export function exportMenuNavigation(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === 'ArrowDown') return (index + 1) % count;
  if (key === 'ArrowUp') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

export function nextExportMenuOpen(open: boolean, key: string): boolean {
  if (key === 'ArrowDown' || key === 'ArrowUp') return true;
  if (key === 'Escape') return false;
  return open;
}

export function ReportEmptyState({ onClear }: { onClear: () => void }) {
  return (
    <div id="report-empty" className="state-box">
      <p className="state-title">当前筛选下没有项目</p>
      <button type="button" className="linkbtn" onClick={onClear}>
        清空筛选
      </button>
    </div>
  );
}
