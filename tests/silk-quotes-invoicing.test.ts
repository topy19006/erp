import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { STARTUP_MIGRATIONS } from '@main/db/migrations'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { toMoneyInt } from '@shared/money'
import {
  convertSilkQuotationToOrder,
  createSilkQuotation,
  listSilkQuotations,
  setSilkQuotationStatus
} from '@main/modules/silkscreen/quotes'
import {
  getSilkOrderSettlementSummary,
  issueSilkOrderInvoice,
  recordSilkOrderPayment
} from '@main/modules/silkscreen/postings'
import { getQuoteConversionStats } from '@main/modules/costing/quoteValidity'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const tx = ctx.sqlite.transaction(() => {
    for (const m of STARTUP_MIGRATIONS) {
      if (m.sql) ctx.sqlite.exec(m.sql)
      if (m.apply) m.apply(ctx.sqlite)
    }
  })
  tx()
  ensureDefaultChartOfAccounts(ctx.sqlite)

  const nowIso = new Date().toISOString()
  const c = ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-SQ', 'عميل العروض', '01000000999', 0, ?)`
    )
    .run(nowIso)
  const customerId = Number(c.lastInsertRowid)

  // الطرف الموحّد للعميل (الحد الائتماني بيتخزن عليه)
  ctx.sqlite
    .prepare(
      `INSERT INTO parties (party_role, code, name, phone, legacy_customer_id, credit_limit_int, created_at)
       VALUES ('customer', 'C-SQ', 'عميل العروض', '01000000999', ?, ?, ?)`
    )
    .run(customerId, toMoneyInt(500), nowIso)

  const cash = ctx.sqlite
    .prepare(
      `INSERT INTO acc_cash_boxes (code, name, account_code, balance_int, is_active)
       VALUES ('CASH-SQ', 'خزينة العروض', '1100', 0, 1)`
    )
    .run()
  const cashBoxId = Number(cash.lastInsertRowid)

  return { ctx, customerId, cashBoxId, nowIso }
}

function makeSilkOrder(
  ctx: ReturnType<typeof setup>['ctx'],
  customerId: number,
  sellingEgp: number,
  status: string,
  nowIso: string
): number {
  const po = ctx.sqlite
    .prepare(
      `INSERT INTO production_orders
         (order_number, customer_id, department, status, start_date, due_date, qty,
          estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
       VALUES ('SS-Q-0001', ?, 'silk_screen', ?, '2026-12-01', '2026-12-15', 100, 0, 0, ?, 0, 0, ?)`
    )
    .run(customerId, status, toMoneyInt(sellingEgp), nowIso)
  const orderId = Number(po.lastInsertRowid)
  ctx.sqlite
    .prepare(
      `INSERT INTO silkscreen_order_details (production_order_id, design_name, color_count, source_type)
       VALUES (?, 'شعار', 1, 'external')`
    )
    .run(orderId)
  return orderId
}

const payload = {
  sourceType: 'external' as const,
  customerId: 0,
  productName: 'تيشيرت',
  designName: 'شعار',
  positionsText: 'صدر',
  pressType: 'manual_carousel' as const,
  fabricType: 'cotton',
  priority: 'normal' as const,
  startDate: '2026-12-01',
  dueDate: '2026-12-20',
  designImagePath: '',
  designVersion: 'v1',
  customerApproved: true,
  isRush: false,
  sellingPricePerPiece: 10,
  approveImmediately: false,
  matrix: [{ size: 'M', garmentColor: 'أبيض', qty: 100, blanksSource: 'customer' as const }],
  colors: [
    {
      colorName: 'أزرق',
      isUnderbase: false,
      meshCount: 55,
      areaCm2: 300,
      coveragePct: 40,
      screenMode: 'new' as const
    }
  ]
}

describe('عروض أسعار السلك سكرين (حل 12)', () => {
  it('رقم متسلسل وصلاحية من الإعدادات وسعر وإجمالي محسوب', () => {
    const { ctx, customerId } = setup()
    const quote = createSilkQuotation(ctx.sqlite, 1, {
      customerId,
      quoteDate: '2026-12-01',
      designName: 'شعار',
      productName: 'تيشيرت',
      colorCount: 1,
      qty: 100,
      unitPriceEgp: 10,
      orderPayload: { ...payload, customerId }
    })
    expect(quote.quoteNumber).toMatch(/^QT-SILK-2026-0001$/)
    expect(quote.validUntil).toBe('2026-12-15')
    expect(quote.subtotalInt).toBe(toMoneyInt(1000))
    expect(quote.status).toBe('draft')
    expect(quote.convertible).toBe(true)

    const second = createSilkQuotation(ctx.sqlite, 1, {
      customerId,
      quoteDate: '2026-12-02',
      designName: 'شعار ٢',
      qty: 50,
      unitPriceEgp: 12
    })
    expect(second.quoteNumber).toMatch(/^QT-SILK-2026-0002$/)
    expect(second.convertible).toBe(false)
    expect(listSilkQuotations(ctx.sqlite)).toHaveLength(2)
    ctx.sqlite.close()
  })

  it('الحالة بتتغير والرفض بيلزمه سبب', () => {
    const { ctx, customerId } = setup()
    const quote = createSilkQuotation(ctx.sqlite, 1, {
      customerId,
      quoteDate: '2026-12-01',
      designName: 'شعار',
      qty: 10,
      unitPriceEgp: 5
    })
    expect(() =>
      setSilkQuotationStatus(ctx.sqlite, 1, { quotationId: quote.id, status: 'rejected' })
    ).toThrow()
    const rejected = setSilkQuotationStatus(ctx.sqlite, 1, {
      quotationId: quote.id,
      status: 'rejected',
      reason: 'السعر عالي'
    })
    expect(rejected.status).toBe('rejected')
    expect(() =>
      convertSilkQuotationToOrder(ctx.sqlite, 1, 'admin', quote.id, '2026-12-05')
    ).toThrow()
    ctx.sqlite.close()
  })

  it('العرض المنتهي مايتحولش لأمر قبل إعادة التسعير', () => {
    const { ctx, customerId } = setup()
    const quote = createSilkQuotation(ctx.sqlite, 1, {
      customerId,
      quoteDate: '2026-12-01',
      designName: 'شعار',
      qty: 100,
      unitPriceEgp: 10,
      orderPayload: { ...payload, customerId }
    })
    expect(() =>
      convertSilkQuotationToOrder(ctx.sqlite, 1, 'admin', quote.id, '2027-01-10')
    ).toThrow(/QT-SILK-2026-0001/)
    ctx.sqlite.close()
  })

  it('العرض الناقص بيانات الأمر مايتحولش', () => {
    const { ctx, customerId } = setup()
    const quote = createSilkQuotation(ctx.sqlite, 1, {
      customerId,
      quoteDate: '2026-12-01',
      designName: 'شعار',
      qty: 100,
      unitPriceEgp: 10
    })
    expect(() =>
      convertSilkQuotationToOrder(ctx.sqlite, 1, 'admin', quote.id, '2026-12-05')
    ).toThrow(/ناقص بيانات/)
    ctx.sqlite.close()
  })

  it('إحصائية التحويل بتحسب المحوّل والمرفوض والمعلّق', () => {
    const { ctx, customerId } = setup()
    const a = createSilkQuotation(ctx.sqlite, 1, {
      customerId,
      quoteDate: '2026-12-01',
      designName: 'أ',
      qty: 10,
      unitPriceEgp: 10
    })
    createSilkQuotation(ctx.sqlite, 1, {
      customerId,
      quoteDate: '2026-12-02',
      designName: 'ب',
      qty: 20,
      unitPriceEgp: 10
    })
    setSilkQuotationStatus(ctx.sqlite, 1, { quotationId: a.id, status: 'rejected', reason: 'مش مناسب' })
    ctx.sqlite
      .prepare(`UPDATE silk_quotations SET status = 'converted', converted_order_id = 99 WHERE quote_number = 'QT-SILK-2026-0002'`)
      .run()

    const stats = getQuoteConversionStats(ctx.sqlite, {
      from: '2026-12-01',
      to: '2026-12-31',
      today: '2026-12-20'
    })
    const silk = stats.rows.find((row) => row.source === 'silk')
    expect(silk).toBeDefined()
    expect(silk!.total).toBe(2)
    expect(silk!.converted).toBe(1)
    expect(silk!.rejected).toBe(1)
    expect(silk!.conversionPct).toBe(100)
    expect(stats.awaitingReply).toHaveLength(0)
    ctx.sqlite.close()
  })
})

describe('فاتورة أمر السلك والتحصيل (حل 11)', () => {
  it('إصدار الفاتورة بيرحّل مدين عملاء ودائن إيراد ويزود رصيد العميل', () => {
    const { ctx, customerId, nowIso } = setup()
    const orderId = makeSilkOrder(ctx, customerId, 1000, 'completed', nowIso)

    const summaryBefore = getSilkOrderSettlementSummary(ctx.sqlite, orderId)
    expect(summaryBefore.needsInvoice).toBe(true)

    const invoice = issueSilkOrderInvoice(ctx.sqlite, 1, { productionOrderId: orderId })
    expect(invoice.invoiceNumber).toMatch(/^INV-/)
    expect(invoice.totalAmountInt).toBeGreaterThanOrEqual(toMoneyInt(1000))

    const balance = ctx.sqlite.prepare(`SELECT balance_int AS b FROM customers WHERE id = ?`).get(customerId) as { b: number }
    expect(balance.b).toBe(invoice.totalAmountInt)

    const summary = getSilkOrderSettlementSummary(ctx.sqlite, orderId)
    expect(summary.invoice?.invoiceNumber).toBe(invoice.invoiceNumber)
    expect(summary.needsInvoice).toBe(false)

    // إعادة الإصدار بترجع نفس الفاتورة مش فاتورة تانية
    const again = issueSilkOrderInvoice(ctx.sqlite, 1, { productionOrderId: orderId })
    expect(again.id).toBe(invoice.id)
    ctx.sqlite.close()
  })

  it('التحصيل بيقفل حساب العملاء مش الإيراد، والفاتورة بتتسدد', () => {
    const { ctx, customerId, cashBoxId, nowIso } = setup()
    const orderId = makeSilkOrder(ctx, customerId, 1000, 'completed', nowIso)

    const summary = recordSilkOrderPayment(ctx.sqlite, 1, 'admin', {
      productionOrderId: orderId,
      cashBoxId,
      amountEgp: 500,
      paymentMethod: 'cash',
      paymentDate: '2026-12-10'
    })
    expect(summary.invoice).not.toBeNull()
    expect(summary.invoice!.paidAmountInt).toBe(toMoneyInt(500))
    expect(summary.totalPaidInt).toBe(toMoneyInt(500))

    const balance = ctx.sqlite.prepare(`SELECT balance_int AS b FROM customers WHERE id = ?`).get(customerId) as { b: number }
    expect(balance.b).toBe(summary.invoice!.totalAmountInt - toMoneyInt(500))

    const payments = ctx.sqlite
      .prepare(`SELECT COUNT(*) AS cnt FROM invoice_payments WHERE invoice_id = ?`)
      .get(summary.invoice!.id) as { cnt: number }
    expect(payments.cnt).toBe(1)
    ctx.sqlite.close()
  })

  it('الأمر الداخلي للخياطة مالوش فاتورة بيع', () => {
    const { ctx, customerId, nowIso } = setup()
    const orderId = makeSilkOrder(ctx, customerId, 1000, 'completed', nowIso)
    ctx.sqlite
      .prepare(`UPDATE silkscreen_order_details SET source_type = 'internal_sewing' WHERE production_order_id = ?`)
      .run(orderId)
    expect(() => issueSilkOrderInvoice(ctx.sqlite, 1, { productionOrderId: orderId })).toThrow()
    ctx.sqlite.close()
  })
})
