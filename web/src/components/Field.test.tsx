import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import DateField from './DateField';
import Field, { FieldPair, FormFields } from './Field';

describe('Field', () => {
  it('renders label above single-column control with required star', () => {
    const html = renderToStaticMarkup(
      <FormFields>
        <Field label="项目编号" htmlFor="f-no" required>
          <input id="f-no" type="text" />
        </Field>
        <Field label="型号" htmlFor="f-model" optional>
          <input id="f-model" type="text" />
        </Field>
      </FormFields>,
    );
    expect(html).toContain('class="form-fields"');
    expect(html).toContain('class="field-label" for="f-no"');
    expect(html).toContain(
      '<span class="req" aria-label="必填">*</span>',
    );
    expect(html).toContain('型号<span class="opt">选填</span>');
    expect(html).toContain('aria-required="true"');
    expect(html.indexOf('class="field-label"')).toBeLessThan(
      html.indexOf('<input id="f-no"'),
    );
    expect(html).not.toContain('role="alert"');
  });

  it('renders field-level error below control and wires aria', () => {
    const html = renderToStaticMarkup(
      <Field
        label="项目编号"
        htmlFor="f-no"
        required
        error="项目编号不能为空，请填写项目编号（当前为空）"
        errorId="f-no-err"
      >
        <input id="f-no" type="text" />
      </Field>,
    );
    const err = '项目编号不能为空，请填写项目编号（当前为空）';
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="f-no-err"');
    expect(html).toContain(`id="f-no-err" class="field-err" role="alert">${err}</p>`);
    expect(html.indexOf('<input id="f-no"')).toBeLessThan(html.indexOf('field-err'));
  });

  it('leaves DateField error rendering and aria to DateField', () => {
    const html = renderToStaticMarkup(
      <Field
        label="计划开始日"
        htmlFor="f-start"
        optional
        errorRenderedByChild
        error="日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「bad」）"
      >
        <DateField
          id="f-start"
          value=""
          error="日期格式应为 YYYY-MM-DD，请按 2026-12-20 的格式填写（当前填了「bad」）"
          onChange={() => undefined}
        />
      </Field>,
    );
    expect(html).toContain('计划开始日<span class="opt">选填</span>');
    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(html).toContain('class="date-field-err" role="alert"');
    expect(html).toContain('aria-describedby=');
  });

  it('renders paired short fields in a two-column pair container', () => {
    const html = renderToStaticMarkup(
      <FieldPair>
        <Field label="计划开始日" htmlFor="p-start" optional>
          <input id="p-start" type="text" />
        </Field>
        <Field label="计划完成日" htmlFor="p-end" optional>
          <input id="p-end" type="text" />
        </Field>
      </FieldPair>,
    );
    expect(html).toContain('class="field-pair"');
    expect(html.match(/class="field"/g)).toHaveLength(2);
  });
});
