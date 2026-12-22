import type { ProjectRow } from '../../api/types';
import { stageLabel, statusLabel } from '../../api/types';
import { triggerBlobDownload } from '../ReportPage';
import {
  formatProgress,
  nextDueText,
  ownerLabel,
  projectRole,
  type HumanPersonRow,
  type HumanRoleRow,
  type NodeDetail,
  type RiskLaggingProject,
  type TrendStats,
} from './logic';

export type TableCell = string | number | null | undefined;
export type TableData = { headers: string[]; rows: TableCell[][] };

export function projectTable(rows: ProjectRow[]): TableData {
  return {
    headers: [
      '编号',
      '名称',
      '型号',
      '状态',
      '当前阶段',
      '负责人·岗位',
      '完成率',
      '计划完成日',
      '实际完成日',
    ],
    rows: rows.map((r) => [
      r.project_no,
      r.name,
      r.model || '—',
      statusLabel(r.status),
      stageLabel(r.current_stage),
      ownerLabel(r.owner, projectRole(r)),
      formatProgress(r.progress_pct),
      r.plan_finish_date || '—',
      r.actual_finish_date || '—',
    ]),
  };
}

export function personTable(rows: HumanPersonRow[]): TableData {
  return {
    headers: [
      '负责人',
      '负责项目数',
      '负责节点数',
      '未开始',
      '进行中',
      '已完成',
      '超期',
      '本周到期',
      '下一个到期节点',
    ],
    rows: rows.map((r) => [
      r.name,
      r.projectCount,
      r.nodeCount,
      r.notStarted,
      r.running,
      r.done,
      r.overdue,
      r.dueSoon,
      nextDueText(r.nextDue),
    ]),
  };
}

export function roleTable(rows: HumanRoleRow[]): TableData {
  return {
    headers: [
      '岗位',
      '适用节点数',
      '已完成',
      '进行中',
      '未开始',
      '超期',
      '本周到期',
      '未指派节点数',
      '涉及人数',
    ],
    rows: rows.map((r) => [
      r.role,
      r.nodeCount,
      r.done,
      r.running,
      r.notStarted,
      r.overdue,
      r.dueSoon,
      r.unassigned,
      r.peopleCount,
    ]),
  };
}

function nodeCell(n: NodeDetail): string {
  return `#${n.nodeNo} ${n.nodeName} · ${n.phase} · ${n.ownerRole || '—'}`;
}

function projectCell(n: Pick<NodeDetail, 'projectNo' | 'projectName'>): string {
  return `${n.projectNo} ${n.projectName}`;
}

export function overdueTable(items: NodeDetail[]): TableData {
  return {
    headers: ['项目', '节点', '负责人·岗位', '状态', '计划完成日', '实际开始日期', '逾期天数'],
    rows: items.map((n) => [
      projectCell(n),
      nodeCell(n),
      n.owner,
      n.status,
      n.planDate || '—',
      n.actualStartDate,
      n.overdueDays,
    ]),
  };
}

export function dueSoonTable(items: NodeDetail[]): TableData {
  return {
    headers: ['项目', '节点', '负责人·岗位', '状态', '计划完成日', '实际开始日期'],
    rows: items.map((n) => [
      projectCell(n),
      nodeCell(n),
      n.owner,
      n.status,
      n.planDate || '—',
      n.actualStartDate,
    ]),
  };
}

export function laggingTable(rows: RiskLaggingProject[]): TableData {
  return {
    headers: ['项目', '负责人·岗位', '滞后节点数', '最长逾期天数'],
    rows: rows.map((r) => [
      `${r.projectNo} ${r.projectName}`,
      r.owner,
      r.laggingCount,
      r.maxOverdueDays,
    ]),
  };
}

export function trendTable(trend: TrendStats): TableData {
  return {
    headers: ['周期', '新增项目', '完成项目', '完成节点', '到期节点', '当期曾有逾期节点数'],
    rows: trend.points.map((p) => [
      p.label,
      p.newProjects,
      p.doneProjects,
      p.doneNodes,
      p.dueNodes,
      p.everOverdue,
    ]),
  };
}

export const CSV_BOM = '﻿';

export function csvEscape(value: TableCell): string {
  const text = value === null || value === undefined ? '—' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(headers: string[], rows: TableCell[][]): string {
  const lines = [
    headers.map(csvEscape).join(','),
    ...rows.map((row) => row.map(csvEscape).join(',')),
  ];
  return CSV_BOM + lines.join('\r\n');
}

export function tableToCsv(table: TableData): string {
  return toCsv(table.headers, table.rows);
}

// shortcut: stored (uncompressed) ZIP entries; switch to deflate if exports grow large.
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(value: string): string {
  return value
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlBytes(value: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(value);
}

function u16(value: number): Uint8Array {
  return new Uint8Array([value & 0xff, (value >>> 8) & 0xff]);
}

function u32(value: number): Uint8Array {
  return new Uint8Array([
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  ]);
}

function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function zipStored(files: { name: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = xmlBytes(file.name);
    const crc = crc32(file.data);
    const size = file.data.length;
    const shared = [
      u16(0x0800), // UTF-8 file name flag
      u16(0), // stored
      u16(0),
      u16(0x0021), // 1980-01-01
      u32(crc),
      u32(size),
      u32(size),
      u16(name.length),
      u16(0),
    ];
    const local = concatBytes([u32(0x04034b50), u16(20), ...shared, name, file.data]);
    parts.push(local);
    central.push(
      concatBytes([
        u32(0x02014b50),
        u16(20),
        u16(20),
        ...shared,
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        name,
      ]),
    );
    offset += local.length;
  }
  const directory = concatBytes(central);
  return concatBytes([
    ...parts,
    directory,
    concatBytes([
      u32(0x06054b50),
      u16(0),
      u16(0),
      u16(files.length),
      u16(files.length),
      u32(directory.length),
      u32(offset),
      u16(0),
    ]),
  ]);
}

function columnName(index: number): string {
  let name = '';
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function xlsxCell(value: TableCell, ref: string): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}"><v>${value}</v></c>`;
  }
  const text =
    value === null || value === undefined || typeof value === 'number'
      ? '—'
      : String(value);
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
}

function xlsxSheetName(raw: string): string {
  const cleaned = raw.replace(/[\[\]:*?\/\\]/g, '').slice(0, 31);
  return cleaned || 'Sheet1';
}

export function tableToXlsx(
  sheetName: string,
  table: TableData,
): Uint8Array<ArrayBuffer> {
  const name = xlsxSheetName(sheetName);
  const rows = [table.headers, ...table.rows]
    .map(
      (cells, rowIndex) =>
        `<row r="${rowIndex + 1}">${cells
          .map((cell, colIndex) => xlsxCell(cell, `${columnName(colIndex)}${rowIndex + 1}`))
          .join('')}</row>`,
    )
    .join('');
  const files: [string, string][] = [
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '</Types>',
    ],
    [
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    ],
    [
      'xl/workbook.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheets><sheet name="${escapeXml(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '</Relationships>',
    ],
    [
      'xl/worksheets/sheet1.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        `<sheetData>${rows}</sheetData></worksheet>`,
    ],
  ];
  return zipStored(files.map(([file, xml]) => ({ name: file, data: xmlBytes(xml) })));
}

export type ExportFileFormat = 'csv' | 'xlsx';

export function exportFileName(
  blockLabel: string,
  format: ExportFileFormat,
  today: string,
): string {
  const safe = blockLabel.replace(/[\\/:*?"<>|]/g, '_');
  return `统计-${safe}-${today.replace(/-/g, '')}.${format}`;
}

export function exportTableFile(
  table: TableData,
  sheetName: string,
  blockLabel: string,
  format: ExportFileFormat,
  today: string,
  download: typeof triggerBlobDownload = triggerBlobDownload,
): void {
  const content =
    format === 'csv' ? tableToCsv(table) : tableToXlsx(sheetName, table);
  const type =
    format === 'csv'
      ? 'text/csv;charset=utf-8'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  download(new Blob([content], { type }), exportFileName(blockLabel, format, today));
}
