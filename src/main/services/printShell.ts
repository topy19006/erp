/**
 * ورقة A4 موحّدة لكل مطبوعات البرنامج (حل 27).
 *
 * كل مستند بيطلع من البرنامج — أمر تشغيل، بوليصة، عرض سعر، فاتورة، إذن صرف،
 * تقرير قسم — بيعدي من هنا، فالنتيجة واحدة: هوامش A4 ثابتة، رأس الشركة،
 * تذييل فيه رقم الصفحة، اتجاه RTL.
 *
 * الأرقام على الورق غربية (1234.50) زي الشاشة بالظبط — البرنامج كله بيستخدم
 * formatMoney بأرقام لاتينية، والورق لازم يطابق الشاشة.
 *
 * قواعد الطباعة المهمة:
 * - `thead` بيتكرر في أول كل صفحة، فمفيش جدول بيكمل من غير رأس.
 * - الصفوف ممنوع تتقطع بين صفحتين (`break-inside: avoid`).
 * - العنوان مش بيتقعد لوحده آخر الصفحة (`break-after: avoid`).
 */

export interface PrintCompany {
  name: string
  address?: string
  phone?: string
  /** الرقم الضريبي — بيتطبع في هيدر المستند للعميل. */
  taxId?: string
  /** السجل التجاري — بيتطبع جنب الرقم الضريبي. */
  commercialReg?: string
  footerNote?: string
  logoDataUrl?: string
}

/** اسم آمن لو الإعدادات لسه مافهاش اسم الشركة — مفيش اسم مزروع في الكود. */
export const MISSING_COMPANY_NAME = 'اسم الشركة غير مُعرَّف في الإعدادات'

export interface PrintShellInput {
  /** عنوان المستند اللي بيتكتب في الرأس والتذييل. */
  title: string
  /** سطر تحت العنوان (نوع المستند أو رقمه). */
  subtitle?: string
  /** حقول مختصرة جنب العنوان: [التسمية، القيمة]. */
  meta?: Array<[string, string]>
  /** جسم المستند جاهز كـHTML. */
  bodyHtml: string
  company: PrintCompany
  /** كود المستند في التذييل (مثلاً: JOB-CARD). */
  docCode?: string
}

export function escapeHtml(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * نص آمن للطباعة: تهريب HTML، والأرقام تفضل غربية زي الشاشة.
 * الأكواد والتواريخ (WO-2026-0142، 2026-12-19) بتتحط في <bdi> عشان اتجاهها
 * ما يتقلبش وسط العربي — من غير ما نغيّر أرقامها.
 */
export function printText(raw: string | number | null | undefined): string {
  const text = escapeHtml(String(raw ?? ''))
  if (/[A-Za-z]/.test(text) || /\d{4}-\d{2}-\d{2}/.test(text)) {
    return `<bdi dir="ltr">${text}</bdi>`
  }
  return text
}

export const PRINT_CSS = `
  @page { size: A4; margin: 12mm 12mm 18mm 12mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: Cairo, Tahoma, Arial, sans-serif;
    direction: rtl;
    color: #111827;
    font-size: 12.5px;
    line-height: 1.6;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .doc-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    border-bottom: 2.5px solid #0f172a;
    padding-bottom: 8px;
    margin-bottom: 12px;
  }
  .doc-brand { font-size: 17px; font-weight: 800; line-height: 1.3; }
  .doc-brand small { display: block; font-size: 10.5px; font-weight: 400; color: #4b5563; margin-top: 3px; }
  .doc-logo { height: 52px; max-width: 150px; object-fit: contain; }
  .doc-titlebar { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; margin-bottom: 10px; }
  .doc-title { font-size: 15px; font-weight: 800; margin: 0; }
  .doc-subtitle { font-size: 11px; color: #4b5563; }
  .doc-meta { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-bottom: 12px; }
  .doc-meta div { font-size: 11.5px; }
  .doc-meta span { color: #6b7280; }
  .doc-meta strong { font-weight: 700; }
  h2 { font-size: 13.5px; font-weight: 800; margin: 14px 0 6px; break-after: avoid; page-break-after: avoid; }
  table { width: 100%; border-collapse: collapse; margin: 0 0 10px; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  tr, .no-split { break-inside: avoid; page-break-inside: avoid; }
  th, td {
    border: 1px solid #94a3b8;
    padding: 5px 8px;
    text-align: right;
    vertical-align: top;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  /* الأرقام والمبالغ: خط أكبر وأثقل عشان تتقري بسرعة على الورق */
  td.num { font-size: 13.5px; font-weight: 700; }
  th { background: #e2e8f0; font-weight: 700; }
  tbody tr:nth-child(even) td { background: #f8fafc; }
  tfoot td { background: #f1f5f9; font-weight: 700; }
  p { margin: 5px 0; }
  .note { color: #4b5563; font-size: 10.5px; }
  .kv { display: flex; justify-content: space-between; gap: 10px; padding: 3px 0; border-bottom: 1px dotted #cbd5e1; }
  .kv span { color: #4b5563; }
  .sign-row { display: flex; gap: 10px; margin-top: 16px; break-inside: avoid; page-break-inside: avoid; }
  .sign-box { flex: 1; border: 1px solid #94a3b8; border-radius: 4px; padding: 6px; }
  .sign-box .lbl { font-size: 10.5px; color: #4b5563; }
  .sign-box .line { height: 34px; }
`

/**
 * القواعد البنيوية بس (من غير ألوان أو خطوط) — بتتحقن في مطبوعات الأقسام
 * اللي عندها HTML خاص بيها، عشان كل الورق يلتزم بنفس قواعد A4.
 */
export const PRINT_PAGE_CSS = `
  @page { size: A4; margin: 12mm; }
  body { direction: rtl; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  h1, h2, h3 { break-after: avoid; page-break-after: avoid; }
  td, th { vertical-align: top; font-variant-numeric: tabular-nums; }
`

/** رأس المستند: اسم الشركة والعنوان واللوجو. */
function renderHeader(company: PrintCompany): string {
  const logo = company.logoDataUrl
    ? `<img src="${escapeHtml(company.logoDataUrl)}" alt="" class="doc-logo" />`
    : ''
  const line = [company.address, company.phone].filter(Boolean).map((v) => escapeHtml(v!)).join(' — ')
  const taxLine = [
    company.taxId ? `الرقم الضريبي: ${escapeHtml(company.taxId)}` : '',
    company.commercialReg ? `السجل التجاري: ${escapeHtml(company.commercialReg)}` : ''
  ]
    .filter(Boolean)
    .join(' — ')
  return `<div class="doc-header">
    <div class="doc-brand">${escapeHtml(company.name || MISSING_COMPANY_NAME)}
      ${line ? `<small>${line}</small>` : ''}
      ${taxLine ? `<small>${taxLine}</small>` : ''}
    </div>
    ${logo}
  </div>`
}

/** حقول مختصرة تحت العنوان: [التسمية، القيمة]. */
function renderMeta(meta: Array<[string, string]> | undefined): string {
  if (!meta || meta.length === 0) return ''
  return `<div class="doc-meta">${meta
    .map(([label, value]) => `<div><span>${escapeHtml(label)}:</span> <strong>${printText(value)}</strong></div>`)
    .join('')}</div>`
}

/** ورقة A4 كاملة: رأس + عنوان + حقول + جسم + تذييل. */
export function renderPrintShell(input: PrintShellInput): string {
  const subtitle = input.subtitle ? `<div class="doc-subtitle">${escapeHtml(input.subtitle)}</div>` : ''
  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8" />
<title>${escapeHtml(input.title)}</title>
<style>${PRINT_CSS}</style></head>
<body>
  ${renderHeader(input.company)}
  <div class="doc-titlebar">
    <h1 class="doc-title">${printText(input.title)}</h1>
    ${subtitle}
  </div>
  ${renderMeta(input.meta)}
  <div class="doc-body">${input.bodyHtml}</div>
  <div class="doc-footnote note">${escapeHtml(input.company.footerNote || '')}${input.docCode ? ` · ${escapeHtml(input.docCode)}` : ''}</div>
</body></html>`
}

/** جدول طباعة: أول صف رأس، والباقي بيانات. الخلايا بتمر من printText. */
export function printTable(rows: string[][], opts: { footRows?: number } = {}): string {
  if (rows.length === 0) return ''
  const cols = Math.max(...rows.map((r) => r.length))
  const head = rows[0] ?? []
  const footCount = Math.min(opts.footRows ?? 0, Math.max(rows.length - 1, 0))
  const bodyEnd = rows.length - footCount
  const body = rows.slice(1, bodyEnd)
  const foot = footCount > 0 ? rows.slice(bodyEnd) : []

  const cells = (row: string[], tag: 'th' | 'td'): string =>
    Array.from({ length: cols }, (_, i) => {
      const raw = String(row[i] ?? '').trim()
      // أرقام ومبالغ: عريضة وواضحة، عشان ٥ ما تتقريش ٠
      const numeric = tag === 'td' && raw !== '' && /^[\d٠-٩][\d٠-٩.,\/\s-]*$/.test(raw)
      return `<${tag}${numeric ? ' class="num"' : ''}>${printText(raw)}</${tag}>`
    }).join('')

  return `<table>
    <thead><tr>${cells(head, 'th')}</tr></thead>
    <tbody>${body.map((row) => `<tr>${cells(row, 'td')}</tr>`).join('')}</tbody>
    ${foot.length > 0 ? `<tfoot>${foot.map((row) => `<tr>${cells(row, 'td')}</tr>`).join('')}</tfoot>` : ''}
  </table>`
}

/** توقيعات في آخر المستند. */
export function printSignatures(names: string[]): string {
  return `<div class="sign-row">${names
    .map((n) => `<div class="sign-box"><div class="lbl">${printText(n)}</div><div class="line"></div></div>`)
    .join('')}</div>`
}
