import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { captureOrderCostSnapshot } from '@main/modules/costing/service'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import { MONEY_SCALE, multiplyQtyByMoney, toQtyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { executeInventoryOperation } from '@main/modules/inventory/service'
import {
  buildSilkScreenEngineInputFromDb,
  calculateSilkScreenCost,
  type SilkScreenEngineOutput
} from './costEngine'
import { postSilkCompletion, postSilkMaterialIssueToWip } from './postings'
import { screenCostForDesign } from './screenCost'
import { computeProfitAndMargin } from '@main/modules/production/core'
import { checkPartyCreditLimit } from '@main/modules/customers/master'

export type SilkOrderStatus =
  | 'draft'
  | 'approved'
  | 'in_progress'
  | 'completed'
  | 'delivered'
  | 'cancelled'

const ALLOWED_TRANSITIONS: Record<SilkOrderStatus, SilkOrderStatus[]> = {
  draft: ['approved', 'cancelled'],
  approved: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: ['delivered'],
  delivered: [],
  cancelled: []
}

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? Number(row.value) : fallback
}

/**
 * الحد الائتماني وقت الإنشاء والاعتماد (حل 14).
 *
 * الحد بيتخزن على الطرف (parties.credit_limit_int) وسلوكه من إعداد
 * credit_check_mode: تحذير / تجاوز بموافقة مدير مع سبب / منع. الأمر مش بيعدّي
 * الاعتماد لو الطرف محظور أو الحد اتعدّى في وضع المنع.
 */
function partyIdForCustomer(sqlite: Database.Database, customerId: number): number | null {
  const row = sqlite
    .prepare(`SELECT id FROM parties WHERE legacy_customer_id = ? AND deleted_at IS NULL LIMIT 1`)
    .get(customerId) as { id: number } | undefined
  return row?.id ?? null
}

function assertSilkCreditLimit(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  customerId: number,
  additionalAmountInt: number,
  overrideReason?: string
): string {
  const partyId = partyIdForCustomer(sqlite, customerId)
  if (!partyId) return ''
  const result = checkPartyCreditLimit(
    sqlite,
    actorUserId,
    role,
    partyId,
    Math.max(0, additionalAmountInt),
    overrideReason
  )
  if (!result.allowed) throw new Error(result.warning)
  if (result.warning) {
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'SILK_CREDIT_WARNING',
      tableName: 'parties',
      recordId: String(partyId),
      newValue: {
        warning: result.warning,
        projectedExposureInt: result.projectedExposureInt,
        orderAmountInt: additionalAmountInt
      }
    })
  }
  return result.warning
}

export function nextSilkOrderNumber(sqlite: Database.Database, year?: number): string {
  const yr = year ?? new Date().getFullYear()
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(order_number, 9) AS INTEGER)), 0) + 1 AS nextSeq
       FROM production_orders
       WHERE order_number LIKE ?`
    )
    .get(`SS-${yr}-%`) as { nextSeq: number }
  return `SS-${yr}-${String(row.nextSeq).padStart(4, '0')}`
}

export interface CreateSilkOrderV2Input {
  sourceType: 'internal_sewing' | 'external'
  sewingOrderId?: number | null
  customerId: number
  productName: string
  designName: string
  positionsText: string
  pressType: 'manual_carousel' | 'automatic'
  fabricType: string
  priority: 'normal' | 'urgent' | 'critical'
  startDate: string
  dueDate: string
  designImagePath: string
  /** بصمة نسخة التصميم اللي جوّه البرنامج (حل 5). */
  designImageHash?: string
  designImageBytes?: number
  artworkFilePath?: string
  designVersion: string
  customerApproved: boolean
  customerApprovedAt?: string
  curingTempC?: number
  curingTimeSec?: number
  squeegeeNotes?: string
  isRush: boolean
  sellingPricePerPiece: number
  approveImmediately: boolean
  /** سبب تجاوز الحد الائتماني (مطلوب لما إعداد credit_check_mode = override). */
  creditOverrideReason?: string
  matrix: Array<{
    size: string
    garmentColor: string
    garmentHex?: string
    rollBoxRef?: string
    qty: number
    blanksSource: 'own' | 'customer'
    blankItemId?: number | null
  }>
  positions?: Array<{
    positionType: 'front' | 'back' | 'sleeve' | 'pocket' | 'hem'
    widthCm: number
    heightCm: number
    offsetFromCollarCm: number
    offsetFromCenterCm: number
    referencePoint: string
    perSizeOverridesJson?: string
    rotationDeg?: number
    notes?: string
  }>
  colors: Array<{
    colorName: string
    hexCode?: string
    pantoneCode?: string
    isUnderbase: boolean
    inkTypeId?: number | null
    recipeId?: number | null
    meshCount: number
    areaCm2: number
    coveragePct: number
    screenId?: number | null
    screenMode: 'new' | 'reuse'
    flashAfter?: boolean
    notes?: string
    garmentColor?: string
    garmentHex?: string
  }>
}

export function createSilkOrderV2(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: CreateSilkOrderV2Input
) {
  if (input.matrix.length === 0) throw new Error('يجب إدخال كمية واحدة على الأقل')
  if (input.colors.length === 0) throw new Error('يجب إدخال لون واحد على الأقل')

  const totalQty = input.matrix.reduce((acc, m) => acc + m.qty, 0)
  if (totalQty <= 0) throw new Error('إجمالي الكمية يجب أن يكون أكبر من صفر')

  // Sort colors: underbase first
  const sortedColors = [...input.colors].sort((a, b) =>
    a.isUnderbase === b.isUnderbase ? 0 : a.isUnderbase ? -1 : 1
  )

  // Compute Part A cost preview
  const ownLine = input.matrix.find((m) => m.blanksSource === 'own' && m.blankItemId)
  const engineInput = buildSilkScreenEngineInputFromDb(sqlite, {
    goodQty: totalQty,
    fabricType: input.fabricType,
    pressType: input.pressType,
    blanksSource: ownLine ? 'own' : 'customer',
    blankItemId: ownLine?.blankItemId ?? null,
    isRush: input.isRush,
    sellingPricePerPiece: input.sellingPricePerPiece,
    colors: sortedColors.map((c) => ({
      name: c.colorName,
      isUnderbase: c.isUnderbase,
      inkTypeId: c.inkTypeId ?? null,
      recipeId: c.recipeId ?? null,
      areaCm2: c.areaCm2,
      coveragePct: c.coveragePct,
      meshCount: c.meshCount,
      screenMode: c.screenMode,
      screenId: c.screenId ?? null
    }))
  })
  const calc = calculateSilkScreenCost(engineInput)

  // حل 15: شبلونات التصميم بتدخل تكلفة الأمر تلقائيًا من مكتبة الشبلونات.
  // مفيش شبلونة مرتبطة بالتصميم ⇒ صفر، والتكلفة والهامش زي ما المحرك طلعهم.
  const screenCost = screenCostForDesign(sqlite, input.designName, totalQty)
  const estimatedCostInt = calc.estimatedCostInt + screenCost.totalInt
  const { profitInt, profitMarginPctInt } =
    screenCost.totalInt > 0
      ? computeProfitAndMargin(calc.sellingPriceInt, estimatedCostInt)
      : { profitInt: calc.profitInt, profitMarginPctInt: calc.profitMarginPctInt }

  assertSilkCreditLimit(
    sqlite,
    actorUserId,
    role,
    input.customerId,
    calc.sellingPriceInt,
    input.creditOverrideReason
  )

  const tx = sqlite.transaction(() => {
    const orderNumber = nextSilkOrderNumber(sqlite, Number(input.startDate.slice(0, 4)))
    const status: SilkOrderStatus = input.approveImmediately ? 'approved' : 'draft'
    const now = new Date().toISOString()

    const poInfo = sqlite
      .prepare(
        `INSERT INTO production_orders
         (order_number, customer_id, department, status, start_date, due_date, qty,
          estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES (?, ?, 'silk_screen', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
      )
      .run(
        orderNumber,
        input.customerId,
        status,
        input.startDate,
        input.dueDate,
        totalQty,
        estimatedCostInt,
        calc.sellingPriceInt,
        profitInt,
        profitMarginPctInt,
        now
      )
    const orderId = Number(poInfo.lastInsertRowid)

    if (screenCost.totalInt > 0) {
      sqlite
        .prepare(
          `INSERT INTO order_cost_lines (production_order_id, category, description, estimated_int, actual_int)
           VALUES (?, 'screen', ?, ?, ?)`
        )
        .run(
          orderId,
          `شبلونات ${screenCost.lines.map((line) => line.code).join(' + ')}`,
          screenCost.totalInt,
          screenCost.totalInt
        )
    }

    const snapshotJson = input.approveImmediately
      ? JSON.stringify({
          ...calc,
          estimatedCostInt,
          profitInt,
          profitMarginPctInt,
          screenCostInt: screenCost.totalInt
        })
      : '{}'

    sqlite
      .prepare(
        `INSERT INTO silkscreen_order_details (
          production_order_id, design_name, color_count, frame_size_factor_int,
          ink_price_per_kg_int, ink_grams_per_piece_int, screen_setup_price_int,
          chem_cost_per_piece_int, waste_pct_int,
          source_type, sewing_order_id, product_name, positions_text, press_type,
          fabric_type, priority, design_image_path, design_version,
          customer_approved, approval_locked, estimated_snapshot_json, has_actual_data,
          curing_temp_c, curing_time_sec, squeegee_notes, customer_approved_at, artwork_file_path,
          design_image_hash, design_image_bytes, design_image_stored_at
        ) VALUES (?, ?, ?, 1000, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        orderId,
        input.designName,
        sortedColors.length,
        Math.round(engineInput.defectRatePct * 100),
        input.sourceType,
        input.sewingOrderId ?? null,
        input.productName,
        input.positionsText,
        input.pressType,
        input.fabricType,
        input.priority,
        input.designImagePath,
        input.designVersion,
        input.customerApproved ? 1 : 0,
        snapshotJson,
        input.curingTempC ?? getSettingNum(sqlite, 'silk_default_curing_temp_c', 160),
        input.curingTimeSec ?? getSettingNum(sqlite, 'silk_default_curing_time_sec', 90),
        input.squeegeeNotes ?? '',
        input.customerApprovedAt ?? (input.customerApproved ? now.slice(0, 10) : ''),
        input.artworkFilePath ?? '',
        input.designImageHash ?? '',
        input.designImageBytes ?? 0,
        input.designImageHash ? now : ''
      )

    const insMat = sqlite.prepare(
      `INSERT INTO silk_order_matrix (production_order_id, size, garment_color, qty, blanks_source, blank_item_id, issued_qty, garment_hex, roll_box_ref)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    )
    for (const m of input.matrix) {
      insMat.run(
        orderId,
        m.size,
        m.garmentColor,
        m.qty,
        m.blanksSource,
        m.blankItemId ?? null,
        m.garmentHex ?? '#111827',
        m.rollBoxRef ?? ''
      )
    }

    let firstPositionId: number | null = null
    if (input.positions && input.positions.length > 0) {
      const insPos = sqlite.prepare(
        `INSERT INTO silk_order_positions
         (production_order_id, position_type, width_cm, height_cm, offset_from_collar_cm,
          offset_from_center_cm, reference_point, per_size_overrides_json, rotation_deg, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const p of input.positions) {
        const pInfo = insPos.run(
          orderId,
          p.positionType,
          p.widthCm,
          p.heightCm,
          p.offsetFromCollarCm,
          p.offsetFromCenterCm,
          p.referencePoint || 'collar',
          p.perSizeOverridesJson ?? '{}',
          p.rotationDeg ?? 0,
          p.notes ?? ''
        )
        if (firstPositionId === null) firstPositionId = Number(pInfo.lastInsertRowid)
      }
    }

    const insCol = sqlite.prepare(
      `INSERT INTO silk_order_colors
       (production_order_id, position_id, sort_order, color_name, hex_code, pantone_code,
        is_underbase, ink_type_id, recipe_id, mesh_count, area_cm2, coverage_pct,
        screen_id, screen_mode, flash_after, notes, planned_ink_g, garment_color, garment_hex)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const inkLossFactor = 1 + engineInput.inkLossPct / 100
    sortedColors.forEach((c, idx) => {
      const engCol = engineInput.colors[idx]!
      const plannedG = Math.ceil(
        calc.grossQty *
          c.areaCm2 *
          (c.coveragePct / 100) *
          engCol.depositGramsPerCm2 *
          inkLossFactor +
          engineInput.fixedInkPerScreenG
      )
      insCol.run(
        orderId,
        firstPositionId,
        idx + 1,
        c.colorName,
        c.hexCode ?? '#000000',
        c.pantoneCode ?? '',
        c.isUnderbase ? 1 : 0,
        c.inkTypeId ?? null,
        c.recipeId ?? null,
        c.meshCount,
        c.areaCm2,
        c.coveragePct,
        c.screenId ?? null,
        c.screenMode,
        c.flashAfter ? 1 : 0,
        c.notes ?? '',
        plannedG,
        c.garmentColor ?? '',
        c.garmentHex ?? '#111827'
      )
    })

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE',
      tableName: 'production_orders',
      recordId: String(orderId),
      newValue: { orderNumber, status, totalQty }
    })

    captureOrderCostSnapshot(sqlite, orderId, actorUserId)

    return getSilkOrderDetailV2(sqlite, role, orderId)
  })

  return tx()
}

/**
 * استعلام واحد للقايمة (حل 13): الإجماليات بتتحسب بـJOIN على مجموعتين مجمّعتين
 * مرة واحدة بدل استعلامين جوّه كل صف، والفهارس على production_order_id بتخلي
 * التجميع مقروء من الفهرس مش من الجدول كله.
 */
const SILK_ORDER_LIST_SELECT = `
  SELECT po.id, po.order_number AS orderNumber, po.customer_id AS customerId,
         c.name AS customerName, po.status, po.start_date AS startDate,
         po.due_date AS dueDate, po.qty,
         po.estimated_cost_int AS estimatedCostInt,
         po.actual_cost_int AS actualCostInt,
         po.selling_price_int AS sellingPriceInt,
         po.profit_int AS profitInt,
         po.profit_margin_pct_int AS profitMarginPctInt,
         sod.design_name AS designName, sod.source_type AS sourceType,
         sod.priority, sod.has_actual_data AS hasActualData,
         COALESCE(pay.paidInt, 0) AS paidInt,
         COALESCE(st.printedQty, 0) AS printedQty
  FROM production_orders po
  JOIN customers c ON c.id = po.customer_id
  JOIN silkscreen_order_details sod ON sod.production_order_id = po.id
  LEFT JOIN (
    SELECT production_order_id, SUM(amount_int) AS paidInt
    FROM silk_order_payments GROUP BY production_order_id
  ) pay ON pay.production_order_id = po.id
  LEFT JOIN (
    SELECT production_order_id, SUM(good_qty) AS printedQty
    FROM silk_stage_logs GROUP BY production_order_id
  ) st ON st.production_order_id = po.id
  WHERE po.department = 'silk_screen' AND po.deleted_at IS NULL`

interface SilkOrderListRow {
  id: number
  orderNumber: string
  customerId: number
  customerName: string
  status: SilkOrderStatus
  startDate: string
  dueDate: string
  qty: number
  estimatedCostInt: number
  actualCostInt: number
  sellingPriceInt: number
  profitInt: number
  profitMarginPctInt: number
  designName: string
  sourceType: 'internal_sewing' | 'external'
  priority: 'normal' | 'urgent' | 'critical'
  hasActualData: number
  paidInt: number
  printedQty: number
}

export interface SilkOrderSummaryRow {
  id: number
  orderNumber: string
  customerId: number
  customerName: string
  status: SilkOrderStatus
  startDate: string
  dueDate: string
  qty: number
  estimatedCostInt: number | null
  actualCostInt: number | null
  sellingPriceInt: number | null
  profitInt: number | null
  profitMarginPctInt: number | null
  designName: string
  sourceType: 'internal_sewing' | 'external'
  priority: 'normal' | 'urgent' | 'critical'
  hasActualData: boolean
  paidInt: number
  printedQty: number
  billableQty: number
  totalDueInt: number
  remainingInt: number
  paymentStatus: 'unpaid' | 'partial' | 'paid'
}

function mapSilkOrderRow(r: SilkOrderListRow, showCost: boolean): SilkOrderSummaryRow {
  // الفوترة على الكمية المنتجة فعلًا، وحالة السداد الثلاثية
  const billableQty = r.printedQty > 0 ? r.printedQty : r.qty
  const unitPriceInt = r.qty > 0 ? Math.round(r.sellingPriceInt / r.qty) : r.sellingPriceInt
  const totalDueInt = unitPriceInt * billableQty
  const remainingInt = Math.max(0, totalDueInt - r.paidInt)
  const paymentStatus: 'unpaid' | 'partial' | 'paid' =
    r.paidInt <= 0 ? 'unpaid' : totalDueInt > 0 && r.paidInt >= totalDueInt ? 'paid' : 'partial'
  return {
    ...r,
    billableQty,
    totalDueInt,
    remainingInt,
    paymentStatus,
    hasActualData: Boolean(r.hasActualData),
    estimatedCostInt: showCost ? r.estimatedCostInt : null,
    actualCostInt: showCost && r.hasActualData ? r.actualCostInt : null,
    sellingPriceInt: showCost ? r.sellingPriceInt : null,
    profitInt: showCost ? r.profitInt : null,
    profitMarginPctInt: showCost ? r.profitMarginPctInt : null
  }
}

export function listSilkOrdersV2(
  sqlite: Database.Database,
  role: UserRole
): SilkOrderSummaryRow[] {
  const showCost = canViewCostAndProfit(role)
  const rows = sqlite
    .prepare(`${SILK_ORDER_LIST_SELECT} ORDER BY po.id DESC`)
    .all() as SilkOrderListRow[]
  return rows.map((r) => mapSilkOrderRow(r, showCost))
}

export interface SilkOrderSearchFilters {
  /** بحث في رقم الأمر واسم العميل والتصميم والمنتج — بيتطبع عربي (تشكيل/همزات/تاء مربوطة). */
  search?: string
  status?: SilkOrderStatus | 'all'
  customerId?: number | null
  /** من تاريخ (بتاريخ الميعاد) — YYYY-MM-DD. */
  fromDate?: string
  /** لتاريخ (بتاريخ الميعاد) — YYYY-MM-DD. */
  toDate?: string
  page?: number
  pageSize?: number
}

export interface SilkOrderSearchResult {
  rows: SilkOrderSummaryRow[]
  total: number
  page: number
  pageSize: number
}

const SILK_ORDER_PAGE_SIZE_DEFAULT = 20
const SILK_ORDER_PAGE_SIZE_MAX = 200

/** تطبيع بسيط للبحث العربي: تشكيل وتطويل وهمزات وتاء مربوطة وياء. */
function normalizeSearchText(raw: string): string {
  return String(raw)
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * قايمة أوامر السلك سكرين مع فلتر وبحث وصفحات (حل 13).
 *
 * الفلترة بالحالة والعميل والتاريخ بتحصل في SQL (وبتستخدم فهارس production_orders)،
 * والبحث النصي بيتطبع عربي وبعدين بيقسّم لصفحات — عشان «الإجمالي» يبقى إجمالي
 * النتائج المطابقة فعلًا مش إجمالي الصفحة.
 */
export function searchSilkOrdersV2(
  sqlite: Database.Database,
  role: UserRole,
  filters: SilkOrderSearchFilters = {}
): SilkOrderSearchResult {
  const showCost = canViewCostAndProfit(role)
  const where: string[] = []
  const params: unknown[] = []

  if (filters.status && filters.status !== 'all') {
    where.push('po.status = ?')
    params.push(filters.status)
  }
  if (filters.customerId) {
    where.push('po.customer_id = ?')
    params.push(filters.customerId)
  }
  if (filters.fromDate) {
    where.push('po.due_date >= ?')
    params.push(filters.fromDate)
  }
  if (filters.toDate) {
    where.push('po.due_date <= ?')
    params.push(filters.toDate)
  }

  const sql = `${SILK_ORDER_LIST_SELECT}${where.length > 0 ? ` AND ${where.join(' AND ')}` : ''} ORDER BY po.id DESC`
  const all = sqlite.prepare(sql).all(...params) as SilkOrderListRow[]

  const q = normalizeSearchText(filters.search ?? '')
  const matched =
    q.length === 0
      ? all
      : all.filter((r) => {
          const haystack = normalizeSearchText(
            `${r.orderNumber} ${r.customerName} ${r.designName} ${r.customerId}`
          )
          return haystack.includes(q)
        })

  const pageSize = Math.min(
    Math.max(filters.pageSize ?? SILK_ORDER_PAGE_SIZE_DEFAULT, 1),
    SILK_ORDER_PAGE_SIZE_MAX
  )
  const page = Math.max(filters.page ?? 1, 1)
  const start = (page - 1) * pageSize

  return {
    rows: matched.slice(start, start + pageSize).map((r) => mapSilkOrderRow(r, showCost)),
    total: matched.length,
    page,
    pageSize
  }
}

export interface DuplicateSilkOrderInput {
  sourceOrderId: number
  /** بداية الأمر الجديد — افتراضيًا النهاردة. */
  startDate?: string
  /** ميعاد التسليم — افتراضيًا نفس مدة الأمر القديم من بدايته لميعاده. */
  dueDate?: string
  approveImmediately?: boolean
}

function isoDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return isoDateOnly(d)
}

/**
 * تكرار أمر من أمر قديم (حل 19).
 *
 * العميل والتصميم والمقاسات والألوان والمواضع بتتنسخ من الأمر الأصلي، والكمية
 * وسعر القطعة بيتاخدوا من الأمر نفسه — مفيش رقم بيتكتب من جديد. الأمر الجديد
 * بيبدأ مسودة (أو معتمد لو المستخدم طلب) وبلا أي صرف أو إنتاج.
 */
export function duplicateSilkOrder(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: DuplicateSilkOrderInput
) {
  const sourceMeta = sqlite
    .prepare(
      `SELECT po.id, po.start_date AS startDate, po.due_date AS dueDate,
              po.deleted_at AS deletedAt, sod.customer_approved AS customerApproved,
              sod.customer_approved_at AS customerApprovedAt
       FROM production_orders po
       JOIN silkscreen_order_details sod ON sod.production_order_id = po.id
       WHERE po.id = ? AND po.department = 'silk_screen'`
    )
    .get(input.sourceOrderId) as
    | {
        id: number
        startDate: string
        dueDate: string
        deletedAt: string | null
        customerApproved: number
        customerApprovedAt: string
      }
    | undefined
  if (!sourceMeta) throw new Error('أمر السلك سكرين الأصلي غير موجود')
  if (sourceMeta.deletedAt) throw new Error('الأمر الأصلي محذوف — مش ممكن التكرار منه')

  const source = getSilkOrderDetailV2(sqlite, 'admin', input.sourceOrderId)

  const positions = sqlite
    .prepare(
      `SELECT position_type AS positionType, width_cm AS widthCm, height_cm AS heightCm,
              offset_from_collar_cm AS offsetFromCollarCm, offset_from_center_cm AS offsetFromCenterCm,
              reference_point AS referencePoint, per_size_overrides_json AS perSizeOverridesJson,
              rotation_deg AS rotationDeg, notes
       FROM silk_order_positions WHERE production_order_id = ? ORDER BY id ASC`
    )
    .all(input.sourceOrderId) as Array<{
    positionType: 'front' | 'back' | 'sleeve' | 'pocket' | 'hem'
    widthCm: number
    heightCm: number
    offsetFromCollarCm: number
    offsetFromCenterCm: number
    referencePoint: string
    perSizeOverridesJson: string
    rotationDeg: number
    notes: string
  }>

  const colors = sqlite
    .prepare(
      `SELECT color_name AS colorName, hex_code AS hexCode, pantone_code AS pantoneCode,
              is_underbase AS isUnderbase, ink_type_id AS inkTypeId, recipe_id AS recipeId,
              mesh_count AS meshCount, area_cm2 AS areaCm2, coverage_pct AS coveragePct,
              screen_id AS screenId, screen_mode AS screenMode, flash_after AS flashAfter,
              notes, garment_color AS garmentColor, garment_hex AS garmentHex
       FROM silk_order_colors WHERE production_order_id = ? ORDER BY sort_order ASC`
    )
    .all(input.sourceOrderId) as Array<{
    colorName: string
    hexCode: string
    pantoneCode: string
    isUnderbase: number
    inkTypeId: number | null
    recipeId: number | null
    meshCount: number
    areaCm2: number
    coveragePct: number
    screenId: number | null
    screenMode: string
    flashAfter: number
    notes: string
    garmentColor: string
    garmentHex: string
  }>

  const startDate = input.startDate ?? isoDateOnly(new Date())
  const sourceSpanDays = Math.max(
    0,
    Math.round(
      (new Date(`${sourceMeta.dueDate}T00:00:00Z`).getTime() -
        new Date(`${sourceMeta.startDate}T00:00:00Z`).getTime()) /
        86_400_000
    )
  )
  const dueDate = input.dueDate ?? addDays(startDate, sourceSpanDays)
  const unitPrice =
    source.qty > 0 && source.sellingPriceInt !== null
      ? source.sellingPriceInt / MONEY_SCALE / source.qty
      : 0

  return createSilkOrderV2(sqlite, actorUserId, role, {
    sourceType: source.sourceType,
    // أمر جديد مش مربوط بأمر خياطة قديم — الربط بيتم لو المستخدم عمله بنفسه
    sewingOrderId: null,
    customerId: source.customerId,
    productName: source.productName,
    designName: source.designName,
    positionsText: source.positionsText,
    pressType: source.pressType,
    fabricType: source.fabricType,
    priority: source.priority,
    startDate,
    dueDate,
    designImagePath: source.designImagePath,
    designVersion: source.designVersion,
    customerApproved: sourceMeta.customerApproved === 1,
    customerApprovedAt: sourceMeta.customerApprovedAt || undefined,
    isRush: source.priority !== 'normal',
    sellingPricePerPiece: unitPrice,
    approveImmediately: input.approveImmediately === true,
    matrix: source.matrix.map((m) => ({
      size: m.size,
      garmentColor: m.garmentColor,
      qty: m.qty,
      blanksSource: m.blanksSource,
      blankItemId: m.blankItemId
    })),
    positions: positions.map((p) => ({
      positionType: p.positionType,
      widthCm: p.widthCm,
      heightCm: p.heightCm,
      offsetFromCollarCm: p.offsetFromCollarCm,
      offsetFromCenterCm: p.offsetFromCenterCm,
      referencePoint: p.referencePoint,
      perSizeOverridesJson: p.perSizeOverridesJson,
      rotationDeg: p.rotationDeg,
      notes: p.notes
    })),
    colors: colors.map((c) => ({
      colorName: c.colorName,
      hexCode: c.hexCode,
      pantoneCode: c.pantoneCode,
      isUnderbase: c.isUnderbase === 1,
      inkTypeId: c.inkTypeId,
      recipeId: c.recipeId,
      meshCount: c.meshCount,
      areaCm2: c.areaCm2,
      coveragePct: c.coveragePct,
      // شبلونة مستعملة بتفضل مربوطة، والشبلونة الجديدة بتتعمل من الأول للأمر الجديد
      screenId: c.screenMode === 'reuse' ? c.screenId : null,
      screenMode: c.screenMode === 'reuse' ? 'reuse' : 'new',
      flashAfter: c.flashAfter === 1,
      notes: c.notes,
      garmentColor: c.garmentColor,
      garmentHex: c.garmentHex
    }))
  })
}

export function getSilkOrderDetailV2(
  sqlite: Database.Database,
  role: UserRole,
  orderId: number
) {
  const showCost = canViewCostAndProfit(role)
  const row = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.customer_id AS customerId,
              c.name AS customerName, po.status, po.start_date AS startDate,
              po.due_date AS dueDate, po.qty,
              po.estimated_cost_int AS estimatedCostInt,
              po.actual_cost_int AS actualCostInt,
              po.selling_price_int AS sellingPriceInt,
              po.profit_int AS profitInt,
              po.profit_margin_pct_int AS profitMarginPctInt,
              sod.design_name AS designName, sod.source_type AS sourceType,
              sod.sewing_order_id AS sewingOrderId, sod.product_name AS productName,
              sod.positions_text AS positionsText, sod.press_type AS pressType,
              sod.fabric_type AS fabricType, sod.priority,
              sod.design_image_path AS designImagePath, sod.design_version AS designVersion,
              sod.design_image_hash AS designImageHash, sod.design_image_bytes AS designImageBytes,
              sod.design_image_stored_at AS designImageStoredAt,
              sod.customer_approved AS customerApproved, sod.approval_locked AS approvalLocked,
              sod.estimated_snapshot_json AS estimatedSnapshotJson,
              sod.has_actual_data AS hasActualData, sod.cancel_reason AS cancelReason
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       JOIN silkscreen_order_details sod ON sod.production_order_id = po.id
       WHERE po.id = ?`
    )
    .get(orderId) as
    | {
        id: number
        orderNumber: string
        customerId: number
        customerName: string
        status: SilkOrderStatus
        startDate: string
        dueDate: string
        qty: number
        estimatedCostInt: number
        actualCostInt: number
        sellingPriceInt: number
        profitInt: number
        profitMarginPctInt: number
        designName: string
        sourceType: 'internal_sewing' | 'external'
        sewingOrderId: number | null
        productName: string
        positionsText: string
        pressType: 'manual_carousel' | 'automatic'
        fabricType: string
        priority: 'normal' | 'urgent' | 'critical'
        designImagePath: string
        designImageHash: string
        designImageBytes: number
        designImageStoredAt: string
        designVersion: string
        customerApproved: number
        approvalLocked: number
        estimatedSnapshotJson: string
        hasActualData: number
        cancelReason: string
      }
    | undefined

  if (!row) throw new Error('أمر السلك سكرين غير موجود')

  const matrix = sqlite
    .prepare(
      `SELECT id, size, garment_color AS garmentColor, qty, blanks_source AS blanksSource,
              blank_item_id AS blankItemId, issued_qty AS issuedQty
       FROM silk_order_matrix WHERE production_order_id = ? ORDER BY id ASC`
    )
    .all(orderId) as Array<{
    id: number
    size: string
    garmentColor: string
    qty: number
    blanksSource: 'own' | 'customer'
    blankItemId: number | null
    issuedQty: number
  }>

  const colors = sqlite
    .prepare(
      `SELECT id, sort_order AS sortOrder, color_name AS colorName, is_underbase AS isUnderbase,
              ink_type_id AS inkTypeId, recipe_id AS recipeId, mesh_count AS meshCount,
              area_cm2 AS areaCm2, coverage_pct AS coveragePct, screen_id AS screenId,
              screen_mode AS screenMode, planned_ink_g AS plannedInkG,
              garment_color AS garmentColor, garment_hex AS garmentHex
       FROM silk_order_colors WHERE production_order_id = ? ORDER BY sort_order ASC`
    )
    .all(orderId) as Array<{
    id: number
    sortOrder: number
    colorName: string
    isUnderbase: number
    inkTypeId: number | null
    recipeId: number | null
    meshCount: number
    areaCm2: number
    coveragePct: number
    screenId: number | null
    screenMode: string
    plannedInkG: number
    garmentColor: string
    garmentHex: string
  }>

  const notes = sqlite
    .prepare(
      `SELECT id, note_text AS noteText, created_at AS createdAt
       FROM silk_order_notes WHERE production_order_id = ? ORDER BY id DESC`
    )
    .all(orderId) as Array<{ id: number; noteText: string; createdAt: string }>

  return {
    ...row,
    customerApproved: Boolean(row.customerApproved),
    approvalLocked: Boolean(row.approvalLocked),
    hasActualData: Boolean(row.hasActualData),
    estimatedCostInt: showCost ? row.estimatedCostInt : null,
    actualCostInt: showCost && row.hasActualData ? row.actualCostInt : null,
    sellingPriceInt: showCost ? row.sellingPriceInt : null,
    profitInt: showCost ? row.profitInt : null,
    profitMarginPctInt: showCost ? row.profitMarginPctInt : null,
    estimatedSnapshotJson: showCost ? row.estimatedSnapshotJson : '{}',
    matrix,
    colors: colors.map((c) => ({ ...c, isUnderbase: Boolean(c.isUnderbase) })),
    notes
  }
}

export function transitionSilkOrderStatus(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    orderId: number
    nextStatus: SilkOrderStatus
    reason?: string
    /** سبب تجاوز الحد الائتماني وقت الاعتماد. */
    creditOverrideReason?: string
  }
) {
  const order = getSilkOrderDetailV2(sqlite, 'admin', input.orderId)
  const allowed = ALLOWED_TRANSITIONS[order.status] ?? []
  if (!allowed.includes(input.nextStatus)) {
    throw new Error(`انتقال الحالة غير مسموح من (${order.status}) إلى (${input.nextStatus})`)
  }

  if (input.nextStatus === 'cancelled' && !(input.reason ?? '').trim()) {
    throw new Error('يجب كتابة سبب الإلغاء')
  }

  const tx = sqlite.transaction(() => {
    if (input.nextStatus === 'approved') {
      // الحد الائتماني بيتنفّذ وقت الاعتماد: الاعتماد هو لحظة الالتزام بالمبلغ.
      assertSilkCreditLimit(
        sqlite,
        actorUserId,
        role,
        order.customerId,
        order.sellingPriceInt ?? 0,
        input.creditOverrideReason
      )
      // Freeze Part A snapshot if not yet frozen
      const ownLine = order.matrix.find((m) => m.blanksSource === 'own' && m.blankItemId)
      const engineIn = buildSilkScreenEngineInputFromDb(sqlite, {
        goodQty: order.qty,
        fabricType: order.fabricType,
        pressType: order.pressType,
        blanksSource: ownLine ? 'own' : 'customer',
        blankItemId: ownLine?.blankItemId ?? null,
        isRush: order.priority !== 'normal',
        sellingPricePerPiece: order.sellingPriceInt ? order.sellingPriceInt / MONEY_SCALE / order.qty : 0,
        colors: order.colors.map((c) => ({
          name: c.colorName,
          isUnderbase: c.isUnderbase,
          inkTypeId: c.inkTypeId,
          recipeId: c.recipeId,
          areaCm2: c.areaCm2,
          coveragePct: c.coveragePct,
          meshCount: c.meshCount,
          screenMode: (c.screenMode === 'reuse' ? 'reuse' : 'new') as 'new' | 'reuse',
          screenId: c.screenId
        }))
      })
      const snap = calculateSilkScreenCost(engineIn)
      sqlite
        .prepare(
          `UPDATE silkscreen_order_details SET estimated_snapshot_json = ? WHERE production_order_id = ?`
        )
        .run(JSON.stringify(snap), order.id)
    }

    if (input.nextStatus === 'in_progress') {
      const reqFieldsRow = sqlite
        .prepare(`SELECT value FROM app_settings WHERE key = 'silk_require_print_sheet_fields'`)
        .get() as { value: string } | undefined
      const requireFields = (reqFieldsRow?.value ?? 'true') === 'true'
      if (requireFields) {
        const posCount = (
          sqlite
            .prepare(
              `SELECT COUNT(*) AS cnt FROM silk_order_positions
               WHERE production_order_id = ? AND width_cm > 0 AND height_cm > 0`
            )
            .get(order.id) as { cnt: number }
        ).cnt
        if (!order.designImagePath.trim()) {
          throw new Error('لا يمكن بدء الطباعة بدون صورة التصميم (إعدادات ورقة الطباعة)')
        }
        if (posCount === 0) {
          throw new Error('لا يمكن بدء الطباعة بدون أبعاد موضع السقوط (إعدادات ورقة الطباعة)')
        }
        if (order.colors.length === 0 || order.matrix.length === 0) {
          throw new Error('لا يمكن بدء الطباعة بدون قائمة الألوان ومصفوفة المقاسات')
        }
      }

      sqlite
        .prepare(
          `UPDATE silkscreen_order_details SET approval_locked = 1 WHERE production_order_id = ?`
        )
        .run(order.id)
      // Increment screen use_count for linked screens
      for (const c of order.colors) {
        if (c.screenId) {
          sqlite
            .prepare(`UPDATE silk_screens SET use_count = use_count + 1 WHERE id = ?`)
            .run(c.screenId)
        }
      }
    }

    if (input.nextStatus === 'completed') {
      const actualInt = order.actualCostInt ?? 0
      if (actualInt > 0) {
        postSilkCompletion(sqlite, order.orderNumber, order.id, actualInt, order.sourceType)
      }
    }

    if (input.nextStatus === 'cancelled') {
      sqlite
        .prepare(
          `UPDATE silkscreen_order_details SET cancel_reason = ? WHERE production_order_id = ?`
        )
        .run(input.reason!.trim(), order.id)
      // Return any issued blanks back to SILKSCREEN store
      for (const m of order.matrix) {
        if (m.issuedQty > 0 && m.blankItemId) {
          executeInventoryOperation(sqlite, actorUserId, role, {
            operation: 'return_from_order',
            itemId: m.blankItemId,
            locationCode: 'SILKSCREEN',
            ownerType: m.blanksSource,
            ownerCustomerId: m.blanksSource === 'customer' ? order.customerId : null,
            qty: m.issuedQty,
            unitCost: 0,
            productionOrderId: order.id,
            deliveryNoteNo: '',
            reason: `إرجاع خامات عند إلغاء الأمر: ${input.reason}`,
            colorLot: '',
            paymentMethod: 'credit'
          })
          sqlite
            .prepare(`UPDATE silk_order_matrix SET issued_qty = 0 WHERE id = ?`)
            .run(m.id)
        }
      }
    }

    sqlite
      .prepare(`UPDATE production_orders SET status = ? WHERE id = ?`)
      .run(input.nextStatus, order.id)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'STATUS_TRANSITION',
      tableName: 'production_orders',
      recordId: String(order.id),
      newValue: { from: order.status, to: input.nextStatus, reason: input.reason ?? '' }
    })
  })

  tx()
  return getSilkOrderDetailV2(sqlite, role, order.id)
}

export function deleteSilkOrder(sqlite: Database.Database, actorUserId: number, orderId: number): void {
  const issuedRow = sqlite
    .prepare(
      `SELECT COALESCE(SUM(issued_qty), 0) AS issued FROM silk_order_matrix WHERE production_order_id = ?`
    )
    .get(orderId) as { issued: number }
  const logsRow = sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt FROM silk_stage_logs WHERE production_order_id = ?`
    )
    .get(orderId) as { cnt: number }
  const movRow = sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt FROM stock_movements WHERE production_order_id = ?`
    )
    .get(orderId) as { cnt: number }

  if (issuedRow.issued > 0 || logsRow.cnt > 0 || movRow.cnt > 0) {
    throw new Error('لا يمكن حذف أمر السلك سكرين بعد صرف خامات أو تسجيل إنتاج')
  }

  sqlite
    .prepare(`UPDATE production_orders SET deleted_at = ? WHERE id = ?`)
    .run(new Date().toISOString(), orderId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DELETE',
    tableName: 'production_orders',
    recordId: String(orderId),
    newValue: { deleted: true }
  })
}

export function addSilkOrderNote(
  sqlite: Database.Database,
  actorUserId: number,
  orderId: number,
  noteText: string
) {
  if (!noteText.trim()) throw new Error('نص الملاحظة مطلوب')
  const now = new Date().toISOString()
  const info = sqlite
    .prepare(
      `INSERT INTO silk_order_notes (production_order_id, note_text, created_by, created_at)
       VALUES (?, ?, ?, ?)`
    )
    .run(orderId, noteText.trim(), actorUserId, now)
  return { id: Number(info.lastInsertRowid), noteText: noteText.trim(), createdAt: now }
}

export function issueSilkMaterial(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    orderId: number
    matrixId?: number | null
    itemId: number
    ownerType: 'own' | 'customer'
    qty: number
    reason?: string
  }
): void {
  const order = getSilkOrderDetailV2(sqlite, 'admin', input.orderId)
  if (order.status === 'draft' || order.status === 'cancelled') {
    throw new Error('يجب اعتماد الأمر قبل صرف الخامات')
  }

  const thresholdPct = getSettingNum(sqlite, 'silk_over_issue_threshold_pct', 10)
  if (input.matrixId) {
    const line = order.matrix.find((m) => m.id === input.matrixId)
    if (line) {
      const nextIssued = line.issuedQty + input.qty
      const maxAllowed = line.qty * (1 + thresholdPct / 100)
      if (nextIssued > maxAllowed && !(input.reason ?? '').trim()) {
        throw new Error(
          `تجاوز الصرف الحد المسموح فوق الخطة (${thresholdPct}%). يرجى كتابة السبب.`
        )
      }
    }
  }

  const item = sqlite
    .prepare(`SELECT avg_cost_int AS avgCostInt FROM items WHERE id = ?`)
    .get(input.itemId) as { avgCostInt: number } | undefined
  if (!item) throw new Error('الصنف غير موجود')

  const tx = sqlite.transaction(() => {
    executeInventoryOperation(sqlite, actorUserId, role, {
      operation: 'issue_to_order',
      itemId: input.itemId,
      locationCode: 'SILKSCREEN',
      ownerType: input.ownerType,
      ownerCustomerId: input.ownerType === 'customer' ? order.customerId : null,
      qty: input.qty,
      unitCost: 0,
      productionOrderId: order.id,
      deliveryNoteNo: '',
      reason: input.reason || `صرف لأمر ${order.orderNumber}`,
      colorLot: '',
      paymentMethod: 'credit'
    })

    if (input.matrixId) {
      sqlite
        .prepare(`UPDATE silk_order_matrix SET issued_qty = issued_qty + ? WHERE id = ?`)
        .run(input.qty, input.matrixId)
    }

    if (input.ownerType === 'own') {
      const costInt = multiplyQtyByMoney(toQtyInt(input.qty), item.avgCostInt)
      postSilkMaterialIssueToWip(sqlite, order.orderNumber, order.id, costInt, 'own')
      const nextActual = (order.actualCostInt ?? 0) + costInt
      const nextProfit = (order.sellingPriceInt ?? 0) - nextActual
      const nextMargin =
        (order.sellingPriceInt ?? 0) > 0
          ? Math.round((nextProfit / (order.sellingPriceInt ?? 1)) * 10000)
          : 0
      sqlite
        .prepare(
          `UPDATE production_orders SET actual_cost_int = ?, profit_int = ?, profit_margin_pct_int = ? WHERE id = ?`
        )
        .run(nextActual, nextProfit, nextMargin, order.id)
      sqlite
        .prepare(`UPDATE silkscreen_order_details SET has_actual_data = 1 WHERE production_order_id = ?`)
        .run(order.id)
    }
  })

  tx()
}

export interface SilkVarianceRow {
  metric: 'ink_g' | 'minutes' | 'blanks' | 'waste_pcs'
  label: string
  estimated: number
  actual: number
  variancePct: number
  status: 'green' | 'orange' | 'red'
}

export function getSilkOrderVariance(
  sqlite: Database.Database,
  orderId: number
): SilkVarianceRow[] {
  const order = getSilkOrderDetailV2(sqlite, 'admin', orderId)
  const greenPct = getSettingNum(sqlite, 'silk_variance_green_pct', 5)
  const orangePct = getSettingNum(sqlite, 'silk_variance_orange_pct', 15)

  let snap: SilkScreenEngineOutput | null = null
  try {
    if (order.estimatedSnapshotJson && order.estimatedSnapshotJson !== '{}') {
      snap = JSON.parse(order.estimatedSnapshotJson) as SilkScreenEngineOutput
    }
  } catch {
    snap = null
  }

  const plannedInkG = order.colors.reduce((acc, c) => acc + c.plannedInkG, 0)
  const plannedMinutes = snap ? Math.round((snap.grossQty / 100) * 60) : order.qty
  const plannedBlanks = order.qty
  const plannedWaste = snap ? snap.spoiledQty : Math.ceil(order.qty * 0.03)

  const logsAgg = sqlite
    .prepare(
      `SELECT COALESCE(SUM(ink_out_g - ink_returned_g), 0) AS actualInkG,
              COALESCE(SUM(setup_minutes + print_minutes + cure_minutes + finishing_minutes), 0) AS actualMin,
              COALESCE(SUM(good_qty + defect_qty), 0) AS actualBlanks,
              COALESCE(SUM(defect_qty), 0) AS actualWaste
       FROM silk_stage_logs
       WHERE production_order_id = ?`
    )
    .get(orderId) as {
    actualInkG: number
    actualMin: number
    actualBlanks: number
    actualWaste: number
  }

  const classify = (est: number, act: number): { pct: number; status: 'green' | 'orange' | 'red' } => {
    if (est <= 0) return { pct: 0, status: 'green' }
    const pct = new Decimal(act - est).div(est).times(100).toDecimalPlaces(2).toNumber()
    const absPct = Math.abs(pct)
    const status = absPct <= greenPct ? 'green' : absPct <= orangePct ? 'orange' : 'red'
    return { pct, status }
  }

  const rows: Array<{ metric: SilkVarianceRow['metric']; label: string; est: number; act: number }> = [
    { metric: 'ink_g', label: 'استهلاك الحبر (جم)', est: plannedInkG, act: logsAgg.actualInkG },
    { metric: 'minutes', label: 'إجمالي الدقائق', est: plannedMinutes, act: logsAgg.actualMin },
    { metric: 'blanks', label: 'التيشيرتات المشغلة', est: plannedBlanks, act: logsAgg.actualBlanks },
    { metric: 'waste_pcs', label: 'الهالك (قطعة)', est: plannedWaste, act: logsAgg.actualWaste }
  ]

  return rows.map((r) => {
    const c = classify(r.est, r.act)
    return {
      metric: r.metric,
      label: r.label,
      estimated: r.est,
      actual: r.act,
      variancePct: c.pct,
      status: c.status
    }
  })
}
