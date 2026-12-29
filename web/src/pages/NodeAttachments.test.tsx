import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, deleteNodeAttachment, uploadNodeAttachment } from '../api/client';
import type {
  AuthUser,
  NodeAttachment,
  Phase,
  PhaseProgress,
  ProjectNode,
  ReminderItem,
} from '../api/types';
import {
  collectElements,
  createHookHarness,
  type TestElement,
} from '../test-utils/hookHarness';
import {
  NodeEditDialog,
  formatAttachmentSize,
  nodeEditFormFromNode,
} from './ProjectDetailPage';
import ProjectNodeTable from './ProjectNodeTable';
import { ReminderCenterView } from './ReminderCenterPage';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    uploadNodeAttachment: vi.fn(),
    deleteNodeAttachment: vi.fn(),
  };
});

const mockedUpload = vi.mocked(uploadNodeAttachment);
const mockedDelete = vi.mocked(deleteNodeAttachment);

beforeEach(() => {
  mockedUpload.mockReset();
  mockedDelete.mockReset();
});

const admin: AuthUser = {
  id: 1,
  username: 'admin',
  display_name: '管理员',
  job_role: '产品经理',
  role: 'admin',
  must_change_password: false,
  onboarding_completed: true,
};
const ownerMember: AuthUser = {
  ...admin,
  id: 3,
  username: 'alice',
  display_name: '爱丽丝',
  role: 'member',
};
const otherMember: AuthUser = {
  ...admin,
  id: 4,
  username: 'bob',
  display_name: '鲍勃',
  role: 'member',
};

function attachment(overrides: Partial<NodeAttachment> = {}): NodeAttachment {
  return {
    id: 1,
    name: '资料.pdf',
    size: 2048,
    mime: 'application/pdf',
    uploaded_by: '管理员',
    created_at: '2026-12-28T00:00:00',
    ...overrides,
  };
}

function node(overrides: Partial<ProjectNode> = {}): ProjectNode {
  return {
    node_no: 7,
    name: '设计图纸',
    phase: 'EVT',
    owner_role: '结构工程师',
    owner_name: '爱丽丝',
    owner_account_id: 3,
    updated_by: null,
    status: '进行中',
    plan_start_date: null,
    plan_date: null,
    actual_start_date: null,
    actual_date: null,
    node_progress: null,
    material_url: null,
    reviewer_account_id: null,
    reviewer_name: null,
    attachments: [],
    ...overrides,
  };
}

function dialogProps(overrides: Record<string, unknown> = {}) {
  const target = node();
  return {
    node: target,
    form: nodeEditFormFromNode(target),
    error: null,
    saving: false,
    onChange: vi.fn(),
    onCancel: vi.fn(),
    onSave: vi.fn(),
    user: admin,
    projectId: 7,
    ...overrides,
  };
}

function byId(tree: TestElement, id: string): TestElement {
  const found = collectElements(tree).find((el) => el.props.id === id);
  if (!found) throw new Error(`#${id} not found`);
  return found;
}

function byClass(tree: TestElement, cls: string): TestElement[] {
  return collectElements(tree).filter((el) =>
    String(el.props.className ?? '').split(/\s+/).includes(cls),
  );
}

function buttonByText(tree: TestElement, text: string): TestElement {
  const found = collectElements(tree).find(
    (el) => el.type === 'button' && el.props.children === text,
  );
  if (!found) throw new Error(`button ${text} not found`);
  return found;
}

function click(el: TestElement) {
  (el.props.onClick as ((event?: unknown) => void) | undefined)?.({
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    target: {},
    currentTarget: {},
  });
}

async function flush() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

describe('附件展示辅助', () => {
  it('formatAttachmentSize 用 KB/MB 一位小数', () => {
    expect(formatAttachmentSize(2048)).toBe('2.0 KB');
    expect(formatAttachmentSize(512 * 1024)).toBe('512.0 KB');
    expect(formatAttachmentSize(1024 * 1024)).toBe('1.0 MB');
    expect(formatAttachmentSize(3 * 1024 * 1024 + 512 * 1024)).toBe('3.5 MB');
  });
});

describe('NodeEditDialog 输出资料附件区', () => {
  it('管理员/负责人可见列表、上传与删除按钮；不可管时只读', () => {
    const props = dialogProps({
      node: node({ attachments: [attachment()] }),
    });
    const adminHtml = renderToStaticMarkup(<NodeEditDialog {...props} />);
    expect(adminHtml).toContain(
      '<label class="field-label" for="n-edit-attachments">输出资料附件<span class="opt">选填</span></label>',
    );
    expect(adminHtml).toContain('资料.pdf · 2.0 KB');
    expect(adminHtml).toContain('添加文件');
    expect(adminHtml).toContain('>删除</button>');
    expect(adminHtml).toContain('id="n-edit-attachments"');
    expect(adminHtml).toMatch(/type="file"[^>]*multiple=""/);
    // 位于输出资料链接下方
    expect(adminHtml.indexOf('for="n-edit-material"')).toBeLessThan(
      adminHtml.indexOf('for="n-edit-attachments"'),
    );

    const ownerHtml = renderToStaticMarkup(
      <NodeEditDialog
        {...props}
        user={ownerMember}
      />,
    );
    expect(ownerHtml).toContain('添加文件');
    expect(ownerHtml).toContain('>删除</button>');

    const readonlyCases = [
      { user: otherMember, stopped: false },
      { user: admin, stopped: true },
    ];
    for (const extra of readonlyCases) {
      const html = renderToStaticMarkup(<NodeEditDialog {...props} {...extra} />);
      expect(html).toContain('资料.pdf · 2.0 KB');
      expect(html).not.toContain('添加文件');
      expect(html).not.toContain('>删除</button>');
      expect(html).not.toContain('id="n-edit-attachments"');
    }
  });

  it('成员负责人打开编辑弹窗可见附件上传与删除，负责人/岗位/审核人只读、资料链接可改', () => {
    const html = renderToStaticMarkup(
      <NodeEditDialog
        {...dialogProps({
          node: node({ attachments: [attachment()] }),
          user: ownerMember,
        })}
      />,
    );
    expect(html).toContain('添加文件');
    expect(html).toContain('>删除</button>');
    expect(html).toMatch(/id="n-edit-owner"[^>]*disabled=""/);
    expect(html).toMatch(/id="n-role-btn"[^>]*disabled=""/);
    expect(html).toMatch(/id="n-edit-reviewer"[^>]*disabled=""/);
    const material = html.slice(html.indexOf('id="n-edit-material"'));
    expect(material.slice(0, material.indexOf('>'))).not.toContain('disabled');
  });

  it('选文件即逐个校验类型/大小/数量，成功逐个上传并保留，失败红字提示', async () => {
    mockedUpload.mockResolvedValueOnce({ attachment: attachment() });
    const onAttachmentsChanged = vi.fn();
    const h = createHookHarness(
      NodeEditDialog,
      dialogProps({ onAttachmentsChanged }),
    );
    const input = byId(h.tree(), 'n-edit-attachments');
    const files = [
      { name: 'evil.exe', size: 10 } as File,
      { name: 'big.pdf', size: 51 * 1024 * 1024 } as File,
      { name: '资料.pdf', size: 2048 } as File,
    ];
    (input.props.onChange as (event: unknown) => void)({
      currentTarget: { files, value: '' },
    });
    await flush();
    h.render();

    expect(mockedUpload).toHaveBeenCalledTimes(1);
    expect(mockedUpload).toHaveBeenCalledWith(7, 7, files[2]);
    expect(onAttachmentsChanged).toHaveBeenCalledTimes(1);
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('资料.pdf · 2.0 KB');
    expect(html).toContain('role="alert"');
    expect(html).toContain('不支持的文件类型：evil.exe');
    expect(html).toContain('文件不能超过 50MB（当前 51.0 MB）');
  });

  it('上传接口失败显示后端中文文案，已成功保留', async () => {
    mockedUpload
      .mockResolvedValueOnce({ attachment: attachment({ id: 2, name: 'ok.txt', size: 1024, mime: 'text/plain' }) })
      .mockRejectedValueOnce(new ApiError(422, { detail: '不能上传空文件' }));
    const h = createHookHarness(NodeEditDialog, dialogProps());
    const input = byId(h.tree(), 'n-edit-attachments');
    (input.props.onChange as (event: unknown) => void)({
      currentTarget: {
        files: [
          { name: 'ok.txt', size: 1024 } as File,
          { name: 'empty.txt', size: 0 } as File,
        ],
        value: '',
      },
    });
    await flush();
    h.render();
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('ok.txt · 1.0 KB');
    expect(html).toContain('role="alert"');
    expect(html).toContain('不能上传空文件');
  });

  it('已有 5 个附件时再选文件提示上限且不上传', async () => {
    const list = Array.from({ length: 5 }, (_, i) =>
      attachment({ id: i + 1, name: `f${i}.txt`, mime: 'text/plain' }),
    );
    const h = createHookHarness(
      NodeEditDialog,
      dialogProps({ node: node({ attachments: list }) }),
    );
    const input = byId(h.tree(), 'n-edit-attachments');
    (input.props.onChange as (event: unknown) => void)({
      currentTarget: { files: [{ name: 'f5.txt', size: 10 } as File], value: '' },
    });
    await flush();
    h.render();
    expect(mockedUpload).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(h.tree())).toContain('每个节点最多 5 个附件');
  });

  it('删除需二次确认：取消不删、确认后调用接口移除，失败显示中文错误', async () => {
    const onAttachmentsChanged = vi.fn();
    const onConfirmOpenChange = vi.fn();
    const list = [
      attachment({ id: 1, name: 'a.txt', size: 1024, mime: 'text/plain' }),
      attachment({ id: 2, name: 'b.txt', size: 2048, mime: 'text/plain' }),
    ];
    const h = createHookHarness(
      NodeEditDialog,
      dialogProps({
        node: node({ attachments: list }),
        onAttachmentsChanged,
        onConfirmOpenChange,
      }),
    );
    click(buttonByText(h.tree(), '删除'));
    h.render();
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(true);
    expect(renderToStaticMarkup(h.tree())).toContain('确认删除？');
    expect(mockedDelete).not.toHaveBeenCalled();

    click(buttonByText(h.tree(), '取消'));
    h.render();
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(false);
    expect(renderToStaticMarkup(h.tree())).not.toContain('确认删除？');
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(h.tree())).toContain('a.txt · 1.0 KB');

    mockedDelete.mockResolvedValueOnce({ deleted: 1 });
    click(buttonByText(h.tree(), '删除'));
    h.render();
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(true);
    click(buttonByText(h.tree(), '确认'));
    await flush();
    h.render();
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(false);
    expect(mockedDelete).toHaveBeenCalledWith(7, 7, 1);
    const html = renderToStaticMarkup(h.tree());
    expect(html).not.toContain('a.txt · 1.0 KB');
    expect(html).toContain('b.txt · 2.0 KB');
    expect(html).not.toContain('确认删除？');
    expect(onAttachmentsChanged).toHaveBeenCalledTimes(1);

    mockedDelete.mockRejectedValueOnce(new ApiError(404, { detail: 'attachment_not_found' }));
    click(buttonByText(h.tree(), '删除'));
    h.render();
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(true);
    click(buttonByText(h.tree(), '确认'));
    await flush();
    h.render();
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(false);
    const failed = renderToStaticMarkup(h.tree());
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('附件不存在');
    expect(failed).toContain('b.txt · 2.0 KB');
  });

  it('确认删除态按 Esc 先取消确认，不关闭弹窗', () => {
    const onCancel = vi.fn();
    const onConfirmOpenChange = vi.fn();
    const h = createHookHarness(
      NodeEditDialog,
      dialogProps({
        node: node({ attachments: [attachment()] }),
        onCancel,
        onConfirmOpenChange,
      }),
    );
    click(buttonByText(h.tree(), '删除'));
    h.render();
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(true);
    const overlay = collectElements(h.tree()).find(
      (el) => el.props.className === 'overlay',
    )!;
    const stopPropagation = vi.fn();
    (overlay.props.onKeyDown as (event: unknown) => void)({
      key: 'Escape',
      preventDefault: vi.fn(),
      stopPropagation,
    });
    h.render();
    expect(stopPropagation).toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(onConfirmOpenChange).toHaveBeenLastCalledWith(false);
    expect(renderToStaticMarkup(h.tree())).not.toContain('确认删除？');
  });
});

describe('节点行资料附件与提醒中心附件行', () => {
  const phaseProgress: Record<Phase, PhaseProgress> = {
    立项: { completed: 0, applicable: 0 },
    EVT: { completed: 0, applicable: 1 },
    DVT: { completed: 0, applicable: 0 },
  };

  it('有附件时节点名称格显示资料附件行，文件名可点新标签打开并阻止冒泡', () => {
    vi.stubEnv('BASE_URL', '/tracker/');
    try {
      const h = createHookHarness(ProjectNodeTable, {
        groups: [
          {
            phase: 'EVT' as Phase,
            nodes: [
              node({
                attachments: [
                  attachment({ id: 11, name: '设计 图.pdf' }),
                  attachment({ id: 12, name: 'BOM.xlsx', size: 4096 }),
                ],
              }),
            ],
          },
        ],
        phaseProgress,
        stopped: false,
        today: '2026-12-28',
        projectId: 7,
        user: admin,
        member: false,
      });
      const html = renderToStaticMarkup(h.tree());
      expect(html).toContain('资料附件：');
      expect(html).toContain(
        'href="/tracker/api/projects/7/nodes/7/attachments/11/download" target="_blank" rel="noopener noreferrer"',
      );
      expect(html).toContain('>设计 图.pdf</a>');
      expect(html).toContain(
        'href="/tracker/api/projects/7/nodes/7/attachments/12/download"',
      );
      expect(html).toContain('>BOM.xlsx</a>');
      const links = byClass(h.tree(), 'n-meta-link');
      const stopPropagation = vi.fn();
      (links[0].props.onClick as (event: unknown) => void)({ stopPropagation });
      expect(stopPropagation).toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('无附件时不渲染资料附件行的只读角色；管理员/负责人无附件仍显示＋添加文件', () => {
    const readonlyHtml = renderToStaticMarkup(
      <ProjectNodeTable
        groups={[{ phase: 'EVT', nodes: [node({ attachments: [] })] }]}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-28"
        projectId={7}
        user={otherMember}
        member
      />,
    );
    expect(readonlyHtml).not.toContain('资料附件：');
    const anonHtml = renderToStaticMarkup(
      <ProjectNodeTable
        groups={[{ phase: 'EVT', nodes: [node({ attachments: [] })] }]}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-28"
        projectId={7}
        user={null}
      />,
    );
    expect(anonHtml).not.toContain('资料附件：');
    const stoppedReadonly = renderToStaticMarkup(
      <ProjectNodeTable
        groups={[{ phase: 'EVT', nodes: [node({ attachments: [] })] }]}
        phaseProgress={phaseProgress}
        stopped
        today="2026-12-28"
        projectId={7}
        user={admin}
      />,
    );
    expect(stoppedReadonly).not.toContain('资料附件：');

    for (const user of [admin, ownerMember]) {
      const html = renderToStaticMarkup(
        <ProjectNodeTable
          groups={[{ phase: 'EVT', nodes: [node({ attachments: [] })] }]}
          phaseProgress={phaseProgress}
          stopped={false}
          today="2026-12-28"
          projectId={7}
          user={user}
        />,
      );
      expect(html).toContain('资料附件：');
      expect(html).toContain('＋添加文件');
      expect(html).toContain('id="n-attach-p7-n7"');
      expect(html).toMatch(/type="file"[^>]*multiple=""/);
      expect(html).not.toContain('>删除</button>');
    }
  });

  it('可管有附件显示文件名＋删除＋添加；非负责人成员/终止项目/未登录只读仅文件名', () => {
    const list = [attachment({ id: 11, name: '设计 图.pdf' })];
    const adminHtml = renderToStaticMarkup(
      <ProjectNodeTable
        groups={[{ phase: 'EVT', nodes: [node({ attachments: list })] }]}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-28"
        projectId={7}
        user={admin}
      />,
    );
    expect(adminHtml).toContain('>设计 图.pdf</a>');
    expect(adminHtml).toContain('>删除</button>');
    expect(adminHtml).toContain('＋添加文件');
    expect(adminHtml).toContain('id="n-attach-p7-n7"');

    const ownerHtml = renderToStaticMarkup(
      <ProjectNodeTable
        groups={[{ phase: 'EVT', nodes: [node({ attachments: list })] }]}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-28"
        projectId={7}
        user={ownerMember}
      />,
    );
    expect(ownerHtml).toContain('>删除</button>');
    expect(ownerHtml).toContain('＋添加文件');

    const readonlyCases: Record<string, unknown>[] = [
      { user: otherMember, member: true, stopped: false },
      { user: admin, stopped: true },
      { user: null, stopped: false },
    ];
    for (const extra of readonlyCases) {
      const html = renderToStaticMarkup(
        <ProjectNodeTable
          groups={[{ phase: 'EVT', nodes: [node({ attachments: list })] }]}
          phaseProgress={phaseProgress}
          stopped={false}
          today="2026-12-28"
          projectId={7}
          {...extra}
        />,
      );
      expect(html).toContain('>设计 图.pdf</a>');
      expect(html).not.toContain('＋添加文件');
      expect(html).not.toContain('>删除</button>');
      expect(html).not.toContain('id="n-attach-p7-n7"');
    }
  });

  function inlineProps(
    nodes: ProjectNode[],
    extra: Record<string, unknown> = {},
  ) {
    return {
      groups: [{ phase: 'EVT' as Phase, nodes }],
      phaseProgress,
      stopped: false,
      today: '2026-12-28',
      projectId: 7,
      user: admin as AuthUser | null,
      member: false,
      ...extra,
    };
  }

  it('行内多选逐个上传：成功立即显示文件名链接，onSaved 回写新列表并 toast', async () => {
    vi.stubEnv('BASE_URL', '/tracker/');
    try {
      const first = attachment({ id: 21, name: 'a.pdf', mime: 'application/pdf' });
      const second = attachment({ id: 22, name: 'b.txt', size: 1024, mime: 'text/plain' });
      mockedUpload
        .mockResolvedValueOnce({ attachment: first })
        .mockResolvedValueOnce({ attachment: second });
      const onSaved = vi.fn();
      const showToast = vi.fn();
      const target = node({ attachments: [] });
      const h = createHookHarness(
        ProjectNodeTable,
        inlineProps([target], { onSaved, showToast }),
      );
      const input = byId(h.tree(), 'n-attach-p7-n7');
      const files = [
        { name: 'a.pdf', size: 100 } as File,
        { name: 'b.txt', size: 100 } as File,
      ];
      const currentTarget = { files, value: 'x' };
      (input.props.onChange as (event: unknown) => void)({ currentTarget });
      expect(currentTarget.value).toBe('');
      await flush();
      h.render();

      expect(mockedUpload).toHaveBeenCalledTimes(2);
      expect(mockedUpload).toHaveBeenNthCalledWith(1, 7, 7, files[0]);
      expect(mockedUpload).toHaveBeenNthCalledWith(2, 7, 7, files[1]);
      const html = renderToStaticMarkup(h.tree());
      expect(html).toContain(
        'href="/tracker/api/projects/7/nodes/7/attachments/21/download" target="_blank" rel="noopener noreferrer"',
      );
      expect(html).toContain('>a.pdf</a>');
      expect(html).toContain('>b.txt</a>');
      expect(onSaved).toHaveBeenCalledWith({ ...target, attachments: [first, second] });
      expect(showToast).toHaveBeenCalledWith('附件已上传');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('行内上传按类型→大小→数量校验，第 6 个被拒并保留已成功文件、红字 role=alert', async () => {
    const existing = Array.from({ length: 4 }, (_, i) =>
      attachment({ id: i + 1, name: `f${i}.txt`, mime: 'text/plain' }),
    );
    const ok = attachment({ id: 9, name: 'ok.txt', mime: 'text/plain' });
    mockedUpload.mockResolvedValueOnce({ attachment: ok });
    const h = createHookHarness(
      ProjectNodeTable,
      inlineProps([node({ attachments: existing })]),
    );
    const input = byId(h.tree(), 'n-attach-p7-n7');
    const files = [
      { name: 'evil.exe', size: 10 } as File,
      { name: 'big.pdf', size: 51 * 1024 * 1024 } as File,
      { name: 'ok.txt', size: 10 } as File,
      { name: 'extra.txt', size: 10 } as File,
    ];
    (input.props.onChange as (event: unknown) => void)({
      currentTarget: { files, value: '' },
    });
    await flush();
    h.render();

    expect(mockedUpload).toHaveBeenCalledTimes(1);
    expect(mockedUpload).toHaveBeenCalledWith(7, 7, files[2]);
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('>ok.txt</a>');
    expect(html).toContain('role="alert"');
    expect(html).toContain('不支持的文件类型：evil.exe');
    expect(html).toContain('文件不能超过 50MB（当前 51.0 MB）');
    expect(html).toContain('每个节点最多 5 个附件');
    expect(html).toContain(
      '不支持的文件类型：evil.exe；文件不能超过 50MB（当前 51.0 MB）；每个节点最多 5 个附件',
    );
  });

  it('行内已有 5 个附件时再选提示上限且不上传', async () => {
    const list = Array.from({ length: 5 }, (_, i) =>
      attachment({ id: i + 1, name: `f${i}.txt`, mime: 'text/plain' }),
    );
    const h = createHookHarness(
      ProjectNodeTable,
      inlineProps([node({ attachments: list })]),
    );
    const input = byId(h.tree(), 'n-attach-p7-n7');
    (input.props.onChange as (event: unknown) => void)({
      currentTarget: { files: [{ name: 'f5.txt', size: 10 } as File], value: '' },
    });
    await flush();
    h.render();
    expect(mockedUpload).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(h.tree())).toContain('每个节点最多 5 个附件');
  });

  it('行内上传接口失败显示后端中文文案，已成功保留', async () => {
    mockedUpload
      .mockResolvedValueOnce({
        attachment: attachment({ id: 2, name: 'ok.txt', size: 1024, mime: 'text/plain' }),
      })
      .mockRejectedValueOnce(new ApiError(422, { detail: '不能上传空文件' }));
    const h = createHookHarness(
      ProjectNodeTable,
      inlineProps([node({ attachments: [] })]),
    );
    const input = byId(h.tree(), 'n-attach-p7-n7');
    (input.props.onChange as (event: unknown) => void)({
      currentTarget: {
        files: [
          { name: 'ok.txt', size: 1024 } as File,
          { name: 'empty.txt', size: 0 } as File,
        ],
        value: '',
      },
    });
    await flush();
    h.render();
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('>ok.txt</a>');
    expect(html).toContain('role="alert"');
    expect(html).toContain('不能上传空文件');
  });

  it('行内上传中显示「上传中…」并禁用输入与删除/添加按钮', async () => {
    let resolveUpload: (value: { attachment: NodeAttachment }) => void = () => {};
    mockedUpload.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUpload = resolve;
        }),
    );
    const h = createHookHarness(
      ProjectNodeTable,
      inlineProps([node({ attachments: [attachment({ id: 1, name: 'a.txt' })] })]),
    );
    const input = byId(h.tree(), 'n-attach-p7-n7');
    (input.props.onChange as (event: unknown) => void)({
      currentTarget: { files: [{ name: 'b.txt', size: 10 } as File], value: '' },
    });
    h.render();
    const busyHtml = renderToStaticMarkup(h.tree());
    expect(busyHtml).toContain('上传中…');
    expect(busyHtml).not.toContain('＋添加文件');
    const busyButtons = collectElements(h.tree()).filter(
      (el) => el.type === 'button' && el.props.disabled === true,
    );
    expect(busyButtons.length).toBeGreaterThanOrEqual(2);
    expect(byId(h.tree(), 'n-attach-p7-n7').props.disabled).toBe(true);

    resolveUpload({ attachment: attachment({ id: 2, name: 'b.txt', mime: 'text/plain' }) });
    await flush();
    h.render();
    const doneHtml = renderToStaticMarkup(h.tree());
    expect(doneHtml).toContain('＋添加文件');
    expect(doneHtml).not.toContain('上传中…');
    expect(doneHtml).toContain('>b.txt</a>');
  });

  it('行内成功上传后，props 附件变化（弹窗改后回传）以 props 为准不被旧状态盖住', async () => {
    const original = attachment({ id: 1, name: 'a.txt', mime: 'text/plain' });
    const uploaded = attachment({ id: 2, name: 'b.txt', mime: 'text/plain' });
    const fromDialog = attachment({ id: 3, name: 'c.pdf', mime: 'application/pdf' });
    mockedUpload.mockResolvedValueOnce({ attachment: uploaded });
    const target = node({ attachments: [original] });
    const h = createHookHarness(ProjectNodeTable, inlineProps([target]));
    const input = byId(h.tree(), 'n-attach-p7-n7');
    (input.props.onChange as (event: unknown) => void)({
      currentTarget: { files: [{ name: 'b.txt', size: 10 } as File], value: '' },
    });
    await flush();
    h.render();
    const localHtml = renderToStaticMarkup(h.tree());
    expect(localHtml).toContain('>b.txt</a>');
    expect(localHtml).toContain('>a.txt</a>');

    h.render(
      inlineProps([node({ attachments: [original, fromDialog] })], { user: admin }),
    );
    const nextHtml = renderToStaticMarkup(h.tree());
    expect(nextHtml).toContain('>c.pdf</a>');
    expect(nextHtml).not.toContain('>b.txt</a>');
  });

  function deleteButtons(tree: TestElement): TestElement[] {
    return collectElements(tree).filter(
      (el) => el.type === 'button' && el.props.children === '删除',
    );
  }

  it('行内删除二次确认：取消/Esc 不删，确认调用接口移除并回写；失败红字保留', async () => {
    const first = attachment({ id: 1, name: 'a.txt', size: 1024, mime: 'text/plain' });
    const second = attachment({ id: 2, name: 'b.txt', size: 2048, mime: 'text/plain' });
    const onSaved = vi.fn();
    const showToast = vi.fn();
    mockedDelete.mockResolvedValueOnce({ deleted: 1 });
    const target = node({ attachments: [first, second] });
    const h = createHookHarness(
      ProjectNodeTable,
      inlineProps([target], { onSaved, showToast }),
    );
    click(deleteButtons(h.tree())[0]);
    h.render();
    expect(renderToStaticMarkup(h.tree())).toContain('确认删除？');
    expect(mockedDelete).not.toHaveBeenCalled();

    click(buttonByText(h.tree(), '取消'));
    h.render();
    expect(renderToStaticMarkup(h.tree())).not.toContain('确认删除？');
    expect(mockedDelete).not.toHaveBeenCalled();

    click(deleteButtons(h.tree())[0]);
    h.render();
    const confirmWrap = byClass(h.tree(), 'n-attach-confirm')[0];
    const stopPropagation = vi.fn();
    const preventDefault = vi.fn();
    (confirmWrap.props.onKeyDown as (event: unknown) => void)({
      key: 'Escape',
      preventDefault,
      stopPropagation,
    });
    expect(stopPropagation).toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalled();
    h.render();
    expect(renderToStaticMarkup(h.tree())).not.toContain('确认删除？');
    expect(mockedDelete).not.toHaveBeenCalled();

    click(deleteButtons(h.tree())[0]);
    h.render();
    click(buttonByText(h.tree(), '确认'));
    await flush();
    h.render();
    expect(mockedDelete).toHaveBeenCalledWith(7, 7, 1);
    const removedHtml = renderToStaticMarkup(h.tree());
    expect(removedHtml).not.toContain('>a.txt</a>');
    expect(removedHtml).toContain('>b.txt</a>');
    expect(removedHtml).not.toContain('确认删除？');
    expect(onSaved).toHaveBeenCalledWith({ ...target, attachments: [second] });
    expect(showToast).toHaveBeenCalledWith('附件已删除');

    mockedDelete.mockRejectedValueOnce(new ApiError(404, { detail: 'attachment_not_found' }));
    click(deleteButtons(h.tree())[0]);
    h.render();
    click(buttonByText(h.tree(), '确认'));
    await flush();
    h.render();
    const failedHtml = renderToStaticMarkup(h.tree());
    expect(failedHtml).toContain('role="alert"');
    expect(failedHtml).toContain('附件不存在');
    expect(failedHtml).toContain('>b.txt</a>');
    expect(failedHtml).not.toContain('确认删除？');
  });

  it('D1 回归：行内上传后 props 回到空（弹窗删除）不复活已删附件', async () => {
    const a = attachment({ id: 1, name: 'a.txt', mime: 'text/plain' });
    mockedUpload.mockResolvedValueOnce({ attachment: a });
    const h = createHookHarness(
      ProjectNodeTable,
      inlineProps([node({ attachments: [] })]),
    );
    const input = byId(h.tree(), 'n-attach-p7-n7');
    (input.props.onChange as (event: unknown) => void)({
      currentTarget: { files: [{ name: 'a.txt', size: 10 } as File], value: '' },
    });
    await flush();
    h.render();
    expect(renderToStaticMarkup(h.tree())).toContain('>a.txt</a>');

    h.render(inlineProps([node({ attachments: [] })]));
    h.runEffects();
    const html = renderToStaticMarkup(h.tree());
    expect(html).not.toContain('>a.txt</a>');
    expect(html).toContain('＋添加文件');
  });

  it('D1 回归：原有 [orig] 行内上传 b 后 props 回 [orig] 只显示 orig', async () => {
    const orig = attachment({ id: 1, name: 'orig.txt', mime: 'text/plain' });
    const b = attachment({ id: 2, name: 'b.txt', mime: 'text/plain' });
    mockedUpload.mockResolvedValueOnce({ attachment: b });
    const h = createHookHarness(
      ProjectNodeTable,
      inlineProps([node({ attachments: [orig] })]),
    );
    const input = byId(h.tree(), 'n-attach-p7-n7');
    (input.props.onChange as (event: unknown) => void)({
      currentTarget: { files: [{ name: 'b.txt', size: 10 } as File], value: '' },
    });
    await flush();
    h.render();
    const uploadedHtml = renderToStaticMarkup(h.tree());
    expect(uploadedHtml).toContain('>orig.txt</a>');
    expect(uploadedHtml).toContain('>b.txt</a>');

    h.render(inlineProps([node({ attachments: [orig] })]));
    h.runEffects();
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('>orig.txt</a>');
    expect(html).not.toContain('>b.txt</a>');
  });

  it('D1/AC5 行内上传/删除与弹窗增删交替后以 props 为准', async () => {
    const orig = attachment({ id: 1, name: 'orig.txt', mime: 'text/plain' });
    const b = attachment({ id: 2, name: 'b.txt', mime: 'text/plain' });
    const c = attachment({ id: 3, name: 'c.pdf', mime: 'application/pdf' });
    mockedUpload.mockResolvedValueOnce({ attachment: b });
    mockedDelete.mockResolvedValueOnce({ deleted: 1 });
    const onSaved = vi.fn();
    let currentProps = inlineProps([node({ attachments: [orig] })], { onSaved });
    const h = createHookHarness(ProjectNodeTable, currentProps);
    const input = byId(h.tree(), 'n-attach-p7-n7');
    (input.props.onChange as (event: unknown) => void)({
      currentTarget: { files: [{ name: 'b.txt', size: 10 } as File], value: '' },
    });
    await flush();
    h.render(currentProps);
    expect(renderToStaticMarkup(h.tree())).toContain('>b.txt</a>');
    expect(onSaved).toHaveBeenLastCalledWith({
      ...node({ attachments: [orig] }),
      attachments: [orig, b],
    });

    currentProps = inlineProps([node({ attachments: [orig, b] })], { onSaved });
    h.render(currentProps);
    h.runEffects();
    expect(renderToStaticMarkup(h.tree())).toContain('>b.txt</a>');

    currentProps = inlineProps([node({ attachments: [orig, b, c] })], { onSaved });
    h.render(currentProps);
    h.runEffects();
    const addedHtml = renderToStaticMarkup(h.tree());
    expect(addedHtml).toContain('>orig.txt</a>');
    expect(addedHtml).toContain('>b.txt</a>');
    expect(addedHtml).toContain('>c.pdf</a>');

    currentProps = inlineProps([node({ attachments: [orig, c] })], { onSaved });
    h.render(currentProps);
    h.runEffects();
    const deletedHtml = renderToStaticMarkup(h.tree());
    expect(deletedHtml).toContain('>orig.txt</a>');
    expect(deletedHtml).not.toContain('>b.txt</a>');
    expect(deletedHtml).toContain('>c.pdf</a>');

    click(deleteButtons(h.tree())[0]);
    h.render(currentProps);
    click(buttonByText(h.tree(), '确认'));
    await flush();
    h.render(currentProps);
    const inlineDeletedHtml = renderToStaticMarkup(h.tree());
    expect(inlineDeletedHtml).not.toContain('>orig.txt</a>');
    expect(inlineDeletedHtml).toContain('>c.pdf</a>');
    expect(onSaved).toHaveBeenLastCalledWith({
      ...node({ attachments: [orig, c] }),
      attachments: [c],
    });

    currentProps = inlineProps([node({ attachments: [c] })], { onSaved });
    h.render(currentProps);
    h.runEffects();
    const syncedHtml = renderToStaticMarkup(h.tree());
    expect(syncedHtml).toContain('>c.pdf</a>');
    expect(syncedHtml).not.toContain('>orig.txt</a>');
  });

  it('D4 删到最后一个附件后：可管仍显示＋添加文件，只读用户该行消失', async () => {
    const only = attachment({ id: 1, name: 'only.txt', mime: 'text/plain' });
    mockedDelete.mockResolvedValueOnce({ deleted: 1 });
    const h = createHookHarness(
      ProjectNodeTable,
      inlineProps([node({ attachments: [only] })]),
    );
    click(deleteButtons(h.tree())[0]);
    h.render();
    click(buttonByText(h.tree(), '确认'));
    await flush();
    h.render();
    const html = renderToStaticMarkup(h.tree());
    expect(html).toContain('资料附件：');
    expect(html).toContain('＋添加文件');
    expect(html).not.toContain('>only.txt</a>');
    expect(html).not.toContain('>删除</button>');

    const reader = createHookHarness(
      ProjectNodeTable,
      inlineProps([node({ attachments: [only] })], {
        user: otherMember,
        member: true,
      }),
    );
    expect(renderToStaticMarkup(reader.tree())).toContain('资料附件：');
    reader.render(
      inlineProps([node({ attachments: [] })], {
        user: otherMember,
        member: true,
      }),
    );
    expect(renderToStaticMarkup(reader.tree())).not.toContain('资料附件：');
  });

  it('D4 行级 Esc 冒泡：取消确认不删、preventDefault 并阻止冒泡（不关无关层）', () => {
    const only = attachment({ id: 1, name: 'a.txt', mime: 'text/plain' });
    const onSaved = vi.fn();
    const h = createHookHarness(
      ProjectNodeTable,
      inlineProps([node({ attachments: [only] })], { onSaved }),
    );
    click(deleteButtons(h.tree())[0]);
    h.render();
    expect(renderToStaticMarkup(h.tree())).toContain('确认删除？');
    const row = collectElements(h.tree()).find(
      (el) =>
        String(el.props.className ?? '').split(/\s+/).includes('n-meta-row') &&
        collectElements(el).some(
          (child) => child.props.className === 'n-attach-confirm',
        ),
    );
    expect(row).toBeTruthy();
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    (row!.props.onKeyDown as (event: unknown) => void)({
      key: 'Escape',
      preventDefault,
      stopPropagation,
    });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    h.render();
    const html = renderToStaticMarkup(h.tree());
    expect(html).not.toContain('确认删除？');
    expect(html).toContain('>a.txt</a>');
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();

    click(deleteButtons(h.tree())[0]);
    h.render();
    const row2 = collectElements(h.tree()).find(
      (el) =>
        String(el.props.className ?? '').split(/\s+/).includes('n-meta-row') &&
        collectElements(el).some(
          (child) => child.props.className === 'n-attach-confirm',
        ),
    )!;
    const enterEvent = {
      key: 'Enter',
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    };
    (row2.props.onKeyDown as (event: unknown) => void)(enterEvent);
    expect(enterEvent.preventDefault).not.toHaveBeenCalled();
    expect(enterEvent.stopPropagation).not.toHaveBeenCalled();
    h.render();
    expect(renderToStaticMarkup(h.tree())).toContain('确认删除？');
  });

  it('D2 确认条显示期间焦点离开行按 Esc 也取消确认，只取消确认并卸载移除监听', () => {
    const listeners: Array<{
      type: string;
      fn: (event: unknown) => void;
      capture?: boolean;
    }> = [];
    const fakeDoc = {
      addEventListener: vi.fn(
        (type: string, fn: (event: unknown) => void, capture?: boolean) => {
          listeners.push({ type, fn, capture });
        },
      ),
      removeEventListener: vi.fn((type: string, fn: (event: unknown) => void) => {
        const idx = listeners.findIndex((item) => item.type === type && item.fn === fn);
        if (idx >= 0) listeners.splice(idx, 1);
      }),
    };
    const g = globalThis as { document?: unknown };
    const prevDoc = g.document;
    g.document = fakeDoc;
    try {
      const h = createHookHarness(
        ProjectNodeTable,
        inlineProps([node({ attachments: [attachment()] })]),
      );
      h.runEffects();
      expect(fakeDoc.addEventListener).not.toHaveBeenCalled();

      click(deleteButtons(h.tree())[0]);
      h.render();
      h.runEffects();
      expect(fakeDoc.addEventListener).toHaveBeenCalledTimes(1);
      expect(listeners.length).toBe(1);
      expect(listeners[0].type).toBe('keydown');
      expect(listeners[0].capture).toBe(true);
      const preventDefault = vi.fn();
      const stopPropagation = vi.fn();
      listeners[0].fn({ key: 'Escape', preventDefault, stopPropagation });
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(stopPropagation).toHaveBeenCalledTimes(1);
      h.render();
      expect(renderToStaticMarkup(h.tree())).not.toContain('确认删除？');
      expect(mockedDelete).not.toHaveBeenCalled();
      h.runEffects();
      expect(fakeDoc.removeEventListener).toHaveBeenCalled();
      expect(listeners.length).toBe(0);

      click(deleteButtons(h.tree())[0]);
      h.render();
      h.runEffects();
      expect(listeners.length).toBe(1);
      const otherKey = {
        key: 'Enter',
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      };
      listeners[0].fn(otherKey);
      expect(otherKey.preventDefault).not.toHaveBeenCalled();
      expect(otherKey.stopPropagation).not.toHaveBeenCalled();
      h.render();
      expect(renderToStaticMarkup(h.tree())).toContain('确认删除？');
    } finally {
      if (prevDoc === undefined) delete g.document;
      else g.document = prevDoc;
    }
  });

  function reminderItem(overrides: Partial<ReminderItem> = {}): ReminderItem {
    return {
      id: 1,
      type: 'node_done',
      days: 0,
      project_id: 7,
      project_no: 'P-001',
      project_name: '示例项目',
      project_model: 'M-1',
      node_id: 11,
      node_no: 5,
      node_name: 'EVT 样机',
      phase: 'EVT',
      owner_role: '结构工程师',
      owner_name: '张三',
      plan_date: '2026-12-20',
      created_at: '2026-12-20T01:05:00',
      read_at: null,
      is_read: false,
      material_url: 'https://example.com/doc',
      operator_name: '管理员',
      attachment_count: 2,
      ...overrides,
    };
  }

  function reminderHtml(items: ReminderItem[]): string {
    return renderToStaticMarkup(
      <ReminderCenterView
        filter="all"
        items={items}
        total={items.length}
        hasMore={false}
        unreadCount={items.length}
        loading={false}
        onFilterChange={() => {}}
        onRetry={() => {}}
        onLoadMore={() => {}}
        onMarkAllRead={() => {}}
        onOpenReminder={() => {}}
      />,
    );
  }

  it('node_done 有 attachment_count>0 显示附件行；无附件或其它类型不显示', () => {
    const withAttach = reminderHtml([reminderItem()]);
    expect(withAttach).toContain('资料附件：2 个（到项目详情查看）');
    expect(withAttach).toContain('https://example.com/doc');

    expect(reminderHtml([reminderItem({ attachment_count: 0 })])).not.toContain(
      '资料附件：',
    );
    expect(reminderHtml([reminderItem({ attachment_count: null })])).not.toContain(
      '资料附件：',
    );
    expect(
      reminderHtml([
        reminderItem({ type: 'overdue', days: 3, attachment_count: 2 }),
      ]),
    ).not.toContain('资料附件：');
  });
});
