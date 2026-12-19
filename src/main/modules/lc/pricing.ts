import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import { toMoneyInt } from '@shared/money'
import { mm2ToCm2, mmToMeters } from '@shared/units'
import { writeAuditLog } from '@main/services/audit'
import { assertQuoteConvertible, defaultValidUntil } from '@main/modules/costing/quoteValidity'
import { buildLcEngineInputFromDb, calculateLcCost, type LcProcessType } from './costEngine'
import { listLcMaterials } from './master'
import { createLcOrder } from './orders'

export type LcPricingBasis = 'per_minute' | 'per_area_cm2' | 'per_piece' | 'per_cut_meter'

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? Number(row.value) : fallback
}

export interface LcPricingTierDto {
  id: number
  pricingBasis: LcPricingBasis
  name: string
  minQtyOrUnits: number
  maxQtyOrUnits: number
  unitPriceInt: number
  isExample: boolean
}

export function listLcPricingTiers(sqlite: Database.Database): LcPricingTierDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, pricing_basis AS pricingBasis, name, min_qty_or_units AS minQtyOrUnits,
              max_qty_or_units AS maxQtyOrUnits, unit_price_int AS unitPriceInt,
              is_example AS isExample
       FROM lc_pricing_tiers
       ORDER BY pricing_basis ASC, min_qty_or_units ASC`
    )
    .all() as Array<Omit<LcPricingTierDto, 'isExample'> & { isExample: number }>
  return rows.map((r) => ({ ...r, isExample: Boolean(r.isExample) }))
}

export function saveLcPricingTier(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    pricingBasis: LcPricingBasis
    name: string
    minQtyOrUnits: number
    maxQtyOrUnits: number
    unitPriceEgp: number
  }
) {
  const unitPriceInt = toMoneyInt(input.unitPriceEgp)
  let id = input.id
  if (id) {
    sqlite
      .prepare(
        `UPDATE lc_pricing_tiers
         SET pricing_basis = ?, name = ?, min_qty_or_units = ?, max_qty_or_units = ?,
             unit_price_int = ?, is_example = 0
         WHERE id = ?`
      )
      .run(
        input.pricingBasis,
        input.name,
        input.minQtyOrUnits,
        input.maxQtyOrUnits,
        unitPriceInt,
        id
      )
  } else {
    const res = sqlite
      .prepare(
        `INSERT INTO lc_pricing_tiers
           (pricing_basis, name, min_qty_or_units, max_qty_or_units, unit_price_int, is_example)
         VALUES (?, ?, ?, ?, ?, 0)`
      )
      .run(input.pricingBasis, input.name, input.minQtyOrUnits, input.maxQtyOrUnits, unitPriceInt)
    id = Number(res.lastInsertRowid)
  }
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'LC_SAVE_PRICING_TIER',
    tableName: 'lc_pricing_tiers',
    recordId: String(id),
    newValue: input
  })
  return { id }
}

export function saveLcCustomerOverride(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    customerId: number
    pricingBasis: LcPricingBasis
    unitPriceEgp: number
    minOrderChargeEgp: number
    notes?: string
  }
) {
  const unitPriceInt = toMoneyInt(input.unitPriceEgp)
  const minChargeInt = toMoneyInt(input.minOrderChargeEgp)
  const existing = sqlite
    .prepare(
      `SELECT id FROM lc_customer_pricing_overrides WHERE customer_id = ? AND pricing_basis = ?`
    )
    .get(input.customerId, input.pricingBasis) as { id: number } | undefined

  let id: number
  if (existing) {
    sqlite
      .prepare(
        `UPDATE lc_customer_pricing_overrides
         SET unit_price_int = ?, min_order_charge_int = ?, notes = ?
         WHERE id = ?`
      )
      .run(unitPriceInt, minChargeInt, input.notes ?? '', existing.id)
    id = existing.id
  } else {
    const res = sqlite
      .prepare(
        `INSERT INTO lc_customer_pricing_overrides
           (customer_id, pricing_basis, unit_price_int, min_order_charge_int, notes)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(input.customerId, input.pricingBasis, unitPriceInt, minChargeInt, input.notes ?? '')
    id = Number(res.lastInsertRowid)
  }
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'LC_CUSTOMER_OVERRIDE',
    tableName: 'lc_customer_pricing_overrides',
    recordId: String(id),
    newValue: input
  })
  return { id }
}

export interface LcCommercialPriceInput {
  customerId?: number | null
  machineId: number
  materialId: number
  processType: LcProcessType
  pricingBasis: LcPricingBasis
  widthMm: number
  heightMm: number
  qty: number
  cutLengthMm: number
  engraveAreaCm2: number
  pierceCount: number
  isRush: boolean
  isSpecialMaterial: boolean
  includeSetupFee: boolean
  manualUnitPriceEgp?: number | null
  manualTotalPriceEgp?: number | null
}

export function calculateLcCommercialPrice(
  sqlite: Database.Database,
  role: UserRole,
  input: LcCommercialPriceInput
) {
  const showCost = canViewCostAndProfit(role)
  const material = listLcMaterials(sqlite).find((m) => m.id === input.materialId)
  if (!material) throw new Error('الخامة غير موجودة')

  const engineIn = buildLcEngineInputFromDb(sqlite, {
    machineId: input.machineId,
    materialId: input.materialId,
    processType: input.processType,
    materialSource: 'own',
    isRush: input.isRush,
    sellingPriceTotal: 0,
    finishingStepCodes: [],
    designs: [
      {
        orderRef: 'QUOTE',
        name: 'تسعير',
        widthMm: input.widthMm,
        heightMm: input.heightMm,
        qty: input.qty,
        cutLengthMm: input.cutLengthMm,
        engraveAreaCm2: input.engraveAreaCm2,
        pierceCount: input.pierceCount,
        allowRotation: true
      }
    ]
  })
  const costOut = calculateLcCost(engineIn)

  const totalAreaCm2 = mm2ToCm2(input.widthMm * input.heightMm).mul(input.qty).toNumber()
  const totalCutMeters = mmToMeters(input.cutLengthMm).mul(input.qty).toNumber()
  const basisUnits =
    input.pricingBasis === 'per_minute'
      ? Math.max(1, costOut.totalMachineMinutes)
      : input.pricingBasis === 'per_area_cm2'
        ? Math.max(1, totalAreaCm2)
        : input.pricingBasis === 'per_cut_meter'
          ? Math.max(1, totalCutMeters)
          : input.qty

  const override = input.customerId
    ? (sqlite
        .prepare(
          `SELECT unit_price_int AS unitPriceInt, min_order_charge_int AS minOrderChargeInt
           FROM lc_customer_pricing_overrides
           WHERE customer_id = ? AND pricing_basis = ?`
        )
        .get(input.customerId, input.pricingBasis) as
        | { unitPriceInt: number; minOrderChargeInt: number }
        | undefined)
    : undefined

  const tiers = listLcPricingTiers(sqlite).filter((t) => t.pricingBasis === input.pricingBasis)
  const matchedTier =
    tiers.find((t) => basisUnits >= t.minQtyOrUnits && basisUnits <= t.maxQtyOrUnits) ??
    tiers[tiers.length - 1]

  const baseUnitPriceInt =
    input.manualUnitPriceEgp !== undefined && input.manualUnitPriceEgp !== null
      ? toMoneyInt(input.manualUnitPriceEgp)
      : override
        ? override.unitPriceInt
        : (matchedTier?.unitPriceInt ?? 10000)

  let subtotalDec = new Decimal(baseUnitPriceInt).div(10000).mul(basisUnits)

  const setupFeeEgp = input.includeSetupFee
    ? getSettingNum(sqlite, 'lc_setup_file_fee_egp', 50)
    : 0
  subtotalDec = subtotalDec.plus(setupFeeEgp)

  if (input.isRush) {
    const rushPct = getSettingNum(sqlite, 'lc_rush_surcharge_pct', 25)
    subtotalDec = subtotalDec.mul(1 + rushPct / 100)
  }

  const thickThresh = getSettingNum(sqlite, 'lc_thick_material_threshold_mm', 5)
  if (material.thicknessMm > thickThresh) {
    const thickPct = getSettingNum(sqlite, 'lc_thick_material_surcharge_pct', 20)
    subtotalDec = subtotalDec.mul(1 + thickPct / 100)
  }

  if (input.isSpecialMaterial) {
    const specPct = getSettingNum(sqlite, 'lc_special_material_surcharge_pct', 15)
    subtotalDec = subtotalDec.mul(1 + specPct / 100)
  }

  const minChargeEgp =
    override && override.minOrderChargeInt > 0
      ? override.minOrderChargeInt / 10000
      : getSettingNum(sqlite, 'lc_min_order_charge_egp', 150)

  let minOrderApplied = false
  if (
    (input.manualTotalPriceEgp === undefined || input.manualTotalPriceEgp === null) &&
    subtotalDec.lt(minChargeEgp)
  ) {
    subtotalDec = new Decimal(minChargeEgp)
    minOrderApplied = true
  }

  if (input.manualTotalPriceEgp !== undefined && input.manualTotalPriceEgp !== null) {
    subtotalDec = new Decimal(input.manualTotalPriceEgp)
  }

  const vatPct = getSettingNum(sqlite, 'vat_rate_pct', 14)
  const subtotalInt = toMoneyInt(subtotalDec)
  const vatAmountInt = toMoneyInt(subtotalDec.mul(vatPct).div(100))
  const totalWithVatInt = subtotalInt + vatAmountInt

  const estCostDec = new Decimal(costOut.estimatedCostInt).div(10000)
  const targetMarginPct = getSettingNum(sqlite, 'lc_target_margin_pct', 35)
  const minMarginPct = getSettingNum(sqlite, 'lc_min_margin_pct', 15)

  const suggestedSubtotalDec =
    targetMarginPct < 99 ? estCostDec.div(1 - targetMarginPct / 100) : estCostDec.mul(2)
  const profitDec = subtotalDec.minus(estCostDec)
  const marginPct = subtotalDec.gt(0)
    ? profitDec.div(subtotalDec).mul(100).toDecimalPlaces(2).toNumber()
    : 0

  const belowCostWarning = subtotalDec.lt(estCostDec)
  const belowMinMarginWarning = !belowCostWarning && marginPct < minMarginPct

  const tierBreakdown = tiers.map((t) => {
    const tSub = new Decimal(t.unitPriceInt).div(10000).mul(basisUnits).plus(setupFeeEgp)
    const tMargin = tSub.gt(0)
      ? tSub.minus(estCostDec).div(tSub).mul(100).toDecimalPlaces(2).toNumber()
      : 0
    return {
      tierName: t.name,
      unitPriceInt: t.unitPriceInt,
      marginPct: showCost ? tMargin : null
    }
  })

  return {
    pricingBasis: input.pricingBasis,
    basisUnits: Number(basisUnits.toFixed(2)),
    unitPriceInt: baseUnitPriceInt,
    setupFeeInt: toMoneyInt(setupFeeEgp),
    minOrderApplied,
    subtotalInt,
    vatPct,
    vatAmountInt,
    totalWithVatInt,
    belowCostWarning,
    belowMinMarginWarning,
    estimatedCostInt: showCost ? costOut.estimatedCostInt : null,
    suggestedSubtotalInt: showCost ? toMoneyInt(suggestedSubtotalDec) : null,
    profitInt: showCost ? toMoneyInt(profitDec) : null,
    marginPct: showCost ? marginPct : null,
    tierBreakdown,
    costSnapshot: costOut
  }
}

function nextLcQuoteNumber(sqlite: Database.Database, year?: number): string {
  const yr = year ?? new Date().getFullYear()
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(quote_number, 10) AS INTEGER)), 0) + 1 AS nextSeq
       FROM lc_quotations WHERE quote_number LIKE ?`
    )
    .get(`LCQ-${yr}-%`) as { nextSeq: number }
  return `LCQ-${yr}-${String(row.nextSeq).padStart(4, '0')}`
}

export function createLcQuotation(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    customerId: number
    validUntil: string
    notes?: string
    lines: Array<{
      designName: string
      machineId: number
      materialId: number
      operation: 'cut' | 'engrave' | 'plotter_cut'
      pricingBasis: LcPricingBasis
      widthMm: number
      heightMm: number
      qty: number
      cutLengthMm: number
      engraveAreaCm2: number
      pierceCount: number
      isRush?: boolean
      isSpecialMaterial?: boolean
      manualTotalPriceEgp?: number | null
    }>
  }
) {
  if (input.lines.length === 0) throw new Error('يجب إضافة بند واحد على الأقل لعرض السعر')

  const tx = sqlite.transaction(() => {
    const quoteNumber = nextLcQuoteNumber(sqlite)
    const now = new Date().toISOString()

    const qRes = sqlite
      .prepare(
        `INSERT INTO lc_quotations
           (quote_number, customer_id, status, subtotal_int, vat_amount_int, total_int,
            valid_until, notes, created_by, created_at)
         VALUES (?, ?, 'draft', 0, 0, 0, ?, ?, ?, ?)`
      )
      .run(quoteNumber, input.customerId, input.validUntil, input.notes ?? '', actorUserId, now)
    const quotationId = Number(qRes.lastInsertRowid)

    let subtotalInt = 0
    let vatAmountInt = 0

    const insLine = sqlite.prepare(
      `INSERT INTO lc_quotation_lines
         (quotation_id, design_name, machine_id, material_id, operation, pricing_basis,
          width_mm, height_mm, qty, cut_length_mm, engrave_area_cm2, unit_price_int,
          line_total_int, frozen_cost_snapshot_json, frozen_estimated_cost_int)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    for (const l of input.lines) {
      const processType: LcProcessType =
        l.operation === 'engrave'
          ? 'laser_engrave'
          : l.operation === 'plotter_cut'
            ? 'plotter_cut'
            : 'laser_cut'
      const priced = calculateLcCommercialPrice(sqlite, actorRole, {
        customerId: input.customerId,
        machineId: l.machineId,
        materialId: l.materialId,
        processType,
        pricingBasis: l.pricingBasis,
        widthMm: l.widthMm,
        heightMm: l.heightMm,
        qty: l.qty,
        cutLengthMm: l.cutLengthMm,
        engraveAreaCm2: l.engraveAreaCm2,
        pierceCount: l.pierceCount,
        isRush: Boolean(l.isRush),
        isSpecialMaterial: Boolean(l.isSpecialMaterial),
        includeSetupFee: true,
        manualTotalPriceEgp: l.manualTotalPriceEgp
      })

      subtotalInt += priced.subtotalInt
      vatAmountInt += priced.vatAmountInt

      insLine.run(
        quotationId,
        l.designName,
        l.machineId,
        l.materialId,
        l.operation,
        l.pricingBasis,
        l.widthMm,
        l.heightMm,
        l.qty,
        l.cutLengthMm,
        l.engraveAreaCm2,
        priced.unitPriceInt,
        priced.subtotalInt,
        JSON.stringify(priced.costSnapshot),
        priced.costSnapshot.estimatedCostInt
      )
    }

    const totalInt = subtotalInt + vatAmountInt
    sqlite
      .prepare(
        `UPDATE lc_quotations SET subtotal_int = ?, vat_amount_int = ?, total_int = ? WHERE id = ?`
      )
      .run(subtotalInt, vatAmountInt, totalInt, quotationId)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'LC_QUOTATION_CREATE',
      tableName: 'lc_quotations',
      recordId: String(quotationId),
      newValue: { quoteNumber, totalInt }
    })

    return { quotationId, quoteNumber, subtotalInt, vatAmountInt, totalInt }
  })

  return tx()
}

export function listLcQuotations(sqlite: Database.Database, role: UserRole) {
  const showCost = canViewCostAndProfit(role)
  const rows = sqlite
    .prepare(
      `SELECT q.id, q.quote_number AS quoteNumber, q.customer_id AS customerId,
              c.name AS customerName, q.status, q.subtotal_int AS subtotalInt,
              q.vat_amount_int AS vatAmountInt, q.total_int AS totalInt,
              q.valid_until AS validUntil, q.converted_order_id AS convertedOrderId,
              q.created_at AS createdAt,
              (SELECT COALESCE(SUM(ql.frozen_estimated_cost_int), 0)
               FROM lc_quotation_lines ql WHERE ql.quotation_id = q.id) AS frozenCostInt
       FROM lc_quotations q
       JOIN customers c ON c.id = q.customer_id
       ORDER BY q.id DESC`
    )
    .all() as Array<{
    id: number
    quoteNumber: string
    customerId: number
    customerName: string
    status: string
    subtotalInt: number
    vatAmountInt: number
    totalInt: number
    validUntil: string
    convertedOrderId: number | null
    createdAt: string
    frozenCostInt: number
  }>

  return rows.map((r) => ({
    ...r,
    frozenCostInt: showCost ? r.frozenCostInt : null
  }))
}

/**
 * إعادة تسعير عرض منتهي بسعر اليوم (حل 10).
 *
 * بيعيد حساب كل بند بنفس الحاسبة اللي العرض اتعمل بيها (بالأسعار الحالية)،
 * بيكتب الأسعار الجديدة، ويمدّد الصالحية من إعدادات الصلاحية. الفرق بيتسجل
 * في الـaudit عشان يبان كسبان ولا خسران في العرض ده.
 */
export function repriceLcQuotation(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  quotationId: number,
  today: string = new Date().toISOString().slice(0, 10)
): { quotationId: number; oldTotalInt: number; newTotalInt: number; validUntil: string } {
  const quote = sqlite
    .prepare(
      `SELECT id, quote_number AS quoteNumber, customer_id AS customerId, total_int AS totalInt, valid_until AS validUntil
       FROM lc_quotations WHERE id = ?`
    )
    .get(quotationId) as
    | { id: number; quoteNumber: string; customerId: number; totalInt: number; validUntil: string }
    | undefined
  if (!quote) throw new Error('عرض السعر غير موجود')

  const lines = sqlite
    .prepare(
      `SELECT id, machine_id AS machineId, material_id AS materialId, operation,
              pricing_basis AS pricingBasis, width_mm AS widthMm, height_mm AS heightMm, qty,
              cut_length_mm AS cutLengthMm, engrave_area_cm2 AS engraveAreaCm2,
              unit_price_int AS unitPriceInt, line_total_int AS lineTotalInt
       FROM lc_quotation_lines WHERE quotation_id = ? ORDER BY id`
    )
    .all(quotationId) as Array<{
    id: number
    machineId: number
    materialId: number
    operation: 'cut' | 'engrave' | 'plotter_cut'
    pricingBasis: LcPricingBasis
    widthMm: number
    heightMm: number
    qty: number
    cutLengthMm: number
    engraveAreaCm2: number
    unitPriceInt: number
    lineTotalInt: number
  }>
  if (lines.length === 0) throw new Error('عرض السعر لا يحتوي على بنود')

  return sqlite.transaction(() => {
    let subtotalInt = 0
    let vatAmountInt = 0
    const upd = sqlite.prepare(
      `UPDATE lc_quotation_lines SET unit_price_int = ?, line_total_int = ?, frozen_cost_snapshot_json = ?, frozen_estimated_cost_int = ? WHERE id = ?`
    )

    for (const l of lines) {
      const processType: LcProcessType =
        l.operation === 'engrave' ? 'laser_engrave' : l.operation === 'plotter_cut' ? 'plotter_cut' : 'laser_cut'
      const priced = calculateLcCommercialPrice(sqlite, actorRole, {
        customerId: quote.customerId,
        machineId: l.machineId,
        materialId: l.materialId,
        processType,
        pricingBasis: l.pricingBasis,
        widthMm: l.widthMm,
        heightMm: l.heightMm,
        qty: l.qty,
        cutLengthMm: l.cutLengthMm,
        engraveAreaCm2: l.engraveAreaCm2,
        pierceCount: 1,
        isRush: false,
        isSpecialMaterial: false,
        includeSetupFee: true,
        manualTotalPriceEgp: null
      })
      subtotalInt += priced.subtotalInt
      vatAmountInt += priced.vatAmountInt
      upd.run(
        priced.unitPriceInt,
        priced.subtotalInt,
        JSON.stringify(priced.costSnapshot),
        priced.costSnapshot.estimatedCostInt,
        l.id
      )
    }

    const totalInt = subtotalInt + vatAmountInt
    const validUntil = defaultValidUntil(sqlite, today)
    sqlite
      .prepare(
        `UPDATE lc_quotations SET subtotal_int = ?, vat_amount_int = ?, total_int = ?, valid_until = ? WHERE id = ?`
      )
      .run(subtotalInt, vatAmountInt, totalInt, validUntil, quotationId)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'LC_QUOTATION_REPRICE',
      tableName: 'lc_quotations',
      recordId: String(quotationId),
      oldValue: { totalInt: quote.totalInt, validUntil: quote.validUntil },
      newValue: { totalInt, validUntil }
    })

    return { quotationId, oldTotalInt: quote.totalInt, newTotalInt: totalInt, validUntil }
  })()
}

export function convertLcQuotationToOrder(
  sqlite: Database.Database,
  actorUserId: number,
  quotationId: number
) {
  const q = sqlite
    .prepare(
      `SELECT id, quote_number AS quoteNumber, customer_id AS customerId, status,
              valid_until AS validUntil, converted_order_id AS convertedOrderId
       FROM lc_quotations WHERE id = ?`
    )
    .get(quotationId) as
    | {
        id: number
        quoteNumber: string
        customerId: number
        status: string
        validUntil: string
        convertedOrderId: number | null
      }
    | undefined
  if (!q) throw new Error('عرض السعر غير موجود')
  if (q.convertedOrderId) throw new Error('تم تحويل عرض السعر إلى أمر تشغيل مسبقاً')
  // عرض منتهي مينفعش يتحول بسعره القديم — لازم إعادة تسعير بسعر اليوم الأول.
  assertQuoteConvertible(
    sqlite,
    { validUntil: q.validUntil, quoteNumber: q.quoteNumber },
    new Date().toISOString()
  )

  const lines = sqlite
    .prepare(
      `SELECT design_name AS designName, machine_id AS machineId, material_id AS materialId,
              operation, width_mm AS widthMm, height_mm AS heightMm, qty,
              cut_length_mm AS cutLengthMm, engrave_area_cm2 AS engraveAreaCm2
       FROM lc_quotation_lines WHERE quotation_id = ?`
    )
    .all(quotationId) as Array<{
    designName: string
    machineId: number
    materialId: number
    operation: 'cut' | 'engrave' | 'plotter_cut'
    widthMm: number
    heightMm: number
    qty: number
    cutLengthMm: number
    engraveAreaCm2: number
  }>
  if (lines.length === 0) throw new Error('عرض السعر لا يحتوي على بنود')

  const created = createLcOrder(sqlite, actorUserId, {
    sourceType: 'external',
    customerId: q.customerId,
    jobName: `عرض سعر ${q.quoteNumber}`,
    machineId: lines[0]!.machineId,
    priority: 'normal',
    dueDate: q.validUntil,
    lines: lines.map((l) => ({
      designName: l.designName,
      previewImagePath: '',
      operation: l.operation,
      materialId: l.materialId,
      ownerType: 'own',
      widthMm: l.widthMm,
      heightMm: l.heightMm,
      qty: l.qty,
      cutLengthMm: l.cutLengthMm,
      engraveAreaCm2: l.engraveAreaCm2,
      pierceCount: 1,
      allowRotation: true
    }))
  })

  sqlite
    .prepare(
      `UPDATE lc_quotations SET status = 'converted', converted_order_id = ? WHERE id = ?`
    )
    .run(created.orderId, quotationId)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'LC_QUOTATION_CONVERT',
    tableName: 'lc_quotations',
    recordId: String(quotationId),
    newValue: { orderId: created.orderId, orderNumber: created.orderNumber }
  })

  return created
}
