import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { STARTUP_MIGRATIONS } from '@main/db/migrations'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { toMoneyInt } from '@shared/money'
import { createSilkQuotation } from '@main/modules/silkscreen/quotes'
import {
  createSalesOrderFromQuotation,
  findSalesOrderForQuote,
  getSalesOrder,
  listSalesOrders,
  nextSalesOrderNumber,
  setSalesOrderStatus
} from '@main/modules/sales/orders'

/**
 * أمر البيع من عرض السعر: نفس السطور والأسعار، ومن غير أي أمر تشغيل.
 * الاختبارات بتشتغل على قاعدة كاملة (نفس ترتيب ترحيلات الإقلاع) عشان
 * جداول العروض تكون موجودة زي ما هي في البرنامج الحقيقي.
 */
function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  for (const migration of STARTUP_MIGRATIONS) {
    if (migration.sql) ctx.sqlite.exec(migration.sql)
    if (migration.apply) migration.apply(ctx.sqlite)
  }
  return ctx
}

function productionOrderCount(sqlite: ReturnType<typeof setup>['sqlite']): number {
  return (sqlite.prepare(`SELECT COUNT(*) AS cnt FROM production_orders`).get() as { cnt: number })
    .cnt
}

describe('عرض السعر ← أمر بيع', () => {
  it('بيع مباشر: بينسخ السطور والسعر والإجمالي، ومابيعملش أمر تشغيل', () => {
    const { sqlite } = setup()
    const before = productionOrderCount(sqlite)

    const quote = createSilkQuotation(sqlite, 1, {
      customerId: 1,
      quoteDate: '2026-12-20',
      validUntil: '2026-12-30',
      designName: 'شعار المطعم',
      productName: 'تيشيرت قطن',
      colorCount: 2,
      qty: 200,
      unitPriceEgp: 45,
      notes: 'تسليم المستودع'
    })

    const order = createSalesOrderFromQuotation(sqlite, 1, {
      quoteKind: 'silk',
      quotationId: quote.id,
      today: '2026-12-20'
    })

    expect(order.orderNumber).toBe('SO-2026-0001')
    expect(order.status).toBe('draft')
    expect(order.customerId).toBe(1)
    expect(order.sourceQuoteNumber).toBe(quote.quoteNumber)
    expect(order.lines).toHaveLength(1)
    expect(order.lines[0]?.qty).toBe(200)
    expect(order.lines[0]?.unitPriceInt).toBe(toMoneyInt(45))
    expect(order.lines[0]?.description).toContain('تيشيرت قطن')
    expect(order.subtotalInt).toBe(toMoneyInt(45 * 200))
    expect(order.totalInt).toBe(quote.totalInt)
    expect(order.notes).toBe('تسليم المستودع')

    // الفرق الجوهري: أمر البيع مابيدخلش الورشة
    expect(productionOrderCount(sqlite)).toBe(before)
    expect(findSalesOrderForQuote(sqlite, 'silk', quote.id)?.orderNumber).toBe(order.orderNumber)
    expect(listSalesOrders(sqlite)).toHaveLength(1)
  })

  it('نفس العرض مايتحولش لأمر بيع مرتين، والترقيم بيكمل', () => {
    const { sqlite } = setup()
    const quote = createSilkQuotation(sqlite, 1, {
      customerId: 1,
      quoteDate: '2026-12-20',
      validUntil: '2026-12-30',
      designName: 'تصميم أول',
      qty: 50,
      unitPriceEgp: 20
    })
    const first = createSalesOrderFromQuotation(sqlite, 1, {
      quoteKind: 'silk',
      quotationId: quote.id,
      today: '2026-12-20'
    })
    expect(first.orderNumber).toBe('SO-2026-0001')
    expect(() =>
      createSalesOrderFromQuotation(sqlite, 1, {
        quoteKind: 'silk',
        quotationId: quote.id,
        today: '2026-12-20'
      })
    ).toThrow(/قبل كده/)

    const second = createSilkQuotation(sqlite, 1, {
      customerId: 1,
      quoteDate: '2026-12-20',
      validUntil: '2026-12-30',
      designName: 'تصميم تاني',
      qty: 10,
      unitPriceEgp: 30
    })
    const order2 = createSalesOrderFromQuotation(sqlite, 1, {
      quoteKind: 'silk',
      quotationId: second.id,
      today: '2026-12-20'
    })
    expect(order2.orderNumber).toBe('SO-2026-0002')
    expect(nextSalesOrderNumber(sqlite, '2026-12-20')).toBe('SO-2026-0003')
  })

  it('عرض مرفوض أو منتهي مايتحولش لأمر بيع', () => {
    const { sqlite } = setup()
    const rejected = createSilkQuotation(sqlite, 1, {
      customerId: 1,
      quoteDate: '2026-12-20',
      validUntil: '2026-12-30',
      designName: 'مرفوض',
      qty: 10,
      unitPriceEgp: 10
    })
    sqlite.prepare(`UPDATE silk_quotations SET status = 'rejected' WHERE id = ?`).run(rejected.id)
    expect(() =>
      createSalesOrderFromQuotation(sqlite, 1, {
        quoteKind: 'silk',
        quotationId: rejected.id,
        today: '2026-12-20'
      })
    ).toThrow(/مرفوض/)

    const expired = createSilkQuotation(sqlite, 1, {
      customerId: 1,
      quoteDate: '2026-11-01',
      validUntil: '2026-11-10',
      designName: 'منتهي',
      qty: 10,
      unitPriceEgp: 10
    })
    expect(() =>
      createSalesOrderFromQuotation(sqlite, 1, {
        quoteKind: 'silk',
        quotationId: expired.id,
        today: '2026-12-20'
      })
    ).toThrow(/منتهي/)
  })

  it('عرض DTF: سطور متعددة بتتنقل زي ما هي والخصم بيتنسخ', () => {
    const { sqlite } = setup()
    const now = '2026-12-20T10:00:00.000Z'
    sqlite
      .prepare(
        `INSERT INTO dtf_quotations
         (quote_number, customer_id, quote_date, valid_until, status, subtotal_int, vat_int, total_int, notes, created_at)
         VALUES ('QT-DTF-2026-0001', 1, '2026-12-20', '2026-12-30', 'accepted', ?, 0, ?, '', ?)`
      )
      .run(toMoneyInt(300), toMoneyInt(300), now)
    const quoteId = Number(
      (
        sqlite
          .prepare(`SELECT id FROM dtf_quotations WHERE quote_number = 'QT-DTF-2026-0001'`)
          .get() as {
          id: number
        }
      ).id
    )
    const insLine = sqlite.prepare(
      `INSERT INTO dtf_quotation_lines
       (quotation_id, description, service_type, qty, unit_price_int, line_total_int, frozen_cost_snapshot_json, input_payload_json)
       VALUES (?, ?, 'film_only', ?, ?, ?, '{}', '{}')`
    )
    insLine.run(quoteId, 'طبعة A4', 100, toMoneyInt(2), toMoneyInt(200))
    insLine.run(quoteId, 'طبعة A3', 25, toMoneyInt(4), toMoneyInt(100))

    const order = createSalesOrderFromQuotation(sqlite, 1, {
      quoteKind: 'dtf',
      quotationId: quoteId,
      today: '2026-12-20',
      discountKind: 'amount',
      discountValueEgp: 20
    })

    expect(order.lines).toHaveLength(2)
    expect(order.lines.map((line) => line.description)).toEqual(['طبعة A4', 'طبعة A3'])
    expect(order.lines[0]?.qty).toBe(100)
    expect(order.lines[1]?.unitPriceInt).toBe(toMoneyInt(4))
    expect(order.subtotalInt).toBe(toMoneyInt(300))
    expect(order.discountAmountInt).toBe(toMoneyInt(20))
    expect(order.totalInt).toBe(toMoneyInt(300))
    expect(order.sourceQuoteKind).toBe('dtf')
  })

  it('عرض القص: بيتحول لأمر بيع بسطوره', () => {
    const { sqlite } = setup()
    const now = '2026-12-20T10:00:00.000Z'
    const machineId = (sqlite.prepare(`SELECT id FROM lc_machines LIMIT 1`).get() as { id: number })
      .id
    const materialId = (
      sqlite.prepare(`SELECT id FROM lc_materials LIMIT 1`).get() as { id: number }
    ).id
    sqlite
      .prepare(
        `INSERT INTO lc_quotations
         (quote_number, customer_id, status, subtotal_int, vat_amount_int, total_int, valid_until, notes, created_by, created_at)
         VALUES ('QT-LC-2026-0001', 1, 'accepted', ?, 0, ?, '2026-12-30', '', 1, ?)`
      )
      .run(toMoneyInt(150), toMoneyInt(150), now)
    const quoteId = Number(
      (
        sqlite
          .prepare(`SELECT id FROM lc_quotations WHERE quote_number = 'QT-LC-2026-0001'`)
          .get() as {
          id: number
        }
      ).id
    )
    sqlite
      .prepare(
        `INSERT INTO lc_quotation_lines
         (quotation_id, design_name, machine_id, material_id, operation, pricing_basis, width_mm, height_mm,
          qty, cut_length_mm, engrave_area_cm2, unit_price_int, line_total_int, frozen_cost_snapshot_json, frozen_estimated_cost_int)
         VALUES (?, 'قص فينيل', ?, ?, 'cut', 'per_piece', 100, 100, 30, 300, 0, ?, ?, '{}', 0)`
      )
      .run(quoteId, machineId, materialId, toMoneyInt(5), toMoneyInt(150))

    const order = createSalesOrderFromQuotation(sqlite, 1, {
      quoteKind: 'lc',
      quotationId: quoteId,
      today: '2026-12-20'
    })
    expect(order.lines).toHaveLength(1)
    expect(order.lines[0]?.qty).toBe(30)
    expect(order.totalInt).toBe(toMoneyInt(150))
  })

  it('حالات أمر البيع بتتحرك بالترتيب وبسبب إلغاء', () => {
    const { sqlite } = setup()
    const quote = createSilkQuotation(sqlite, 1, {
      customerId: 1,
      quoteDate: '2026-12-20',
      validUntil: '2026-12-30',
      designName: 'حالة',
      qty: 10,
      unitPriceEgp: 10
    })
    const order = createSalesOrderFromQuotation(sqlite, 1, {
      quoteKind: 'silk',
      quotationId: quote.id,
      today: '2026-12-20'
    })
    const confirmed = setSalesOrderStatus(sqlite, 1, {
      salesOrderId: order.id,
      status: 'confirmed'
    })
    expect(confirmed.status).toBe('confirmed')
    expect(() =>
      setSalesOrderStatus(sqlite, 1, { salesOrderId: order.id, status: 'cancelled' })
    ).toThrow(/سبب الإلغاء/)
    const cancelled = setSalesOrderStatus(sqlite, 1, {
      salesOrderId: order.id,
      status: 'cancelled',
      reason: 'العميل تراجع'
    })
    expect(cancelled.status).toBe('cancelled')
    expect(getSalesOrder(sqlite, order.id).cancelReason).toBe('العميل تراجع')
  })
})
