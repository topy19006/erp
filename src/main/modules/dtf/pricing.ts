import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import { MONEY_SCALE, toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { buildDtfEngineInputFromDb, calculateDtfCost, type DtfQualityMode } from './costEngine'
import { createDtfOrderV2 } from './orders'

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? Number(row.value) : fallback
}

export interface DtfPricingTierDto {
  id: number
  tierKind: 'by_meter' | 'by_transfer_band' | 'by_pressed_piece'
  name: string
  rollWidthCm: number
  minQtyOrCm2: number
  maxQtyOrCm2: number
  unitPriceInt: number
  isExample: boolean
}

export function listDtfPricingTiers(sqlite: Database.Database): DtfPricingTierDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, tier_kind AS tierKind, name, roll_width_cm AS rollWidthCm,
              min_qty_or_cm2 AS minQtyOrCm2, max_qty_or_cm2 AS maxQtyOrCm2,
              unit_price_int AS unitPriceInt, is_example AS isExample
       FROM dtf_pricing_tiers ORDER BY tier_kind ASC, min_qty_or_cm2 ASC`
    )
    .all() as Array<Omit<DtfPricingTierDto, 'isExample'> & { isExample: number }>
  return rows.map((r) => ({ ...r, isExample: Boolean(r.isExample) }))
}

export function saveDtfPricingTier(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    tierKind: 'by_meter' | 'by_transfer_band' | 'by_pressed_piece'
    name: string
    rollWidthCm: number
    minQtyOrCm2: number
    maxQtyOrCm2: number
    unitPrice: number
  }
): DtfPricingTierDto {
  const priceInt = toMoneyInt(input.unitPrice)
  if (input.id) {
    sqlite
      .prepare(
        `UPDATE dtf_pricing_tiers
         SET tier_kind = ?, name = ?, roll_width_cm = ?, min_qty_or_cm2 = ?,
             max_qty_or_cm2 = ?, unit_price_int = ?, is_example = 0
         WHERE id = ?`
      )
      .run(
        input.tierKind,
        input.name.trim(),
        input.rollWidthCm,
        input.minQtyOrCm2,
        input.maxQtyOrCm2,
        priceInt,
        input.id
      )
    return listDtfPricingTiers(sqlite).find((x) => x.id === input.id)!
  }

  const info = sqlite
    .prepare(
      `INSERT INTO dtf_pricing_tiers
       (tier_kind, name, roll_width_cm, min_qty_or_cm2, max_qty_or_cm2, unit_price_int, is_example)
       VALUES (?, ?, ?, ?, ?, ?, 0)`
    )
    .run(
      input.tierKind,
      input.name.trim(),
      input.rollWidthCm,
      input.minQtyOrCm2,
      input.maxQtyOrCm2,
      priceInt
    )
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'dtf_pricing_tiers',
    recordId: String(id),
    newValue: input
  })
  return listDtfPricingTiers(sqlite).find((x) => x.id === id)!
}

export function saveCustomerPricingOverride(
  sqlite: Database.Database,
  actorUserId: number,
  input: { customerId: number; discountPct: number; customPricePerMeter?: number | null }
) {
  sqlite
    .prepare(`DELETE FROM dtf_customer_pricing_overrides WHERE customer_id = ?`)
    .run(input.customerId)
  sqlite
    .prepare(
      `INSERT INTO dtf_customer_pricing_overrides (customer_id, discount_pct_x100, custom_price_per_meter_int)
       VALUES (?, ?, ?)`
    )
    .run(
      input.customerId,
      Math.round(input.discountPct * 100),
      input.customPricePerMeter != null ? toMoneyInt(input.customPricePerMeter) : null
    )
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'UPSERT',
    tableName: 'dtf_customer_pricing_overrides',
    recordId: String(input.customerId),
    newValue: input
  })
}

export interface DtfCommercialPriceRequest {
  customerId?: number | null
  pricingMode: 'by_meter' | 'by_transfer_band' | 'by_pressed_piece'
  qualityMode: DtfQualityMode
  rollWidthCm: number
  isRush: boolean
  isSpecialFilm: boolean
  includeSetupFee: boolean
  manualTotalPrice?: number | null
  designs: Array<{
    designName: string
    widthCm: number
    heightCm: number
    qty: number
  }>
}

export function calculateDtfCommercialPrice(
  sqlite: Database.Database,
  role: UserRole,
  req: DtfCommercialPriceRequest
) {
  const showCost = canViewCostAndProfit(role)
  const engineInput = buildDtfEngineInputFromDb(sqlite, {
    qualityMode: req.qualityMode,
    includePressing: req.pricingMode === 'by_pressed_piece',
    blanksSource: 'customer',
    isRush: req.isRush,
    isSpecialFilm: req.isSpecialFilm,
    sellingPriceTotal: 0,
    designs: req.designs.map((d, idx) => ({
      designKey: `P${idx + 1}`,
      orderRef: 'QUOTE',
      name: d.designName,
      widthCm: d.widthCm,
      heightCm: d.heightCm,
      qty: d.qty,
      allowRotation: true
    }))
  })
  const costRes = calculateDtfCost(engineInput)

  const tiers = listDtfPricingTiers(sqlite).filter((t) => t.tierKind === req.pricingMode)
  const totalQty = req.designs.reduce((acc, d) => acc + d.qty, 0)
  const avgAreaCm2 =
    totalQty > 0
      ? Math.round(
          req.designs.reduce((acc, d) => acc + d.widthCm * d.heightCm * d.qty, 0) / totalQty
        )
      : 100
  const lookupMetric =
    req.pricingMode === 'by_meter'
      ? Math.max(1, Math.ceil(costRes.grossFilmLengthM))
      : req.pricingMode === 'by_transfer_band'
        ? avgAreaCm2
        : totalQty

  const matchedTier =
    tiers.find(
      (t) =>
        t.rollWidthCm === req.rollWidthCm &&
        lookupMetric >= t.minQtyOrCm2 &&
        lookupMetric <= t.maxQtyOrCm2
    ) ??
    tiers.find((t) => lookupMetric >= t.minQtyOrCm2 && lookupMetric <= t.maxQtyOrCm2) ??
    tiers[0]

  const unitQty = req.pricingMode === 'by_meter' ? costRes.grossFilmLengthM : totalQty
  let baseUnitPriceInt = matchedTier?.unitPriceInt ?? 2000000

  // Customer override
  let discountPct = 0
  if (req.customerId) {
    const ov = sqlite
      .prepare(
        `SELECT discount_pct_x100 AS discX100, custom_price_per_meter_int AS custMeterInt
         FROM dtf_customer_pricing_overrides WHERE customer_id = ?`
      )
      .get(req.customerId) as { discX100: number; custMeterInt: number | null } | undefined
    if (ov) {
      discountPct = ov.discX100 / 100
      if (req.pricingMode === 'by_meter' && ov.custMeterInt) {
        baseUnitPriceInt = ov.custMeterInt
      }
    }
  }

  let subtotalEgp = new Decimal(baseUnitPriceInt)
    .div(MONEY_SCALE)
    .times(unitQty)
    .times(1 - discountPct / 100)

  if (req.includeSetupFee) {
    subtotalEgp = subtotalEgp.plus(getSettingNum(sqlite, 'dtf_setup_artwork_fee_egp', 50))
  }
  if (req.isRush) {
    subtotalEgp = subtotalEgp.times(1 + getSettingNum(sqlite, 'dtf_rush_surcharge_pct', 15) / 100)
  }
  if (req.isSpecialFilm) {
    subtotalEgp = subtotalEgp.times(
      1 + getSettingNum(sqlite, 'dtf_special_film_surcharge_pct', 20) / 100
    )
  }

  const minCharge = getSettingNum(sqlite, 'dtf_min_order_charge_egp', 150)
  const minChargeApplied = req.manualTotalPrice == null && subtotalEgp.lt(minCharge)
  if (minChargeApplied) {
    subtotalEgp = new Decimal(minCharge)
  }

  const finalSubtotalInt =
    req.manualTotalPrice != null ? toMoneyInt(req.manualTotalPrice) : toMoneyInt(subtotalEgp)

  const vatRate = getSettingNum(sqlite, 'vat_rate_pct', 14)
  const vatInt = toMoneyInt(new Decimal(finalSubtotalInt).div(MONEY_SCALE).times(vatRate / 100))
  const totalWithVatInt = finalSubtotalInt + vatInt

  const targetMarginPct = getSettingNum(sqlite, 'dtf_target_margin_pct', 35)
  const minMarginPct = getSettingNum(sqlite, 'dtf_min_margin_pct', 15)
  const costEgp = new Decimal(costRes.estimatedCostInt).div(MONEY_SCALE)
  const suggestedPriceEgp =
    targetMarginPct < 100 ? costEgp.div(1 - targetMarginPct / 100) : costEgp.times(2)
  const suggestedPriceInt = toMoneyInt(suggestedPriceEgp)

  const actualMarginPct =
    finalSubtotalInt > 0
      ? new Decimal(finalSubtotalInt - costRes.estimatedCostInt)
          .div(finalSubtotalInt)
          .times(100)
          .toDecimalPlaces(2)
          .toNumber()
      : 0

  const belowCostWarning = finalSubtotalInt < costRes.estimatedCostInt
  const lowMarginWarning = !belowCostWarning && actualMarginPct < minMarginPct

  const breakMargins = tiers.map((t) => {
    const breakRevInt =
      req.pricingMode === 'by_meter'
        ? Math.round((t.unitPriceInt / MONEY_SCALE) * costRes.grossFilmLengthM * MONEY_SCALE)
        : t.unitPriceInt * totalQty
    const mPct =
      breakRevInt > 0
        ? new Decimal(breakRevInt - costRes.estimatedCostInt)
            .div(breakRevInt)
            .times(100)
            .toDecimalPlaces(2)
            .toNumber()
        : 0
    return {
      tierName: t.name,
      unitPriceInt: t.unitPriceInt,
      marginPct: showCost ? mPct : null
    }
  })

  return {
    matchedTierName: matchedTier?.name ?? 'سعر مخصص',
    minChargeApplied,
    subtotalInt: finalSubtotalInt,
    vatInt,
    totalWithVatInt,
    belowCostWarning,
    lowMarginWarning,
    estimatedCostInt: showCost ? costRes.estimatedCostInt : null,
    suggestedPriceInt: showCost ? suggestedPriceInt : null,
    marginPct: showCost ? actualMarginPct : null,
    breakMargins,
    frozenCostSnapshotJson: JSON.stringify(costRes)
  }
}

function nextQuoteNumber(sqlite: Database.Database, year?: number): string {
  const yr = year ?? new Date().getFullYear()
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(quote_number, 12) AS INTEGER)), 0) + 1 AS nextSeq
       FROM dtf_quotations WHERE quote_number LIKE ?`
    )
    .get(`QT-DTF-${yr}-%`) as { nextSeq: number }
  return `QT-DTF-${yr}-${String(row.nextSeq).padStart(4, '0')}`
}

export function createDtfQuotation(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    customerId: number
    quoteDate: string
    validUntil: string
    notes: string
    lines: Array<{
      description: string
      pricingRequest: DtfCommercialPriceRequest
    }>
  }
) {
  if (input.lines.length === 0) throw new Error('يجب إضافة بند واحد على الأقل لعرض السعر')

  const tx = sqlite.transaction(() => {
    const quoteNumber = nextQuoteNumber(sqlite, Number(input.quoteDate.slice(0, 4)))
    const now = new Date().toISOString()

    const qInfo = sqlite
      .prepare(
        `INSERT INTO dtf_quotations
         (quote_number, customer_id, quote_date, valid_until, status, subtotal_int, vat_int, total_int, notes, created_at)
         VALUES (?, ?, ?, ?, 'draft', 0, 0, 0, ?, ?)`
      )
      .run(quoteNumber, input.customerId, input.quoteDate, input.validUntil, input.notes, now)
    const quotationId = Number(qInfo.lastInsertRowid)

    let subtotalInt = 0
    let vatInt = 0
    let totalInt = 0

    const insLine = sqlite.prepare(
      `INSERT INTO dtf_quotation_lines
       (quotation_id, description, service_type, qty, unit_price_int, line_total_int, frozen_cost_snapshot_json, input_payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )

    for (const ln of input.lines) {
      const priced = calculateDtfCommercialPrice(sqlite, 'admin', {
        ...ln.pricingRequest,
        customerId: input.customerId
      })
      const qty = ln.pricingRequest.designs.reduce((acc, d) => acc + d.qty, 0)
      const unitPriceInt = qty > 0 ? Math.round(priced.subtotalInt / qty) : priced.subtotalInt
      const svc = ln.pricingRequest.pricingMode === 'by_pressed_piece' ? 'pressing' : 'film_only'

      insLine.run(
        quotationId,
        ln.description,
        svc,
        qty,
        unitPriceInt,
        priced.subtotalInt,
        priced.frozenCostSnapshotJson,
        JSON.stringify(ln.pricingRequest)
      )
      subtotalInt += priced.subtotalInt
      vatInt += priced.vatInt
      totalInt += priced.totalWithVatInt
    }

    sqlite
      .prepare(`UPDATE dtf_quotations SET subtotal_int = ?, vat_int = ?, total_int = ? WHERE id = ?`)
      .run(subtotalInt, vatInt, totalInt, quotationId)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE',
      tableName: 'dtf_quotations',
      recordId: String(quotationId),
      newValue: { quoteNumber, totalInt }
    })

    return getDtfQuotationDetail(sqlite, role, quotationId)
  })

  return tx()
}

export function listDtfQuotations(sqlite: Database.Database) {
  return sqlite
    .prepare(
      `SELECT q.id, q.quote_number AS quoteNumber, q.customer_id AS customerId,
              c.name AS customerName, q.quote_date AS quoteDate, q.valid_until AS validUntil,
              q.status, q.subtotal_int AS subtotalInt, q.vat_int AS vatInt, q.total_int AS totalInt,
              q.converted_order_id AS convertedOrderId, q.notes
       FROM dtf_quotations q
       JOIN customers c ON c.id = q.customer_id
       ORDER BY q.id DESC`
    )
    .all() as Array<{
    id: number
    quoteNumber: string
    customerId: number
    customerName: string
    quoteDate: string
    validUntil: string
    status: string
    subtotalInt: number
    vatInt: number
    totalInt: number
    convertedOrderId: number | null
    notes: string
  }>
}

export function getDtfQuotationDetail(sqlite: Database.Database, role: UserRole, quotationId: number) {
  const showCost = canViewCostAndProfit(role)
  const quote = sqlite
    .prepare(
      `SELECT q.id, q.quote_number AS quoteNumber, q.customer_id AS customerId,
              c.name AS customerName, q.quote_date AS quoteDate, q.valid_until AS validUntil,
              q.status, q.subtotal_int AS subtotalInt, q.vat_int AS vatInt, q.total_int AS totalInt,
              q.converted_order_id AS convertedOrderId, q.notes
       FROM dtf_quotations q
       JOIN customers c ON c.id = q.customer_id
       WHERE q.id = ?`
    )
    .get(quotationId) as
    | {
        id: number
        quoteNumber: string
        customerId: number
        customerName: string
        quoteDate: string
        validUntil: string
        status: string
        subtotalInt: number
        vatInt: number
        totalInt: number
        convertedOrderId: number | null
        notes: string
      }
    | undefined
  if (!quote) throw new Error('عرض السعر غير موجود')

  const lines = sqlite
    .prepare(
      `SELECT id, description, service_type AS serviceType, qty, unit_price_int AS unitPriceInt,
              line_total_int AS lineTotalInt, frozen_cost_snapshot_json AS frozenCostSnapshotJson,
              input_payload_json AS inputPayloadJson
       FROM dtf_quotation_lines WHERE quotation_id = ? ORDER BY id ASC`
    )
    .all(quotationId) as Array<{
    id: number
    description: string
    serviceType: 'film_only' | 'pressing'
    qty: number
    unitPriceInt: number
    lineTotalInt: number
    frozenCostSnapshotJson: string
    inputPayloadJson: string
  }>

  return {
    ...quote,
    lines: lines.map((l) => ({
      ...l,
      frozenCostSnapshotJson: showCost ? l.frozenCostSnapshotJson : '{}'
    }))
  }
}

export function convertQuotationToDtfOrder(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  quotationId: number
) {
  const quote = getDtfQuotationDetail(sqlite, 'admin', quotationId)
  if (quote.convertedOrderId) {
    throw new Error('تم تحويل عرض السعر إلى أمر DTF مسبقاً')
  }
  const firstLine = quote.lines[0]
  if (!firstLine) throw new Error('عرض السعر لا يحتوي على بنود')
  const payload = JSON.parse(firstLine.inputPayloadJson) as DtfCommercialPriceRequest

  const order = createDtfOrderV2(sqlite, actorUserId, role, {
    serviceType: firstLine.serviceType,
    sourceType: 'external',
    customerId: quote.customerId,
    jobName: firstLine.description,
    qualityMode: payload.qualityMode ?? 'normal',
    whiteInkMode: true,
    priority: payload.isRush ? 'urgent' : 'normal',
    shiftName: 'صباحي',
    supervisorName: '',
    startDate: quote.quoteDate,
    dueDate: quote.validUntil,
    isRush: Boolean(payload.isRush),
    isSpecialFilm: Boolean(payload.isSpecialFilm),
    sellingPriceTotal: quote.subtotalInt / MONEY_SCALE,
    approveImmediately: true,
    designs: (payload.designs ?? []).map((d) => ({
      designName: d.designName,
      imagePath: '',
      widthCm: d.widthCm,
      heightCm: d.heightCm,
      qty: d.qty,
      allowRotation: true,
      customerApproved: true,
      notes: ''
    }))
  })

  sqlite
    .prepare(`UPDATE dtf_quotations SET status = 'converted', converted_order_id = ? WHERE id = ?`)
    .run(order.id, quotationId)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CONVERT_QUOTATION',
    tableName: 'dtf_quotations',
    recordId: String(quotationId),
    newValue: { orderId: order.id, orderNumber: order.orderNumber }
  })

  return order
}
