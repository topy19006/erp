import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts, getTrialBalance } from '@main/modules/accounting/service'
import { executeInventoryOperation } from '@main/modules/inventory/service'
import {
  addSilkOrderNote,
  createSilkOrderV2,
  deleteSilkOrder,
  getSilkOrderDetailV2,
  getSilkOrderVariance,
  issueSilkMaterial,
  listSilkOrdersV2,
  transitionSilkOrderStatus
} from '@main/modules/silkscreen/orders'
import {
  applyCalibrationSuggestion,
  closeInkBatch,
  getSilkCalibrationSuggestions,
  getSilkShopFloorSnapshot,
  recordInkBatch,
  recordSilkStageLog
} from '@main/modules/silkscreen/shopfloor'

function setupPartBDb() {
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
       VALUES ('admin_ssb', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const userId = 1

  ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-SSB', 'عميل سلك سكرين', '01000000009', 0, ?)`
    )
    .run(nowIso)

  ctx.sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
       VALUES ('BLK-TSH', 'تيشيرت سادة', 'قطعة', 'blanks', 0, 0, 10000, 800000, ?)`
    )
    .run(nowIso)

  // Seed own and customer blanks in SILKSCREEN store
  executeInventoryOperation(ctx.sqlite, userId, 'admin', {
    operation: 'purchase_receipt',
    itemId: 1,
    locationCode: 'SILKSCREEN',
    ownerType: 'own',
    qty: 500,
    unitCost: 80,
    deliveryNoteNo: '',
    reason: 'Own blanks seed',
    colorLot: '',
    paymentMethod: 'credit'
  })
  executeInventoryOperation(ctx.sqlite, userId, 'admin', {
    operation: 'customer_receipt',
    itemId: 1,
    locationCode: 'SILKSCREEN',
    ownerType: 'customer',
    ownerCustomerId: 1,
    qty: 500,
    unitCost: 0,
    deliveryNoteNo: 'DN-SS',
    reason: 'Customer blanks seed',
    colorLot: '',
    paymentMethod: 'credit'
  })

  ctx.sqlite
    .prepare(
      `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int, created_at)
       VALUES ('EMP-SS1', 'فني طباعة', 'silk_screen', 'monthly', 50000000, ?)`
    )
    .run(nowIso)

  ctx.sqlite
    .prepare(`UPDATE app_settings SET value = 'false' WHERE key = 'silk_require_print_sheet_fields'`)
    .run()

  return { ctx, userId }
}

describe('Silk Screen Part B — Orders, State Machine, Shop Floor, Custody, Calibration, Variance, Postings, Roles', () => {
  it('enforces state machine, underbase-first sorting, approval lock, delete guard, and cancel material return', () => {
    const { ctx, userId } = setupPartBDb()

    const draft = createSilkOrderV2(ctx.sqlite, userId, 'admin', {
      sourceType: 'external',
      customerId: 1,
      productName: 'تيشيرت بولو',
      designName: 'شعار النادي',
      positionsText: 'صدر',
      pressType: 'manual_carousel',
      fabricType: 'cotton',
      priority: 'urgent',
      startDate: '2026-12-01',
      dueDate: '2026-12-10',
      designImagePath: '',
      designVersion: 'v1',
      customerApproved: true,
      isRush: true,
      sellingPricePerPiece: 35,
      approveImmediately: false,
      matrix: [
        { size: 'M', garmentColor: 'أسود', qty: 100, blanksSource: 'own', blankItemId: 1 },
        { size: 'L', garmentColor: 'أبيض', qty: 100, blanksSource: 'customer', blankItemId: 1 }
      ],
      colors: [
        {
          colorName: 'أحمر',
          isUnderbase: false,
          inkTypeId: 1,
          meshCount: 55,
          areaCm2: 300,
          coveragePct: 40,
          screenMode: 'new'
        },
        {
          colorName: 'أرضية بيضاء',
          isUnderbase: true,
          inkTypeId: 1,
          meshCount: 43,
          areaCm2: 300,
          coveragePct: 80,
          screenMode: 'new'
        }
      ]
    })

    expect(draft.orderNumber).toBe('SS-2026-0001')
    expect(draft.colors[0]!.isUnderbase).toBe(true)
    expect(draft.actualCostInt).toBeNull() // No actual data yet

    // Cannot jump from draft straight to in_progress
    expect(() =>
      transitionSilkOrderStatus(ctx.sqlite, userId, 'admin', {
        orderId: draft.id,
        nextStatus: 'in_progress'
      })
    ).toThrow()

    // Approve -> Issue -> Start -> Lock approval
    transitionSilkOrderStatus(ctx.sqlite, userId, 'admin', {
      orderId: draft.id,
      nextStatus: 'approved'
    })

    // Over-plan issue (>10% above 100 = >110) requires reason
    expect(() =>
      issueSilkMaterial(ctx.sqlite, userId, 'admin', {
        orderId: draft.id,
        matrixId: draft.matrix[0]!.id,
        itemId: 1,
        ownerType: 'own',
        qty: 120,
        reason: ''
      })
    ).toThrow(/الحد المسموح/)

    issueSilkMaterial(ctx.sqlite, userId, 'admin', {
      orderId: draft.id,
      matrixId: draft.matrix[0]!.id,
      itemId: 1,
      ownerType: 'own',
      qty: 100
    })

    // Delete blocked after material issue
    expect(() => deleteSilkOrder(ctx.sqlite, userId, draft.id)).toThrow(/لا يمكن حذف/)

    const started = transitionSilkOrderStatus(ctx.sqlite, userId, 'admin', {
      orderId: draft.id,
      nextStatus: 'in_progress'
    })
    expect(started.approvalLocked).toBe(true)

    // Note works after lock
    const note = addSilkOrderNote(ctx.sqlite, userId, draft.id, 'تعديل درجة الأحمر')
    expect(note.noteText).toContain('تعديل')

    // Cancel requires reason and returns issued material
    expect(() =>
      transitionSilkOrderStatus(ctx.sqlite, userId, 'admin', {
        orderId: draft.id,
        nextStatus: 'cancelled',
        reason: ''
      })
    ).toThrow(/سبب الإلغاء/)

    const cancelled = transitionSilkOrderStatus(ctx.sqlite, userId, 'admin', {
      orderId: draft.id,
      nextStatus: 'cancelled',
      reason: 'إلغاء من العميل'
    })
    expect(cancelled.status).toBe('cancelled')
  })

  it('maintains stage balance, shift warning, ink batches, calibration math + manager approval, variance, balanced postings, and role redaction', () => {
    const { ctx, userId } = setupPartBDb()

    const order = createSilkOrderV2(ctx.sqlite, userId, 'admin', {
      sourceType: 'internal_sewing',
      sewingOrderId: 1,
      customerId: 1,
      productName: 'تيشيرت داخلي',
      designName: 'طباعة خلفية',
      positionsText: 'ظهر',
      pressType: 'manual_carousel',
      fabricType: 'cotton',
      priority: 'normal',
      startDate: '2026-12-01',
      dueDate: '2026-12-05',
      designImagePath: '',
      designVersion: 'v1',
      customerApproved: true,
      isRush: false,
      sellingPricePerPiece: 20,
      approveImmediately: true,
      matrix: [
        { size: 'L', garmentColor: 'أزرق', qty: 100, blanksSource: 'customer', blankItemId: 1 }
      ],
      colors: [
        {
          colorName: 'أبيض',
          isUnderbase: false,
          inkTypeId: 1,
          meshCount: 55,
          areaCm2: 400,
          coveragePct: 50,
          screenMode: 'new'
        }
      ]
    })

    // Customer blanks issue creates 0 journal entries
    const jeBefore = (
      ctx.sqlite.prepare(`SELECT COUNT(*) AS cnt FROM journal_entries`).get() as { cnt: number }
    ).cnt
    issueSilkMaterial(ctx.sqlite, userId, 'admin', {
      orderId: order.id,
      matrixId: order.matrix[0]!.id,
      itemId: 1,
      ownerType: 'customer',
      qty: 100
    })
    const jeAfterCust = (
      ctx.sqlite.prepare(`SELECT COUNT(*) AS cnt FROM journal_entries`).get() as { cnt: number }
    ).cnt
    expect(jeAfterCust).toBe(jeBefore)

    // Ink batch + close
    const batch = recordInkBatch(ctx.sqlite, userId, {
      productionOrderId: order.id,
      inkTypeId: 1,
      mixDate: '2026-12-02',
      batchWeightG: 500,
      notes: ''
    })
    closeInkBatch(ctx.sqlite, userId, {
      batchId: batch.id,
      leftoverG: 100,
      leftoverAction: 'return_to_stock'
    })

    transitionSilkOrderStatus(ctx.sqlite, userId, 'admin', {
      orderId: order.id,
      nextStatus: 'in_progress'
    })

    // Stage log: 96 good, 4 defect, 500 minutes (> 480 shift -> warning), 200g net ink
    // Actual deposit = 200 / (100 * 400 * 0.50) = 200 / 20000 = 0.0100 g/cm2
    // حل 16: تسجيل أي عيوب بقى بيلزم سبب من القائمة
    const defectReason = ctx.sqlite
      .prepare(`SELECT id FROM silk_defect_reasons ORDER BY id LIMIT 1`)
      .get() as { id: number }
    const stageRes = recordSilkStageLog(ctx.sqlite, userId, {
      productionOrderId: order.id,
      workDate: '2026-12-02',
      shiftName: 'صباحي',
      employeeId: 1,
      goodQty: 96,
      defectQty: 4,
      defectReasonId: defectReason.id,
      setupMinutes: 20,
      printMinutes: 400,
      cureMinutes: 40,
      finishingMinutes: 40,
      orderColorId: order.colors[0]!.id,
      inkOutG: 300,
      inkReturnedG: 100,
      spoiledOwnQty: 0,
      spoiledCustomerQty: 4,
      defectReason: 'تلطيخ حبر'
    })
    expect(stageRes.shiftWarning).toContain('تجاوز ساعات الوردية')

    const snap = getSilkShopFloorSnapshot(ctx.sqlite, order.id)
    expect(snap.blanksIn).toBe(100)
    expect(snap.goodQty).toBe(96)
    expect(snap.defectQty).toBe(4)
    expect(snap.remainingQty).toBe(0)
    expect(snap.blanksIn).toBe(snap.goodQty + snap.defectQty + snap.remainingQty)

    // Complete -> internal_sewing posts 5100/4900 elimination
    transitionSilkOrderStatus(ctx.sqlite, userId, 'admin', {
      orderId: order.id,
      nextStatus: 'completed'
    })

    // Trial balance remains balanced (debits == credits)
    const tb = getTrialBalance(ctx.sqlite)
    const totDr = tb.reduce((acc, r) => acc + r.debitBalanceInt, 0)
    const totCr = tb.reduce((acc, r) => acc + r.creditBalanceInt, 0)
    expect(totDr).toBe(totCr)

    // Variance returns green/orange/red
    const variance = getSilkOrderVariance(ctx.sqlite, order.id)
    expect(variance.length).toBe(4)

    // Calibration math & manager-only approval
    const suggestions = getSilkCalibrationSuggestions(ctx.sqlite)
    expect(suggestions.length).toBeGreaterThan(0)
    const sug = suggestions[0]!
    expect(sug.suggestedDepositGPerCm2).toBe(0.01) // 200 / (100 * 400 * 0.5)
    expect(sug.suggestedDefectPct).toBe(4)
    expect(sug.suggestedPiecesPerHour).toBe(15) // 100 / 400 * 60

    expect(() =>
      applyCalibrationSuggestion(ctx.sqlite, userId, 'operator', sug)
    ).toThrow(/للمدير/)
    applyCalibrationSuggestion(ctx.sqlite, userId, 'manager', sug)

    // Role redaction in main process: operator sees null cost/margin
    const redactedList = listSilkOrdersV2(ctx.sqlite, 'operator')
    expect(redactedList[0]!.estimatedCostInt).toBeNull()
    expect(redactedList[0]!.actualCostInt).toBeNull()
    expect(redactedList[0]!.profitInt).toBeNull()

    const redactedDetail = getSilkOrderDetailV2(ctx.sqlite, 'operator', order.id)
    expect(redactedDetail.estimatedCostInt).toBeNull()
    expect(redactedDetail.actualCostInt).toBeNull()
    expect(redactedDetail.estimatedSnapshotJson).toBe('{}')
  })
})
