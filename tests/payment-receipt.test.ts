import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { toMoneyInt } from '@shared/money'
import { tafqeetEgp } from '@shared/tafqeet'
import { buildPaymentReceiptHtml, getSilkPaymentReceipt } from '@main/modules/silkscreen/receipt'

describe('تفقيط المبلغ بالحروف', () => {
  it('بيحوّل المبالغ الصحيحة لكلام عربي', () => {
    expect(tafqeetEgp(toMoneyInt(0))).toBe('صفر جنيه لا غير')
    expect(tafqeetEgp(toMoneyInt(1))).toBe('جنيه واحد مصري لا غير')
    expect(tafqeetEgp(toMoneyInt(2))).toBe('جنيهان مصريان لا غير')
    expect(tafqeetEgp(toMoneyInt(3))).toBe('ثلاثة جنيهات مصرية لا غير')
    expect(tafqeetEgp(toMoneyInt(21))).toBe('واحد وعشرون جنيهًا مصريًا لا غير')
    expect(tafqeetEgp(toMoneyInt(200))).toBe('مئتان جنيهًا مصريًا لا غير')
    expect(tafqeetEgp(toMoneyInt(1000))).toBe('ألف جنيهًا مصريًا لا غير')
    expect(tafqeetEgp(toMoneyInt(3000))).toBe('ثلاثة آلاف جنيهًا مصريًا لا غير')
    expect(tafqeetEgp(toMoneyInt(11000))).toBe('أحد عشر ألفًا جنيهًا مصريًا لا غير')
  })

  it('بيضيف القروش لما تكون موجودة', () => {
    expect(tafqeetEgp(toMoneyInt(1234.5))).toBe(
      'ألف ومئتان وأربعة وثلاثون جنيهًا مصريًا وخمسون قرشًا لا غير'
    )
    expect(tafqeetEgp(toMoneyInt(25432.75))).toBe(
      'خمسة وعشرون ألفًا وأربعمئة واثنان وثلاثون جنيهًا مصريًا وخمسة وسبعون قرشًا لا غير'
    )
  })
})

describe('سند التحصيل', () => {
  function setup(): {
    sqlite: ReturnType<typeof openDatabase>['sqlite']
    paymentId: number
    orderId: number
  } {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    seedDatabaseIfEmpty(ctx.sqlite)
    const nowIso = new Date().toISOString()

    const c = ctx.sqlite
      .prepare(
        `INSERT INTO customers (code, name, phone, balance_int, created_at) VALUES ('C-REC', 'عميل السند', '01000000999', 0, ?)`
      )
      .run(nowIso)
    const o = ctx.sqlite
      .prepare(
        `INSERT INTO production_orders (order_number, customer_id, department, status, start_date, due_date, qty,
           estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES ('PO-REC-1', ?, 'silk_screen', 'in_progress', '2026-02-01', '2026-02-10', 100, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        Number(c.lastInsertRowid),
        toMoneyInt(4000),
        toMoneyInt(4000),
        toMoneyInt(8000),
        toMoneyInt(4000),
        500000,
        nowIso
      )
    const orderId = Number(o.lastInsertRowid)

    ctx.sqlite
      .prepare(
        `INSERT INTO silkscreen_order_details (production_order_id, design_name, color_count) VALUES (?, 'تصميم السند', 2)`
      )
      .run(orderId)

    const box = ctx.sqlite
      .prepare(
        `INSERT INTO acc_cash_boxes (code, name, box_type, account_code, balance_int)
         VALUES ('BOX-REC', 'خزنة التحصيل', 'cash', '1100', 0)`
      )
      .run()

    const pay = ctx.sqlite
      .prepare(
        `INSERT INTO silk_order_payments (production_order_id, cash_box_id, amount_int, payment_method, payment_date, notes, created_at)
         VALUES (?, ?, ?, 'cash', '2026-02-05', '', ?)`
      )
      .run(orderId, Number(box.lastInsertRowid), toMoneyInt(2000), nowIso)

    return { sqlite: ctx.sqlite, paymentId: Number(pay.lastInsertRowid), orderId }
  }

  it('بيجيب بيانات السند مع التفقيط وحالة السداد', () => {
    const { sqlite, paymentId } = setup()
    const r = getSilkPaymentReceipt(sqlite, paymentId)
    expect(r.receiptNumber).toBe(`REC-${String(paymentId).padStart(5, '0')}`)
    expect(r.customerName).toBe('عميل السند')
    expect(r.designName).toBe('تصميم السند')
    expect(r.amountInWords).toContain('ألفان جنيهًا مصريًا')
    expect(r.paymentStatus).toBe('partial')
    expect(r.statusLabel).toBe('مدفوع جزئيًا')
    expect(r.remainingInt).toBeGreaterThan(0)
    sqlite.close()
  })

  it('الـHTML فيه المبلغ بالحروف والأربع توقيعات وحالة السداد', () => {
    const { sqlite, paymentId } = setup()
    const html = buildPaymentReceiptHtml(sqlite, paymentId, 'مصنع علام')
    expect(html).toContain('المبلغ المسدد بالحروف')
    expect(html).toContain('أمين الخزينة ومسؤول التحصيل')
    expect(html).toContain('المدير المالي والحسابات')
    expect(html).toContain('توقيع واستلام العميل')
    expect(html).toContain('مدفوع جزئيًا')
    expect(html).toContain('PO-REC-1')
    sqlite.close()
  })

  it('سند مش موجود بيرمي رسالة عربية', () => {
    const { sqlite } = setup()
    expect(() => getSilkPaymentReceipt(sqlite, 9999)).toThrow(/سند التحصيل غير موجود/)
    sqlite.close()
  })
})
