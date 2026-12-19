import { describe, expect, it } from 'vitest'
import { buildReportDocx } from '@main/services/reportDocx'

describe('تصدير تقرير القسم إلى Word (حل 26)', () => {
  it('بيطلع ملف docx فيه العنوان وأعمدة التقرير وصفوفه', () => {
    const buf = buildReportDocx({
      title: 'تقرير قيمة المخزون',
      subtitle: 'الفترة: 2026-12-01 إلى 2026-12-19',
      columns: [
        { key: 'sku', label: 'كود الصنف' },
        { key: 'qty', label: 'الرصيد' },
        { key: 'value', label: 'قيمة المخزون (ج)' }
      ],
      rows: [
        { sku: 'INK-BLK', qty: '40', value: '10000.00' },
        { sku: 'TAPE-50', qty: '30', value: '1267.50' }
      ],
      totals: [['إجمالي قيمة المخزون', '11267.50 ج']]
    })

    expect(buf.readUInt32LE(0)).toBe(0x04034b50)
    const text = buf.toString('utf8')
    expect(text).toContain('word/document.xml')
    expect(text).toContain('w:bidi')
    expect(text).toContain('كود الصنف')
    expect(text).toContain('INK-BLK')
    expect(text).toContain('11267.50')
  })

  it('التاريخ بيتعزل عشان ما يتقلبش في Word', () => {
    const buf = buildReportDocx({
      title: 'تقرير',
      subtitle: 'الفترة: 2026-12-01 إلى 2026-12-19',
      columns: [{ key: 'a', label: 'البند' }],
      rows: [{ a: 'قيمة' }]
    })
    // LRE = \u202A قبل التاريخ و PDF = \u202C بعده
    expect(buf.toString('utf8')).toContain('\u202A2026-12-01\u202C')
  })
})
