import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  changePassword,
  createAccount,
  listAccounts,
  resetAccountPassword,
  updateAccount,
  completeOnboarding,
  exportReport,
  getHealth,
  getProject,
  getReminderSettings,
  getReminderUnreadCount,
  getReportSummary,
  importProjects,
  listProjects,
  listReminders,
  login,
  logout,
  markAllRemindersRead,
  markReminderRead,
  me,
  patchNode,
  patchProject,
  patchReminderSettings,
  uploadNodeAttachment,
  deleteNodeAttachment,
  attachmentDownloadUrl,
  previewDing,
  sendDing,
} from './client';
import type { ProjectDetail, ProjectNode, ProjectRow, ReportSummary } from './types';

function stubFetch(): ReturnType<typeof vi.fn<typeof fetch>> {
  const mock = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', mock);
  return mock;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const row: ProjectRow = {
  id: 1,
  project_no: 'DEMO-001',
  name: '示例项目',
  model: 'M-100',
  status: '进行中',
  owner: '张三',
  owner_role: '产品经理',
  owner_account_id: null,
  plan_start_date: '2026-12-01',
  plan_finish_date: '2026-12-31',
  actual_start_date: null,
  actual_finish_date: null,
  risk_note: null,
  next_follow_up: '2027-01-05',
  current_stage: 'EVT',
  progress_pct: 50,
  lagging_nodes: 1,
  node_count: 0,
  phase_progress: {
    立项: { completed: 3, applicable: 3 },
    EVT: { completed: 7, applicable: 20 },
    DVT: { completed: 0, applicable: 5 },
  },
  is_lagging: true,
  is_overdue: false,
  is_due_soon: true,
  created_at: '2026-12-01T08:00:00',
  updated_at: '2026-12-02T09:30:00',
};

const detail: ProjectDetail = {
  project: row,
  nodes: [
    {
      node_no: 1,
      name: 'PRD/MRD',
      phase: '立项',
      owner_role: '产品经理',
      owner_name: '张三',
      owner_account_id: null,
      updated_by: null,
      status: '已完成',
      plan_start_date: '2026-11-20',
      plan_date: '2026-12-01',
      actual_start_date: null,
      actual_date: '2026-11-30',
      node_progress: null,
      material_url: null,
      reviewer_account_id: null,
      reviewer_name: null,
    },
  ],
  status_logs: [
    {
      id: 10,
      old_status: '后续工作',
      new_status: '进行中',
      operator: 'demo-operator',
      created_at: '2026-12-02T09:30:00',
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('API base URL', () => {
  it('prefixes requests with import.meta.env.BASE_URL (/tracker/)', async () => {
    vi.stubEnv('BASE_URL', '/tracker/');
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ status: 'ok', version: '0.1.0', commit: 'abc1234' }));

    await getHealth();

    expect(mock.mock.calls[0][0]).toBe('/tracker/api/health');
  });

  it('falls back to /api/... when BASE_URL is /', async () => {
    vi.stubEnv('BASE_URL', '/');
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ status: 'ok', version: '0.1.0', commit: 'abc1234' }));

    await getHealth();

    expect(mock.mock.calls[0][0]).toBe('/api/health');
  });
});

describe('getHealth', () => {
  it('GETs /tracker/api/health with credentials and parses the response', async () => {
    const mock = stubFetch();
    const health = { status: 'ok', version: '0.1.0', commit: 'abc1234' };
    mock.mockResolvedValue(jsonResponse(health));

    await expect(getHealth()).resolves.toEqual(health);

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/health');
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.body).toBeUndefined();
  });
});

describe('auth', () => {
  it('login POSTs JSON and parses the auth user', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ username: 'demo-user', must_change_password: true, onboarding_completed: false }));

    await expect(login({ username: 'demo-user', password: 'Passw0rd!' })).resolves.toEqual({
      username: 'demo-user',
      must_change_password: true,
      onboarding_completed: false,
    });

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/auth/login');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(init?.body as string)).toEqual({
      username: 'demo-user',
      password: 'Passw0rd!',
    });
  });

  it('logout POSTs without a body and parses ok', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ ok: true }));

    await expect(logout()).resolves.toEqual({ ok: true });

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/auth/logout');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).has('content-type')).toBe(false);
  });

  it('changePassword POSTs JSON body and parses the updated user', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ username: 'demo-user', must_change_password: false, onboarding_completed: false }));

    await expect(
      changePassword({ current_password: 'OldPassw0rd!', new_password: 'NewPassw0rd!' }),
    ).resolves.toEqual({
      username: 'demo-user',
      must_change_password: false,
      onboarding_completed: false,
    });

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/auth/change-password');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(init?.body as string)).toEqual({
      current_password: 'OldPassw0rd!',
      new_password: 'NewPassw0rd!',
    });
  });

  it('changePassword surfaces a 400 detail string as ApiError', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ detail: 'invalid_current_password' }, 400));

    const error = await changePassword({
      current_password: 'wrong',
      new_password: 'NewPassw0rd!',
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      body: { detail: 'invalid_current_password' },
      message: 'invalid_current_password',
    });
  });

  it('me GETs /tracker/api/auth/me and parses the auth user', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ username: 'demo-user', must_change_password: false, onboarding_completed: false }));

    await expect(me()).resolves.toEqual({
      username: 'demo-user',
      must_change_password: false,
      onboarding_completed: false,
    });

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/auth/me');
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.credentials).toBe('same-origin');
  });

  it('completeOnboarding POSTs without a body and parses the flag', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ onboarding_completed: true }));

    await expect(completeOnboarding()).resolves.toEqual({ onboarding_completed: true });

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/auth/onboarding/complete');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).has('content-type')).toBe(false);
  });

  it('me throws ApiError for 401 not_authenticated', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ detail: 'not_authenticated' }, 401));

    const error = await me().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 401,
      body: { detail: 'not_authenticated' },
      message: 'not_authenticated',
    });
  });

  it('me throws ApiError for 403 password_change_required', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ detail: 'password_change_required' }, 403));

    const error = await me().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 403,
      body: { detail: 'password_change_required' },
      message: 'password_change_required',
    });
  });
});

describe('importProjects', () => {
  it('POSTs multipart form field "file" without a manual Content-Type', async () => {
    const mock = stubFetch();
    const result = { inserted: 2, updated: 1, skipped: 0, error_rows: 0, errors: [] };
    mock.mockResolvedValue(jsonResponse(result));
    const file = new File(['fake-xlsx-bytes'], 'sample.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    await expect(importProjects(file)).resolves.toEqual(result);

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/import');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(new Headers(init?.headers).has('content-type')).toBe(false);
    expect(init?.body).toBeInstanceOf(FormData);
    const sent = (init?.body as FormData).get('file');
    expect(sent).toBeInstanceOf(File);
    expect((sent as File).name).toBe('sample.xlsx');
  });

  it('throws ApiError carrying the import 422 structure and error messages', async () => {
    const mock = stubFetch();
    const body = {
      inserted: 0,
      updated: 0,
      skipped: 0,
      error_rows: 1,
      errors: [
        {
          row: 4,
          column: 'C',
          field: '项目编号',
          message: '缺少必填项「项目编号」',
        },
      ],
    };
    mock.mockResolvedValue(jsonResponse(body, 422));
    const file = new File(['bad-xlsx'], 'bad.xlsx');

    const error = await importProjects(file).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 422,
      body,
      message: '缺少必填项「项目编号」',
    });
  });
});

describe('listProjects', () => {
  it('GETs /tracker/api/projects with filters and encodes Chinese values', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ items: [row] }));

    await expect(
      listProjects({ filter: 'running', stage: '立项', status: '进行中' }),
    ).resolves.toEqual({ items: [row] });

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe(
      '/tracker/api/projects?filter=running&stage=%E7%AB%8B%E9%A1%B9&status=%E8%BF%9B%E8%A1%8C%E4%B8%AD',
    );
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.credentials).toBe('same-origin');
  });

  it('omits empty filter values from the query string', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ items: [] }));

    await expect(
      listProjects({ filter: undefined, stage: null, status: undefined }),
    ).resolves.toEqual({ items: [] });

    const [url] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/projects');
  });
});

describe('getProject', () => {
  it('GETs /tracker/api/projects/{id} and parses detail', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse(detail));

    await expect(getProject(1)).resolves.toEqual(detail);

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/projects/1');
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.credentials).toBe('same-origin');
  });

  it('throws ApiError for 404 project_not_found', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ detail: 'project_not_found' }, 404));

    const error = await getProject(999).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 404,
      body: { detail: 'project_not_found' },
      message: 'project_not_found',
    });
  });
});

describe('patchProject', () => {
  it('PATCHes JSON body with all 7 editable fields and no confirm query by default', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse(detail));
    const body = {
      name: '示例项目二',
      owner: '李四',
      status: '已完成' as const,
      plan_start_date: '2027-01-05',
      plan_finish_date: '2027-01-15',
      actual_start_date: null,
      actual_finish_date: '2026-12-20',
      risk_note: null,
      next_follow_up: null,
    };

    await expect(patchProject(1, body)).resolves.toEqual(detail);

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/projects/1');
    expect(init?.method).toBe('PATCH');
    expect(init?.credentials).toBe('same-origin');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(init?.body as string)).toEqual(body);
  });

  it('adds ?confirm=true only when confirm is true', async () => {
    const mock = stubFetch();
    mock.mockImplementation(async () => jsonResponse(detail));

    await patchProject(1, { status: '停止' }, { confirm: true });
    expect(mock.mock.calls[0][0]).toBe('/tracker/api/projects/1?confirm=true');
    expect(JSON.parse(mock.mock.calls[0][1]?.body as string)).toEqual({ status: '停止' });

    await patchProject(1, { name: '示例项目三' }, { confirm: false });
    expect(mock.mock.calls[1][0]).toBe('/tracker/api/projects/1');
  });

  it('throws ApiError for 409 project_stopped', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ detail: 'project_stopped' }, 409));

    const error = await patchProject(1, { name: '示例项目二' }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 409,
      body: { detail: 'project_stopped' },
      message: 'project_stopped',
    });
  });

  it('throws ApiError for 422 confirm_required detail string', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ detail: 'confirm_required' }, 422));

    const error = await patchProject(1, { status: '停止' }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 422,
      body: { detail: 'confirm_required' },
      message: 'confirm_required',
    });
  });

  it('throws ApiError for FastAPI 422 validation detail array', async () => {
    const mock = stubFetch();
    const body = {
      detail: [
        {
          loc: ['body', 'name'],
          msg: '项目名称不能为空',
          type: 'value_error',
        },
      ],
    };
    mock.mockResolvedValue(jsonResponse(body, 422));

    const error = await patchProject(1, { name: ' ' }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 422,
      body,
      message: '项目名称不能为空',
    });
  });
});

describe('patchNode', () => {
  it('sends only the provided fields to the node PATCH endpoint', async () => {
    const mock = stubFetch();
    const node: ProjectNode = {
      node_no: 7,
      name: '设计图纸',
      phase: 'EVT',
      owner_role: '结构工程师',
      owner_name: '张三',
      owner_account_id: null,
      updated_by: null,
      status: '未开始',
      plan_start_date: '2026-12-10',
      plan_date: null,
      actual_start_date: null,
      actual_date: null,
      node_progress: null,
      material_url: null,
      reviewer_account_id: null,
      reviewer_name: null,
    };
    mock.mockResolvedValue(jsonResponse(node));

    await expect(patchNode(5, 7, { plan_start_date: '2026-12-10' })).resolves.toEqual(node);

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/projects/5/nodes/7');
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(init?.body as string)).toEqual({ plan_start_date: '2026-12-10' });
  });

  it('clears plan_start_date with null and supports owner_name', async () => {
    const mock = stubFetch();
    mock.mockImplementation(async () => jsonResponse({ node_no: 7 }));
    await patchNode(5, 7, { plan_start_date: null });
    expect(JSON.parse(mock.mock.calls[0][1]?.body as string)).toEqual({ plan_start_date: null });

    await patchNode(5, 7, { owner_name: '李四' });
    expect(JSON.parse(mock.mock.calls[1][1]?.body as string)).toEqual({ owner_name: '李四' });
  });

  it('PATCHes node_progress 0, 100 and null and parses the returned value', async () => {
    const mock = stubFetch();
    mock.mockImplementation(async (_url, init) => {
      const body = JSON.parse(init?.body as string) as { node_progress: number | null };
      return jsonResponse({ node_no: 7, node_progress: body.node_progress });
    });

    for (const value of [0, 100, null] as const) {
      const result = await patchNode(5, 7, { node_progress: value });
      expect(result.node_progress).toBe(value);
    }

    expect(mock.mock.calls.map(([, init]) => JSON.parse(init?.body as string))).toEqual([
      { node_progress: 0 },
      { node_progress: 100 },
      { node_progress: null },
    ]);
  });

  it('GET detail parses node_progress null and integer values', async () => {
    const mock = stubFetch();
    const responseDetail: ProjectDetail = {
      ...detail,
      nodes: [
        { ...detail.nodes[0], node_no: 1, node_progress: null },
        { ...detail.nodes[0], node_no: 2, node_progress: 68 },
      ],
    };
    mock.mockResolvedValue(jsonResponse(responseDetail));

    const result = await getProject(1);

    expect(result.nodes.map((node) => node.node_progress)).toEqual([null, 68]);
  });
});

describe('节点资料附件接口', () => {
  it('uploadNodeAttachment POSTs multipart FormData without manual content-type', async () => {
    const mock = stubFetch();
    const att = {
      id: 9,
      name: '设计 图.pdf',
      size: 12,
      mime: 'application/pdf',
      uploaded_by: '管理员',
      created_at: '2026-12-28T00:00:00',
    };
    mock.mockResolvedValue(jsonResponse({ attachment: att }, 201));
    const file = new File(['%PDF-1.4'], '设计 图.pdf', { type: 'application/pdf' });

    await expect(uploadNodeAttachment(5, 7, file)).resolves.toEqual({ attachment: att });

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/projects/5/nodes/7/attachments');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.body).toBeInstanceOf(FormData);
    expect((init?.body as FormData).get('file')).toBe(file);
    expect(new Headers(init?.headers).has('content-type')).toBe(false);
  });

  it('deleteNodeAttachment DELETEs the attachment and parses deleted count', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ deleted: 1 }));

    await expect(deleteNodeAttachment(5, 7, 9)).resolves.toEqual({ deleted: 1 });

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/projects/5/nodes/7/attachments/9');
    expect(init?.method).toBe('DELETE');
    expect(init?.credentials).toBe('same-origin');
  });

  it('attachmentDownloadUrl prefixes BASE_URL and strips trailing slash', () => {
    vi.stubEnv('BASE_URL', '/tracker/');
    expect(attachmentDownloadUrl(5, 7, 9)).toBe(
      '/tracker/api/projects/5/nodes/7/attachments/9/download',
    );
    vi.stubEnv('BASE_URL', '/');
    expect(attachmentDownloadUrl(5, 7, 9)).toBe(
      '/api/projects/5/nodes/7/attachments/9/download',
    );
  });

  it('maps attachment error codes to Chinese messages', async () => {
    const { apiErrorMessage } = await import('./client');
    for (const [code, message] of [
      ['attachment_not_found', '附件不存在'],
      ['attachment_file_missing', '附件文件不存在'],
    ]) {
      expect(apiErrorMessage(new ApiError(404, { detail: code }), 'fallback')).toBe(message);
    }
  });
});

describe('getReportSummary', () => {
  it('GETs /tracker/api/report/summary with encoded filters and parses stats and items', async () => {
    const mock = stubFetch();
    const summary: ReportSummary = {
      stats: {
        total: 1,
        status_counts: {
          进行中: 0,
          后续工作: 0,
          暂停中: 1,
          已完成: 0,
          停止: 0,
        },
        running: 1,
        lagging: 1,
        due_soon: 1,
      },
      items: [row],
    };
    mock.mockResolvedValue(jsonResponse(summary));

    await expect(getReportSummary({ stage: 'DVT', status: '暂停中' })).resolves.toEqual(summary);

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe(
      '/tracker/api/report/summary?stage=DVT&status=%E6%9A%82%E5%81%9C%E4%B8%AD',
    );
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.credentials).toBe('same-origin');
  });

  it('omits the query string when no filters are given', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ stats: {}, items: [] }));

    await getReportSummary();

    expect(mock.mock.calls[0][0]).toBe('/tracker/api/report/summary');
  });
});

describe('exportReport', () => {
  it('GETs /tracker/api/report/export with format and filters and parses blob/filename', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(
      new Response('xlsx-bytes', {
        status: 200,
        headers: {
          'Content-Disposition': 'attachment; filename="projects-20261217-120000.xlsx"',
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        },
      }),
    );

    const result = await exportReport('xlsx', { filter: 'running', stage: '立项' });

    expect(result.filename).toBe('projects-20261217-120000.xlsx');
    await expect(result.blob.text()).resolves.toBe('xlsx-bytes');

    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('/tracker/api/report/export?format=xlsx&filter=running&stage=%E7%AB%8B%E9%A1%B9');
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.credentials).toBe('same-origin');
  });

  it('parses an unquoted csv filename and passes encoded filters', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(
      new Response('a,b', {
        status: 200,
        headers: {
          'Content-Disposition': 'attachment; filename=projects-20261217-120000.csv',
          'Content-Type': 'text/csv; charset=utf-8',
        },
      }),
    );

    const result = await exportReport('csv', { status: '已完成' });

    expect(result.filename).toBe('projects-20261217-120000.csv');
    await expect(result.blob.text()).resolves.toBe('a,b');
    expect(mock.mock.calls[0][0]).toBe(
      '/tracker/api/report/export?format=csv&status=%E5%B7%B2%E5%AE%8C%E6%88%90',
    );
  });

  it('returns filename null when Content-Disposition is missing', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(new Response('a,b', { status: 200 }));

    const result = await exportReport('csv');

    expect(result.filename).toBeNull();
    expect(mock.mock.calls[0][0]).toBe('/tracker/api/report/export?format=csv');
  });

  it('throws ApiError when the export request is unauthenticated', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ detail: 'not_authenticated' }, 401));

    const error = await exportReport('xlsx').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 401,
      body: { detail: 'not_authenticated' },
      message: 'not_authenticated',
    });
  });
});


describe('账号接口', () => {
  const account = {
    id: 2,
    username: 'alice',
    display_name: '爱丽丝',
    job_role: '产品经理',
    role: 'member' as const,
    is_active: true,
    must_change_password: true,
    last_login_at: null,
  };

  it('listAccounts 读取 items', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ items: [account] }));
    const result = await listAccounts();
    expect(result.items).toEqual([account]);
    expect(String(mock.mock.calls[0][0])).toMatch(/\/api\/accounts$/);
    expect(mock.mock.calls[0][1]?.method).toBeUndefined();
  });

  it('createAccount 提交表单并返回初始口令', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ account, initial_password: 'Init12345' }));
    const body = {
      username: 'alice',
      display_name: '爱丽丝',
      job_role: '产品经理',
      role: 'member' as const,
    };
    const result = await createAccount(body);
    expect(result.initial_password).toBe('Init12345');
    expect(String(mock.mock.calls[0][0])).toMatch(/\/api\/accounts$/);
    expect(mock.mock.calls[0][1]?.method).toBe('POST');
    expect(JSON.parse(String(mock.mock.calls[0][1]?.body))).toEqual(body);
  });

  it('updateAccount 发送 PATCH', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ account: { ...account, is_active: false } }));
    const result = await updateAccount(2, { is_active: false });
    expect(result.account.is_active).toBe(false);
    expect(String(mock.mock.calls[0][0])).toMatch(/\/api\/accounts\/2$/);
    expect(mock.mock.calls[0][1]?.method).toBe('PATCH');
    expect(JSON.parse(String(mock.mock.calls[0][1]?.body))).toEqual({ is_active: false });
  });

  it('resetAccountPassword 发送 POST 并返回初始口令', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(
      jsonResponse({ account: { ...account, must_change_password: true }, initial_password: 'Reset1234' }),
    );
    const result = await resetAccountPassword(2);
    expect(result.initial_password).toBe('Reset1234');
    expect(String(mock.mock.calls[0][0])).toMatch(/\/api\/accounts\/2\/reset-password$/);
    expect(mock.mock.calls[0][1]?.method).toBe('POST');
  });

  it('成员调用账号接口时暴露 admin_required 错误码', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ detail: 'admin_required' }, 403));
    const error = await listAccounts().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, body: { detail: 'admin_required' } });
  });
});

describe('提醒接口', () => {
  const reminder = {
    id: 11,
    type: 'due_soon' as const,
    days: 3,
    project_id: 7,
    project_no: 'P-001',
    project_name: '示例项目',
    project_model: 'M-100',
    node_id: 101,
    node_no: 5,
    node_name: 'EVT 样机',
    phase: 'EVT',
    owner_role: '硬件开发工程师',
    owner_name: '张三',
    plan_date: '2026-12-23',
    created_at: '2026-12-20T01:00:00',
    read_at: null,
    is_read: false,
  };

  it('getReminderUnreadCount 读取未读数', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ unread_count: 4 }));
    const result = await getReminderUnreadCount();
    expect(result).toEqual({ unread_count: 4 });
    expect(String(mock.mock.calls[0][0])).toMatch(/\/api\/reminders\/unread-count$/);
    expect(mock.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin' });
    expect(mock.mock.calls[0][1]?.method).toBeUndefined();
  });

  it('listReminders 默认 all / 50 / 0，传入参数拼入查询串', async () => {
    const mock = stubFetch();
    mock.mockImplementation(() =>
      Promise.resolve(jsonResponse({ items: [reminder], total: 1, has_more: false })),
    );
    const result = await listReminders();
    expect(result.items).toEqual([reminder]);
    expect(String(mock.mock.calls[0][0])).toMatch(
      /\/api\/reminders\?filter=all&limit=50&offset=0$/,
    );

    await listReminders({ filter: 'unread', limit: 50, offset: 100 });
    expect(String(mock.mock.calls[1][0])).toMatch(
      /\/api\/reminders\?filter=unread&limit=50&offset=100$/,
    );
    expect(mock.mock.calls[1][1]?.method).toBeUndefined();
  });

  it('markAllRemindersRead POST 到 read-all', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ updated: 3, unread_count: 0 }));
    const result = await markAllRemindersRead();
    expect(result).toEqual({ updated: 3, unread_count: 0 });
    expect(String(mock.mock.calls[0][0])).toMatch(/\/api\/reminders\/read-all$/);
    expect(mock.mock.calls[0][1]?.method).toBe('POST');
  });

  it('markReminderRead POST 到条目 read 并返回未读数', async () => {
    const mock = stubFetch();
    const read = { ...reminder, read_at: '2026-12-20T02:00:00', is_read: true };
    mock.mockResolvedValue(jsonResponse({ reminder: read, unread_count: 2 }));
    const result = await markReminderRead(11);
    expect(result.unread_count).toBe(2);
    expect(result.reminder.is_read).toBe(true);
    expect(String(mock.mock.calls[0][0])).toMatch(/\/api\/reminders\/11\/read$/);
    expect(mock.mock.calls[0][1]?.method).toBe('POST');
  });

  it('getReminderSettings 读取设置', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ advance_days: 3, in_app_enabled: true }));
    const result = await getReminderSettings();
    expect(result).toEqual({ advance_days: 3, in_app_enabled: true });
    expect(String(mock.mock.calls[0][0])).toMatch(/\/api\/reminders\/settings$/);
    expect(mock.mock.calls[0][1]?.method).toBeUndefined();
  });

  it('patchReminderSettings 发送 PATCH JSON', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ advance_days: 7, in_app_enabled: false }));
    const result = await patchReminderSettings({ advance_days: 7, in_app_enabled: false });
    expect(result).toEqual({ advance_days: 7, in_app_enabled: false });
    expect(String(mock.mock.calls[0][0])).toMatch(/\/api\/reminders\/settings$/);
    expect(mock.mock.calls[0][1]?.method).toBe('PATCH');
    expect(
      new Headers(mock.mock.calls[0][1]?.headers as HeadersInit).get('Content-Type'),
    ).toBe('application/json');
    expect(JSON.parse(String(mock.mock.calls[0][1]?.body))).toEqual({
      advance_days: 7,
      in_app_enabled: false,
    });
  });

  it('markReminderRead 暴露 reminder_not_found', async () => {
    const mock = stubFetch();
    mock.mockResolvedValue(jsonResponse({ detail: 'reminder_not_found' }, 404));
    const error = await markReminderRead(99).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, body: { detail: 'reminder_not_found' } });
  });
});

describe('叮一下接口', () => {
  it('previewDing POST items 并返回预览', async () => {
    const mock = stubFetch();
    const body = { sender_name: '张三', today: '2026-12-30', items: [] };
    mock.mockResolvedValue(jsonResponse(body));
    const result = await previewDing([{ project_id: 7, node_no: 5 }]);
    expect(result).toEqual(body);
    expect(String(mock.mock.calls[0][0])).toMatch(/\/api\/ding\/preview$/);
    expect(mock.mock.calls[0][1]?.method).toBe('POST');
    expect(JSON.parse(String(mock.mock.calls[0][1]?.body))).toEqual({
      items: [{ project_id: 7, node_no: 5 }],
    });
  });

  it('sendDing POST items 并返回结果', async () => {
    const mock = stubFetch();
    const body = {
      results: [
        {
          project_id: 7,
          node_no: 5,
          outcome: 'sent',
          message: '已叮 李四',
          recipient_name: '李四',
        },
      ],
      sender_today_count: 1,
    };
    mock.mockResolvedValue(jsonResponse(body));
    const result = await sendDing([{ project_id: 7, node_no: 5, message: '请尽快推进' }]);
    expect(result).toEqual(body);
    expect(String(mock.mock.calls[0][0])).toMatch(/\/api\/ding\/send$/);
    expect(mock.mock.calls[0][1]?.method).toBe('POST');
    expect(JSON.parse(String(mock.mock.calls[0][1]?.body))).toEqual({
      items: [{ project_id: 7, node_no: 5, message: '请尽快推进' }],
    });
  });
});
