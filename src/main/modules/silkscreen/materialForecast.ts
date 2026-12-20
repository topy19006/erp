import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { fromQtyInt } from '@shared/money'

/**
 * توقّع احتياج السلك سكرين للأسبوع (حل 24).
 *
 * المشكلة: الحبر بيتحسب لكل لون في كل أمر وقت التسعير، لكن مفيش مجموع
 * بيتقارن برصيد المخزون، فالنقص بيظهر وسط التشغيل. الملف ده بيجمع احتياج
 * الأوامر المفتوحة في نافذة زمنية (افتراضي ٧ أيام) لكل نوع حبر، ولكل مقاس
 * شبكة (شبلونات + فيلم)، ويقارنه بالرصيد الفعلي.
 *
 * قواعد الأرقام:
 * - نفس معادلة محرك التكلفة بالحرف: جم = الكمية الإجمالية × المساحة × التغطية × الكثافة × (1 + نسبة الفاقد) + الحبر الثابت لكل شبلونة.
 * - كل الأرقام من الإعدادات ومن جداول المعايرة والمخزون. مفيش رقم ثابت في الكود.
 * - لو نوع الحبر مش مربوط بصنف مخزون، أو مفيش معايرة للشبكة/الخامة، بنقولها
 *   صريحة في التحذيرات بدل ما نفترض رصيد أو كثافة من عندنا.
 */

export interface SilkForecastOptions {
  /** أول يوم في النافذة (YYYY-MM-DD). الافتراضي: النهاردة. */
  fromDate?: string
  /** طول النافذة بالأيام. الافتراضي ٧. */
  days?: number
}

export interface SilkInkForecastLine {
  inkTypeId: number | null
  inkTypeName: string
  needGrams: number
  needKg: number
  /** الصنف المرتبط بنوع الحبر في المخزون، لو موجود. */
  itemId: number | null
  itemName: string | null
  itemUnit: string | null
  /** رصيد المخزون بالكيلو، أو null لو مفيش صنف مربوط أو الوحدة مش وزن. */
  balanceKg: number | null
  /** النقص بالكيلو، أو null لو الرصيد مش معروف. */
  shortfallKg: number | null
  status: 'ok' | 'short' | 'unlinked' | 'unit_mismatch'
  ordersCount: number
  /** ألوان اتوقعت من غير معايرة كثافة، فاحتياجها أقل من الحقيقي. */
  colorsWithoutDeposit: number
}

export interface SilkScreenForecastLine {
  meshCount: number
  /** شبلونات جديدة مطلوبة (كل لون عليه شبلونة جديدة). */
  newScreens: number
  /** أفلام طباعة: فيلم واحد لكل شبلونة جديدة. */
  films: number
  /** شبلونات موجودة وصالحة (نشطة ولسه فيها استخدامات). */
  activeReusable: number
}

export interface SilkForecastOrderLine {
  productionOrderId: number
  orderNumber: string
  customerName: string
  status: string
  dueDate: string
  qty: number
  printedQty: number
  remainingQty: number
  colorCount: number
  isOverdue: boolean
}

export interface SilkMaterialForecast {
  fromDate: string
  toDate: string
  days: number
  orders: SilkForecastOrderLine[]
  inks: SilkInkForecastLine[]
  screens: SilkScreenForecastLine[]
  totals: {
    ordersCount: number
    remainingPieces: number
    newScreens: number
    films: number
    inkNeedKg: number
    inkShortfallKg: number
  }
  warnings: string[]
}

interface OrderRow {
  id: number
  orderNumber: string
  customerName: string
  status: string
  dueDate: string
  qty: number
  printedQty: number | null
  fabricType: string | null
}

interface ColorRow {
  orderId: number
  garmentColor: string
  inkTypeId: number | null
  recipeId: number | null
  meshCount: number
  areaCm2: number
  coveragePct: number
  screenMode: string
}

interface DepositRow {
  inkTypeId: number
  meshCount: number
  fabricType: string
  gramsPerCm2X10000: number
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return isoDate(d)
}

function readSettingNumber(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  const parsed = Number(row?.value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/**
 * احتياج الحبر لصنف واحد (بالجرام) — نفس معادلة calculateSingleSilkScreenJob.
 * مكشوفة لوحدها عشان تتختبر من غير قاعدة بيانات.
 */
export function inkGramsForColor(input: {
  pieces: number
  areaCm2: number
  coveragePct: number
  depositGPerCm2: number
  inkLossPct: number
  fixedInkPerScreenG: number
  defectRatePct: number
}): Decimal {
  const defectFrac = new Decimal(input.defectRatePct).div(100)
  const grossQty = new Decimal(input.pieces)
    .div(new Decimal(1).minus(defectFrac))
    .ceil()
  const inkLossFactor = new Decimal(1).plus(new Decimal(input.inkLossPct).div(100))
  const covFrac = new Decimal(input.coveragePct).div(100)
  const variable = grossQty
    .times(input.areaCm2)
    .times(covFrac)
    .times(input.depositGPerCm2)
    .times(inkLossFactor)
  return variable.plus(input.fixedInkPerScreenG)
}

/** يحوّل رصيد صنف مخزون لكيلو لو الوحدة وزن، وإلا بيرجع null. */
export function stockBalanceToKg(qtyInt: number, unit: string): number | null {
  const qty = fromQtyInt(qtyInt).toNumber()
  const u = unit.trim().toLowerCase()
  if (['كجم', 'كيلو', 'كيلوجرام', 'kg', 'kgs'].includes(u)) return qty
  if (['جم', 'جرام', 'g', 'gram', 'grams'].includes(u)) return qty / 1000
  return null
}

export function getSilkMaterialForecast(
  sqlite: Database.Database,
  options: SilkForecastOptions = {}
): SilkMaterialForecast {
  const fromDate = options.fromDate ?? isoDate(new Date())
  const days = Math.max(1, Math.min(90, Math.trunc(options.days ?? 7)))
  const toDate = addDays(fromDate, days)
  const defectRatePct = readSettingNumber(sqlite, 'silk_defect_rate_pct', 0)
  const inkLossPct = readSettingNumber(sqlite, 'silk_ink_loss_pct', 0)
  const fixedInkPerScreenG = readSettingNumber(sqlite, 'silk_fixed_ink_per_screen_g', 0)

  const warnings: string[] = []

  // 1) الأوامر المفتوحة اللي لازم تتطبع خلال النافذة (بما فيها المتأخرة).
  const orderRows = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, c.name AS customerName, po.status,
              po.due_date AS dueDate, po.qty,
              (SELECT COALESCE(SUM(sl.good_qty), 0) FROM silk_stage_logs sl
                WHERE sl.production_order_id = po.id) AS printedQty,
              sod.fabric_type AS fabricType
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       LEFT JOIN silkscreen_order_details sod ON sod.production_order_id = po.id
       WHERE po.deleted_at IS NULL
         AND po.department = 'silk_screen'
         AND po.status NOT IN ('delivered', 'cancelled')
         AND po.due_date <= ?
       ORDER BY po.due_date ASC, po.id ASC`
    )
    .all(toDate) as OrderRow[]

  const orderIds = orderRows.map((o) => o.id)
  const colorsByOrder = new Map<number, ColorRow[]>()
  if (orderIds.length > 0) {
    const placeholders = orderIds.map(() => '?').join(',')
    const colorRows = sqlite
      .prepare(
        `SELECT production_order_id AS orderId, garment_color AS garmentColor,
                ink_type_id AS inkTypeId, recipe_id AS recipeId, mesh_count AS meshCount,
                area_cm2 AS areaCm2, coverage_pct AS coveragePct, screen_mode AS screenMode
         FROM silk_order_colors
         WHERE production_order_id IN (${placeholders})`
      )
      .all(...orderIds) as ColorRow[]
    for (const row of colorRows) {
      const list = colorsByOrder.get(row.orderId) ?? []
      list.push(row)
      colorsByOrder.set(row.orderId, list)
    }
  }

  // 2) كمية القطع لكل لون خامة (المصفوفة) — اللون اللي مالوش خامة محددة بياخد كل القطع.
  const matrixByOrder = new Map<number, Array<{ garmentColor: string; qty: number }>>()
  if (orderIds.length > 0) {
    const placeholders = orderIds.map(() => '?').join(',')
    const matrixRows = sqlite
      .prepare(
        `SELECT production_order_id AS orderId, garment_color AS garmentColor, qty
         FROM silk_order_matrix
         WHERE production_order_id IN (${placeholders})`
      )
      .all(...orderIds) as Array<{ orderId: number; garmentColor: string; qty: number }>
    for (const row of matrixRows) {
      const list = matrixByOrder.get(row.orderId) ?? []
      list.push(row)
      matrixByOrder.set(row.orderId, list)
    }
  }

  // 3) المعايرة: كثافة الحبر لكل نوع/شبكة/خامة.
  const depositRows = sqlite
    .prepare(
      `SELECT ink_type_id AS inkTypeId, mesh_count AS meshCount, fabric_type AS fabricType,
              grams_per_cm2_x10000 AS gramsPerCm2X10000
       FROM silk_ink_deposits`
    )
    .all() as DepositRow[]
  const exactDeposit = new Map<string, DepositRow>()
  const looseDeposit = new Map<string, DepositRow>()
  for (const row of depositRows) {
    exactDeposit.set(`${row.inkTypeId}|${row.meshCount}|${row.fabricType}`, row)
    const looseKey = `${row.inkTypeId}|${row.meshCount}`
    if (!looseDeposit.has(looseKey)) looseDeposit.set(looseKey, row)
  }

  // 4) أنواع الحبر + الصنف المرتبط بها في المخزون.
  const inkTypeRows = sqlite
    .prepare(
      `SELECT t.id, t.name, t.item_id AS itemId, i.name AS itemName, i.unit AS itemUnit,
              i.current_qty_int AS currentQtyInt
       FROM silk_ink_types t
       LEFT JOIN items i ON i.id = t.item_id AND i.deleted_at IS NULL
       ORDER BY t.id`
    )
    .all() as Array<{
    id: number
    name: string
    itemId: number | null
    itemName: string | null
    itemUnit: string | null
    currentQtyInt: number | null
  }>
  const inkTypes = new Map(inkTypeRows.map((r) => [r.id, r]))

  // 5) مكونات الوصفات (لو اللون بيتخلط من أكتر من نوع حبر).
  const recipeItems = sqlite
    .prepare(
      `SELECT recipe_id AS recipeId, ink_type_id AS inkTypeId, ratio_pct_x100 AS ratioPctX100
       FROM silk_color_recipe_items`
    )
    .all() as Array<{ recipeId: number; inkTypeId: number; ratioPctX100: number }>
  const recipeById = new Map<number, Array<{ inkTypeId: number; ratioPctX100: number }>>()
  for (const row of recipeItems) {
    const list = recipeById.get(row.recipeId) ?? []
    list.push({ inkTypeId: row.inkTypeId, ratioPctX100: row.ratioPctX100 })
    recipeById.set(row.recipeId, list)
  }

  // 6) الشبلونات المتاحة.
  const screenRows = sqlite
    .prepare(
      `SELECT mesh_count AS meshCount, COUNT(*) AS cnt
       FROM silk_screens
       WHERE status = 'active' AND use_count < max_uses
       GROUP BY mesh_count`
    )
    .all() as Array<{ meshCount: number; cnt: number }>
  const reusableByMesh = new Map(screenRows.map((r) => [r.meshCount, r.cnt]))

  const inkNeeds = new Map<
    number | null,
    { grams: Decimal; orders: Set<number>; missingDeposit: number }
  >()
  const screensByMesh = new Map<number, number>()

  const orders: SilkForecastOrderLine[] = []

  for (const order of orderRows) {
    const printedQty = Number(order.printedQty ?? 0)
    const remainingQty = Math.max(0, order.qty - printedQty)
    const colors = colorsByOrder.get(order.id) ?? []
    const matrix = matrixByOrder.get(order.id) ?? []

    orders.push({
      productionOrderId: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      status: order.status,
      dueDate: order.dueDate,
      qty: order.qty,
      printedQty,
      remainingQty,
      colorCount: colors.length,
      isOverdue: order.dueDate < fromDate
    })

    if (remainingQty === 0 || colors.length === 0) continue

    const fabric = order.fabricType ?? 'cotton'
    const matrixTotal = matrix.reduce((s, m) => s + m.qty, 0)
    const allPieces = matrixTotal > 0 ? matrixTotal : order.qty
    // نسبة اللي اتطبع: بنطبّقها على احتياج الألوان عشان التوقع يخص الباقي بس.
    const remainingRatio = order.qty > 0 ? remainingQty / order.qty : 1

    for (const color of colors) {
      if (color.screenMode === 'new') {
        screensByMesh.set(color.meshCount, (screensByMesh.get(color.meshCount) ?? 0) + 1)
      }

      const piecesForColor = color.garmentColor
        ? matrix
            .filter((m) => m.garmentColor === color.garmentColor)
            .reduce((s, m) => s + m.qty, 0)
        : allPieces
      const pieces = Math.max(0, Math.round(piecesForColor * remainingRatio))
      if (pieces === 0) continue

      // توزيع احتياج اللون على أنواع الحبر (وصفة أو نوع واحد).
      const shares: Array<{ inkTypeId: number | null; ratio: number }> = []
      if (color.recipeId) {
        const items = recipeById.get(color.recipeId) ?? []
        for (const item of items) {
          shares.push({ inkTypeId: item.inkTypeId, ratio: item.ratioPctX100 / 10000 })
        }
      }
      if (shares.length === 0) shares.push({ inkTypeId: color.inkTypeId, ratio: 1 })

      for (const share of shares) {
        const deposit = share.inkTypeId
          ? (exactDeposit.get(`${share.inkTypeId}|${color.meshCount}|${fabric}`) ??
            looseDeposit.get(`${share.inkTypeId}|${color.meshCount}`))
          : undefined

        const entry = inkNeeds.get(share.inkTypeId) ?? {
          grams: new Decimal(0),
          orders: new Set<number>(),
          missingDeposit: 0
        }
        entry.orders.add(order.id)

        if (!deposit) {
          // مفيش معايرة: بنسجل النقص في التوقع بدل ما نفترض كثافة.
          entry.missingDeposit += 1
          inkNeeds.set(share.inkTypeId, entry)
          continue
        }

        const grams = inkGramsForColor({
          pieces,
          areaCm2: color.areaCm2,
          coveragePct: color.coveragePct,
          depositGPerCm2: deposit.gramsPerCm2X10000 / 10000,
          inkLossPct,
          fixedInkPerScreenG,
          defectRatePct
        }).times(share.ratio)

        entry.grams = entry.grams.plus(grams)
        inkNeeds.set(share.inkTypeId, entry)
      }
    }
  }

  // 7) بناء سطور الحبر ومقارنتها بالرصيد.
  const inks: SilkInkForecastLine[] = []
  let inkNeedKgTotal = 0
  let inkShortfallKgTotal = 0

  for (const [inkTypeId, need] of inkNeeds) {
    const type = inkTypeId !== null ? inkTypes.get(inkTypeId) : undefined
    const needKg = Number(need.grams.div(1000).toFixed(3))
    inkNeedKgTotal += needKg

    let balanceKg: number | null = null
    let status: SilkInkForecastLine['status'] = 'ok'
    if (!type || !type.itemId) {
      status = 'unlinked'
      warnings.push(
        `نوع الحبر «${type?.name ?? 'غير محدد'}» مش مربوط بصنف في المخزون، فمقارنة الرصيد مش ممكنة.`
      )
    } else if (type.currentQtyInt === null || type.itemUnit === null) {
      status = 'unlinked'
    } else {
      balanceKg = stockBalanceToKg(type.currentQtyInt, type.itemUnit)
      if (balanceKg === null) {
        status = 'unit_mismatch'
        warnings.push(
          `وحدة صنف الحبر «${type.itemName ?? ''}» (${type.itemUnit}) مش وحدة وزن، فمقارنة الرصيد بالكيلو مش ممكنة.`
        )
      }
    }

    let shortfallKg: number | null = null
    if (balanceKg !== null) {
      shortfallKg = Number(Math.max(0, needKg - balanceKg).toFixed(3))
      status = shortfallKg > 0 ? 'short' : 'ok'
      inkShortfallKgTotal += shortfallKg
    }

    if (need.missingDeposit > 0) {
      warnings.push(
        `«${type?.name ?? 'حبر غير محدد'}»: ${need.missingDeposit} لون من غير معايرة كثافة للشبكة/الخامة، فاحتياجه في التوقع أقل من الحقيقي.`
      )
    }

    inks.push({
      inkTypeId: inkTypeId,
      inkTypeName: type?.name ?? 'حبر غير محدد',
      needGrams: Number(need.grams.toFixed(1)),
      needKg,
      itemId: type?.itemId ?? null,
      itemName: type?.itemName ?? null,
      itemUnit: type?.itemUnit ?? null,
      balanceKg,
      shortfallKg,
      status,
      ordersCount: need.orders.size,
      colorsWithoutDeposit: need.missingDeposit
    })
  }
  inks.sort((a, b) => (b.shortfallKg ?? -1) - (a.shortfallKg ?? -1) || b.needKg - a.needKg)

  // 8) الشبلونات والفيلم لكل مقاس شبكة.
  const screens: SilkScreenForecastLine[] = Array.from(screensByMesh.entries())
    .map(([meshCount, newScreens]) => ({
      meshCount,
      newScreens,
      films: newScreens,
      activeReusable: reusableByMesh.get(meshCount) ?? 0
    }))
    .sort((a, b) => a.meshCount - b.meshCount)

  const newScreensTotal = screens.reduce((s, r) => s + r.newScreens, 0)
  const filmsTotal = screens.reduce((s, r) => s + r.films, 0)
  const remainingPiecesTotal = orders.reduce((s, o) => s + o.remainingQty, 0)

  if (orders.length === 0) {
    warnings.push('مفيش أوامر سلك سكرين مفتوحة مستحقة خلال الفترة المحددة.')
  }

  return {
    fromDate,
    toDate,
    days,
    orders,
    inks,
    screens,
    totals: {
      ordersCount: orders.length,
      remainingPieces: remainingPiecesTotal,
      newScreens: newScreensTotal,
      films: filmsTotal,
      inkNeedKg: Number(inkNeedKgTotal.toFixed(3)),
      inkShortfallKg: Number(inkShortfallKgTotal.toFixed(3))
    },
    warnings
  }
}
