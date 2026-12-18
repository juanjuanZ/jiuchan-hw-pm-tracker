import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, createProject } from '../api/client';
import { OWNER_ROLES } from '../api/types';
import CreateProjectDialog, {
  EMPTY_CREATE_FORM,
  buildCreatePayload,
  createErrorMessage,
  submitCreateProject,
  type CreateFormValues,
} from './CreateProjectDialog';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, createProject: vi.fn() };
});

const mockedCreate = vi.mocked(createProject);

const noop = () => undefined;

describe('buildCreatePayload', () => {
  it('requires trimmed project_no and name', () => {
    const empty = buildCreatePayload({ ...EMPTY_CREATE_FORM, project_no: '   ', name: '  ' });
    expect(empty.body).toBeUndefined();
    expect(empty.errors).toEqual({
      project_no: '请填写项目编号',
      name: '请填写项目名称',
    });
  });

  it('rejects malformed dates without building a payload', () => {
    const result = buildCreatePayload({
      ...EMPTY_CREATE_FORM,
      project_no: 'P-1',
      name: '项目',
      plan_start_date: '2026/01/02',
      next_follow_up: '明天',
    });
    expect(result.body).toBeUndefined();
    expect(result.errors).toEqual({
      plan_start_date: '计划开始日格式应为 YYYY-MM-DD',
      next_follow_up: '下次跟进日期格式应为 YYYY-MM-DD',
    });
  });

  it('builds a normalized payload with null empty optionals', () => {
    const { body, errors } = buildCreatePayload({
      ...EMPTY_CREATE_FORM,
      project_no: ' P-1 ',
      name: ' 测试项目 ',
      model: ' M-1 ',
      owner: ' 张三 ',
      plan_start_date: ' 2026-01-02 ',
      actual_finish_date: '2026-02-03',
      risk_note: '  风险说明 ',
    });
    expect(errors).toEqual({});
    expect(body).toEqual({
      project_no: 'P-1',
      name: '测试项目',
      model: 'M-1',
      owner: '张三',
      owner_role: '产品经理',
      owner_account_id: null,
      status: '进行中',
      plan_start_date: '2026-01-02',
      plan_finish_date: null,
      actual_finish_date: '2026-02-03',
      next_follow_up: null,
      risk_note: '风险说明',
    });
  });

  it('keeps empty owner as empty string, model trimmed, and blank risk as null', () => {
    const { body } = buildCreatePayload({
      ...EMPTY_CREATE_FORM,
      project_no: 'P-2',
      name: '项目二',
      model: '   ',
      owner: '',
      status: '暂停中',
      risk_note: '   ',
    });
    expect(body).toMatchObject({
      model: '',
      owner: '',
      status: '暂停中',
      risk_note: null,
    });
  });
});

describe('createErrorMessage', () => {
  it('maps duplicate 409, 401 and generic failures', () => {
    expect(
      createErrorMessage(new ApiError(409, { detail: 'duplicate_project' })),
    ).toBe('该项目编号与型号已存在');
    expect(createErrorMessage(new ApiError(409, { detail: 'other' }))).toBe(
      '保存失败，请检查填写内容',
    );
    expect(createErrorMessage(new ApiError(422, { detail: [] }))).toBe(
      '保存失败，请检查填写内容',
    );
    expect(createErrorMessage(new ApiError(401, null))).toBe('登录已失效，请重新登录');
    expect(createErrorMessage(new TypeError('Failed to fetch'))).toBe(
      '保存失败，请检查填写内容',
    );
  });
});

describe('submitCreateProject', () => {
  it('does not call the API when validation fails', async () => {
    mockedCreate.mockReset();
    const result = await submitCreateProject({ ...EMPTY_CREATE_FORM });
    expect(result).toEqual({
      ok: false,
      fieldErrors: {
        project_no: '请填写项目编号',
        name: '请填写项目名称',
      },
    });
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('posts the payload and reports success', async () => {
    mockedCreate.mockReset();
    mockedCreate.mockResolvedValue({
      id: 9,
      project_no: 'P-1',
      name: '项目',
      model: '',
      status: '进行中',
      owner: '',
      plan_start_date: null,
      plan_finish_date: null,
      actual_finish_date: null,
      next_follow_up: null,
      risk_note: null,
      created_at: '',
      updated_at: '',
      nodes: [],
    } as never);
    const form: CreateFormValues = {
      ...EMPTY_CREATE_FORM,
      project_no: 'P-1',
      name: '项目',
    };
    const result = await submitCreateProject(form);
    expect(result).toEqual({ ok: true });
    expect(mockedCreate).toHaveBeenCalledTimes(1);
    expect(mockedCreate).toHaveBeenCalledWith({
      project_no: 'P-1',
      name: '项目',
      model: '',
      owner: '',
      owner_role: '产品经理',
      owner_account_id: null,
      status: '进行中',
      plan_start_date: null,
      plan_finish_date: null,
      actual_finish_date: null,
      next_follow_up: null,
      risk_note: null,
    });
  });

  it('maps duplicate and other API errors', async () => {
    mockedCreate.mockReset();
    const form = { ...EMPTY_CREATE_FORM, project_no: 'P-1', name: '项目' };
    mockedCreate.mockRejectedValueOnce(new ApiError(409, { detail: 'duplicate_project' }));
    await expect(submitCreateProject(form)).resolves.toEqual({
      ok: false,
      error: '该项目编号与型号已存在',
    });
    mockedCreate.mockRejectedValueOnce(new ApiError(422, { detail: 'bad' }));
    await expect(submitCreateProject(form)).resolves.toEqual({
      ok: false,
      error: '保存失败，请检查填写内容',
    });
    mockedCreate.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(submitCreateProject(form)).resolves.toEqual({
      ok: false,
      error: '保存失败，请检查填写内容',
    });
  });
});

describe('CreateProjectDialog markup', () => {
  it('renders title, close, tabs, exact labels and footer on the single tab', () => {
    const html = renderToStaticMarkup(
      <CreateProjectDialog onClose={noop} onChanged={noop} onCreated={noop} />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('class="overlay"');
    expect(html).toContain('dialog create-dialog dialog-centered');
    expect(html).toContain('<h2 id="create-title">创建项目</h2>');
    expect(html).toContain('aria-label="关闭创建项目弹层"');
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(/id="create-tab-single"[^>]*aria-selected="true"[^>]*>单个创建</);
    expect(html).toMatch(/id="create-tab-import"[^>]*aria-selected="false"[^>]*>批量导入</);

    const labels = [
      '项目编号*',
      '项目名称*',
      '型号',
      '项目负责人',
      '岗位',
      '项目状态',
      '计划开始日',
      '计划完成日',
      '实际完成日',
      '下次跟进日期',
      '风险备注',
    ];
    let last = -1;
    for (const label of labels) {
      const idx = html.indexOf(`>${label}</label>`);
      expect(idx, label).toBeGreaterThan(last);
      last = idx;
    }
    expect(html).toContain('id="c-plan-start"');
    expect(html).toContain('id="c-next-follow"');
    expect(html).toContain('maxLength="120"');
    expect(html).toContain('<option value="进行中" selected="">进行中</option>');
    for (const status of ['进行中', '后续工作', '暂停中', '已完成', '停止']) {
      expect(html).toContain(`value="${status}"`);
      if (status === '停止') expect(html).toContain('value="停止">终止</option>');
    }
    expect((html.match(/type="submit"/g) ?? []).length).toBe(1);
    expect(html).toContain('>取消</button>');
    expect(html).toContain('>保存</button>');
    expect(html).toContain('btn btn-primary');
  });

  it('exposes 10 owner roles in order and includes changed owner_role in payload', () => {
    expect(OWNER_ROLES).toEqual([
      '产品经理',
      '研发经理',
      'PM',
      'ID',
      '结构',
      '硬件',
      '嵌入式',
      '测试',
      '生产总监',
      '软件PM',
    ]);
    const { body, errors } = buildCreatePayload({
      ...EMPTY_CREATE_FORM,
      project_no: 'P-3',
      name: '岗位项目',
      owner_role: '软件PM',
    });
    expect(errors).toEqual({});
    expect(body?.owner_role).toBe('软件PM');
    const html = renderToStaticMarkup(
      <CreateProjectDialog onClose={noop} onChanged={noop} onCreated={noop} />,
    );
    expect(html).toMatch(/<select[^>]*id="c-owner-role"/);
    for (const role of OWNER_ROLES) {
      expect(html).toContain(`<option value="${role}"`);
    }
    expect(html).toMatch(/<option value="产品经理" selected="">产品经理<\/option>/);
  });

  it('starts on the import tab without duplicating the dialog title or close button', () => {
    const html = renderToStaticMarkup(
      <CreateProjectDialog
        initialTab="import"
        onClose={noop}
        onChanged={noop}
        onCreated={noop}
      />,
    );
    expect((html.match(/<h2\b/g) ?? []).length).toBe(1);
    expect((html.match(/关闭/g) ?? []).length).toBe(1);
    expect(html).toMatch(/id="create-tab-import"[^>]*aria-selected="true"[^>]*>批量导入</);
    expect(html).toContain('选择 .xlsx 文件');
    expect(html).toContain('未选择文件');
    expect(html).toContain('accept=".xlsx"');
    expect(html).not.toContain('项目编号*');
    expect(html).not.toContain('>保存</button>');
    expect(html).not.toContain('>取消</button>');
  });
});
