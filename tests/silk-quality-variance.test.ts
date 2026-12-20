import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { toMoneyInt, toQtyInt } from '@shared/money'
import { recordSilkQualityIssue } from '@main/modules/silkscreen/quality'
import { computeOrderVariance } from '@main/modules/production/variance'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const sqlite = ctx.sqlite
  const nowIso = new Date().toISOString()

  sqlite
    .prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, unit, min, max, is_example)
       VALUES ('allow_direct_issue_from_main', 'true', '', null, null, 0)`
    )
    .run()

  const customerId = (
    sqlite.prepare(`SELECT id FROM customers ORDER BY id ASC LIMIT 1`).get() as { id: number }
  ).id
  const adminId = (
    sqlite.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get() as { id: number }
  ).id

  const info = sqlite
    .prepare(
      `INSERT INTO production_orders
        (order_number, customer_id, department, status, start_date, due_date, qty,
         estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
       VALUES (?, ?, 'silk_screen', 'approved', '2026-12-19', '2026-12-25', ?, ?, 0, ?, 0, 0, ?)`
    )
    .run('PO-QUALITY-1', customerId, 100, toMoneyInt(1000), toMoneyInt(2000), nowIso)
  const orderId = Number(info.lastInsertRowid)

  const lineStmt = sqlite.prepare(
    `INSERT INTO order_cost_lines (production_order_id, category, description, estimated_int, actual_int)
     VALUES (?, ?, ?, ?, 0)`
  )
  lineStmt.run(orderId, 'materials', 'خامات', toMoneyInt(600))
  lineStmt.run(orderId, 'labor', 'عمالة', toMoneyInt(300))
  lineStmt.run(orderId, 'other', 'مصاريف', toMoneyInt(100))

  return { sqlite, orderId, adminId, customerId }
}

describe('تكلفة الجودة/إعادة التشغيل في تقرير الفعلي مقابل المقدّر', () => {
  it('بتطلع بند منفصل والقيم معروفة بالجنيه', () => {
    const { sqlite, orderId, adminId } = setup()

    recordSilkQualityIssue(sqlite, adminId, {
      productionOrderId: orderId,
      kind: 'rework',
      issueDate: '2026-12-20',
      reason: 'طبعة ناقصة',
      qty: 5,
      costInt: toMoneyInt(150),
      chargedTo: 'shop',
      note: ''
    })

    const variance = computeOrderVariance(sqlite, 'admin', orderId)
    const quality = variance.lines.find((l) => l.category === 'quality')
    expect(quality).toBeDefined()
    expect(quality!.estimatedInt).toBe(0)
    expect(quality!.actualInt).toBe(toMoneyInt(150))
    expect(quality!.varianceInt).toBe(toMoneyInt(150))

    // المواد والعمالة زي ما هي، و«بنود أخرى» مفيهاش أي حاجة من التكلفة دي
    expect(variance.lines.find((l) => l.category === 'materials')!.actualInt).toBe(0)
    expect(variance.lines.find((l) => l.category === 'labor')!.actualInt).toBe(0)
    expect(variance.lines.find((l) => l.category === 'other')!.actualInt).toBe(0)

    // سطر الإجمالي = مجموع البنود بالظبط (المقدّر 1000، الفعلي 150)
    expect(variance.actualInt).toBe(toMoneyInt(150))
    expect(variance.estimatedInt).toBe(toMoneyInt(1000))
    expect(variance.varianceInt).toBe(toMoneyInt(150) - toMoneyInt(1000))
    sqlite.close()
  })

  it('تكلفة العميل مبتدخلش تكلفة الأمر خالص', () => {
    const { sqlite, orderId, adminId } = setup()

    recordSilkQualityIssue(sqlite, adminId, {
      productionOrderId: orderId,
      kind: 'complaint',
      issueDate: '2026-12-20',
      reason: 'شكوى لون',
      qty: 3,
      costInt: toMoneyInt(80),
      chargedTo: 'customer',
      note: ''
    })

    const variance = computeOrderVariance(sqlite, 'admin', orderId)
    expect(variance.lines.some((l) => l.category === 'quality')).toBe(false)
    expect(variance.actualInt).toBe(0)
    sqlite.close()
  })

  it('مش بتلمس تكلفة المخزون ولا سعر الوحدة المطبوعة', () => {
    const { sqlite, orderId, adminId } = setup()
    const stockBefore = sqlite
      .prepare(
        `SELECT COALESCE(SUM(qty_int * (SELECT avg_cost_int FROM items i WHERE i.id = sb.item_id)), 0) AS valueInt
         FROM stock_balances sb`
      )
      .get() as { valueInt: number }
    const unitPriceBefore = (
      sqlite
        .prepare(`SELECT selling_price_int AS p, qty FROM production_orders WHERE id = ?`)
        .get(orderId) as { p: number; qty: number }
    )

    recordSilkQualityIssue(sqlite, adminId, {
      productionOrderId: orderId,
      kind: 'rework',
      issueDate: '2026-12-20',
      reason: 'إعادة طباعة',
      qty: 5,
      costInt: toMoneyInt(150),
      chargedTo: 'shop',
      note: ''
    })

    const stockAfter = sqlite
      .prepare(
        `SELECT COALESCE(SUM(qty_int * (SELECT avg_cost_int FROM items i WHERE i.id = sb.item_id)), 0) AS valueInt
         FROM stock_balances sb`
      )
      .get() as { valueInt: number }
    const unitPriceAfter = (
      sqlite
        .prepare(`SELECT selling_price_int AS p, qty FROM production_orders WHERE id = ?`)
        .get(orderId) as { p: number; qty: number }
    )

    expect(stockAfter.valueInt).toBe(stockBefore.valueInt)
    expect(unitPriceAfter.p).toBe(unitPriceBefore.p)
    expect(unitPriceAfter.qty).toBe(unitPriceBefore.qty)
    expect(toQtyInt(unitPriceAfter.qty)).toBe(toQtyInt(100))
    sqlite.close()
  })
})
