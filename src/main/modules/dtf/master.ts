import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { MONEY_SCALE, toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'

export interface DtfPrinterDto {
  id: number
  code: string
  name: string
  printableWidthCm: number
  speedDraftM2Hr: number
  speedNormalM2Hr: number
  speedHighM2Hr: number
  whiteInkMode: boolean
  electricityKw: number
  electricityTariffInt: number
  purchaseCostInt: number
  lifeHours: number
  headCostInt: number
  headLifeM2: number
  monthlyMaintInt: number
  monthlyHours: number
  wasteInkMlPerJob: number
  derivedCostPerHourInt: number
  derivedCostPerM2Int: number
  isExample: boolean
}

export interface DtfConsumableDto {
  id: number
  code: string
  kind: 'film' | 'powder' | 'cmyk_ink' | 'white_ink' | 'cleaning'
  name: string
  itemId: number | null
  itemName: string | null
  widthCm: number
  rollLengthM: number
  unitVolumeMlOrG: number
  effectiveUnitCostInt: number // per m (film) or per bottle/kg
  derivedPerMlOrGInt: number // per ml (ink) or per g (powder)
  isExample: boolean
}

export interface DtfConsumptionRateDto {
  id: number
  qualityMode: 'draft' | 'normal' | 'high'
  cmykMlPerM2: number
  whiteMlPerM2: number
  powderGPerM2: number
  defaultWhiteCoveragePct: number
  inkLossPct: number
  powderLossPct: number
  source: string
  calibratedAt: string
  notes: string
  isExample: boolean
}

export interface DtfPressProfileDto {
  id: number
  code: string
  garmentType: string
  ovenCostPerHourInt: number
  pressTempC: number
  pressSeconds: number
  pressCostPerHourInt: number
  piecesPerHour: number
  isExample: boolean
}

export function listDtfPrinters(sqlite: Database.Database): DtfPrinterDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, code, name, printable_width_cm AS printableWidthCm,
              speed_draft_m2_hr_x100 AS sd, speed_normal_m2_hr_x100 AS sn, speed_high_m2_hr_x100 AS sh,
              white_ink_mode AS whiteInkMode, electricity_kw_x100 AS kwX100,
              COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'dtf_printers' AND l.source_id = dtf_printers.id AND l.component = 'electricity' AND cm.is_active = 1), electricity_tariff_int) AS tariffInt,
              COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'dtf_printers' AND l.source_id = dtf_printers.id AND l.component = 'purchase' AND cm.is_active = 1), purchase_cost_int) AS purchaseInt,
              life_hours AS lifeHours,
              COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'dtf_printers' AND l.source_id = dtf_printers.id AND l.component = 'head' AND cm.is_active = 1), head_cost_int) AS headInt,
              head_life_m2 AS headLifeM2,
              COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'dtf_printers' AND l.source_id = dtf_printers.id AND l.component = 'maintenance' AND cm.is_active = 1), monthly_maint_int) AS maintInt, monthly_hours AS monthlyHours,
              waste_ink_ml_per_job AS wasteMl, is_example AS isExample
       FROM dtf_printers ORDER BY id ASC`
    )
    .all() as Array<{
    id: number
    code: string
    name: string
    printableWidthCm: number
    sd: number
    sn: number
    sh: number
    whiteInkMode: number
    kwX100: number
    tariffInt: number
    purchaseInt: number
    lifeHours: number
    headInt: number
    headLifeM2: number
    maintInt: number
    monthlyHours: number
    wasteMl: number
    isExample: number
  }>

  return rows.map((r) => {
    const elecPerHr = new Decimal(r.kwX100)
      .div(100)
      .times(new Decimal(r.tariffInt).div(MONEY_SCALE))
    const depPerHr =
      r.lifeHours > 0 ? new Decimal(r.purchaseInt).div(MONEY_SCALE).div(r.lifeHours) : new Decimal(0)
    const maintPerHr =
      r.monthlyHours > 0
        ? new Decimal(r.maintInt).div(MONEY_SCALE).div(r.monthlyHours)
        : new Decimal(0)
    const hourlyEgp = elecPerHr.plus(depPerHr).plus(maintPerHr)

    const normalSpeed = r.sn / 100
    const headPerM2 =
      r.headLifeM2 > 0 ? new Decimal(r.headInt).div(MONEY_SCALE).div(r.headLifeM2) : new Decimal(0)
    const perM2Egp =
      normalSpeed > 0 ? hourlyEgp.div(normalSpeed).plus(headPerM2) : headPerM2

    return {
      id: r.id,
      code: r.code,
      name: r.name,
      printableWidthCm: r.printableWidthCm,
      speedDraftM2Hr: r.sd / 100,
      speedNormalM2Hr: normalSpeed,
      speedHighM2Hr: r.sh / 100,
      whiteInkMode: Boolean(r.whiteInkMode),
      electricityKw: r.kwX100 / 100,
      electricityTariffInt: r.tariffInt,
      purchaseCostInt: r.purchaseInt,
      lifeHours: r.lifeHours,
      headCostInt: r.headInt,
      headLifeM2: r.headLifeM2,
      monthlyMaintInt: r.maintInt,
      monthlyHours: r.monthlyHours,
      wasteInkMlPerJob: r.wasteMl,
      derivedCostPerHourInt: toMoneyInt(hourlyEgp),
      derivedCostPerM2Int: toMoneyInt(perM2Egp),
      isExample: Boolean(r.isExample)
    }
  })
}

export function saveDtfPrinter(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    code: string
    name: string
    printableWidthCm: number
    speedDraftM2Hr: number
    speedNormalM2Hr: number
    speedHighM2Hr: number
    whiteInkMode: boolean
    electricityKw: number
    electricityTariff: number
    purchaseCost: number
    lifeHours: number
    headCost: number
    headLifeM2: number
    monthlyMaint: number
    monthlyHours: number
    wasteInkMlPerJob: number
  }
): DtfPrinterDto {
  const vals = [
    input.code.trim(),
    input.name.trim(),
    input.printableWidthCm,
    Math.round(input.speedDraftM2Hr * 100),
    Math.round(input.speedNormalM2Hr * 100),
    Math.round(input.speedHighM2Hr * 100),
    input.whiteInkMode ? 1 : 0,
    Math.round(input.electricityKw * 100),
    toMoneyInt(input.electricityTariff),
    toMoneyInt(input.purchaseCost),
    input.lifeHours,
    toMoneyInt(input.headCost),
    input.headLifeM2,
    toMoneyInt(input.monthlyMaint),
    input.monthlyHours,
    input.wasteInkMlPerJob
  ]

  if (input.id) {
    sqlite
      .prepare(
        `UPDATE dtf_printers
         SET code = ?, name = ?, printable_width_cm = ?, speed_draft_m2_hr_x100 = ?,
             speed_normal_m2_hr_x100 = ?, speed_high_m2_hr_x100 = ?, white_ink_mode = ?,
             electricity_kw_x100 = ?, electricity_tariff_int = ?, purchase_cost_int = ?,
             life_hours = ?, head_cost_int = ?, head_life_m2 = ?, monthly_maint_int = ?,
             monthly_hours = ?, waste_ink_ml_per_job = ?, is_example = 0
         WHERE id = ?`
      )
      .run(...vals, input.id)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'UPDATE',
      tableName: 'dtf_printers',
      recordId: String(input.id),
      newValue: { code: input.code, name: input.name }
    })
    return listDtfPrinters(sqlite).find((x) => x.id === input.id)!
  }

  const info = sqlite
    .prepare(
      `INSERT INTO dtf_printers
       (code, name, printable_width_cm, speed_draft_m2_hr_x100, speed_normal_m2_hr_x100,
        speed_high_m2_hr_x100, white_ink_mode, electricity_kw_x100, electricity_tariff_int,
        purchase_cost_int, life_hours, head_cost_int, head_life_m2, monthly_maint_int,
        monthly_hours, waste_ink_ml_per_job, is_example)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    )
    .run(...vals)
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'dtf_printers',
    recordId: String(id),
    newValue: { code: input.code, name: input.name }
  })
  return listDtfPrinters(sqlite).find((x) => x.id === id)!
}

export function listDtfConsumables(sqlite: Database.Database): DtfConsumableDto[] {
  const rows = sqlite
    .prepare(
      `SELECT c.id, c.code, c.kind, c.name, c.item_id AS itemId, i.name AS itemName,
              c.width_cm AS widthCm, c.roll_length_m AS rollLengthM,
              c.unit_volume_ml_or_g AS unitVol, c.fallback_unit_cost_int AS fallbackInt,
              (SELECT unit_cost_int FROM v_dtf_consumable_price WHERE consumable_id = c.id) AS catalogInt,
              i.avg_cost_int AS itemCostInt, c.is_example AS isExample
       FROM dtf_consumables c
       LEFT JOIN items i ON i.id = c.item_id
       ORDER BY c.kind ASC, c.id ASC`
    )
    .all() as Array<{
    id: number
    code: string
    kind: DtfConsumableDto['kind']
    name: string
    itemId: number | null
    itemName: string | null
    widthCm: number
    rollLengthM: number
    unitVol: number
    fallbackInt: number
    catalogInt: number | null
    itemCostInt: number | null
    isExample: number
  }>

  return rows.map((r) => {
    // الكتالوج الموحّد هو المرجع للسعر؛ المخزون ثم السعر القديم احتياطي فقط
    const effInt =
      r.catalogInt && r.catalogInt > 0
        ? r.catalogInt
        : r.itemCostInt && r.itemCostInt > 0
          ? r.itemCostInt
          : r.fallbackInt
    const perUnit = r.unitVol > 0 ? Math.round(effInt / r.unitVol) : effInt
    return {
      id: r.id,
      code: r.code,
      kind: r.kind,
      name: r.name,
      itemId: r.itemId,
      itemName: r.itemName,
      widthCm: r.widthCm,
      rollLengthM: r.rollLengthM,
      unitVolumeMlOrG: r.unitVol,
      effectiveUnitCostInt: effInt,
      derivedPerMlOrGInt: perUnit,
      isExample: Boolean(r.isExample)
    }
  })
}

export function listDtfConsumptionRates(sqlite: Database.Database): DtfConsumptionRateDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, quality_mode AS qualityMode, cmyk_ml_per_m2_x100 AS cx,
              white_ml_per_m2_x100 AS wx, powder_g_per_m2_x100 AS px,
              default_white_coverage_pct AS defaultWhiteCoveragePct,
              ink_loss_pct_x100 AS ilx, powder_loss_pct_x100 AS plx,
              source, calibrated_at AS calibratedAt, notes, is_example AS isExample
       FROM dtf_consumption_rates ORDER BY id ASC`
    )
    .all() as Array<{
    id: number
    qualityMode: 'draft' | 'normal' | 'high'
    cx: number
    wx: number
    px: number
    defaultWhiteCoveragePct: number
    ilx: number
    plx: number
    source: string
    calibratedAt: string
    notes: string
    isExample: number
  }>

  return rows.map((r) => ({
    id: r.id,
    qualityMode: r.qualityMode,
    cmykMlPerM2: r.cx / 100,
    whiteMlPerM2: r.wx / 100,
    powderGPerM2: r.px / 100,
    defaultWhiteCoveragePct: r.defaultWhiteCoveragePct,
    inkLossPct: r.ilx / 100,
    powderLossPct: r.plx / 100,
    source: r.source,
    calibratedAt: r.calibratedAt,
    notes: r.notes,
    isExample: Boolean(r.isExample)
  }))
}

export function saveDtfConsumptionRate(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    qualityMode: 'draft' | 'normal' | 'high'
    cmykMlPerM2: number
    whiteMlPerM2: number
    powderGPerM2: number
    defaultWhiteCoveragePct: number
    inkLossPct: number
    powderLossPct: number
    source: string
    calibratedAt: string
    notes: string
  }
): DtfConsumptionRateDto {
  sqlite
    .prepare(
      `INSERT INTO dtf_consumption_rates
       (quality_mode, cmyk_ml_per_m2_x100, white_ml_per_m2_x100, powder_g_per_m2_x100,
        default_white_coverage_pct, ink_loss_pct_x100, powder_loss_pct_x100, source, calibrated_at, notes, is_example)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(quality_mode) DO UPDATE SET
         cmyk_ml_per_m2_x100 = excluded.cmyk_ml_per_m2_x100,
         white_ml_per_m2_x100 = excluded.white_ml_per_m2_x100,
         powder_g_per_m2_x100 = excluded.powder_g_per_m2_x100,
         default_white_coverage_pct = excluded.default_white_coverage_pct,
         ink_loss_pct_x100 = excluded.ink_loss_pct_x100,
         powder_loss_pct_x100 = excluded.powder_loss_pct_x100,
         source = excluded.source,
         calibrated_at = excluded.calibrated_at,
         notes = excluded.notes,
         is_example = 0`
    )
    .run(
      input.qualityMode,
      Math.round(input.cmykMlPerM2 * 100),
      Math.round(input.whiteMlPerM2 * 100),
      Math.round(input.powderGPerM2 * 100),
      input.defaultWhiteCoveragePct,
      Math.round(input.inkLossPct * 100),
      Math.round(input.powderLossPct * 100),
      input.source.trim(),
      input.calibratedAt,
      input.notes.trim()
    )

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'UPDATE',
    tableName: 'dtf_consumption_rates',
    recordId: input.qualityMode,
    newValue: input
  })
  return listDtfConsumptionRates(sqlite).find((r) => r.qualityMode === input.qualityMode)!
}

export function listDtfPressProfiles(sqlite: Database.Database): DtfPressProfileDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, code, garment_type AS garmentType, oven_cost_per_hour_int AS ovenCostPerHourInt,
              press_temp_c AS pressTempC, press_seconds AS pressSeconds,
              press_cost_per_hour_int AS pressCostPerHourInt, pieces_per_hour AS piecesPerHour,
              is_example AS isExample
       FROM dtf_press_profiles ORDER BY id ASC`
    )
    .all() as Array<{
    id: number
    code: string
    garmentType: string
    ovenCostPerHourInt: number
    pressTempC: number
    pressSeconds: number
    pressCostPerHourInt: number
    piecesPerHour: number
    isExample: number
  }>

  return rows.map((r) => ({ ...r, isExample: Boolean(r.isExample) }))
}
