import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, createProject } from '../api/client';
import { OWNER_ROLES } from '../api/types';
import DateRangeField from '../components/DateRangeField';
import OwnerPicker from '../components/OwnerPicker';
import Select, { type SelectOption } from '../components/Select';
import { collectElements, createHookHarness } from '../test-utils/hookHarness';
import CreateProjectDialog, {
  CREATE_STEPS,
  CREATE_SUCCESS_TOAST,
  EMPTY_CREATE_FORM,
  buildCreatePayload,
  createErrorMessage,
  createFieldIdsForStep,
  createStepIndicator,
  firstCreateErrorStep,
  submitCreateProject,
  validateCreateForm,
  validateCreateStep,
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
    const empty = buildCreatePayload({
      ...EMPTY_CREATE_FORM,
      project_no: '   ',
      name: '  ',
      plan_start_date: '2026-01-02',
      plan_finish_date: '2026-01-20',
    });
    expect(empty.body).toBeUndefined();
    expect(empty.errors).toEqual({
      project_no: '项目编号不能为空，请填写项目编号（当前为空）',
      name: '项目名称不能为空，请填写项目名称（当前为空）',
    });
  });

  it('rejects malformed dates without building a payload', () => {
    const result = buildCreatePayload({
      ...EMPTY_CREATE_FORM,
      project_no: 'P-1',
      name: '项目',
      plan_start_date: '2026/01/02',
      plan_finish_date: '2026-01-03',
      next_follow_up: '明天',
    });
    expect(result.body).toBeUndefined();
    expect(result.errors).toEqual({
      plan_start_date: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026/01/02」）',
      next_follow_up: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「明天」）',
    });
  });

  it('requires both plan dates and rejects plan finish earlier than start', () => {
    const base = { ...EMPTY_CREATE_FORM, project_no: 'P-1', name: '项目' };
    expect(
      buildCreatePayload({
        ...base,
        plan_start_date: '2026-12-20',
        plan_finish_date: '2026-12-18',
      }).errors,
    ).toEqual({
      plan_finish_date: '计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）',
    });
    expect(
      buildCreatePayload({
        ...base,
        plan_start_date: '2026-12-20',
        plan_finish_date: '2026-12-20',
      }).errors,
    ).toEqual({});
    expect(buildCreatePayload({ ...base, plan_finish_date: '2026-12-18' }).errors).toEqual({
      plan_start_date: '计划开始日不能为空',
    });
    expect(buildCreatePayload({ ...base, plan_start_date: '2026-12-20' }).errors).toEqual({
      plan_finish_date: '计划完成日不能为空',
    });
    expect(buildCreatePayload({ ...base }).errors).toEqual({
      plan_start_date: '计划开始日不能为空',
      plan_finish_date: '计划完成日不能为空',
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
      plan_finish_date: ' 2026-01-20 ',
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
      plan_finish_date: '2026-01-20',
      next_follow_up: null,
      risk_note: '风险说明',
    });
    expect(body).not.toHaveProperty('actual_finish_date');
    expect(body).not.toHaveProperty('actual_start_date');
  });

  it('keeps empty owner as empty string, model trimmed, and blank risk as null', () => {
    const { body } = buildCreatePayload({
      ...EMPTY_CREATE_FORM,
      project_no: 'P-2',
      name: '项目二',
      model: '   ',
      owner: '',
      status: '暂停中',
      plan_start_date: '2026-01-02',
      plan_finish_date: '2026-01-20',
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
      '创建项目失败，请稍后重试',
    );
    expect(createErrorMessage(new ApiError(422, { detail: [] }))).toBe(
      '创建项目失败，请稍后重试',
    );
    expect(
      createErrorMessage(
        new ApiError(422, {
          detail: [
            {
              loc: ['body', 'plan_finish_date'],
              msg: 'Value error, 计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）',
              type: 'value_error',
            },
          ],
        }),
      ),
    ).toBe('计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）');
    expect(createErrorMessage(new ApiError(401, null))).toBe('登录已失效，请重新登录');
    expect(createErrorMessage(new TypeError('Failed to fetch'))).toBe(
      '无法连接服务器，请检查网络后重试',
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
        project_no: '项目编号不能为空，请填写项目编号（当前为空）',
        name: '项目名称不能为空，请填写项目名称（当前为空）',
        plan_start_date: '计划开始日不能为空',
        plan_finish_date: '计划完成日不能为空',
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
      actual_start_date: null,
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
      plan_start_date: '2026-01-02',
      plan_finish_date: '2026-01-20',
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
      plan_start_date: '2026-01-02',
      plan_finish_date: '2026-01-20',
      next_follow_up: null,
      risk_note: null,
    });
    expect(mockedCreate.mock.calls[0][0]).not.toHaveProperty('actual_finish_date');
  });

  it('maps duplicate and other API errors', async () => {
    mockedCreate.mockReset();
    const form = {
      ...EMPTY_CREATE_FORM,
      project_no: 'P-1',
      name: '项目',
      plan_start_date: '2026-01-02',
      plan_finish_date: '2026-01-20',
    };
    mockedCreate.mockRejectedValueOnce(new ApiError(409, { detail: 'duplicate_project' }));
    await expect(submitCreateProject(form)).resolves.toEqual({
      ok: false,
      error: '该项目编号与型号已存在',
    });
    mockedCreate.mockRejectedValueOnce(new ApiError(422, { detail: 'bad' }));
    await expect(submitCreateProject(form)).resolves.toEqual({
      ok: false,
      error: '创建项目失败，请稍后重试',
    });
    mockedCreate.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(submitCreateProject(form)).resolves.toEqual({
      ok: false,
      error: '无法连接服务器，请检查网络后重试',
    });
  });
});

describe('create 3-step validation', () => {
  it('validates only the fields of each step in order', () => {
    expect(validateCreateStep(1, EMPTY_CREATE_FORM)).toEqual({
      project_no: '项目编号不能为空，请填写项目编号（当前为空）',
      name: '项目名称不能为空，请填写项目名称（当前为空）',
    });
    expect(validateCreateStep(2, EMPTY_CREATE_FORM)).toEqual({
      plan_start_date: '计划开始日不能为空',
      plan_finish_date: '计划完成日不能为空',
    });
    expect(validateCreateStep(3, EMPTY_CREATE_FORM)).toEqual({});

    const base = { ...EMPTY_CREATE_FORM, project_no: 'P-1', name: '项目' };
    expect(
      validateCreateStep(2, {
        ...base,
        plan_start_date: '2026-12-20',
        plan_finish_date: '2026-12-18',
      }),
    ).toEqual({
      plan_finish_date: '计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）',
    });
    expect(
      validateCreateStep(2, {
        ...base,
        plan_start_date: '2026-12-20',
        plan_finish_date: '2026-12-20',
      }),
    ).toEqual({});
    expect(
      validateCreateStep(2, {
        ...base,
        plan_start_date: '2026/12/20',
        plan_finish_date: '2026-12-21',
      }),
    ).toEqual({
      plan_start_date: '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026/12/20」）',
    });
    expect(validateCreateForm(EMPTY_CREATE_FORM)).toMatchObject({
      project_no: expect.any(String),
      name: expect.any(String),
    });
  });

  it('finds the first step with errors and maps fields to focus ids', () => {
    expect(firstCreateErrorStep({})).toBeNull();
    expect(firstCreateErrorStep({ risk_note: 'x' })).toBe(3);
    expect(firstCreateErrorStep({ plan_finish_date: 'x' })).toBe(2);
    expect(firstCreateErrorStep({ name: 'x', plan_finish_date: 'y' })).toBe(1);
    expect(CREATE_STEPS.map((s) => s.name)).toEqual(['基本信息', '负责人与计划', '收尾选填']);
    expect(createStepIndicator(1)).toBe('1/3 基本信息');
    expect(createStepIndicator(2)).toBe('2/3 负责人与计划');
    expect(createStepIndicator(3)).toBe('3/3 收尾选填');
    expect(createFieldIdsForStep(1)).toEqual(['c-project-no', 'c-name', 'c-model']);
    expect(createFieldIdsForStep(2)).toEqual([
      'c-owner-account',
      'c-owner',
      'c-owner-role',
      'c-status',
      'c-plan-start',
      'c-plan-finish',
    ]);
    expect(createFieldIdsForStep(3)).toEqual(['c-next-follow', 'c-risk']);
    expect(CREATE_SUCCESS_TOAST).toBe('已创建，可继续维护节点');
  });

  it('stops at the pair error locally before calling the API and surfaces backend 422 copy', async () => {
    mockedCreate.mockReset();
    await expect(
      submitCreateProject({
        ...EMPTY_CREATE_FORM,
        project_no: 'P-1',
        name: '项目',
        plan_start_date: '2026-12-20',
        plan_finish_date: '2026-12-18',
      }),
    ).resolves.toEqual({
      ok: false,
      fieldErrors: {
        plan_finish_date: '计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）',
      },
    });
    expect(mockedCreate).not.toHaveBeenCalled();
    mockedCreate.mockRejectedValueOnce(
      new ApiError(422, {
        detail: [
          {
            loc: ['body'],
            msg: 'Value error, 计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）',
            type: 'value_error',
          },
        ],
      }),
    );
    await expect(
      submitCreateProject({
        ...EMPTY_CREATE_FORM,
        project_no: 'P-1',
        name: '项目',
        plan_start_date: '2026-12-20',
        plan_finish_date: '2026-12-21',
      }),
    ).resolves.toEqual({
      ok: false,
      error: '计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）',
    });
  });
});

describe('CreateProjectDialog markup', () => {
  it('renders title, close, tabs, step progress, labels and footer on the single tab', () => {
    const html = renderToStaticMarkup(
      <CreateProjectDialog onClose={noop} onChanged={noop} onCreated={noop} />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('class="overlay"');
    expect(html).toContain('dialog create-dialog dialog-centered');
    expect(html).toContain('<h2 id="create-title">创建项目</h2>');
    expect(html).toContain('id="create-ind"');
    expect(html).toContain('1/3 基本信息');
    expect(html).toContain('aria-label="关闭创建项目弹层"');
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(/id="create-tab-single"[^>]*aria-selected="true"[^>]*>单个创建</);
    expect(html).toMatch(/id="create-tab-import"[^>]*aria-selected="false"[^>]*>批量导入</);

    expect(html).toContain('aria-label="创建项目步骤"');
    expect(html.match(/class="step[ "]/g)?.length).toBeGreaterThanOrEqual(3);
    expect(html).toMatch(/class="step is-on" data-step="1" aria-current="step"/);
    expect(html).toContain('data-step="2"');
    expect(html).toContain('data-step="3"');
    expect(html).toContain('id="create-progress"');
    expect(html).toContain('width:33.33%');
    expect(html).toContain('data-pane="1"');
    expect(html).not.toMatch(/data-pane="1"[^>]*hidden/);
    expect(html).toMatch(/data-pane="2"[^>]*hidden/);
    expect(html).toMatch(/data-pane="3"[^>]*hidden/);

    const labels: [string, string][] = [
      ['c-project-no', '项目编号'],
      ['c-name', '项目名称'],
      ['c-model', '型号'],
      ['c-owner-account', '负责人'],
      ['c-owner-role', '岗位'],
      ['c-status', '状态'],
      ['c-plan-start', '计划开始日'],
      ['c-plan-finish', '计划完成日'],
      ['c-next-follow', '下次跟进'],
      ['c-risk', '风险备注'],
    ];
    let last = -1;
    for (const [id, label] of labels) {
      const marker = `for="${id}">${label}`;
      const idx = html.indexOf(marker);
      expect(idx, label).toBeGreaterThan(last);
      last = idx;
    }
    expect(html.match(/<label class="field-label"/g)?.length).toBe(10);
    expect(html.match(/class="req" aria-label="必填">\*<\/span>/g)?.length).toBe(4);
    expect(html.match(/class="opt">选填<\/span>/g)?.length).toBe(6);
    expect(html).toMatch(/for="c-project-no">项目编号<span class="req" aria-label="必填">\*<\/span><\/label>/);
    expect(html).toMatch(/for="c-name">项目名称<span class="req" aria-label="必填">\*<\/span><\/label>/);
    expect(html).toMatch(/for="c-plan-start">计划开始日<span class="req" aria-label="必填">\*<\/span><\/label>/);
    expect(html).toMatch(/for="c-plan-finish">计划完成日<span class="req" aria-label="必填">\*<\/span><\/label>/);
    expect(html.match(/class="date-range-field"/g)?.length).toBe(1);
    expect(html).not.toContain('c-actual-finish');
    expect(html).not.toContain('实际完成日');
    expect(html).toContain('id="c-plan-start"');
    expect(html).toContain('id="c-next-follow"');
    expect(html).toMatch(/id="c-risk"[^>]*rows="2"/);
    expect(html).toMatch(/id="c-risk"[^>]*maxlength="120"/i);
    expect(html).toContain('placeholder="需要关注的交付风险"');
    expect(html).toContain('<span class="sel-txt">进行中</span>');
    expect(html).toMatch(/id="c-status"[^>]*role="combobox"/);
    expect(html).toMatch(/id="c-status-value"[^>]*value="进行中"/);
    expect(html).not.toContain('<select');
    expect(html).not.toContain('<option');
    const tree = createHookHarness(CreateProjectDialog, {
      onClose: noop,
      onChanged: noop,
      onCreated: noop,
    }).tree();
    const statusSelect = collectElements(tree).find(
      (el) => el.type === Select && el.props.id === 'c-status',
    );
    expect(statusSelect).toBeTruthy();
    expect((statusSelect!.props.options as SelectOption[]).map((o) => [o.value, o.label])).toEqual([
      ['进行中', '进行中'],
      ['后续工作', '后续工作'],
      ['暂停中', '暂停中'],
      ['已完成', '已完成'],
      ['停止', '终止'],
    ]);
    expect((html.match(/type="submit"/g) ?? []).length).toBe(1);
    expect(html).toContain('>取消</button>');
    expect(html).toContain('>下一步</button>');
    expect(html).toContain('>创建项目</button>');
    expect(html).not.toContain('>保存</button>');
    expect(html).toMatch(/id="create-prev"[^>]*hidden/);
    expect(html).toMatch(/id="create-submit"[^>]*hidden/);
    expect(html).not.toMatch(/id="create-next"[^>]*hidden/);
    expect(html).toContain('btn btn-primary');
    expect(html).not.toMatch(new RegExp(['输入有误，' + '请检查', '保存失败，' + '请检查填写内容'].join('|')));
  });

  it('exposes 15 owner roles in grouped order and includes changed owner_role in payload', () => {
    expect(OWNER_ROLES).toEqual([
      '产品经理',
      '产品总监',
      '项目经理',
      '项目经理助理',
      '交付经理',
      '部门经理',
      '结构工程师',
      '硬件开发工程师',
      '嵌入式软件工程师',
      '嵌入式开发工程师',
      'PCB工程师',
      '生产总监',
      '生产经理',
      '品质主管',
      '仓库主管',
    ]);
    const { body, errors } = buildCreatePayload({
      ...EMPTY_CREATE_FORM,
      project_no: 'P-3',
      name: '岗位项目',
      owner_role: '项目经理',
      plan_start_date: '2026-01-02',
      plan_finish_date: '2026-01-20',
    });
    expect(errors).toEqual({});
    expect(body?.owner_role).toBe('项目经理');
    const html = renderToStaticMarkup(
      <CreateProjectDialog onClose={noop} onChanged={noop} onCreated={noop} />,
    );
    expect(html).toMatch(/id="c-owner-role"[^>]*role="combobox"/);
    expect(html).toContain('<span class="sel-txt">产品经理</span>');
    expect(html).toMatch(/id="c-owner-role-value"[^>]*value="产品经理"/);
    expect(html).not.toContain('<select');
    expect(html).not.toContain('<option');
    const tree = createHookHarness(CreateProjectDialog, {
      onClose: noop,
      onChanged: noop,
      onCreated: noop,
    }).tree();
    const picker = collectElements(tree).find((el) => el.type === OwnerPicker);
    expect(picker?.props.roleId).toBe('c-owner-role');
    expect(picker?.props.defaultRole).toBe('产品经理');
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

describe('CreateProjectDialog required plan date clear paths', () => {
  function byId(tree: Parameters<typeof collectElements>[0], id: string) {
    return collectElements(tree).find((el) => el.props.id === id);
  }

  function mountAtStep2(noopFn: () => void) {
    const h = createHookHarness(CreateProjectDialog, {
      onClose: noopFn,
      onChanged: noopFn,
      onCreated: noopFn,
    });
    (byId(h.tree(), 'c-project-no')!.props.onChange as (event: unknown) => void)({
      target: { value: 'P-1' },
    });
    (byId(h.tree(), 'c-name')!.props.onChange as (event: unknown) => void)({
      target: { value: '项目' },
    });
    h.render();
    (byId(h.tree(), 'create-next')!.props.onClick as () => void)();
    h.render();
    const range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    (range!.props.onChangeStart as (v: string) => void)('2026-12-01');
    (range!.props.onChangeEnd as (v: string) => void)('2026-12-15');
    h.render();
    return h;
  }

  function expectStillStep2(h: { tree: () => React.ReactNode }) {
    const pane2 = collectElements(h.tree()).find((el) => el.props['data-pane'] === '2');
    const pane3 = collectElements(h.tree()).find((el) => el.props['data-pane'] === '3');
    expect(pane2?.props.hidden).toBe(false);
    expect(pane3?.props.hidden).toBe(true);
  }

  it('manual clear and blur shows original required messages, clears form values and blocks Next', () => {
    const h = mountAtStep2(noop);
    let range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    (range!.props.onChangeStart as (v: string) => void)('');
    (range!.props.onBlurStart as () => void)();
    h.render();
    range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(range?.props.start).toBe('');
    expect(range?.props.errorStart).toBe('计划开始日不能为空');
    (byId(h.tree(), 'create-next')!.props.onClick as () => void)();
    h.render();
    expectStillStep2(h);
    expect(
      collectElements(h.tree()).find((el) => el.type === DateRangeField)?.props.errorStart,
    ).toBe('计划开始日不能为空');

    range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    (range!.props.onChangeStart as (v: string) => void)('2026-12-01');
    h.render();
    range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(range?.props.errorStart).toBeUndefined();
    (range!.props.onChangeEnd as (v: string) => void)('');
    (range!.props.onBlurEnd as () => void)();
    h.render();
    range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(range?.props.end).toBe('');
    expect(range?.props.errorEnd).toBe('计划完成日不能为空');
    (byId(h.tree(), 'create-next')!.props.onClick as () => void)();
    h.render();
    expectStillStep2(h);
  });

  it('quick clear emits empty values with both original required messages and blocks Next', () => {
    const h = mountAtStep2(noop);
    const range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    // DateRangeField quick clear commits both empty values without blur.
    (range!.props.onChangeStart as (v: string) => void)('');
    (range!.props.onChangeEnd as (v: string) => void)('');
    h.render();
    const cleared = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(cleared?.props.start).toBe('');
    expect(cleared?.props.end).toBe('');
    expect(cleared?.props.errorStart).toBe('计划开始日不能为空');
    expect(cleared?.props.errorEnd).toBe('计划完成日不能为空');
    (byId(h.tree(), 'create-next')!.props.onClick as () => void)();
    h.render();
    expectStillStep2(h);
  });

  it('keeps the existing invalid-format message after invalid blur', () => {
    const h = mountAtStep2(noop);
    const range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    (range!.props.onChangeStart as (v: string) => void)('2026-02-30');
    (range!.props.onBlurStart as () => void)();
    h.render();
    expect(
      collectElements(h.tree()).find((el) => el.type === DateRangeField)?.props.errorStart,
    ).toBe('日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-02-30」）');
    (byId(h.tree(), 'create-next')!.props.onClick as () => void)();
    h.render();
    expectStillStep2(h);
  });
});

