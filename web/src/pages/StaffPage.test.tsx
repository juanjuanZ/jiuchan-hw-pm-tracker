import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import staffPageSource from './StaffPage.tsx?raw';
import {
  ApiError,
  createStaff,
  createStaffAccount,
  getStaffImportTemplate,
  importStaff,
  linkStaffAccount,
  listAccounts,
  listStaff,
  previewStaffImport,
  updateStaff,
} from '../api/client';
import type {
  Account,
  Staff,
  StaffImportPreview,
  StaffImportResult,
  StaffListResponse,
} from '../api/types';
import Select, { type SelectOption } from '../components/Select';
import { collectElements, createHookHarness, type TestElement } from '../test-utils/hookHarness';
import StaffPage, {
  EMPTY_STAFF_FILTERS,
  STAFF_DISABLE_ACCOUNT_TOAST,
  STAFF_IMPORT_NOTE,
  STAFF_LINK_CHANGE_NOTE,
  STAFF_PAGE_SIZE,
  STAFF_REVEAL_NOTE,
  STAFF_ROW_ACCOUNT_HINT,
  STAFF_SEARCH_DEBOUNCE_MS,
  STAFF_SYNC_HINT,
  StaffAccountDialog,
  StaffFormDialog,
  StaffImportDialog,
  StaffImportInvalidTable,
  StaffTable,
  buildStaffCreate,
  buildStaffQuery,
  buildStaffUpdate,
  changeStaffFilters,
  downloadStaffTemplateAction,
  hasActiveStaffFilters,
  importStaffAction,
  isStaffImportFile,
  linkStaffAccountAction,
  openStaffAccountAction,
  previewStaffImportAction,
  saveStaffAction,
  setStaffStatusAction,
  staffAccountOptions,
  staffCountText,
  staffErrorMessage,
  staffFormFrom,
  staffImportInvalidRows,
  staffImportValidRows,
  staffPageCount,
  staffStatusBadgeClass,
  staffStatusLabel,
  validateStaffForm,
} from './StaffPage';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    listStaff: vi.fn(),
    listAccounts: vi.fn(),
    createStaff: vi.fn(),
    updateStaff: vi.fn(),
    createStaffAccount: vi.fn(),
    linkStaffAccount: vi.fn(),
    previewStaffImport: vi.fn(),
    importStaff: vi.fn(),
    getStaffImportTemplate: vi.fn(),
  };
});

const mockedListStaff = vi.mocked(listStaff);
const mockedListAccounts = vi.mocked(listAccounts);
const mockedCreateStaff = vi.mocked(createStaff);
const mockedUpdateStaff = vi.mocked(updateStaff);
const mockedCreateAccount = vi.mocked(createStaffAccount);
const mockedLinkAccount = vi.mocked(linkStaffAccount);
const mockedPreview = vi.mocked(previewStaffImport);
const mockedImport = vi.mocked(importStaff);
const mockedTemplate = vi.mocked(getStaffImportTemplate);

beforeEach(() => {
  mockedListStaff.mockReset();
  mockedListAccounts.mockReset();
  mockedCreateStaff.mockReset();
  mockedUpdateStaff.mockReset();
  mockedCreateAccount.mockReset();
  mockedLinkAccount.mockReset();
  mockedPreview.mockReset();
  mockedImport.mockReset();
  mockedTemplate.mockReset();
  mockedListStaff.mockResolvedValue(listResponse([staff()]));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function staff(overrides: Partial<Staff> = {}): Staff {
  return {
    id: 1,
    name: '张三',
    department: '研发部',
    job_role: '嵌入式软件工程师',
    system_role: 'member',
    status: 'active',
    dingtalk_userid: 'ding-1',
    email: null,
    account_id: null,
    account_username: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function account(overrides: Partial<Account> = {}): Account {
  return {
    id: 11,
    username: 'zhangsan',
    display_name: '张三',
    job_role: '嵌入式软件工程师',
    role: 'member',
    is_active: true,
    must_change_password: false,
    last_login_at: null,
    ...overrides,
  };
}

function listResponse(
  items: Staff[],
  overrides: Partial<StaffListResponse> = {},
): StaffListResponse {
  return {
    items,
    total: items.length,
    page: 1,
    page_size: STAFF_PAGE_SIZE,
    departments: ['研发部', '产品部'],
    job_roles: ['嵌入式软件工程师', '产品经理'],
    ...overrides,
  };
}

function preview(overrides: Partial<StaffImportPreview> = {}): StaffImportPreview {
  return {
    total: 5,
    to_create: 2,
    to_update: 1,
    to_left: 1,
    invalid: [{ row: 3, reason: '姓名为空' }],
    ...overrides,
  };
}

function importResult(overrides: Partial<StaffImportResult> = {}): StaffImportResult {
  return {
    created: 2,
    updated: 1,
    left: 1,
    unchanged: 1,
    total: 5,
    invalid: [{ row: 3, reason: '姓名为空' }],
    ...overrides,
  };
}

async function flush() {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

function byId(tree: TestElement, id: string): TestElement {
  const el = collectElements(tree).find((item) => item.props.id === id);
  if (!el) throw new Error(`element #${id} not found`);
  return el;
}

function byType<T>(tree: TestElement, type: T): TestElement {
  const el = collectElements(tree).find((item) => item.type === type);
  if (!el) throw new Error('component not found');
  return el;
}

function buttonByText(tree: TestElement, text: string): TestElement {
  const el = collectElements(tree).find(
    (item) => item.type === 'button' && item.props.children === text,
  );
  if (!el) throw new Error(`button not found: ${text}`);
  return el;
}

function click(el: TestElement) {
  (el.props.onClick as ((event?: unknown) => void) | undefined)?.({
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    target: {},
    currentTarget: {},
  });
}

function changeValue(el: TestElement, value: string) {
  (el.props.onChange as ((event: unknown) => void) | undefined)?.({
    target: { value },
    currentTarget: { value },
  });
}

function selectOptions(tree: TestElement, id: string): SelectOption[] {
  const select = collectElements(tree).find(
    (el) => el.type === Select && el.props.id === id,
  );
  if (!select) throw new Error(`select not found: ${id}`);
  return select.props.options as SelectOption[];
}

function pageHarness(props: Parameters<typeof StaffPage>[0] = {}) {
  const h = createHookHarness(StaffPage, props);
  return h;
}

async function mountPage(props: Parameters<typeof StaffPage>[0] = {}) {
  const h = pageHarness(props);
  h.runEffects();
  await flush();
  h.render();
  return h;
}

describe('staff helpers and actions', () => {
  it('maps status labels/badges, messages, counts and filter queries', () => {
    expect(staffStatusLabel('active')).toBe('在职');
    expect(staffStatusLabel('left')).toBe('离职');
    expect(staffStatusLabel('disabled')).toBe('停用');
    expect(staffStatusBadgeClass('active')).toBe('st-run');
    expect(staffStatusBadgeClass('disabled')).toBe('st-pause');
    expect(staffCountText(12)).toBe('共 12 名人员');
    expect(staffPageCount(45)).toBe(3);
    expect(staffPageCount(0)).toBe(1);
    expect(STAFF_IMPORT_NOTE).toContain('3 部门在职名单');
    expect(STAFF_IMPORT_NOTE).toContain('姓名/部门/岗位/在职状态/钉钉 userid');
    expect(STAFF_SYNC_HINT).toBe('钉钉接口待接入，请用导入名单文件');
    expect(STAFF_REVEAL_NOTE).toBe('一次性初始口令请通过二妹私线 0600 交本人，登录后必须修改');
    expect(STAFF_ROW_ACCOUNT_HINT).toBe('账号需到账号管理处理');
  });

  it('builds queries, resets page on filter changes and detects active filters', () => {
    expect(buildStaffQuery(EMPTY_STAFF_FILTERS)).toEqual({ page: 1, page_size: STAFF_PAGE_SIZE });
    const filtered = changeStaffFilters(
      { ...EMPTY_STAFF_FILTERS, page: 3 },
      { q: ' 张 ', status: 'left', department: '研发部' },
    );
    expect(filtered.page).toBe(1);
    expect(buildStaffQuery(filtered)).toEqual({
      q: '张',
      status: 'left',
      department: '研发部',
      page: 1,
      page_size: STAFF_PAGE_SIZE,
    });
    expect(hasActiveStaffFilters(EMPTY_STAFF_FILTERS)).toBe(false);
    expect(hasActiveStaffFilters(EMPTY_STAFF_FILTERS, '张')).toBe(true);
    expect(hasActiveStaffFilters({ ...EMPTY_STAFF_FILTERS, job_role: '产品经理' })).toBe(true);
  });

  it('maps backend errors to readable Chinese with 401/403 handling', () => {
    expect(staffErrorMessage(new ApiError(401, { detail: 'x' }), '失败')).toBe(
      '登录已失效，请重新登录',
    );
    expect(staffErrorMessage(new ApiError(403, { detail: 'forbidden' }), '失败')).toBe(
      '无权限修改',
    );
    expect(
      staffErrorMessage(new ApiError(400, { detail: '表头缺少姓名列' }), '失败'),
    ).toBe('表头缺少姓名列');
    expect(
      staffErrorMessage(new ApiError(409, { detail: 'staff_already_has_account' }), '失败'),
    ).toBe('该人员已开通账号，请使用「查看账号」');
    expect(
      staffErrorMessage(
        new ApiError(422, {
          detail: [{ loc: [], msg: '字段不合法', type: 'value_error' }],
        }),
        '失败',
      ),
    ).toBe('字段不合法');
    expect(staffErrorMessage(new ApiError(500, { detail: 'boom' }), '失败')).toBe('失败');
    expect(staffErrorMessage(new Error('network'), '失败')).toBe('失败');
  });

  it('validates/creates/updates staff forms and keeps backend reasons', async () => {
    expect(validateStaffForm({ ...EMPTY_STAFF_FILTERS, name: '', department: '', job_role: '', status: 'active', email: '' }).name).toContain('显示名不能为空');
    const tooLong = validateStaffForm({
      name: '甲'.repeat(65),
      department: '',
      job_role: '',
      status: 'active',
      email: '',
    });
    expect(tooLong.name).toContain('显示名不能超过 64 个字符');

    expect(buildStaffCreate({ name: ' 张三 ', department: '', job_role: ' 产品经理 ', status: 'active', email: '' })).toEqual({
      body: { name: '张三', job_role: '产品经理', status: 'active' },
    });
    expect(buildStaffUpdate({ name: '张三', department: '', job_role: '', status: 'left', email: '' })).toEqual({
      body: { name: '张三', department: '', job_role: '', status: 'left', email: null },
    });
    expect(staffFormFrom(staff())).toEqual({
      name: '张三',
      department: '研发部',
      job_role: '嵌入式软件工程师',
      status: 'active',
      email: '',
    });

    mockedCreateStaff.mockResolvedValue({ staff: staff({ id: 5 }) });
    const created = await saveStaffAction('create', null, {
      name: '李四',
      department: '产品部',
      job_role: '产品经理',
      status: 'active',
      email: '',
    });
    expect(created).toEqual({ ok: true, staff: staff({ id: 5 }), message: '已新增人员' });
    expect(mockedCreateStaff).toHaveBeenCalledWith({
      name: '李四',
      department: '产品部',
      job_role: '产品经理',
      status: 'active',
    });

    mockedUpdateStaff.mockResolvedValue({ staff: staff({ status: 'disabled' }) });
    const updated = await saveStaffAction('edit', staff(), {
      name: '张三',
      department: '研发部',
      job_role: '嵌入式软件工程师',
      status: 'disabled',
      email: '',
    });
    expect(updated.ok).toBe(true);
    expect(mockedUpdateStaff).toHaveBeenCalledWith(1, {
      name: '张三',
      department: '研发部',
      job_role: '嵌入式软件工程师',
      status: 'disabled',
      email: null,
    });

    mockedUpdateStaff.mockRejectedValueOnce(
      new ApiError(409, { detail: '该显示名已存在' }),
    );
    const failed = await saveStaffAction('edit', staff(), {
      name: '张三',
      department: '',
      job_role: '',
      status: 'active',
      email: '',
    });
    expect(failed).toEqual({ ok: false, error: '该显示名已存在' });
  });

  it('disables/enables staff status and signals account is not auto-disabled', async () => {
    const linked = staff({ account_id: 11, account_username: 'zhangsan' });
    mockedUpdateStaff.mockResolvedValueOnce({ staff: { ...linked, status: 'disabled' } });
    const disabled = await setStaffStatusAction(linked, 'disabled');
    expect(disabled).toEqual({
      ok: true,
      staff: { ...linked, status: 'disabled' },
      message: STAFF_DISABLE_ACCOUNT_TOAST,
    });
    expect(disabled.ok && disabled.message).toContain('账号未自动停用，需到账号管理处理');

    mockedUpdateStaff.mockResolvedValueOnce({ staff: staff({ status: 'disabled' }) });
    const disabledUnlinked = await setStaffStatusAction(staff(), 'disabled');
    expect(disabledUnlinked).toEqual({
      ok: true,
      staff: staff({ status: 'disabled' }),
      message: '已停用',
    });

    mockedUpdateStaff.mockResolvedValueOnce({ staff: staff({ status: 'active' }) });
    const enabled = await setStaffStatusAction(staff({ status: 'left' }), 'active');
    expect(enabled).toEqual({ ok: true, staff: staff({ status: 'active' }), message: '已启用' });

    mockedUpdateStaff.mockRejectedValueOnce(new ApiError(403, { detail: 'forbidden' }));
    expect(await setStaffStatusAction(staff(), 'disabled')).toEqual({
      ok: false,
      error: '无权限修改',
    });
  });

  it('opens and links accounts with readable failures', async () => {
    mockedCreateAccount.mockResolvedValue({
      account: account(),
      initial_password: 'OneTime#123',
      staff: staff({ account_id: 11, account_username: 'zhangsan' }),
    });
    const opened = await openStaffAccountAction(staff());
    expect(opened).toEqual({
      ok: true,
      account: account(),
      initialPassword: 'OneTime#123',
      staff: staff({ account_id: 11, account_username: 'zhangsan' }),
    });
    expect(mockedCreateAccount).toHaveBeenCalledWith(1);

    mockedCreateAccount.mockRejectedValueOnce(
      new ApiError(409, { detail: 'staff_already_has_account' }),
    );
    expect(await openStaffAccountAction(staff())).toEqual({
      ok: false,
      error: '该人员已开通账号，请使用「查看账号」',
    });

    expect(await linkStaffAccountAction(1, null)).toEqual({
      ok: false,
      error: '请选择要关联的账号',
    });
    mockedLinkAccount.mockResolvedValue({
      staff: staff({ account_id: 11, account_username: 'zhangsan' }),
    });
    expect(await linkStaffAccountAction(1, 11)).toEqual({
      ok: true,
      staff: staff({ account_id: 11, account_username: 'zhangsan' }),
      message: '已关联账号',
    });
    expect(mockedLinkAccount).toHaveBeenCalledWith(1, 11);

    mockedLinkAccount.mockRejectedValueOnce(
      new ApiError(409, { detail: 'account_linked_other' }),
    );
    expect(await linkStaffAccountAction(1, 12)).toEqual({
      ok: false,
      error: '该账号已关联其他人员，请另选账号',
    });
  });

  it('orders account options, prioritizes current/unlinked and disables accounts linked to others', () => {
    const current = staff({ id: 1, account_id: 11, account_username: 'zhangsan' });
    const accounts = [
      account({ id: 12, username: 'lisi', display_name: '李四' }),
      account({ id: 13, username: 'wangwu', display_name: '王五' }),
      account({ id: 11, username: 'zhangsan', display_name: '张三' }),
      account({ id: 14, username: 'zhaoliu', display_name: '赵六' }),
    ];
    const linked = new Map<number, { id: number; name: string }>([
      [13, { id: 2, name: '陈七' }],
      [11, { id: 1, name: '张三' }],
    ]);
    const options = staffAccountOptions(accounts, current, linked, '');
    expect(options[0]).toEqual({ value: '', label: '请选择账号' });
    expect(options[1].value).toBe('11');
    expect(options[1].label).toContain('当前关联');
    expect(options[2].value).toBe('12');
    expect(options[3].value).toBe('14');
    expect(options[4].value).toBe('13');
    expect(options[4].disabled).toBe(true);
    expect(options[4].label).toContain('已关联：陈七');

    const searched = staffAccountOptions(accounts, staff(), linked, '王五');
    expect(searched).toHaveLength(2);
    expect(searched[1].value).toBe('13');
  });

  it('handles import file types, previews, imports and template downloads', async () => {
    expect(isStaffImportFile('staff.xlsx')).toBe(true);
    expect(isStaffImportFile('STAFF.XLSM')).toBe(true);
    expect(isStaffImportFile('staff.csv')).toBe(true);
    expect(isStaffImportFile('staff.txt')).toBe(false);
    expect(isStaffImportFile('.xlsx')).toBe(false);

    const file = { name: 'staff.xlsx' } as File;
    mockedPreview.mockResolvedValueOnce(preview());
    expect(await previewStaffImportAction(file)).toEqual({ ok: true, preview: preview() });
    expect(staffImportValidRows(preview())).toBe(4);
    expect(staffImportInvalidRows(preview().invalid)).toEqual([
      { label: '第 3 行', reason: '姓名为空', row: 3 },
    ]);

    mockedPreview.mockRejectedValueOnce(
      new ApiError(400, { detail: '缺少必需表头：姓名' }),
    );
    expect(await previewStaffImportAction(file)).toEqual({
      ok: false,
      error: '缺少必需表头：姓名',
    });

    mockedImport.mockResolvedValueOnce(importResult());
    expect(await importStaffAction(file)).toEqual({ ok: true, result: importResult() });
    expect(mockedImport).toHaveBeenCalledWith(file);
    mockedImport.mockRejectedValueOnce(new ApiError(400, { detail: '文件为空' }));
    expect(await importStaffAction(file)).toEqual({ ok: false, error: '文件为空' });

    const download = vi.fn();
    const blob = {} as Blob;
    mockedTemplate.mockResolvedValueOnce({ blob, filename: 'staff-import-template.xlsx' });
    expect(await downloadStaffTemplateAction(download)).toEqual({
      ok: true,
      filename: 'staff-import-template.xlsx',
    });
    expect(download).toHaveBeenCalledWith(blob, 'staff-import-template.xlsx');

    mockedTemplate.mockResolvedValueOnce({ blob, filename: null });
    expect(await downloadStaffTemplateAction(download)).toEqual({
      ok: true,
      filename: 'staff-import-template.xlsx',
    });
    mockedTemplate.mockRejectedValueOnce(new ApiError(500, { detail: 'x' }));
    expect(await downloadStaffTemplateAction(download)).toEqual({
      ok: false,
      error: '模板下载失败，请重试',
    });
  });

  it('keeps one-time password out of browser persistence in source', () => {
    expect(staffPageSource).not.toMatch(/localStorage|sessionStorage|document\.cookie/);
  });
});

describe('StaffTable', () => {
  it('renders columns, status badges, linked accounts, hints and row actions', () => {
    const html = renderToStaticMarkup(
      <StaffTable
        staff={[
          staff(),
          staff({
            id: 2,
            name: '李四',
            status: 'left',
            account_id: 11,
            account_username: 'lisi',
          }),
          staff({
            id: 3,
            name: '王五',
            job_role: '',
            system_role: null,
            status: 'disabled',
            account_id: 12,
            account_username: 'wangwu',
          }),
        ]}
      />,
    );
    expect(html).toContain('人员列表');
    for (const col of ['显示名', '部门', '岗位', '在职状态', '关联账号', '操作']) {
      expect(html).toContain(col);
    }
    expect(html).toContain('张三');
    expect(html).toContain('嵌入式软件工程师');
    expect(html).toContain('在职');
    expect(html).toContain('离职');
    expect(html).toContain('停用');
    expect(html).toContain('未开通');
    expect(html).toContain('lisi');
    expect(html).toContain('wangwu');
    expect(html.match(/class="badge st-run"/g)?.length).toBe(1);
    expect(html.match(/class="badge st-stop"/g)?.length).toBe(1);
    expect(html.match(/class="badge st-pause"/g)?.length).toBe(1);
    expect(html).toContain(STAFF_ROW_ACCOUNT_HINT);
    expect(html.match(/账号需到账号管理处理/g)?.length).toBe(2);
    expect(html).toContain('title="系统角色：member"');
    expect(html).toContain('—');
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('>null<');
    expect(html).toContain('>开通账号<');
    expect(html.match(/>查看账号</g)?.length).toBe(2);
    expect(html).toContain('>编辑<');
    expect(html).toContain('>停用<');
    expect(html).toContain('>启用<');
    expect(html).not.toContain('删除');
  });

  it('does not show the account hint for active linked staff', () => {
    const html = renderToStaticMarkup(
      <StaffTable staff={[staff({ account_id: 11, account_username: 'zhangsan' })]} />,
    );
    expect(html).not.toContain(STAFF_ROW_ACCOUNT_HINT);
  });
});

describe('StaffFormDialog', () => {
  it('renders required display name, free-text job hint and active default', () => {
    const html = renderToStaticMarkup(
      <StaffFormDialog
        mode="create"
        values={{ name: '', department: '', job_role: '', status: 'active', email: '' }}
        onChange={() => {}}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    );
    expect(html).toContain('aria-label="新增人员"');
    expect(html).toContain('显示名');
    expect(html).toContain('按钉钉原始岗位名称填写');
    expect(html).toContain('在职');
  });

  it('validates required name and length before submitting', () => {
    const onChange = vi.fn();
    const onSubmit = vi.fn();
    const h = createHookHarness(StaffFormDialog, {
      mode: 'create',
      values: { name: '', department: '', job_role: '', status: 'active', email: '' },
      onChange,
      onCancel: () => {},
      onSubmit,
    });
    const form = byType(h.tree(), 'form');
    (form.props.onSubmit as (event: unknown) => void)({ preventDefault: vi.fn() });
    h.render();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(h.tree())).toContain('显示名不能为空');

    const longH = createHookHarness(StaffFormDialog, {
      mode: 'edit',
      staff: staff(),
      values: { name: '甲'.repeat(65), department: '', job_role: '', status: 'active', email: '' },
      onChange,
      onCancel: () => {},
      onSubmit,
    });
    const longForm = byType(longH.tree(), 'form');
    (longForm.props.onSubmit as (event: unknown) => void)({ preventDefault: vi.fn() });
    longH.render();
    expect(renderToStaticMarkup(longH.tree())).toContain('显示名不能超过 64 个字符');
    expect(onSubmit).not.toHaveBeenCalled();

    const validOnChange = vi.fn();
    const validSubmit = vi.fn();
    const validH = createHookHarness(StaffFormDialog, {
      mode: 'create',
      values: { name: '张三', department: '', job_role: '', status: 'active', email: '' },
      onChange: validOnChange,
      onCancel: () => {},
      onSubmit: validSubmit,
    });
    const validForm = byType(validH.tree(), 'form');
    (validForm.props.onSubmit as (event: unknown) => void)({ preventDefault: vi.fn() });
    validH.render();
    expect(validSubmit).toHaveBeenCalledTimes(1);
  });

  it('shows server error and keeps form values', () => {
    const html = renderToStaticMarkup(
      <StaffFormDialog
        mode="edit"
        staff={staff()}
        values={{ name: '张三', department: '研发部', job_role: '岗位', status: 'disabled', email: '' }}
        error="名称已存在"
        onChange={() => {}}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    );
    expect(html).toContain('名称已存在');
    expect(html).toContain('value="张三"');
    expect(html).toContain('编辑人员');
  });
});

describe('StaffAccountDialog', () => {
  const accounts = [
    account(),
    account({ id: 12, username: 'lisi', display_name: '李四' }),
    account({ id: 13, username: 'wangwu', display_name: '王五' }),
  ];

  it('defaults to creating an account and explains generated username and one-time password', () => {
    const html = renderToStaticMarkup(
      <StaffAccountDialog staff={staff()} accounts={accounts} onClose={() => {}} />,
    );
    expect(html).toContain('aria-label="开通账号"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('新建账号');
    expect(html).toContain('关联已有账号');
    expect(html).toContain('自动生成用户名和一次性初始口令');
    expect(html).toContain('成员（member）');
    expect(html).toContain('首次登录必须修改密码');
    expect(html).toContain('确认开通');
  });

  it('creates account, reveals one-time password once and never persists it', async () => {
    mockedCreateAccount.mockResolvedValue({
      account: account({ id: 11, username: 'zhangsan' }),
      initial_password: 'Temp#998877',
      staff: staff({ account_id: 11, account_username: 'zhangsan' }),
    });
    const onChanged = vi.fn();
    const onToast = vi.fn();
    const onClose = vi.fn();
    const props = {
      staff: staff(),
      accounts,
      onClose,
      onChanged,
      onToast,
    };
    const h = createHookHarness(StaffAccountDialog, props);
    click(buttonByText(h.tree(), '确认开通'));
    await flush();
    h.render();
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('账号已开通');
    expect(html).toContain('zhangsan');
    expect(html).toContain('Temp#998877');
    expect(html).toContain(STAFF_REVEAL_NOTE);
    expect(html).toContain('仅显示这一次');
    expect(onChanged).toHaveBeenCalledWith('已开通账号');
    expect(onClose).not.toHaveBeenCalled();

    const reopened = renderToStaticMarkup(
      <StaffAccountDialog
        staff={staff({ account_id: 11, account_username: 'zhangsan' })}
        accounts={accounts}
        onClose={() => {}}
      />,
    );
    expect(reopened).not.toContain('Temp#998877');
    expect(staffPageSource).not.toMatch(/initial_password.*localStorage/);
  });

  it('shows readable 409 reason inside dialog without closing when opening fails', async () => {
    mockedCreateAccount.mockRejectedValue(
      new ApiError(409, { detail: 'staff_already_has_account' }),
    );
    const h = createHookHarness(StaffAccountDialog, {
      staff: staff(),
      accounts,
      onClose: vi.fn(),
    });
    click(buttonByText(h.tree(), '确认开通'));
    await flush();
    h.render();
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('该人员已开通账号，请使用「查看账号」');
    expect(html).toContain('确认开通');
    expect(html).not.toContain('pwd-reveal');
  });

  it('switches to linking existing accounts, searches, disables other-linked accounts and links', async () => {
    mockedLinkAccount.mockResolvedValue({
      staff: staff({ account_id: 11, account_username: 'zhangsan' }),
    });
    const onChanged = vi.fn();
    const onClose = vi.fn();
    const h = createHookHarness(StaffAccountDialog, {
      staff: staff(),
      accounts,
      linkedByAccount: new Map([[13, { id: 9, name: '陈七' }]]),
      onChanged,
      onClose,
    });
    click(buttonByText(h.tree(), '关联已有账号'));
    h.render();
    expect(renderToStaticMarkup(h.tree())).toContain('选择已有账号关联到「张三」');
    changeValue(byId(h.tree(), 'staff-account-search'), '李四');
    h.render();
    let options = selectOptions(h.tree(), 'staff-account-select');
    expect(options.map((o) => o.label).join('|')).toContain('lisi（李四）');
    expect(options.some((o) => o.label.includes('wangwu'))).toBe(false);

    changeValue(byId(h.tree(), 'staff-account-search'), '');
    h.render();
    options = selectOptions(h.tree(), 'staff-account-select');
    const other = options.find((o) => o.value === '13');
    expect(other?.disabled).toBe(true);
    expect(other?.label).toContain('已关联：陈七');

    const select = collectElements(h.tree()).find(
      (el) => el.type === Select && el.props.id === 'staff-account-select',
    );
    (select!.props.onChange as (value: string) => void)('11');
    h.render();
    click(buttonByText(h.tree(), '关联账号'));
    await flush();
    expect(mockedLinkAccount).toHaveBeenCalledWith(1, 11);
    expect(onChanged).toHaveBeenCalledWith('已关联账号');
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps selection and shows reason when link returns 409', async () => {
    mockedLinkAccount.mockRejectedValue(
      new ApiError(409, { detail: 'account_linked_other' }),
    );
    const onClose = vi.fn();
    const h = createHookHarness(StaffAccountDialog, {
      staff: staff(),
      accounts,
      linkedByAccount: new Map([[11, { id: 9, name: '陈七' }]]),
      onClose,
    });
    click(buttonByText(h.tree(), '关联已有账号'));
    h.render();
    const select = collectElements(h.tree()).find(
      (el) => el.type === Select && el.props.id === 'staff-account-select',
    );
    (select!.props.onChange as (value: string) => void)('12');
    h.render();
    click(buttonByText(h.tree(), '关联账号'));
    await flush();
    h.render();
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('该账号已关联其他人员，请另选账号');
    expect(html).toContain('lisi（李四）');
    expect(mockedLinkAccount).toHaveBeenCalledWith(1, 12);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('view mode shows account fields, navigates to account management and changes link', async () => {
    const linkedStaff = staff({ account_id: 11, account_username: 'zhangsan' });
    const current = account({
      id: 11,
      username: 'zhangsan',
      display_name: '张三',
      role: 'member',
      is_active: true,
      must_change_password: true,
    });
    const html = renderToStaticMarkup(
      <StaffAccountDialog
        staff={linkedStaff}
        accounts={[current, ...accounts.slice(1)]}
        linkedByAccount={new Map([[11, { id: 1, name: '张三' }], [13, { id: 9, name: '陈七' }]])}
        onClose={() => {}}
        onNavigateAccounts={() => {}}
      />,
    );
    expect(html).toContain('查看账号');
    expect(html).toContain('用户名');
    expect(html).toContain('zhangsan');
    expect(html).toContain('显示名');
    expect(html).toContain('成员');
    expect(html).toContain('账号状态');
    expect(html).toContain('启用');
    expect(html).toContain('首次登录需改密');
    expect(html).toContain('是');
    expect(html).toContain('到账号管理');
    expect(html).toContain('改关联');

    const onNavigateAccounts = vi.fn();
    const onClose = vi.fn();
    const h = createHookHarness(StaffAccountDialog, {
      staff: linkedStaff,
      accounts: [current, ...accounts.slice(1)],
      linkedByAccount: new Map([[11, { id: 1, name: '张三' }], [13, { id: 9, name: '陈七' }]]),
      onClose,
      onNavigateAccounts,
    });
    click(buttonByText(h.tree(), '到账号管理'));
    expect(onNavigateAccounts).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    const h2 = createHookHarness(StaffAccountDialog, {
      staff: linkedStaff,
      accounts: [current, ...accounts.slice(1)],
      linkedByAccount: new Map([[11, { id: 1, name: '张三' }], [13, { id: 9, name: '陈七' }]]),
      onClose: vi.fn(),
    });
    click(buttonByText(h2.tree(), '改关联'));
    h2.render();
    const linkHtml = renderToStaticMarkup(h2.tree());
    expect(linkHtml).toContain(STAFF_LINK_CHANGE_NOTE);
    expect(linkHtml).toContain('旧账号只会解除关联，不会停用');
    expect(linkHtml).toContain('返回查看');

    mockedLinkAccount.mockResolvedValue({
      staff: staff({ account_id: 12, account_username: 'lisi' }),
    });
    const select = collectElements(h2.tree()).find(
      (el) => el.type === Select && el.props.id === 'staff-account-select',
    );
    (select!.props.onChange as (value: string) => void)('12');
    h2.render();
    click(buttonByText(h2.tree(), '关联账号'));
    await flush();
    expect(mockedLinkAccount).toHaveBeenCalledWith(1, 12);
  });
});

describe('StaffImportDialog', () => {
  it('renders note, template download, file accept and disabled confirm initially', () => {
    const html = renderToStaticMarkup(<StaffImportDialog onClose={() => {}} />);
    expect(html).toContain('aria-label="导入名单"');
    expect(html).toContain(STAFF_IMPORT_NOTE);
    expect(html).toContain('下载导入模板');
    expect(html).toContain('accept=".xlsx,.xlsm,.csv"');
    expect(html.match(/确认导入/g)?.length).toBeGreaterThan(0);
    expect(html).toMatch(/disabled=""[^>]*>确认导入</);
  });

  it('downloads template through authenticated client and uses filename', async () => {
    const blob = {} as Blob;
    mockedTemplate.mockResolvedValue({ blob, filename: 'staff-import-template.xlsx' });
    const download = vi.fn();
    const onToast = vi.fn();
    const h = createHookHarness(StaffImportDialog, {
      onClose: vi.fn(),
      onToast,
      downloadTemplate: download,
    });
    click(buttonByText(h.tree(), '下载导入模板'));
    await flush();
    expect(mockedTemplate).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith(blob, 'staff-import-template.xlsx');
    expect(onToast).toHaveBeenCalledWith('已下载模板 staff-import-template.xlsx');
  });

  it('previews selected file without writing, then confirms import and shows result/invalid rows', async () => {
    const file = { name: 'staff.xlsx' } as File;
    mockedPreview.mockResolvedValue(preview());
    mockedImport.mockResolvedValue(importResult());
    const onImported = vi.fn();
    const onToast = vi.fn();
    const h = createHookHarness(StaffImportDialog, {
      onClose: vi.fn(),
      onImported,
      onToast,
    });
    const input = byId(h.tree(), 'staff-import-file');
    (input.props.onChange as (event: unknown) => void)({
      currentTarget: { files: [file], value: '' },
    });
    await flush();
    h.render();
    expect(mockedPreview).toHaveBeenCalledWith(file);
    expect(mockedImport).not.toHaveBeenCalled();
    const previewHtml = renderToStaticMarkup(h.tree());
    expect(previewHtml).toContain('校验完成（尚未写入）');
    expect(previewHtml).toContain('有效行 4 行');
    expect(previewHtml).toContain('转离职');
    expect(previewHtml).toContain('姓名为空');
    expect(previewHtml).toContain('第 3 行');
    expect(buttonByText(h.tree(), '确认导入').props.disabled).toBe(false);

    click(buttonByText(h.tree(), '确认导入'));
    await flush();
    h.render();
    expect(mockedImport).toHaveBeenCalledWith(file);
    expect(onImported).toHaveBeenCalledTimes(1);
    expect(onToast).toHaveBeenCalledWith('名单导入完成');
    const resultHtml = renderToStaticMarkup(h.tree());
    expect(resultHtml).toContain('导入完成');
    expect(resultHtml).toContain('已跳过 1 行无效数据');
    expect(resultHtml).toContain('未变化');
    expect(resultHtml).toContain('无效跳过');
    expect(resultHtml).toContain('姓名为空');
    expect(resultHtml).toContain('第 3 行');
    expect(resultHtml).not.toContain('校验完成（尚未写入）');
  });

  it('rejects unsupported file types and shows backend preview errors', async () => {
    const h = createHookHarness(StaffImportDialog, { onClose: vi.fn() });
    const input = byId(h.tree(), 'staff-import-file');
    (input.props.onChange as (event: unknown) => void)({
      currentTarget: { files: [{ name: 'staff.txt' } as File], value: '' },
    });
    await flush();
    h.render();
    expect(mockedPreview).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(h.tree())).toContain('请选择 .xlsx、.xlsm 或 .csv 文件');

    mockedPreview.mockRejectedValueOnce(new ApiError(400, { detail: '缺少必需表头：姓名' }));
    const input2 = byId(h.tree(), 'staff-import-file');
    (input2.props.onChange as (event: unknown) => void)({
      currentTarget: { files: [{ name: 'staff.csv' } as File], value: '' },
    });
    await flush();
    h.render();
    expect(renderToStaticMarkup(h.tree())).toContain('缺少必需表头：姓名');
    expect(buttonByText(h.tree(), '确认导入').props.disabled).toBe(true);
  });

  it('renders invalid row table only when invalid rows exist', () => {
    const empty = renderToStaticMarkup(<StaffImportInvalidTable invalid={[]} />);
    expect(empty).toBe('');
    const html = renderToStaticMarkup(
      <StaffImportInvalidTable invalid={[{ row: 2, reason: '部门为空' }]} />,
    );
    expect(html).toContain('第 2 行');
    expect(html).toContain('部门为空');
  });
});

describe('StaffPage', () => {
  it('shows sync button disabled with hint and lists total', async () => {
    const h = pageHarness();
    const initial = renderToStaticMarkup(h.tree());
    expect(initial).toContain('aria-label="人员管理"');
    expect(initial).toContain('加载中…');
    const sync = buttonByText(h.tree(), '从钉钉同步');
    expect(sync.props.disabled).toBe(true);
    expect(sync.props.title).toBe(STAFF_SYNC_HINT);
    expect(initial).toContain(STAFF_SYNC_HINT);

    h.runEffects();
    await flush();
    h.render();
    expect(mockedListStaff).toHaveBeenCalledWith({ page: 1, page_size: STAFF_PAGE_SIZE });
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('共 1 名人员');
    expect(html).toContain('张三');
    expect(html).toContain('在职');
    expect(html).toContain('未开通');
  });

  it('filters by department/status, resets page to 1 and clears all filters', async () => {
    mockedListStaff.mockResolvedValue(
      listResponse([staff()], { total: 45, departments: ['研发部', '产品部'] }),
    );
    const h = await mountPage();
    let html = renderToStaticMarkup(h.tree());
    expect(html).toContain('第 1 / 3 页');

    click(buttonByText(h.tree(), '下一页'));
    h.render();
    h.runEffects();
    await flush();
    expect(mockedListStaff).toHaveBeenLastCalledWith({
      page: 2,
      page_size: STAFF_PAGE_SIZE,
    });

    const deptSelect = collectElements(h.tree()).find(
      (el) => el.type === Select && el.props.id === 'staff-filter-department',
    );
    (deptSelect!.props.onChange as (value: string) => void)('研发部');
    h.render();
    h.runEffects();
    await flush();
    expect(mockedListStaff).toHaveBeenLastCalledWith({
      department: '研发部',
      page: 1,
      page_size: STAFF_PAGE_SIZE,
    });

    const statusSelect = collectElements(h.tree()).find(
      (el) => el.type === Select && el.props.id === 'staff-filter-status',
    );
    (statusSelect!.props.onChange as (value: string) => void)('left');
    h.render();
    h.runEffects();
    await flush();
    expect(mockedListStaff).toHaveBeenLastCalledWith({
      department: '研发部',
      status: 'left',
      page: 1,
      page_size: STAFF_PAGE_SIZE,
    });

    html = renderToStaticMarkup(h.tree());
    expect(html).toContain('离职');
    click(buttonByText(h.tree(), '清空'));
    h.render();
    h.runEffects();
    await flush();
    expect(mockedListStaff).toHaveBeenLastCalledWith({
      page: 1,
      page_size: STAFF_PAGE_SIZE,
    });
    expect(buttonByText(h.tree(), '清空').props.disabled).toBe(true);
  });

  it('searches as you type after debounce and resets to page 1', async () => {
    vi.useFakeTimers();
    const h = await mountPage();
    changeValue(byId(h.tree(), 'staff-search'), '张');
    h.render();
    h.runEffects();
    expect(mockedListStaff).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(STAFF_SEARCH_DEBOUNCE_MS - 1);
    h.render();
    h.runEffects();
    expect(mockedListStaff).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    h.render();
    h.runEffects();
    await flush();
    expect(mockedListStaff).toHaveBeenLastCalledWith({
      q: '张',
      page: 1,
      page_size: STAFF_PAGE_SIZE,
    });
  });

  it('shows empty and error states with retry', async () => {
    mockedListStaff.mockResolvedValueOnce(listResponse([]));
    const emptyH = await mountPage();
    expect(renderToStaticMarkup(emptyH.tree())).toContain('暂无人员');

    mockedListStaff.mockRejectedValueOnce(new ApiError(403, { detail: 'admin_required' }));
    const errorH = await mountPage();
    const errorHtml = renderToStaticMarkup(errorH.tree());
    expect(errorHtml).toContain('无权限执行此操作');
    expect(errorHtml).toContain('role="alert"');

    mockedListStaff.mockRejectedValueOnce(new ApiError(401, { detail: 'x' }));
    const authH = await mountPage();
    expect(renderToStaticMarkup(authH.tree())).toContain('登录已失效，请重新登录');
  });

  it('opens create dialog and closes/refreshes after successful create without confirm', async () => {
    mockedCreateStaff.mockResolvedValue({ staff: staff({ id: 2, name: '李四' }) });
    const onToast = vi.fn();
    const h = await mountPage({ onToast });
    click(buttonByText(h.tree(), '新增人员'));
    h.render();
    const dialog = byType(h.tree(), StaffFormDialog);
    expect(dialog.props.mode).toBe('create');

    (dialog.props.onChange as (next: unknown) => void)({
      name: '李四',
      department: '产品部',
      job_role: '',
      status: 'active',
    });
    h.render();
    const updatedDialog = byType(h.tree(), StaffFormDialog);
    (updatedDialog.props.onSubmit as () => void)();
    await flush();
    h.render();
    expect(mockedCreateStaff).toHaveBeenCalledWith({
      name: '李四',
      department: '产品部',
      status: 'active',
    });
    expect(collectElements(h.tree()).some((el) => el.type === StaffFormDialog)).toBe(false);
    expect(onToast).toHaveBeenCalledWith('已新增人员');
    h.runEffects();
    await flush();
    expect(mockedListStaff).toHaveBeenCalledTimes(2);
  });

  it('edits staff, keeps dialog on backend error and saves on success', async () => {
    mockedUpdateStaff.mockRejectedValueOnce(new ApiError(409, { detail: '名称重复' }));
    const h = await mountPage();
    const table = byType(h.tree(), StaffTable);
    (table.props.onEdit as (item: Staff) => void)(staff());
    h.render();
    let dialog = byType(h.tree(), StaffFormDialog);
    expect(dialog.props.mode).toBe('edit');
    (dialog.props.onChange as (next: unknown) => void)({
      name: '张三',
      department: '研发部',
      job_role: '嵌入式软件工程师',
      status: 'disabled',
    });
    h.render();
    dialog = byType(h.tree(), StaffFormDialog);
    (dialog.props.onSubmit as () => void)();
    await flush();
    h.render();
    dialog = byType(h.tree(), StaffFormDialog);
    expect(dialog.props.error).toBe('名称重复');
    expect(dialog.props.values).toMatchObject({ name: '张三', status: 'disabled' });

    mockedUpdateStaff.mockResolvedValueOnce({ staff: staff({ status: 'disabled' }) });
    (dialog.props.onSubmit as () => void)();
    await flush();
    h.render();
    expect(collectElements(h.tree()).some((el) => el.type === StaffFormDialog)).toBe(false);
  });

  it('disables staff, keeps toast notice that account was not auto-disabled and refreshes', async () => {
    const linked = staff({ account_id: 11, account_username: 'zhangsan' });
    mockedListStaff.mockResolvedValue(listResponse([linked]));
    mockedUpdateStaff.mockResolvedValue({ staff: { ...linked, status: 'disabled' } });
    const onToast = vi.fn();
    const h = await mountPage({ onToast });
    const table = byType(h.tree(), StaffTable);
    expect(renderToStaticMarkup(h.tree())).toContain('zhangsan');
    (table.props.onToggleStatus as (item: Staff) => void)(linked);
    await flush();
    expect(mockedUpdateStaff).toHaveBeenCalledWith(1, { status: 'disabled' });
    expect(onToast).toHaveBeenCalledWith(STAFF_DISABLE_ACCOUNT_TOAST);
    expect(mockedListAccounts).not.toHaveBeenCalled();
    h.render();
    h.runEffects();
    await flush();
    expect(mockedListStaff).toHaveBeenCalledTimes(2);
  });

  it('opens account dialog and loads choices, then supports view/link flow', async () => {
    const linked = staff({ account_id: 11, account_username: 'zhangsan' });
    const linkedAccount = account({ id: 11, username: 'zhangsan' });
    mockedListStaff.mockResolvedValue(listResponse([staff()]));
    mockedListAccounts.mockResolvedValue({ items: [linkedAccount] });
    const h = await mountPage();
    const table = byType(h.tree(), StaffTable);
    (table.props.onOpenAccount as (item: Staff) => void)(staff());
    h.render();
    await flush();
    h.render();
    expect(mockedListAccounts).toHaveBeenCalledTimes(1);
    const dialog = byType(h.tree(), StaffAccountDialog);
    expect((dialog.props.staff as Staff).id).toBe(1);
    expect((dialog.props.accounts as Account[]).map((a) => a.username)).toEqual(['zhangsan']);

    const onToast = vi.fn();
    const viewH = await mountPage({ onToast });
    const viewTable = byType(viewH.tree(), StaffTable);
    (viewTable.props.onViewAccount as (item: Staff) => void)(linked);
    viewH.render();
    await flush();
    viewH.render();
    expect((byType(viewH.tree(), StaffAccountDialog).props.staff as Staff).account_id).toBe(11);
  });

  it('loads all account choices in pages at most 100', async () => {
    const all = Array.from({ length: 101 }, (_, index) =>
      index === 100
        ? staff({
            id: 101,
            name: '第二页人员',
            account_id: 12,
            account_username: 'lisi',
          })
        : staff({ id: index + 1, name: `人员${index + 1}` }),
    );
    mockedListStaff.mockImplementation((filters = {}) => {
      const pageSize = filters.page_size ?? STAFF_PAGE_SIZE;
      if (pageSize > 100) {
        return Promise.reject(new ApiError(422, { detail: 'page_size' }));
      }
      const page = filters.page ?? 1;
      const start = (page - 1) * pageSize;
      return Promise.resolve(
        listResponse(all.slice(start, start + pageSize), {
          total: all.length,
          page,
          page_size: pageSize,
        }),
      );
    });
    mockedListAccounts.mockResolvedValue({
      items: [account({ id: 12, username: 'lisi', display_name: '李四' })],
    });
    const h = await mountPage();
    const table = byType(h.tree(), StaffTable);
    (table.props.onOpenAccount as (item: Staff) => void)(staff());
    h.render();
    await flush();
    await flush();
    h.render();
    expect(
      mockedListStaff.mock.calls.some(([filters]) => (filters?.page_size ?? 0) > 100),
    ).toBe(false);
    expect(mockedListStaff).toHaveBeenCalledWith({ page: 2, page_size: 100 });
    const dialog = byType(h.tree(), StaffAccountDialog);
    expect((dialog.props.accounts as Account[]).map((a) => a.username)).toEqual(['lisi']);
    expect(
      (dialog.props.linkedByAccount as Map<number, { id: number; name: string }>).get(12),
    ).toEqual({ id: 101, name: '第二页人员' });
  });

  it('opens import dialog and refreshes list after import', async () => {
    const h = await mountPage();
    click(buttonByText(h.tree(), '导入名单'));
    h.render();
    expect(collectElements(h.tree()).some((el) => el.type === StaffImportDialog)).toBe(true);
    const importDialog = byType(h.tree(), StaffImportDialog);
    (importDialog.props.onImported as () => void)();
    h.render();
    h.runEffects();
    await flush();
    expect(mockedListStaff).toHaveBeenCalledTimes(2);
  });
});
