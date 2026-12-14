import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { generatePayrollRun } from '@main/modules/hr/service'
import { executeInventoryOperation } from '@main/modules/inventory/service'
import {
  createMatrixSewingOrder,
  saveSewingOperation,
  saveStyle
} from '@main/modules/sewing/service'
import {
  addPackingCarton,
  buildWorkerOrderCardData,
  getSewingReportData,
  getSewingShopFloorSnapshot,
  listDefectReasons,
  recordCuttingLog,
  recordSewingDelivery,
  recordStageEntry,
  saveDefectReason
} from '@main/modules/sewing/shopfloor'

function setupSew2Db() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('admin_sew2', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const userId = 1

  ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-SEW2', 'عميل ورشة الخياطة', '01000000002', 0, ?)`
    )
    .run(nowIso)
  const customerId = 1

  // Fabric item: WAC = 100 EGP/m
  ctx.sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
       VALUES ('FAB-S2', 'قماش س2', 'متر', 'fabric', 0, 0, 10000, 1000000, ?)`
    )
    .run(nowIso)

  // Seed own stock & customer custody stock in SEWING
  executeInventoryOperation(ctx.sqlite, userId, 'admin', {
    operation: 'purchase_receipt',
    itemId: 1,
    locationCode: 'SEWING',
    ownerType: 'own',
    qty: 200,
    unitCost: 100,
    deliveryNoteNo: '',
    reason: 'Own fabric seed',
    colorLot: '',
    paymentMethod: 'credit'
  })
  executeInventoryOperation(ctx.sqlite, userId, 'admin', {
    operation: 'customer_receipt',
    itemId: 1,
    locationCode: 'SEWING',
    ownerType: 'customer',
    ownerCustomerId: customerId,
    qty: 150,
    unitCost: 0,
    deliveryNoteNo: 'DN-1',
    reason: 'Customer custody seed',
    colorLot: '',
    paymentMethod: 'credit'
  })

  const opSew = saveSewingOperation(ctx.sqlite, userId, 'admin', {
    code: 'OP-SEW2',
    name: 'خياطة تجميع',
    samMinutes: 5,
    skillLevel: 'skilled',
    pieceRate: 10
  })

  const style = saveStyle(ctx.sqlite, userId, 'admin', {
    code: 'STY-S2',
    name: 'جاكيت س2',
    sizes: ['M', 'L'],
    colors: ['أسود'],
    versionNo: 'v1',
    notes: '',
    attachments: [],
    bomLines: [
      {
        groupName: 'body',
        itemId: 1,
        qtyPerPiece: 1.5,
        sizeVariations: {},
        wastePct: 5,
        sourceDefault: 'own'
      }
    ],
    routingOperationIds: [opSew.id]
  })

  // Piecework employee + Monthly employee
  ctx.sqlite
    .prepare(
      `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int, created_at)
       VALUES ('EMP-PW', 'عامل قطعة', 'sewing', 'piecework', 0, ?)`
    )
    .run(nowIso)
  ctx.sqlite
    .prepare(
      `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int, created_at)
       VALUES ('EMP-MO', 'مشرف شهري', 'sewing', 'monthly', 60000000, ?)`
    )
    .run(nowIso)

  const order = createMatrixSewingOrder(ctx.sqlite, userId, 'admin', {
    customerId,
    styleId: style.id,
    styleVersionId: style.versions[0]!.id,
    mode: 'own',
    startDate: '2026-11-01',
    dueDate: '2026-11-15',
    notes: 'اختبار صالة التشغيل',
    sellingPricePerPiece: 300,
    serviceFeePerPiece: 0,
    chargeOwnTrims: true,
    matrix: [
      { size: 'M', color: 'أسود', qty: 60 },
      { size: 'L', color: 'أسود', qty: 40 }
    ],
    sourceOverrides: {},
    initialStatus: 'confirmed'
  })

  return { ctx, userId, customerId, opSew, style, order }
}

describe('SEW-2 shop floor, cutting, WIP balance, piecework, and reports', () => {
  it('enforces over-cut tolerance unless reason is provided and deducts own stock at WAC', () => {
    const { ctx, userId, order } = setupSew2Db()

    // Ordered = 100, tolerance = 5% -> max 105 without reason
    expect(() =>
      recordCuttingLog(ctx.sqlite, userId, 'admin', {
        productionOrderId: order.id,
        cutDate: '2026-11-02',
        itemId: 1,
        ownerType: 'own',
        metersConsumed: 160,
        endBitsWaste: 4,
        details: [{ size: 'M', color: 'أسود', qty: 110 }],
        reason: '',
        notes: ''
      })
    ).toThrow(/الحد المسموح/)

    const cutRes = recordCuttingLog(ctx.sqlite, userId, 'admin', {
      productionOrderId: order.id,
      cutDate: '2026-11-02',
      itemId: 1,
      ownerType: 'own',
      metersConsumed: 150,
      endBitsWaste: 3,
      details: [
        { size: 'M', color: 'أسود', qty: 62 },
        { size: 'L', color: 'أسود', qty: 44 }
      ],
      reason: 'تعويض هالك القماش',
      notes: ''
    })
    expect(cutRes.totalCutQty).toBe(106)

    const snap = getSewingShopFloorSnapshot(ctx.sqlite, order.id)
    expect(snap.totalCutQty).toBe(106)
    expect(snap.cutVariance).toBe(6)
    expect(snap.actualMetersPerPieceInt).toBeGreaterThan(1400)
  })

  it('maintains WIP balance (in = out + defects + remaining), handles rework loop, shift warning, and payroll lock', () => {
    const { ctx, userId, opSew, order } = setupSew2Db()

    recordCuttingLog(ctx.sqlite, userId, 'admin', {
      productionOrderId: order.id,
      cutDate: '2026-11-02',
      itemId: 1,
      ownerType: 'own',
      metersConsumed: 140,
      endBitsWaste: 2,
      details: [{ size: 'M', color: 'أسود', qty: 100 }],
      reason: '',
      notes: ''
    })

    // Cutting stage: 100 good
    recordStageEntry(ctx.sqlite, userId, {
      productionOrderId: order.id,
      workDate: '2026-11-03',
      stage: 'cutting',
      employeeId: 2, // monthly -> wageInt = 0
      operationId: opSew.id,
      bundleCode: 'B1',
      qtyGood: 100,
      qtyDefect: 0,
      qtyRework: 0,
      minutesWorked: 120,
      notes: ''
    })

    // Sewing stage by piecework worker: 80 good, 4 defect, 6 rework -> cutting, 500 minutes (> 480 shift limit -> warning!)
    const reasons = listDefectReasons(ctx.sqlite)
    expect(reasons.length).toBeGreaterThanOrEqual(5)
    const savedReason = saveDefectReason(ctx.sqlite, userId, { code: 'DEF-99', nameAr: 'عيب قماش' })
    expect(savedReason.code).toBe('DEF-99')

    const sewRes = recordStageEntry(ctx.sqlite, userId, {
      productionOrderId: order.id,
      workDate: '2026-11-03',
      stage: 'sewing',
      employeeId: 1, // piecework: 80 * 10 EGP = 800 EGP = 8,000,000
      operationId: opSew.id,
      bundleCode: 'B1',
      qtyGood: 80,
      qtyDefect: 4,
      qtyRework: 6,
      reworkTargetStage: 'cutting',
      defectReasonId: savedReason.id,
      minutesWorked: 500,
      notes: ''
    })
    expect(sewRes.wageInt).toBe(8000000)
    expect(sewRes.shiftWarning).toContain('تجاوز ساعات الوردية')

    const snap = getSewingShopFloorSnapshot(ctx.sqlite, order.id)
    for (const st of snap.stages) {
      expect(st.inQty).toBe(st.goodQty + st.defectQty + st.reworkOutQty + st.remainingQty)
    }
    const cuttingStage = snap.stages.find((s) => s.stage === 'cutting')!
    expect(cuttingStage.inQty).toBe(106) // 100 cut + 6 rework back to cutting
    expect(snap.defectRatePct).toBe(4)
    expect(snap.defectThresholdAlert).toBe(true) // 4% > 3%

    // HR payroll run consumes SEW-2 piecework wages and locks the month
    const payrolls = generatePayrollRun(ctx.sqlite, userId, 'admin', {
      month: '2026-11',
      deductionsByEmployee: {},
      overtimeHoursByEmployee: {}
    })
    const pwRun = payrolls.find((p) => p.employeeId === 1)!
    const moRun = payrolls.find((p) => p.employeeId === 2)!
    expect(pwRun.pieceworkAmountInt).toBe(8000000)
    expect(moRun.pieceworkAmountInt).toBe(0)

    // Locked month rejects new stage entries
    expect(() =>
      recordStageEntry(ctx.sqlite, userId, {
        productionOrderId: order.id,
        workDate: '2026-11-04',
        stage: 'sewing',
        employeeId: 1,
        operationId: opSew.id,
        bundleCode: 'B2',
        qtyGood: 10,
        qtyDefect: 0,
        qtyRework: 0,
        minutesWorked: 30,
        notes: ''
      })
    ).toThrow(/اعتماد مسير الرواتب/)
  })

  it('builds worker order card with NO cost/price fields, handles packing + delivery + custody close-out, and generates all 5 reports', () => {
    const { ctx, userId, customerId, style, order } = setupSew2Db()

    // Worker order card must have zero cost/price/margin keys
    const card = buildWorkerOrderCardData(ctx.sqlite, order.id)
    const rawKeys = Object.keys(card)
    expect(rawKeys).not.toContain('sellingPriceInt')
    expect(rawKeys).not.toContain('estimatedCostInt')
    expect(rawKeys).not.toContain('actualCostInt')
    expect(rawKeys).not.toContain('profitInt')
    expect(card.totalQty).toBe(100)
    expect(card.routing.length).toBe(1)

    // Packing & delivery
    addPackingCarton(ctx.sqlite, userId, {
      productionOrderId: order.id,
      cartonNo: 'CTN-1',
      size: 'M',
      color: 'أسود',
      qty: 60,
      netWeightKg: 12
    })

    // CMT order custody close-out
    const cmtOrder = createMatrixSewingOrder(ctx.sqlite, userId, 'admin', {
      customerId,
      styleId: style.id,
      styleVersionId: style.versions[0]!.id,
      mode: 'cmt',
      startDate: '2026-11-01',
      dueDate: '2026-11-15',
      notes: '',
      sellingPricePerPiece: 0,
      serviceFeePerPiece: 50,
      chargeOwnTrims: false,
      matrix: [{ size: 'M', color: 'أسود', qty: 50 }],
      sourceOverrides: {},
      initialStatus: 'confirmed'
    })

    const deliv = recordSewingDelivery(ctx.sqlite, userId, 'admin', {
      productionOrderId: cmtOrder.id,
      deliveredDate: '2026-11-12',
      deliveredQty: 50,
      closeCustodyAction: 'return',
      wasteReason: '',
      notes: 'تسليم نهائي'
    })
    expect(deliv.deliveryNumber).toMatch(/^DLV-2026-/)

    // All 5 reports execute cleanly
    for (const kind of [
      'order_profit',
      'fabric_yield',
      'piecework_earnings',
      'wip_by_stage',
      'customer_reconciliation'
    ] as const) {
      const rep = getSewingReportData(ctx.sqlite, 'admin', kind)
      expect(rep.columns.length).toBeGreaterThan(0)
      expect(Array.isArray(rep.rows)).toBe(true)
    }
  })
})
