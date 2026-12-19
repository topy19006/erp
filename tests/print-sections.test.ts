import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import {
  DEFAULT_OVEN_CRITERIA,
  DEFAULT_SIZE_DROP,
  DOCUMENT_SECTIONS,
  getHiddenSections,
  getOvenCriteria,
  loadPrintSectionOptions,
  parseSizeDropSetting,
  renderOvenCriteriaHtml,
  renderSignaturesHtml,
  renderSizeDropTableHtml,
  saveHiddenSections
} from '@main/services/printSections'

describe('جدول سقوط الطباعة للمقاسات', () => {
  it('بيقرأ الإعداد ويرجع الافتراضي لو فاضي أو غلط', () => {
    expect(parseSizeDropSetting('S:6.5,M:7.5')).toEqual([
      ['S', '6.5'],
      ['M', '7.5']
    ])
    expect(parseSizeDropSetting('')).toEqual(DEFAULT_SIZE_DROP)
    expect(parseSizeDropSetting('كلام بدون أرقام')).toEqual(DEFAULT_SIZE_DROP)
  })

  it('بيطبع صف مقاسات كامل', () => {
    const html = renderSizeDropTableHtml(DEFAULT_SIZE_DROP)
    expect(html).toContain('سقوط الطباعة للمقاسات')
    for (const [size, drop] of DEFAULT_SIZE_DROP) {
      expect(html).toContain(size)
      expect(html).toContain(drop)
    }
  })
})

describe('معايير الفرن والاختبارات', () => {
  it('الافتراضي فيه فلاش وفرن نهائي وسرعة واختبارات', () => {
    const html = renderOvenCriteriaHtml(DEFAULT_OVEN_CRITERIA)
    expect(html).toContain('110–120')
    expect(html).toContain('160–165')
    expect(html).toContain('Cross-Hatch')
  })

  it('بيقرأ معايير مخصصة من الإعدادات', () => {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    seedDatabaseIfEmpty(ctx.sqlite)
    ctx.sqlite
      .prepare(`UPDATE app_settings SET value = ? WHERE key = 'oven_criteria_json'`)
      .run(JSON.stringify({ flashTempC: '120–130', finalTempC: '165–170' }))
    const c = getOvenCriteria(ctx.sqlite)
    expect(c.flashTempC).toBe('120–130')
    expect(c.finalTempC).toBe('165–170')
    expect(c.speed).toBe(DEFAULT_OVEN_CRITERIA.speed)
    ctx.sqlite.close()
  })
})

describe('التوقيعات الأربعة', () => {
  it('فيه أربع أدوار مسماة', () => {
    const html = renderSignaturesHtml()
    expect(html).toContain('مسؤول الشبلونات')
    expect(html).toContain('فني ميكس الألوان')
    expect(html).toContain('فني تشغيل السيلك')
    expect(html).toContain('مراقب الجودة والختم')
  })
})

describe('تخصيص إظهار/إخفاء أقسام المستند', () => {
  it('بيحفظ المخفي ويرجعه ويرفض أقسام غير معروفة', () => {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    seedDatabaseIfEmpty(ctx.sqlite)

    expect(getHiddenSections(ctx.sqlite, 'silk_workshop_card')).toEqual([])
    saveHiddenSections(ctx.sqlite, 'silk_workshop_card', ['oven', 'signatures', 'قسم وهمي'])
    expect(getHiddenSections(ctx.sqlite, 'silk_workshop_card')).toEqual(['oven', 'signatures'])

    // مستند تاني مش بيتأثر
    expect(getHiddenSections(ctx.sqlite, 'quotation')).toEqual([])
    ctx.sqlite.close()
  })

  it('خيارات الطباعة بتحمّل السقوط والفرن والمخفي', () => {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    seedDatabaseIfEmpty(ctx.sqlite)
    saveHiddenSections(ctx.sqlite, 'silk_workshop_card', ['size_drop'])
    const opts = loadPrintSectionOptions(ctx.sqlite, 'silk_workshop_card')
    expect(opts.hidden).toEqual(['size_drop'])
    expect(opts.sizeDrop.length).toBe(5)
    expect(opts.oven.finalTempC).toBe('160–165')
    expect(DOCUMENT_SECTIONS.silk_workshop_card.map((s) => s.key)).toContain('signatures')
    ctx.sqlite.close()
  })
})
