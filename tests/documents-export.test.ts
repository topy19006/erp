import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { ensureDefaultChartOfAccounts, createAndIssueInvoice } from '@main/modules/accounting/service'
import { createSilkOrderV2 } from '@main/modules/silkscreen/orders'
import {
  buildCustomerStatementDocument,
  buildInvoiceDocument,
  buildIssueVoucherDocument,
  buildJobCardDocument,
  buildPackingListDocument,
  buildProductionOrderDocument,
  buildQuotationDocument,
  renderDocumentDocx
} from '@main/services/documentsExport'
import { writeDocumentXlsx } from '@main/services/documentXlsx'
import { existsSync, statSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const user = ctx.sqlite.prepare(`SELECT id FROM users LIMIT 1`).get() as { id: number }
  const customer = ctx.sqlite.prepare(`SELECT id FROM customers LIMIT 1`).get() as { id: number }
  const ink = ctx.sqlite.prepare(`SELECT id FROM silk_ink_types LIMIT 1`).get() as { id: number }
  const order = createSilkOrderV2(ctx.sqlite, user.id, 'admin', {
    sourceType: 'external',
    customerId: customer.id,
    productName: 'تيشيرت قطن',
    designName: 'شعار',
    positionsText: 'صدر',
    pressType: 'manual_carousel',
    fabricType: 'cotton',
    priority: 'normal',
    startDate: '2026-12-15',
    dueDate: '2026-12-20',
    designImagePath: '',
    designVersion: 'v1',
    customerApproved: true,
    isRush: false,
    sellingPricePerPiece: 95,
    approveImmediately: true,
    matrix: [{ size: 'L', garmentColor: 'أبيض', qty: 120, blanksSource: 'customer', blankItemId: null }],
    colors: [
      {
        colorName: 'أسود',
        isUnderbase: false,
        inkTypeId: ink.id,
        meshCount: 55,
        areaCm2: 300,
        coveragePct: 60,
        screenMode: 'new'
      }
    ]
  } as never)
  return { ctx, userId: user.id, customerId: customer.id, orderId: order.id }
}

function textOf(blocks: Array<{ kind: string; text?: string; rows?: string[][] }>): string {
  return blocks
    .map((b) => (b.kind === 'table' ? (b.rows ?? []).flat().join(' ') : (b.text ?? '')))
    .join('\n')
}

describe('تصدير المستندات (Word/PDF/Excel)', () => {
  it('أمر الإنتاج بيطلع ببياناته وبتكلفته المجمّدة', () => {
    const data = setup()
    const doc = buildProductionOrderDocument(data.ctx.sqlite, data.orderId)
    const text = textOf(doc.blocks)
    expect(doc.title).toContain('أمر إنتاج')
    expect(text).toContain('العميل')
    expect(text).toContain('التكلفة المجمّدة على الأمر')
    expect(text).toContain('تكلفة القطعة')
    expect(text).toContain('إجمالي التكلفة')
    data.ctx.sqlite.close()
  })

  it('الفاتورة بتطلع بالضريبة والمتبقي', () => {
    const data = setup()
    const invoice = createAndIssueInvoice(data.ctx.sqlite, data.userId, {
      customerId: data.customerId,
      productionOrderId: data.orderId,
      totalAmount: 11400,
      vatRate: 14,
      dueDate: '2026-12-25'
    })
    const doc = buildInvoiceDocument(data.ctx.sqlite, invoice.id)
    const text = textOf(doc.blocks)
    expect(text).toContain('فاتورة')
    expect(text).toContain('الإجمالي المستحق')
    expect(text).toContain('12,996.00')
    expect(text).toContain('المتبقي')
    data.ctx.sqlite.close()
  })

  it('عرض السعر وكشف الحساب بيطلعوا من نفس البيانات', () => {
    const data = setup()
    const quote = buildQuotationDocument(data.ctx.sqlite, data.orderId)
    expect(textOf(quote.blocks)).toContain('تكلفة القطعة')

    const statement = buildCustomerStatementDocument(data.ctx.sqlite, data.customerId)
    const text = textOf(statement.blocks)
    expect(text).toContain('كشف حساب')
    expect(text).toContain('الرصيد الحالي')
    data.ctx.sqlite.close()
  })

  it('ملف الـdocx بيطلع ZIP سليم فيه document.xml بالعربي', () => {
    const data = setup()
    const buf = renderDocumentDocx(data.ctx.sqlite, 'production_order', data.orderId)
    expect(buf.readUInt32LE(0)).toBe(0x04034b50)
    const asText = buf.toString('utf8')
    expect(asText).toContain('word/document.xml')
    expect(asText).toContain('w:bidi')
    data.ctx.sqlite.close()
  })

describe('مستندات حل 25: أمر تشغيل، بوليصة، إذن صرف', () => {
  it('أمر التشغيل بيطلع بالمقاسات والألوان من بيانات الأمر', () => {
    const data = setup()
    const doc = buildJobCardDocument(data.ctx.sqlite, data.orderId)
    const text = textOf(doc.blocks)
    expect(doc.title).toContain('أمر تشغيل')
    expect(text).toContain('المقاسات وخامة القطعة')
    expect(text).toContain('120')
    expect(text).toContain('خامة العميل')
    data.ctx.sqlite.close()
  })

  it('البوليصة بتفرّق المطلوب عن المصروف وتحسب الباقي', () => {
    const data = setup()
    const doc = buildPackingListDocument(data.ctx.sqlite, data.orderId)
    const text = textOf(doc.blocks)
    expect(text).toContain('بوليصة')
    expect(text).toContain('المطلوب')
    expect(text).toContain('المصروف')
    expect(text).toContain('الباقي')
    // لسه مفيش صرف مسجل، فالباقي = المطلوب
    const rows = doc.blocks.flatMap((b) => (b.kind === 'table' ? b.rows : []))
    const totalRow = rows.find((r) => r[0] === 'الإجمالي')
    expect(totalRow?.[2]).toBe('120')
    expect(totalRow?.[4]).toBe('120')
    data.ctx.sqlite.close()
  })

  it('إذن الصرف بيطلع من حركات المخزن المسجلة على الأمر', () => {
    const data = setup()
    const empty = buildIssueVoucherDocument(data.ctx.sqlite, data.orderId)
    expect(empty.title).toContain('إذن صرف')
    expect(textOf(empty.blocks)).toContain('مفيش صرف مسجل')

    const item = data.ctx.sqlite
      .prepare(`INSERT INTO items (sku, name, unit, created_at) VALUES ('INK-1', 'حبر أسود', 'كجم', '2026-12-19')`)
      .run()
    data.ctx.sqlite
      .prepare(
        `INSERT INTO stock_movements (item_id, production_order_id, movement_type, qty_int, unit_cost_int, created_at)
         VALUES (?, ?, 'issue_to_order', 3, 25000, '2026-12-19')`
      )
      .run(item.lastInsertRowid, data.orderId)

    const doc = buildIssueVoucherDocument(data.ctx.sqlite, data.orderId)
    const rows = doc.blocks.flatMap((b) => (b.kind === 'table' ? b.rows : []))
    const line = rows.find((r) => r[1] === 'حبر أسود')
    expect(line?.[3]).toBe('3')
    const totalRow = rows.find((r) => r[0] === 'الإجمالي')
    expect(totalRow?.[5]).toBe('7.50')
    data.ctx.sqlite.close()
  })

  it('نفس المستند بيطلع Excel بملف حقيقي', async () => {
    const data = setup()
    const doc = buildJobCardDocument(data.ctx.sqlite, data.orderId)
    const file = join(tmpdir(), `doc-${Date.now()}.xlsx`)
    await writeDocumentXlsx(doc, file)
    expect(existsSync(file)).toBe(true)
    expect(statSync(file).size).toBeGreaterThan(1000)
    data.ctx.sqlite.close()
  })
})
})
