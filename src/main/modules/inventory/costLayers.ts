import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { fromMoneyInt, fromQtyInt, MONEY_SCALE, multiplyQtyByMoney, QTY_SCALE } from '@shared/money'

/**
 * تقييم المخزون: المتوسط المرجح (الافتراضي) أو FIFO.
 *
 * القاعدة الحاكمة: الطريقة بتأثر على التقييم والصرف من لحظة التغيير وطالع،
 * ومش بتلمس أي قيد مرحّل قبل كده. عشان كده عند التحويل لـFIFO بنعيد بناء
 * طبقات التكلفة من قيمة الدفاتر الحالية (الكمية × المتوسط المرجح)، وبعدها
 * كل توريد بيفتح طبقة بسعره وكل صرف بيستهلك أقدم طبقة الأول.
 */

export type InventoryCostMethod = 'weighted_avg' | 'fifo'

export const INVENTORY_COST_METHOD_KEY = 'inventory_cost_method'

export function normalizeCostMethod(raw: string | null | undefined): InventoryCostMethod {
  return String(raw ?? '').trim().toLowerCase() === 'fifo' ? 'fifo' : 'weighted_avg'
}

export function getInventoryCostMethod(sqlite: Database.Database): InventoryCostMethod {
  const row = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = ?`)
    .get(INVENTORY_COST_METHOD_KEY) as { value: string } | undefined
  return normalizeCostMethod(row?.value)
}

export interface CostLayerInput {
  itemId: number
  qtyInt: number
  unitCostInt: number
  sourceType: string
  sourceMovementId?: number | null
  createdAt?: string
}

/** بيفتح طبقة تكلفة جديدة (توريد، مرتجع، تسوية بالزيادة). */
export function addCostLayer(sqlite: Database.Database, input: CostLayerInput): number {
  if (input.qtyInt <= 0) return 0
  const res = sqlite
    .prepare(
      `INSERT INTO inv_cost_layers
         (item_id, source_type, source_movement_id, qty_in_int, qty_remaining_int, unit_cost_int, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.itemId,
      input.sourceType,
      input.sourceMovementId ?? null,
      input.qtyInt,
      input.qtyInt,
      input.unitCostInt,
      input.createdAt ?? new Date().toISOString()
    )
  return Number(res.lastInsertRowid)
}

export interface LayerConsumption {
  /** التكلفة الإجمالية للكمية المصروفة. */
  totalCostInt: number
  /** متوسط تكلفة الوحدة للكمية المصروفة (للعرض في حركة المخزن). */
  unitCostInt: number
  /** الكمية اللي اتغطت من طبقات فعلية. */
  coveredQtyInt: number
  /** الكمية اللي مالقاش لها طبقة (رصيد سالب مسموح) واتقيّمت بالتكلفة البديلة. */
  fallbackQtyInt: number
}

/**
 * بيستهلك أقدم الطبقات الأول (FIFO) ويرجّع تكلفة الكمية.
 * لو الطبقات خلصت والرصيد السالب مسموح، الباقي بيتقيّم بالتكلفة البديلة
 * (المتوسط المرجح للصنف) عشان القيد يفضل متوازن ومفيش تكلفة صفر بالغلط.
 */
export function consumeCostLayers(
  sqlite: Database.Database,
  itemId: number,
  qtyInt: number,
  fallbackUnitCostInt: number
): LayerConsumption {
  if (qtyInt <= 0) {
    return { totalCostInt: 0, unitCostInt: fallbackUnitCostInt, coveredQtyInt: 0, fallbackQtyInt: 0 }
  }

  const layers = sqlite
    .prepare(
      `SELECT id, qty_remaining_int AS qtyRemainingInt, unit_cost_int AS unitCostInt
       FROM inv_cost_layers
       WHERE item_id = ? AND qty_remaining_int > 0
       ORDER BY created_at ASC, id ASC`
    )
    .all(itemId) as Array<{ id: number; qtyRemainingInt: number; unitCostInt: number }>

  const update = sqlite.prepare(`UPDATE inv_cost_layers SET qty_remaining_int = ? WHERE id = ?`)
  let remaining = qtyInt
  let covered = 0
  let total = new Decimal(0)

  for (const layer of layers) {
    if (remaining <= 0) break
    const take = Math.min(layer.qtyRemainingInt, remaining)
    if (take <= 0) continue
    total = total.plus(
      fromQtyInt(take).times(fromMoneyInt(layer.unitCostInt)).times(MONEY_SCALE)
    )
    update.run(layer.qtyRemainingInt - take, layer.id)
    remaining -= take
    covered += take
  }

  const fallbackQty = remaining > 0 ? remaining : 0
  if (fallbackQty > 0) {
    total = total.plus(fromMoneyInt(multiplyQtyByMoney(fallbackQty, fallbackUnitCostInt)))
  }

  const totalCostInt = total.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
  const unitCostInt = new Decimal(totalCostInt)
    .div(fromQtyInt(qtyInt))
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()

  return { totalCostInt, unitCostInt, coveredQtyInt: covered, fallbackQtyInt: fallbackQty }
}

export interface LayerBalance {
  qtyInt: number
  valueInt: number
}

/** كمية وقيمة الطبقات المتبقية لصنف واحد. */
export function getItemLayerBalance(sqlite: Database.Database, itemId: number): LayerBalance {
  const row = sqlite
    .prepare(
      `SELECT COALESCE(SUM(qty_remaining_int), 0) AS qtyInt,
              COALESCE(SUM(qty_remaining_int * unit_cost_int), 0) AS weightedInt
       FROM inv_cost_layers WHERE item_id = ?`
    )
    .get(itemId) as { qtyInt: number; weightedInt: number }
  return {
    qtyInt: row.qtyInt,
    valueInt: new Decimal(row.weightedInt)
      .div(QTY_SCALE)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber()
  }
}

/** كمية وقيمة الطبقات لكل الأصناف مرة واحدة (للتقارير). */
export function getLayerBalancesMap(sqlite: Database.Database): Map<number, LayerBalance> {
  const rows = sqlite
    .prepare(
      `SELECT item_id AS itemId,
              COALESCE(SUM(qty_remaining_int), 0) AS qtyInt,
              COALESCE(SUM(qty_remaining_int * unit_cost_int), 0) AS weightedInt
       FROM inv_cost_layers GROUP BY item_id`
    )
    .all() as Array<{ itemId: number; qtyInt: number; weightedInt: number }>

  const map = new Map<number, LayerBalance>()
  for (const r of rows) {
    map.set(r.itemId, {
      qtyInt: r.qtyInt,
      valueInt: new Decimal(r.weightedInt)
        .div(QTY_SCALE)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber()
    })
  }
  return map
}

/**
 * قيمة رصيد ملك المصنع لصنف: FIFO بياخد قيمة الطبقات، والمتوسط بياخد الكمية × المتوسط.
 * لو الطبقات ناقصة عن الرصيد (داتا قديمة أو رصيد سالب) الفرق بيتقيّم بالمتوسط المرجح
 * بدل ما يختفي من التقييم.
 */
export function getOwnStockValueInt(
  sqlite: Database.Database,
  method: InventoryCostMethod,
  itemId: number,
  qtyInt: number,
  avgCostInt: number,
  layerBalances?: Map<number, LayerBalance>
): number {
  if (method !== 'fifo') return multiplyQtyByMoney(qtyInt, avgCostInt)
  const balance = layerBalances?.get(itemId) ?? getItemLayerBalance(sqlite, itemId)
  if (balance.qtyInt === qtyInt) return balance.valueInt
  return balance.valueInt + multiplyQtyByMoney(qtyInt - balance.qtyInt, avgCostInt)
}

/** متوسط تكلفة الوحدة الحالي من الطبقات المتبقية (بديل المتوسط المرجح). */
export function getLayerUnitCostInt(
  sqlite: Database.Database,
  itemId: number,
  fallbackUnitCostInt: number
): number {
  const balance = getItemLayerBalance(sqlite, itemId)
  if (balance.qtyInt <= 0) return fallbackUnitCostInt
  return new Decimal(balance.valueInt)
    .div(fromQtyInt(balance.qtyInt))
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()
}

/**
 * إعادة بناء الطبقات من قيمة الدفاتر الحالية: طبقة واحدة لكل صنف عليها رصيد،
 * بسعر المتوسط المرجح. بتتنادى عند التحويل لـFIFO وعند ترحيل قاعدة قديمة.
 */
export function resetCostLayersToBookValue(
  sqlite: Database.Database,
  createdAt?: string
): { items: number } {
  const stamp = createdAt ?? new Date().toISOString()
  sqlite.prepare(`DELETE FROM inv_cost_layers`).run()
  const rows = sqlite
    .prepare(
      `SELECT i.id AS itemId, i.avg_cost_int AS avgCostInt,
              COALESCE((SELECT SUM(sb.qty_int) FROM stock_balances sb
                        WHERE sb.item_id = i.id AND sb.owner_type = 'own'), 0) AS qtyInt
       FROM items i WHERE i.deleted_at IS NULL`
    )
    .all() as Array<{ itemId: number; avgCostInt: number; qtyInt: number }>

  let count = 0
  for (const row of rows) {
    if (row.qtyInt <= 0 || row.avgCostInt <= 0) continue
    addCostLayer(sqlite, {
      itemId: row.itemId,
      qtyInt: row.qtyInt,
      unitCostInt: row.avgCostInt,
      sourceType: 'opening_balance',
      createdAt: stamp
    })
    count++
  }
  return { items: count }
}

/** إجمالي قيمة المخزون ملك المصنع بالطريقة الحالية (للمطابقات والتقارير). */
export function getOwnStockTotalValueInt(
  sqlite: Database.Database,
  method: InventoryCostMethod
): number {
  if (method !== 'fifo') {
    const row = sqlite
      .prepare(
        `SELECT COALESCE(SUM(sb.qty_int * i.avg_cost_int), 0) AS weightedInt
         FROM stock_balances sb JOIN items i ON i.id = sb.item_id
         WHERE sb.owner_type = 'own' AND i.deleted_at IS NULL`
      )
      .get() as { weightedInt: number }
    return new Decimal(row.weightedInt)
      .div(QTY_SCALE)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber()
  }

  const items = sqlite
    .prepare(
      `SELECT i.id AS itemId, i.avg_cost_int AS avgCostInt,
              COALESCE((SELECT SUM(sb.qty_int) FROM stock_balances sb
                        WHERE sb.item_id = i.id AND sb.owner_type = 'own'), 0) AS qtyInt
       FROM items i WHERE i.deleted_at IS NULL`
    )
    .all() as Array<{ itemId: number; avgCostInt: number; qtyInt: number }>

  const balances = getLayerBalancesMap(sqlite)
  let total = 0
  for (const row of items) {
    if (row.qtyInt === 0) continue
    total += getOwnStockValueInt(sqlite, method, row.itemId, row.qtyInt, row.avgCostInt, balances)
  }
  return total
}
