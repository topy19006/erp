import { describe, expect, it } from 'vitest'
import { mkdtempSync, statSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { listLcMachines, listLcMaterials } from '@main/modules/lc/master'
import {
  calculateLcCommercialPrice,
  convertLcQuotationToOrder,
  createLcQuotation,
  listLcQuotations,
  saveLcCustomerOverride,
  saveLcPricingTier
} from '@main/modules/lc/pricing'
import { createLcOrder, transitionLcOrderStatus } from '@main/modules/lc/orders'
import {
  createLcSheetFromOrders,
  recordLcMaintenanceLog,
  recordLcShopfloorLog
} from '@main/modules/lc/shopfloor'
import { getLcReportData } from '@main/modules/lc/reports'
import { exportLcReportToFile, renderLcQuotationHtml } from '@main/services/lcReportsExport'

function setupLcPartCDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  const r = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('admin_lcc', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const userId = Number(r.lastInsertRowid)

  const c = ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-LCC', 'عميل التسعير', '01000000022', 0, ?)`
    )
    .run(nowIso)
  const customerId = Number(c.lastInsertRowid)

  const machines = listLcMachines(ctx.sqlite)
  const materials = listLcMaterials(ctx.sqlite)
  return { ctx, userId, customerId, machines, materials }
}

describe('LC Part C — pricing, quotations, reports & reconciliation', () => {
  it('looks up tiers & customer overrides, enforces minimum charge, warns below cost, and hides cost from operators', () => {
    const { ctx, userId, customerId, machines, materials } = setupLcPartCDb()
    const laser = machines.find((m) => m.machineType === 'co2_laser')!
    const acrylic = materials.find((m) => m.category === 'acrylic')!

    // Minimum order charge (150 EGP) applies to tiny job
    const small = calculateLcCommercialPrice(ctx.sqlite, 'admin', {
      customerId,
      machineId: laser.id,
      materialId: acrylic.id,
      processType: 'laser_cut',
      pricingBasis: 'per_piece',
      widthMm: 50,
      heightMm: 50,
      qty: 1,
      cutLengthMm: 200,
      engraveAreaCm2: 0,
      pierceCount: 1,
      isRush: false,
      isSpecialMaterial: false,
      includeSetupFee: false
    })
    expect(small.minOrderApplied).toBe(true)
    expect(small.subtotalInt).toBe(1500000) // 150 EGP
    expect(small.vatPct).toBe(14)

    // Customer override
    saveLcCustomerOverride(ctx.sqlite, userId, {
      customerId,
      pricingBasis: 'per_piece',
      unitPriceEgp: 40,
      minOrderChargeEgp: 200
    })
    const overridden = calculateLcCommercialPrice(ctx.sqlite, 'admin', {
      customerId,
      machineId: laser.id,
      materialId: acrylic.id,
      processType: 'laser_cut',
      pricingBasis: 'per_piece',
      widthMm: 100,
      heightMm: 100,
      qty: 10,
      cutLengthMm: 400,
      engraveAreaCm2: 0,
      pierceCount: 2,
      isRush: false,
      isSpecialMaterial: false,
      includeSetupFee: false
    })
    expect(overridden.unitPriceInt).toBe(400000)

    // Below-cost warning
    const low = calculateLcCommercialPrice(ctx.sqlite, 'admin', {
      customerId,
      machineId: laser.id,
      materialId: acrylic.id,
      processType: 'laser_cut',
      pricingBasis: 'per_minute',
      widthMm: 200,
      heightMm: 200,
      qty: 50,
      cutLengthMm: 1000,
      engraveAreaCm2: 0,
      pierceCount: 2,
      isRush: false,
      isSpecialMaterial: false,
      includeSetupFee: false,
      manualTotalPriceEgp: 5
    })
    expect(low.belowCostWarning).toBe(true)

    // Operator role cannot see cost/margin
    const opPrice = calculateLcCommercialPrice(ctx.sqlite, 'operator', {
      customerId,
      machineId: laser.id,
      materialId: acrylic.id,
      processType: 'laser_cut',
      pricingBasis: 'per_piece',
      widthMm: 100,
      heightMm: 100,
      qty: 10,
      cutLengthMm: 400,
      engraveAreaCm2: 0,
      pierceCount: 2,
      isRush: false,
      isSpecialMaterial: false,
      includeSetupFee: true
    })
    expect(opPrice.estimatedCostInt).toBeNull()
    expect(opPrice.profitInt).toBeNull()
    expect(opPrice.marginPct).toBeNull()
  })

  it('freezes quotation cost snapshot immutably, exports cost-free Arabic HTML, and converts to LC order', () => {
    const { ctx, userId, customerId, machines, materials } = setupLcPartCDb()
    const laser = machines.find((m) => m.machineType === 'co2_laser')!
    const acrylic = materials.find((m) => m.category === 'acrylic')!

    const q = createLcQuotation(ctx.sqlite, userId, 'admin', {
      customerId,
      validUntil: '2026-12-31',
      lines: [
        {
          designName: 'حروف أكريليك',
          machineId: laser.id,
          materialId: acrylic.id,
          operation: 'cut',
          pricingBasis: 'per_piece',
          widthMm: 150,
          heightMm: 150,
          qty: 20,
          cutLengthMm: 600,
          engraveAreaCm2: 0,
          pierceCount: 2
        }
      ]
    })

    const beforeList = listLcQuotations(ctx.sqlite, 'admin')
    const frozenCostBefore = beforeList[0]!.frozenCostInt

    // Mutate pricing tier after quotation creation
    saveLcPricingTier(ctx.sqlite, userId, {
      pricingBasis: 'per_piece',
      name: 'شريحة معدلة',
      minQtyOrUnits: 1,
      maxQtyOrUnits: 50,
      unitPriceEgp: 999
    })

    const afterList = listLcQuotations(ctx.sqlite, 'admin')
    expect(afterList[0]!.frozenCostInt).toBe(frozenCostBefore)
    expect(afterList[0]!.totalInt).toBe(q.totalInt)

    // Arabic quotation HTML body must NEVER contain cost/margin
    const html = renderLcQuotationHtml(ctx.sqlite, q.quotationId)
    const bodyOnly = html.replace(/<style[\s\S]*?<\/style>/gi, '')
    expect(bodyOnly).not.toMatch(/تكلفة|هامش|cost|margin/i)

    const converted = convertLcQuotationToOrder(ctx.sqlite, userId, q.quotationId)
    expect(converted.orderNumber).toMatch(/^LC-\d{4}-0001$/)
  })

  it('reconciles remnant value, machine utilization vs maintenance, spoilage, customer custody, internal revenue, and exports Excel', async () => {
    const { ctx, userId, customerId, machines, materials } = setupLcPartCDb()
    const laser = machines.find((m) => m.machineType === 'co2_laser')!
    const acrylic = materials.find((m) => m.category === 'acrylic')!

    const oInt = createLcOrder(ctx.sqlite, userId, {
      sourceType: 'internal',
      customerId,
      jobName: 'داخلي',
      machineId: laser.id,
      priority: 'normal',
      dueDate: '2026-12-20',
      lines: [
        {
          designName: 'قطعة داخلية',
          previewImagePath: 'i.png',
          operation: 'cut',
          materialId: acrylic.id,
          ownerType: 'own',
          widthMm: 200,
          heightMm: 200,
          qty: 5,
          cutLengthMm: 800,
          engraveAreaCm2: 0,
          pierceCount: 2,
          allowRotation: true
        }
      ]
    })
    transitionLcOrderStatus(ctx.sqlite, userId, 'admin', oInt.orderId, 'approved')
    transitionLcOrderStatus(ctx.sqlite, userId, 'admin', oInt.orderId, 'in_progress')
    transitionLcOrderStatus(ctx.sqlite, userId, 'admin', oInt.orderId, 'completed')

    const oCust = createLcOrder(ctx.sqlite, userId, {
      sourceType: 'external',
      customerId,
      jobName: 'عهدة عميل',
      machineId: laser.id,
      priority: 'normal',
      dueDate: '2026-12-20',
      lines: [
        {
          designName: 'لوح عميل',
          previewImagePath: 'c.png',
          operation: 'cut',
          materialId: acrylic.id,
          ownerType: 'customer',
          widthMm: 300,
          heightMm: 200,
          qty: 4,
          cutLengthMm: 1000,
          engraveAreaCm2: 0,
          pierceCount: 2,
          allowRotation: true
        }
      ]
    })
    transitionLcOrderStatus(ctx.sqlite, userId, 'admin', oCust.orderId, 'approved')

    const sheet = createLcSheetFromOrders(ctx.sqlite, userId, {
      orderIds: [oCust.orderId],
      machineId: laser.id,
      materialId: acrylic.id,
      ownerType: 'customer',
      issuedQty: 2,
      overIssueReason: 'لوح إضافي'
    })

    recordLcShopfloorLog(ctx.sqlite, userId, {
      sheetId: sheet.sheetId,
      operatorName: 'محمود',
      actualMinutes: 60,
      goodPieces: 3,
      defectPieces: 0,
      spoiledPieces: 1,
      spoilReason: 'انحراف فوكس',
      usedQty: 1.2,
      spoiledQty: 0.3,
      remnantWidthMm: 400,
      remnantLengthMm: 300
    })

    // Maintenance log resets lens counter; tube counter keeps 1.0 hour
    recordLcMaintenanceLog(ctx.sqlite, userId, {
      machineId: laser.id,
      eventType: 'lens_cleaning',
      costEgp: 30
    })

    const utilReport = getLcReportData(ctx.sqlite, 'admin', 'machine_utilization_life')
    const laserRow = utilReport.rows.find((r) => r.machineName === laser.name)!
    expect(laserRow.tubeHoursUsed).toBe(1)
    expect(laserRow.lensHoursUsed).toBe(0)

    const remReport = getLcReportData(ctx.sqlite, 'admin', 'remnant_stock_value')
    expect(remReport.rows.length).toBeGreaterThanOrEqual(1)
    expect(remReport.rows[0]!.ownerType).toBe('أمانة عميل')
    expect(remReport.rows[0]!.valueEgp).toBe(0)

    const spoilReport = getLcReportData(ctx.sqlite, 'admin', 'spoilage_by_reason')
    expect(spoilReport.rows[0]!.reason).toBe('انحراف فوكس')
    expect(spoilReport.rows[0]!.spoiledPieces).toBe(1)

    const custodyReport = getLcReportData(ctx.sqlite, 'admin', 'customer_custody_reconciliation')
    expect(custodyReport.rows[0]!.receivedQty).toBe(2)
    expect(custodyReport.rows[0]!.usedQty).toBe(1.2)
    expect(custodyReport.rows[0]!.wasteQty).toBe(0.3)

    const revReport = getLcReportData(ctx.sqlite, 'admin', 'internal_vs_external_revenue')
    const elimRow = revReport.rows.find((r) => String(r.category).includes('قبل المقاصة'))!
    expect(Number(elimRow.amountEgp)).toBeGreaterThan(0)

    const dir = mkdtempSync(join(tmpdir(), 'lc-rep-'))
    const xlsxPath = join(dir, 'تقرير-قص.xlsx')
    await exportLcReportToFile(ctx.sqlite, 'admin', 'job_profitability', 'xlsx', xlsxPath)
    expect(statSync(xlsxPath).size).toBeGreaterThan(100)
  })
})
