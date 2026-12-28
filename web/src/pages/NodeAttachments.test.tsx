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

  it('无附件不渲染资料附件行', () => {
    const html = renderToStaticMarkup(
      <ProjectNodeTable
        groups={[{ phase: 'EVT', nodes: [node({ attachments: [] })] }]}
        phaseProgress={phaseProgress}
        stopped={false}
        today="2026-12-28"
        projectId={7}
        user={admin}
        member={false}
      />,
    );
    expect(html).not.toContain('资料附件：');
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
