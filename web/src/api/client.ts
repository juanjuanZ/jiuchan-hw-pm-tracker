import type {
  Account,
  AccountCreate,
  AccountPatch,
  ApiErrorBody,
  AuthUser,
  ChangePasswordRequest,
  DeleteResult,
  DingItemInput,
  DingPreviewResponse,
  DingSendItemInput,
  DingSendResponse,
  ExportFormat,
  ExportResult,
  Health,
  HeatmapDay,
  HomeOverview,
  ImportResult,
  LoginRequest,
  LogoutResponse,
  NodeAttachment,
  NodePatch,
  OperationLogExportPayload,
  OperationLogListResponse,
  OperationLogOperatorsResponse,
  OverdueHistoryResponse,
  ProjectCreate,
  ProjectDetail,
  ProjectFilters,
  ProjectNode,
  ProjectPatch,
  ProjectRow,
  ReminderFilter,
  ReminderListResponse,
  ReminderReadAllResponse,
  ReminderReadResponse,
  ReminderSettings,
  ReminderSettingsPatch,
  ReminderUnreadCount,
  ReportSummary,
  DeleteTodoResponse,
  Staff,
  StaffCreate,
  StaffFilters,
  StaffImportPreview,
  StaffImportResult,
  StaffListResponse,
  StaffOptionsResponse,
  StaffPatch,
  TodoCreatePayload,
  TodoPatchPayload,
  TodoResponse,
  WorkbenchFollowResponse,
  WorkbenchFollowsResponse,
  WorkbenchOverview,
} from './types';

export const DETAIL_MESSAGES: Record<string, string> = {
  invalid_credentials: '用户名或口令错误',
  account_disabled: '账号已停用，请联系管理员',
  admin_required: '无权限执行此操作',
  forbidden: '无权限修改',
  forbidden_fields: '当前账号不能修改这些字段',
  project_stopped: '项目已终止，不能再修改',
  cannot_disable_self: '不能停用自己',
  cannot_demote_self: '不能把自己降级为成员',
  last_admin_required: '至少保留一名启用的管理员',
  cannot_reset_self: '修改自己的口令请用修改密码',
  username_exists: '用户名已存在',
  owner_account_not_found: '所选账号不存在',
  todo_not_found: '待办不存在',
  project_not_found: '项目不存在',
  node_not_found: '节点不存在',
  attachment_not_found: '附件不存在',
  attachment_file_missing: '附件文件不存在',
  follow_not_found: '未关注该项目',
  staff_not_found: '人员不存在',
  staff_already_has_account: '该人员已开通账号，请使用「查看账号」',
  account_linked_other: '该账号已关联其他人员，请另选账号',
};

export function errorDetail(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const body = error.body;
  if (body && typeof body === 'object' && 'detail' in body) {
    const detail = (body as { detail: unknown }).detail;
    if (typeof detail === 'string') return detail;
  }
  return null;
}

export function apiErrorMessage(error: unknown, fallback: string): string {
  const code = errorDetail(error);
  if (code && DETAIL_MESSAGES[code]) return DETAIL_MESSAGES[code];
  return fallback;
}

export function attachmentErrorMessage(err: unknown): string {
  const mapped = apiErrorMessage(err, '');
  if (mapped) return mapped;
  const detail = errorDetail(err);
  if (detail && /[一-鿿]/.test(detail)) return detail;
  return '操作失败，请重试';
}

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

export function listAccounts(): Promise<{ items: Account[] }> {
  return request<{ items: Account[] }>('/api/accounts');
}

export function createAccount(
  body: AccountCreate,
): Promise<{ account: Account; initial_password: string }> {
  return request<{ account: Account; initial_password: string }>(
    '/api/accounts',
    jsonInit('POST', body),
  );
}

export function updateAccount(
  id: number,
  body: AccountPatch,
): Promise<{ account: Account }> {
  return request<{ account: Account }>(`/api/accounts/${id}`, jsonInit('PATCH', body));
}

export function resetAccountPassword(
  id: number,
): Promise<{ account: Account; initial_password: string }> {
  return request<{ account: Account; initial_password: string }>(
    `/api/accounts/${id}/reset-password`,
    { method: 'POST' },
  );
}

function staffQueryString(filters: StaffFilters): string {
  const params = new URLSearchParams();
  const q = filters.q?.trim();
  if (q) params.set('q', q);
  if (filters.department) params.set('department', filters.department);
  if (filters.job_role) params.set('job_role', filters.job_role);
  if (filters.status) params.set('status', filters.status);
  params.set('page', String(filters.page ?? 1));
  params.set('page_size', String(filters.page_size ?? 20));
  return params.toString();
}

export function listStaff(filters: StaffFilters = {}): Promise<StaffListResponse> {
  return request<StaffListResponse>(`/api/staff?${staffQueryString(filters)}`);
}

export function fetchStaffOptions(): Promise<StaffOptionsResponse> {
  return request<StaffOptionsResponse>('/api/staff/options');
}

export function createStaff(body: StaffCreate): Promise<{ staff: Staff }> {
  return request<{ staff: Staff }>('/api/staff', jsonInit('POST', body));
}

export function updateStaff(id: number, body: StaffPatch): Promise<{ staff: Staff }> {
  return request<{ staff: Staff }>(`/api/staff/${id}`, jsonInit('PATCH', body));
}

export function createStaffAccount(
  id: number,
): Promise<{ account: Account; initial_password: string; staff: Staff }> {
  return request<{ account: Account; initial_password: string; staff: Staff }>(
    `/api/staff/${id}/account`,
    jsonInit('POST', {}),
  );
}

export function linkStaffAccount(id: number, accountId: number): Promise<{ staff: Staff }> {
  return request<{ staff: Staff }>(
    `/api/staff/${id}/link-account`,
    jsonInit('POST', { account_id: accountId }),
  );
}

function staffImportInit(file: File): RequestInit {
  const form = new FormData();
  form.append('file', file);
  return { method: 'POST', body: form };
}

export function previewStaffImport(file: File): Promise<StaffImportPreview> {
  return request<StaffImportPreview>('/api/staff/import/preview', staffImportInit(file));
}

export function importStaff(file: File): Promise<StaffImportResult> {
  return request<StaffImportResult>('/api/staff/import', staffImportInit(file));
}

export async function getStaffImportTemplate(): Promise<ExportResult> {
  const response = await send('/api/staff/import-template');
  return {
    blob: await response.blob(),
    filename: parseFilename(response.headers.get('content-disposition')) ?? 'staff-import-template.xlsx',
  };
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

export function uploadNodeAttachment(
  projectId: number,
  nodeNo: number,
  file: File,
): Promise<{ attachment: NodeAttachment }> {
  const form = new FormData();
  form.append('file', file);
  return request<{ attachment: NodeAttachment }>(
    `/api/projects/${projectId}/nodes/${nodeNo}/attachments`,
    { method: 'POST', body: form },
  );
}

export function deleteNodeAttachment(
  projectId: number,
  nodeNo: number,
  attachmentId: number,
): Promise<{ deleted: number }> {
  return request<{ deleted: number }>(
    `/api/projects/${projectId}/nodes/${nodeNo}/attachments/${attachmentId}`,
    { method: 'DELETE' },
  );
}

export function attachmentDownloadUrl(
  projectId: number,
  nodeNo: number,
  attachmentId: number,
): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  return `${base}/api/projects/${projectId}/nodes/${nodeNo}/attachments/${attachmentId}/download`;
}

export function getHomeOverview(): Promise<HomeOverview> {
  return request<HomeOverview>('/api/home/overview');
}

export function getHeatmapDay(date: string): Promise<HeatmapDay> {
  return request<HeatmapDay>(`/api/heatmap/day?date=${encodeURIComponent(date)}`);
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

import type { OperationLogsResponse } from './types';

export function getOperationLogs(
  projectId: number,
  opts: { limit?: number; offset?: number } = {},
): Promise<OperationLogsResponse> {
  const limit = opts.limit ?? 50;
  const offset = opts.offset ?? 0;
  return request<OperationLogsResponse>(
    `/api/projects/${projectId}/operation-logs?limit=${limit}&offset=${offset}`,
  );
}

export type OperationLogQuery = {
  start?: string;
  end?: string;
  module?: string;
  action?: string;
  operator?: string;
  q?: string;
  limit?: number;
  offset?: number;
};

export function listOperationLogs(
  query: OperationLogQuery = {},
): Promise<OperationLogListResponse> {
  const params = new URLSearchParams();
  for (const key of ['start', 'end', 'module', 'action', 'operator', 'q'] as const) {
    const value = query[key];
    if (value) params.set(key, value);
  }
  params.set('limit', String(query.limit ?? 50));
  params.set('offset', String(query.offset ?? 0));
  return request<OperationLogListResponse>(`/api/operation-logs?${params.toString()}`);
}

export function listOperationLogOperators(): Promise<OperationLogOperatorsResponse> {
  return request<OperationLogOperatorsResponse>('/api/operation-logs/operators');
}

export function logOperationExport(payload: OperationLogExportPayload): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>('/api/operation-logs/export', jsonInit('POST', payload));
}

export function getOverdueHistory(): Promise<OverdueHistoryResponse> {
  return request<OverdueHistoryResponse>('/api/stats/overdue-history');
}

export function previewDing(items: DingItemInput[]): Promise<DingPreviewResponse> {
  return request<DingPreviewResponse>('/api/ding/preview', jsonInit('POST', { items }));
}

export function sendDing(items: DingSendItemInput[]): Promise<DingSendResponse> {
  return request<DingSendResponse>('/api/ding/send', jsonInit('POST', { items }));
}

export function getReminderUnreadCount(): Promise<ReminderUnreadCount> {
  return request<ReminderUnreadCount>('/api/reminders/unread-count');
}

export function listReminders(
  opts: { filter?: ReminderFilter; limit?: number; offset?: number } = {},
): Promise<ReminderListResponse> {
  const filter = opts.filter ?? 'all';
  const limit = opts.limit ?? 50;
  const offset = opts.offset ?? 0;
  return request<ReminderListResponse>(
    `/api/reminders?filter=${filter}&limit=${limit}&offset=${offset}`,
  );
}

export function markAllRemindersRead(): Promise<ReminderReadAllResponse> {
  return request<ReminderReadAllResponse>('/api/reminders/read-all', { method: 'POST' });
}

export function markReminderRead(reminderId: number): Promise<ReminderReadResponse> {
  return request<ReminderReadResponse>(`/api/reminders/${reminderId}/read`, {
    method: 'POST',
  });
}

export function getReminderSettings(): Promise<ReminderSettings> {
  return request<ReminderSettings>('/api/reminders/settings');
}

export function patchReminderSettings(
  body: ReminderSettingsPatch,
): Promise<ReminderSettings> {
  return request<ReminderSettings>('/api/reminders/settings', jsonInit('PATCH', body));
}

export function getWorkbench(): Promise<WorkbenchOverview> {
  return request<WorkbenchOverview>('/api/workbench');
}

export function createTodo(input: TodoCreatePayload): Promise<TodoResponse> {
  return request<TodoResponse>('/api/workbench/todos', jsonInit('POST', input));
}

export function updateTodo(
  id: number,
  patch: TodoPatchPayload,
): Promise<TodoResponse> {
  return request<TodoResponse>(`/api/workbench/todos/${id}`, jsonInit('PATCH', patch));
}

export function deleteTodo(id: number): Promise<DeleteTodoResponse> {
  return request<DeleteTodoResponse>(`/api/workbench/todos/${id}`, { method: 'DELETE' });
}

export function getWorkbenchFollows(): Promise<WorkbenchFollowsResponse> {
  return request<WorkbenchFollowsResponse>('/api/workbench/follows');
}

export function followProject(projectId: number): Promise<WorkbenchFollowResponse> {
  return request<WorkbenchFollowResponse>(`/api/workbench/follows/${projectId}`, {
    method: 'PUT',
  });
}

export function unfollowProject(projectId: number): Promise<WorkbenchFollowResponse> {
  return request<WorkbenchFollowResponse>(`/api/workbench/follows/${projectId}`, {
    method: 'DELETE',
  });
}

export function pinFollow(
  projectId: number,
  pinned: boolean,
): Promise<WorkbenchFollowResponse> {
  return request<WorkbenchFollowResponse>(
    `/api/workbench/follows/${projectId}`,
    jsonInit('PATCH', { pinned }),
  );
}
