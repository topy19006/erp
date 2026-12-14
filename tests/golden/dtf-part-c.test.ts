import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { executeInventoryOperation } from '@main/modules/inventory/service'
import {
  calculateDtfCommercialPrice,
  convertQuotationToDtfOrder,
  createDtfQuotation,
  getDtfQuotationDetail,
  saveCustomerPricingOverride
} from '@main/modules/dtf/pricing'
import { getDtfReportData } from '@main/modules/dtf/reports'
import { createDtfOrderV2, issueDtfMaterial, transitionDtfOrderStatus } from '@main/modules/dtf/orders'
import { createDtfSheetFromOrders, recordDtfSheetLog } from '@main/modules/dtf/shopfloor'
import { renderDtfQuotationHtml } from '@main/services/dtfReportsExport'

function setupDtfPartCDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('operator', 'عامل', 0)`)
    .run()
  ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('admin_dtfc', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-DTFC', 'عميل تسعير DTF', '01000000012', 0, ?)`
    )
    .run(nowIso)
  ctx.sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
       VALUES ('BLK-C', 'تيشيرت أمانة', 'قطعة', 'blanks', 0, 0, 10000, 800000, ?)`
    )
    .run(nowIso)
  ctx.sqlite
    .prepare(
      `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int, created_at)
       VALUES ('EMP-DTFC', 'مشغل', 'dtf', 'monthly', 50000000, ?)`
    )
    .run(nowIso)

  return { ctx, userId: 1 }
}

describe('DTF Part C — Commercial Pricing, Quotations, and Reconciled Reports', () => {
  it('performs price-break lookup, customer overrides, minimum order charge, below-cost warning, and role redaction', () => {
    const { ctx, userId } = setupDtfPartCDb()

    // Small order triggers minimum order charge (150 EGP)
    const minRes = calculateDtfCommercialPrice(ctx.sqlite, 'admin', {
      pricingMode: 'by_meter',
      qualityMode: 'normal',
      rollWidthCm: 60,
      isRush: false,
      isSpecialFilm: false,
      includeSetupFee: false,
      designs: [{ designName: 'Small', widthCm: 10, heightCm: 10, qty: 1 }]
    })
    expect(minRes.minChargeApplied).toBe(true)
    expect(minRes.subtotalInt).toBe(1500000)

    // Large meter break gets lower unit tier (150 EGP/m for 20+m vs 220 EGP/m for 1-4m)
    const bigBreak = calculateDtfCommercialPrice(ctx.sqlite, 'admin', {
      pricingMode: 'by_meter',
      qualityMode: 'normal',
      rollWidthCm: 60,
      isRush: false,
      isSpecialFilm: false,
      includeSetupFee: false,
      designs: [{ designName: 'Large', widthCm: 50, heightCm: 100, qty: 22 }]
    })
    expect(bigBreak.matchedTierName).toContain('20+')

    // Customer override 10% discount
    saveCustomerPricingOverride(ctx.sqlite, userId, { customerId: 1, discountPct: 10 })
    const withDisc = calculateDtfCommercialPrice(ctx.sqlite, 'admin', {
      customerId: 1,
      pricingMode: 'by_meter',
      qualityMode: 'normal',
      rollWidthCm: 60,
      isRush: false,
      isSpecialFilm: false,
      includeSetupFee: false,
      designs: [{ designName: 'Large', widthCm: 50, heightCm: 100, qty: 22 }]
    })
    expect(withDisc.subtotalInt).toBeLessThan(bigBreak.subtotalInt)

    // Below-cost warning when manualTotalPrice = 10 EGP
    const belowCost = calculateDtfCommercialPrice(ctx.sqlite, 'admin', {
      pricingMode: 'by_transfer_band',
      qualityMode: 'normal',
      rollWidthCm: 60,
      isRush: false,
      isSpecialFilm: false,
      includeSetupFee: false,
      manualTotalPrice: 10,
      designs: [{ designName: 'Med', widthCm: 20, heightCm: 20, qty: 10 }]
    })
    expect(belowCost.belowCostWarning).toBe(true)

    // Operator role cannot see cost/suggestedPrice/margin
    const redacted = calculateDtfCommercialPrice(ctx.sqlite, 'operator', {
      pricingMode: 'by_transfer_band',
      qualityMode: 'normal',
      rollWidthCm: 60,
      isRush: false,
      isSpecialFilm: false,
      includeSetupFee: false,
      designs: [{ designName: 'Med', widthCm: 20, heightCm: 20, qty: 10 }]
    })
    expect(redacted.estimatedCostInt).toBeNull()
    expect(redacted.suggestedPriceInt).toBeNull()
    expect(redacted.marginPct).toBeNull()
  })

  it('freezes quotation cost snapshot immutably, exports Arabic PDF without cost/margin, and converts to DTF order', () => {
    const { ctx, userId } = setupDtfPartCDb()

    const quote = createDtfQuotation(ctx.sqlite, userId, 'admin', {
      customerId: 1,
      quoteDate: '2026-12-01',
      validUntil: '2026-12-15',
      notes: '',
      lines: [
        {
          description: 'طباعة شعارات 20×25',
          pricingRequest: {
            pricingMode: 'by_transfer_band',
            qualityMode: 'normal',
            rollWidthCm: 60,
            isRush: false,
            isSpecialFilm: false,
            includeSetupFee: true,
            designs: [{ designName: 'Logo', widthCm: 20, heightCm: 25, qty: 20 }]
          }
        }
      ]
    })
    expect(quote.quoteNumber).toBe('QT-DTF-2026-0001')
    const frozenBefore = quote.lines[0]!.frozenCostSnapshotJson

    // Mutate film cost in master table -> frozen quotation snapshot remains unchanged
    ctx.sqlite.prepare(`UPDATE dtf_consumables SET fallback_unit_cost_int = 9990000 WHERE kind = 'film'`).run()
    const quoteAfter = getDtfQuotationDetail(ctx.sqlite, 'admin', quote.id)
    expect(quoteAfter.lines[0]!.frozenCostSnapshotJson).toBe(frozenBefore)

    // Quotation HTML has zero cost/margin fields
    const html = renderDtfQuotationHtml(ctx.sqlite, quote.id)
    expect(html).toContain(quote.quoteNumber)
    expect(html).not.toContain('estimatedCostInt')

    // Convert to DTF order
    const ord = convertQuotationToDtfOrder(ctx.sqlite, userId, 'admin', quote.id)
    expect(ord.orderNumber).toBe('DTF-2026-0001')
  })

  it('reconciles packing efficiency, customer garment custody, spoiled meters, and internal vs external revenue', () => {
    const { ctx, userId } = setupDtfPartCDb()

    executeInventoryOperation(ctx.sqlite, userId, 'admin', {
      operation: 'customer_receipt',
      itemId: 1,
      locationCode: 'DTF',
      ownerType: 'customer',
      ownerCustomerId: 1,
      qty: 100,
      unitCost: 0,
      deliveryNoteNo: 'DN-C1',
      reason: 'Customer garments',
      colorLot: '',
      paymentMethod: 'credit'
    })

    const ord = createDtfOrderV2(ctx.sqlite, userId, 'admin', {
      serviceType: 'pressing',
      sourceType: 'internal_sewing',
      sewingOrderId: 1,
      customerId: 1,
      jobName: 'كبس وتجهيز',
      qualityMode: 'normal',
      whiteInkMode: true,
      priority: 'normal',
      shiftName: 'صباحي',
      supervisorName: '',
      startDate: '2026-12-01',
      dueDate: '2026-12-05',
      isRush: false,
      isSpecialFilm: false,
      sellingPriceTotal: 2000,
      approveImmediately: true,
      designs: [
        {
          designName: 'Logo',
          imagePath: '',
          widthCm: 20,
          heightCm: 20,
          qty: 30,
          allowRotation: true,
          customerApproved: true,
          notes: ''
        }
      ],
      garments: [
        {
          garmentType: 'تيشيرت',
          fabricType: 'cotton',
          size: 'M',
          garmentColor: 'أبيض',
          qty: 30,
          blanksSource: 'customer',
          blankItemId: 1
        }
      ]
    })

    issueDtfMaterial(ctx.sqlite, userId, 'admin', {
      orderId: ord.id,
      garmentId: ord.garments[0]!.id,
      itemId: 1,
      ownerType: 'customer',
      qty: 30
    })

    const sheet = createDtfSheetFromOrders(ctx.sqlite, userId, {
      orderIds: [ord.id],
      qualityMode: 'normal'
    })

    recordDtfSheetLog(ctx.sqlite, userId, {
      sheetId: sheet.id,
      workDate: '2026-12-02',
      employeeId: 1,
      startTime: '08:00',
      endTime: '09:00',
      metersPrinted: 2.5,
      metersSpoiled: 0.2,
      spoilReason: 'انسداد نوزل',
      cmykInkMl: 20,
      whiteInkMl: 30,
      powderOutG: 50,
      powderReturnedG: 10,
      curingMinutes: 30,
      pressedGoodQty: 28,
      pressedDefectQty: 2,
      spoiledOwnGarments: 0,
      spoiledCustGarments: 2
    })

    transitionDtfOrderStatus(ctx.sqlite, userId, 'admin', { orderId: ord.id, nextStatus: 'in_progress' })
    transitionDtfOrderStatus(ctx.sqlite, userId, 'admin', { orderId: ord.id, nextStatus: 'completed' })

    // Reconcile packing efficiency report vs sheet
    const effRep = getDtfReportData(ctx.sqlite, 'admin', 'packing_efficiency')
    expect(effRep.rows.length).toBe(1)
    expect(effRep.rows[0]!.sheetNumber).toBe(sheet.sheetNumber)

    // Reconcile customer garment custody (100 received - 30 issued = 70 remaining)
    const custRep = getDtfReportData(ctx.sqlite, 'admin', 'customer_garment_reconciliation')
    expect(custRep.rows[0]!.received).toBe(100)
    expect(custRep.rows[0]!.issued).toBe(30)
    expect(custRep.rows[0]!.remaining).toBe(70)

    // Spoiled by reason
    const spoilRep = getDtfReportData(ctx.sqlite, 'admin', 'spoiled_by_reason')
    expect(spoilRep.rows[0]!.reason).toBe('انسداد نوزل')
    expect(spoilRep.rows[0]!.spoiledM).toBe(0.2)

    // Internal vs external revenue with 4900 elimination
    const revRep = getDtfReportData(ctx.sqlite, 'admin', 'internal_vs_external_revenue')
    expect(revRep.rows[0]!.grossRevenue).toBe(2000)
    expect(Number(revRep.rows[0]!.elimination)).toBeGreaterThan(0)
  })
})
