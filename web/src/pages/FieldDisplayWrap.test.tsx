// @ts-expect-error vitest runs in node; project lib is DOM only
import { readFileSync, readdirSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { statusLabel } from '../api/types';
import type { AuthUser, PhaseProgress, ProjectNode } from '../api/types';
import ProjectNodeTable from './ProjectNodeTable';

const srcDir = new URL('..', import.meta.url);

function cssFiles(dir: URL, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(
    (entry: { name: string; isDirectory: () => boolean }) => {
      const rel = prefix + entry.name;
      if (entry.isDirectory()) return cssFiles(new URL(`${entry.name}/`, dir), `${rel}/`);
      return entry.name.endsWith('.css') ? [rel] : [];
    },
  );
}

function ruleBody(file: string, selector: string): string {
  const css = readFileSync(new URL(file, srcDir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const target = selector.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();
    if (sel === target) return m[2];
  }
  expect(null, `${file} ${selector}`).toBeTruthy();
  return '';
}

function expectWrap(file: string, selector: string) {
  const body = ruleBody(file, selector);
  expect(body, `${selector} white-space`).toMatch(/white-space:\s*normal/);
  expect(body, `${selector} overflow-wrap`).toMatch(/overflow-wrap:\s*anywhere/);
  expect(body, `${selector} ellipsis`).not.toMatch(/text-overflow:\s*ellipsis/);
}

describe('全站字段值完整显示（显示框自适应，不省略号截断）', () => {
  it('所有 CSS 不再使用省略号、行数截断', () => {
    for (const file of cssFiles(srcDir)) {
      const css = readFileSync(new URL(file, srcDir), 'utf8');
      expect(css, file).not.toMatch(/text-overflow\s*:\s*ellipsis/);
      expect(css, file).not.toMatch(/-webkit-line-clamp/);
    }
  });

  it('节点行（示例行）负责人/岗位列自适应换行，行高可增长', () => {
    const row = ruleBody('pages/ProjectDetailPage.css', '.nrow');
    expect(row).toMatch(/height:\s*auto/);
    expect(row).toMatch(/min-height:\s*40px/);
    expect(row).not.toMatch(/(?<!min-)height:\s*40px/);
    expect(ruleBody('pages/ProjectDetailPage.css', '.ncell-owner')).toMatch(/flex-wrap:\s*wrap/);
    expect(ruleBody('pages/ProjectDetailPage.css', '.ncell-owner')).toMatch(/white-space:\s*normal/);
    expect(ruleBody('pages/ProjectDetailPage.css', '.ncell-owner')).toMatch(/overflow:\s*visible/);
    for (const sel of ['.n-name', '.nv', '.nv .v-txt', '.project-detail .ncell']) {
      const body = ruleBody('pages/ProjectDetailPage.css', sel);
      expect(body, sel).not.toMatch(/text-overflow:\s*ellipsis/);
    }
    expect(ruleBody('pages/ProjectDetailPage.css', '.nv')).toMatch(/white-space:\s*normal/);
    expect(ruleBody('pages/ProjectDetailPage.css', '.nv')).toMatch(/overflow-wrap:\s*anywhere/);
    for (const sel of ['.n-name', '.nv .v-txt']) {
      expect(ruleBody('pages/ProjectDetailPage.css', sel), sel).toMatch(/overflow:\s*visible/);
    }
    expectWrap('pages/ProjectDetailPage.css', '.nv .v-txt');
    expectWrap('pages/ProjectDetailPage.css', '.n-name');
    expect(ruleBody('pages/ProjectDetailPage.css', '.project-detail .ncell')).toMatch(/height:\s*auto/);
    expect(ruleBody('pages/ProjectDetailPage.css', '.n-prog,.n-date')).toMatch(/white-space:\s*normal/);
  });

  it('详情字段/项目名/风险备注/节点表/弹窗只读字段完整显示', () => {
    expectWrap('pages/ProjectDetailPage.css', '.d-name-title');
    expect(ruleBody('pages/ProjectDetailPage.css', '.d-name-title')).not.toMatch(/max-width:\s*520px/);
    expectWrap('pages/ProjectDetailPage.css', '.fld-v');
    expectWrap('pages/ProjectDetailPage.css', '.fld-v .v-txt');
    expectWrap('pages/ProjectDetailPage.css', '.fld .ro');
    expect(ruleBody('pages/ProjectDetailPage.css', '.fields-grid .fld .ro')).toMatch(/height:\s*auto/);
    expect(ruleBody('pages/ProjectDetailPage.css', '.fields-grid .fld .ro')).toMatch(/min-height:\s*26px/);
    expectWrap('pages/ProjectDetailPage.css', '.detail-fields-wrap .field .ro');
    const risk = ruleBody('pages/ProjectDetailPage.css', '.fld[data-field="risk"] .v-txt');
    expect(risk).toMatch(/white-space:\s*normal/);
    expect(risk).toMatch(/overflow:\s*visible/);
    expect(risk).not.toMatch(/line-clamp/);
    expect(ruleBody('pages/ProjectDetailPage.css', '.node-table')).toMatch(/table-layout:\s*auto/);
    expectWrap('pages/ProjectDetailPage.css', '.node-table td');
    expectWrap('pages/ProjectDetailPage.css', '.mf .ro');
    expectWrap('pages/ProjectDetailPage.css', '.op-empty');
    expect(ruleBody('pages/ProjectDetailPage.css', '.modal-ro')).toMatch(/flex-wrap:\s*wrap/);
    expect(ruleBody('pages/ProjectDetailPage.css', '.dh-meta-row')).toMatch(/flex-wrap:\s*wrap/);
  });

  it('全局表格/选择器/侧栏/提示/下拉/导入/人员/弹窗字段完整显示', () => {
    expect(ruleBody('styles.css', '.data-table')).toMatch(/table-layout:\s*auto/);
    expectWrap('styles.css', '.data-table td');
    expectWrap('styles.css', '.data-table th');
    expectWrap('styles.css', '.data-table td');
    expectWrap('styles.css', '.pname');
    expectWrap('styles.css', '.fld .ro');
    expectWrap('styles.css', '.sel-txt');
    expectWrap('styles.css', '.pop-opt');
    expectWrap('styles.css', '.app-name');
    expectWrap('styles.css', '.acct-pill');
    expect(ruleBody('styles.css', '#toast')).toMatch(/white-space:\s*normal/);
    expectWrap('components/OwnerPicker.css', '.owner-option');
    expectWrap('components/OwnerPicker.css', '.op-main');
    expectWrap('pages/AccountsPage.css', '.accounts-page .field .ro');
    expectWrap('pages/StaffPage.css', '.staff-account-cell .linkbtn');
    expectWrap('pages/ImportPage.css', '.imp-filename');
    expect(ruleBody('pages/CreateProjectDialog.css', '.step-name')).toMatch(/white-space:\s*normal/);
    expect(ruleBody('pages/ReminderCenterPage.css', '.tag')).toMatch(/white-space:\s*normal/);
    expectWrap('pages/ReportPage.css', '.dd-item');
    expect(ruleBody('pages/ReportPage.css', '.report-notice')).toMatch(/white-space:\s*normal/);
  });

  it('工作台/首页/热力图/统计/甘特字段完整换行', () => {
    expect(ruleBody('pages/WorkbenchPage.css', '.workbench-page .today-row')).toMatch(/height:\s*auto/);
    for (const sel of ['.workbench-page .t-title', '.workbench-page .t-proj', '.workbench-page .tag', '.workbench-page .pc-name', '.workbench-page .pc-code']) {
      const body = ruleBody('pages/WorkbenchPage.css', sel);
      expect(body, sel).not.toMatch(/text-overflow:\s*ellipsis/);
      expect(body, sel).toMatch(/overflow:\s*visible/);
    }
    expect(ruleBody('pages/WorkbenchPage.css', '.workbench-page .today-row')).toMatch(/height:\s*auto/);
    expect(ruleBody('pages/WorkbenchPage.css', '.workbench-page .toast')).toMatch(/white-space:\s*normal/);
    for (const sel of ['.kpi-s', '.cpr-proj', '.cpr-node', '.dr-proj,.pr-name', '.dr-node,.pr-next']) {
      expectWrap('pages/home/HomePage.css', sel);
    }
    expectWrap('pages/home/Heatmap.css', '.hm .dr-proj');
    expect(ruleBody('pages/home/Heatmap.css', '.hm .chip')).toMatch(/white-space:\s*normal/);
    for (const sel of ['.stats-kpi-k', '.stats-table td', '.stats-human-table th, .stats-human-table td', '.stats-drill-table td']) {
      expect(ruleBody('pages/StatsPage.css', sel)).toMatch(/white-space:\s*normal/);
    }

    const ganttCss = readFileSync(new URL('pages/GanttPage.css', srcDir), 'utf8');
    const widthOf = (cls: string) => {
      const m = ganttCss.match(new RegExp(`\\.${cls}(?:,[^{]*)?\\{[^}]*?width:(\\d+)px`));
      expect(m, cls).toBeTruthy();
      return Number(m![1]);
    };
    const sum = ['gt-c-arrow', 'gt-c-seq', 'gt-c-name', 'gt-c-owner', 'gt-c-ps', 'gt-c-pe', 'gt-c-ae', 'gt-c-pg', 'gt-c-st']
      .reduce((total, cls) => total + widthOf(cls), 0);
    expect(sum).toBe(578);
    expectWrap('pages/GanttPage.css', '.gt-c');
    expectWrap('pages/GanttPage.css', '.gt-name');
    for (const sel of ['.gt-prow', '.gt-nrow', '.gt-grow']) {
      expect(ruleBody('pages/GanttPage.css', sel), sel).toMatch(/height:\s*auto/);
      expect(ruleBody('pages/GanttPage.css', sel), sel).toMatch(/min-height:\s*\d+px/);
    }
  });

  it('甘特左表 9 列静态同宽对齐，负责人/状态列自适应完整显示', () => {
    const ganttCss = readFileSync(new URL('pages/GanttPage.css', srcDir), 'utf8');
    const ganttTsx = readFileSync(new URL('pages/GanttPage.tsx', srcDir), 'utf8');
    const widthOf = (cls: string) => {
      const m = ganttCss.match(new RegExp(`\\.${cls}(?:,[^{]*)?\\{[^}]*?width:(\\d+)px`));
      expect(m, cls).toBeTruthy();
      return Number(m![1]);
    };
    const cols = ['gt-c-arrow', 'gt-c-seq', 'gt-c-name', 'gt-c-owner', 'gt-c-ps', 'gt-c-pe', 'gt-c-ae', 'gt-c-pg', 'gt-c-st'];
    expect(cols.reduce((total, cls) => total + widthOf(cls), 0)).toBe(578);
    for (const cls of ['gt-c-ps', 'gt-c-pe', 'gt-c-ae']) expect(widthOf(cls), cls).toBe(92);
    expect(widthOf('gt-c-pname')).toBe(widthOf('gt-c-name'));
    expect(widthOf('gt-c-nname')).toBe(widthOf('gt-c-name'));

    const headRule = ruleBody('pages/GanttPage.css', '.gt-lhead .gt-c');
    expect(headRule).not.toMatch(/width\s*:/);
    expect(headRule).toMatch(/height:\s*auto/);
    expect(headRule).toMatch(/white-space:\s*normal/);
    const head = ganttTsx.match(/<div className="gt-lhead">([\s\S]*?)<\/div>/)?.[1] ?? '';
    for (const cls of cols) expect(head, cls).toContain(`gt-c ${cls}`);
    for (const cls of ['gt-c-pname', 'gt-c-nname', 'gt-c-owner', 'gt-c-ps', 'gt-c-pe', 'gt-c-ae', 'gt-c-pg', 'gt-c-st']) {
      expect(ganttTsx, cls).toContain(`gt-c ${cls}`);
    }

    const cell = ruleBody('pages/GanttPage.css', '.gt-c');
    expect(cell).toMatch(/white-space:\s*normal/);
    expect(cell).toMatch(/overflow-wrap:\s*anywhere/);
    expect(cell).toMatch(/overflow:\s*visible/);
    expect(cell).toMatch(/text-overflow:\s*clip/);
    expect(ruleBody('pages/GanttPage.css', '.gt-c-pname')).toMatch(/flex-wrap:\s*wrap/);

    expect(widthOf('gt-c-owner')).toBeGreaterThan(44);
    const ownerRule = ruleBody('pages/GanttPage.css', '.gt-c-owner');
    expect(ownerRule).toMatch(/width:\s*\d+px/);
    expect(ownerRule).not.toMatch(/white-space:\s*nowrap|overflow:\s*hidden|text-overflow:\s*ellipsis/);

    const badgeBase = ruleBody('styles.css', '.badge');
    const badgeV2 = ruleBody('styles-v2.css', '.badge');
    const fontSize = Number(badgeBase.match(/font-size:\s*(\d+(?:\.\d+)?)px/)?.[1]);
    const badgePadX = Number(badgeV2.match(/padding:\s*0\s+(\d+)px/)?.[1]) * 2;
    expect(fontSize).toBeGreaterThan(0);
    expect(badgePadX).toBeGreaterThan(0);
    expect(badgeBase).toMatch(/white-space:\s*nowrap/);
    const longest = ['进行中', '后续工作', '暂停中', '已完成', '停止'].map(statusLabel)
      .reduce((a, b) => (b.length > a.length ? b : a));
    expect(longest).toBe('后续工作');
    const badgeWidth = fontSize * longest.length + badgePadX;
    const stRule = ruleBody('pages/GanttPage.css', '.gt-c-st');
    const stPadX = Number(stRule.match(/padding:\s*0\s+(\d+)px/)?.[1]) * 2;
    expect(stRule).not.toMatch(/overflow:\s*hidden|text-overflow:\s*ellipsis/);
    expect(widthOf('gt-c-st')).toBeGreaterThan(58);
    expect(widthOf('gt-c-st') - stPadX).toBeGreaterThanOrEqual(badgeWidth);
  });

  it('长负责人“张三 · 嵌入式软件工程师”在节点行 DOM 中完整渲染', () => {
    const admin: AuthUser = {
      id: 1, username: 'admin', display_name: '管理员', job_role: '产品经理', role: 'admin',
      must_change_password: false, onboarding_completed: true,
    };
    const n: ProjectNode = {
      node_no: 1, name: '06 验收报告', phase: '立项', owner_role: '嵌入式软件工程师',
      owner_name: '张三', owner_account_id: 2, updated_by: null, status: '已完成',
      plan_start_date: '2026-09-01', plan_date: '2026-09-15', actual_start_date: '2026-09-01',
      actual_date: '2026-09-15', node_progress: 100,
      material_url: null, reviewer_account_id: null, reviewer_name: null,
    };
    const progress: Record<string, PhaseProgress> = {
      立项: { completed: 1, applicable: 1 }, EVT: { completed: 0, applicable: 0 },
      DVT: { completed: 0, applicable: 0 },
    };
    const html = renderToStaticMarkup(
      <ProjectNodeTable
        groups={[{ phase: '立项', nodes: [n] }]}
        phaseProgress={progress as never}
        stopped={false}
        today="2026-12-23"
        projectId={7}
        accounts={[]}
        user={admin}
        member={false}
        onEdit={() => {}}
      />,
    );
    expect(html).toContain('class="ncell ncell-owner n-owner"');
    expect(html).toContain('张三');
    expect(html).toContain('嵌入式软件工程师');
    expect(html).toContain('06 验收报告');
    expect(html).toContain('class="v-txt"');
  });
});
