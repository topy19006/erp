import type Database from 'better-sqlite3'
import { fromMoneyInt, toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { assertQuoteConvertible } from '@main/modules/costing/quoteValidity'

/**
 * أمر البيع: بيع منتج جاهز أو خدمة — مش أمر تشغيل.
 *
 * الفرق الجوهري: أمر التشغيل (production_orders) بيدخل الورشة ويستهلك خامات
 * ووقت ماكينات، وأمر البيع مستند تجاري بيسجّل اللي اتباع بسعر العرض.
 * المسار هنا: عرض سعر ← أمر بيع بضغطة، والسطور والأسعار والخصم بيتنقلوا زي ما
 * اتسعّر عليهم بالظبط، من غير أي إعادة تسعير أو أي أمر تشغيل.
 */

export type SalesQuoteKind = 'silk' | 'dtf' | 'lc'

export const SALES_ORDER_STATUSES = ['draft', 'confirmed', 'delivered', 'cancelled'] as const
export type SalesOrderStatus = (typeof SALES_ORDER_STATUSES)[number]

const QUOTE_KIND_LABEL: Record<SalesQuoteKind, string> = {
  silk: 'سلك سكرين',
  dtf: 'DTF',
  lc: 'قص ونقش'
}

export interface SalesOrderLineDto {
  id: number
  lineNo: number
  itemId: number | null
  description: string
  unit: string
  qty: number
  unitPriceInt: number
  discountInt: number
  netInt: number
  vatInt: number
  totalInt: number
}

export interface SalesOrderDto {
  id: number
  orderNumber: string
  customerId: number
  customerName: string
  orderDate: string
  deliveryDate: string
  status: SalesOrderStatus
  sourceType: string
  sourceQuoteKind: string
  sourceQuoteId: number | null
  sourceQuoteNumber: string
  subtotalInt: number
  discountKind: string
  discountValueInt: number
  discountAmountInt: number
  vatInt: number
  totalInt: number
  notes: string
  cancelReason: string
  createdAt: string
  lines: SalesOrderLineDto[]
}

interface QuoteSnapshotLine {
  description: string
  qty: number
  unitPriceInt: number
  discountInt: number
}

interface QuoteSnapshot {
  kind: SalesQuoteKind
  id: number
  quoteNumber: string
  customerId: number
  customerName: string
  validUntil: string
  subtotalInt: number
  vatInt: number
  totalInt: number
  discountKind: string
  discountValueInt: number
  discountAmountInt: number
  notes: string
  lines: QuoteSnapshotLine[]
}

function tableExists(sqlite: Database.Database, table: string): boolean {
  const row = sqlite
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(table) as { name: string } | undefined
  return Boolean(row)
}

function columnExists(sqlite: Database.Database, table: string, column: string): boolean {
  if (!tableExists(sqlite, table)) return false
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  return cols.some((col) => col.name === column)
}

/** ترقيم مركزي لأوامر البيع: SO-YYYY-NNNN داخل السنة، ومحمي من التكرار. */
export function nextSalesOrderNumber(sqlite: Database.Database, dateStr?: string): string {
  const date = (dateStr ?? new Date().toISOString()).slice(0, 10)
  const year = Number(date.slice(0, 4))
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new Error('تاريخ أمر البيع غير صحيح')
  }
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS doc_sequences (
      doc_type TEXT NOT NULL,
      year INTEGER NOT NULL,
      last_seq INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (doc_type, year)
    );
  `)
  const prefix = `SO-${year}-`
  const next = sqlite.transaction(() => {
    const row = sqlite
      .prepare(
        `SELECT last_seq AS lastSeq FROM doc_sequences WHERE doc_type = 'sales_order' AND year = ?`
      )
      .get(year) as { lastSeq: number } | undefined
    const existing = sqlite
      .prepare(
        `SELECT COALESCE(MAX(CAST(substr(order_number, ?) AS INTEGER)), 0) AS mx
         FROM sales_orders WHERE order_number LIKE ?`
      )
      .get(prefix.length + 1, `${prefix}%`) as { mx: number }
    const seq = Math.max(row?.lastSeq ?? 0, existing.mx) + 1
    sqlite
      .prepare(
        `INSERT INTO doc_sequences (doc_type, year, last_seq) VALUES ('sales_order', ?, ?)
         ON CONFLICT(doc_type, year) DO UPDATE SET last_seq = excluded.last_seq`
      )
      .run(year, seq)
    return seq
  })()
  return `${prefix}${String(next).padStart(4, '0')}`
}

function readSilkSnapshot(sqlite: Database.Database, quotationId: number): QuoteSnapshot {
  const quote = sqlite
    .prepare(
      `SELECT q.id, q.quote_number AS quoteNumber, q.customer_id AS customerId,
              COALESCE(c.name, '') AS customerName, q.valid_until AS validUntil,
              q.subtotal_int AS subtotalInt, q.vat_int AS vatInt, q.total_int AS totalInt,
              q.design_name AS designName, q.product_name AS productName, q.qty,
              q.unit_price_int AS unitPriceInt, q.notes, q.status
       FROM silk_quotations q LEFT JOIN customers c ON c.id = q.customer_id
       WHERE q.id = ?`
    )
    .get(quotationId) as
    | {
        id: number
        quoteNumber: string
        customerId: number
        customerName: string
        validUntil: string
        subtotalInt: number
        vatInt: number
        totalInt: number
        designName: string
        productName: string
        qty: number
        unitPriceInt: number
        notes: string
        status: string
      }
    | undefined
  if (!quote) throw new Error('عرض السعر غير موجود')
  if (quote.status === 'rejected') throw new Error('عرض السعر مرفوض — مش بيتحول لأمر بيع')

  const description = [quote.productName, quote.designName]
    .filter((part) => part.trim())
    .join(' — ')
  return {
    kind: 'silk',
    id: quote.id,
    quoteNumber: quote.quoteNumber,
    customerId: quote.customerId,
    customerName: quote.customerName,
    validUntil: quote.validUntil,
    subtotalInt: quote.subtotalInt,
    vatInt: quote.vatInt,
    totalInt: quote.totalInt,
    discountKind: 'none',
    discountValueInt: 0,
    discountAmountInt: 0,
    notes: quote.notes,
    lines: [
      {
        description: description || `طباعة سلك سكرين — ${quote.quoteNumber}`,
        qty: quote.qty,
        unitPriceInt: quote.unitPriceInt,
        discountInt: 0
      }
    ]
  }
}

function readDtfSnapshot(sqlite: Database.Database, quotationId: number): QuoteSnapshot {
  const quote = sqlite
    .prepare(
      `SELECT q.id, q.quote_number AS quoteNumber, q.customer_id AS customerId,
              COALESCE(c.name, '') AS customerName, q.valid_until AS validUntil,
              q.subtotal_int AS subtotalInt, q.vat_int AS vatInt, q.total_int AS totalInt,
              q.notes, q.status
       FROM dtf_quotations q LEFT JOIN customers c ON c.id = q.customer_id
       WHERE q.id = ?`
    )
    .get(quotationId) as
    | {
        id: number
        quoteNumber: string
        customerId: number
        customerName: string
        validUntil: string
        subtotalInt: number
        vatInt: number
        totalInt: number
        notes: string
        status: string
      }
    | undefined
  if (!quote) throw new Error('عرض السعر غير موجود')
  if (quote.status === 'rejected') throw new Error('عرض السعر مرفوض — مش بيتحول لأمر بيع')

  const hasLineDiscount = columnExists(sqlite, 'dtf_quotation_lines', 'discount_int')
  const lines = sqlite
    .prepare(
      `SELECT description, qty, unit_price_int AS unitPriceInt, line_total_int AS lineTotalInt${
        hasLineDiscount ? ', discount_int AS discountInt' : ''
      }
       FROM dtf_quotation_lines WHERE quotation_id = ? ORDER BY id`
    )
    .all(quotationId) as Array<{
    description: string
    qty: number
    unitPriceInt: number
    lineTotalInt: number
    discountInt?: number
  }>
  if (lines.length === 0)
    throw new Error(`عرض السعر ${quote.quoteNumber} مفيش فيه سطور — أعد إنشاءه قبل التحويل`)

  return {
    kind: 'dtf',
    id: quote.id,
    quoteNumber: quote.quoteNumber,
    customerId: quote.customerId,
    customerName: quote.customerName,
    validUntil: quote.validUntil,
    subtotalInt: quote.subtotalInt,
    vatInt: quote.vatInt,
    totalInt: quote.totalInt,
    discountKind: 'none',
    discountValueInt: 0,
    discountAmountInt: 0,
    notes: quote.notes,
    lines: lines.map((line) => ({
      description: line.description,
      qty: line.qty,
      unitPriceInt: line.unitPriceInt,
      discountInt: line.discountInt ?? 0
    }))
  }
}

function readLcSnapshot(sqlite: Database.Database, quotationId: number): QuoteSnapshot {
  const quote = sqlite
    .prepare(
      `SELECT q.id, q.quote_number AS quoteNumber, q.customer_id AS customerId,
              COALESCE(c.name, '') AS customerName, q.valid_until AS validUntil,
              q.subtotal_int AS subtotalInt, q.vat_amount_int AS vatInt, q.total_int AS totalInt,
              q.notes, q.status
       FROM lc_quotations q LEFT JOIN customers c ON c.id = q.customer_id
       WHERE q.id = ?`
    )
    .get(quotationId) as
    | {
        id: number
        quoteNumber: string
        customerId: number
        customerName: string
        validUntil: string
        subtotalInt: number
        vatInt: number
        totalInt: number
        notes: string
        status: string
      }
    | undefined
  if (!quote) throw new Error('عرض السعر غير موجود')
  if (quote.status === 'rejected') throw new Error('عرض السعر مرفوض — مش بيتحول لأمر بيع')

  const hasLineDiscount = columnExists(sqlite, 'lc_quotation_lines', 'discount_int')
  const lines = sqlite
    .prepare(
      `SELECT design_name AS designName, qty, unit_price_int AS unitPriceInt,
              line_total_int AS lineTotalInt${hasLineDiscount ? ', discount_int AS discountInt' : ''}
       FROM lc_quotation_lines WHERE quotation_id = ? ORDER BY id`
    )
    .all(quotationId) as Array<{
    designName: string
    qty: number
    unitPriceInt: number
    lineTotalInt: number
    discountInt?: number
  }>
  if (lines.length === 0)
    throw new Error(`عرض السعر ${quote.quoteNumber} مفيش فيه سطور — أعد إنشاءه قبل التحويل`)

  return {
    kind: 'lc',
    id: quote.id,
    quoteNumber: quote.quoteNumber,
    customerId: quote.customerId,
    customerName: quote.customerName,
    validUntil: quote.validUntil,
    subtotalInt: quote.subtotalInt,
    vatInt: quote.vatInt,
    totalInt: quote.totalInt,
    discountKind: 'none',
    discountValueInt: 0,
    discountAmountInt: 0,
    notes: quote.notes,
    lines: lines.map((line) => ({
      description: line.designName,
      qty: line.qty,
      unitPriceInt: line.unitPriceInt,
      discountInt: line.discountInt ?? 0
    }))
  }
}

export function readQuoteSnapshot(
  sqlite: Database.Database,
  kind: SalesQuoteKind,
  quotationId: number
): QuoteSnapshot {
  if (kind === 'silk') return readSilkSnapshot(sqlite, quotationId)
  if (kind === 'dtf') return readDtfSnapshot(sqlite, quotationId)
  return readLcSnapshot(sqlite, quotationId)
}

function readLines(sqlite: Database.Database, salesOrderId: number): SalesOrderLineDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, line_no AS lineNo, item_id AS itemId, description, unit,
              qty_x1000 AS qtyX1000, unit_price_int AS unitPriceInt, discount_int AS discountInt,
              net_int AS netInt, vat_int AS vatInt, total_int AS totalInt
       FROM sales_order_lines WHERE sales_order_id = ? ORDER BY line_no`
    )
    .all(salesOrderId) as Array<{
    id: number
    lineNo: number
    itemId: number | null
    description: string
    unit: string
    qtyX1000: number
    unitPriceInt: number
    discountInt: number
    netInt: number
    vatInt: number
    totalInt: number
  }>
  return rows.map((row) => ({
    id: row.id,
    lineNo: row.lineNo,
    itemId: row.itemId,
    description: row.description,
    unit: row.unit,
    qty: row.qtyX1000 / 1000,
    unitPriceInt: row.unitPriceInt,
    discountInt: row.discountInt,
    netInt: row.netInt,
    vatInt: row.vatInt,
    totalInt: row.totalInt
  }))
}

function readOrderRow(sqlite: Database.Database, where: string, params: Array<string | number>) {
  return sqlite
    .prepare(
      `SELECT o.id, o.order_number AS orderNumber, o.customer_id AS customerId,
              COALESCE(c.name, '') AS customerName, o.order_date AS orderDate,
              o.delivery_date AS deliveryDate, o.status, o.source_type AS sourceType,
              o.source_quote_kind AS sourceQuoteKind, o.source_quote_id AS sourceQuoteId,
              o.source_quote_number AS sourceQuoteNumber, o.subtotal_int AS subtotalInt,
              o.discount_kind AS discountKind, o.discount_value_int AS discountValueInt,
              o.discount_amount_int AS discountAmountInt, o.vat_int AS vatInt,
              o.total_int AS totalInt, o.notes, o.cancel_reason AS cancelReason,
              o.created_at AS createdAt
       FROM sales_orders o LEFT JOIN customers c ON c.id = o.customer_id
       ${where} ORDER BY o.id DESC`
    )
    .all(...params) as Array<Omit<SalesOrderDto, 'lines'>>
}

function toDto(sqlite: Database.Database, row: Omit<SalesOrderDto, 'lines'>): SalesOrderDto {
  return {
    ...row,
    orderDate: row.orderDate.slice(0, 10),
    deliveryDate: row.deliveryDate ? row.deliveryDate.slice(0, 10) : '',
    status: (SALES_ORDER_STATUSES.includes(row.status as SalesOrderStatus)
      ? row.status
      : 'draft') as SalesOrderStatus,
    lines: readLines(sqlite, row.id)
  }
}

export function listSalesOrders(sqlite: Database.Database): SalesOrderDto[] {
  return readOrderRow(sqlite, '', []).map((row) => toDto(sqlite, row))
}

export function getSalesOrder(sqlite: Database.Database, salesOrderId: number): SalesOrderDto {
  const row = readOrderRow(sqlite, 'WHERE o.id = ?', [salesOrderId])[0]
  if (!row) throw new Error('أمر البيع غير موجود')
  return toDto(sqlite, row)
}

export function findSalesOrderForQuote(
  sqlite: Database.Database,
  kind: SalesQuoteKind,
  quotationId: number
): SalesOrderDto | null {
  const row = readOrderRow(sqlite, 'WHERE o.source_quote_kind = ? AND o.source_quote_id = ?', [
    kind,
    quotationId
  ])[0]
  return row ? toDto(sqlite, row) : null
}

export interface CreateSalesOrderFromQuoteInput {
  quoteKind: SalesQuoteKind
  quotationId: number
  deliveryDate?: string
  notes?: string
  /** خصم على مستوى الأمر البيع (يُنسخ من العرض لو موجود، أو يدخله المستخدم). */
  discountKind?: 'none' | 'percent' | 'amount'
  discountValueEgp?: number
  today?: string
}

/**
 * عرض سعر ← أمر بيع بضغطة.
 * السطور والأسعار بتتنسخ من العرض زي ما هو، والخصم بيتنسخ لو العرض فيه خصم
 * أو المستخدم حدده. الناتج مستند بيع بس: مفيش أمر تشغيل ومفيش حجز ماكينة.
 */
export function createSalesOrderFromQuotation(
  sqlite: Database.Database,
  actorUserId: number,
  input: CreateSalesOrderFromQuoteInput
): SalesOrderDto {
  const today = (input.today ?? new Date().toISOString()).slice(0, 10)
  const snapshot = readQuoteSnapshot(sqlite, input.quoteKind, input.quotationId)

  const existing = findSalesOrderForQuote(sqlite, input.quoteKind, input.quotationId)
  if (existing) {
    throw new Error(
      `عرض السعر ${snapshot.quoteNumber} اتحول لأمر بيع ${existing.orderNumber} قبل كده`
    )
  }
  assertQuoteConvertible(sqlite, snapshot, today)

  const gross = snapshot.lines.reduce(
    (sum, line) => sum + (line.unitPriceInt * Math.round(line.qty * 1000)) / 1000,
    0
  )
  const lineDiscounts = snapshot.lines.reduce((sum, line) => sum + line.discountInt, 0)
  const subtotalInt = Math.round(gross)

  const discountKind = input.discountKind ?? snapshot.discountKind ?? 'none'
  const discountValueInt =
    discountKind === 'none'
      ? 0
      : input.discountValueEgp !== undefined
        ? toMoneyInt(input.discountValueEgp)
        : snapshot.discountValueInt
  const baseDiscount =
    discountKind === 'percent'
      ? Math.round((subtotalInt * Math.min(100, Math.max(0, discountValueInt / 100))) / 100)
      : discountKind === 'amount'
        ? Math.min(subtotalInt, Math.max(0, discountValueInt))
        : 0
  const discountAmountInt = baseDiscount + lineDiscounts
  const netInt = Math.max(0, subtotalInt - discountAmountInt)

  // الإجمالي اللي العميل شافه في العرض هو المرجع؛ الضريبة بتتظبط عليه
  // عشان الفاتورة وأمر البيع مايختلفوش في قرش.
  const totalInt = snapshot.totalInt > 0 ? snapshot.totalInt : netInt + snapshot.vatInt
  const vatInt = Math.max(0, totalInt - netInt)

  const deliveryDate = (input.deliveryDate ?? '').slice(0, 10)
  const notes = (input.notes ?? snapshot.notes ?? '').trim()

  const salesOrderId = sqlite.transaction(() => {
    const orderNumber = nextSalesOrderNumber(sqlite, today)
    const info = sqlite
      .prepare(
        `INSERT INTO sales_orders
         (order_number, customer_id, order_date, delivery_date, status, source_type,
          source_quote_kind, source_quote_id, source_quote_number, subtotal_int,
          discount_kind, discount_value_int, discount_amount_int, vat_int, total_int,
          notes, created_by_user_id, created_at)
         VALUES (?, ?, ?, ?, 'draft', 'quote', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        orderNumber,
        snapshot.customerId,
        today,
        deliveryDate,
        input.quoteKind,
        snapshot.id,
        snapshot.quoteNumber,
        subtotalInt,
        discountKind,
        discountValueInt,
        discountAmountInt,
        vatInt,
        totalInt,
        notes,
        actorUserId,
        new Date().toISOString()
      )
    const id = Number(info.lastInsertRowid)

    const insertLine = sqlite.prepare(
      `INSERT INTO sales_order_lines
       (sales_order_id, line_no, item_id, description, unit, qty_x1000, unit_price_int,
        discount_int, net_int, vat_rate_pct_int, vat_int, total_int, note)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 0, 0, ?, '')`
    )
    snapshot.lines.forEach((line, index) => {
      const qtyX1000 = Math.round(line.qty * 1000)
      const lineGross = Math.round((line.unitPriceInt * qtyX1000) / 1000)
      const lineNet = Math.max(0, lineGross - line.discountInt)
      insertLine.run(
        id,
        index + 1,
        line.description,
        'قطعة',
        qtyX1000,
        line.unitPriceInt,
        line.discountInt,
        lineNet,
        lineNet
      )
    })

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE',
      tableName: 'sales_orders',
      recordId: String(id),
      newValue: {
        orderNumber,
        customerId: snapshot.customerId,
        sourceQuoteKind: input.quoteKind,
        sourceQuoteNumber: snapshot.quoteNumber,
        totalInt
      }
    })
    return id
  })()

  return getSalesOrder(sqlite, salesOrderId)
}

const ALLOWED_STATUS: Record<SalesOrderStatus, readonly SalesOrderStatus[]> = {
  draft: ['confirmed', 'cancelled'],
  confirmed: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: []
}

export function setSalesOrderStatus(
  sqlite: Database.Database,
  actorUserId: number,
  input: { salesOrderId: number; status: SalesOrderStatus; reason?: string }
): SalesOrderDto {
  const order = getSalesOrder(sqlite, input.salesOrderId)
  if (!SALES_ORDER_STATUSES.includes(input.status)) throw new Error('حالة أمر البيع غير معروفة')
  if (order.status === input.status) throw new Error('أمر البيع على نفس الحالة بالفعل')
  if (!ALLOWED_STATUS[order.status].includes(input.status)) {
    throw new Error(`انتقال غير مسموح لأمر البيع: ${order.status} → ${input.status}`)
  }
  if (input.status === 'cancelled' && !(input.reason ?? '').trim()) {
    throw new Error('سبب الإلغاء مطلوب')
  }
  sqlite.transaction(() => {
    sqlite
      .prepare(`UPDATE sales_orders SET status = ?, cancel_reason = ? WHERE id = ?`)
      .run(
        input.status,
        input.status === 'cancelled' ? (input.reason ?? '').trim() : order.cancelReason,
        input.salesOrderId
      )
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'STATUS_TRANSITION',
      tableName: 'sales_orders',
      recordId: String(input.salesOrderId),
      oldValue: { status: order.status },
      newValue: { status: input.status, reason: input.reason ?? '' }
    })
  })()
  return getSalesOrder(sqlite, input.salesOrderId)
}

/** ملخص للشاشة: أمر بيع مقابل أمر تشغيل — الفرق مكتوب صراحة. */
export function salesOrderKindLabel(): { sales: string; production: string; hint: string } {
  return {
    sales: 'أمر بيع (بيع مباشر)',
    production: 'أمر تشغيل (تصنيع)',
    hint: 'أمر البيع بيسجّل بيع منتج جاهز أو خدمة بسعر العرض، ومابيدخلش الورشة ومابيحجزش ماكينة. أمر التشغيل بيدخل الإنتاج ويستهلك خامات ووقت ماكينات.'
  }
}

export function quoteKindLabel(kind: SalesQuoteKind): string {
  return QUOTE_KIND_LABEL[kind] ?? kind
}

/** المبلغ قبل الضريبة كما يُعرض في الشاشة. */
export function netBeforeVatInt(order: SalesOrderDto): number {
  return Math.max(0, order.subtotalInt - order.discountAmountInt)
}

export function salesOrderTotalEgp(order: SalesOrderDto): number {
  return fromMoneyInt(order.totalInt).toNumber()
}
