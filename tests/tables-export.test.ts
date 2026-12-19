import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { buildTableSheet } from '@main/services/tablesExport'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  return ctx
}

describe('تصدير الجداول لـExcel', () => {
  it('الفواتير: أعمدة عربية وصفوف من الداتابيز', () => {
    const { sqlite } = setup()
    const sheet = buildTableSheet(sqlite, 'invoices')
    expect(sheet.title).toBe('الفواتير')
    expect(sheet.columns.map((c) => c.header)).toContain('رقم الفاتورة')
    expect(sheet.columns.map((c) => c.header)).toContain('المتبقي')
    expect(sheet.rows.length).toBeGreaterThan(0)
    sqlite.close()
  })

  it('أوامر الإنتاج: القسم والحالة بالعربي', () => {
    const { sqlite } = setup()
    const sheet = buildTableSheet(sqlite, 'production_orders')
    expect(sheet.rows.length).toBeGreaterThan(0)
    const first = sheet.rows[0]!
    expect(String(first.department)).not.toBe('silk_screen')
    expect(typeof first.marginPct).toBe('number')
    sqlite.close()
  })

  it('الخامات والأسعار: كل بند له سعر وحدة رقمي', () => {
    const { sqlite } = setup()
    const sheet = buildTableSheet(sqlite, 'cost_materials')
    expect(sheet.rows.length).toBeGreaterThan(10)
    for (const row of sheet.rows) {
      expect(typeof row.unitPrice).toBe('number')
      expect(typeof row.nameAr).toBe('string')
    }
    sqlite.close()
  })

  it('العملاء: الكود والاسم والرصيد', () => {
    const { sqlite } = setup()
    const sheet = buildTableSheet(sqlite, 'customers')
    expect(sheet.rows.length).toBeGreaterThan(0)
    expect(sheet.columns.map((c) => c.header)).toEqual(['الكود', 'الاسم', 'الهاتف', 'الرصيد (ج)'])
    sqlite.close()
  })

  it('ورقة التكلفة: محتاجة رقم أمر وبترجع بنود التكلفة', () => {
    const { sqlite } = setup()
    expect(() => buildTableSheet(sqlite, 'cost_sheet')).toThrow()
    const order = sqlite
      .prepare(`SELECT id FROM production_orders ORDER BY id LIMIT 1`)
      .get() as { id: number }
    const sheet = buildTableSheet(sqlite, 'cost_sheet', order.id)
    expect(sheet.rows.some((r) => r.label === 'رقم الأمر')).toBe(true)
    sqlite.close()
  })
})
