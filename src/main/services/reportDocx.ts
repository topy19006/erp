import { buildDocxDocument, type DocxBlock } from './docxWriter'

export interface ReportDocxPayload {
  title: string
  /** سطر تحت العنوان: الفترة أو القسم. */
  subtitle?: string
  columns: Array<{ key: string; label: string }>
  rows: Array<Record<string, unknown>>
  /** سطر إجمالي اختياري في آخر الجدول. */
  totals?: Array<[string, string]>
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return '—'
  return String(value)
}

/**
 * تقرير القسم كملف Word (حل 26): نفس أعمدة وصفوف التقرير اللي بتظهر على
 * الشاشة، بتتحوّل لجدول عربي RTL في ملف .docx من غير أي مكتبة خارجية.
 */
export function buildReportDocx(payload: ReportDocxPayload): Buffer {
  const blocks: DocxBlock[] = []

  if (payload.subtitle) blocks.push({ kind: 'note', text: payload.subtitle })

  blocks.push({
    kind: 'table',
    rows: [
      payload.columns.map((c) => c.label),
      ...payload.rows.map((row) => payload.columns.map((c) => cell(row[c.key])))
    ]
  })

  if (payload.totals && payload.totals.length > 0) {
    blocks.push({ kind: 'heading', text: 'الإجماليات' })
    blocks.push({
      kind: 'table',
      rows: [['البند', 'القيمة'], ...payload.totals.map(([label, value]) => [label, value])]
    })
  }

  blocks.push({
    kind: 'note',
    text: `اتطبع من ALLAM Textile ERP — ${new Date().toISOString().slice(0, 10)}`
  })

  return buildDocxDocument({ title: payload.title, blocks })
}
