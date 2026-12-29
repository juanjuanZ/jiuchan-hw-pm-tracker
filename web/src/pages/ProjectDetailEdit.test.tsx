import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, patchProject } from '../api/client';
import type { Account, AuthUser, ProjectDetail, ProjectRow, StaffOption } from '../api/types';
import { OWNER_ROLES } from '../api/types';
import ProjectDetailHeader, {
  EDIT_FIELD_LABELS,
  ProjectEditModal,
  canEditProjectField,
  focusDialogInitial,
  isConfirmRequiredError,
  partAStatusLabel,
  projectDatePairError,
  projectEditErrorMessage,
  projectNameInlineError,
  projectNameModalError,
  projectRiskInlineError,
  projectRiskModalError,
  trapDialogFocus,
} from './ProjectDetailEdit';
import { collectElements, createHookHarness, type TestElement } from '../test-utils/hookHarness';
import DateRangeField from '../components/DateRangeField';
import InlineDateRange from '../components/InlineDateRange';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, patchProject: vi.fn() };
});

const mockedPatchProject = vi.mocked(patchProject);

beforeEach(() => {
  mockedPatchProject.mockReset();
});

function projectRow(overrides: Partial<ProjectRow> = {}): ProjectRow {
  return {
    id: 7,
    project_no: 'P-0007',
    name: '旧项目名',
    model: 'M-7',
    status: '进行中',
    owner: '张三',
    owner_role: '产品经理',
    owner_account_id: 1,
    plan_start_date: '2026-12-01',
    plan_finish_date: '2026-12-31',
    actual_start_date: null,
    actual_finish_date: null,
    risk_note: '旧风险',
    next_follow_up: null,
    current_stage: 'EVT',
    progress_pct: 10,
    lagging_nodes: 0,
    node_count: 0,
    phase_progress: {
      立项: { completed: 1, applicable: 1 },
      EVT: { completed: 1, applicable: 2 },
      DVT: { completed: 0, applicable: 0 },
    },
    is_lagging: false,
    is_overdue: false,
    is_due_soon: false,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

const admin: AuthUser = {
  id: 1,
  username: 'admin',
  display_name: '管理员',
  job_role: '产品经理',
  role: 'admin',
  must_change_password: false,
  onboarding_completed: true,
};

const ownerMember: AuthUser = { ...admin, id: 1, username: 'owner', display_name: '张三', role: 'member' };
const otherMember: AuthUser = { ...ownerMember, id: 2, username: 'other', display_name: '李四' };

const accounts: Account[] = [
  { id: 1, username: 'zhangsan', display_name: '张三', job_role: '产品经理', role: 'member', is_active: true, must_change_password: false, last_login_at: null },
  { id: 2, username: 'lisi', display_name: '李四', job_role: '品质主管', role: 'member', is_active: true, must_change_password: false, last_login_at: null },
];

function detailRow(project: ProjectRow): ProjectDetail {
  return { project, nodes: [], status_logs: [] };
}

function byId(tree: TestElement, id: string): TestElement {
  const el = collectElements(tree).find((item) => item.props.id === id);
  if (!el) throw new Error(`element #${id} not found`);
  return el;
}

function allByClass(tree: TestElement, cls: string): TestElement[] {
  return collectElements(tree).filter((item) =>
    String(item.props.className ?? '').split(/\s+/).includes(cls),
  );
}

function click(el: TestElement) {
  (el.props.onClick as ((event?: unknown) => void) | undefined)?.({
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    target: {},
    currentTarget: {},
  });
}

function key(el: TestElement, keyName: string, extra: Record<string, unknown> = {}) {
  (el.props.onKeyDown as ((event: unknown) => void) | undefined)?.({
    key: keyName,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...extra,
  });
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

function headerHarness(props: Partial<Parameters<typeof ProjectDetailHeader>[0]> = {}) {
  const project = props.project ?? projectRow();
  const showToast = vi.fn();
  const onSaved = vi.fn();
  const h = createHookHarness(ProjectDetailHeader, {
    project,
    user: admin,
    accounts,
    onSaved,
    showToast,
    ...props,
  });
  return { ...h, project, showToast, onSaved };
}

describe('project detail edit helpers', () => {
  it('validates names and risk with exact inline/modal messages', () => {
    expect(projectNameInlineError('   ')).toBe('项目名称不能为空：请填写项目名称（当前为空）');
    expect(projectNameModalError('')).toBe('项目名称不能为空：请填写项目名称（当前为空）');
    const sixtyOne = 'a'.repeat(61);
    expect(projectNameInlineError(sixtyOne)).toBe('项目名称最多 60 个字：请删减后保存（当前 61 字）');
    expect(projectNameModalError(sixtyOne)).toBe('项目名称最多 60 个字：请删减后再保存（当前 61 字）');
    const longRisk = 'r'.repeat(201);
    expect(projectRiskInlineError('r'.repeat(200))).toBe('');
    expect(projectRiskInlineError(longRisk)).toBe('风险备注最多 200 个字：请删减后保存（当前 201 字）');
    expect(projectRiskModalError(longRisk)).toBe('风险备注最多 200 个字：请删减后再保存（当前 201 字）');
  });

  it('validates plan date pairs with exact messages', () => {
    const dates = { planStart: '2026-12-10', planEnd: '2026-12-20' };
    expect(projectDatePairError('planEnd', '2026-12-01', dates)).toBe(
      '计划完成日不能早于计划开始日：请改到 2026-12-10 或之后（当前输入 2026-12-01）',
    );
    expect(projectDatePairError('planStart', '2026-12-21', dates)).toBe(
      '计划开始日不能晚于计划完成日：请改到 2026-12-20 或之前（当前输入 2026-12-21）',
    );
    expect(projectDatePairError('planStart', '2026-12-26', { ...dates, planEnd: '' })).toBe('');
    expect(projectDatePairError('planEnd', '2026-12-01', { ...dates, planStart: '' })).toBe('');
  });

  it('maps errors and permissions per project ownership model', () => {
    expect(isConfirmRequiredError(new ApiError(422, { detail: 'confirm_required' }))).toBe(true);
    expect(projectEditErrorMessage(new ApiError(409, { detail: 'x' }))).toBe(
      '保存失败：项目已终止，不能再修改，请重试（当前输入 空）',
    );
    expect(projectEditErrorMessage(new ApiError(404, { detail: 'x' }), '改名后')).toBe(
      '保存失败：项目不存在，请重试（当前输入 改名后）',
    );
    expect(projectEditErrorMessage(new ApiError(401, { detail: 'x' }))).toBe(
      '保存失败：登录已失效，请重新登录，请重试（当前输入 空）',
    );
    expect(projectEditErrorMessage(new Error('x'))).toBe(
      '保存失败：操作失败，请重试（当前输入 空）',
    );
    expect(projectEditErrorMessage(new ApiError(422, { detail: '计划开始日不能为空' }))).toBe(
      '计划开始日不能为空',
    );
    expect(
      projectEditErrorMessage(
        new ApiError(422, {
          detail: [
            { loc: ['body'], msg: 'Value error, 计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）', type: 'value_error' },
            { loc: ['body'], msg: '实际开始日 2026-12-01 不能早于项目实际开始日 2026-12-05', type: 'value_error' },
          ],
        }),
        '计划完成日 2026-12-18',
      ),
    ).toBe(
      '计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）；实际开始日 2026-12-01 不能早于项目实际开始日 2026-12-05',
    );
    expect(
      projectEditErrorMessage(new ApiError(422, { detail: [{ loc: ['body'], msg: 'bad', type: 'value_error' }] })),
    ).toBe('保存失败：填写内容未通过校验，请按提示修改，请重试（当前输入 空）');
    expect(partAStatusLabel('停止')).toBe('已终止');
    expect(partAStatusLabel('进行中')).toBe('进行中');
    const project = projectRow();
    expect(canEditProjectField(project, admin, 'name')).toBe(true);
    expect(canEditProjectField(project, admin, 'actualStart')).toBe(false);
    expect(canEditProjectField(project, admin, 'actualEnd')).toBe(false);
    for (const field of ['planStart', 'planEnd', 'risk', 'follow'] as const) {
      expect(canEditProjectField(project, ownerMember, field)).toBe(true);
    }
    expect(canEditProjectField(project, ownerMember, 'actualStart')).toBe(false);
    expect(canEditProjectField(project, ownerMember, 'actualEnd')).toBe(false);
    expect(canEditProjectField(project, ownerMember, 'name')).toBe(false);
    expect(canEditProjectField(project, ownerMember, 'status')).toBe(false);
    expect(canEditProjectField(project, otherMember, 'risk')).toBe(false);
    expect(canEditProjectField(projectRow({ status: '停止' }), admin, 'name')).toBe(false);
    expect(canEditProjectField(project, null, 'name')).toBe(false);
  });
});

describe('ProjectDetailHeader read-only grid and header', () => {
  it('renders the field grid, labels in order, meta/progress and no native select', () => {
    const html = renderToStaticMarkup(
      <ProjectDetailHeader project={projectRow()} user={null} accounts={accounts} />,
    );
    expect(html).not.toContain('<select');
    expect(html).toContain('class="fld-grid"');
    expect(html).toContain('class="dh-meta-row"');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('进度 <b>10%</b>');
    expect(html).toContain('当前阶段');
    expect(html).toContain('项目编号 <b>P-0007</b>');
    expect(html).toContain('型号 <b>M-7</b>');
    const order = ['name', 'owner', 'role', 'status', 'planStart', 'planEnd', 'actualStart', 'actualEnd', 'risk', 'follow'];
    let last = -1;
    for (const field of order) {
      const index = html.indexOf(`data-field="${field}"`);
      expect(index, field).toBeGreaterThan(last);
      last = index;
    }
    for (const label of Object.values(EDIT_FIELD_LABELS)) expect(html).toContain(label);
    expect(html).not.toContain('id="btn-edit"');
    expect(html).toContain('class="fld-v ro" id="f-status"');
  });

  it('shows editable triggers and edit button for admin; member only sees owned editable fields', () => {
    const adminHtml = renderToStaticMarkup(
      <ProjectDetailHeader project={projectRow()} user={admin} accounts={accounts} />,
    );
    expect(adminHtml).toContain('id="btn-edit"');
    expect(adminHtml).toContain('id="name-ctl"');
    expect(adminHtml).toContain('class="fld-v edit" id="f-status"');
    for (const field of ['owner', 'role', 'status', 'planStart', 'planEnd', 'risk', 'follow']) {
      expect(adminHtml).toContain(`class="fld-v edit" id="f-${field}"`.replace('class="fld-v edit" ', ''));
    }
    expect(adminHtml).toContain('class="fld-v ro" id="f-actualStart"');
    expect(adminHtml).toContain('class="fld-v ro" id="f-actualEnd"');
    expect(adminHtml).not.toContain('class="fld-v edit" id="f-actualStart"');
    expect(adminHtml).not.toContain('class="fld-v edit" id="f-actualEnd"');

    const memberHtml = renderToStaticMarkup(
      <ProjectDetailHeader project={projectRow()} user={ownerMember} accounts={accounts} />,
    );
    expect(memberHtml).toContain('id="btn-edit"');
    expect(memberHtml).toContain('id="f-planStart"');
    expect(memberHtml).toContain('class="fld-v ro" id="f-actualStart"');
    expect(memberHtml).toContain('class="fld-v ro" id="f-actualEnd"');
    expect(memberHtml).toContain('class="fld-v ro" id="f-name"'.replace('f-name', 'f-owner'));
    expect(memberHtml).toContain('class="fld-v ro" id="f-status"');
    expect(memberHtml).toContain('class="dh-name-txt"');
    const otherHtml = renderToStaticMarkup(
      <ProjectDetailHeader project={projectRow()} user={otherMember} accounts={accounts} />,
    );
    expect(otherHtml).not.toContain('id="btn-edit"');
    expect(otherHtml).not.toContain('class="fld-v edit"');
  });

  it('renders stopped projects fully read-only with locked tag and disabled edit', () => {
    const html = renderToStaticMarkup(
      <ProjectDetailHeader project={projectRow({ status: '停止' })} user={admin} accounts={accounts} />,
    );
    expect(html).toContain('已终止 · 只读');
    expect(html).toContain('id="btn-edit"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toContain('class="fld-v edit"');
    expect(html).toContain('终止');
  });
});

describe('ProjectEditModal', () => {
  it('renders admin fields with required plan dates, read-only actual dates and custom selects', () => {
    const html = renderToStaticMarkup(
      <ProjectEditModal
        project={projectRow()}
        user={admin}
        accounts={accounts}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    expect(html).not.toContain('<select');
    expect(html).toContain('class="modal modal-edit"');
    expect(html).toContain('项目编号 <b>P-0007</b>');
    expect(html).toContain('型号 <b>M-7</b>');
    expect(html).toContain('只读');
    expect(html).toContain('id="e-name"');
    expect(html).toContain('id="e-owner"');
    expect(html).toContain('id="e-role"');
    expect(html).toContain('id="e-role-btn"');
    expect(html).toContain('id="e-status"');
    expect(html).toContain('id="e-status-btn"');
    expect(html).toContain('id="e-risk"');
    expect(html).toContain('保存修改');
    expect(html).toContain('取消');
    for (const field of ['planStart', 'planEnd', 'risk', 'follow']) {
      expect(html).toContain(`id="e-${field}"`);
    }
    expect(html).not.toContain('id="e-actualEnd"');
    expect(html).not.toContain('id="e-actualStart"');
    expect(html).toContain('data-mfield="actualStart"');
    expect(html).toContain('data-mfield="actualEnd"');
    expect(html).toContain(
      '<div class="mf-k">实际开始日<span class="ro-tag">只读</span></div><div class="ro" title=""><span class="empty-v">—</span></div>',
    );
    expect(html).toContain(
      '<div class="mf-k">实际完成日<span class="ro-tag">只读</span></div><div class="ro" title=""><span class="empty-v">—</span></div>',
    );
    const labels = ['项目名称', '项目负责人', '岗位', '项目状态', '计划开始日', '计划完成日', '实际开始日', '实际完成日', '风险备注', '下次跟进日期'];
    let last = -1;
    for (const label of labels) {
      const index = html.indexOf(label, last + 1);
      expect(index, label).toBeGreaterThan(last);
      last = index;
    }
    expect(html).toContain('项目名称<span class="req">*</span>');
    expect(html).toContain('class="date-range-field"');
    expect(html).toContain('data-field="e-planStart"');
    expect(html).toContain('data-field="e-planEnd"');
    expect(html).toContain('计划开始日<span class="req" aria-label="必填">*</span>');
    expect(html).toContain('计划完成日<span class="req" aria-label="必填">*</span>');
    expect(html.match(/class="req"/g)).toHaveLength(3);
    expect(html).toContain('下次跟进日期<span class="opt">选填</span>');
  });

  it('renders member modal with only 4 editable fields and read-only actual dates', () => {
    const html = renderToStaticMarkup(
      <ProjectEditModal
        project={projectRow()}
        user={ownerMember}
        accounts={accounts}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    expect(html).toContain('项目名称 <b>旧项目名</b>');
    expect(html).toContain('class="date-range-field"');
    for (const field of ['planStart', 'planEnd']) {
      expect(html).toContain(`data-field="e-${field}"`);
      expect(html).toContain(`id="e-${field}"`);
    }
    expect(html).toContain('value="2026-12-01"');
    expect(html).toContain('value="2026-12-31"');
    for (const field of ['risk', 'follow']) {
      expect(html).toContain(`data-mfield="${field}"`);
    }
    for (const field of ['name', 'owner', 'role', 'status']) {
      expect(html).not.toContain(`data-mfield="${field}"`);
    }
    for (const field of ['actualStart', 'actualEnd']) {
      expect(html).toContain(`data-mfield="${field}"`);
    }
    expect(html).toContain('data-mfield="actualStart"');
    expect(html).toContain('实际开始日<span class="ro-tag">只读</span>');
    expect(html).toContain('实际完成日<span class="ro-tag">只读</span>');
    expect(html).toBeTruthy();
  });

  it('validates name and risk on save and shows exact modal errors without calling api', () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose,
      onSaved,
    });
    const nameInput = byId(h.tree(), 'e-name');
    (nameInput.props.onChange as (event: unknown) => void)({ target: { value: '   ' } });
    h.render();
    click(byId(h.tree(), 'e-save'));
    h.render();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    const errors = allByClass(h.tree(), 'mf-err');
    expect(errors.some((el) => el.props.children === '项目名称不能为空：请填写项目名称（当前为空）')).toBe(true);

    expect(byId(h.tree(), 'e-risk').props.maxLength).toBe(240);
    const riskInput = byId(h.tree(), 'e-risk');
    (riskInput.props.onChange as (event: unknown) => void)({ target: { value: 'r'.repeat(201) } });
    h.render();
    click(byId(h.tree(), 'e-save'));
    h.render();
    expect(
      allByClass(h.tree(), 'mf-err').some(
        (el) => el.props.children === '风险备注最多 200 个字：请删减后再保存（当前 201 字）',
      ),
    ).toBe(true);
    expect(mockedPatchProject).not.toHaveBeenCalled();
  });

  it('saves admin modal name/status with stop confirmation only after confirm', async () => {
    const project = projectRow();
    const saved = projectRow({ name: '新名字', status: '停止' });
    mockedPatchProject.mockResolvedValue(detailRow(saved));
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const showToast = vi.fn();
    const h = createHookHarness(ProjectEditModal, {
      project,
      user: admin,
      accounts,
      onClose,
      onSaved,
      showToast,
    });
    (byId(h.tree(), 'e-name').props.onChange as (event: unknown) => void)({ target: { value: '新名字' } });
    h.render();
    const statusSelect = collectElements(h.tree()).find((el) => el.props.id === 'e-status');
    (statusSelect?.props.onChange as ((value: string) => void) | undefined)?.('停止');
    h.render();
    click(byId(h.tree(), 'e-save'));
    h.render();
    expect(byId(h.tree(), 'dlg-stop')).toBeTruthy();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    click(byId(h.tree(), 'stop-confirm'));
    await flush();
    h.render();
    expect(mockedPatchProject).toHaveBeenCalledWith(7, { name: '新名字', status: '停止' }, { confirm: true });
    expect(onSaved).toHaveBeenCalledWith(detailRow(saved));
    expect(onClose).toHaveBeenCalledWith(false);
  });

  it('cancels modal without saving and member only sends editable risk patch', async () => {
    const onClose = vi.fn();
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: ownerMember,
      accounts,
      onClose,
      onSaved: vi.fn(),
    });
    click(byId(h.tree(), 'e-cancel'));
    expect(onClose).toHaveBeenCalledWith(true);
    expect(mockedPatchProject).not.toHaveBeenCalled();

    const saved = projectRow({ risk_note: '新风险' });
    mockedPatchProject.mockResolvedValue(detailRow(saved));
    const onSaved = vi.fn();
    const h2 = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: ownerMember,
      accounts,
      onClose: vi.fn(),
      onSaved,
    });
    (byId(h2.tree(), 'e-risk').props.onChange as (event: unknown) => void)({ target: { value: '新风险' } });
    h2.render();
    click(byId(h2.tree(), 'e-save'));
    await flush();
    expect(mockedPatchProject).toHaveBeenCalledWith(7, { risk_note: '新风险' }, undefined);
    expect(onSaved).toHaveBeenCalledWith(detailRow(saved));
  });

  it('keeps modal open and reports errors, and blocks Escape while saving', async () => {
    const onClose = vi.fn();
    const showToast = vi.fn();
    let resolve!: (value: ProjectDetail) => void;
    mockedPatchProject.mockReturnValue(new Promise((r) => { resolve = r; }));
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose,
      onSaved: vi.fn(),
      showToast,
    });
    (byId(h.tree(), 'e-name').props.onChange as (event: unknown) => void)({ target: { value: '改名' } });
    h.render();
    click(byId(h.tree(), 'e-save'));
    h.render();
    expect(byId(h.tree(), 'e-cancel').props.disabled).toBe(true);
    key(byId(h.tree(), 'dlg-edit'), 'Escape');
    expect(onClose).not.toHaveBeenCalled();
    resolve(detailRow(projectRow({ name: '改名' })));
    await flush();

    mockedPatchProject.mockRejectedValue(new ApiError(409, { detail: 'stopped' }));
    const onClose2 = vi.fn();
    const onSaved2 = vi.fn();
    const h2 = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose: onClose2,
      onSaved: onSaved2,
      showToast,
    });
    (byId(h2.tree(), 'e-name').props.onChange as (event: unknown) => void)({ target: { value: '改名2' } });
    h2.render();
    click(byId(h2.tree(), 'e-save'));
    await flush();
    h2.render();
    expect(
      allByClass(h2.tree(), 'mf-err').some(
        (el) => el.props.children === '保存失败：项目已终止，不能再修改，请重试（当前输入 项目名称 改名2）',
      ),
    ).toBe(true);
    expect(onClose2).not.toHaveBeenCalled();
    expect(byId(h2.tree(), 'e-name').props.value).toBe('改名2');
    mockedPatchProject.mockReset();
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ name: '改名2' })));
    click(byId(h2.tree(), 'e-save'));
    await flush();
    h2.render();
    expect(mockedPatchProject).toHaveBeenCalledWith(7, { name: '改名2' }, undefined);
    expect(onSaved2).toHaveBeenCalledWith(detailRow(projectRow({ name: '改名2' })));
    expect(onClose2).toHaveBeenCalledWith(false);
  });

  it('shows stop confirmation when status changes to 停止 and cancel restores old status', () => {
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose: vi.fn(),
      onSaved: vi.fn(),
    });
    const statusSelect = collectElements(h.tree()).find((el) => el.props.id === 'e-status');
    (statusSelect?.props.onChange as (value: string) => void)('停止');
    h.render();
    click(byId(h.tree(), 'e-save'));
    h.render();
    expect(byId(h.tree(), 'dlg-stop')).toBeTruthy();
    click(byId(h.tree(), 'stop-cancel'));
    h.render();
    expect(collectElements(h.tree()).some((el) => el.props.id === 'dlg-stop')).toBe(false);
  });
});

describe('project detail plan date required and 422 detail', () => {
  it('shows exact required errors for cleared plan dates in modal without calling api', () => {
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose: vi.fn(),
      onSaved: vi.fn(),
    });
    const range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(range?.props.startId).toBe('e-planStart');
    expect(range?.props.endId).toBe('e-planEnd');
    (range!.props.onChangeStart as (value: string) => void)('');
    (range!.props.onChangeEnd as (value: string) => void)('');
    h.render();
    click(byId(h.tree(), 'e-save'));
    h.render();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    const rangeAfter = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(rangeAfter?.props.errorStart).toBe('计划开始日不能为空');
    expect(rangeAfter?.props.errorEnd).toBe('计划完成日不能为空');
  });

  it('applies unified date text rules to modal plan dates on save', () => {
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose: vi.fn(),
      onSaved: vi.fn(),
    });
    const range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    (range!.props.onRawChangeStart as (raw: string) => void)('2026年12月20日');
    h.render();
    click(byId(h.tree(), 'e-save'));
    h.render();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    const after = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(after?.props.errorStart).toBe(
      '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026年12月20日」）',
    );
  });

  it('keeps invalid modal plan date raw text through input/echo/blur and rejects save with original text', () => {
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose: vi.fn(),
      onSaved: vi.fn(),
    });
    const range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    const raw = '2026年12月20日';
    (range!.props.onRawChangeStart as (v: string) => void)(raw);
    (range!.props.onChangeStart as (v: string) => void)(raw);
    (range!.props.onBlurStart as () => void)();
    h.render();
    const echoed = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(echoed?.props.start).toBe('2026-12-01');
    expect(echoed?.props.errorStart).toBe(
      '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026年12月20日」）',
    );
    click(byId(h.tree(), 'e-save'));
    h.render();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    const rejected = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(rejected?.props.errorStart).toBe(
      '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026年12月20日」）',
    );

    // Valid value clears the format error and updates the draft.
    (rejected!.props.onRawChangeStart as (v: string) => void)('2026-12-20');
    (rejected!.props.onChangeStart as (v: string) => void)('2026-12-20');
    (rejected!.props.onBlurStart as () => void)();
    h.render();
    const valid = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(valid?.props.start).toBe('2026-12-20');
    expect(valid?.props.errorStart).toBe('');
  });

  it('shows required modal plan date errors immediately on blur and clears on valid input', () => {
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose: vi.fn(),
      onSaved: vi.fn(),
    });
    const range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    (range!.props.onRawChangeStart as (v: string) => void)('');
    (range!.props.onBlurStart as () => void)();
    h.render();
    const cleared = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(cleared?.props.errorStart).toBe('计划开始日不能为空');
    expect(cleared?.props.start).toBe('2026-12-01');

    (cleared!.props.onRawChangeEnd as (v: string) => void)('');
    (cleared!.props.onBlurEnd as () => void)();
    h.render();
    expect(
      collectElements(h.tree()).find((el) => el.type === DateRangeField)?.props.errorEnd,
    ).toBe('计划完成日不能为空');

    (cleared!.props.onRawChangeStart as (v: string) => void)('2026-12-05');
    (cleared!.props.onChangeStart as (v: string) => void)('2026-12-05');
    (cleared!.props.onBlurStart as () => void)();
    h.render();
    const fixed = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(fixed?.props.start).toBe('2026-12-05');
    expect(fixed?.props.errorStart).toBe('');
  });

  it('saves reverse-order modal plan dates with the pair error unchanged', () => {
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose: vi.fn(),
      onSaved: vi.fn(),
    });
    const range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    (range!.props.onRawChangeStart as (v: string) => void)('2026-12-20');
    (range!.props.onChangeStart as (v: string) => void)('2026-12-20');
    (range!.props.onBlurStart as () => void)();
    (range!.props.onRawChangeEnd as (v: string) => void)('2026-12-18');
    (range!.props.onChangeEnd as (v: string) => void)('2026-12-18');
    (range!.props.onBlurEnd as () => void)();
    h.render();
    click(byId(h.tree(), 'e-save'));
    h.render();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    const rejected = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(rejected?.props.errorEnd).toBe(
      '计划完成日不能早于计划开始日：请改到 2026-12-20 或之后（当前输入 2026-12-18）',
    );
  });

  it('wires range changes to the modal draft and saves both plan dates', async () => {
    mockedPatchProject.mockResolvedValue(
      detailRow(projectRow({ plan_start_date: '2026-12-05', plan_finish_date: '2026-12-20' })),
    );
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose: vi.fn(),
      onSaved: vi.fn(),
    });
    const range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    (range!.props.onChangeStart as (value: string) => void)('2026-12-05');
    (range!.props.onChangeEnd as (value: string) => void)('2026-12-20');
    h.render();
    const next = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    expect(next?.props.start).toBe('2026-12-05');
    expect(next?.props.end).toBe('2026-12-20');
    click(byId(h.tree(), 'e-save'));
    await flush();
    expect(mockedPatchProject).toHaveBeenCalledWith(
      7,
      { plan_start_date: '2026-12-05', plan_finish_date: '2026-12-20' },
      undefined,
    );
  });

  it('keeps the modal open on Escape and backdrop click while the date panel is open', () => {
    const onClose = vi.fn();
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose,
      onSaved: vi.fn(),
    });
    const range = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    (range!.props.onOpenChange as (open: boolean) => void)(true);
    h.render();
    key(byId(h.tree(), 'dlg-edit'), 'Escape');
    expect(onClose).not.toHaveBeenCalled();
    const backdrop = collectElements(h.tree()).find(
      (el) => el.props.className === 'modal-backdrop',
    );
    const self = {};
    (backdrop!.props.onMouseDown as (event: unknown) => void)({
      target: self,
      currentTarget: self,
    });
    expect(onClose).not.toHaveBeenCalled();

    const rangeClosed = collectElements(h.tree()).find((el) => el.type === DateRangeField);
    (rangeClosed!.props.onOpenChange as (open: boolean) => void)(false);
    h.render();
    const backdropClosed = collectElements(h.tree()).find(
      (el) => el.props.className === 'modal-backdrop',
    );
    (backdropClosed!.props.onMouseDown as (event: unknown) => void)({
      target: self,
      currentTarget: self,
    });
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it('shows raw server 422 Chinese validation detail in modal error area', async () => {
    const detail =
      '计划完成日不能早于计划开始日（当前：开始 2026-12-20、完成 2026-12-18）';
    mockedPatchProject.mockRejectedValue(new ApiError(422, { detail }));
    const showToast = vi.fn();
    const onClose = vi.fn();
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose,
      onSaved: vi.fn(),
      showToast,
    });
    (byId(h.tree(), 'e-name').props.onChange as (event: unknown) => void)({
      target: { value: '改名' },
    });
    h.render();
    click(byId(h.tree(), 'e-save'));
    await flush();
    h.render();
    expect(onClose).not.toHaveBeenCalled();
    expect(
      allByClass(h.tree(), 'mf-err').some((el) => el.props.children === detail),
    ).toBe(true);
    expect(showToast).toHaveBeenCalledWith(detail);
  });

  it('keeps actual start/finish read-only in header while plan dates are editable', () => {
    const h = headerHarness();
    expect(byId(h.tree(), 'f-actualStart').props.className).toBe('fld-v ro');
    expect(byId(h.tree(), 'f-actualEnd').props.className).toBe('fld-v ro');
    click(byId(h.tree(), 'f-actualEnd'));
    h.render();
    expect(collectElements(h.tree()).some((el) => el.props.id === 'df-inline-actualEnd')).toBe(false);
    click(byId(h.tree(), 'f-actualStart'));
    h.render();
    expect(collectElements(h.tree()).some((el) => el.props.id === 'df-inline-actualStart')).toBe(false);
    click(byId(h.tree(), 'f-planStart'));
    h.render();
    const range = collectElements(h.tree()).find((el) => el.props.id === 'df-inline-planStart');
    expect(range?.type).toBe(InlineDateRange);
    expect(range?.props.requiredStart).toBe(true);
    expect(range?.props.requiredEnd).toBe(true);
    expect(range?.props.initialFocus).toBe('start');
    (range?.props.onRangeCommit as (start: string, end: string) => void)('', '');
    h.render();
    const after = collectElements(h.tree()).find((el) => el.props.id === 'df-inline-planStart');
    expect(after?.props.errorStart).toBe('计划开始日不能为空');
    expect(after?.props.errorEnd).toBe('计划完成日不能为空');
    const field = createHookHarness(
      DateRangeField,
      after!.props as unknown as Parameters<typeof DateRangeField>[0],
    );
    const fieldErrs = collectElements(field.tree())
      .filter((el) => el.props.className === 'date-field-err')
      .map((el) => el.props.children);
    expect(fieldErrs).toEqual(['计划开始日不能为空', '计划完成日不能为空']);
    const pageErrs = collectElements(h.tree())
      .filter((el) => el.props.className === 'fld-err')
      .map((el) => el.props.children);
    expect(pageErrs).not.toContain('计划开始日不能为空');
    expect(pageErrs).not.toContain('计划完成日不能为空');
    expect(mockedPatchProject).not.toHaveBeenCalled();
  });
});

describe('ProjectDetailHeader inline editing', () => {
  it('name inline validates empty/long, saves with Enter, skips unchanged and cancels on Esc', async () => {
    const saved = projectRow({ name: '新项目名' });
    mockedPatchProject.mockResolvedValue(detailRow(saved));
    const h = headerHarness();
    click(byId(h.tree(), 'name-ctl'));
    h.render();
    const input = byId(h.tree(), 'name-inline');
    expect(input.props['aria-label']).toBe('项目名称');
    expect(String(input.props.className)).toContain('name-input');
    (input.props.onChange as (event: unknown) => void)({ target: { value: '   ' } });
    h.render();
    key(byId(h.tree(), 'name-inline'), 'Enter');
    h.render();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    expect(
      collectElements(h.tree()).some(
        (el) => el.type === 'div' && el.props.className === 'fld-err' && el.props.children === '项目名称不能为空：请填写项目名称（当前为空）',
      ),
    ).toBe(true);

    (byId(h.tree(), 'name-inline').props.onChange as (event: unknown) => void)({ target: { value: 'a'.repeat(61) } });
    h.render();
    key(byId(h.tree(), 'name-inline'), 'Enter');
    h.render();
    expect(
      collectElements(h.tree()).some(
        (el) => el.type === 'div' && el.props.className === 'fld-err' && el.props.children === '项目名称最多 60 个字：请删减后保存（当前 61 字）',
      ),
    ).toBe(true);

    (byId(h.tree(), 'name-inline').props.onChange as (event: unknown) => void)({ target: { value: '新项目名' } });
    h.render();
    key(byId(h.tree(), 'name-inline'), 'Enter');
    await flush();
    h.render();
    expect(mockedPatchProject).toHaveBeenCalledWith(7, { name: '新项目名' }, undefined);
    expect(h.showToast).toHaveBeenCalledWith('已保存');
    expect(h.onSaved).toHaveBeenCalledWith(detailRow(saved));
    expect(collectElements(h.tree()).some((el) => el.props.id === 'name-inline')).toBe(false);

    const h2 = headerHarness();
    click(byId(h2.tree(), 'name-ctl'));
    h2.render();
    key(byId(h2.tree(), 'name-inline'), 'Escape');
    h2.render();
    expect(mockedPatchProject).toHaveBeenCalledTimes(1);
    expect(collectElements(h2.tree()).some((el) => el.props.id === 'name-inline')).toBe(false);
  });

  it('risk inline supports Enter save, Shift+Enter newline, 200 limit and Esc revert', async () => {
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ risk_note: '更新风险' })));
    const h = headerHarness();
    click(byId(h.tree(), 'f-risk'));
    h.render();
    const ta = byId(h.tree(), 'risk-inline');
    expect(ta.props.rows).toBe(2);
    expect(ta.props.maxLength).toBe(240);
    expect(ta.props['aria-label']).toBe('风险备注');
    expect(String(ta.props.className)).toContain('inline-input');
    (ta.props.onChange as (event: unknown) => void)({ target: { value: 'r'.repeat(201) } });
    h.render();
    key(byId(h.tree(), 'risk-inline'), 'Enter');
    h.render();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    expect(
      collectElements(h.tree()).some(
        (el) => el.props.children === '风险备注最多 200 个字：请删减后保存（当前 201 字）',
      ),
    ).toBe(true);
    key(byId(h.tree(), 'risk-inline'), 'Enter', { shiftKey: true });
    expect(mockedPatchProject).not.toHaveBeenCalled();

    (byId(h.tree(), 'risk-inline').props.onChange as (event: unknown) => void)({ target: { value: '更新风险' } });
    h.render();
    key(byId(h.tree(), 'risk-inline'), 'Enter');
    await flush();
    h.render();
    expect(mockedPatchProject).toHaveBeenCalledWith(7, { risk_note: '更新风险' }, undefined);
    expect(h.showToast).toHaveBeenCalledWith('已保存');

    const h2 = headerHarness();
    click(byId(h2.tree(), 'f-risk'));
    h2.render();
    key(byId(h2.tree(), 'risk-inline'), 'Escape');
    h2.render();
    expect(collectElements(h2.tree()).some((el) => el.props.id === 'risk-inline')).toBe(false);
  });

  it('status inline uses custom listbox, saves immediately, skips same value and confirms stop', async () => {
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ status: '已完成' })));
    const h = headerHarness();
    click(byId(h.tree(), 'f-status'));
    h.render();
    const trigger = byId(h.tree(), 'f-status');
    expect(String(trigger.props.className)).toContain('is-editing');
    expect(trigger.props['aria-expanded']).toBe(true);
    expect(trigger.props['aria-activedescendant']).toBe('pop-status-o0');
    const pop = byId(h.tree(), 'pop-status');
    expect(pop.props.role).toBe('listbox');
    expect(pop.props['aria-label']).toBe('项目状态');
    const opts = collectElements(pop).filter((el) => el.props.role === 'option');
    expect(opts).toHaveLength(5);
    expect(opts.map((o) => o.props['data-val'])).toEqual(['进行中', '后续工作', '暂停中', '已完成', '停止']);
    expect(collectElements(pop).some((el) => el.props.children === '已终止')).toBe(true);

    click(opts[0]);
    h.render();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    expect(collectElements(h.tree()).some((el) => el.props.id === 'pop-status')).toBe(false);

    click(byId(h.tree(), 'f-status'));
    h.render();
    const pop2 = byId(h.tree(), 'pop-status');
    const opts2 = collectElements(pop2).filter((el) => el.props.role === 'option');
    click(opts2[3]);
    await flush();
    h.render();
    expect(mockedPatchProject).toHaveBeenCalledWith(7, { status: '已完成' }, undefined);
    expect(h.showToast).toHaveBeenCalledWith('已保存');

    mockedPatchProject.mockReset();
    const h2 = headerHarness();
    click(byId(h2.tree(), 'f-status'));
    h2.render();
    const opts3 = collectElements(byId(h2.tree(), 'pop-status')).filter((el) => el.props.role === 'option');
    click(opts3[4]);
    h2.render();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    expect(byId(h2.tree(), 'dlg-stop')).toBeTruthy();
    expect(collectElements(h2.tree()).some((el) => el.props.children === '确认将项目改为「已终止」？')).toBe(true);
    expect(
      collectElements(h2.tree()).some(
        (el) => el.props.children === '「已终止」为终态：确认后该项目只读、不可再编辑，并记入一条状态变更记录。',
      ),
    ).toBe(true);
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ status: '停止' })));
    click(byId(h2.tree(), 'stop-confirm'));
    await flush();
    h2.render();
    expect(mockedPatchProject).toHaveBeenCalledWith(7, { status: '停止' }, { confirm: true });
  });

  it('status/role keyboard navigation and Escape restore focus state', () => {
    const h = headerHarness();
    click(byId(h.tree(), 'f-role'));
    h.render();
    expect(byId(h.tree(), 'pop-role').props['aria-label']).toBe('岗位');
    expect(collectElements(byId(h.tree(), 'pop-role')).filter((el) => el.props.role === 'option')).toHaveLength(OWNER_ROLES.length);
    const trigger = byId(h.tree(), 'f-role');
    key(trigger, 'ArrowDown');
    h.render();
    expect(byId(h.tree(), 'f-role').props['aria-activedescendant']).toBe('pop-role-o1');
    key(byId(h.tree(), 'f-role'), 'Escape');
    h.render();
    expect(collectElements(h.tree()).some((el) => el.props.id === 'pop-role')).toBe(false);
    expect(byId(h.tree(), 'f-role').props['aria-expanded']).toBe(false);
    expect(mockedPatchProject).not.toHaveBeenCalled();
  });

  it('role inline saves changed value once with toast', async () => {
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ owner_role: '品质主管' })));
    const h = headerHarness();
    click(byId(h.tree(), 'f-role'));
    h.render();
    const opts = collectElements(byId(h.tree(), 'pop-role')).filter((el) => el.props.role === 'option');
    click(opts[0]);
    h.render();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    click(byId(h.tree(), 'f-role'));
    h.render();
    const opts2 = collectElements(byId(h.tree(), 'pop-role')).filter((el) => el.props.role === 'option');
    click(opts2[7]);
    await flush();
    expect(mockedPatchProject).toHaveBeenCalledWith(7, { owner_role: OWNER_ROLES[7] }, undefined);
    expect(h.showToast).toHaveBeenCalledWith('已保存');
  });

  it('owner inline picks account and clears with 产品经理 default via OwnerCombo props', async () => {
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ owner: '李四', owner_role: '品质主管', owner_account_id: 2 })));
    const h = headerHarness();
    click(byId(h.tree(), 'f-owner'));
    h.render();
    const combo = collectElements(h.tree()).find((el) => el.props.inputId === 'inline-owner');
    expect(combo?.props.mode).toBe('inline');
    expect(combo?.props.ariaLabel).toBe('项目负责人');
    expect(combo?.props.defaultRole).toBe('产品经理');
    (combo?.props.onPick as (name: string, role: string | null, isAccount: boolean) => void)('李四', '品质主管', true);
    await flush();
    expect(mockedPatchProject).toHaveBeenCalledWith(
      7,
      { owner: '李四', owner_role: '品质主管', owner_account_id: 2 },
      undefined,
    );
    expect(h.showToast).toHaveBeenCalledWith('已保存');

    mockedPatchProject.mockReset();
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ owner: '', owner_role: '产品经理', owner_account_id: null })));
    const h2 = headerHarness();
    click(byId(h2.tree(), 'f-owner'));
    h2.render();
    const combo2 = collectElements(h2.tree()).find((el) => el.props.inputId === 'inline-owner');
    (combo2?.props.onPick as (name: string, role: string | null, isAccount: boolean) => void)('手填', null, false);
    await flush();
    expect(mockedPatchProject).toHaveBeenCalledWith(
      7,
      { owner: '手填', owner_role: '产品经理', owner_account_id: null },
      undefined,
    );

    mockedPatchProject.mockReset();
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ owner: '', owner_role: '产品经理', owner_account_id: null })));
    const h3 = headerHarness();
    click(byId(h3.tree(), 'f-owner'));
    h3.render();
    const combo3 = collectElements(h3.tree()).find((el) => el.props.inputId === 'inline-owner');
    (combo3?.props.onClear as () => void)();
    await flush();
    expect(mockedPatchProject).toHaveBeenCalledWith(
      7,
      { owner: '', owner_role: '产品经理', owner_account_id: null },
      undefined,
    );

    const h4 = headerHarness();
    click(byId(h4.tree(), 'f-owner'));
    h4.render();
    const combo4 = collectElements(h4.tree()).find((el) => el.props.inputId === 'inline-owner');
    (combo4?.props.onCancel as () => void)();
    h4.render();
    expect(collectElements(h4.tree()).some((el) => el.props.inputId === 'inline-owner')).toBe(false);
    expect(mockedPatchProject).toHaveBeenCalledTimes(1);
  });

  it('owner inline forwards staff options and saves picked linked staff with explicit account id', async () => {
    const staffOptions = [
      {
        id: 31,
        name: '员工丁',
        job_role: '结构工程师',
        system_role: null,
        department: '生产部',
        account_id: 77,
      },
    ];
    mockedPatchProject.mockResolvedValue(
      detailRow(projectRow({ owner: '员工丁', owner_role: '产品经理', owner_account_id: 77 })),
    );
    const h = headerHarness({ staffOptions });
    click(byId(h.tree(), 'f-owner'));
    h.render();
    const combo = collectElements(h.tree()).find((el) => el.props.inputId === 'inline-owner');
    expect(combo?.props.staffOptions).toEqual(staffOptions);
    (
      combo?.props.onPick as (
        name: string,
        role: string | null,
        isAccount: boolean,
        accountId?: number | null,
      ) => void
    )('员工丁', null, true, 77);
    await flush();
    expect(mockedPatchProject).toHaveBeenCalledWith(
      7,
      { owner: '员工丁', owner_role: '产品经理', owner_account_id: 77 },
      undefined,
    );
  });

  it('date inline uses the shared range panel, validates pairs, saves both dates with toast and cancels', async () => {
    mockedPatchProject.mockResolvedValue(
      detailRow(projectRow({ plan_start_date: '2026-12-05', plan_finish_date: '2026-12-20' })),
    );
    const h = headerHarness();
    click(byId(h.tree(), 'f-planEnd'));
    h.render();
    let range = collectElements(h.tree()).find((el) => el.props.id === 'df-inline-planEnd');
    expect(range?.type).toBe(InlineDateRange);
    expect(range?.props.startLabel).toBe('计划开始日');
    expect(range?.props.endLabel).toBe('计划完成日');
    expect(range?.props.requiredStart).toBe(true);
    expect(range?.props.requiredEnd).toBe(true);
    expect(range?.props.initialFocus).toBe('end');
    expect(range?.props.anchorId).toBe('f-planEnd');
    expect(range?.props.start).toBe('2026-12-01');
    expect(range?.props.end).toBe('2026-12-31');
    (range?.props.onFieldCommit as (which: 'start' | 'end', value: string) => void)(
      'end',
      '2026-11-01',
    );
    h.render();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    const pairRange = collectElements(h.tree()).find((el) => el.props.id === 'df-inline-planEnd');
    expect(pairRange?.props.errorStart).toBe(
      '计划开始日不能晚于计划完成日：请改到 2026-11-01 或之前（当前输入 2026-12-01）',
    );
    expect(pairRange?.props.errorEnd).toBe(
      '计划完成日不能早于计划开始日：请改到 2026-12-01 或之后（当前输入 2026-11-01）',
    );
    const pairField = createHookHarness(
      DateRangeField,
      pairRange!.props as unknown as Parameters<typeof DateRangeField>[0],
    );
    const pairErrs = collectElements(pairField.tree())
      .filter((el) => el.props.className === 'date-field-err')
      .map((el) => el.props.children);
    expect(pairErrs).toEqual([
      '计划开始日不能晚于计划完成日：请改到 2026-11-01 或之前（当前输入 2026-12-01）',
      '计划完成日不能早于计划开始日：请改到 2026-12-01 或之后（当前输入 2026-11-01）',
    ]);
    const pairPageErrs = collectElements(h.tree())
      .filter((el) => el.props.className === 'fld-err')
      .map((el) => el.props.children);
    expect(pairPageErrs).not.toContain(
      '计划完成日不能早于计划开始日：请改到 2026-12-01 或之后（当前输入 2026-11-01）',
    );
    range = collectElements(h.tree()).find((el) => el.props.id === 'df-inline-planEnd');
    (range?.props.onClose as () => void)();
    h.render();
    expect(collectElements(h.tree()).some((el) => el.props.id === 'df-inline-planEnd')).toBe(false);
    expect(mockedPatchProject).not.toHaveBeenCalled();

    click(byId(h.tree(), 'f-planEnd'));
    h.render();
    range = collectElements(h.tree()).find((el) => el.props.id === 'df-inline-planEnd');
    (range?.props.onRangeCommit as (start: string, end: string) => void)(
      '2026-12-05',
      '2026-12-20',
    );
    await flush();
    h.render();
    expect(mockedPatchProject).toHaveBeenCalledTimes(1);
    expect(mockedPatchProject).toHaveBeenCalledWith(
      7,
      { plan_start_date: '2026-12-05', plan_finish_date: '2026-12-20' },
      undefined,
    );
    expect(h.showToast).toHaveBeenCalledWith('已保存');
    expect(collectElements(h.tree()).some((el) => el.props.id === 'df-inline-planEnd')).toBe(false);

    mockedPatchProject.mockReset();
    mockedPatchProject.mockResolvedValue(
      detailRow(projectRow({ plan_start_date: '2026-12-03', plan_finish_date: '2026-12-31' })),
    );
    const h3 = headerHarness();
    click(byId(h3.tree(), 'f-planStart'));
    h3.render();
    range = collectElements(h3.tree()).find((el) => el.props.id === 'df-inline-planStart');
    expect(range?.props.initialFocus).toBe('start');
    (range?.props.onFieldCommit as (which: 'start' | 'end', value: string) => void)(
      'start',
      '2026-12-03',
    );
    await flush();
    h3.render();
    expect(mockedPatchProject).toHaveBeenCalledTimes(1);
    expect(mockedPatchProject).toHaveBeenCalledWith(
      7,
      { plan_start_date: '2026-12-03', plan_finish_date: '2026-12-31' },
      undefined,
    );

    mockedPatchProject.mockReset();
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ next_follow_up: null })));
    const h2 = headerHarness({ project: projectRow({ next_follow_up: '2026-12-24' }) });
    click(byId(h2.tree(), 'f-follow'));
    h2.render();
    const followBox = collectElements(h2.tree()).find((el) => el.props.id === 'df-inline-follow');
    expect(followBox?.props.ariaLabel).toBe('下次跟进日期');
    expect(followBox?.props.inline).toBe(true);
    (followBox?.props.onCommit as (value: string) => string | null)('');
    await flush();
    expect(mockedPatchProject).toHaveBeenCalledWith(7, { next_follow_up: null }, undefined);
  });

  it('keeps the inline plan range open when focus moves between untouched boxes and saves after changing one', async () => {
    mockedPatchProject.mockResolvedValue(
      detailRow(projectRow({ plan_start_date: '2026-12-01', plan_finish_date: '2026-12-20' })),
    );
    const h = headerHarness();
    click(byId(h.tree(), 'f-planStart'));
    h.render();
    const range = byId(h.tree(), 'df-inline-planStart');
    const field = createHookHarness(
      DateRangeField,
      range.props as unknown as Parameters<typeof DateRangeField>[0],
    );
    const inputEl = (id: string) => byId(field.tree(), id);
    (inputEl('inline-range-planStart').props.onBlur as (event: unknown) => void)({
      relatedTarget: null,
    });
    field.render();
    h.render();
    expect(byId(field.tree(), 'inline-range-planStart')).toBeTruthy();
    expect(byId(field.tree(), 'inline-range-planEnd')).toBeTruthy();
    expect(byId(h.tree(), 'df-inline-planStart')).toBeTruthy();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    (inputEl('inline-range-planEnd').props.onBlur as (event: unknown) => void)({
      relatedTarget: null,
    });
    field.render();
    h.render();
    expect(byId(h.tree(), 'df-inline-planStart')).toBeTruthy();
    expect(mockedPatchProject).not.toHaveBeenCalled();

    (inputEl('inline-range-planEnd').props.onChange as (event: unknown) => void)({
      target: { value: '2026-12-20' },
    });
    field.render();
    h.render();
    (inputEl('inline-range-planEnd').props.onKeyDown as (event: unknown) => void)({
      key: 'Enter',
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    field.render();
    h.render();
    await flush();
    h.render();
    expect(mockedPatchProject).toHaveBeenCalledTimes(1);
    expect(mockedPatchProject).toHaveBeenCalledWith(
      7,
      { plan_start_date: '2026-12-01', plan_finish_date: '2026-12-20' },
      undefined,
    );
    expect(collectElements(h.tree()).some((el) => el.props.id === 'df-inline-planStart')).toBe(false);
  });

  it('retries an inline plan date save on Enter after API failure using the real range field', async () => {
    mockedPatchProject
      .mockRejectedValueOnce(new ApiError(409, { detail: 'project_stopped' }))
      .mockResolvedValueOnce(
        detailRow(projectRow({ plan_start_date: '2026-12-01', plan_finish_date: '2026-12-20' })),
      );
    const h = headerHarness();
    click(byId(h.tree(), 'f-planStart'));
    h.render();
    const range = byId(h.tree(), 'df-inline-planStart');
    const field = createHookHarness(
      DateRangeField,
      range.props as unknown as Parameters<typeof DateRangeField>[0],
    );
    const inputEl = (id: string) => byId(field.tree(), id);
    const enterEnd = () =>
      (inputEl('inline-range-planEnd').props.onKeyDown as (event: unknown) => void)({
        key: 'Enter',
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
    (inputEl('inline-range-planEnd').props.onChange as (event: unknown) => void)({
      target: { value: '2026-12-20' },
    });
    field.render();
    h.render();
    enterEnd();
    field.render();
    h.render();
    await flush();
    h.render();
    expect(mockedPatchProject).toHaveBeenCalledTimes(1);
    expect(byId(h.tree(), 'df-inline-planStart')).toBeTruthy();
    const failedRange = byId(h.tree(), 'df-inline-planStart');
    expect(failedRange.props.errorStart).toBe(
      '保存失败：项目已终止，不能再修改，请重试（当前输入 2026-12-01 ~ 2026-12-20）',
    );
    const failedField = createHookHarness(
      DateRangeField,
      failedRange.props as unknown as Parameters<typeof DateRangeField>[0],
    );
    expect(
      collectElements(failedField.tree())
        .filter((el) => el.props.className === 'date-field-err')
        .map((el) => el.props.children),
    ).toEqual(['保存失败：项目已终止，不能再修改，请重试（当前输入 2026-12-01 ~ 2026-12-20）']);
    expect(
      collectElements(h.tree()).some(
        (el) =>
          el.props.className === 'fld-err' &&
          el.props.children ===
            '保存失败：项目已终止，不能再修改，请重试（当前输入 2026-12-01 ~ 2026-12-20）',
      ),
    ).toBe(false);

    enterEnd();
    field.render();
    h.render();
    await flush();
    h.render();
    expect(mockedPatchProject).toHaveBeenCalledTimes(2);
    expect(mockedPatchProject).toHaveBeenLastCalledWith(
      7,
      { plan_start_date: '2026-12-01', plan_finish_date: '2026-12-20' },
      undefined,
    );
    expect(h.showToast).toHaveBeenCalledWith('已保存');
    expect(collectElements(h.tree()).some((el) => el.props.id === 'df-inline-planStart')).toBe(false);
  });

  it('rejects an invalid sibling date format before saving inline plan dates', async () => {
    mockedPatchProject.mockResolvedValue(
      detailRow(projectRow({ plan_start_date: '2026-12-03', plan_finish_date: '2026-12-20' })),
    );
    const h = headerHarness();
    click(byId(h.tree(), 'f-planStart'));
    h.render();
    const range = byId(h.tree(), 'df-inline-planStart');
    const field = createHookHarness(
      DateRangeField,
      range.props as unknown as Parameters<typeof DateRangeField>[0],
    );
    const inputEl = (id: string) => byId(field.tree(), id);
    (inputEl('inline-range-planStart').props.onChange as (event: unknown) => void)({
      target: { value: '2026-1' },
    });
    field.render();
    h.render();
    (inputEl('inline-range-planStart').props.onBlur as (event: unknown) => void)({
      relatedTarget: null,
    });
    field.render();
    h.render();
    (inputEl('inline-range-planEnd').props.onChange as (event: unknown) => void)({
      target: { value: '2026-12-20' },
    });
    field.render();
    h.render();
    (inputEl('inline-range-planEnd').props.onKeyDown as (event: unknown) => void)({
      key: 'Enter',
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    field.render();
    h.render();
    await flush();
    h.render();
    expect(mockedPatchProject).not.toHaveBeenCalled();
    expect(byId(h.tree(), 'df-inline-planStart')).toBeTruthy();
    const badFormat = '日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「2026-1」）';
    const invalidRange = byId(h.tree(), 'df-inline-planStart');
    expect(invalidRange.props.errorStart).toBe(badFormat);
    const invalidField = createHookHarness(
      DateRangeField,
      invalidRange.props as unknown as Parameters<typeof DateRangeField>[0],
    );
    const fieldErrs = collectElements(invalidField.tree())
      .filter((el) => el.props.className === 'date-field-err')
      .map((el) => el.props.children);
    expect(fieldErrs).toEqual([badFormat]);
    const pageErrs = collectElements(h.tree())
      .filter((el) => el.props.className === 'fld-err')
      .map((el) => el.props.children);
    expect(pageErrs).not.toContain(badFormat);

    (inputEl('inline-range-planStart').props.onChange as (event: unknown) => void)({
      target: { value: '2026-12-03' },
    });
    field.render();
    h.render();
    (inputEl('inline-range-planStart').props.onKeyDown as (event: unknown) => void)({
      key: 'Enter',
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    field.render();
    h.render();
    await flush();
    h.render();
    expect(mockedPatchProject).toHaveBeenCalledTimes(1);
    expect(mockedPatchProject).toHaveBeenCalledWith(
      7,
      { plan_start_date: '2026-12-03', plan_finish_date: '2026-12-20' },
      undefined,
    );
    expect(collectElements(h.tree()).some((el) => el.props.id === 'df-inline-planStart')).toBe(false);
  });

  it('header save failure keeps input, shows formatted error and retries successfully', async () => {
    mockedPatchProject.mockRejectedValue(new ApiError(409, { detail: 'stopped' }));
    const h = headerHarness();
    click(byId(h.tree(), 'f-status'));
    h.render();
    const opts = collectElements(byId(h.tree(), 'pop-status')).filter((el) => el.props.role === 'option');
    click(opts[3]);
    await flush();
    h.render();
    expect(h.showToast).not.toHaveBeenCalled();
    expect(h.onSaved).not.toHaveBeenCalled();
    expect(
      collectElements(h.tree()).some(
        (el) =>
          el.props.className === 'fld-err' &&
          el.props.children === '保存失败：项目已终止，不能再修改，请重试（当前输入 已完成）',
      ),
    ).toBe(true);
    // inline stays open with the attempted option active and original value still echoed
    expect(byId(h.tree(), 'f-status').props.className).toContain('is-editing');
    expect(byId(h.tree(), 'f-status').props['aria-activedescendant']).toBe('pop-status-o3');
    expect(collectElements(byId(h.tree(), 'f-status')).some((el) => el.props.children === '进行中')).toBe(true);

    mockedPatchProject.mockReset();
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ status: '已完成' })));
    click(collectElements(byId(h.tree(), 'pop-status')).filter((el) => el.props.role === 'option')[3]);
    await flush();
    h.render();
    expect(mockedPatchProject).toHaveBeenCalledWith(7, { status: '已完成' }, undefined);
    expect(h.showToast).toHaveBeenCalledWith('已保存');
    expect(h.onSaved).toHaveBeenCalled();
    expect(collectElements(h.tree()).some((el) => el.props.id === 'pop-status')).toBe(false);
  });
});

describe('ProjectDetailEdit focus, stop errors and failure retention', () => {
  function fakeEl(id: string) {
    let focused = false;
    return {
      id,
      focus() {
        focused = true;
      },
      get focused() {
        return focused;
      },
      blur() {
        focused = false;
      },
    };
  }

  type FocusNode = { id: string; focus: () => void; blur: () => void };

  function installFocusDocument() {
    const original = (globalThis as { document?: unknown }).document;
    let active: unknown = null;
    const nodes = new Map<string, FocusNode>();
    const register = (id: string) => {
      const existing = nodes.get(id);
      if (existing) return existing;
      const node: FocusNode = {
        id,
        focus: () => {
          active = node;
        },
        blur: () => {
          if (active === node) active = null;
        },
      };
      nodes.set(id, node);
      return node;
    };
    (globalThis as { document?: unknown }).document = {
      get activeElement() {
        return active;
      },
      getElementById: (id: string) => nodes.get(id) ?? null,
      querySelector: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    return {
      register,
      activate: (node: unknown) => {
        active = node;
      },
      active: () => active,
      restore: () => {
        (globalThis as { document?: unknown }).document = original;
      },
    };
  }

  function keyWithFlags(
    el: TestElement,
    keyName: string,
    extra: Record<string, unknown> = {},
  ) {
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    (el.props.onKeyDown as ((event: unknown) => void) | undefined)?.({
      key: keyName,
      preventDefault,
      stopPropagation,
      ...extra,
    });
    return { preventDefault, stopPropagation };
  }

  function wireStopDialog(
    tree: TestElement,
    focusDoc: ReturnType<typeof installFocusDocument>,
    backgroundNode?: unknown,
  ) {
    const cancel = focusDoc.register('stop-cancel');
    const confirm = focusDoc.register('stop-confirm');
    const root = {
      querySelector: (selector: string) => (selector === '#stop-cancel' ? cancel : null),
      querySelectorAll: () => [cancel, confirm],
      contains: (node: unknown) => node === cancel || node === confirm,
    } as unknown as Element;
    const dlg = byId(tree, 'dlg-stop');
    (dlg as unknown as { ref: { current: Element | null } }).ref.current = root;
    if (backgroundNode !== undefined) focusDoc.activate(backgroundNode);
    return { dlg, cancel, confirm, root };
  }

  function simulateTab(
    dlg: TestElement,
    focusDoc: ReturnType<typeof installFocusDocument>,
    nodes: FocusNode[],
    shiftKey: boolean,
  ) {
    const { preventDefault } = keyWithFlags(dlg, 'Tab', { shiftKey });
    const prevented = preventDefault.mock.calls.length > 0;
    if (!prevented) {
      const idx = nodes.indexOf(focusDoc.active() as FocusNode);
      const outside = { id: 'outside-dialog' } as FocusNode;
      if (idx === -1) focusDoc.activate(nodes[0]);
      else if (shiftKey) focusDoc.activate(idx > 0 ? nodes[idx - 1] : outside);
      else focusDoc.activate(idx < nodes.length - 1 ? nodes[idx + 1] : outside);
    }
    return prevented;
  }

  function expectStopTabLoop(
    dlg: TestElement,
    focusDoc: ReturnType<typeof installFocusDocument>,
    nodes: FocusNode[],
    initial: FocusNode,
  ) {
    focusDoc.activate(initial);
    expect(simulateTab(dlg, focusDoc, nodes, false)).toBe(false);
    expect(focusDoc.active()).toBe(nodes[1]);
    expect(simulateTab(dlg, focusDoc, nodes, false)).toBe(true);
    expect(focusDoc.active()).toBe(nodes[0]);
    expect(simulateTab(dlg, focusDoc, nodes, true)).toBe(true);
    expect(focusDoc.active()).toBe(nodes[1]);
    expect(simulateTab(dlg, focusDoc, nodes, true)).toBe(false);
    expect(focusDoc.active()).toBe(nodes[0]);
  }

  it('focuses #e-name on open, traps Tab/Shift+Tab inside the dialog and falls back to first focusable', () => {
    const nameEl = fakeEl('e-name');
    const other = fakeEl('e-close');
    const root = {
      querySelector: (selector: string) => (selector === '#e-name' ? nameEl : null),
      querySelectorAll: () => [nameEl, other],
    } as unknown as Element;
    expect(focusDialogInitial(root)).toBe(true);
    expect(nameEl.focused).toBe(true);
    expect(focusDialogInitial(null)).toBe(false);

    const fallbackRoot = {
      querySelector: () => null,
      querySelectorAll: () => [other, nameEl],
    } as unknown as Element;
    expect(focusDialogInitial(fallbackRoot)).toBe(true);
    expect(other.focused).toBe(true);

    const cancelEl = fakeEl('stop-cancel');
    const stopRoot = {
      querySelector: (selector: string) => (selector === '#stop-cancel' ? cancelEl : null),
      querySelectorAll: () => [other, cancelEl],
    } as unknown as Element;
    expect(focusDialogInitial(stopRoot, '#stop-cancel')).toBe(true);
    expect(cancelEl.focused).toBe(true);

    const nodes = [fakeEl('a'), fakeEl('b'), fakeEl('c')];
    const asElement = (value: unknown) => value as Element;
    let active: (typeof nodes)[number] = nodes[0];
    for (const n of nodes) {
      const fn = n.focus.bind(n);
      n.focus = () => {
        fn();
        active = n;
      };
    }
    const dialog = { querySelectorAll: () => nodes } as unknown as Element;
    expect(trapDialogFocus(dialog, asElement(nodes[1]), false)).toBe(false);
    expect(trapDialogFocus(dialog, asElement(nodes[2]), false)).toBe(true);
    expect(active).toBe(nodes[0]);
    expect(trapDialogFocus(dialog, asElement(nodes[0]), true)).toBe(true);
    expect(active).toBe(nodes[2]);
    expect(trapDialogFocus(dialog, null, false)).toBe(true);
    expect(active).toBe(nodes[0]);
    expect(trapDialogFocus(null, asElement(nodes[0]), false)).toBe(false);

    active = nodes[0];
    for (let i = 0; i < 25; i += 1) {
      const before = active;
      const handled = trapDialogFocus(dialog, asElement(active), false);
      if (!handled) {
        const idx = nodes.indexOf(before);
        active = nodes[Math.min(idx + 1, nodes.length - 1)];
      }
      expect(nodes).toContain(active);
    }
    active = nodes[0];
    for (let i = 0; i < 25; i += 1) {
      const before = active;
      const handled = trapDialogFocus(dialog, asElement(active), true);
      if (!handled) {
        const idx = nodes.indexOf(before);
        active = nodes[Math.max(idx - 1, 0)];
      }
      expect(nodes).toContain(active);
    }
  });

  it('renders the edit dialog with #dlg-edit, initial #e-name field and Tab handler', () => {
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose: vi.fn(),
      onSaved: vi.fn(),
    });
    const dlg = byId(h.tree(), 'dlg-edit');
    expect(dlg.props.role).toBe('dialog');
    expect(dlg.props['aria-modal']).toBe('true');
    expect(dlg.props['aria-labelledby']).toBe('edit-title');
    expect(typeof dlg.props.onKeyDown).toBe('function');
    expect(byId(h.tree(), 'e-name')).toBeTruthy();
  });

  it('refocuses #btn-edit after the modal closes from the header', () => {
    const h = headerHarness();
    click(byId(h.tree(), 'btn-edit'));
    h.render();
    const modalEl = collectElements(h.tree()).find((el) => el.type === ProjectEditModal);
    expect(modalEl).toBeTruthy();
    const focus = vi.fn();
    const btn = { focus };
    const origDocument = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      getElementById: (id: string) => (id === 'btn-edit' ? btn : null),
      querySelector: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    try {
      (modalEl?.props.onClose as (focusTrigger?: boolean) => void)(true);
      expect(focus).toHaveBeenCalledTimes(1);
      h.render();
      expect(collectElements(h.tree()).some((el) => el.type === ProjectEditModal)).toBe(false);
    } finally {
      (globalThis as { document?: unknown }).document = origDocument;
    }
  });

  it('inline stop confirmation keeps error visible for retry after failure', async () => {
    mockedPatchProject.mockRejectedValue(new ApiError(409, { detail: 'stopped' }));
    const h = headerHarness();
    click(byId(h.tree(), 'f-status'));
    h.render();
    click(collectElements(byId(h.tree(), 'pop-status')).filter((el) => el.props.role === 'option')[4]);
    h.render();
    expect(byId(h.tree(), 'dlg-stop')).toBeTruthy();
    expect(byId(h.tree(), 'f-status').props.children).toBeTruthy();
    click(byId(h.tree(), 'stop-confirm'));
    await flush();
    h.render();
    const stop = byId(h.tree(), 'dlg-stop');
    expect(
      collectElements(stop).some(
        (el) =>
          el.props.className === 'mf-err' &&
          el.props.children === '保存失败：项目已终止，不能再修改，请重试（当前输入 已终止）',
      ),
    ).toBe(true);
    expect(h.showToast).not.toHaveBeenCalled();
    expect(h.onSaved).not.toHaveBeenCalled();

    mockedPatchProject.mockReset();
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ status: '停止' })));
    click(byId(h.tree(), 'stop-confirm'));
    await flush();
    h.render();
    expect(collectElements(h.tree()).some((el) => el.props.id === 'dlg-stop')).toBe(false);
    expect(h.showToast).toHaveBeenCalledWith('已保存');
    expect(h.onSaved).toHaveBeenCalled();
  });

  it('modal stop confirmation shows its own failure error and retries', async () => {
    mockedPatchProject.mockRejectedValue(new ApiError(409, { detail: 'stopped' }));
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const showToast = vi.fn();
    const h = createHookHarness(ProjectEditModal, {
      project: projectRow(),
      user: admin,
      accounts,
      onClose,
      onSaved,
      showToast,
    });
    const statusSelect = collectElements(h.tree()).find((el) => el.props.id === 'e-status');
    (statusSelect?.props.onChange as ((value: string) => void) | undefined)?.('停止');
    h.render();
    const statusBtn = collectElements(h.tree()).find((el) => el.props.id === 'e-status');
    expect(statusBtn?.props.value).toBe('停止');
    expect(
      (statusBtn?.props.options as { value: string; label: string }[]).find((o) => o.value === '停止')
        ?.label,
    ).toBe('已终止');
    click(byId(h.tree(), 'e-save'));
    h.render();
    expect(byId(h.tree(), 'dlg-stop')).toBeTruthy();
    click(byId(h.tree(), 'stop-confirm'));
    await flush();
    h.render();
    const stop = byId(h.tree(), 'dlg-stop');
    expect(
      collectElements(stop).some(
        (el) =>
          el.props.className === 'mf-err' &&
          el.props.children === '保存失败：项目已终止，不能再修改，请重试（当前输入 状态 已终止）',
      ),
    ).toBe(true);
    expect(onSaved).not.toHaveBeenCalled();

    mockedPatchProject.mockReset();
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ status: '停止' })));
    click(byId(h.tree(), 'stop-confirm'));
    await flush();
    h.render();
    expect(collectElements(h.tree()).some((el) => el.props.id === 'dlg-stop')).toBe(false);
    expect(mockedPatchProject).toHaveBeenLastCalledWith(7, { status: '停止' }, { confirm: true });
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledWith(false);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(
      '保存失败：项目已终止，不能再修改，请重试（当前输入 状态 已终止）',
    );
  });

  it('inline owner/role/name failures retain draft and inline editor for retry', async () => {
    mockedPatchProject.mockRejectedValue(new ApiError(409, { detail: 'stopped' }));
    const h = headerHarness();
    click(byId(h.tree(), 'name-ctl'));
    h.render();
    const nameInput = byId(h.tree(), 'name-inline');
    (nameInput.props.onChange as (event: unknown) => void)({ target: { value: '新名字' } });
    h.render();
    key(byId(h.tree(), 'name-inline'), 'Enter');
    await flush();
    h.render();
    expect(byId(h.tree(), 'name-inline').props.value).toBe('新名字');
    expect(
      collectElements(h.tree()).some(
        (el) =>
          el.props.className === 'fld-err' &&
          el.props.children === '保存失败：项目已终止，不能再修改，请重试（当前输入 新名字）',
      ),
    ).toBe(true);
    mockedPatchProject.mockReset();
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ name: '新名字' })));
    key(byId(h.tree(), 'name-inline'), 'Enter');
    await flush();
    h.render();
    expect(collectElements(h.tree()).some((el) => el.props.id === 'name-inline')).toBe(false);
    expect(h.showToast).toHaveBeenCalledWith('已保存');

    mockedPatchProject.mockReset();
    mockedPatchProject.mockRejectedValue(new ApiError(409, { detail: 'stopped' }));
    const hr = headerHarness();
    click(byId(hr.tree(), 'f-role'));
    hr.render();
    const role = OWNER_ROLES.find((item) => item !== '产品经理') ?? OWNER_ROLES[0];
    const roleIndex = OWNER_ROLES.indexOf(role);
    click(collectElements(byId(hr.tree(), 'pop-role')).filter((el) => el.props.role === 'option')[roleIndex]);
    await flush();
    hr.render();
    expect(byId(hr.tree(), 'f-role').props.className).toContain('is-editing');
    expect(byId(hr.tree(), 'f-role').props['aria-activedescendant']).toBe(`pop-role-o${roleIndex}`);
    expect(
      collectElements(hr.tree()).some(
        (el) =>
          el.props.className === 'fld-err' &&
          el.props.children === `保存失败：项目已终止，不能再修改，请重试（当前输入 ${role}）`,
      ),
    ).toBe(true);
    mockedPatchProject.mockReset();
    mockedPatchProject.mockResolvedValue(detailRow(projectRow({ owner_role: role })));
    click(collectElements(byId(hr.tree(), 'pop-role')).filter((el) => el.props.role === 'option')[roleIndex]);
    await flush();
    hr.render();
    expect(collectElements(hr.tree()).some((el) => el.props.id === 'pop-role')).toBe(false);
    expect(hr.showToast).toHaveBeenCalledWith('已保存');

    mockedPatchProject.mockReset();
    mockedPatchProject.mockRejectedValue(new ApiError(409, { detail: 'stopped' }));
    const ho = headerHarness();
    click(byId(ho.tree(), 'f-owner'));
    ho.render();
    const ownerCombo = () =>
      collectElements(ho.tree()).find((el) => el.props.inputId === 'inline-owner');
    await (ownerCombo()?.props.onPick as (
      name: string,
      role: string | null,
      isAccount: boolean,
    ) => Promise<void>)('李四', null, false);
    ho.render();
    expect(ownerCombo()?.props.query).toBe('李四');
    expect(byId(ho.tree(), 'f-owner').props.className).toContain('is-editing');
    expect(
      collectElements(ho.tree()).some(
        (el) =>
          el.props.className === 'fld-err' &&
          el.props.children === '保存失败：项目已终止，不能再修改，请重试（当前输入 李四）',
      ),
    ).toBe(true);
    mockedPatchProject.mockReset();
    mockedPatchProject.mockResolvedValue(
      detailRow(projectRow({ owner: '李四', owner_role: '产品经理', owner_account_id: 2 })),
    );
    await (ownerCombo()?.props.onPick as (
      name: string,
      role: string | null,
      isAccount: boolean,
    ) => Promise<void>)('李四', null, false);
    ho.render();
    expect(ownerCombo()).toBeUndefined();
    expect(ho.showToast).toHaveBeenCalledWith('已保存');
  });

  it('traps keyboard focus in modal stop confirmation and restores focus on Esc/cancel', () => {
    mockedPatchProject.mockReset();
    const focusDoc = installFocusDocument();
    try {
      const statusBtn = focusDoc.register('e-status-btn');
      const onClose = vi.fn();
      const onSaved = vi.fn();
      const h = createHookHarness(ProjectEditModal, {
        project: projectRow(),
        user: admin,
        accounts,
        onClose,
        onSaved,
        showToast: vi.fn(),
      });
      const setStatusStop = () => {
        const select = collectElements(h.tree()).find((el) => el.props.id === 'e-status');
        (select?.props.onChange as ((value: string) => void) | undefined)?.('停止');
        h.render();
        click(byId(h.tree(), 'e-save'));
        h.render();
      };

      setStatusStop();
      const { dlg, cancel, confirm, root } = wireStopDialog(h.tree(), focusDoc, statusBtn);
      h.runEffects();
      expect(focusDoc.active()).toBe(cancel);
      expect((root as unknown as { contains: (node: unknown) => boolean }).contains(focusDoc.active())).toBe(true);

      const outside = { id: 'e-save-outside', focus: vi.fn(), blur: vi.fn() };
      focusDoc.activate(outside);
      const { preventDefault } = keyWithFlags(byId(h.tree(), 'dlg-edit'), 'Tab');
      expect(preventDefault).toHaveBeenCalled();
      expect(focusDoc.active()).toBe(cancel);

      expectStopTabLoop(dlg, focusDoc, [cancel, confirm], cancel);

      const esc = keyWithFlags(dlg, 'Escape');
      expect(esc.preventDefault).toHaveBeenCalled();
      expect(esc.stopPropagation).toHaveBeenCalled();
      expect(focusDoc.active()).toBe(statusBtn);
      h.render();
      expect(collectElements(h.tree()).some((el) => el.props.id === 'dlg-stop')).toBe(false);
      expect(
        collectElements(h.tree()).find((el) => el.props.id === 'e-status')?.props.value,
      ).toBe('进行中');
      expect(onClose).not.toHaveBeenCalled();

      setStatusStop();
      wireStopDialog(h.tree(), focusDoc, statusBtn);
      h.runEffects();
      expect(focusDoc.active()).toBe(cancel);
      click(byId(h.tree(), 'stop-cancel'));
      expect(focusDoc.active()).toBe(statusBtn);
      h.render();
      expect(collectElements(h.tree()).some((el) => el.props.id === 'dlg-stop')).toBe(false);
      expect(
        collectElements(h.tree()).find((el) => el.props.id === 'e-status')?.props.value,
      ).toBe('进行中');
    } finally {
      focusDoc.restore();
    }
  });

  it('traps keyboard focus in inline stop confirmation and restores focus on Esc/cancel', () => {
    const focusDoc = installFocusDocument();
    try {
      const trigger = focusDoc.register('f-status');
      const h = headerHarness();
      const openStop = () => {
        click(byId(h.tree(), 'f-status'));
        h.render();
        click(
          collectElements(byId(h.tree(), 'pop-status')).filter((el) => el.props.role === 'option')[4],
        );
        h.render();
      };

      openStop();
      const { dlg, cancel, confirm, root } = wireStopDialog(h.tree(), focusDoc, trigger);
      h.runEffects();
      expect(focusDoc.active()).toBe(cancel);
      expect((root as unknown as { contains: (node: unknown) => boolean }).contains(focusDoc.active())).toBe(true);

      expectStopTabLoop(dlg, focusDoc, [cancel, confirm], cancel);

      const esc = keyWithFlags(dlg, 'Escape');
      expect(esc.preventDefault).toHaveBeenCalled();
      expect(esc.stopPropagation).toHaveBeenCalled();
      expect(focusDoc.active()).toBe(trigger);
      h.render();
      expect(collectElements(h.tree()).some((el) => el.props.id === 'dlg-stop')).toBe(false);

      openStop();
      wireStopDialog(h.tree(), focusDoc, trigger);
      h.runEffects();
      expect(focusDoc.active()).toBe(cancel);
      click(byId(h.tree(), 'stop-cancel'));
      expect(focusDoc.active()).toBe(trigger);
      h.render();
      expect(collectElements(h.tree()).some((el) => el.props.id === 'dlg-stop')).toBe(false);
      expect(h.showToast).not.toHaveBeenCalled();
    } finally {
      focusDoc.restore();
    }
  });
});

describe('ProjectDetailEdit inline date range cancellation', () => {
  const g = globalThis as unknown as { window?: unknown; document?: unknown };

  function applyRef(el: TestElement | undefined, value: unknown) {
    if (!el) throw new Error('ref target not found');
    const ref =
      (el as unknown as { ref?: unknown }).ref ??
      (el.props as unknown as { ref?: unknown }).ref;
    if (typeof ref === 'function') (ref as (next: unknown) => void)(value);
    else if (ref && typeof ref === 'object') (ref as { current: unknown }).current = value;
  }

  function setupDom() {
    const prev = { window: g.window, document: g.document };
    const docListeners = new Map<string, Set<(event: unknown) => void>>();
    const winListeners = new Map<string, Set<(event: unknown) => void>>();
    const focusable = () => ({
      focus: vi.fn(),
      contains: () => false,
      getBoundingClientRect: () => ({
        left: 100,
        right: 200,
        top: 20,
        bottom: 40,
        width: 100,
        height: 20,
      }),
    });
    const byId: Record<string, unknown> = {
      'f-planStart': focusable(),
      'inline-range-planStart': { focus: vi.fn(), contains: () => false },
      'inline-range-planEnd': { focus: vi.fn(), contains: () => false },
    };
    g.window = {
      innerWidth: 1440,
      innerHeight: 900,
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        winListeners.get(type)?.delete(fn);
      },
    };
    g.document = {
      body: { nodeType: 1 },
      getElementById: (id: string) => byId[id] ?? null,
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        docListeners.get(type)?.delete(fn);
      },
    };
    return {
      docListeners: (type: string) => Array.from(docListeners.get(type) ?? []),
      restore: () => {
        if (prev.window === undefined) delete g.window;
        else g.window = prev.window;
        if (prev.document === undefined) delete g.document;
        else g.document = prev.document;
      },
    };
  }

  function mountChain(range: TestElement) {
    const inline = createHookHarness(
      InlineDateRange,
      range.props as unknown as Parameters<typeof InlineDateRange>[0],
    );
    const rootEl = collectElements(inline.tree()).find(
      (el) => el.props.className === 'inline-range-pop',
    );
    applyRef(rootEl, {
      getBoundingClientRect: () => ({
        left: 100,
        right: 420,
        top: 44,
        bottom: 120,
        width: 320,
        height: 76,
      }),
      contains: () => false,
    });
    inline.runEffects();
    const tree = inline.render();
    const root = collectElements(tree).find(
      (el) => el.props.className === 'inline-range-pop',
    )!;
    const fieldEl = collectElements(tree).find((el) => el.type === DateRangeField)!;
    const fieldProps = fieldEl.props as unknown as Parameters<typeof DateRangeField>[0];
    const field = createHookHarness(DateRangeField, fieldProps);
    return { field, fieldProps, root };
  }

  function typeStartAndCancel(
    h: ReturnType<typeof headerHarness>,
    cancel: (root: TestElement) => void,
  ) {
    click(byId(h.tree(), 'f-planStart'));
    h.render();
    const { field, fieldProps, root } = mountChain(byId(h.tree(), 'df-inline-planStart'));
    (byId(field.tree(), 'inline-range-planStart').props.onChange as (event: unknown) => void)({
      target: { value: '2026-12-10' },
    });
    field.render(fieldProps);
    h.render();
    cancel(root);
    (byId(field.tree(), 'inline-range-planStart').props.onBlur as (event: unknown) => void)({
      relatedTarget: null,
    });
    field.render(fieldProps);
    return h;
  }

  it('cancels a typed plan start on Esc without patching, clearing the end or keeping hidden errors', async () => {
    mockedPatchProject.mockResolvedValue(
      detailRow(projectRow({ plan_start_date: '2026-12-10', plan_finish_date: '2026-12-31' })),
    );
    const h = headerHarness();
    const dom = setupDom();
    try {
      typeStartAndCancel(h, (root) => {
        (root.props.onKeyDownCapture as (event: unknown) => void)({
          key: 'Escape',
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
        });
      });
      await flush();
      h.render();
      expect(mockedPatchProject).not.toHaveBeenCalled();
      expect(
        collectElements(h.tree()).some((el) => el.props.id === 'df-inline-planStart'),
      ).toBe(false);
      expect(renderToStaticMarkup(byId(h.tree(), 'f-planStart'))).toContain('2026-12-01');
      expect(renderToStaticMarkup(byId(h.tree(), 'f-planEnd'))).toContain('2026-12-31');

      click(byId(h.tree(), 'f-planStart'));
      h.render();
      const reopened = byId(h.tree(), 'df-inline-planStart');
      expect(reopened.props.errorStart ?? '').toBe('');
      expect(reopened.props.errorEnd ?? '').toBe('');
      const reopenedField = createHookHarness(
        DateRangeField,
        reopened.props as unknown as Parameters<typeof DateRangeField>[0],
      );
      expect(
        collectElements(reopenedField.tree()).filter(
          (el) => el.props.className === 'date-field-err',
        ),
      ).toHaveLength(0);
    } finally {
      dom.restore();
    }
  });

  it('cancels a typed plan start on outside mousedown without patching or clearing the end', async () => {
    mockedPatchProject.mockResolvedValue(
      detailRow(projectRow({ plan_start_date: '2026-12-10', plan_finish_date: '2026-12-31' })),
    );
    const h = headerHarness();
    const dom = setupDom();
    try {
      typeStartAndCancel(h, () => {
        const listeners = dom.docListeners('mousedown');
        expect(listeners.length).toBeGreaterThan(0);
        for (const listener of listeners) listener({ target: { closest: () => null } });
      });
      await flush();
      h.render();
      expect(mockedPatchProject).not.toHaveBeenCalled();
      expect(
        collectElements(h.tree()).some((el) => el.props.id === 'df-inline-planStart'),
      ).toBe(false);
      expect(renderToStaticMarkup(byId(h.tree(), 'f-planStart'))).toContain('2026-12-01');
      expect(renderToStaticMarkup(byId(h.tree(), 'f-planEnd'))).toContain('2026-12-31');
    } finally {
      dom.restore();
    }
  });
});
