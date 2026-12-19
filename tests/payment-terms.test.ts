import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { formatMoney, toMoneyInt } from '@shared/money'
import {
  DEFAULT_QUALITY_CLAUSE,
  computePaymentTermLines,
  defaultQualityClause,
  getPaymentTerms,
  parsePaymentTermsSetting,
  savePaymentTerms
} from '@main/modules/production/paymentTerms'

describe('شروط الدفع المرحلية', () => {
  it('بيقرأ 30/40/30 من الإعدادات', () => {
    expect(parsePaymentTermsSetting('30/40/30')).toEqual({
      depositPctInt: 300000,
      midPctInt: 400000,
      finalPctInt: 300000
    })
  })

  it('أي صيغة غلط بترجع الافتراضي 30/40/30', () => {
    expect(parsePaymentTermsSetting('')).toEqual({
      depositPctInt: 300000,
      midPctInt: 400000,
      finalPctInt: 300000
    })
    expect(parsePaymentTermsSetting('50/50')).toEqual({
      depositPctInt: 300000,
      midPctInt: 400000,
      finalPctInt: 300000
    })
  })

  it('بيقسّم الإجمالي ويساوي بالظبط', () => {
    const lines = computePaymentTermLines(toMoneyInt(1000), {
      depositPctInt: 300000,
      midPctInt: 400000,
      finalPctInt: 300000
    })
    expect(lines.map((l) => formatMoney(l.amountInt))).toEqual(['300.00', '400.00', '300.00'])
    expect(lines.reduce((s, l) => s + l.amountInt, 0)).toBe(toMoneyInt(1000))
  })

  it('آخر مرحلة بتاخد الباقي في الكسور', () => {
    const lines = computePaymentTermLines(1000001, {
      depositPctInt: 333333,
      midPctInt: 333333,
      finalPctInt: 333334
    })
    expect(lines.reduce((s, l) => s + l.amountInt, 0)).toBe(1000001)
  })
})

describe('شرط فحص الجودة على الأمر', () => {
  function setup(): { sqlite: ReturnType<typeof openDatabase>['sqlite']; orderId: number } {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    seedDatabaseIfEmpty(ctx.sqlite)
    const nowIso = new Date().toISOString()
    const c = ctx.sqlite
      .prepare(
        `INSERT INTO customers (code, name, phone, balance_int, created_at) VALUES ('C-TERMS', 'عميل الشروط', '01000000888', 0, ?)`
      )
      .run(nowIso)
    const o = ctx.sqlite
      .prepare(
        `INSERT INTO production_orders (order_number, customer_id, department, status, start_date, due_date, qty,
           estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES ('PO-TERMS-1', ?, 'silk_screen', 'new', '2026-02-01', '2026-02-10', 100, ?, ?, ?, ?, ?, ?)`
      )
      .run(Number(c.lastInsertRowid), toMoneyInt(5000), toMoneyInt(5000), toMoneyInt(8000), toMoneyInt(3000), 375000, nowIso)
    return { sqlite: ctx.sqlite, orderId: Number(o.lastInsertRowid) }
  }

  it('بيقرأ الافتراضي 30/40/30 وشرط الجودة الافتراضي', () => {
    const { sqlite, orderId } = setup()
    const terms = getPaymentTerms(sqlite, orderId)
    expect(terms.depositPctInt).toBe(300000)
    expect(terms.midPctInt).toBe(400000)
    expect(terms.finalPctInt).toBe(300000)
    expect(terms.totalPctInt).toBe(1000000)
    expect(terms.qualityClause).toBe(DEFAULT_QUALITY_CLAUSE)
    expect(defaultQualityClause(sqlite)).toBe(DEFAULT_QUALITY_CLAUSE)
    sqlite.close()
  })

  it('بيحفظ شروطًا معدّلة ويرفض مجموع مش ١٠٠٪', () => {
    const { sqlite, orderId } = setup()
    const saved = savePaymentTerms(sqlite, orderId, {
      depositPctInt: 500000,
      midPctInt: 0,
      finalPctInt: 500000,
      qualityClause: 'التسليم بعد اجتياز فحص الجودة بنسبة عيوب أقل من ٢٪'
    })
    expect(saved.depositPctInt).toBe(500000)
    expect(saved.qualityClause).toContain('٢٪')

    expect(() =>
      savePaymentTerms(sqlite, orderId, { depositPctInt: 300000, midPctInt: 300000, finalPctInt: 300000 })
    ).toThrow(/١٠٠٪/)
    sqlite.close()
  })
})
