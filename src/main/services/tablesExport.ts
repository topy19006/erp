import ExcelJS from 'exceljs'
import type Database from 'better-sqlite3'
import { fromMoneyInt } from '@shared/money'
import { getCostSnapshot } from '@main/modules/costing/service'
import { writeFile } from 'fs/promises'
import { buildDocxDocument } from './docxWriter'
import { printDocumentToPdf } from './documentPdf'
import type { DocxDocument } from './documentsExport'

export type TableExportKind =
  | 'invoices'
  | 'production_orders'
  | 'cost_materials'
  | 'customers'
  | 'cost_sheet'

export interface SheetSpec {
  title: string
  columns: Array<{ header: string; key: string; width?: number; money?: boolean }>
  rows: Array<Record<string, string | number | null>>
}

const DEPARTMENT_LABELS: Record<string, string> = {
  silk_screen: 'سلك سكرين',
  dtf: 'طباعة DTF',
  lc: 'قص ونقش',
  sewing_own: 'خياطة (إنتاج خاص)',
  sewing_cmt: 'خياطة (تشغيل للغير)',
  sewing: 'خياطة'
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

const KIND_LABELS: Record<string, string> = {
  material: 'خامة',
  labor: 'أجر تشغيل',
  machine: 'ماكينة',
  overhead: 'مصاريف تشغيل',
  other: 'أخرى'
}

function egp(valueInt: number | null | undefined): number | null {
  if (valueInt === null || valueInt === undefined) return null
  return fromMoneyInt(valueInt).toNumber()
}

function buildInvoicesSheet(sqlite: Database.Database): SheetSpec {
  const rows = sqlite
    .prepare(
      `SELECT inv.invoice_number AS invoiceNumber, c.name AS customerName,
              inv.issued_at AS issuedAt, inv.due_date AS dueDate,
              COALESCE(tax.subtotal_amount_int, inv.total_amount_int) AS subtotalInt,
              COALESCE(tax.vat_amount_int, 0) AS vatInt,
              inv.total_amount_int AS totalInt, inv.paid_amount_int AS paidInt,
              inv.status
       FROM invoices inv
       INNER JOIN customers c ON c.id = inv.customer_id
       LEFT JOIN invoice_tax_details tax ON tax.invoice_id = inv.id
       ORDER BY inv.issued_at DESC, inv.id DESC`
    )
    .all() as Array<{
    invoiceNumber: string
    customerName: string
    issuedAt: string
    dueDate: string
    subtotalInt: number
    vatInt: number
    totalInt: number
    paidInt: number
    status: string
  }>

  return {
    title: 'الفواتير',
    columns: [
      { header: 'رقم الفاتورة', key: 'invoiceNumber', width: 20 },
      { header: 'العميل', key: 'customerName', width: 28 },
      { header: 'تاريخ الإصدار', key: 'issuedAt', width: 14 },
      { header: 'تاريخ الاستحقاق', key: 'dueDate', width: 14 },
      { header: 'قبل الضريبة', key: 'subtotal', width: 16, money: true },
      { header: 'الضريبة', key: 'vat', width: 14, money: true },
      { header: 'الإجمالي', key: 'total', width: 16, money: true },
      { header: 'المدفوع', key: 'paid', width: 14, money: true },
      { header: 'المتبقي', key: 'remaining', width: 14, money: true },
      { header: 'الحالة', key: 'status', width: 12 }
    ],
    rows: rows.map((row) => ({
      invoiceNumber: row.invoiceNumber,
      customerName: row.customerName,
      issuedAt: row.issuedAt,
      dueDate: row.dueDate,
      subtotal: egp(row.subtotalInt),
      vat: egp(row.vatInt),
      total: egp(row.totalInt),
      paid: egp(row.paidInt),
      remaining: egp(row.totalInt - row.paidInt),
      status: STATUS_LABELS[row.status] ?? row.status
    }))
  }
}

function buildProductionOrdersSheet(sqlite: Database.Database): SheetSpec {
  const rows = sqlite
    .prepare(
      `SELECT po.order_number AS orderNumber, c.name AS customerName, po.department,
              po.status, po.qty, po.start_date AS startDate, po.due_date AS dueDate,
              po.estimated_cost_int AS estimatedCostInt, po.selling_price_int AS sellingPriceInt,
              po.profit_int AS profitInt, po.profit_margin_pct_int AS marginPctInt
       FROM production_orders po
       LEFT JOIN customers c ON c.id = po.customer_id
       WHERE po.deleted_at IS NULL
       ORDER BY po.created_at DESC, po.id DESC`
    )
    .all() as Array<{
    orderNumber: string
    customerName: string | null
    department: string
    status: string
    qty: number
    startDate: string
    dueDate: string
    estimatedCostInt: number
    sellingPriceInt: number
    profitInt: number
    marginPctInt: number
  }>

  return {
    title: 'أوامر الإنتاج',
    columns: [
      { header: 'رقم الأمر', key: 'orderNumber', width: 20 },
      { header: 'العميل', key: 'customerName', width: 28 },
      { header: 'القسم', key: 'department', width: 18 },
      { header: 'الحالة', key: 'status', width: 12 },
      { header: 'الكمية', key: 'qty', width: 10 },
      { header: 'بداية التشغيل', key: 'startDate', width: 14 },
      { header: 'التسليم', key: 'dueDate', width: 14 },
      { header: 'التكلفة التقديرية', key: 'estimatedCost', width: 18, money: true },
      { header: 'سعر البيع', key: 'sellingPrice', width: 16, money: true },
      { header: 'الربح', key: 'profit', width: 14, money: true },
      { header: 'الهامش %', key: 'marginPct', width: 12 }
    ],
    rows: rows.map((row) => ({
      orderNumber: row.orderNumber,
      customerName: row.customerName ?? '—',
      department: DEPARTMENT_LABELS[row.department] ?? row.department,
      status: STATUS_LABELS[row.status] ?? row.status,
      qty: row.qty,
      startDate: row.startDate,
      dueDate: row.dueDate,
      estimatedCost: egp(row.estimatedCostInt),
      sellingPrice: egp(row.sellingPriceInt),
      profit: egp(row.profitInt),
      marginPct: Number((row.marginPctInt / 10000).toFixed(2))
    }))
  }
}

function buildCostMaterialsSheet(sqlite: Database.Database): SheetSpec {
  const rows = sqlite
    .prepare(
      `SELECT department, name_ar AS nameAr, unit, unit_price_int AS unitPriceInt,
              supplier, kind, is_active AS isActive, updated_at AS updatedAt
       FROM cost_materials
       WHERE is_active = 1
       ORDER BY department, kind, name_ar`
    )
    .all() as Array<{
    department: string
    nameAr: string
    unit: string
    unitPriceInt: number
    supplier: string
    kind: string
    isActive: number
    updatedAt: string
  }>

  const UNIT_LABELS: Record<string, string> = {
    kg: 'كجم',
    g: 'جرام',
    l: 'لتر',
    ml: 'مللي',
    m: 'متر',
    m2: 'متر مربع',
    piece: 'قطعة',
    sheet: 'ورقة',
    hour: 'ساعة'
  }

  return {
    title: 'الخامات والأسعار',
    columns: [
      { header: 'القسم', key: 'department', width: 20 },
      { header: 'البند', key: 'nameAr', width: 34 },
      { header: 'النوع', key: 'kind', width: 16 },
      { header: 'الوحدة', key: 'unit', width: 12 },
      { header: 'سعر الوحدة (ج)', key: 'unitPrice', width: 16, money: true },
      { header: 'المورد', key: 'supplier', width: 24 },
      { header: 'آخر تحديث', key: 'updatedAt', width: 22 }
    ],
    rows: rows.map((row) => ({
      department: DEPARTMENT_LABELS[row.department] ?? row.department,
      nameAr: row.nameAr,
      kind: KIND_LABELS[row.kind] ?? row.kind,
      unit: UNIT_LABELS[row.unit] ?? row.unit,
      unitPrice: egp(row.unitPriceInt),
      supplier: row.supplier || '—',
      updatedAt: row.updatedAt.slice(0, 10)
    }))
  }
}

function buildCustomersSheet(sqlite: Database.Database): SheetSpec {
  const rows = sqlite
    .prepare(
      `SELECT code, name, phone, balance_int AS balanceInt
       FROM customers WHERE deleted_at IS NULL ORDER BY name`
    )
    .all() as Array<{ code: string; name: string; phone: string; balanceInt: number }>

  return {
    title: 'العملاء',
    columns: [
      { header: 'الكود', key: 'code', width: 14 },
      { header: 'الاسم', key: 'name', width: 32 },
      { header: 'الهاتف', key: 'phone', width: 18 },
      { header: 'الرصيد (ج)', key: 'balance', width: 16, money: true }
    ],
    rows: rows.map((row) => ({
      code: row.code,
      name: row.name,
      phone: row.phone || '—',
      balance: egp(row.balanceInt)
    }))
  }
}

function buildCostSheet(sqlite: Database.Database, orderId: number): SheetSpec {
  const order = sqlite
    .prepare(
      `SELECT po.order_number AS orderNumber, po.qty, c.name AS customerName,
              po.department, po.due_date AS dueDate
       FROM production_orders po LEFT JOIN customers c ON c.id = po.customer_id
       WHERE po.id = ?`
    )
    .get(orderId) as
    | {
        orderNumber: string
        qty: number
        customerName: string | null
        department: string
        dueDate: string
      }
    | undefined
  if (!order) throw new Error('أمر الإنتاج غير موجود')

  const snapshot = getCostSnapshot(sqlite, 'order', orderId)
  const rows: Array<Record<string, string | number | null>> = [
    { label: 'رقم الأمر', value: order.orderNumber },
    { label: 'العميل', value: order.customerName ?? '—' },
    { label: 'القسم', value: DEPARTMENT_LABELS[order.department] ?? order.department },
    { label: 'الكمية', value: order.qty },
    { label: 'تاريخ التسليم', value: order.dueDate },
    { label: '', value: null }
  ]

  if (snapshot) {
    rows.push(
      { label: 'الخامات', value: Number(snapshot.materialCostEgp.toFixed(2)) },
      { label: 'الأجور', value: Number(snapshot.laborCostEgp.toFixed(2)) },
      { label: 'الهالك', value: Number(snapshot.wasteCostEgp.toFixed(2)) },
      { label: 'مصاريف التشغيل', value: Number(snapshot.overheadCostEgp.toFixed(2)) },
      { label: 'إجمالي التكلفة', value: Number(snapshot.totalCostEgp.toFixed(2)) },
      { label: 'تكلفة القطعة', value: Number(snapshot.unitCostEgp.toFixed(2)) },
      { label: 'إجمالي البيع', value: Number(snapshot.totalSellingEgp.toFixed(2)) },
      { label: 'الربح', value: Number(snapshot.profitEgp.toFixed(2)) },
      { label: 'الهامش %', value: Number(snapshot.marginPct.toFixed(2)) }
    )
  }

  return {
    title: `ورقة تكلفة ${order.orderNumber}`,
    columns: [
      { header: 'البند', key: 'label', width: 28 },
      { header: 'القيمة', key: 'value', width: 20 }
    ],
    rows
  }
}

export function buildTableSheet(
  sqlite: Database.Database,
  kind: TableExportKind,
  id?: number
): SheetSpec {
  switch (kind) {
    case 'invoices':
      return buildInvoicesSheet(sqlite)
    case 'production_orders':
      return buildProductionOrdersSheet(sqlite)
    case 'cost_materials':
      return buildCostMaterialsSheet(sqlite)
    case 'customers':
      return buildCustomersSheet(sqlite)
    case 'cost_sheet':
      if (!id) throw new Error('ورقة التكلفة محتاجة رقم الأمر')
      return buildCostSheet(sqlite, id)
    default:
      throw new Error('نوع التصدير غير معروف')
  }
}

export async function exportTableToXlsx(
  sqlite: Database.Database,
  kind: TableExportKind,
  filePath: string,
  id?: number
): Promise<{ rows: number }> {
  const spec = buildTableSheet(sqlite, kind, id)
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'ALLAM Textile ERP'
  const sheet = workbook.addWorksheet(spec.title, { views: [{ rightToLeft: true }] })

  const titleRow = sheet.addRow([spec.title])
  titleRow.font = { name: 'Cairo', size: 14, bold: true }
  sheet.addRow([])

  const headerRow = sheet.addRow(spec.columns.map((c) => c.header))
  headerRow.font = { name: 'Cairo', size: 11, bold: true }
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } }
    cell.border = { bottom: { style: 'thin', color: { argb: 'FF94A3B8' } } }
  })

  for (const row of spec.rows) {
    const values = spec.columns.map((col) => row[col.key] ?? null)
    const excelRow = sheet.addRow(values)
    excelRow.font = { name: 'Cairo', size: 11 }
    spec.columns.forEach((col, index) => {
      if (col.money) excelRow.getCell(index + 1).numFmt = '#,##0.00'
    })
  }

  spec.columns.forEach((col, index) => {
    sheet.getColumn(index + 1).width = col.width ?? 18
  })
  sheet.views = [{ rightToLeft: true, state: 'frozen', ySplit: 3 }]

  await workbook.xlsx.writeFile(filePath)
  return { rows: spec.rows.length }
}

/** ورقة الجدول كبلوكات مستند: عنوان + جدول، بنفس الأعمدة والصفوف. */
export function tableSheetToDocument(spec: SheetSpec): DocxDocument {
  const header = spec.columns.map((c) => c.header)
  const rows = spec.rows.map((row) =>
    spec.columns.map((col) => {
      const value = row[col.key]
      return value === null || value === undefined || value === '' ? '—' : String(value)
    })
  )
  return { title: spec.title, blocks: [{ kind: 'table', rows: [header, ...rows] }] }
}

/** نفس ورقة الجدول تطلع Word (.docx). */
export async function exportTableToWord(
  sqlite: Database.Database,
  kind: TableExportKind,
  filePath: string,
  id?: number
): Promise<{ rows: number }> {
  const spec = buildTableSheet(sqlite, kind, id)
  await writeFile(filePath, buildDocxDocument(tableSheetToDocument(spec)))
  return { rows: spec.rows.length }
}

/** نفس ورقة الجدول تطلع PDF A4 — بتمر على ورقة الطباعة الموحّدة. */
export async function exportTableToPdf(
  sqlite: Database.Database,
  kind: TableExportKind,
  filePath: string,
  id?: number
): Promise<{ rows: number }> {
  const spec = buildTableSheet(sqlite, kind, id)
  await printDocumentToPdf(sqlite, tableSheetToDocument(spec), filePath)
  return { rows: spec.rows.length }
}
