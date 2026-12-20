import type Database from 'better-sqlite3'
import { fromMoneyInt } from '@shared/money'
import { buildDocxDocument, type DocxBlock } from './docxWriter'

export type { DocxBlock } from './docxWriter'
import { getCostSnapshot } from '@main/modules/costing/service'
import { computePaymentTermLines, getPaymentTerms } from '@main/modules/production/paymentTerms'
import { addressLabel, paymentTermsLabel } from '@shared/partyText'

export type DocumentKind =
  | 'production_order'
  | 'invoice'
  | 'quotation'
  | 'credit_note'
  | 'customer_statement'
  | 'job_card'
  | 'packing_list'
  | 'issue_voucher'

export interface DocxDocument {
  title: string
  blocks: DocxBlock[]
}

const MONEY_FORMAT = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
})

function money(valueInt: number | null | undefined): string {
  if (valueInt === null || valueInt === undefined) return '—'
  return MONEY_FORMAT.format(fromMoneyInt(valueInt).toNumber())
}

const DEPARTMENT_LABELS: Record<string, string> = {
  silk_screen: 'سلك سكرين',
  dtf: 'طباعة DTF',
  lc: 'قص ونقش',
  sewing_own: 'خياطة (إنتاج خاص)',
  sewing_cmt: 'خياطة (تشغيل للغير)'
}

const STATUS_LABELS: Record<string, string> = {
  new: 'جديد',
  draft: 'مسودة',
  confirmed: 'مؤكد',
  approved: 'معتمد',
  in_progress: 'تحت التشغيل',
  completed: 'منتهي',
  delivered: 'تم التسليم',
  cancelled: 'ملغي',
  issued: 'صادرة',
  paid: 'مدفوعة'
}

/** أمر إنتاج: بيانات الأمر + التكلفة المجمّدة + بنود التكلفة. */
export function buildProductionOrderDocument(
  sqlite: Database.Database,
  orderId: number
): DocxDocument {
  const order = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.department, po.status, po.qty,
              po.start_date AS startDate, po.due_date AS dueDate,
              po.estimated_cost_int AS estimatedCostInt, po.selling_price_int AS sellingPriceInt,
              po.profit_int AS profitInt, po.profit_margin_pct_int AS marginPctInt,
              c.name AS customerName
       FROM production_orders po
       LEFT JOIN customers c ON c.id = po.customer_id
       WHERE po.id = ?`
    )
    .get(orderId) as
    | {
        orderNumber: string
        department: string
        status: string
        qty: number
        startDate: string
        dueDate: string
        estimatedCostInt: number
        sellingPriceInt: number
        profitInt: number
        marginPctInt: number
        customerName: string | null
      }
    | undefined
  if (!order) throw new Error('أمر الإنتاج غير موجود')

  const lines = sqlite
    .prepare(
      `SELECT category, description, estimated_int AS estimatedInt, actual_int AS actualInt
       FROM order_cost_lines WHERE production_order_id = ? ORDER BY id`
    )
    .all(orderId) as Array<{
    category: string
    description: string
    estimatedInt: number
    actualInt: number
  }>

  const snapshot = getCostSnapshot(sqlite, 'order', orderId)

  const blocks: DocxBlock[] = [
    { kind: 'heading', text: `أمر إنتاج ${order.orderNumber}` },
    {
      kind: 'table',
      rows: [
        ['البيان', 'التفاصيل'],
        ['العميل', order.customerName ?? '—'],
        ['القسم', DEPARTMENT_LABELS[order.department] ?? order.department],
        ['الحالة', STATUS_LABELS[order.status] ?? order.status],
        ['الكمية', String(order.qty)],
        ['بداية التشغيل', order.startDate],
        ['تاريخ التسليم', order.dueDate]
      ]
    }
  ]

  if (lines.length > 0) {
    blocks.push({ kind: 'heading', text: 'بنود التكلفة' })
    blocks.push({
      kind: 'table',
      rows: [
        ['البند', 'الوصف', 'تقديري', 'فعلي'],
        ...lines.map((line) => [
          line.category,
          line.description,
          money(line.estimatedInt),
          money(line.actualInt)
        ])
      ]
    })
  }

  if (snapshot) {
    blocks.push({ kind: 'heading', text: 'التكلفة المجمّدة على الأمر' })
    blocks.push({
      kind: 'table',
      rows: [
        ['البند', 'القيمة (ج)'],
        ['الخامات', money(Math.round(snapshot.materialCostEgp * 10000))],
        ['الأجور', money(Math.round(snapshot.laborCostEgp * 10000))],
        ['الهالك', money(Math.round(snapshot.wasteCostEgp * 10000))],
        ['مصاريف التشغيل', money(Math.round(snapshot.overheadCostEgp * 10000))],
        ['إجمالي التكلفة', money(Math.round(snapshot.totalCostEgp * 10000))],
        ['تكلفة القطعة', money(Math.round(snapshot.unitCostEgp * 10000))],
        ['إجمالي البيع', money(Math.round(snapshot.totalSellingEgp * 10000))],
        ['الربح', money(Math.round(snapshot.profitEgp * 10000))],
        ['الهامش', `${snapshot.marginPct.toFixed(2)}%`]
      ]
    })
    blocks.push({
      kind: 'note',
      text: `الأسعار دي مجمّدة وقت الموافقة على الأمر (${snapshot.createdAt.slice(0, 10)}). أي تغيير في أسعار الخامات بعد كده ما بيأثرش على الأمر.`
    })
  } else {
    blocks.push({
      kind: 'table',
      rows: [
        ['البيان', 'القيمة (ج)'],
        ['التكلفة التقديرية', money(order.estimatedCostInt)],
        ['سعر البيع', money(order.sellingPriceInt)],
        ['الربح', money(order.profitInt)],
        ['الهامش', `${(order.marginPctInt / 10000).toFixed(2)}%`]
      ]
    })
  }

  return { title: `أمر إنتاج ${order.orderNumber}`, blocks }
}

/** فاتورة: بيانات الفاتورة + الضريبة + أمر الإنتاج المرتبط. */
export function buildInvoiceDocument(sqlite: Database.Database, invoiceId: number): DocxDocument {
  const invoice = sqlite
    .prepare(
      `SELECT inv.id, inv.invoice_number AS invoiceNumber, inv.status, inv.issued_at AS issuedAt,
              inv.due_date AS dueDate, inv.total_amount_int AS totalAmountInt,
              inv.paid_amount_int AS paidAmountInt,
              COALESCE(inv.production_order_id, inv.order_id) AS productionOrderId,
              c.name AS customerName,
              COALESCE(p.payment_terms_days, 0) AS paymentTermsDays,
              COALESCE((SELECT pc.email FROM party_contacts pc
                         WHERE pc.party_id = p.id AND pc.email <> ''
                         ORDER BY pc.is_primary DESC, pc.id LIMIT 1), '') AS customerEmail,
              COALESCE((SELECT pa.address_line FROM party_addresses pa
                         WHERE pa.party_id = p.id AND pa.address_line <> ''
                         ORDER BY pa.is_primary DESC, pa.id LIMIT 1), '') AS addressLine,
              COALESCE((SELECT pa.city FROM party_addresses pa
                         WHERE pa.party_id = p.id AND pa.address_line <> ''
                         ORDER BY pa.is_primary DESC, pa.id LIMIT 1), '') AS addressCity,
              COALESCE((SELECT pa.governorate FROM party_addresses pa
                         WHERE pa.party_id = p.id AND pa.address_line <> ''
                         ORDER BY pa.is_primary DESC, pa.id LIMIT 1), '') AS addressGovernorate,
              COALESCE(tax.subtotal_amount_int, inv.total_amount_int) AS subtotalInt,
              COALESCE(tax.vat_amount_int, 0) AS vatInt,
              COALESCE(tax.vat_rate_pct_int, 0) AS vatRatePctInt
       FROM invoices inv
       INNER JOIN customers c ON c.id = inv.customer_id
       LEFT JOIN parties p ON p.legacy_customer_id = inv.customer_id AND p.deleted_at IS NULL
       LEFT JOIN invoice_tax_details tax ON tax.invoice_id = inv.id
       WHERE inv.id = ?`
    )
    .get(invoiceId) as
    | {
        invoiceNumber: string
        status: string
        issuedAt: string
        dueDate: string
        totalAmountInt: number
        paidAmountInt: number
        productionOrderId: number | null
        customerName: string
        paymentTermsDays: number
        customerEmail: string
        addressLine: string
        addressCity: string
        addressGovernorate: string
        subtotalInt: number
        vatInt: number
        vatRatePctInt: number
      }
    | undefined
  if (!invoice) throw new Error('الفاتورة غير موجودة')

  let orderNumber = '—'
  if (invoice.productionOrderId) {
    const row = sqlite
      .prepare(`SELECT order_number AS orderNumber FROM production_orders WHERE id = ?`)
      .get(invoice.productionOrderId) as { orderNumber: string } | undefined
    if (row) orderNumber = row.orderNumber
  }

  return {
    title: `فاتورة ${invoice.invoiceNumber}`,
    blocks: [
      { kind: 'heading', text: `فاتورة مبيعات ${invoice.invoiceNumber}` },
      {
        kind: 'table',
        rows: [
          ['البيان', 'التفاصيل'],
          ['العميل', invoice.customerName],
          ['العنوان', addressLabel(invoice) || '—'],
          ['البريد الإلكتروني', invoice.customerEmail || '—'],
          ['شروط السداد', paymentTermsLabel(invoice.paymentTermsDays)],
          ['أمر الإنتاج', orderNumber],
          ['تاريخ الإصدار', invoice.issuedAt],
          ['تاريخ الاستحقاق', invoice.dueDate],
          ['الحالة', STATUS_LABELS[invoice.status] ?? invoice.status]
        ]
      },
      {
        kind: 'table',
        rows: [
          ['البند', 'القيمة (ج)'],
          ['الإجمالي قبل الضريبة', money(invoice.subtotalInt)],
          [`ضريبة القيمة المضافة (${(invoice.vatRatePctInt / 10000).toFixed(2)}%)`, money(invoice.vatInt)],
          ['الإجمالي المستحق', money(invoice.totalAmountInt)],
          ['المدفوع', money(invoice.paidAmountInt)],
          ['المتبقي', money(invoice.totalAmountInt - invoice.paidAmountInt)]
        ]
      }
    ]
  }
}

/** عرض سعر / ورقة تكلفة: من النسخة المجمّدة أو التقدير الحالي. */
export function buildQuotationDocument(sqlite: Database.Database, orderId: number): DocxDocument {
  const order = sqlite
    .prepare(
      `SELECT po.order_number AS orderNumber, po.qty, po.due_date AS dueDate,
              po.estimated_cost_int AS estimatedCostInt, po.selling_price_int AS sellingPriceInt,
              c.name AS customerName
       FROM production_orders po LEFT JOIN customers c ON c.id = po.customer_id
       WHERE po.id = ?`
    )
    .get(orderId) as
    | {
        orderNumber: string
        qty: number
        dueDate: string
        estimatedCostInt: number
        sellingPriceInt: number
        customerName: string | null
      }
    | undefined
  if (!order) throw new Error('أمر الإنتاج غير موجود')

  const snapshot = getCostSnapshot(sqlite, 'order', orderId)
  const blocks: DocxBlock[] = [
    { kind: 'heading', text: `عرض سعر / ورقة تكلفة ${order.orderNumber}` },
    {
      kind: 'table',
      rows: [
        ['البيان', 'التفاصيل'],
        ['العميل', order.customerName ?? '—'],
        ['الكمية', String(order.qty)],
        ['تاريخ التسليم', order.dueDate]
      ]
    }
  ]

  if (snapshot) {
    blocks.push({
      kind: 'table',
      rows: [
        ['البند', 'القيمة (ج)'],
        ['تكلفة القطعة', money(Math.round(snapshot.unitCostEgp * 10000))],
        ['إجمالي التكلفة', money(Math.round(snapshot.totalCostEgp * 10000))],
        ['سعر القطعة', money(Math.round(snapshot.unitSellingEgp * 10000))],
        ['إجمالي البيع', money(Math.round(snapshot.totalSellingEgp * 10000))],
        ['الهامش', `${snapshot.marginPct.toFixed(2)}%`]
      ]
    })
  } else {
    blocks.push({
      kind: 'table',
      rows: [
        ['البند', 'القيمة (ج)'],
        ['التكلفة التقديرية', money(order.estimatedCostInt)],
        ['سعر البيع', money(order.sellingPriceInt)]
      ]
    })
  }

  // شروط الدفع المرحلية + شرط فحص الجودة — بتتطبع مع عرض السعر عشان تمنع نزاع الدفع
  const sellingTotalInt = snapshot
    ? Math.round(snapshot.totalSellingEgp * 10000)
    : (order.sellingPriceInt ?? 0)
  const terms = getPaymentTerms(sqlite, orderId)
  const termLines = computePaymentTermLines(sellingTotalInt, terms)
  blocks.push({
    kind: 'table',
    rows: [
      ['شروط الدفع', 'النسبة'],
      ...termLines.map((l) => [l.label, `${(l.pctInt / 10000).toFixed(0)}% — ${money(l.amountInt)} ج`]),
      ['شرط فحص الجودة', terms.qualityClause]
    ]
  })

  return { title: `عرض سعر ${order.orderNumber}`, blocks }
}

/** إشعار دائن: بيانات الإشعار والفاتورة الأصلية. */
export function buildCreditNoteDocument(
  sqlite: Database.Database,
  creditNoteId: number
): DocxDocument {
  const note = sqlite
    .prepare(
      `SELECT cn.note_number AS noteNumber, cn.issue_date AS issueDate, cn.reason,
              cn.subtotal_int AS subtotalInt, cn.vat_int AS vatInt, cn.total_int AS totalInt,
              cn.status, c.name AS customerName, inv.invoice_number AS invoiceNumber
       FROM credit_notes cn
       INNER JOIN customers c ON c.id = cn.customer_id
       INNER JOIN invoices inv ON inv.id = cn.invoice_id
       WHERE cn.id = ?`
    )
    .get(creditNoteId) as
    | {
        noteNumber: string
        issueDate: string
        reason: string
        subtotalInt: number
        vatInt: number
        totalInt: number
        status: string
        customerName: string
        invoiceNumber: string
      }
    | undefined
  if (!note) throw new Error('إشعار الدائن غير موجود')

  return {
    title: `إشعار دائن ${note.noteNumber}`,
    blocks: [
      { kind: 'heading', text: `إشعار دائن ${note.noteNumber}` },
      {
        kind: 'table',
        rows: [
          ['البيان', 'التفاصيل'],
          ['العميل', note.customerName],
          ['الفاتورة الأصلية', note.invoiceNumber],
          ['تاريخ الإصدار', note.issueDate],
          ['السبب', note.reason || '—'],
          ['الحالة', STATUS_LABELS[note.status] ?? note.status]
        ]
      },
      {
        kind: 'table',
        rows: [
          ['البند', 'القيمة (ج)'],
          ['الإجمالي قبل الضريبة', money(note.subtotalInt)],
          ['الضريبة', money(note.vatInt)],
          ['الإجمالي', money(note.totalInt)]
        ]
      }
    ]
  }
}

/** كشف حساب عميل: الحركات والرصيد. */
export function buildCustomerStatementDocument(
  sqlite: Database.Database,
  customerId: number
): DocxDocument {
  const customer = sqlite
    .prepare(
      `SELECT c.name, c.phone, c.balance_int AS balanceInt,
              COALESCE(p.payment_terms_days, 0) AS paymentTermsDays,
              COALESCE((SELECT pc.email FROM party_contacts pc
                         WHERE pc.party_id = p.id AND pc.email <> ''
                         ORDER BY pc.is_primary DESC, pc.id LIMIT 1), '') AS email,
              COALESCE((SELECT pa.address_line FROM party_addresses pa
                         WHERE pa.party_id = p.id AND pa.address_line <> ''
                         ORDER BY pa.is_primary DESC, pa.id LIMIT 1), '') AS addressLine,
              COALESCE((SELECT pa.city FROM party_addresses pa
                         WHERE pa.party_id = p.id AND pa.address_line <> ''
                         ORDER BY pa.is_primary DESC, pa.id LIMIT 1), '') AS addressCity,
              COALESCE((SELECT pa.governorate FROM party_addresses pa
                         WHERE pa.party_id = p.id AND pa.address_line <> ''
                         ORDER BY pa.is_primary DESC, pa.id LIMIT 1), '') AS addressGovernorate
       FROM customers c
       LEFT JOIN parties p ON p.legacy_customer_id = c.id AND p.deleted_at IS NULL
       WHERE c.id = ?`
    )
    .get(customerId) as
    | {
        name: string
        phone: string
        balanceInt: number
        paymentTermsDays: number
        email: string
        addressLine: string
        addressCity: string
        addressGovernorate: string
      }
    | undefined
  if (!customer) throw new Error('العميل غير موجود')

  const invoices = sqlite
    .prepare(
      `SELECT invoice_number AS number, issued_at AS issuedAt, total_amount_int AS amountInt,
              paid_amount_int AS paidInt, status
       FROM invoices WHERE customer_id = ? ORDER BY issued_at DESC, id DESC LIMIT 200`
    )
    .all(customerId) as Array<{
    number: string
    issuedAt: string
    amountInt: number
    paidInt: number
    status: string
  }>

  const notes = sqlite
    .prepare(
      `SELECT note_number AS number, issue_date AS issuedAt, total_int AS amountInt
       FROM credit_notes WHERE customer_id = ? ORDER BY issue_date DESC, id DESC LIMIT 200`
    )
    .all(customerId) as Array<{ number: string; issuedAt: string; amountInt: number }>

  const rows: string[][] = [['المستند', 'التاريخ', 'مدين', 'دائن']]
  for (const inv of invoices) {
    rows.push([`فاتورة ${inv.number}`, inv.issuedAt, money(inv.amountInt), money(inv.paidInt)])
  }
  for (const note of notes) {
    rows.push([`إشعار دائن ${note.number}`, note.issuedAt, '—', money(note.amountInt)])
  }

  return {
    title: `كشف حساب ${customer.name}`,
    blocks: [
      { kind: 'heading', text: `كشف حساب — ${customer.name}` },
      {
        kind: 'table',
        rows: [
          ['البيان', 'التفاصيل'],
          ['الهاتف', customer.phone || '—'],
          ['العنوان', addressLabel(customer) || '—'],
          ['البريد الإلكتروني', customer.email || '—'],
          ['شروط السداد', paymentTermsLabel(customer.paymentTermsDays)],
          ['الرصيد الحالي', money(customer.balanceInt)]
        ]
      },
      { kind: 'heading', text: 'الحركات' },
      { kind: 'table', rows },
      { kind: 'note', text: 'الكشف بيشمل الفواتير وإشعارات الدائن المسجلة على العميل.' }
    ]
  }
}


/** بيانات أساسية لأمر إنتاج + العميل، بترجع undefined لو الأمر مش موجود. */
function loadOrderHeader(sqlite: Database.Database, orderId: number) {
  return sqlite
    .prepare(
      `SELECT po.order_number AS orderNumber, po.department, po.status, po.qty,
              po.start_date AS startDate, po.due_date AS dueDate,
              c.name AS customerName, c.phone AS customerPhone
       FROM production_orders po
       LEFT JOIN customers c ON c.id = po.customer_id
       WHERE po.id = ?`
    )
    .get(orderId) as
    | {
        orderNumber: string
        department: string
        status: string
        qty: number
        startDate: string
        dueDate: string
        customerName: string | null
        customerPhone: string | null
      }
    | undefined
}

function loadMatrixRows(sqlite: Database.Database, orderId: number) {
  return sqlite
    .prepare(
      `SELECT size, garment_color AS garmentColor, qty,
              blanks_source AS blanksSource, issued_qty AS issuedQty
       FROM silk_order_matrix WHERE production_order_id = ?
       ORDER BY id`
    )
    .all(orderId) as Array<{
    size: string
    garmentColor: string
    qty: number
    blanksSource: string
    issuedQty: number
  }>
}

const BLANKS_SOURCE_LABELS: Record<string, string> = {
  customer: 'خامة العميل',
  own: 'خامة المصنع'
}

/**
 * أمر تشغيل (حل 25): الورقة اللي بتمشي للورشة — العميل، المواعيد، المقاسات
 * والألوان، وألوان الطباعة وشبكاتها، ومكان التوقيع.
 */
export function buildJobCardDocument(sqlite: Database.Database, orderId: number): DocxDocument {
  const order = loadOrderHeader(sqlite, orderId)
  if (!order) throw new Error('أمر الإنتاج غير موجود')

  const matrix = loadMatrixRows(sqlite, orderId)
  const colors = sqlite
    .prepare(
      `SELECT color_name AS colorName, pantone_code AS pantoneCode, mesh_count AS meshCount,
              is_underbase AS isUnderbase, garment_color AS garmentColor
       FROM silk_order_colors WHERE production_order_id = ? ORDER BY sort_order, id`
    )
    .all(orderId) as Array<{
    colorName: string
    pantoneCode: string
    meshCount: number
    isUnderbase: number
    garmentColor: string
  }>

  const blocks: DocxBlock[] = [
    {
      kind: 'table',
      rows: [
        ['البيان', 'التفاصيل'],
        ['أمر التشغيل', order.orderNumber],
        ['العميل', order.customerName ?? '—'],
        ['هاتف العميل', order.customerPhone ?? '—'],
        ['القسم', DEPARTMENT_LABELS[order.department] ?? order.department],
        ['الحالة', STATUS_LABELS[order.status] ?? order.status],
        ['الكمية المطلوبة', `${order.qty} قطعة`],
        ['بداية التشغيل', order.startDate],
        ['التسليم', order.dueDate]
      ]
    }
  ]

  if (matrix.length > 0) {
    blocks.push({ kind: 'heading', text: 'المقاسات وخامة القطعة' })
    const total = matrix.reduce((sum, row) => sum + row.qty, 0)
    blocks.push({
      kind: 'table',
      rows: [
        ['المقاس', 'لون القطعة', 'الكمية', 'مصدر الخامة'],
        ...matrix.map((row) => [
          row.size,
          row.garmentColor,
          String(row.qty),
          BLANKS_SOURCE_LABELS[row.blanksSource] ?? row.blanksSource
        ]),
        ['الإجمالي', '', String(total), '']
      ]
    })
  }

  if (colors.length > 0) {
    blocks.push({ kind: 'heading', text: 'ألوان الطباعة والشبلونات' })
    blocks.push({
      kind: 'table',
      rows: [
        ['اللون', 'بانتون', 'عدد الشبكة', 'تحتية؟', 'لون القطعة'],
        ...colors.map((color) => [
          color.colorName,
          color.pantoneCode || '—',
          String(color.meshCount),
          color.isUnderbase ? 'نعم' : 'لا',
          color.garmentColor || 'كل الألوان'
        ])
      ]
    })
  }

  blocks.push({
    kind: 'note',
    text: 'الورقة دي بتتطبع من البرنامج من بيانات الأمر نفسها. أي تعديل على المقاسات أو الألوان لازم يتعمل على الأمر ويُطبع تاني.'
  })

  return { title: `أمر تشغيل ${order.orderNumber}`, blocks }
}

/**
 * بوليصة تسليم/تجهيز (حل 25): المقاسات والألوان والكميات، والمصروف من الخامة
 * مقابل المطلوب، عشان الورشة تعرف تناقش العميل بالورقة.
 */
export function buildPackingListDocument(sqlite: Database.Database, orderId: number): DocxDocument {
  const order = loadOrderHeader(sqlite, orderId)
  if (!order) throw new Error('أمر الإنتاج غير موجود')
  const matrix = loadMatrixRows(sqlite, orderId)

  const totalQty = matrix.reduce((sum, row) => sum + row.qty, 0)
  const totalIssued = matrix.reduce((sum, row) => sum + row.issuedQty, 0)

  return {
    title: `بوليصة تجهيز ${order.orderNumber}`,
    blocks: [
      {
        kind: 'table',
        rows: [
          ['البيان', 'التفاصيل'],
          ['العميل', order.customerName ?? '—'],
          ['أمر التشغيل', order.orderNumber],
          ['تاريخ التسليم', order.dueDate],
          ['عدد الأصناف', String(matrix.length)]
        ]
      },
      { kind: 'heading', text: 'الأصناف' },
      {
        kind: 'table',
        rows: [
          ['المقاس', 'لون القطعة', 'المطلوب', 'المصروف', 'الباقي'],
          ...matrix.map((row) => [
            row.size,
            row.garmentColor,
            String(row.qty),
            String(row.issuedQty),
            String(row.qty - row.issuedQty)
          ]),
          ['الإجمالي', '', String(totalQty), String(totalIssued), String(totalQty - totalIssued)]
        ]
      },
      { kind: 'note', text: 'البوليصة بتتطبع من مصفوفة الأمر مباشرة، فالأرقام هي نفس أرقام التشغيل.' }
    ]
  }
}

/**
 * إذن صرف خامات (حل 25): حركات الصرف المسجلة على الأمر من المخزن،
 * بالكمية وسعر الوحدة والقيمة — ورقة توقيع أمين المخزن والمستلم.
 */
export function buildIssueVoucherDocument(sqlite: Database.Database, orderId: number): DocxDocument {
  const order = loadOrderHeader(sqlite, orderId)
  if (!order) throw new Error('أمر الإنتاج غير موجود')

  const moves = sqlite
    .prepare(
      `SELECT i.sku, i.name, i.unit, m.qty_int AS qtyInt, m.unit_cost_int AS unitCostInt,
              m.created_at AS createdAt
       FROM stock_movements m
       INNER JOIN items i ON i.id = m.item_id
       WHERE COALESCE(m.production_order_id, m.order_id) = ?
         AND m.movement_type IN ('issue_to_order', 'out', 'transfer_out')
       ORDER BY m.id`
    )
    .all(orderId) as Array<{
    sku: string
    name: string
    unit: string
    qtyInt: number
    unitCostInt: number
    createdAt: string
  }>

  const totalInt = moves.reduce((sum, row) => sum + row.qtyInt * row.unitCostInt, 0)

  return {
    title: `إذن صرف ${order.orderNumber}`,
    blocks: [
      {
        kind: 'table',
        rows: [
          ['البيان', 'التفاصيل'],
          ['أمر التشغيل', order.orderNumber],
          ['العميل', order.customerName ?? '—'],
          ['القسم', DEPARTMENT_LABELS[order.department] ?? order.department],
          ['عدد البنود', String(moves.length)]
        ]
      },
      {
        kind: 'table',
        rows: [
          ['الكود', 'الصنف', 'الوحدة', 'الكمية', 'سعر الوحدة', 'القيمة'],
          ...moves.map((row) => [
            row.sku,
            row.name,
            row.unit,
            String(row.qtyInt),
            money(row.unitCostInt),
            money(row.qtyInt * row.unitCostInt)
          ]),
          ['الإجمالي', '', '', '', '', money(totalInt)]
        ]
      },
      {
        kind: 'note',
        text:
          moves.length === 0
            ? 'مفيش صرف مسجل على الأمر ده لحد الآن — الإذن بيطلع فاضي لحد ما يتسجل صرف من المخزن.'
            : 'الكميات دي مسجلة في المخزن على الأمر، ومطابقة لرصيد الصرف.'
      }
    ]
  }
}

export function buildDocument(
  sqlite: Database.Database,
  kind: DocumentKind,
  id: number
): DocxDocument {
  switch (kind) {
    case 'production_order':
      return buildProductionOrderDocument(sqlite, id)
    case 'invoice':
      return buildInvoiceDocument(sqlite, id)
    case 'quotation':
      return buildQuotationDocument(sqlite, id)
    case 'credit_note':
      return buildCreditNoteDocument(sqlite, id)
    case 'customer_statement':
      return buildCustomerStatementDocument(sqlite, id)
    case 'job_card':
      return buildJobCardDocument(sqlite, id)
    case 'packing_list':
      return buildPackingListDocument(sqlite, id)
    case 'issue_voucher':
      return buildIssueVoucherDocument(sqlite, id)
    default:
      throw new Error('نوع المستند غير معروف')
  }
}

export function renderDocumentDocx(sqlite: Database.Database, kind: DocumentKind, id: number): Buffer {
  const doc = buildDocument(sqlite, kind, id)
  return buildDocxDocument({ title: doc.title, blocks: doc.blocks })
}
