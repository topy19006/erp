import type Database from 'better-sqlite3'
import { fromMoneyInt } from '@shared/money'
import { tafqeetEgp } from '@shared/tafqeet'
import { getSilkOrderSettlementSummary } from './postings'

/**
 * سند تحصيل / فاتورة رسمية لدفعة سلك سكرين.
 * بيطبع: بيانات السند، العميل، مرجع أمر الطباعة، الإجمالي/المسدد/المتبقي،
 * حالة السداد، المبلغ بالحروف (تفقيط)، و٤ توقيعات.
 */
export interface PaymentReceiptDto {
  paymentId: number
  receiptNumber: string
  paymentDate: string
  paymentMethod: string
  amountInt: number
  amountInWords: string
  orderNumber: string
  productionOrderId: number
  customerName: string
  designName: string
  cashBoxName: string
  totalDueInt: number
  paidTotalInt: number
  remainingInt: number
  paymentStatus: 'unpaid' | 'partial' | 'paid'
  statusLabel: string
  notes: string
  printedQty: number
  unitPriceInt: number
}

const METHOD_LABELS: Record<string, string> = {
  cash: 'نقدية',
  bank: 'تحويل بنكي',
  cheque: 'شيك',
  vodafone_cash: 'فودافون كاش',
  instapay: 'إنستا باي'
}

const STATUS_LABELS: Record<string, string> = {
  unpaid: 'غير مدفوع',
  partial: 'مدفوع جزئيًا',
  paid: 'مدفوع بالكامل'
}

export function getSilkPaymentReceipt(
  sqlite: Database.Database,
  paymentId: number
): PaymentReceiptDto {
  const row = sqlite
    .prepare(
      `SELECT p.id, p.production_order_id AS productionOrderId, p.amount_int AS amountInt,
              p.payment_method AS paymentMethod, p.payment_date AS paymentDate, p.notes,
              b.name AS cashBoxName, po.order_number AS orderNumber,
              COALESCE(c.name, '') AS customerName,
              COALESCE(sd.design_name, '') AS designName
       FROM silk_order_payments p
       JOIN acc_cash_boxes b ON b.id = p.cash_box_id
       JOIN production_orders po ON po.id = p.production_order_id
       LEFT JOIN customers c ON c.id = po.customer_id
       LEFT JOIN silkscreen_order_details sd ON sd.production_order_id = po.id
       WHERE p.id = ?`
    )
    .get(paymentId) as
    | {
        id: number
        productionOrderId: number
        amountInt: number
        paymentMethod: string
        paymentDate: string
        notes: string
        cashBoxName: string
        orderNumber: string
        customerName: string
        designName: string
      }
    | undefined
  if (!row) throw new Error('سند التحصيل غير موجود')

  const summary = getSilkOrderSettlementSummary(sqlite, row.productionOrderId)
  const receiptNumber = `REC-${String(row.id).padStart(5, '0')}`

  return {
    paymentId: row.id,
    receiptNumber,
    paymentDate: row.paymentDate,
    paymentMethod: row.paymentMethod,
    amountInt: row.amountInt,
    amountInWords: tafqeetEgp(row.amountInt),
    orderNumber: row.orderNumber,
    productionOrderId: row.productionOrderId,
    customerName: row.customerName,
    designName: row.designName,
    cashBoxName: row.cashBoxName,
    totalDueInt: summary.totalDueInt,
    paidTotalInt: summary.totalPaidInt,
    remainingInt: summary.remainingInt,
    paymentStatus: summary.paymentStatus,
    statusLabel: STATUS_LABELS[summary.paymentStatus] ?? 'غير مدفوع',
    notes: row.notes ?? '',
    printedQty: summary.printedQty,
    unitPriceInt: summary.unitPriceInt
  }
}

function money(valueInt: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(fromMoneyInt(valueInt).toNumber())
}

export function buildPaymentReceiptHtml(
  sqlite: Database.Database,
  paymentId: number,
  companyName = 'مصنع علام للطباعة'
): string {
  const r = getSilkPaymentReceipt(sqlite, paymentId)
  const method = METHOD_LABELS[r.paymentMethod] ?? r.paymentMethod
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <style>
    @page { size: A4; margin: 14mm; }
    body { font-family: 'Cairo', 'Tahoma', sans-serif; color: #191c1e; direction: rtl; font-size: 13px; }
    .hdr { border-bottom: 3px solid #065f46; padding-bottom: 10px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-start; }
    .title { font-size: 20px; font-weight: 700; color: #065f46; }
    .sub { color: #565e74; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: right; }
    th { background: #f1f5f9; width: 24%; }
    .words { margin-top: 12px; border: 2px solid #065f46; border-radius: 6px; padding: 10px 12px; font-weight: 700; background: #ecfdf5; }
    .sign-box { margin-top: 26px; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .sign { border: 1px dashed #94a3b8; padding: 14px; height: 62px; border-radius: 6px; font-weight: 700; color: #475569; }
    .foot { margin-top: 18px; border-top: 1px solid #cbd5e1; padding-top: 6px; display: flex; justify-content: space-between; color: #64748b; font-size: 11px; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div class="title">${companyName} — إدارة الطباعة</div>
      <div class="sub">INVOICE &amp; RECEIPT — فاتورة وسند تحصيل رسمي</div>
    </div>
    <div style="text-align:left">
      <div style="font-size:16px;font-weight:700">${r.receiptNumber}</div>
      <div class="sub">${r.paymentDate}</div>
    </div>
  </div>
  <table>
    <tr><th>العميل / الجهة</th><td>${r.customerName || '—'}</td><th>رقم أمر الطباعة</th><td>${r.orderNumber}</td></tr>
    <tr><th>اسم التصميم</th><td>${r.designName || '—'}</td><th>الكمية المفوترة</th><td>${r.printedQty} قطعة</td></tr>
    <tr><th>سعر القطعة</th><td>${money(r.unitPriceInt)} ج.م</td><th>طريقة السداد</th><td>${method}</td></tr>
    <tr><th>خزنة التحصيل</th><td>${r.cashBoxName}</td><th>تاريخ السند</th><td>${r.paymentDate}</td></tr>
  </table>
  <table>
    <tr><th>إجمالي قيمة أمر الطباعة</th><td>${money(r.totalDueInt)} ج.م</td></tr>
    <tr><th>إجمالي المسدد والمحصل</th><td>${money(r.paidTotalInt)} ج.م</td></tr>
    <tr><th>المبلغ المتبقي على العميل</th><td>${money(r.remainingInt)} ج.م</td></tr>
    <tr><th>حالة السداد المحاسبية</th><td>${r.statusLabel}</td></tr>
    <tr><th>قيمة هذا السند</th><td><strong>${money(r.amountInt)} ج.م</strong></td></tr>
  </table>
  <div class="words">المبلغ المسدد بالحروف: ${r.amountInWords}</div>
  ${r.notes ? `<p class="sub">ملاحظات: ${r.notes}</p>` : ''}
  <div class="sign-box">
    <div class="sign">أمين الخزينة ومسؤول التحصيل</div>
    <div class="sign">مسؤول الجودة وقسم الطباعة</div>
    <div class="sign">المدير المالي والحسابات</div>
    <div class="sign">توقيع واستلام العميل</div>
  </div>
  <div class="foot"><span>ALLAM ERP — وثيقة مالية رسمية</span><span>صفحة 1 من 1</span></div>
</body>
</html>`
}
