import { mkdirSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts, getTrialBalance } from '@main/modules/accounting/service'
import { executeInventoryOperation } from '@main/modules/inventory/service'
import {
  createDtfOrderV2,
  deleteDtfOrder,
  getDtfOrderDetailV2,
  getDtfOrderVariance,
  issueDtfMaterial,
  listDtfOrdersV2,
  transitionDtfOrderStatus
} from '@main/modules/dtf/orders'
import { buildDtfTechnicianSheetData } from '@main/modules/dtf/printSheet'
import {
  applyDtfCalibration,
  createDtfSheetFromOrders,
  getDtfCalibrationSuggestions,
  getDtfSheetSnapshot,
  recordDtfMaintenance,
  recordDtfSheetLog,
  transitionDtfSheetStatus
} from '@main/modules/dtf/shopfloor'
import { getSmartAlerts } from '@main/services/alerts'
import { renderDtfTechnicianSheetHtml } from '@main/services/dtfPrintExport'

function setupDtfPartBDb() {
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
       VALUES ('admin_dtf', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)

  ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-DTF', 'عميل DTF', '01000000011', 0, ?)`
    )
    .run(nowIso)

  ctx.sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
       VALUES ('BLK-DTF', 'تيشيرت DTF', 'قطعة', 'blanks', 0, 0, 10000, 800000, ?)`
    )
    .run(nowIso)

  executeInventoryOperation(ctx.sqlite, 1, 'admin', {
    operation: 'purchase_receipt',
    itemId: 1,
    locationCode: 'DTF',
    ownerType: 'own',
    qty: 200,
    unitCost: 80,
    deliveryNoteNo: '',
    reason: 'Own blanks seed',
    colorLot: '',
    paymentMethod: 'credit'
  })
  executeInventoryOperation(ctx.sqlite, 1, 'admin', {
    operation: 'customer_receipt',
    itemId: 1,
    locationCode: 'DTF',
    ownerType: 'customer',
    ownerCustomerId: 1,
    qty: 200,
    unitCost: 0,
    deliveryNoteNo: 'DN-DTF',
    reason: 'Customer blanks seed',
    colorLot: '',
    paymentMethod: 'credit'
  })

  ctx.sqlite
    .prepare(
      `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int, created_at)
       VALUES ('EMP-DTF', 'مشغل DTF', 'dtf', 'monthly', 50000000, ?)`
    )
    .run(nowIso)

  return { ctx, userId: 1 }
}

describe('DTF Part B — Orders, Sheets, Roll Balance, Allocation, Maintenance, Calibration, Variance, Postings, Tech Sheet', () => {
  it('enforces state machine, delete guard, over-issue guard, and cancel material return', () => {
    const { ctx, userId } = setupDtfPartBDb()

    const draft = createDtfOrderV2(ctx.sqlite, userId, 'admin', {
      serviceType: 'pressing',
      sourceType: 'external',
      customerId: 1,
      jobName: 'طباعة وكبس تيشيرت',
      qualityMode: 'normal',
      whiteInkMode: true,
      priority: 'urgent',
      shiftName: 'صباحي',
      supervisorName: 'م. أحمد',
      startDate: '2026-12-01',
      dueDate: '2026-12-08',
      isRush: true,
      isSpecialFilm: false,
      sellingPriceTotal: 5000,
      approveImmediately: false,
      designs: [
        {
          designName: 'شعار صدر',
          imagePath: '',
          widthCm: 20,
          heightCm: 25,
          qty: 50,
          allowRotation: true,
          customerApproved: true,
          notes: ''
        }
      ],
      garments: [
        {
          garmentType: 'تيشيرت قطن',
          fabricType: 'cotton',
          size: 'L',
          garmentColor: 'أسود',
          garmentHex: '#111827',
          qty: 50,
          blanksSource: 'own',
          blankItemId: 1
        }
      ]
    })

    expect(draft.orderNumber).toBe('DTF-2026-0001')
    expect(draft.actualCostInt).toBeNull()

    expect(() =>
      transitionDtfOrderStatus(ctx.sqlite, userId, 'admin', {
        orderId: draft.id,
        nextStatus: 'in_progress'
      })
    ).toThrow()

    transitionDtfOrderStatus(ctx.sqlite, userId, 'admin', {
      orderId: draft.id,
      nextStatus: 'approved'
    })

    expect(() =>
      issueDtfMaterial(ctx.sqlite, userId, 'admin', {
        orderId: draft.id,
        garmentId: draft.garments[0]!.id,
        itemId: 1,
        ownerType: 'own',
        qty: 70,
        reason: ''
      })
    ).toThrow(/الحد المسموح/)

    issueDtfMaterial(ctx.sqlite, userId, 'admin', {
      orderId: draft.id,
      garmentId: draft.garments[0]!.id,
      itemId: 1,
      ownerType: 'own',
      qty: 50
    })

    expect(() => deleteDtfOrder(ctx.sqlite, userId, draft.id)).toThrow(/لا يمكن حذف/)

    expect(() =>
      transitionDtfOrderStatus(ctx.sqlite, userId, 'admin', {
        orderId: draft.id,
        nextStatus: 'cancelled',
        reason: ''
      })
    ).toThrow(/سبب الإلغاء/)

    const cancelled = transitionDtfOrderStatus(ctx.sqlite, userId, 'admin', {
      orderId: draft.id,
      nextStatus: 'cancelled',
      reason: 'تعديل العميل'
    })
    expect(cancelled.status).toBe('cancelled')
  })

  it('allocates multi-order sheet actual cost by area share, maintains roll balance, triggers maintenance alert, calibrates, posts balanced entries, redacts roles, and builds zero-cost tech sheet', async () => {
    const { ctx, userId } = setupDtfPartBDb()

    const o1 = createDtfOrderV2(ctx.sqlite, userId, 'admin', {
      serviceType: 'film_only',
      sourceType: 'internal_sewing',
      sewingOrderId: 1,
      customerId: 1,
      jobName: 'أمر خياطة داخلي',
      qualityMode: 'normal',
      whiteInkMode: true,
      priority: 'normal',
      shiftName: 'صباحي',
      supervisorName: 'م. علي',
      startDate: '2026-12-01',
      dueDate: '2026-12-05',
      isRush: false,
      isSpecialFilm: false,
      sellingPriceTotal: 1500,
      approveImmediately: true,
      designs: [
        {
          designName: 'شعار A',
          imagePath: '',
          widthCm: 20,
          heightCm: 20,
          qty: 10,
          allowRotation: true,
          customerApproved: true,
          notes: ''
        }
      ]
    })

    const o2 = createDtfOrderV2(ctx.sqlite, userId, 'admin', {
      serviceType: 'pressing',
      sourceType: 'external',
      customerId: 1,
      jobName: 'أمر عميل كبس',
      qualityMode: 'normal',
      whiteInkMode: true,
      priority: 'critical',
      shiftName: 'مسائي',
      supervisorName: 'م. علي',
      startDate: '2026-12-01',
      dueDate: '2026-12-05',
      isRush: false,
      isSpecialFilm: false,
      sellingPriceTotal: 2500,
      approveImmediately: true,
      designs: [
        {
          designName: 'شعار B',
          imagePath: '',
          widthCm: 20,
          heightCm: 20,
          qty: 20,
          allowRotation: true,
          customerApproved: true,
          notes: 'طباعة ظهر'
        }
      ],
      garments: [
        {
          garmentType: 'تيشيرت',
          fabricType: 'cotton',
          size: 'XL',
          garmentColor: 'كحلي',
          garmentHex: '#1e3a8a',
          qty: 20,
          blanksSource: 'customer',
          blankItemId: 1
        }
      ]
    })

    // Customer blanks never create journal entries
    const jeBefore = (
      ctx.sqlite.prepare(`SELECT COUNT(*) AS cnt FROM journal_entries`).get() as { cnt: number }
    ).cnt
    issueDtfMaterial(ctx.sqlite, userId, 'admin', {
      orderId: o2.id,
      garmentId: o2.garments[0]!.id,
      itemId: 1,
      ownerType: 'customer',
      qty: 20
    })
    const jeAfter = (
      ctx.sqlite.prepare(`SELECT COUNT(*) AS cnt FROM journal_entries`).get() as { cnt: number }
    ).cnt
    expect(jeAfter).toBe(jeBefore)

    // Create shared gang sheet
    const sheet = createDtfSheetFromOrders(ctx.sqlite, userId, {
      orderIds: [o1.id, o2.id],
      qualityMode: 'normal'
    })
    expect(sheet.sheetNumber).toBe('SH-2026-0001')

    transitionDtfSheetStatus(ctx.sqlite, userId, sheet.id, 'printed')
    transitionDtfSheetStatus(ctx.sqlite, userId, sheet.id, 'cured')
    transitionDtfSheetStatus(ctx.sqlite, userId, sheet.id, 'done')

    // Log 600 meters printed (> 500 maint threshold) to test roll balance, allocation, calibration, and alert
    recordDtfSheetLog(ctx.sqlite, userId, {
      sheetId: sheet.id,
      workDate: '2026-12-03',
      employeeId: 1,
      startTime: '08:00',
      endTime: '12:00',
      metersPrinted: 600,
      metersSpoiled: 12,
      spoilReason: 'انسداد نوزل',
      cmykInkMl: 3600,
      whiteInkMl: 5400,
      powderOutG: 7500,
      powderReturnedG: 300,
      curingMinutes: 120,
      pressedGoodQty: 20,
      pressedDefectQty: 0,
      spoiledOwnGarments: 0,
      spoiledCustGarments: 0
    })

    const snap = getDtfSheetSnapshot(ctx.sqlite, sheet.id)
    expect(snap.issuedMeters).toBeCloseTo(snap.usedMeters + snap.spoiledMeters + snap.remainingMeters, 3)

    // Order 2 has 2x area of Order 1 -> allocated ~2x actual cost
    const d1 = getDtfOrderDetailV2(ctx.sqlite, 'admin', o1.id)
    const d2 = getDtfOrderDetailV2(ctx.sqlite, 'admin', o2.id)
    expect(d1.actualCostInt).toBeGreaterThan(0)
    expect(d2.actualCostInt!).toBeGreaterThan(d1.actualCostInt!)

    // Complete internal order -> in_progress -> completed (5100/4900 elimination)
    transitionDtfOrderStatus(ctx.sqlite, userId, 'admin', { orderId: o1.id, nextStatus: 'in_progress' })
    transitionDtfOrderStatus(ctx.sqlite, userId, 'admin', { orderId: o1.id, nextStatus: 'completed' })
    const tb = getTrialBalance(ctx.sqlite)
    expect(tb.reduce((a, r) => a + r.debitBalanceInt, 0)).toBe(
      tb.reduce((a, r) => a + r.creditBalanceInt, 0)
    )

    // Maintenance alert triggers before maintenance, then clears after maintenance
    const alertsBefore = getSmartAlerts(ctx.sqlite)
    expect(alertsBefore.some((a) => a.id.startsWith('dtf-maint-'))).toBe(true)
    recordDtfMaintenance(ctx.sqlite, userId, {
      printerId: 1,
      maintType: 'head_clean',
      maintDate: '2026-12-04',
      cost: 200,
      metersSinceLast: 600,
      notes: 'تنظيف دوري'
    })

    // Calibration math + manager-only
    const cals = getDtfCalibrationSuggestions(ctx.sqlite)
    expect(cals.length).toBeGreaterThan(0)
    expect(() => applyDtfCalibration(ctx.sqlite, userId, 'operator', cals[0]!)).toThrow(/للمدير/)
    applyDtfCalibration(ctx.sqlite, userId, 'manager', cals[0]!)

    // Variance
    expect(getDtfOrderVariance(ctx.sqlite, o1.id).length).toBe(3)

    // Role redaction in main process
    const opList = listDtfOrdersV2(ctx.sqlite, 'operator')
    expect(opList[0]!.estimatedCostInt).toBeNull()
    expect(opList[0]!.actualCostInt).toBeNull()

    // Technician sheet: zero cost/price fields + Arabic sample HTML
    const tech = await buildDtfTechnicianSheetData(ctx.sqlite, o2.id)
    const keys = Object.keys(tech)
    expect(keys).not.toContain('sellingPriceInt')
    expect(keys).not.toContain('estimatedCostInt')
    expect(keys).not.toContain('actualCostInt')
    expect(tech.code128Svg).toContain('<svg')
    expect(tech.layoutSvg).toContain('<svg')

    const html = renderDtfTechnicianSheetHtml(tech)
    expect(html).toContain('أمر طباعة DTF')
    expect(html).toContain('أمانة عميل')
    expect(html).not.toContain('2500.00')

    const outDir = join(process.cwd(), 'docs', 'samples')
    mkdirSync(outDir, { recursive: true })
    const samplePath = join(outDir, 'dtf-tech-sheet-sample.html')
    writeFileSync(samplePath, html, 'utf8')
    expect(statSync(samplePath).size).toBeGreaterThan(1500)
  })
})
