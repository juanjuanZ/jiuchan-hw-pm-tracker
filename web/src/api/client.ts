import type {
  ApiErrorBody,
  AuthUser,
  ChangePasswordRequest,
  DeleteResult,
  ExportFormat,
  ExportResult,
  Health,
  HomeOverview,
  ImportResult,
  LoginRequest,
  LogoutResponse,
  NodePatch,
  ProjectCreate,
  ProjectDetail,
  ProjectFilters,
  ProjectNode,
  ProjectPatch,
  ProjectRow,
  ReportSummary,
} from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly body: ApiErrorBody;

  constructor(status: number, body: ApiErrorBody) {
    super(formatError(status, body));
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

function formatError(status: number, body: ApiErrorBody): string {
  if (typeof body === 'string' && body) return body;
  if (body && typeof body === 'object') {
    if ('detail' in body) {
      const detail = (body as { detail: unknown }).detail;
      if (typeof detail === 'string') return detail;
      if (Array.isArray(detail)) {
        const messages = detail
          .map((item) =>
            item && typeof item === 'object' && 'msg' in item
              ? String((item as { msg: unknown }).msg)
              : String(item),
          )
          .filter(Boolean);
        if (messages.length > 0) return messages.join('; ');
      }
    }
    if ('errors' in body && Array.isArray((body as { errors: unknown }).errors)) {
      const messages = (body as { errors: unknown[] }).errors
        .map((item) =>
          item && typeof item === 'object' && 'message' in item
            ? String((item as { message: unknown }).message)
            : String(item),
        )
        .filter(Boolean);
      if (messages.length > 0) return messages.join('; ');
    }
  }
  return `HTTP ${status}`;
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  const response = await fetch(`${base}${path}`, { credentials: 'same-origin', ...init });
  if (!response.ok) {
    throw new ApiError(response.status, (await readBody(response)) as ApiErrorBody);
  }
  return response;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await send(path, init);
  return (await readBody(response)) as T;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function appendFilters(params: URLSearchParams, filters: ProjectFilters): void {
  for (const key of ['filter', 'stage', 'status'] as const) {
    const value = filters[key];
    if (value) params.set(key, value);
  }
}

function queryString(filters: ProjectFilters): string {
  const params = new URLSearchParams();
  appendFilters(params, filters);
  const query = params.toString();
  return query ? `?${query}` : '';
}

function parseFilename(header: string | null): string | null {
  if (!header) return null;
  const match = /filename="([^"]+)"/i.exec(header) ?? /filename=([^;]+)/i.exec(header);
  return match ? match[1].trim() : null;
}

export function getHealth(): Promise<Health> {
  return request<Health>('/api/health');
}

export function login(body: LoginRequest): Promise<AuthUser> {
  return request<AuthUser>('/api/auth/login', jsonInit('POST', body));
}

export function logout(): Promise<LogoutResponse> {
  return request<LogoutResponse>('/api/auth/logout', { method: 'POST' });
}

export function changePassword(body: ChangePasswordRequest): Promise<AuthUser> {
  return request<AuthUser>('/api/auth/change-password', jsonInit('POST', body));
}

export function me(): Promise<AuthUser> {
  return request<AuthUser>('/api/auth/me');
}

export function completeOnboarding(): Promise<{ onboarding_completed: boolean }> {
  return request<{ onboarding_completed: boolean }>('/api/auth/onboarding/complete', {
    method: 'POST',
  });
}

export function importProjects(file: File): Promise<ImportResult> {
  const form = new FormData();
  form.append('file', file);
  return request<ImportResult>('/api/import', { method: 'POST', body: form });
}

export function listProjects(filters: ProjectFilters = {}): Promise<{ items: ProjectRow[] }> {
  return request<{ items: ProjectRow[] }>(`/api/projects${queryString(filters)}`);
}

export function createProject(body: ProjectCreate): Promise<ProjectDetail> {
  return request<ProjectDetail>('/api/projects', jsonInit('POST', body));
}

export function deleteProject(id: number): Promise<DeleteResult> {
  return request<DeleteResult>(`/api/projects/${id}`, { method: 'DELETE' });
}

export function batchDeleteProjects(ids: number[]): Promise<DeleteResult> {
  return request<DeleteResult>('/api/projects/batch-delete', jsonInit('POST', { ids }));
}

export function getProject(id: number): Promise<ProjectDetail> {
  return request<ProjectDetail>(`/api/projects/${id}`);
}

export function patchProject(
  id: number,
  body: ProjectPatch,
  options: { confirm?: boolean } = {},
): Promise<ProjectDetail> {
  const query = options.confirm === true ? '?confirm=true' : '';
  return request<ProjectDetail>(`/api/projects/${id}${query}`, jsonInit('PATCH', body));
}

export function patchNode(
  projectId: number,
  nodeNo: number,
  patch: NodePatch,
): Promise<ProjectNode> {
  return request<ProjectNode>(
    `/api/projects/${projectId}/nodes/${nodeNo}`,
    jsonInit('PATCH', patch),
  );
}

export function getHomeOverview(): Promise<HomeOverview> {
  return request<HomeOverview>('/api/home/overview');
}

export function getReportSummary(filters: ProjectFilters = {}): Promise<ReportSummary> {
  return request<ReportSummary>(`/api/report/summary${queryString(filters)}`);
}

export async function exportReport(
  format: ExportFormat,
  filters: ProjectFilters = {},
): Promise<ExportResult> {
  const params = new URLSearchParams({ format });
  appendFilters(params, filters);
  const response = await send(`/api/report/export?${params.toString()}`);
  return {
    blob: await response.blob(),
    filename: parseFilename(response.headers.get('content-disposition')),
  };
}
