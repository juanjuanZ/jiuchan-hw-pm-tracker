import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getProject, patchNode } from '../api/client';
import type { ProjectDetail, ProjectNode, ProjectRow } from '../api/types';
import {
  GanttQuickPanel,
  GanttRows,
  applySavedGanttProject,
  ganttNodeEditForm,
  saveGanttNodeEdit,
} from './GanttPage';
import { gtView, initGanttUi, toGanttProject } from './gantt/logic';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, patchNode: vi.fn(), getProject: vi.fn() };
});

const mockedPatchNode = vi.mocked(patchNode);
const mockedGetProject = vi.mocked(getProject);

beforeEach(() => {
  mockedPatchNode.mockReset();
  mockedGetProject.mockReset();
});

function projectRow(overrides: Partial<ProjectRow> = {}): ProjectRow {
  return {
    id: 1,
    project_no: 'DEMO-001',
    name: '示例项目',
    model: 'M-1',
    status: '进行中',
    owner: '王工',
    owner_role: '产品经理',
    owner_account_id: null,
    plan_start_date: '2026-12-01',
    plan_finish_date: '2026-12-31',
    actual_start_date: null,
    actual_finish_date: null,
    risk_note: '',
    next_follow_up: null,
    current_stage: 'EVT',
    progress_pct: 40,
    lagging_nodes: 1,
    node_count: 1,
    phase_progress: {
      立项: { completed: 3, applicable: 3 },
      EVT: { completed: 0, applicable: 17 },
      DVT: { completed: 0, applicable: 8 },
    },
    is_lagging: false,
    is_overdue: false,
    is_due_soon: false,
    created_at: '2026-12-01T08:00:00',
    updated_at: '2026-12-02T09:30:00',
    ...overrides,
  };
}

function projectNode(overrides: Partial<ProjectNode> = {}): ProjectNode {
  return {
    node_no: 4,
    name: '结构设计',
    phase: 'EVT',
    owner_role: '结构工程师',
    owner_name: '李工',
    owner_account_id: null,
    updated_by: null,
    status: '进行中',
    plan_start_date: '2026-12-01',
    plan_date: '2026-12-22',
    actual_start_date: null,
    actual_date: null,
    node_progress: 35,
    material_url: null,
    reviewer_account_id: null,
    reviewer_name: null,
    ...overrides,
  };
}

function detailWith(node: ProjectNode, row = projectRow()): ProjectDetail {
  return { project: row, nodes: [node], status_logs: [] };
}

describe('甘特速览编辑节点：复用节点弹窗与保存刷新', () => {
  it('ganttNodeEditForm 按当前节点身份与字段生成编辑表单', () => {
    const node = {
      seq: 4,
      name: '结构设计',
      phase: 'EVT' as const,
      owner: '李工',
      ownerRole: '结构工程师',
      ownerAccountId: null,
      status: '进行中' as const,
      plan: '2026-12-22',
      actual: '',
      actualStart: '',
      pstart: '2026-12-01',
      nodeProgress: 35,
      materialUrl: 'https://example.com/doc',
      reviewerAccountId: 2,
      reviewerName: '审核甲',
    };
    expect(ganttNodeEditForm(node)).toEqual({
      status: '进行中',
      owner_name: '李工',
      owner_role: '结构工程师',
      owner_account_id: null,
      node_progress: '35',
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-22',
      actual_start_date: '',
      actual_date: '',
      material_url: 'https://example.com/doc',
      reviewer_name: '审核甲',
      reviewer_account_id: 2,
    });
  });

  it('保存调用 patchNode 并拉取最新详情，返回映射后的项目；面板、左表与条立即反映新值', async () => {
    const form = {
      ...ganttNodeEditForm({
        seq: 4,
        name: '结构设计',
        phase: 'EVT',
        owner: '李工',
        ownerRole: '结构工程师',
        ownerAccountId: null,
        status: '进行中',
        plan: '2026-12-22',
        actual: '',
        actualStart: '',
        pstart: '2026-12-01',
        nodeProgress: 35,
        materialUrl: 'https://example.com/keep',
        reviewerAccountId: 7,
        reviewerName: '审核甲',
      }),
      status: '已完成' as const,
      node_progress: '100',
      actual_start_date: '',
      actual_date: '2026-12-18',
    };
    const updatedRow = projectRow({ progress_pct: 60, lagging_nodes: 0, current_stage: 'DVT' });
    const updatedNode = projectNode({
      status: '已完成',
      owner_role: '测试工程师',
      owner_name: '赵工',
      node_progress: 100,
      actual_date: '2026-12-18',
    });
    mockedPatchNode.mockResolvedValue(updatedNode);
    mockedGetProject.mockResolvedValue(detailWith(updatedNode, updatedRow));

    const result = await saveGanttNodeEdit(1, 4, form);

    expect(mockedPatchNode).toHaveBeenCalledWith(1, 4, {
      status: '已完成',
      owner_name: '李工',
      owner_role: '结构工程师',
      owner_account_id: null,
      node_progress: 100,
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-22',
      actual_start_date: null,
      actual_date: '2026-12-18',
      material_url: 'https://example.com/keep',
      reviewer_name: '审核甲',
      reviewer_account_id: 7,
    });
    expect(mockedGetProject).toHaveBeenCalledWith(1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const before = toGanttProject(projectRow(), [projectNode()]);
    expect(toGanttProject(projectRow(), [projectNode({ actual_start_date: '2026-12-03' })]).nodes[0].actualStart).toBe('2026-12-03');
    const projects = applySavedGanttProject([before], result.project);
    expect(projects[0].lag).toBe(0);
    expect(projects[0].progressPct).toBe(60);
    expect(projects[0].nodes[0]).toMatchObject({
      seq: 4,
      status: '已完成',
      owner: '赵工',
      ownerRole: '测试工程师',
      nodeProgress: 100,
      actual: '2026-12-18',
    });

    const rowsHtml = renderToStaticMarkup(
      <GanttRows
        projects={projects}
        open={{ 1: true }}
        hideDone={false}
        today="2026-12-18"
        V={gtView('month', '2026-12-01')}
        closedGroups={{}}
        selection={{ kind: 'node', projectId: 1, seq: 4 }}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(rowsHtml).toContain('赵工');
    expect(rowsHtml).toContain('2026-12-18');
    expect(rowsHtml).toContain('已完成');
    expect(rowsHtml).toContain('gt-nrow is-sel');
    expect(rowsHtml).toContain('gt-planbar is-sel');
    expect(rowsHtml).toContain('gt-actmark gt-jump is-sel');

    const panelTree = GanttQuickPanel({
      projects,
      selection: { kind: 'node', projectId: 1, seq: 4 },
      onOpenProject: () => undefined,
      onEditNode: () => undefined,
      onToggle: () => undefined,
    });
    const collect = (node: unknown, out: { props?: Record<string, any> }[] = []) => {
      if (Array.isArray(node)) {
        node.forEach((n) => collect(n, out));
      } else if (node && typeof node === 'object' && 'props' in node) {
        const el = node as { props?: Record<string, any> };
        out.push(el);
        collect(el.props?.children, out);
      }
      return out;
    };
    const textOf = (node: unknown): string => {
      if (node === null || node === undefined || typeof node === 'boolean') return '';
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(textOf).join('');
      if (typeof node === 'object' && 'props' in node) {
        return textOf((node as { props?: { children?: unknown } }).props?.children);
      }
      return '';
    };
    const els = collect(panelTree);
    expect(textOf(els.find((e) => e.props?.className === 'gt-qp-sub'))).toBe(
      '#4 结构设计 · EVT · 测试工程师',
    );
    const dds = els
      .filter((e) => (e as { type?: unknown }).type === 'dd')
      .map((e) => textOf(e));
    expect(dds).toEqual(['已完成', '赵工 · 测试工程师', '100%', '2026-12-01', '2026-12-22', '—', '2026-12-18']);
    const panelHtml = renderToStaticMarkup(panelTree);
    expect(panelHtml).toContain('示例项目');
  });

  it('有审核人/链接的节点在速览编辑改状态/进度后不清空', async () => {
    const node = projectNode({
      material_url: 'https://example.com/report',
      reviewer_account_id: 9,
      reviewer_name: '审核乙',
    });
    const gantt = toGanttProject(projectRow(), [node]).nodes[0];
    expect(gantt).toMatchObject({
      materialUrl: 'https://example.com/report',
      reviewerAccountId: 9,
      reviewerName: '审核乙',
    });
    const form = ganttNodeEditForm(gantt);
    expect(form.material_url).toBe('https://example.com/report');
    expect(form.reviewer_account_id).toBe(9);
    expect(form.reviewer_name).toBe('审核乙');
    const updated = projectNode({
      ...node,
      status: '已完成',
      node_progress: 100,
      actual_date: '2026-12-18',
    });
    mockedPatchNode.mockResolvedValue(updated);
    mockedGetProject.mockResolvedValue(detailWith(updated));
    const result = await saveGanttNodeEdit(1, 4, {
      ...form,
      status: '已完成',
      node_progress: '100',
      actual_date: '2026-12-18',
    });
    expect(result.ok).toBe(true);
    expect(mockedPatchNode).toHaveBeenCalledWith(
      1,
      4,
      expect.objectContaining({
        status: '已完成',
        node_progress: 100,
        material_url: 'https://example.com/report',
        reviewer_account_id: 9,
        reviewer_name: '审核乙',
      }),
    );
  });

  it('项目状态与当前阶段按显示文案输出终止/结项', () => {
    const projects = [
      toGanttProject(projectRow({ status: '停止', current_stage: '全部阶段完成' }), []),
    ];
    const panelHtml = renderToStaticMarkup(
      GanttQuickPanel({
        projects,
        selection: { kind: 'project', id: 1 },
        onOpenProject: () => undefined,
        onEditNode: () => undefined,
        onToggle: () => undefined,
      }),
    );
    expect(panelHtml).toContain('终止');
    expect(panelHtml).not.toContain('停止');
    expect(panelHtml).toContain('结项');
    expect(panelHtml).not.toContain('全部阶段完成');
    const rowsHtml = renderToStaticMarkup(
      <GanttRows
        projects={projects}
        open={{}}
        hideDone={false}
        today="2026-12-18"
        V={gtView('month', '2026-12-01')}
        closedGroups={{}}
        selection={{ kind: 'project', id: 1 }}
        onSelectProject={() => undefined}
        onSelectNode={() => undefined}
        onToggleProject={() => undefined}
      />,
    );
    expect(rowsHtml).toContain('终止');
    expect(rowsHtml).not.toContain('停止');
  });

  it('保存失败返回错误文案且不刷新项目', async () => {
    mockedPatchNode.mockRejectedValue(new ApiError(409, { detail: 'project_stopped' }));
    const result = await saveGanttNodeEdit(1, 4, {
      status: '进行中',
      owner_name: '李工',
      owner_role: '结构工程师',
      owner_account_id: null,
      node_progress: '35',
      plan_start_date: '2026-12-01',
      plan_date: '2026-12-22',
      actual_start_date: '',
      actual_date: '',
      material_url: '',
      reviewer_name: '',
      reviewer_account_id: null,
    });
    expect(result).toEqual({
      ok: false,
      error: '保存失败：项目已终止，不能再修改，请重试（当前输入 空）',
    });
    expect(mockedGetProject).not.toHaveBeenCalled();
  });
});
