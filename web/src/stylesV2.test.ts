// @ts-expect-error vitest runs in node; project lib is DOM only
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./styles-v2.css', import.meta.url), 'utf8');
const baseCss = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
const detailCss = readFileSync(new URL('./pages/ProjectDetailPage.css', import.meta.url), 'utf8');
const ganttCss = readFileSync(new URL('./pages/GanttPage.css', import.meta.url), 'utf8');
const listCss = readFileSync(new URL('./pages/ProjectListPage.css', import.meta.url), 'utf8');
const ownerCss = readFileSync(new URL('./components/OwnerPicker.css', import.meta.url), 'utf8');
const workbenchCss = readFileSync(new URL('./pages/WorkbenchPage.css', import.meta.url), 'utf8');
const reminderCss = readFileSync(new URL('./pages/ReminderCenterPage.css', import.meta.url), 'utf8');
const settingsCss = readFileSync(new URL('./pages/ReminderSettingsPage.css', import.meta.url), 'utf8');

describe('token v2.0/v2.1 baseline', () => {
  it('defines lift and shadow tokens and control hover/active motion', () => {
    expect(css).toContain('--lift-ctl:-1px');
    expect(css).toContain('--lift-card:-2px');
    expect(css).toContain('--shadow:var(--shadow-pop)');
    expect(css).toContain('transition:var(--motion)');
    expect(css).toMatch(/\.btn:not\(:disabled\):hover[^{]*\{[^}]*translateY\(var\(--lift-ctl\)\)[^}]*--shadow-hover/);
    expect(css).toMatch(/\.btn-primary:not\(:disabled\):hover\{[^}]*border-color:var\(--brand2\)/);
    expect(css).toMatch(/\.btn-danger:not\(:disabled\):hover\{[^}]*border-color:#a82622/);
    expect(css).toMatch(/\.btn:not\(:disabled\):active[^{]*\{[^}]*translateY\(0\)[^}]*--shadow-active/);
    expect(css).toMatch(/\.panel:hover[^{]*\{[^}]*translateY\(var\(--lift-card\)\)[^}]*--shadow-hover[^}]*--line-hover/);
  });

  it('uses token radii for toast, rows, badges, tags and buttons', () => {
    expect(css).toMatch(/\.toast\{border-radius:var\(--r-card-sm\);box-shadow:var\(--shadow-pop\)\}/);
    expect(css).toMatch(/\.nrow,\.nhead,\.nrow:last-child,\.nrow\.nhead\{border-radius:0\}/);
    expect(css).toMatch(/\.badge\{[^}]*border-radius:var\(--r-tag\)/);
    expect(css).toMatch(/\.stage-tag\{[^}]*border-radius:var\(--r-tag\)/);
    expect(css).toMatch(/\.ro-tag\{[^}]*border-radius:var\(--r-tag\)/);
    expect(css).toMatch(/\.btn,\.mini-btn,\.icon-btn,\.sel[^{]*\{border-radius:var\(--r-ctl\)\}/);
    expect(css).toMatch(/\.link-btn,\.linkbtn[^{]*\{border-radius:var\(--r-tag\)\}/);
  });

  it('lays out the v0.17.3 detail grid, node row and popovers with token values', () => {
    expect(detailCss).toMatch(/\.fld-grid\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\);gap:4px 14px/);
    expect(detailCss).toContain('grid-template-columns:28px minmax(0,1fr) 196px 84px 78px 116px 116px 116px 116px 112px');
    expect(detailCss).toMatch(/\.modal-edit\{width:720px\}/);
    expect(detailCss).toMatch(/\.df-panel\{[^}]*border-radius:var\(--r-pop-sm\)[^}]*box-shadow:var\(--shadow-pop\)/);
    expect(detailCss).toContain('@media (max-width:1180px)');
    expect(ownerCss).toMatch(/\.op-list\{[^}]*border-radius:var\(--r-pop-sm\)[^}]*box-shadow:var\(--shadow-pop\)/);
  });

  it('scopes narrow node table scrolling and fixed date popup width to real ancestors', () => {
    expect(detailCss).not.toContain('.detail-section');
    expect(detailCss).toMatch(/@media \(max-width:1310px\)\{\s*\.project-detail \.panel\{overflow-x:auto;overflow-y:hidden\}\s*\.project-detail \.nrow\{min-width:1206px\}/);
    expect(detailCss).toMatch(/\.df-panel\.is-fixed\{[^}]*width:300px;min-width:0/);
  });

  it('keeps done milestone dot neutral gray while label stays green', () => {
    expect(ganttCss).toMatch(/\.gt-mark \.gt-dia\{[^}]*background:#6b7280/);
    expect(ganttCss).not.toMatch(/\.gt-mark\.is-done \.gt-dia\s*\{/);
    expect(ganttCss).toContain('.gt-mark.is-done .gt-nlabel{color:#237804}');
    expect(ganttCss).toMatch(/\.gt-rh-mo2\{[^}]*overflow:hidden/);
    expect(ganttCss).toContain('.gt-rh-mo.is-lclip,.gt-rh-mo2.is-lclip{justify-content:flex-start;padding-left:4px;overflow:hidden}');
    expect(ganttCss).toContain('.gt-rh-mo.is-rclip,.gt-rh-mo2.is-rclip{justify-content:flex-end;padding-right:4px;overflow:hidden}');
    expect(ganttCss).not.toContain('overflow:visible;z-index:1');
  });

  it('keeps date columns wide enough in detail, ledger and gantt styles', () => {
    expect(detailCss).toContain('grid-template-columns:28px minmax(0,1fr) 196px 84px 78px 116px 116px 116px 116px 112px');
    expect(listCss).toMatch(/#ledger-table \{\s*min-width: 1200px;\s*\}/);
    expect(listCss).toMatch(/\.c-date \{\s*padding: 0 4px;\s*\}/);
    expect(ganttCss).toContain('.gt-c-ps,.gt-c-pe,.gt-c-ae{width:92px;');
  });

  it('uses registered tokens for v0.17.3 popover hover, select active and colors', () => {
    for (const sheet of [css, baseCss, detailCss, ownerCss]) {
      expect(sheet).not.toMatch(/--(red|orange|green)/);
    }
    expect(baseCss).toMatch(/\.pop-opt:hover[^{]*\{[^}]*translateY\(var\(--lift-ctl\)\)/);
    expect(css).toMatch(/\.sel:active:not\(:disabled\)\{border-color:var\(--line-active\)\}/);
  });

  it('aligns workbench page controls with token button, radius and select values', () => {
    expect(workbenchCss).not.toMatch(/\.workbench-page button\.btn:hover[^{]*\{[^}]*transform:\s*none/);
    expect(workbenchCss).not.toMatch(/\.workbench-page \.state-box:hover\s*\{\s*transform:\s*none/);
    expect(workbenchCss).toMatch(/\.workbench-page \.icon-btn\s*\{[^}]*border-radius:\s*var\(--r-ctl\)/);
    expect(workbenchCss).toMatch(/\.workbench-page \.opt-row \.field \.sel\s*\{[^}]*height:\s*32px;[^}]*padding:\s*0 28px 0 10px;[^}]*font-size:\s*13px/);
  });

  it('lays out workbench stats in four columns and blocks in 2x2 with a single column on narrow screens', () => {
    expect(workbenchCss).toMatch(/\.workbench-page \.stat\s*\{[^}]*grid-column:\s*span 3/);
    expect(workbenchCss).toMatch(/\.workbench-page \.block\s*\{[^}]*grid-column:\s*span 6/);
    expect(workbenchCss).toMatch(/@media \(max-width: 1100px\)\s*\{[^}]*\.workbench-page \.grid3\s*\{[^}]*grid-template-columns:\s*1fr/);
  });

  it('uses existing semantic tokens for v0.19.0 row state highlight and stage bars', () => {
    expect(listCss).toContain(
      '.data-table tbody tr.row-lagging:not(:hover):not(.is-sel) td',
    );
    expect(listCss).toContain('background: var(--danger-soft);');
    expect(listCss).toContain('background: var(--warn-soft);');
    expect(listCss).toContain('box-shadow: inset 3px 0 0 var(--danger);');
    expect(listCss).toContain('box-shadow: inset 3px 0 0 var(--warn);');
    expect(listCss).not.toMatch(/--(red|orange|green)/);
    expect(ganttCss).toContain('.gt-bar.gt-sbar.is-late{background:#c9302c');
    expect(ganttCss).toContain('.gt-bar.gt-sbar.is-done{background:#237804');
    expect(ganttCss).toContain('.gt-bar.gt-sbar.is-run{background:#2a6f97');
    expect(ganttCss).toContain('.gt-bar.gt-sbar.is-idle{background:#f2f4f7');
    expect(ganttCss).toContain('.gt-lg-d.is-stage');
    expect(detailCss).toContain('.only-mine-toggle.is-disabled');
    expect(detailCss).toContain('.seg-range');
    expect(detailCss).toContain('button.auto-lag-btn');
    expect(detailCss).toMatch(
      /\.nrow\.is-focused \{\s*background: var\(--brand-soft\);\s*box-shadow: inset 0 0 0 2px var\(--brand-line\);\s*\}/,
    );
    expect(detailCss).toContain('.node-row.is-focused td {');
  });

  it('uses existing semantic tokens for v0.20.0 node done notification styles', () => {
    expect(reminderCss).toMatch(
      /\.tag-done \{\s*color: var\(--ok\);\s*background: var\(--ok-soft\);\s*border-color: var\(--ok-line\);\s*\}/,
    );
    expect(reminderCss).toContain('color: var(--brand);');
    expect(settingsCss).toMatch(/\.set-hint \{[^}]*color: var\(--ink3\);/);
    expect(detailCss).toContain(
      'grid-template-columns:28px minmax(0,1fr) 196px 84px 78px 116px 116px 116px 116px 112px',
    );
    expect(reminderCss).not.toMatch(/--(red|orange|green)/);
    expect(settingsCss).not.toMatch(/--(red|orange|green)/);
  });

  it('has no token baseline comments in application source', () => {
    expect(css).not.toContain('设计基线');
    expect(detailCss).not.toContain('设计基线');
  });
});
