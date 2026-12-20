import ExcelJS from 'exceljs'
import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import type { UserRole } from '@shared/constants'
import { fromMoneyInt } from '@shared/money'
import {
  WASTE_NOT_RECORDED,
  type WasteBreakdownRow,
  type WasteCoverageRow,
  type WasteReportInput,
  type WasteReportResult
} from '@shared/wasteReport'
import { getCompanyBranding } from '@main/modules/system/service'
import { getWasteReport } from '@main/modules/reports/waste'
import { MISSING_COMPANY_NAME } from './printShell'

/**
 * تصدير تقرير الهالك Excel و PDF.
 *
 * نفس أرقام الشاشة بالظبط: التصدير بينادي getWasteReport، فمفيش حساب تاني
 * ممكن يختلف عن اللي محمد شافه. الأعمدة المالية بتظهر «غير مسجل» لو
 * مفيش أساس تكلفة مسجّل، ولو المستخدم مش من حقه يشوف التكلفة بتتحجب.
 */

function esc(raw: unknown): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function fmtQty(value: number): string {
  if (!Number.isFinite(value)) return '0'
  const rounded = Math.round(value * 1000) / 1000
  return String(rounded)
}

function fmtMoney(value: number | null): string {
  if (value === null || value === undefined) return WASTE_NOT_RECORDED
  return fromMoneyInt(value).toFixed(2)
}

function fmtPct(value: number | null): string {
  if (value === null || value === undefined) return WASTE_NOT_RECORDED
  return `${(value / 100).toFixed(2)}%`
}

function fmtDelta(value: number | null): string {
  if (value === null || value === undefined) return '—'
  const pct = value / 100
  const sign = pct > 0 ? '+' : ''
  return `${sign}${pct.toFixed(2)}%`
}

interface TableSpec {
  title: string
  rows: WasteBreakdownRow[]
  /** إظهار عمود الكمية السليمة والنسبة (مفيد في الماكينات والورديات). */
  withGood: boolean
}

function tableSpecs(report: WasteReportResult): TableSpec[] {
  return [
    { title: 'حسب المصدر', rows: report.bySource, withGood: true },
    { title: 'حسب الماكينة', rows: report.byMachine, withGood: true },
    { title: 'حسب الوردية', rows: report.byShift, withGood: true },
    { title: 'حسب العامل', rows: report.byWorker, withGood: true },
    { title: 'حسب الصنف', rows: report.byItem, withGood: true },
    { title: 'حسب سبب العيب', rows: report.byReason, withGood: true }
  ]
}

const HEADER_FILL = 'FF046C4E'

export async function exportWasteReportToExcel(
  sqlite: Database.Database,
  role: UserRole,
  input: WasteReportInput,
  filePath: string
): Promise<void> {
  const report = getWasteReport(sqlite, role, input)
  const branding = getCompanyBranding(sqlite)
  const wb = new ExcelJS.Workbook()
  wb.creator = branding.companyName.trim() || MISSING_COMPANY_NAME

  const styleHeader = (row: ExcelJS.Row): void => {
    row.eachCell((cell) => {
      cell.font = { name: 'Cairo', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }
      cell.alignment = { horizontal: 'right', vertical: 'middle' }
    })
  }

  // ── ورقة الملخص ──────────────────────────────────────────────────────────
  const sum = wb.addWorksheet('الملخص', { views: [{ rightToLeft: true }] })
  sum.columns = [{ width: 34 }, { width: 20 }, { width: 20 }, { width: 20 }, { width: 22 }]
  sum.addRow(['تقرير الهالك'])
  sum.getRow(1).font = { name: 'Cairo', size: 14, bold: true, color: { argb: HEADER_FILL } }
  sum.addRow([`الفترة: ${report.from} → ${report.to}`])
  sum.addRow([`الفترة السابقة للمقارنة: ${report.prevFrom} → ${report.prevTo}`])
  sum.addRow([])
  styleHeader(sum.addRow(['الوحدة', 'السليم', 'الهالك', 'نسبة الهالك', 'تكلفة الهالك (ج.م)']))
  for (const unit of report.summary.units) {
    sum.addRow([
      unit.unitLabel,
      fmtQty(unit.goodQty),
      fmtQty(unit.wasteQty),
      fmtPct(unit.wastePctInt),
      fmtMoney(unit.costInt)
    ])
  }
  sum.addRow([])
  styleHeader(
    sum.addRow(['الفترة السابقة', 'السليم', 'الهالك', 'نسبة الهالك', 'تكلفة الهالك (ج.م)'])
  )
  for (const unit of report.summary.units) {
    sum.addRow([
      unit.unitLabel,
      fmtQty(unit.prevGoodQty),
      fmtQty(unit.prevWasteQty),
      fmtPct(unit.prevWastePctInt),
      fmtMoney(unit.prevCostInt)
    ])
  }
  sum.addRow([])
  sum.addRow(['إجمالي تكلفة الهالك المسجّلة (ج.م)', fmtMoney(report.summary.totalCostInt)])
  sum.addRow([
    'كمية هالك من غير تكلفة مسجّلة',
    report.summary.unknownCostQty > 0 ? fmtQty(report.summary.unknownCostQty) : '0'
  ])
  sum.addRow(['قطع أُعيد تشغيلها (مش هالك)', fmtQty(report.summary.reworkQty)])
  sum.addRow(['عدد حركات الهالك المسجّلة', report.summary.rowsCount])
  sum.addRow([
    'مصادر من غير أي حركة في الفترة',
    report.summary.missingSources.length ? report.summary.missingSources.join(' · ') : '—'
  ])
  sum.addRow([
    'مصادر مسجّلة من غير تكلفة',
    report.summary.costMissingSources.length ? report.summary.costMissingSources.join(' · ') : '—'
  ])

  // ── أوراق التفصيل ────────────────────────────────────────────────────────
  for (const spec of tableSpecs(report)) {
    const sheet = wb.addWorksheet(spec.title.slice(0, 30), { views: [{ rightToLeft: true }] })
    sheet.columns = [
      { width: 34 },
      { width: 16 },
      { width: 14 },
      { width: 14 },
      { width: 14 },
      { width: 18 },
      { width: 18 },
      { width: 18 },
      { width: 14 },
      { width: 18 },
      { width: 14 }
    ]
    sheet.addRow([`${spec.title} — ${report.from} → ${report.to}`])
    sheet.getRow(1).font = { name: 'Cairo', size: 13, bold: true, color: { argb: HEADER_FILL } }
    sheet.addRow([])
    styleHeader(
      sheet.addRow([
        spec.title.includes('سبب') ? 'السبب' : 'الاسم',
        'الوحدة',
        'السليم',
        'الهالك',
        'نسبة الهالك',
        'تكلفة الهالك (ج.م)',
        'هالك من غير تكلفة',
        `هالك ${report.prevFrom} → ${report.prevTo}`,
        'نسبة السابق',
        'تكلفة السابق (ج.م)',
        'التغير'
      ])
    )
    for (const row of spec.rows) {
      sheet.addRow([
        row.label,
        row.unitLabel,
        spec.withGood ? fmtQty(row.goodQty) : '—',
        fmtQty(row.wasteQty),
        fmtPct(row.wastePctInt),
        fmtMoney(row.costInt),
        row.unknownCostQty > 0 ? fmtQty(row.unknownCostQty) : '—',
        fmtQty(row.prevWasteQty),
        fmtPct(row.prevWastePctInt),
        fmtMoney(row.prevCostInt),
        fmtDelta(row.wasteDeltaPctInt)
      ])
    }
    if (spec.rows.length === 0) {
      sheet.addRow([WASTE_NOT_RECORDED, '—', '—', '—', '—', '—', '—', '—', '—', '—', '—'])
    }
  }

  // ── ورقة التغطية ─────────────────────────────────────────────────────────
  const cov = wb.addWorksheet('التغطية', { views: [{ rightToLeft: true }] })
  cov.columns = [
    { width: 34 },
    { width: 12 },
    { width: 16 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 16 },
    { width: 30 },
    { width: 34 }
  ]
  cov.addRow(['تغطية المصادر — إيه اللي مسجّل وإيه اللي ناقص'])
  cov.getRow(1).font = { name: 'Cairo', size: 13, bold: true, color: { argb: HEADER_FILL } }
  cov.addRow([])
  styleHeader(
    cov.addRow([
      'المصدر',
      'الحركات',
      'الكمية',
      'الماكينة',
      'الوردية',
      'العامل',
      'سبب العيب',
      'أساس التكلفة',
      'الناقص'
    ])
  )
  const yesNo = (v: boolean): string => (v ? 'مسجل' : WASTE_NOT_RECORDED)
  for (const row of report.coverage) {
    cov.addRow([
      row.label,
      row.rows,
      row.unitLabels.length ? `${fmtQty(row.wasteQty)} ${row.unitLabels.join(' / ')}` : '—',
      yesNo(row.machineRecorded),
      yesNo(row.shiftRecorded),
      yesNo(row.workerRecorded),
      yesNo(row.reasonRecorded),
      row.costBasisLabels.length ? row.costBasisLabels.join(' · ') : WASTE_NOT_RECORDED,
      row.status === 'missing' ? 'مفيش أي حركة مسجلة في الفترة' : row.missingFields.join(' · ') || '—'
    ])
  }

  await wb.xlsx.writeFile(filePath)
}

async function renderPdf(html: string, filePath: string): Promise<void> {
  const { BrowserWindow } = await import('electron')
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const buf = await win.webContents.printToPDF({
      pageSize: 'A4',
      landscape: true,
      printBackground: true
    })
    await writeFile(filePath, buf)
  } finally {
    win.destroy()
  }
}

function breakdownTableHtml(spec: TableSpec, report: WasteReportResult): string {
  const head = `<tr><th>${spec.title.includes('سبب') ? 'السبب' : 'الاسم'}</th><th>الوحدة</th><th>السليم</th><th>الهالك</th><th>نسبة الهالك</th><th>تكلفة الهالك (ج.م)</th><th>هالك من غير تكلفة</th><th>الفترة السابقة (${esc(report.prevFrom)} → ${esc(report.prevTo)})</th><th>نسبة السابق</th><th>تكلفة السابق</th><th>التغير</th></tr>`
  const body = spec.rows
    .map(
      (row) => `<tr>
        <td>${esc(row.label)}</td>
        <td>${esc(row.unitLabel)}</td>
        <td class="num">${spec.withGood ? esc(fmtQty(row.goodQty)) : '—'}</td>
        <td class="num">${esc(fmtQty(row.wasteQty))}</td>
        <td class="num">${esc(fmtPct(row.wastePctInt))}</td>
        <td class="num">${esc(fmtMoney(row.costInt))}</td>
        <td class="num">${row.unknownCostQty > 0 ? esc(fmtQty(row.unknownCostQty)) : '—'}</td>
        <td class="num">${esc(fmtQty(row.prevWasteQty))}</td>
        <td class="num">${esc(fmtPct(row.prevWastePctInt))}</td>
        <td class="num">${esc(fmtMoney(row.prevCostInt))}</td>
        <td class="num">${esc(fmtDelta(row.wasteDeltaPctInt))}</td>
      </tr>`
    )
    .join('')
  const empty = `<tr><td colspan="11" class="muted">${WASTE_NOT_RECORDED}</td></tr>`
  return `<h3>${esc(spec.title)}</h3>
    <table><thead>${head}</thead><tbody>${body || empty}</tbody></table>`
}

function coverageTableHtml(coverage: WasteCoverageRow[]): string {
  const yesNo = (v: boolean): string => (v ? 'مسجل' : WASTE_NOT_RECORDED)
  const rows = coverage
    .map(
      (row) => `<tr class="${row.status === 'missing' ? 'missing' : ''}">
        <td>${esc(row.label)}</td>
        <td class="num">${row.rows}</td>
        <td class="num">${row.unitLabels.length ? `${esc(fmtQty(row.wasteQty))} ${esc(row.unitLabels.join(' / '))}` : '—'}</td>
        <td>${esc(yesNo(row.machineRecorded))}</td>
        <td>${esc(yesNo(row.shiftRecorded))}</td>
        <td>${esc(yesNo(row.workerRecorded))}</td>
        <td>${esc(yesNo(row.reasonRecorded))}</td>
        <td>${esc(row.costBasisLabels.length ? row.costBasisLabels.join(' · ') : WASTE_NOT_RECORDED)}</td>
        <td>${esc(row.status === 'missing' ? 'مفيش أي حركة مسجلة في الفترة' : row.missingFields.join(' · ') || '—')}</td>
      </tr>`
    )
    .join('')
  return `<h3>تغطية المصادر</h3>
    <table><thead><tr><th>المصدر</th><th>الحركات</th><th>الكمية</th><th>الماكينة</th><th>الوردية</th><th>العامل</th><th>سبب العيب</th><th>أساس التكلفة</th><th>الناقص</th></tr></thead>
    <tbody>${rows}</tbody></table>`
}

export function renderWasteReportHtml(
  sqlite: Database.Database,
  role: UserRole,
  input: WasteReportInput
): string {
  const report = getWasteReport(sqlite, role, input)
  const branding = getCompanyBranding(sqlite)
  const company = branding.companyName.trim() || MISSING_COMPANY_NAME

  const summaryRows = report.summary.units
    .map(
      (unit) => `<tr>
        <td>${esc(unit.unitLabel)}</td>
        <td class="num">${esc(fmtQty(unit.goodQty))}</td>
        <td class="num">${esc(fmtQty(unit.wasteQty))}</td>
        <td class="num">${esc(fmtPct(unit.wastePctInt))}</td>
        <td class="num">${esc(fmtMoney(unit.costInt))}</td>
        <td class="num">${esc(fmtQty(unit.prevWasteQty))}</td>
        <td class="num">${esc(fmtPct(unit.prevWastePctInt))}</td>
        <td class="num">${esc(fmtDelta(unit.wasteDeltaPctInt))}</td>
      </tr>`
    )
    .join('')

  const missing = report.summary.missingSources
  const costMissing = report.summary.costMissingSources

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8" />
<style>
  body { font-family: Cairo, Tahoma, Arial, sans-serif; color: #0f172a; font-size: 11px; padding: 14px; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #046c4e; padding-bottom: 8px; margin-bottom: 10px; }
  .brand { font-size: 16px; font-weight: 800; color: #046c4e; }
  .sub { color: #475569; font-size: 11px; }
  h3 { font-size: 12px; margin: 12px 0 4px; color: #046c4e; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
  th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: right; }
  th { background: #f1f5f9; font-weight: 700; }
  td.num { font-variant-numeric: tabular-nums; }
  tr.missing td { background: #fef2f2; }
  .muted { color: #64748b; text-align: center; }
  .note { background: #f8fafc; border: 1px solid #e2e8f0; padding: 6px 8px; font-size: 10px; color: #334155; margin-top: 8px; }
  .kpi { display: flex; gap: 10px; margin: 8px 0; }
  .kpi div { flex: 1; border: 1px solid #e2e8f0; border-radius: 6px; padding: 6px 8px; }
  .kpi b { display: block; font-size: 14px; color: #046c4e; }
</style></head>
<body>
  <div class="head">
    <div>
      <div class="brand">${esc(company)} — تقرير الهالك</div>
      <div class="sub">الفترة: ${esc(report.from)} → ${esc(report.to)} · المقارنة: ${esc(report.prevFrom)} → ${esc(report.prevTo)}</div>
    </div>
    <div class="sub">اتطبع: ${esc(report.generatedAt.slice(0, 16).replace('T', ' '))}</div>
  </div>

  <div class="kpi">
    <div>إجمالي تكلفة الهالك المسجّلة<b>${esc(fmtMoney(report.summary.totalCostInt))} ج.م</b></div>
    <div>حركات الهالك المسجّلة<b>${report.summary.rowsCount}</b></div>
    <div>كمية من غير تكلفة مسجّلة<b>${esc(fmtQty(report.summary.unknownCostQty))}</b></div>
    <div>قطع أُعيد تشغيلها<b>${esc(fmtQty(report.summary.reworkQty))}</b></div>
  </div>

  <h3>الملخص حسب الوحدة</h3>
  <table><thead><tr><th>الوحدة</th><th>السليم</th><th>الهالك</th><th>نسبة الهالك</th><th>تكلفة الهالك (ج.م)</th><th>هالك الفترة السابقة</th><th>نسبة السابق</th><th>التغير</th></tr></thead>
  <tbody>${summaryRows || `<tr><td colspan="8" class="muted">${WASTE_NOT_RECORDED}</td></tr>`}</tbody></table>

  ${tableSpecs(report)
    .map((spec) => breakdownTableHtml(spec, report))
    .join('')}

  ${coverageTableHtml(report.coverage)}

  <div class="note">
    كل الأرقام من حركات مسجّلة في البرنامج (سجلات الإنتاج وأوامر الشغل وحركات المخزن).
    اللي مش مسجّل بيتعرض «${WASTE_NOT_RECORDED}» ومش بيتحسب صفر.
    ${missing.length ? `مصادر من غير أي حركة في الفترة: ${esc(missing.join(' · '))}.` : ''}
    ${costMissing.length ? `مصادر مسجّلة من غير أساس تكلفة: ${esc(costMissing.join(' · '))}.` : ''}
    ${report.redactedCostFields ? 'أعمدة التكلفة محجوبة لصلاحيتك الحالية.' : ''}
  </div>
</body></html>`
}

export async function exportWasteReportToPdf(
  sqlite: Database.Database,
  role: UserRole,
  input: WasteReportInput,
  filePath: string
): Promise<void> {
  await renderPdf(renderWasteReportHtml(sqlite, role, input), filePath)
}

export async function exportWasteReportToFile(
  sqlite: Database.Database,
  role: UserRole,
  input: WasteReportInput,
  format: 'excel' | 'pdf',
  filePath: string
): Promise<void> {
  if (format === 'excel') {
    await exportWasteReportToExcel(sqlite, role, input, filePath)
    return
  }
  await exportWasteReportToPdf(sqlite, role, input, filePath)
}
