import type Database from 'better-sqlite3'

/**
 * أقسام مستندات الطباعة القابلة للإظهار/الإخفاء + إضافات كارت الورشة
 * (جدول سقوط المقاسات، معايير الفرن والاختبارات، والتوقيعات الأربعة).
 */
export type DocumentKey = 'silk_workshop_card' | 'quotation' | 'job_card' | 'payment_receipt'

export const DOCUMENT_SECTIONS: Record<DocumentKey, Array<{ key: string; label: string }>> = {
  silk_workshop_card: [
    { key: 'size_drop', label: 'جدول سقوط الطباعة للمقاسات' },
    { key: 'oven', label: 'معايير الفرن والاختبارات' },
    { key: 'screens', label: 'جدول الشبلونات' },
    { key: 'matrix', label: 'مصفوفة المقاسات والألوان' },
    { key: 'technical', label: 'الصفحة الفنية' },
    { key: 'signatures', label: 'التوقيعات' }
  ],
  quotation: [
    { key: 'terms', label: 'شروط الدفع المرحلية' },
    { key: 'quality', label: 'شرط فحص الجودة' }
  ],
  job_card: [
    { key: 'terms', label: 'شروط الدفع المرحلية' },
    { key: 'quality', label: 'شرط فحص الجودة' }
  ],
  payment_receipt: [
    { key: 'words', label: 'المبلغ بالحروف (تفقيط)' },
    { key: 'signatures', label: 'التوقيعات' }
  ]
}

export const DEFAULT_SIZE_DROP: Array<[string, string]> = [
  ['S', '6.5'],
  ['M', '7.5'],
  ['L', '8.5'],
  ['XL', '9.5'],
  ['2XL', '10.5']
]

/** «S:6.5,M:7.5,L:8.5» → صفوف جدول سقوط الطباعة؛ أي صيغة فاضية بترجع الافتراضي. */
export function parseSizeDropSetting(raw: string | null | undefined): Array<[string, string]> {
  const text = (raw ?? '').trim()
  if (!text) return DEFAULT_SIZE_DROP
  const rows = text
    .split(/[,،]/)
    .map((part) => part.split(/[:=]/))
    .filter((pair) => pair.length === 2 && pair[0]!.trim() !== '')
    .map((pair) => [pair[0]!.trim(), pair[1]!.trim()] as [string, string])
  return rows.length > 0 ? rows : DEFAULT_SIZE_DROP
}

export interface OvenCriteria {
  flashTempC: string
  finalTempC: string
  speed: string
  tests: string
}

export const DEFAULT_OVEN_CRITERIA: OvenCriteria = {
  flashTempC: '110–120',
  finalTempC: '160–165',
  speed: '1:45 دقيقة • 2.8 م/دقيقة',
  tests: 'Cross-Hatch (اختبار الشقوق) + Stretch (اختبار الشد ٣ مرات)'
}

function setting(sqlite: Database.Database, key: string): string | undefined {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value
}

export function getOvenCriteria(sqlite: Database.Database): OvenCriteria {
  const raw = setting(sqlite, 'oven_criteria_json')
  if (raw && raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Partial<OvenCriteria>
      return {
        flashTempC: parsed.flashTempC || DEFAULT_OVEN_CRITERIA.flashTempC,
        finalTempC: parsed.finalTempC || DEFAULT_OVEN_CRITERIA.finalTempC,
        speed: parsed.speed || DEFAULT_OVEN_CRITERIA.speed,
        tests: parsed.tests || DEFAULT_OVEN_CRITERIA.tests
      }
    } catch {
      return DEFAULT_OVEN_CRITERIA
    }
  }
  return DEFAULT_OVEN_CRITERIA
}

/** أقسام مخفية للمستند من إعداد document_hidden_sections (JSON). */
export function getHiddenSections(sqlite: Database.Database, doc: DocumentKey): string[] {
  const raw = setting(sqlite, 'document_hidden_sections')
  if (!raw || !raw.trim().startsWith('{')) return []
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const list = parsed[doc]
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function saveHiddenSections(
  sqlite: Database.Database,
  doc: DocumentKey,
  hidden: string[]
): string[] {
  const allowed = new Set((DOCUMENT_SECTIONS[doc] ?? []).map((s) => s.key))
  const clean = Array.from(new Set(hidden.filter((h) => allowed.has(h))))
  const raw = setting(sqlite, 'document_hidden_sections')
  let map: Record<string, unknown> = {}
  if (raw && raw.trim().startsWith('{')) {
    try {
      map = JSON.parse(raw) as Record<string, unknown>
    } catch {
      map = {}
    }
  }
  map[doc] = clean
  sqlite
    .prepare(`UPDATE app_settings SET value = ?, is_example = 0 WHERE key = 'document_hidden_sections'`)
    .run(JSON.stringify(map))
  return clean
}

export interface PrintSectionOptions {
  sizeDrop: Array<[string, string]>
  oven: OvenCriteria
  hidden: string[]
}

export function loadPrintSectionOptions(
  sqlite: Database.Database,
  doc: DocumentKey = 'silk_workshop_card'
): PrintSectionOptions {
  return {
    sizeDrop: parseSizeDropSetting(setting(sqlite, 'size_drop_table')),
    oven: getOvenCriteria(sqlite),
    hidden: getHiddenSections(sqlite, doc)
  }
}

export const DEFAULT_SIGNATURES = [
  'مسؤول الشبلونات',
  'فني ميكس الألوان',
  'فني تشغيل السيلك',
  'مراقب الجودة والختم'
]

export function renderSizeDropTableHtml(rows: Array<[string, string]>): string {
  return `<div class="card">
    <div class="sec-title">سقوط الطباعة للمقاسات (سم من أعلى الياقة)</div>
    <table>
      <thead><tr>${rows.map(([size]) => `<th>${size}</th>`).join('')}</tr></thead>
      <tbody><tr>${rows.map(([, drop]) => `<td><strong>${drop}</strong></td>`).join('')}</tr></tbody>
    </table>
  </div>`
}

export function renderOvenCriteriaHtml(criteria: OvenCriteria): string {
  return `<div class="card">
    <div class="sec-title">معايير الفرن والاختبارات</div>
    <div class="kv"><span>فلاش (تثبيت بين الألوان):</span><strong>${criteria.flashTempC}°م</strong></div>
    <div class="kv"><span>الفرن النهائي:</span><strong>${criteria.finalTempC}°م</strong></div>
    <div class="kv"><span>السرعة:</span><strong>${criteria.speed}</strong></div>
    <div class="kv"><span>الاختبارات:</span><strong>${criteria.tests}</strong></div>
  </div>`
}

export function renderSignaturesHtml(names: string[] = DEFAULT_SIGNATURES): string {
  return `<div class="card">
    <div class="sec-title">التوقيعات</div>
    <table>
      <thead><tr>${names.map((n) => `<th>${n}</th>`).join('')}</tr></thead>
      <tbody><tr>${names.map(() => '<td style="height:42px">&nbsp;</td>').join('')}</tr></tbody>
    </table>
  </div>`
}
