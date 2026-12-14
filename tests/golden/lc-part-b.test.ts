import { describe, expect, it } from 'vitest'
import { mkdtempSync, statSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import {
  computeVarianceStatus,
  createLcOrder,
  deleteLcOrder,
  getLcOrderDetail,
  issueLcOrderMaterial,
  listLcOrders,
  nextLcOrderNumber,
  setLcDesignApproval,
  transitionLcOrderStatus
} from '@main/modules/lc/orders'
import {
  approveLcCalibration,
  createLcSheetFromOrders,
  getLcMaintenanceStatus,
  getLcSheetMaterialBalance,
  recordLcMaintenanceLog,
  recordLcShopfloorLog,
  suggestLcCalibration
} from '@main/modules/lc/shopfloor'
import { listLcMaterials, listLcMachines, listLcRemnants } from '@main/modules/lc/master'
import { buildLcTechnicianSheetData } from '@main/modules/lc/printSheet'
import {
  printLcTechnicianSheetToPdf,
  renderLcTechnicianSheetHtml
} from '@main/services/lcPrintExport'

function setupLcPartBDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  const user = ctx.sqlite.prepare(`SELECT id FROM users LIMIT 1`).get() as { id: number } | undefined
  let userId = user?.id
  if (!userId) {
    const r = ctx.sqlite
      .prepare(
        `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
         VALUES ('admin_test', 'hash', 'Admin', 'admin', 0, ?)`
      )
      .run(nowIso)
    userId = Number(r.lastInsertRowid)
  }
  let customer = ctx.sqlite.prepare(`SELECT id FROM customers LIMIT 1`).get() as { id: number } | undefined
  if (!customer) {
    const c = ctx.sqlite
      .prepare(
        `INSERT INTO customers (code, name, phone, balance_int, created_at)
         VALUES ('C-LC', 'عميل تجريبي', '01000000000', 0, ?)`
      )
      .run(nowIso)
    customer = { id: Number(c.lastInsertRowid) }
  }
  const machines = listLcMachines(ctx.sqlite)
  const materials = listLcMaterials(ctx.sqlite)
  return { ctx, userId, customerId: customer.id, machines, materials }
}

describe('LC Part B — orders, shopfloor, calibration, postings, tech sheet', () => {
  it('enforces LC-YYYY-NNNN sequential order numbers, state machine, design lock, delete guard, and cancel reason', () => {
    const { ctx, userId, customerId, machines, materials } = setupLcPartBDb()
    const laser = machines.find((m) => m.machineType === 'co2_laser')!
    const acrylic = materials.find((m) => m.category === 'acrylic')!

    const n1 = nextLcOrderNumber(ctx.sqlite, 2026)
    expect(n1).toBe('LC-2026-0001')

    const o1 = createLcOrder(ctx.sqlite, userId, {
      sourceType: 'external',
      customerId,
      jobName: 'لوحات إعلانية',
      machineId: laser.id,
      priority: 'urgent',
      dueDate: '2026-12-10',
      lines: [
        {
          designName: 'حرف A',
          previewImagePath: 'C:\\designs\\a.png',
          originalFilePath: 'C:\\designs\\a.dxf',
          operation: 'cut',
          materialId: acrylic.id,
          ownerType: 'own',
          widthMm: 200,
          heightMm: 150,
          qty: 5,
          cutLengthMm: 600,
          engraveAreaCm2: 0,
          pierceCount: 2,
          allowRotation: true
        }
      ]
    })
    expect(o1.orderNumber).toMatch(/^LC-\d{4}-0001$/)

    // Cannot start before approval
    expect(() =>
      transitionLcOrderStatus(ctx.sqlite, userId, 'admin', o1.orderId, 'in_progress')
    ).toThrow(/غير مسموح/)

    transitionLcOrderStatus(ctx.sqlite, userId, 'admin', o1.orderId, 'approved')
    issueLcOrderMaterial(ctx.sqlite, userId, o1.orderId)

    // Cannot delete after material issue
    expect(() => deleteLcOrder(ctx.sqlite, userId, o1.orderId)).toThrow(/لا يمكن حذف/)

    // Start locks design approval
    transitionLcOrderStatus(ctx.sqlite, userId, 'admin', o1.orderId, 'in_progress')
    expect(() => setLcDesignApproval(ctx.sqlite, userId, o1.orderId, true)).toThrow(/مقفولة/)

    // Cancel requires reason
    expect(() =>
      transitionLcOrderStatus(ctx.sqlite, userId, 'admin', o1.orderId, 'cancelled', {
        cancelReason: ''
      })
    ).toThrow(/سبب الإلغاء/)
  })

  it('blocks start when require_print_sheet_fields is true and preview image is missing', () => {
    const { ctx, userId, customerId, machines, materials } = setupLcPartBDb()
    const laser = machines.find((m) => m.machineType === 'co2_laser')!
    const acrylic = materials.find((m) => m.category === 'acrylic')!

    const o = createLcOrder(ctx.sqlite, userId, {
      sourceType: 'external',
      customerId,
      jobName: 'أمر بدون صورة',
      machineId: laser.id,
      priority: 'normal',
      dueDate: '2026-12-10',
      lines: [
        {
          designName: 'قطعة',
          previewImagePath: '',
          operation: 'cut',
          materialId: acrylic.id,
          ownerType: 'own',
          widthMm: 100,
          heightMm: 100,
          qty: 2,
          cutLengthMm: 400,
          engraveAreaCm2: 0,
          pierceCount: 1,
          allowRotation: true
        }
      ]
    })
    transitionLcOrderStatus(ctx.sqlite, userId, 'admin', o.orderId, 'approved')
    expect(() =>
      transitionLcOrderStatus(ctx.sqlite, userId, 'admin', o.orderId, 'in_progress')
    ).toThrow(/صورة المعاينة/)
  })

  it('blocks forbidden material approval for operator and allows manager override with audit', () => {
    const { ctx, userId, customerId, machines, materials } = setupLcPartBDb()
    const laser = machines.find((m) => m.machineType === 'co2_laser')!
    const pvc = materials.find((m) => m.category === 'pvc')!

    const o = createLcOrder(ctx.sqlite, userId, {
      sourceType: 'external',
      customerId,
      jobName: 'تجربة PVC',
      machineId: laser.id,
      priority: 'normal',
      dueDate: '2026-12-10',
      lines: [
        {
          designName: 'شعار PVC',
          previewImagePath: 'C:\\designs\\pvc.png',
          operation: 'cut',
          materialId: pvc.id,
          ownerType: 'own',
          widthMm: 100,
          heightMm: 100,
          qty: 2,
          cutLengthMm: 400,
          engraveAreaCm2: 0,
          pierceCount: 1,
          allowRotation: true
        }
      ]
    })

    expect(() =>
      transitionLcOrderStatus(ctx.sqlite, userId, 'operator', o.orderId, 'approved', {
        overrideReason: 'حالة خاصة'
      })
    ).toThrow(/تجاوز المدير/)

    transitionLcOrderStatus(ctx.sqlite, userId, 'manager', o.orderId, 'approved', {
      overrideReason: 'اختبار معتمد مع شفط مزدوج'
    })
    const audit = ctx.sqlite
      .prepare(`SELECT action FROM audit_log WHERE record_id = ? AND action = 'LC_ORDER_APPROVED'`)
      .get(String(o.orderId)) as { action: string } | undefined
    expect(audit?.action).toBe('LC_ORDER_APPROVED')
  })

  it('enforces over-issue reason threshold, material balance, remnant return/reuse, area-share allocation, calibration, maintenance alerts, and balanced postings', () => {
    const { ctx, userId, customerId, machines, materials } = setupLcPartBDb()
    const laser = machines.find((m) => m.machineType === 'co2_laser')!
    const acrylic = materials.find((m) => m.category === 'acrylic')!

    const o1 = createLcOrder(ctx.sqlite, userId, {
      sourceType: 'internal',
      customerId,
      jobName: 'أمر داخلي 1',
      machineId: laser.id,
      priority: 'normal',
      dueDate: '2026-12-12',
      lines: [
        {
          designName: 'A',
          previewImagePath: 'a.png',
          operation: 'cut',
          materialId: acrylic.id,
          ownerType: 'own',
          widthMm: 200,
          heightMm: 100,
          qty: 5, // 1000 cm2
          cutLengthMm: 600,
          engraveAreaCm2: 0,
          pierceCount: 2,
          allowRotation: true
        }
      ]
    })
    const o2 = createLcOrder(ctx.sqlite, userId, {
      sourceType: 'external',
      customerId,
      jobName: 'أمر خارجي 2',
      machineId: laser.id,
      priority: 'normal',
      dueDate: '2026-12-12',
      lines: [
        {
          designName: 'B',
          previewImagePath: 'b.png',
          operation: 'cut',
          materialId: acrylic.id,
          ownerType: 'own',
          widthMm: 300,
          heightMm: 200,
          qty: 5, // 3000 cm2
          cutLengthMm: 1000,
          engraveAreaCm2: 0,
          pierceCount: 2,
          allowRotation: true
        }
      ]
    })

    transitionLcOrderStatus(ctx.sqlite, userId, 'admin', o1.orderId, 'approved')
    transitionLcOrderStatus(ctx.sqlite, userId, 'admin', o2.orderId, 'approved')

    // Over-issue > 10% without reason throws
    expect(() =>
      createLcSheetFromOrders(ctx.sqlite, userId, {
        orderIds: [o1.orderId, o2.orderId],
        machineId: laser.id,
        materialId: acrylic.id,
        ownerType: 'own',
        issuedQty: 5
      })
    ).toThrow(/سبب التجاوز/)

    const sheet = createLcSheetFromOrders(ctx.sqlite, userId, {
      orderIds: [o1.orderId, o2.orderId],
      machineId: laser.id,
      materialId: acrylic.id,
      ownerType: 'own',
      issuedQty: 2,
      overIssueReason: 'لوح إضافي احتياطي'
    })

    const logRes = recordLcShopfloorLog(ctx.sqlite, userId, {
      sheetId: sheet.sheetId,
      operatorName: 'أحمد',
      actualMinutes: 30,
      finishingMinutes: 10,
      goodPieces: 9,
      defectPieces: 1,
      spoiledPieces: 0,
      usedQty: 0.8,
      spoiledQty: 0.1,
      remnantWidthMm: 400,
      remnantLengthMm: 300, // 1200 cm2 => 0.125 of 1200x800 (9600 cm2)
      actualSpeedMmS: 18
    })

    const bal = getLcSheetMaterialBalance(ctx.sqlite, sheet.sheetId)
    expect(bal.issued).toBe(2)
    expect(
      Number((bal.used + bal.spoiled + bal.remnants + bal.remaining).toFixed(4))
    ).toBeCloseTo(bal.issued, 3)

    // Remnant added to stock and reusable
    expect(logRes.remnantId).toBeTruthy()
    const remnants = listLcRemnants(ctx.sqlite)
    expect(remnants.some((r) => r.id === logRes.remnantId && r.isUsable)).toBe(true)

    // Area share allocation: o1 (1000cm2 = 25%), o2 (3000cm2 = 75%)
    const shares = ctx.sqlite
      .prepare(
        `SELECT production_order_id AS orderId, area_share_pct_x100 AS pctX100, allocated_cost_int AS allocInt
         FROM lc_sheet_shares WHERE sheet_id = ? ORDER BY production_order_id ASC`
      )
      .all(sheet.sheetId) as Array<{ orderId: number; pctX100: number; allocInt: number }>
    expect(shares[0]!.pctX100).toBe(2500)
    expect(shares[1]!.pctX100).toBe(7500)
    expect(shares[0]!.allocInt + shares[1]!.allocInt).toBe(logRes.actualCostInt)

    // Calibration suggestion + manager-only approval
    const cal = suggestLcCalibration(ctx.sqlite, {
      machineId: laser.id,
      materialId: acrylic.id,
      operation: 'cut'
    })
    expect(cal.sampleSize).toBe(1)
    expect(cal.suggestedSpeedMmS).toBe(18)
    expect(() => approveLcCalibration(ctx.sqlite, userId, 'operator', cal.calibrationId)).toThrow(
      /للمدير/
    )
    approveLcCalibration(ctx.sqlite, userId, 'manager', cal.calibrationId)

    // Maintenance log & counters
    recordLcMaintenanceLog(ctx.sqlite, userId, {
      machineId: laser.id,
      eventType: 'lens_cleaning',
      costEgp: 50
    })
    const maint = getLcMaintenanceStatus(ctx.sqlite)
    expect(maint.logs.length).toBeGreaterThanOrEqual(1)

    // Balanced journal entries check
    const unbalanced = ctx.sqlite
      .prepare(
        `SELECT je.id, SUM(jl.debit_int) AS dr, SUM(jl.credit_int) AS cr
         FROM journal_entries je
         JOIN journal_lines jl ON jl.journal_entry_id = je.id
         GROUP BY je.id
         HAVING dr != cr`
      )
      .all()
    expect(unbalanced).toHaveLength(0)

    // Variance thresholds
    expect(computeVarianceStatus(ctx.sqlite, 10000, 10300).status).toBe('green')
    expect(computeVarianceStatus(ctx.sqlite, 10000, 11000).status).toBe('orange')
    expect(computeVarianceStatus(ctx.sqlite, 10000, 13000).status).toBe('red')
  })

  it('never posts journal entries for customer custody material and hides costs from unauthorized roles', () => {
    const { ctx, userId, customerId, machines, materials } = setupLcPartBDb()
    const laser = machines.find((m) => m.machineType === 'co2_laser')!
    const acrylic = materials.find((m) => m.category === 'acrylic')!

    const o = createLcOrder(ctx.sqlite, userId, {
      sourceType: 'external',
      customerId,
      jobName: 'أمانة عميل',
      machineId: laser.id,
      priority: 'normal',
      dueDate: '2026-12-10',
      lines: [
        {
          designName: 'شعار عميل',
          previewImagePath: 'cust.png',
          operation: 'cut',
          materialId: acrylic.id,
          ownerType: 'customer',
          widthMm: 100,
          heightMm: 100,
          qty: 5,
          cutLengthMm: 400,
          engraveAreaCm2: 0,
          pierceCount: 1,
          allowRotation: true
        }
      ]
    })

    transitionLcOrderStatus(ctx.sqlite, userId, 'admin', o.orderId, 'approved')
    issueLcOrderMaterial(ctx.sqlite, userId, o.orderId)
    const jeCount = (
      ctx.sqlite
        .prepare(`SELECT COUNT(*) AS cnt FROM journal_entries WHERE reference_type = 'lc_order_issue'`)
        .get() as { cnt: number }
    ).cnt
    expect(jeCount).toBe(0)

    // Unauthorized role gets null costs in main process
    const opList = listLcOrders(ctx.sqlite, 'operator')
    expect(opList[0]!.estTotalCostInt).toBeNull()
    expect(opList[0]!.actualTotalCostInt).toBeNull()
    const opDetail = getLcOrderDetail(ctx.sqlite, 'storekeeper', o.orderId)
    expect(opDetail.estTotalCostInt).toBeNull()
    expect(opDetail.lines[0]!.estCostInt).toBeNull()

    // Authorized role sees estimated cost, and actualTotalCostInt is null before shopfloor events
    const mgrList = listLcOrders(ctx.sqlite, 'manager')
    expect(mgrList[0]!.estTotalCostInt).toBeGreaterThan(0)
    expect(mgrList[0]!.actualTotalCostInt).toBeNull()
  })

  it('builds zero-cost technician sheet and generates non-empty A4 PDF at Arabic path with reprint audit', async () => {
    const { ctx, userId, customerId, machines, materials } = setupLcPartBDb()
    const laser = machines.find((m) => m.machineType === 'co2_laser')!
    const acrylic = materials.find((m) => m.category === 'acrylic')!

    const o = createLcOrder(ctx.sqlite, userId, {
      sourceType: 'external',
      customerId,
      jobName: 'ورقة فني قص',
      machineId: laser.id,
      priority: 'critical',
      dueDate: '2026-12-10',
      lines: [
        {
          designName: 'نجمة',
          previewImagePath: 'star.png',
          operation: 'cut',
          materialId: acrylic.id,
          ownerType: 'customer',
          widthMm: 120,
          heightMm: 120,
          qty: 4,
          cutLengthMm: 500,
          engraveAreaCm2: 0,
          pierceCount: 1,
          allowRotation: true
        }
      ]
    })

    const data = await buildLcTechnicianSheetData(ctx.sqlite, o.orderId)
    const serialized = JSON.stringify(data)
    expect(serialized).not.toMatch(/cost|price|margin|selling|profit|تكلفة|سعر|هامش/i)

    const html = renderLcTechnicianSheetHtml(data)
    expect(html).toContain('مرجعي — اعمل قص تجريبي')
    expect(html).toContain('أمانة عميل')

    const dir = mkdtempSync(join(tmpdir(), 'lc-pdf-'))
    const arabicPath = join(dir, 'أمر-قص-عربي.pdf')
    await printLcTechnicianSheetToPdf(ctx.sqlite, userId, o.orderId, arabicPath, 1)
    expect(statSync(arabicPath).size).toBeGreaterThan(50)

    await printLcTechnicianSheetToPdf(ctx.sqlite, userId, o.orderId, arabicPath, 1)
    const reprint = ctx.sqlite
      .prepare(`SELECT action FROM audit_log WHERE action = 'REPRINT_LC_TECH_SHEET'`)
      .get() as { action: string } | undefined
    expect(reprint?.action).toBe('REPRINT_LC_TECH_SHEET')
  })
})
