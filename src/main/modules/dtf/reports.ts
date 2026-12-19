import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import { fromMoneyInt, fromQtyInt } from '@shared/money'
import { packDtfGangSheet } from './nesting'

export type DtfReportKind =
  | 'order_profit'
  | 'profit_per_meter_customer'
  | 'packing_efficiency'
  | 'ink_powder_consumption'
  | 'spoiled_by_reason'
  | 'printer_cost_trend'
  | 'film_roll_usage'
  | 'customer_garment_reconciliation'
  | 'internal_vs_external_revenue'

export interface DtfReportPayload {
  title: string
  columns: Array<{ key: string; label: string }>
  rows: Array<Record<string, string | number>>
}

export function getDtfReportData(
  sqlite: Database.Database,
  role: UserRole,
  kind: DtfReportKind
): DtfReportPayload {
  const showCost = canViewCostAndProfit(role)

  if (kind === 'order_profit') {
    const rows = sqlite
      .prepare(
        `SELECT po.order_number AS orderNumber, c.name AS customerName, dod.service_type AS serviceType,
                po.selling_price_int AS sellInt, po.estimated_cost_int AS estInt,
                po.actual_cost_int AS actInt, po.profit_int AS profInt, dod.has_actual_data AS hasActual
         FROM production_orders po
         JOIN customers c ON c.id = po.customer_id
         JOIN dtf_order_details dod ON dod.production_order_id = po.id
         WHERE po.department = 'dtf' AND po.deleted_at IS NULL
         ORDER BY po.id DESC`
      )
      .all() as Array<{
      orderNumber: string
      customerName: string
      serviceType: string
      sellInt: number
      estInt: number
      actInt: number
      profInt: number
      hasActual: number
    }>
    return {
      title: 'تقرير ربحية أوامر DTF (تقديري مقابل فعلي)',
      columns: [
        { key: 'orderNumber', label: 'رقم الأمر' },
        { key: 'customerName', label: 'العميل' },
        { key: 'serviceType', label: 'الخدمة' },
        { key: 'sellingPrice', label: 'قيمة البيع' },
        { key: 'estimatedCost', label: 'التقديري' },
        { key: 'actualCost', label: 'الفعلي' },
        { key: 'profit', label: 'الربح' }
      ],
      rows: rows.map((r) => ({
        orderNumber: r.orderNumber,
        customerName: r.customerName,
        serviceType: r.serviceType,
        sellingPrice: showCost ? fromMoneyInt(r.sellInt).toNumber() : '-',
        estimatedCost: showCost ? fromMoneyInt(r.estInt).toNumber() : '-',
        actualCost: showCost && r.hasActual ? fromMoneyInt(r.actInt).toNumber() : '—',
        profit: showCost ? fromMoneyInt(r.profInt).toNumber() : '-'
      }))
    }
  }

  if (kind === 'profit_per_meter_customer') {
    const rows = sqlite
      .prepare(
        `SELECT c.name AS customerName,
                COUNT(po.id) AS orderCount,
                COALESCE(SUM(dod.linear_meters_int), 0) AS metersInt,
                COALESCE(SUM(po.profit_int), 0) AS profitInt
         FROM production_orders po
         JOIN customers c ON c.id = po.customer_id
         JOIN dtf_order_details dod ON dod.production_order_id = po.id
         WHERE po.department = 'dtf' AND po.deleted_at IS NULL
         GROUP BY po.customer_id`
      )
      .all() as Array<{
      customerName: string
      orderCount: number
      metersInt: number
      profitInt: number
    }>
    return {
      title: 'الربح لكل متر ولكل عميل (DTF)',
      columns: [
        { key: 'customerName', label: 'العميل' },
        { key: 'orderCount', label: 'عدد الأوامر' },
        { key: 'meters', label: 'الأمتار (م)' },
        { key: 'totalProfit', label: 'إجمالي الربح' },
        { key: 'profitPerMeter', label: 'الربح / متر' }
      ],
      rows: rows.map((r) => {
        const m = fromQtyInt(r.metersInt).toNumber()
        const prof = fromMoneyInt(r.profitInt).toNumber()
        return {
          customerName: r.customerName,
          orderCount: r.orderCount,
          meters: m,
          totalProfit: showCost ? prof : '-',
          profitPerMeter: showCost && m > 0 ? Number((prof / m).toFixed(2)) : '-'
        }
      })
    }
  }

  if (kind === 'packing_efficiency') {
    const sheets = sqlite
      .prepare(
        `SELECT s.id, s.sheet_number AS sheetNumber, s.created_at AS createdAt,
                s.roll_width_cm AS rollWidthCm, s.planned_length_m_int AS plannedMInt,
                COALESCE(SUM(dso.design_area_m2_x10000), 0) AS designAreaX10000
         FROM dtf_sheets s
         LEFT JOIN dtf_sheet_orders dso ON dso.sheet_id = s.id
         GROUP BY s.id
         ORDER BY s.id ASC`
      )
      .all() as Array<{
      id: number
      sheetNumber: string
      createdAt: string
      rollWidthCm: number
      plannedMInt: number
      designAreaX10000: number
    }>
    const filmPriceRow = sqlite
      .prepare(`SELECT unit_cost_int AS priceInt FROM v_dtf_consumable_price WHERE consumable_id = (SELECT id FROM dtf_consumables WHERE kind = 'film' LIMIT 1)`)
      .get() as { priceInt: number } | undefined
    const filmPriceEgp = fromMoneyInt(filmPriceRow?.priceInt ?? 450000).toNumber()

    return {
      title: 'كفاءة التعشيش حسب الشيت وتكلفة الفيلم المفقود',
      columns: [
        { key: 'sheetNumber', label: 'رقم الشيت' },
        { key: 'date', label: 'التاريخ' },
        { key: 'plannedM', label: 'الطول (م)' },
        { key: 'designAreaM2', label: 'مساحة التصاميم (م²)' },
        { key: 'filmAreaM2', label: 'مساحة الفيلم (م²)' },
        { key: 'efficiencyPct', label: 'الكفاءة %' },
        { key: 'lostFilmCost', label: 'تكلفة الفاقد' }
      ],
      rows: sheets.map((s) => {
        const lenM = s.plannedMInt / 1000
        const filmAreaM2 = Number(((s.rollWidthCm / 100) * lenM).toFixed(4))
        let designAreaM2 = s.designAreaX10000 / 10000
        if (designAreaM2 === 0 && lenM > 0) {
          // fallback if sheet has linked designs
          const ds = sqlite
            .prepare(
              `SELECT d.design_name AS name, d.width_cm AS widthCm, d.height_cm AS heightCm, d.qty
               FROM dtf_sheet_orders dso
               JOIN dtf_order_designs d ON d.production_order_id = dso.production_order_id
               WHERE dso.sheet_id = ?`
            )
            .all(s.id) as Array<{ name: string; widthCm: number; heightCm: number; qty: number }>
          if (ds.length > 0) {
            const nest = packDtfGangSheet({
              designs: ds.map((d, i) => ({
                designKey: `S${i}`,
                orderRef: s.sheetNumber,
                name: d.name,
                widthCm: d.widthCm,
                heightCm: d.heightCm,
                qty: d.qty,
                allowRotation: true
              })),
              rollWidthCm: s.rollWidthCm,
              sideMarginCm: 1,
              topBottomMarginCm: 1.5,
              gapCm: 0.5,
              maxSheetLengthM: 10
            })
            designAreaM2 = nest.totalPrintedDesignAreaM2
          }
        }
        const effPct =
          filmAreaM2 > 0 ? Number(((designAreaM2 / filmAreaM2) * 100).toFixed(2)) : 0
        const lostRatio = Math.max(0, 1 - effPct / 100)
        const lostCost = Number((lenM * lostRatio * filmPriceEgp).toFixed(2))
        return {
          sheetNumber: s.sheetNumber,
          date: s.createdAt.slice(0, 10),
          plannedM: lenM,
          designAreaM2,
          filmAreaM2,
          efficiencyPct: effPct,
          lostFilmCost: showCost ? lostCost : '-'
        }
      })
    }
  }

  if (kind === 'ink_powder_consumption') {
    const rows = sqlite
      .prepare(
        `SELECT s.sheet_number AS sheetNumber, s.quality_mode AS qualityMode,
                COALESCE(SUM(sl.cmyk_ink_ml), 0) AS cmykMl,
                COALESCE(SUM(sl.white_ink_ml), 0) AS whiteMl,
                COALESCE(SUM(sl.powder_out_g - sl.powder_returned_g), 0) AS netPowderG,
                COALESCE(SUM(sl.meters_printed_int), 0) / 1000.0 AS printedM,
                s.roll_width_cm AS rollWidthCm
         FROM dtf_sheets s
         LEFT JOIN dtf_sheet_logs sl ON sl.sheet_id = s.id
         GROUP BY s.id`
      )
      .all() as Array<{
      sheetNumber: string
      qualityMode: string
      cmykMl: number
      whiteMl: number
      netPowderG: number
      printedM: number
      rollWidthCm: number
    }>
    return {
      title: 'استهلاك الأحبار والبودرة (المخطط مقابل الفعلي)',
      columns: [
        { key: 'sheetNumber', label: 'الشيت' },
        { key: 'qualityMode', label: 'الجودة' },
        { key: 'printedM', label: 'المطبوع (م)' },
        { key: 'actualCmykMl', label: 'CMYK فعلي (مل)' },
        { key: 'actualWhiteMl', label: 'أبيض فعلي (مل)' },
        { key: 'actualPowderG', label: 'بودرة فعلية (جم)' }
      ],
      rows: rows.map((r) => ({
        sheetNumber: r.sheetNumber,
        qualityMode: r.qualityMode,
        printedM: Number(r.printedM.toFixed(2)),
        actualCmykMl: r.cmykMl,
        actualWhiteMl: r.whiteMl,
        actualPowderG: r.netPowderG
      }))
    }
  }

  if (kind === 'spoiled_by_reason') {
    const rows = sqlite
      .prepare(
        `SELECT CASE WHEN trim(spoil_reason) = '' THEN 'غير محدد' ELSE spoil_reason END AS reason,
                COALESCE(SUM(meters_spoiled_int), 0) / 1000.0 AS spoiledM
         FROM dtf_sheet_logs
         WHERE meters_spoiled_int > 0
         GROUP BY reason`
      )
      .all() as Array<{ reason: string; spoiledM: number }>
    return {
      title: 'الأمتار التالفة حسب السبب (DTF)',
      columns: [
        { key: 'reason', label: 'السبب' },
        { key: 'spoiledM', label: 'الأمتار التالفة (م)' }
      ],
      rows: rows.map((r) => ({ reason: r.reason, spoiledM: Number(r.spoiledM.toFixed(3)) }))
    }
  }

  if (kind === 'printer_cost_trend') {
    const rows = sqlite
      .prepare(
        `SELECT substr(sl.work_date, 1, 7) AS month,
                COALESCE(SUM(sl.meters_printed_int), 0) / 1000.0 AS printedM,
                COALESCE(SUM(sl.cmyk_ink_ml + sl.white_ink_ml), 0) AS totalInkMl
         FROM dtf_sheet_logs sl
         GROUP BY month ORDER BY month ASC`
      )
      .all() as Array<{ month: string; printedM: number; totalInkMl: number }>
    return {
      title: 'تكلفة وأداء الطابعة للمتر المربع عبر الزمن',
      columns: [
        { key: 'month', label: 'الشهر' },
        { key: 'printedM', label: 'الأمتار المطبوعة' },
        { key: 'totalInkMl', label: 'إجمالي الحبر (مل)' }
      ],
      rows
    }
  }

  if (kind === 'film_roll_usage') {
    const rolls = sqlite
      .prepare(
        `SELECT fr.roll_code AS rollCode, i.name AS itemName,
                fr.initial_qty_int AS initInt, fr.remaining_qty_int AS remInt, fr.status
         FROM fabric_rolls fr
         JOIN items i ON i.id = fr.item_id
         ORDER BY fr.id DESC`
      )
      .all() as Array<{
      rollCode: string
      itemName: string
      initInt: number
      remInt: number
      status: string
    }>
    return {
      title: 'رصيد واستخدام رولات الفيلم',
      columns: [
        { key: 'rollCode', label: 'كود الرول' },
        { key: 'itemName', label: 'الصنف' },
        { key: 'initialM', label: 'الأولي (م)' },
        { key: 'remainingM', label: 'المتبقي (م)' },
        { key: 'status', label: 'الحالة' }
      ],
      rows: rolls.map((r) => ({
        rollCode: r.rollCode,
        itemName: r.itemName,
        initialM: fromQtyInt(r.initInt).toNumber(),
        remainingM: fromQtyInt(r.remInt).toNumber(),
        status: r.status
      }))
    }
  }

  if (kind === 'customer_garment_reconciliation') {
    const custRows = sqlite
      .prepare(
        `SELECT c.name AS customerName,
                i.sku AS itemSku,
                i.name AS itemName,
                COALESCE(SUM(CASE WHEN sm.movement_type = 'customer_receipt' THEN sm.qty_int ELSE 0 END), 0) AS receivedInt,
                COALESCE(SUM(CASE WHEN sm.movement_type = 'issue_to_order' THEN sm.qty_int ELSE 0 END), 0) AS issuedInt,
                COALESCE(SUM(CASE WHEN sm.movement_type = 'customer_return' THEN sm.qty_int ELSE 0 END), 0) AS returnedInt,
                COALESCE(SUM(CASE WHEN sm.movement_type = 'waste' THEN sm.qty_int ELSE 0 END), 0) AS wasteInt
         FROM stock_movements sm
         JOIN customers c ON c.id = sm.owner_customer_id
         JOIN items i ON i.id = sm.item_id
         JOIN stock_locations sl ON sl.id = sm.location_id
         WHERE sm.owner_type = 'customer' AND sl.code = 'DTF'
         GROUP BY sm.owner_customer_id, sm.item_id`
      )
      .all() as Array<{
      customerName: string
      itemSku: string
      itemName: string
      receivedInt: number
      issuedInt: number
      returnedInt: number
      wasteInt: number
    }>
    return {
      title: 'تسوية أمانة تيشيرتات العملاء (DTF)',
      columns: [
        { key: 'customerName', label: 'العميل' },
        { key: 'itemName', label: 'الصنف' },
        { key: 'received', label: 'مستلم' },
        { key: 'issued', label: 'مصروف للكبس' },
        { key: 'returned', label: 'مرتجع' },
        { key: 'waste', label: 'معيب/هالك' },
        { key: 'remaining', label: 'متبقي بالمخزن' }
      ],
      rows: custRows.map((r) => {
        const remInt = r.receivedInt - r.issuedInt - r.returnedInt - r.wasteInt
        return {
          customerName: r.customerName,
          itemName: `${r.itemSku} - ${r.itemName}`,
          received: fromQtyInt(r.receivedInt).toNumber(),
          issued: fromQtyInt(r.issuedInt).toNumber(),
          returned: fromQtyInt(r.returnedInt).toNumber(),
          waste: fromQtyInt(r.wasteInt).toNumber(),
          remaining: fromQtyInt(remInt).toNumber()
        }
      })
    }
  }

  // internal_vs_external_revenue
  const revRows = sqlite
    .prepare(
      `SELECT dod.source_type AS sourceType,
              COUNT(po.id) AS orderCount,
              COALESCE(SUM(po.selling_price_int), 0) AS grossRevenueInt
       FROM production_orders po
       JOIN dtf_order_details dod ON dod.production_order_id = po.id
       WHERE po.department = 'dtf' AND po.deleted_at IS NULL AND po.status != 'cancelled'
       GROUP BY dod.source_type`
    )
    .all() as Array<{ sourceType: string; orderCount: number; grossRevenueInt: number }>

  const elimRow = sqlite
    .prepare(
      `SELECT COALESCE(SUM(jl.credit_int - jl.debit_int), 0) AS elimInt
       FROM journal_lines jl
       JOIN accounts a ON a.id = jl.account_id
       WHERE a.code = '4900'`
    )
    .get() as { elimInt: number }

  const elimEgp = new Decimal(elimRow.elimInt).div(10000).toNumber()

  return {
    title: 'الإيراد الداخلي مقابل الخارجي (مع وبلا مقاصة 4900)',
    columns: [
      { key: 'sourceType', label: 'المصدر' },
      { key: 'orderCount', label: 'الأوامر' },
      { key: 'grossRevenue', label: 'الإيراد الإجمالي (بدون مقاصة)' },
      { key: 'elimination', label: 'مقاصة 4900' },
      { key: 'netExternalRevenue', label: 'الصافي بعد المقاصة' }
    ],
    rows: revRows.map((r) => {
      const gross = fromMoneyInt(r.grossRevenueInt).toNumber()
      const elim = r.sourceType === 'internal_sewing' ? elimEgp : 0
      return {
        sourceType: r.sourceType === 'internal_sewing' ? 'داخلي (للخياطة)' : 'عملاء خارجيين',
        orderCount: r.orderCount,
        grossRevenue: showCost ? gross : '-',
        elimination: showCost ? elim : '-',
        netExternalRevenue: showCost ? Number((gross - elim).toFixed(2)) : '-'
      }
    })
  }
}
