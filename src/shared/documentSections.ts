/**
 * أقسام المستندات المطبوعة القابلة للإظهار/الإخفاء من شاشة الإعدادات.
 * المفاتيح دي بتتخزن في إعداد document_hidden_sections كـ JSON.
 */
export type DocumentKey = 'silk_workshop_card' | 'quotation' | 'job_card' | 'payment_receipt'

export const DOCUMENT_LABELS: Record<DocumentKey, string> = {
  silk_workshop_card: 'كارت ورشة السلك سكرين',
  quotation: 'عرض السعر',
  job_card: 'كارت التشغيل',
  payment_receipt: 'سند التحصيل'
}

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

export const DOCUMENT_KEYS: DocumentKey[] = [
  'silk_workshop_card',
  'quotation',
  'job_card',
  'payment_receipt'
]

/** بيقرأ JSON الإعداد ويرجّع خريطة: مستند → أقسام مخفية. */
export function parseHiddenSections(raw: string | null | undefined): Record<string, string[]> {
  if (!raw || !raw.trim().startsWith('{')) return {}
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const out: Record<string, string[]> = {}
    for (const [doc, list] of Object.entries(parsed)) {
      out[doc] = Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []
    }
    return out
  } catch {
    return {}
  }
}

/** بيبني JSON الإعداد من خريطة المستندات والأقسام المخفية. */
export function buildHiddenSectionsJson(map: Record<string, string[]>): string {
  const clean: Record<string, string[]> = {}
  for (const doc of DOCUMENT_KEYS) {
    const allowed = new Set(DOCUMENT_SECTIONS[doc].map((s) => s.key))
    clean[doc] = Array.from(new Set((map[doc] ?? []).filter((h) => allowed.has(h))))
  }
  return JSON.stringify(clean)
}
