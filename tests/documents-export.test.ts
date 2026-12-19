import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { ensureDefaultChartOfAccounts, createAndIssueInvoice } from '@main/modules/accounting/service'
import { createSilkOrderV2 } from '@main/modules/silkscreen/orders'
import {
  buildCustomerStatementDocument,
  buildInvoiceDocument,
  buildProductionOrderDocument,
  buildQuotationDocument,
  renderDocumentDocx
} from '@main/services/documentsExport'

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
})
