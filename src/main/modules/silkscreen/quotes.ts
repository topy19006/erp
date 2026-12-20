import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { fromMoneyInt, toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { assertQuoteConvertible, defaultValidUntil, isExpired } from '@main/modules/costing/quoteValidity'
import { recordPriceChange, recordQuotationVersion } from '@main/modules/costing/priceHistory'
import { CreateSilkOrderV2Schema } from '@shared/contracts'
import { createSilkOrderV2, type CreateSilkOrderV2Input } from './orders'

/**
 * عروض أسعار السلك سكرين (حل 12).
 *
 * نفس منطق DTF والقص: رقم متسلسل، صلاحية من الإعدادات، وحالة، وتحويل لأمر.
 * عرض السعر بيحتفظ ببيانات الأمر كاملة (المقاسات والألوان والمواضع) عشان
 * التحويل ميبنيش أرقام من دماغه: الأمر بيتعمل بنفس اللي اتسعّر عليه.
 */

export type SilkQuoteStatus = 'draft' | 'sent' | 'accepted' | 'converted' | 'rejected'

const QUOTE_STATUSES: SilkQuoteStatus[] = ['draft', 'sent', 'accepted', 'converted', 'rejected']

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  const parsed = Number(row?.value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function nextSilkQuoteNumber(sqlite: Database.Database, year?: number): string {
  const yr = year ?? new Date().getFullYear()
  const prefix = `QT-SILK-${yr}-`
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(quote_number, ?) AS INTEGER)), 0) + 1 AS nextSeq
       FROM silk_quotations WHERE quote_number LIKE ?`
    )
    .get(prefix.length + 1, `${prefix}%`) as { nextSeq: number }
  return `${prefix}${String(row.nextSeq).padStart(4, '0')}`
}

export interface SilkQuotationDto {
  id: number
  quoteNumber: string
  customerId: number
  customerName: string
  quoteDate: string
  validUntil: string
  status: SilkQuoteStatus
  designName: string
  productName: string
  colorCount: number
  qty: number
  unitPriceInt: number
  subtotalInt: number
  vatInt: number
  totalInt: number
  convertedOrderId: number | null
  convertedOrderNumber: string | null
  rejectedReason: string
  notes: string
  /** العرض فات تاريخ صلاحيته — التحويل بيتطلب إعادة تسعير. */
  expired: boolean
  /** العرض جاهز للتحويل (فيه بيانات الأمر كاملة). */
  convertible: boolean
}

export interface CreateSilkQuotationInput {
  customerId: number
  quoteDate: string
  validUntil?: string
  designName: string
  productName?: string
  colorCount?: number
  qty: number
  unitPriceEgp: number
  notes?: string
  vatRatePct?: number
  /** بيانات الأمر اللي العرض اتبني عليها (نفس مدخلات إنشاء أمر السلك). */
  orderPayload?: unknown
}

function readQuoteRows(
  sqlite: Database.Database,
  where: string,
  params: Array<string | number>
): SilkQuotationDto[] {
  const today = new Date().toISOString().slice(0, 10)
  const rows = sqlite
    .prepare(
      `SELECT q.id, q.quote_number AS quoteNumber, q.customer_id AS customerId,
              COALESCE(c.name, '') AS customerName, q.quote_date AS quoteDate,
              q.valid_until AS validUntil, q.status, q.design_name AS designName,
              q.product_name AS productName, q.color_count AS colorCount, q.qty,
              q.unit_price_int AS unitPriceInt, q.subtotal_int AS subtotalInt,
              q.vat_int AS vatInt, q.total_int AS totalInt,
              q.converted_order_id AS convertedOrderId,
              COALESCE(po.order_number, '') AS convertedOrderNumber,
              q.rejected_reason AS rejectedReason, q.notes, q.order_payload_json AS orderPayloadJson
       FROM silk_quotations q
       LEFT JOIN customers c ON c.id = q.customer_id
       LEFT JOIN production_orders po ON po.id = q.converted_order_id
       ${where}
       ORDER BY q.id DESC`
    )
    .all(...params) as Array<{
    id: number
    quoteNumber: string
    customerId: number
    customerName: string
    quoteDate: string
    validUntil: string
    status: string
    designName: string
    productName: string
    colorCount: number
    qty: number
    unitPriceInt: number
    subtotalInt: number
    vatInt: number
    totalInt: number
    convertedOrderId: number | null
    convertedOrderNumber: string
    rejectedReason: string
    notes: string
    orderPayloadJson: string
  }>

  return rows.map((row) => ({
    id: row.id,
    quoteNumber: row.quoteNumber,
    customerId: row.customerId,
    customerName: row.customerName,
    quoteDate: row.quoteDate.slice(0, 10),
    validUntil: row.validUntil.slice(0, 10),
    status: (QUOTE_STATUSES.includes(row.status as SilkQuoteStatus)
      ? row.status
      : 'draft') as SilkQuoteStatus,
    designName: row.designName,
    productName: row.productName,
    colorCount: row.colorCount,
    qty: row.qty,
    unitPriceInt: row.unitPriceInt,
    subtotalInt: row.subtotalInt,
    vatInt: row.vatInt,
    totalInt: row.totalInt,
    convertedOrderId: row.convertedOrderId,
    convertedOrderNumber: row.convertedOrderNumber || null,
    rejectedReason: row.rejectedReason,
    notes: row.notes,
    expired: isExpired(row.validUntil, today),
    convertible: hasOrderPayload(row.orderPayloadJson)
  }))
}

function hasOrderPayload(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw) as { matrix?: unknown; colors?: unknown }
    return Array.isArray(parsed.matrix) && Array.isArray(parsed.colors) && parsed.colors.length > 0
  } catch {
    return false
  }
}

export function listSilkQuotations(sqlite: Database.Database): SilkQuotationDto[] {
  return readQuoteRows(sqlite, '', [])
}

export function getSilkQuotation(sqlite: Database.Database, quotationId: number): SilkQuotationDto {
  const rows = readQuoteRows(sqlite, 'WHERE q.id = ?', [quotationId])
  const quote = rows[0]
  if (!quote) throw new Error('عرض السعر غير موجود')
  return quote
}

export function createSilkQuotation(
  sqlite: Database.Database,
  actorUserId: number,
  input: CreateSilkQuotationInput
): SilkQuotationDto {
  const designName = input.designName.trim()
  if (!designName) throw new Error('اسم التصميم مطلوب')
  if (!Number.isFinite(input.qty) || input.qty <= 0) throw new Error('الكمية يجب أن تكون أكبر من صفر')
  const unitPriceInt = toMoneyInt(input.unitPriceEgp)
  if (unitPriceInt <= 0) throw new Error('سعر القطعة يجب أن يكون أكبر من صفر')

  const quoteDate = input.quoteDate.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(quoteDate)) throw new Error('تاريخ العرض غير صحيح')
  const validUntil = (input.validUntil ?? defaultValidUntil(sqlite, quoteDate)).slice(0, 10)
  if (validUntil < quoteDate) throw new Error('تاريخ صلاحية العرض قبل تاريخ العرض')

  const subtotalInt = unitPriceInt * input.qty
  const vatRatePct = input.vatRatePct ?? getSettingNum(sqlite, 'default_vat_pct', 0)
  const vatInt = Math.round((subtotalInt * vatRatePct) / 100)
  const totalInt = subtotalInt + vatInt

  const customer = sqlite
    .prepare(`SELECT id FROM customers WHERE id = ? AND deleted_at IS NULL`)
    .get(input.customerId) as { id: number } | undefined
  if (!customer) throw new Error('العميل غير موجود')

  // بيانات الأمر بتتحفظ زي ما هي وبتستخدم حرفيًا وقت التحويل، فلو ناقصة
  // العرض بيتحفظ وبعدين يفشل التحويل برسالة غامضة. بنرفضها من الأول برسالة واضحة.
  let payloadJson = '{}'
  if (input.orderPayload !== undefined && input.orderPayload !== null) {
    const parsedPayload = CreateSilkOrderV2Schema.safeParse(input.orderPayload)
    if (!parsedPayload.success) {
      const first = parsedPayload.error.issues[0]
      throw new Error(
        `بيانات العرض ناقصة — الحقل «${first?.path.join('.') || 'orderPayload'}»: ${first?.message ?? 'غير صالح'}`
      )
    }
    payloadJson = JSON.stringify(parsedPayload.data)
  }

  const quoteId = sqlite.transaction(() => {
    const quoteNumber = nextSilkQuoteNumber(sqlite, Number(quoteDate.slice(0, 4)))
    const info = sqlite
      .prepare(
        `INSERT INTO silk_quotations
         (quote_number, customer_id, quote_date, valid_until, status, design_name, product_name,
          color_count, qty, unit_price_int, subtotal_int, vat_int, total_int,
          order_payload_json, notes, created_by, created_at)
         VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        quoteNumber,
        input.customerId,
        quoteDate,
        validUntil,
        designName,
        (input.productName ?? '').trim(),
        Math.max(0, Math.round(input.colorCount ?? 0)),
        input.qty,
        unitPriceInt,
        subtotalInt,
        vatInt,
        totalInt,
        payloadJson,
        (input.notes ?? '').trim(),
        actorUserId,
        new Date().toISOString()
      )
    const id = Number(info.lastInsertRowid)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE',
      tableName: 'silk_quotations',
      recordId: String(id),
      newValue: { quoteNumber, customerId: input.customerId, qty: input.qty, totalInt }
    })
    return id
  })()

  recordPriceChange(sqlite, actorUserId, {
    entityType: 'silk_quotation',
    entityId: quoteId,
    fieldName: 'unit_price_int',
    oldValueInt: null,
    newValueInt: toMoneyInt(input.unitPriceEgp),
    reason: 'إنشاء عرض سعر'
  })
  recordQuotationVersion(sqlite, actorUserId, quoteId, 'إصدار أول عند إنشاء العرض')
  return getSilkQuotation(sqlite, quoteId)
}

export function setSilkQuotationStatus(
  sqlite: Database.Database,
  actorUserId: number,
  input: { quotationId: number; status: SilkQuoteStatus; reason?: string }
): SilkQuotationDto {
  const quote = getSilkQuotation(sqlite, input.quotationId)
  if (quote.status === 'converted') throw new Error('العرض اتحول لأمر — حالته ثابتة')
  if (input.status === 'converted') {
    throw new Error('التحويل بيتم من زرار تحويل لأمر مش بتغيير الحالة')
  }
  if (input.status === 'rejected' && !(input.reason ?? '').trim()) {
    throw new Error('سبب الرفض مطلوب')
  }

  sqlite.transaction(() => {
    sqlite
      .prepare(
        `UPDATE silk_quotations SET status = ?, rejected_reason = ?, last_follow_up_at = ? WHERE id = ?`
      )
      .run(
        input.status,
        input.status === 'rejected' ? input.reason!.trim() : quote.rejectedReason,
        input.status === 'sent' ? new Date().toISOString() : null,
        input.quotationId
      )
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'STATUS_TRANSITION',
      tableName: 'silk_quotations',
      recordId: String(input.quotationId),
      oldValue: { status: quote.status },
      newValue: { status: input.status, reason: input.reason ?? '' }
    })
    recordQuotationVersion(
      sqlite,
      actorUserId,
      input.quotationId,
      input.status === 'rejected' ? `مرفوض: ${input.reason ?? ''}` : `تغيير الحالة إلى ${input.status}`
    )
  })()

  return getSilkQuotation(sqlite, input.quotationId)
}

/**
 * تحويل عرض السعر لأمر سلك سكرين بنفس البيانات اللي اتسعّر عليها.
 * العرض المنتهي بيترفض (لازم إعادة تسعير)، والأمر بيتولد كمسودة عشان يمر
 * على نفس بوابة الاعتماد والحد الائتماني.
 */
export function convertSilkQuotationToOrder(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  quotationId: number,
  today?: string
) {
  const quote = getSilkQuotation(sqlite, quotationId)
  if (quote.convertedOrderId) throw new Error('عرض السعر اتحول لأمر قبل كده')
  if (quote.status === 'rejected') throw new Error('عرض السعر مرفوض — مش بيتحول لأمر')
  assertQuoteConvertible(
    sqlite,
    { validUntil: quote.validUntil, quoteNumber: quote.quoteNumber },
    today ?? new Date().toISOString()
  )

  const raw = readPayload(sqlite, quotationId)
  if (!raw) {
    throw new Error(
      `عرض السعر ${quote.quoteNumber} ناقص بيانات المقاسات والألوان — أعد إنشاءه من حاسبة السعر قبل التحويل`
    )
  }

  const orderInput: CreateSilkOrderV2Input = {
    ...raw,
    customerId: quote.customerId,
    designName: quote.designName,
    productName: quote.productName || raw.productName || 'منتج',
    sellingPricePerPiece: fromMoneyInt(quote.unitPriceInt).toNumber(),
    approveImmediately: false,
    startDate: (today ?? new Date().toISOString()).slice(0, 10),
    dueDate: raw.dueDate || quote.validUntil
  }

  const order = createSilkOrderV2(sqlite, actorUserId, role, orderInput)

  sqlite.transaction(() => {
    sqlite
      .prepare(
        `UPDATE silk_quotations SET status = 'converted', converted_order_id = ?, converted_at = ? WHERE id = ?`
      )
      .run(order.id, new Date().toISOString(), quotationId)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CONVERT_QUOTATION',
      tableName: 'silk_quotations',
      recordId: String(quotationId),
      newValue: { orderId: order.id, orderNumber: order.orderNumber }
    })
  })()

  return order
}

function readPayload(sqlite: Database.Database, quotationId: number): CreateSilkOrderV2Input | null {
  const row = sqlite
    .prepare(`SELECT order_payload_json AS payload FROM silk_quotations WHERE id = ?`)
    .get(quotationId) as { payload: string } | undefined
  if (!row) return null
  try {
    const parsed = JSON.parse(row.payload) as Partial<CreateSilkOrderV2Input>
    if (!Array.isArray(parsed.matrix) || parsed.matrix.length === 0) return null
    if (!Array.isArray(parsed.colors) || parsed.colors.length === 0) return null
    return parsed as CreateSilkOrderV2Input
  } catch {
    return null
  }
}
