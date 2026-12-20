import type Database from 'better-sqlite3'
import { formatMoneyDisplay } from '@shared/money'

/**
 * مشاركة أمر/عرض سعر السلك سكرين على واتساب (حل 30).
 *
 * السعر كان بيتكتب على واتساب بالإيد ومش بيتسجل؛ هنا الرسالة بتتكوّب من الأمر
 * نفسه (الكمية، سعر القطعة، الإجمالي، الميعاد) — مفيش رقم بيتكتب من دماغ حد.
 *
 * الرقم بيتطبّع لصيغة دولية (wa.me بيطلب أرقام بس بمفتاح الدولة)، ومفتاح
 * الدولة نفسه من الإعدادات (`whatsapp_country_code`) مش مزروع في الكود.
 */

export interface SilkOrderShareDto {
  orderId: number
  orderNumber: string
  customerName: string
  /** الرقم بعد التطبيع (أرقام بمفتاح الدولة)، فاضي لو العميل مالوش رقم. */
  phone: string
  /** نص الرسالة العربي جاهز للنسخ أو الإرسال. */
  text: string
  /** رابط واتساب جاهز، فاضي لو مفيش رقم. */
  url: string
}

function readSetting(sqlite: Database.Database, key: string, fallback: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value ?? fallback
}

/**
 * يطبّع رقم الموبايل لصيغة wa.me: أرقام بس، بمفتاح الدولة، بلا صفر أو 00 في الأول.
 * مثال (مفتاح 20): 01012379950 → 201012379950، و+20 101 237 9950 → 201012379950.
 */
export function normalizeWhatsAppPhone(raw: string | null | undefined, countryCode = '20'): string {
  let digits = String(raw ?? '').replace(/\D/g, '')
  if (!digits) return ''
  if (digits.startsWith('00')) digits = digits.slice(2)
  else if (digits.startsWith('0')) digits = countryCode + digits.slice(1)
  return digits
}

export function buildWhatsAppUrl(phone: string, text: string): string {
  if (!phone) return ''
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
}

/** رقم العميل: رقم العميل الأساسي، وإلا رقم الواتساب في جهات الاتصال، وإلا تليفونه. */
function resolveCustomerPhone(sqlite: Database.Database, customerId: number): string {
  const customer = sqlite.prepare(`SELECT phone FROM customers WHERE id = ?`).get(customerId) as
    | { phone: string }
    | undefined
  const direct = (customer?.phone ?? '').trim()
  if (direct) return direct

  const contact = sqlite
    .prepare(
      `SELECT COALESCE(NULLIF(pc.whatsapp, ''), pc.phone) AS phone
       FROM party_contacts pc
       JOIN parties p ON p.id = pc.party_id
       WHERE p.legacy_customer_id = ?
       ORDER BY pc.is_primary DESC, pc.id ASC
       LIMIT 1`
    )
    .get(customerId) as { phone: string | null } | undefined
  return (contact?.phone ?? '').trim()
}

interface ShareOrderRow {
  id: number
  orderNumber: string
  status: string
  qty: number
  dueDate: string
  sellingPriceInt: number
  customerId: number
  customerName: string
  designName: string
  productName: string
  printedQty: number
  paidInt: number
}

export function buildSilkOrderShareMessage(
  sqlite: Database.Database,
  orderId: number
): SilkOrderShareDto {
  const row = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.status, po.qty, po.due_date AS dueDate,
              po.selling_price_int AS sellingPriceInt, po.customer_id AS customerId,
              c.name AS customerName, sod.design_name AS designName, sod.product_name AS productName,
              COALESCE(st.printedQty, 0) AS printedQty,
              COALESCE(pay.paidInt, 0) AS paidInt
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       JOIN silkscreen_order_details sod ON sod.production_order_id = po.id
       LEFT JOIN (
         SELECT production_order_id, SUM(good_qty) AS printedQty
         FROM silk_stage_logs GROUP BY production_order_id
       ) st ON st.production_order_id = po.id
       LEFT JOIN (
         SELECT production_order_id, SUM(amount_int) AS paidInt
         FROM silk_order_payments GROUP BY production_order_id
       ) pay ON pay.production_order_id = po.id
       WHERE po.id = ? AND po.department = 'silk_screen' AND po.deleted_at IS NULL`
    )
    .get(orderId) as ShareOrderRow | undefined

  if (!row) throw new Error('أمر السلك سكرين غير موجود')

  const countryCode = readSetting(sqlite, 'whatsapp_country_code', '20')
  const phone = normalizeWhatsAppPhone(resolveCustomerPhone(sqlite, row.customerId), countryCode)

  const isQuote = row.status === 'draft'
  const qty = row.qty > 0 ? row.qty : 0
  const unitPriceInt = qty > 0 ? Math.round(row.sellingPriceInt / qty) : row.sellingPriceInt
  const remainingInt = Math.max(0, row.sellingPriceInt - row.paidInt)

  const lines = [
    `${isQuote ? 'عرض سعر' : 'أمر'} سلك سكرين — ${row.orderNumber}`,
    `التصميم: ${row.designName}`,
    `المنتج: ${row.productName}`,
    `الكمية: ${qty} قطعة`,
    `سعر القطعة: ${formatMoneyDisplay(unitPriceInt)} ج.م`,
    `الإجمالي: ${formatMoneyDisplay(row.sellingPriceInt)} ج.م`
  ]
  if (row.paidInt > 0) {
    lines.push(`المدفوع: ${formatMoneyDisplay(row.paidInt)} ج.م`)
    lines.push(`المتبقي: ${formatMoneyDisplay(remainingInt)} ج.م`)
  }
  if (row.dueDate) lines.push(`موعد التسليم: ${row.dueDate}`)

  const text = lines.join('\n')
  return {
    orderId: row.id,
    orderNumber: row.orderNumber,
    customerName: row.customerName,
    phone,
    text,
    url: buildWhatsAppUrl(phone, text)
  }
}
