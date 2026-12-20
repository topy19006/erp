import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import { fromMoneyInt, fromQtyInt } from '@shared/money'
import { getReorderSuggestions } from './inv2'
import { getInventoryCostMethod, getLayerBalancesMap, getOwnStockValueInt } from './costLayers'

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? Number(row.value) : fallback
}

export function getStockCard(
  sqlite: Database.Database,
  role: UserRole,
  input: {
    itemId: number
    ownerType?: 'own' | 'customer' | 'all'
    fromDate?: string
    toDate?: string
  }
) {
  const showCost = canViewCostAndProfit(role)
  const item = sqlite
    .prepare(`SELECT id, code, sku, name, unit, avg_cost_int AS avgCostInt, current_qty_int AS currentQtyInt FROM items WHERE id = ?`)
    .get(input.itemId) as
    | { id: number; code: string; sku: string; name: string; unit: string; avgCostInt: number; currentQtyInt: number }
    | undefined
  if (!item) throw new Error('الصنف غير موجود')

  const ownerFilter = input.ownerType && input.ownerType !== 'all' ? input.ownerType : null
  const moves = sqlite
    .prepare(
      `SELECT sm.id, sm.movement_type AS movementType, sm.delivery_note_no AS documentNo,
              COALESCE(sl.name_ar, '—') AS locationName, sm.owner_type AS ownerType,
              sm.qty_int AS qtyInt, sm.unit_cost_int AS unitCostInt, sm.reason, sm.created_at AS createdAt
       FROM stock_movements sm
       LEFT JOIN stock_locations sl ON sl.id = sm.location_id
       WHERE sm.item_id = ? AND (? IS NULL OR sm.owner_type = ?)
       ORDER BY sm.created_at ASC, sm.id ASC`
    )
    .all(input.itemId, ownerFilter, ownerFilter) as Array<{
    id: number
    movementType: string
    documentNo: string
    locationName: string
    ownerType: 'own' | 'customer'
    qtyInt: number
    unitCostInt: number
    reason: string
    createdAt: string
  }>

  const outTypes = new Set(['issue_to_order', 'customer_return', 'waste'])
  let runningQty = new Decimal(0)
  let runningVal = new Decimal(0)
  let openingQty = new Decimal(0)

  const lines: Array<{
    date: string
    movementType: string
    documentNo: string
    locationName: string
    ownerType: string
    qtyIn: number
    qtyOut: number
    unitCostEgp: number | null
    runningQty: number
    runningValueEgp: number | null
  }> = []

  for (const m of moves) {
    const qty = fromQtyInt(m.qtyInt)
    const isOut = outTypes.has(m.movementType)
    const signedQty = m.movementType === 'adjustment' ? qty : isOut ? qty.neg() : qty
    const cost = m.ownerType === 'customer' ? new Decimal(0) : fromMoneyInt(m.unitCostInt)

    const d = m.createdAt.slice(0, 10)
    if (input.fromDate && d < input.fromDate) {
      openingQty = openingQty.plus(signedQty)
      runningQty = runningQty.plus(signedQty)
      runningVal = runningVal.plus(signedQty.mul(cost))
      continue
    }
    if (input.toDate && d > input.toDate) continue

    runningQty = runningQty.plus(signedQty)
    runningVal = runningVal.plus(signedQty.mul(cost))

    lines.push({
      date: d,
      movementType: m.movementType,
      documentNo: m.documentNo || m.reason || `#${m.id}`,
      locationName: m.locationName,
      ownerType: m.ownerType === 'customer' ? 'أمانة عميل' : 'ملك المصنع',
      qtyIn: signedQty.gt(0) ? signedQty.toNumber() : 0,
      qtyOut: signedQty.lt(0) ? signedQty.abs().toNumber() : 0,
      unitCostEgp: showCost ? cost.toNumber() : null,
      runningQty: runningQty.toNumber(),
      runningValueEgp: showCost ? runningVal.toDecimalPlaces(2).toNumber() : null
    })
  }

  return {
    item: {
      id: item.id,
      code: item.code,
      sku: item.sku,
      name: item.name,
      unit: item.unit,
      avgCostInt: showCost ? item.avgCostInt : null
    },
    openingQty: openingQty.toNumber(),
    closingQty: runningQty.toNumber(),
    closingValueEgp: showCost ? runningVal.toDecimalPlaces(2).toNumber() : null,
    lines
  }
}

export type Inv2ReportKind =
  | 'stock_by_location_owner'
  | 'valuation_vs_ledger'
  | 'low_stock_reorder'
  | 'movement_summary'
  | 'consumption_by_item_dept'
  | 'slow_dead_stock'
  | 'stock_aging'
  | 'abc_by_value'
  | 'expiring_lots'
  | 'quarantine_rejected'
  | 'wac_history'

export function getInv2ReportData(sqlite: Database.Database, role: UserRole, kind: Inv2ReportKind) {
  const showCost = canViewCostAndProfit(role)

  if (kind === 'valuation_vs_ledger') {
    const costMethod = getInventoryCostMethod(sqlite)
    const layerBalances = costMethod === 'fifo' ? getLayerBalancesMap(sqlite) : undefined
    const items = sqlite
      .prepare(
        `SELECT i.id AS itemId, i.code, i.name,
                COALESCE((SELECT SUM(sb.qty_int) FROM stock_balances sb WHERE sb.item_id = i.id AND sb.owner_type = 'own'), 0) AS ownQtyInt,
                i.avg_cost_int AS avgCostInt
         FROM items i WHERE i.deleted_at IS NULL AND i.is_active = 1`
      )
      .all() as Array<{ itemId: number; code: string; name: string; ownQtyInt: number; avgCostInt: number }>

    const ledgerRow = sqlite
      .prepare(
        `SELECT COALESCE(SUM(jl.debit_int - jl.credit_int), 0) AS netInt
         FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
         WHERE a.code = '1300'`
      )
      .get() as { netInt: number }

    let totalStockVal = new Decimal(0)
    const rows = items.map((r) => {
      const valueInt = getOwnStockValueInt(
        sqlite,
        costMethod,
        r.itemId,
        r.ownQtyInt,
        r.avgCostInt,
        layerBalances
      )
      const val = fromMoneyInt(valueInt)
      totalStockVal = totalStockVal.plus(val)
      const unitCostInt = r.ownQtyInt !== 0 ? valueInt / (r.ownQtyInt / 1000) : r.avgCostInt
      return {
        code: r.code,
        name: r.name,
        ownQty: fromQtyInt(r.ownQtyInt).toNumber(),
        avgCostEgp: showCost ? fromMoneyInt(unitCostInt).toNumber() : '—',
        valueEgp: showCost ? val.toNumber() : '—'
      }
    })

    return {
      title: 'تقييم المخزون (ملك المصنع فقط — عهدة العميل مستبعدة) ومطابقته بدفتر الأستاذ',
      note: 'ملاحظة: أمانات العملاء مستبعدة تماماً من التقييم المحاسبي',
      totalValuationEgp: showCost ? totalStockVal.toNumber() : null,
      costMethod,
      ledger1300BalanceEgp: showCost ? fromMoneyInt(ledgerRow.netInt).toNumber() : null,
      columns: [
        { key: 'code', label: 'الكود' },
        { key: 'name', label: 'الصنف' },
        { key: 'ownQty', label: 'الكمية المملوكة' },
        { key: 'avgCostEgp', label: 'WAC (ج.م)' },
        { key: 'valueEgp', label: 'القيمة (ج.م)' }
      ],
      rows
    }
  }

  if (kind === 'slow_dead_stock') {
    const slowDays = getSettingNum(sqlite, 'inv_slow_moving_days', 45)
    const deadDays = getSettingNum(sqlite, 'inv_dead_stock_days', 90)
    const rows = sqlite
      .prepare(
        `SELECT i.code, i.name,
                (SELECT COALESCE(SUM(sb.qty_int), 0) FROM stock_balances sb
                  WHERE sb.item_id = i.id AND sb.owner_type = 'own') AS qtyInt,
                i.avg_cost_int AS avgCostInt,
                COALESCE(MAX(sm.created_at), i.created_at) AS lastMoveAt,
                CAST(julianday('now') - julianday(COALESCE(MAX(sm.created_at), i.created_at)) AS INTEGER) AS daysIdle
         FROM items i
         LEFT JOIN stock_movements sm ON sm.item_id = i.id
         WHERE i.deleted_at IS NULL AND i.is_active = 1
         GROUP BY i.id
         HAVING qtyInt > 0 AND daysIdle >= ?`
      )
      .all(slowDays) as Array<{
      code: string
      name: string
      qtyInt: number
      avgCostInt: number
      lastMoveAt: string
      daysIdle: number
    }>
    return {
      title: `المخزون البطيء (${slowDays}+ يوم) والراكد (${deadDays}+ يوم)`,
      columns: [
        { key: 'code', label: 'الكود' },
        { key: 'name', label: 'الصنف' },
        { key: 'daysIdle', label: 'أيام الركود' },
        { key: 'classification', label: 'التصنيف' },
        { key: 'tiedValueEgp', label: 'القيمة المجمدة (ج.م)' }
      ],
      rows: rows.map((r) => ({
        code: r.code,
        name: r.name,
        daysIdle: r.daysIdle,
        classification: r.daysIdle >= deadDays ? 'راكد (Dead)' : 'بطيء (Slow)',
        tiedValueEgp: showCost
          ? fromQtyInt(r.qtyInt).mul(fromMoneyInt(r.avgCostInt)).toDecimalPlaces(2).toNumber()
          : '—'
      }))
    }
  }

  if (kind === 'abc_by_value') {
    const abcMethod = getInventoryCostMethod(sqlite)
    const abcLayers = abcMethod === 'fifo' ? getLayerBalancesMap(sqlite) : undefined
    const items = sqlite
      .prepare(
        `SELECT i.id AS itemId, i.code, i.name,
                (SELECT COALESCE(SUM(sb.qty_int), 0) FROM stock_balances sb
                  WHERE sb.item_id = i.id AND sb.owner_type = 'own') AS qtyInt,
                i.avg_cost_int AS avgCostInt
         FROM items i
         WHERE i.deleted_at IS NULL AND i.is_active = 1
           AND (SELECT COALESCE(SUM(sb.qty_int), 0) FROM stock_balances sb
                 WHERE sb.item_id = i.id AND sb.owner_type = 'own') > 0`
      )
      .all() as Array<{ itemId: number; code: string; name: string; qtyInt: number; avgCostInt: number }>

    const valued = items
      .map((i) => ({
        code: i.code,
        name: i.name,
        val: fromMoneyInt(
          getOwnStockValueInt(sqlite, abcMethod, i.itemId, i.qtyInt, i.avgCostInt, abcLayers)
        ).toNumber()
      }))
      .sort((a, b) => b.val - a.val)

    const total = valued.reduce((s, x) => s + x.val, 0)
    let cum = 0
    const rows = valued.map((x) => {
      cum += x.val
      const cumPct = total > 0 ? (cum / total) * 100 : 100
      const abcClass = cumPct <= 80 ? 'A' : cumPct <= 95 ? 'B' : 'C'
      return {
        code: x.code,
        name: x.name,
        valueEgp: showCost ? Number(x.val.toFixed(2)) : '—',
        cumPct: Number(cumPct.toFixed(1)),
        abcClass
      }
    })
    return {
      title: 'تصنيف المخزون حسب القيمة (ABC)',
      columns: [
        { key: 'code', label: 'الكود' },
        { key: 'name', label: 'الصنف' },
        { key: 'valueEgp', label: 'القيمة (ج.م)' },
        { key: 'cumPct', label: 'النسبة التراكمية %' },
        { key: 'abcClass', label: 'الفئة' }
      ],
      rows
    }
  }

  if (kind === 'expiring_lots') {
    const rows = sqlite
      .prepare(
        `SELECT l.lot_no AS lotNo, i.name AS itemName, l.expiry_date AS expiryDate, l.qty_int AS qtyInt
         FROM inv_lots l JOIN items i ON i.id = l.item_id
         WHERE l.qty_int > 0 AND l.expiry_date IS NOT NULL
         ORDER BY l.expiry_date ASC`
      )
      .all() as Array<{ lotNo: string; itemName: string; expiryDate: string; qtyInt: number }>
    return {
      title: 'اللوطات قريبة الانتهاء',
      columns: [
        { key: 'lotNo', label: 'رقم اللوط' },
        { key: 'itemName', label: 'الصنف' },
        { key: 'expiryDate', label: 'تاريخ الانتهاء' },
        { key: 'qty', label: 'الكمية' }
      ],
      rows: rows.map((r) => ({ ...r, qty: fromQtyInt(r.qtyInt).toNumber() }))
    }
  }

  if (kind === 'quarantine_rejected') {
    const rows = sqlite
      .prepare(
        `SELECT sr.return_number AS returnNumber, i.name AS itemName, sr.qty_base_int AS qtyInt, sr.reason, sr.created_at AS createdAt
         FROM inv_supplier_returns sr JOIN items i ON i.id = sr.item_id ORDER BY sr.id DESC`
      )
      .all() as Array<{ returnNumber: string; itemName: string; qtyInt: number; reason: string; createdAt: string }>
    return {
      title: 'تقرير المرفوضات ومرتجعات الموردين',
      columns: [
        { key: 'returnNumber', label: 'رقم المرتجع' },
        { key: 'itemName', label: 'الصنف' },
        { key: 'qty', label: 'الكمية المرفوضة' },
        { key: 'reason', label: 'السبب' },
        { key: 'createdAt', label: 'التاريخ' }
      ],
      rows: rows.map((r) => ({ ...r, qty: fromQtyInt(r.qtyInt).toNumber() }))
    }
  }

  if (kind === 'low_stock_reorder') {
    const sugs = getReorderSuggestions(sqlite, role)
    return {
      title: 'النواقص واقتراحات إعادة الطلب',
      columns: [
        { key: 'code', label: 'الكود' },
        { key: 'name', label: 'الصنف' },
        { key: 'available', label: 'المتاح' },
        { key: 'suggestedOrderQty', label: 'الكمية المقترحة' }
      ],
      rows: sugs.map((s) => ({
        code: s.code,
        name: s.name,
        available: s.available,
        suggestedOrderQty: s.suggestedOrderQty
      }))
    }
  }

  // stock_by_location_owner (default)
  const rows = sqlite
    .prepare(
      `SELECT sl.name_ar AS locationName, i.name AS itemName, sb.owner_type AS ownerType, sb.qty_int AS qtyInt
       FROM stock_balances sb
       JOIN stock_locations sl ON sl.id = sb.location_id
       JOIN items i ON i.id = sb.item_id
       WHERE sb.qty_int > 0
       ORDER BY sl.id ASC, i.name ASC`
    )
    .all() as Array<{ locationName: string; itemName: string; ownerType: string; qtyInt: number }>
  return {
    title: 'الأرصدة حسب المخزن والملكية',
    columns: [
      { key: 'locationName', label: 'المخزن' },
      { key: 'itemName', label: 'الصنف' },
      { key: 'ownerType', label: 'الملكية' },
      { key: 'qty', label: 'الكمية' }
    ],
    rows: rows.map((r) => ({
      locationName: r.locationName,
      itemName: r.itemName,
      ownerType: r.ownerType === 'customer' ? 'أمانة عميل' : 'ملك المصنع',
      qty: fromQtyInt(r.qtyInt).toNumber()
    }))
  }
}

export function getInvDashboardWidgets(sqlite: Database.Database, role: UserRole) {
  const showCost = canViewCostAndProfit(role)
  const reorder = getReorderSuggestions(sqlite, role)
  const openCounts = (
    sqlite.prepare(`SELECT COUNT(*) AS cnt FROM inv_count_sessions WHERE status = 'open'`).get() as { cnt: number }
  ).cnt
  const quarantineCnt = (
    sqlite.prepare(`SELECT COUNT(*) AS cnt FROM inv_supplier_returns`).get() as { cnt: number }
  ).cnt
  const expiringCnt = (
    sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt FROM inv_lots
         WHERE qty_int > 0 AND expiry_date IS NOT NULL AND julianday(expiry_date) - julianday('now') <= 30`
      )
      .get() as { cnt: number }
  ).cnt

  const val = getInv2ReportData(sqlite, role, 'valuation_vs_ledger')
  return {
    lowStockCount: reorder.length,
    valuationTotalEgp: showCost ? val.totalValuationEgp : null,
    itemsToReorder: reorder.length,
    expiringLots: expiringCnt,
    pendingCounts: openCounts,
    quarantineItems: quarantineCnt
  }
}
