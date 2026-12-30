import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectNode } from '../api/types';
import { collectElements } from '../test-utils/hookHarness';
import ProjectTimeline, { timelineNodes, timelineOwnerText } from './ProjectTimeline';

function node(overrides: Partial<ProjectNode> & { node_no: number }): ProjectNode {
  return {
    name: `节点${overrides.node_no}`,
    phase: '立项',
    owner_role: '产品经理',
    owner_name: '',
    owner_account_id: null,
    updated_by: null,
    status: '未开始',
    plan_start_date: null,
    plan_date: null,
    actual_start_date: null,
    actual_date: null,
    material_url: null,
    reviewer_account_id: null,
    reviewer_name: null,
    ...overrides,
  };
}

const nodes: ProjectNode[] = [
  node({ node_no: 5, status: '已完成', actual_date: '2026-12-05', owner_name: '李四' }),
  node({ node_no: 2, status: '已完成', actual_date: '2026-12-05', owner_name: '张三' }),
  node({ node_no: 9, status: '已完成', actual_date: '2026-12-01', owner_name: '  ' }),
  node({ node_no: 4, status: '已完成', actual_date: null, owner_name: '王五' }),
  node({ node_no: 1, status: '已完成', actual_date: null }),
  node({ node_no: 3, status: '进行中', actual_date: '2026-12-02' }),
  node({ node_no: 6, status: '不适用' }),
  node({ node_no: 7, status: '未开始', actual_date: '2026-12-03' }),
];

describe('timelineNodes 排序与范围', () => {
  it('只保留已完成；有日期按日期升序＋同日节点序号升序；缺日期排末尾按序号', () => {
    expect(timelineNodes(nodes).map((item) => item.node_no)).toEqual([9, 2, 5, 1, 4]);
  });

  it('无已完成节点返回空数组', () => {
    expect(
      timelineNodes([
        node({ node_no: 1, status: '进行中' }),
        node({ node_no: 2, status: '不适用' }),
      ]),
    ).toEqual([]);
  });

  it('负责人去空后为空显示 —', () => {
    expect(timelineOwnerText({ owner_name: '张三' })).toBe('张三');
    expect(timelineOwnerText({ owner_name: '' })).toBe('—');
    expect(timelineOwnerText({ owner_name: '   ' })).toBe('—');
  });
});

describe('ProjectTimeline 渲染', () => {
  it('按排序渲染日期、节点名与负责人，缺日期标日期待补', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const html = renderToStaticMarkup(
      <ProjectTimeline nodes={nodes} onSelect={() => undefined} />,
    );
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
    expect(html).toContain('class="timeline-wrap"');
    expect(html).toContain('class="timeline-dot"');
    const order = ['2026-12-01', '2026-12-05', '日期待补'];
    for (const text of order) expect(html).toContain(text);
    expect(html).toContain('#9 节点9');
    expect(html).toContain('#2 节点2');
    expect(html).toContain('#5 节点5');
    expect(html).toContain('#4 节点4');
    expect(html).toContain('#1 节点1');
    expect(html).toContain('—');
    expect(html).not.toContain('#3 节点3');
    expect(html).not.toContain('#6 节点6');
    expect(html).not.toContain('#7 节点7');
    expect(html).toContain('class="timeline-date is-missing"');
    expect(html.indexOf('#9 节点9')).toBeLessThan(html.indexOf('#2 节点2'));
    expect(html.indexOf('#2 节点2')).toBeLessThan(html.indexOf('#5 节点5'));
    expect(html.indexOf('#5 节点5')).toBeLessThan(html.indexOf('#1 节点1'));
    expect(html.indexOf('#1 节点1')).toBeLessThan(html.indexOf('#4 节点4'));
  });

  it('里程碑为可聚焦按钮并回调选中节点', () => {
    const onSelect = vi.fn();
    const tree = ProjectTimeline({ nodes, onSelect });
    const buttons = collectElements(tree).filter((el) => el.type === 'button');
    expect(buttons).toHaveLength(5);
    for (const button of buttons) {
      expect(button.props.type).toBe('button');
      expect(button.props.className).toBe('timeline-btn');
    }
    (buttons[0].props.onClick as () => void)();
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ node_no: 9 }));
    const aria = String(buttons[3].props['aria-label'] ?? '');
    expect(aria).toContain('日期待补');
    expect(aria).toContain('#1 节点1');
    expect(aria).toContain('负责人 —');
  });

  it('空态显示暂无已完成节点', () => {
    const html = renderToStaticMarkup(
      <ProjectTimeline
        nodes={[node({ node_no: 1, status: '未开始' })]}
        onSelect={() => undefined}
      />,
    );
    expect(html).toContain('暂无已完成节点');
    expect(html).not.toContain('timeline-list');
  });
});
