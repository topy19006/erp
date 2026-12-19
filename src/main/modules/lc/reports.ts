import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import { fromMoneyInt } from '@shared/money'
import { mm2ToCm2 } from '@shared/units'
import { listLcMachines } from './master'
import { getLcMaintenanceStatus } from './shopfloor'

export type LcReportKind =
  | 'job_profitability'
  | 'profit_per_machine_hour_customer'
  | 'nesting_efficiency'
  | 'remnant_stock_value'
  | 'material_consumption_sku'
  | 'spoilage_by_reason'
  | 'machine_utilization_life'
  | 'customer_custody_reconciliation'
  | 'internal_vs_external_revenue'

export interface LcReportPayload {
  title: string
  columns: Array<{ key: string; label: string }>
  rows: Array<Record<string, string | number>>
  chartSeries?: Array<{ name: string; value: number }>
}

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? Number(row.value) : fallback
}

export function getLcReportData(
  sqlite: Database.Database,
  role: UserRole,
  kind: LcReportKind
): LcReportPayload {
  const showCost = canViewCostAndProfit(role)

  if (kind === 'job_profitability') {
    const rows = sqlite
      .prepare(
        `SELECT po.order_number AS orderNumber, c.name AS customerName, d.job_name AS jobName,
                po.selling_price_int AS sellInt, d.est_total_cost_int AS estInt,
                COALESCE(
                  (SELECT SUM(s.allocated_cost_int) FROM lc_sheet_shares s WHERE s.production_order_id = po.id),
                  (SELECT SUM(l.actual_cost_int) FROM lc_shopfloor_logs l WHERE l.production_order_id = po.id),
                  0
                ) AS actInt
         FROM production_orders po
         JOIN customers c ON c.id = po.customer_id
         JOIN lc_order_details d ON d.production_order_id = po.id
         WHERE po.department = 'lc'
         ORDER BY po.id DESC`
      )
      .all() as Array<{
      orderNumber: string
      customerName: string
      jobName: string
      sellInt: number
      estInt: number
      actInt: number
    }>
    return {
      title: 'ربحية أوامر القص والنقش (التقديري مقابل الفعلي)',
      columns: [
        { key: 'orderNumber', label: 'رقم الأمر' },
        { key: 'customerName', label: 'العميل' },
        { key: 'jobName', label: 'الشغلانة' },
        { key: 'sellEgp', label: 'سعر البيع (ج.م)' },
        { key: 'estEgp', label: 'التكلفة التقديرية' },
        { key: 'actEgp', label: 'التكلفة الفعلية' },
        { key: 'profitEgp', label: 'الربح' }
      ],
      rows: rows.map((r) => ({
        orderNumber: r.orderNumber,
        customerName: r.customerName,
        jobName: r.jobName,
        sellEgp: fromMoneyInt(r.sellInt).toNumber(),
        estEgp: showCost ? fromMoneyInt(r.estInt).toNumber() : '—',
        actEgp: showCost ? fromMoneyInt(r.actInt).toNumber() : '—',
        profitEgp: showCost ? fromMoneyInt(r.sellInt - (r.actInt || r.estInt)).toNumber() : '—'
      })),
      chartSeries: showCost
        ? rows.slice(0, 10).map((r) => ({
            name: r.orderNumber,
            value: Number(fromMoneyInt(r.actInt || r.estInt))
          }))
        : []
    }
  }

  if (kind === 'profit_per_machine_hour_customer') {
    const rows = sqlite
      .prepare(
        `SELECT c.name AS customerName,
                COUNT(DISTINCT po.id) AS orderCount,
                COALESCE(SUM(po.selling_price_int), 0) AS sellInt,
                COALESCE(SUM(sf.actual_cost_int), 0) AS actInt,
                COALESCE(SUM(sf.actual_minutes_x100), 0) AS minsX100
         FROM production_orders po
         JOIN customers c ON c.id = po.customer_id
         LEFT JOIN lc_shopfloor_logs sf ON sf.production_order_id = po.id
         WHERE po.department = 'lc'
         GROUP BY c.id`
      )
      .all() as Array<{
      customerName: string
      orderCount: number
      sellInt: number
      actInt: number
      minsX100: number
    }>
    return {
      title: 'الربحية لكل ساعة ماكينة ولكل عميل',
      columns: [
        { key: 'customerName', label: 'العميل' },
        { key: 'orderCount', label: 'عدد الأوامر' },
        { key: 'machineHours', label: 'ساعات التشغيل' },
        { key: 'profitEgp', label: 'الربح (ج.م)' },
        { key: 'profitPerHour', label: 'الربح / ساعة' }
      ],
      rows: rows.map((r) => {
        const hrs = new Decimal(r.minsX100).div(100).div(60).toDecimalPlaces(2).toNumber()
        const profit = Number(fromMoneyInt(r.sellInt - r.actInt))
        return {
          customerName: r.customerName,
          orderCount: r.orderCount,
          machineHours: hrs,
          profitEgp: showCost ? profit : '—',
          profitPerHour: showCost && hrs > 0 ? Number((profit / hrs).toFixed(2)) : '—'
        }
      })
    }
  }

  if (kind === 'nesting_efficiency') {
    const rows = sqlite
      .prepare(
        `SELECT s.sheet_number AS sheetNumber, m.name AS materialName,
                s.packing_efficiency_pct_x100 / 100.0 AS effPct,
                s.issued_qty_x100 / 100.0 AS issuedQty,
                (SELECT unit_cost_int FROM v_lc_material_price WHERE material_id = m.id) AS unitCostInt
         FROM lc_sheets s
         JOIN lc_materials m ON m.id = s.material_id
         ORDER BY s.id DESC`
      )
      .all() as Array<{
      sheetNumber: string
      materialName: string
      effPct: number
      issuedQty: number
      unitCostInt: number
    }>
    return {
      title: 'كفاءة التعشيش وتكلفة الخامة المهدرة',
      columns: [
        { key: 'sheetNumber', label: 'رقم اللوح' },
        { key: 'materialName', label: 'الخامة' },
        { key: 'effPct', label: 'كفاءة التعشيش %' },
        { key: 'lostCostEgp', label: 'تكلفة الهدر التقديرية (ج.م)' }
      ],
      rows: rows.map((r) => {
        const totalCost = new Decimal(r.unitCostInt).div(10000).mul(r.issuedQty)
        const lost = totalCost.mul(Math.max(0, 100 - r.effPct)).div(100).toDecimalPlaces(2).toNumber()
        return {
          sheetNumber: r.sheetNumber,
          materialName: r.materialName,
          effPct: Number(r.effPct.toFixed(2)),
          lostCostEgp: showCost ? lost : '—'
        }
      }),
      chartSeries: rows.slice(0, 10).map((r) => ({ name: r.sheetNumber, value: Number(r.effPct.toFixed(1)) }))
    }
  }

  if (kind === 'remnant_stock_value') {
    const creditPct = getSettingNum(sqlite, 'lc_remnant_credit_pct', 60)
    const rows = sqlite
      .prepare(
        `SELECT r.id, m.sku, m.name AS materialName, r.width_mm AS widthMm, r.length_mm AS lengthMm,
                r.owner_type AS ownerType, m.width_mm AS stockWidthMm, m.length_mm AS stockLengthMm,
                m.format_type AS formatType, (SELECT unit_cost_int FROM v_lc_material_price WHERE material_id = m.id) AS unitCostInt
         FROM lc_remnants r
         JOIN lc_materials m ON m.id = r.material_id
         WHERE r.is_usable = 1
         ORDER BY r.id DESC`
      )
      .all() as Array<{
      id: number
      sku: string
      materialName: string
      widthMm: number
      lengthMm: number
      ownerType: string
      stockWidthMm: number
      stockLengthMm: number
      formatType: 'sheet' | 'roll'
      unitCostInt: number
    }>
    return {
      title: 'مخزون البواقي (الفضلات) وقيمته',
      columns: [
        { key: 'id', label: '#' },
        { key: 'sku', label: 'SKU' },
        { key: 'materialName', label: 'الخامة' },
        { key: 'dimensions', label: 'الأبعاد (مم)' },
        { key: 'areaCm2', label: 'المساحة (سم²)' },
        { key: 'ownerType', label: 'الملكية' },
        { key: 'valueEgp', label: 'القيمة التقديرية (ج.م)' }
      ],
      rows: rows.map((r) => {
        const areaCm2 = mm2ToCm2(r.widthMm * r.lengthMm).toDecimalPlaces(2).toNumber()
        const unitAreaCm2 =
          r.formatType === 'sheet'
            ? mm2ToCm2(r.stockWidthMm * r.stockLengthMm).toNumber()
            : mm2ToCm2(r.stockWidthMm * 1000).toNumber()
        const frac = unitAreaCm2 > 0 ? areaCm2 / unitAreaCm2 : 0
        const val =
          r.ownerType === 'customer'
            ? 0
            : new Decimal(r.unitCostInt)
                .div(10000)
                .mul(frac)
                .mul(creditPct)
                .div(100)
                .toDecimalPlaces(2)
                .toNumber()
        return {
          id: r.id,
          sku: r.sku,
          materialName: r.materialName,
          dimensions: `${r.widthMm} × ${r.lengthMm}`,
          areaCm2,
          ownerType: r.ownerType === 'customer' ? 'أمانة عميل' : 'ملك المصنع',
          valueEgp: showCost ? val : '—'
        }
      })
    }
  }

  if (kind === 'material_consumption_sku') {
    const rows = sqlite
      .prepare(
        `SELECT m.sku, m.name AS materialName,
                COALESCE(SUM(sf.used_qty_x100), 0) / 100.0 AS usedQty,
                COALESCE(SUM(sf.spoiled_qty_x100), 0) / 100.0 AS spoiledQty
         FROM lc_materials m
         LEFT JOIN lc_sheets s ON s.material_id = m.id
         LEFT JOIN lc_shopfloor_logs sf ON sf.sheet_id = s.id
         GROUP BY m.id`
      )
      .all() as Array<{ sku: string; materialName: string; usedQty: number; spoiledQty: number }>
    return {
      title: 'استهلاك الخامات حسب SKU',
      columns: [
        { key: 'sku', label: 'SKU' },
        { key: 'materialName', label: 'الخامة' },
        { key: 'usedQty', label: 'المستخدم' },
        { key: 'spoiledQty', label: 'التالف' }
      ],
      rows: rows.map((r) => ({
        sku: r.sku,
        materialName: r.materialName,
        usedQty: Number(r.usedQty.toFixed(2)),
        spoiledQty: Number(r.spoiledQty.toFixed(2))
      }))
    }
  }

  if (kind === 'spoilage_by_reason') {
    const rows = sqlite
      .prepare(
        `SELECT COALESCE(NULLIF(TRIM(spoil_reason), ''), 'غير محدد') AS reason,
                SUM(spoiled_pieces) AS spoiledPieces,
                SUM(spoiled_qty_x100) / 100.0 AS spoiledQty
         FROM lc_shopfloor_logs
         WHERE spoiled_pieces > 0 OR spoiled_qty_x100 > 0
         GROUP BY reason`
      )
      .all() as Array<{ reason: string; spoiledPieces: number; spoiledQty: number }>
    return {
      title: 'الهالك والتالف حسب السبب',
      columns: [
        { key: 'reason', label: 'السبب' },
        { key: 'spoiledPieces', label: 'القطع التالفة' },
        { key: 'spoiledQty', label: 'كمية الخامة التالفة' }
      ],
      rows: rows.map((r) => ({
        reason: r.reason,
        spoiledPieces: r.spoiledPieces,
        spoiledQty: Number(r.spoiledQty.toFixed(2))
      }))
    }
  }

  if (kind === 'machine_utilization_life') {
    const machines = listLcMachines(sqlite)
    const maint = getLcMaintenanceStatus(sqlite)
    return {
      title: 'استغلال الماكينات والعمر المتبقي للمستهلكات',
      columns: [
        { key: 'machineName', label: 'الماكينة' },
        { key: 'tubeHoursUsed', label: 'ساعات الأنبوب المستخدمة' },
        { key: 'tubeHoursRemaining', label: 'المتبقي للأنبوب (ساعة)' },
        { key: 'lensHoursUsed', label: 'ساعات العدسة' },
        { key: 'bladeMetersUsed', label: 'أمتار الشفرة' },
        { key: 'bladeMetersRemaining', label: 'المتبقي للشفرة (متر)' }
      ],
      rows: machines.map((m) => {
        const s = maint.summary.find((x) => x.machineId === m.id)
        const tubeUsed = s?.tubeHours ?? 0
        const lensUsed = s?.lensHours ?? 0
        const bladeUsed = s?.bladeMeters ?? 0
        return {
          machineName: m.name,
          tubeHoursUsed: tubeUsed,
          tubeHoursRemaining:
            m.machineType === 'co2_laser' ? Math.max(0, m.tubeLifeHours - tubeUsed) : '—',
          lensHoursUsed: lensUsed,
          bladeMetersUsed: bladeUsed,
          bladeMetersRemaining:
            m.machineType === 'cutter_plotter' ? Math.max(0, m.bladeLifeMeters - bladeUsed) : '—'
        }
      })
    }
  }

  if (kind === 'customer_custody_reconciliation') {
    const rows = sqlite
      .prepare(
        `SELECT s.sheet_number AS sheetNumber, m.name AS materialName,
                s.issued_qty_x100 / 100.0 AS receivedQty,
                COALESCE(SUM(sf.used_qty_x100), 0) / 100.0 AS usedQty,
                COALESCE(SUM(sf.spoiled_qty_x100), 0) / 100.0 AS wasteQty,
                COALESCE(SUM(sf.remnant_returned_area_cm2_x100), 0) / 100.0 AS remnantCm2
         FROM lc_sheets s
         JOIN lc_materials m ON m.id = s.material_id
         LEFT JOIN lc_shopfloor_logs sf ON sf.sheet_id = s.id
         WHERE s.owner_type = 'customer'
         GROUP BY s.id`
      )
      .all() as Array<{
      sheetNumber: string
      materialName: string
      receivedQty: number
      usedQty: number
      wasteQty: number
      remnantCm2: number
    }>
    return {
      title: 'تسوية عهدة خامات العملاء',
      columns: [
        { key: 'sheetNumber', label: 'المرجع' },
        { key: 'materialName', label: 'الخامة' },
        { key: 'receivedQty', label: 'المستلم' },
        { key: 'usedQty', label: 'المستخدم' },
        { key: 'wasteQty', label: 'الهالك' },
        { key: 'remnantCm2', label: 'البواقي (سم²)' }
      ],
      rows
    }
  }

  // internal_vs_external_revenue
  const extRow = sqlite
    .prepare(
      `SELECT COALESCE(SUM(po.selling_price_int), 0) AS totalInt
       FROM production_orders po
       JOIN lc_order_details d ON d.production_order_id = po.id
       WHERE po.department = 'lc' AND d.source_type = 'external'`
    )
    .get() as { totalInt: number }
  const intRow = sqlite
    .prepare(
      `SELECT COALESCE(SUM(jl.credit_int), 0) AS elimInt
       FROM journal_entries je
       JOIN journal_lines jl ON jl.journal_entry_id = je.id
       JOIN accounts a ON a.id = jl.account_id
       WHERE je.reference_type = 'lc_internal_transfer' AND a.code = '4900'`
    )
    .get() as { elimInt: number }

  const extVal = Number(fromMoneyInt(extRow.totalInt))
  const intVal = Number(fromMoneyInt(intRow.elimInt))
  return {
    title: 'الإيراد الداخلي مقابل الخارجي (مع المقاصة وبدونها)',
    columns: [
      { key: 'category', label: 'البند' },
      { key: 'amountEgp', label: 'القيمة (ج.م)' }
    ],
    rows: [
      { category: 'إيراد العملاء الخارجيين', amountEgp: extVal },
      { category: 'التحويلات الداخلية (قبل المقاصة)', amountEgp: intVal },
      { category: 'إجمالي الإيراد (بدون مقاصة)', amountEgp: Number((extVal + intVal).toFixed(2)) },
      { category: 'صافي الإيراد الخارجي (بعد المقاصة)', amountEgp: extVal }
    ]
  }
}
