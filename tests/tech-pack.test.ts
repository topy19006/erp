import { describe, expect, it } from 'vitest'
import { writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { createSilkOrderV2 } from '@main/modules/silkscreen/orders'
import {
  attachTechPack,
  listTechPackApprovals,
  recordTechPackApproval
} from '@main/modules/silkscreen/techPack'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const user = ctx.sqlite.prepare(`SELECT id FROM users LIMIT 1`).get() as { id: number }
  const customer = ctx.sqlite.prepare(`SELECT id FROM customers LIMIT 1`).get() as { id: number }
  const ink = ctx.sqlite.prepare(`SELECT id FROM silk_ink_types LIMIT 1`).get() as { id: number }
  const order = createSilkOrderV2(ctx.sqlite, user.id, 'admin', {
    sourceType: 'external',
    customerId: customer.id,
    productName: 'هودي',
    designName: 'تصميم Tech Pack',
    positionsText: 'صدر',
    pressType: 'manual_carousel',
    fabricType: 'cotton',
    priority: 'normal',
    startDate: '2026-12-15',
    dueDate: '2026-12-20',
    designImagePath: '',
    designVersion: 'v1',
    customerApproved: false,
    isRush: false,
    sellingPricePerPiece: 120,
    approveImmediately: true,
    matrix: [{ size: 'L', garmentColor: 'أبيض', qty: 50, blanksSource: 'customer', blankItemId: null }],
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
  return { ctx, userId: user.id, orderId: order.id }
}

describe('Tech Pack بموافقة مسجلة (حل 18)', () => {
  it('بينسخ الملف جوّه البرنامج ويسجل بصمته', async () => {
    const data = setup()
    const source = join(tmpdir(), `design-${Date.now()}.pdf`)
    writeFileSync(source, 'PDF-DESIGN-CONTENT')

    const stored = await attachTechPack(data.ctx.sqlite, data.userId, {
      orderId: data.orderId,
      sourcePath: source
    })

    expect(stored.storedPath).toContain('tech-packs')
    expect(stored.hash).toHaveLength(64)

    const row = data.ctx.sqlite
      .prepare(`SELECT artwork_file_path AS p FROM silkscreen_order_details WHERE production_order_id = ?`)
      .get(data.orderId) as { p: string }
    expect(row.p).toBe(stored.storedPath)
    data.ctx.sqlite.close()
  })

  it('موافقة الإنتاج للمدير أو المالك بس، والموافقة بتسجل مين وامتى وأي نسخة', async () => {
    const data = setup()
    const source = join(tmpdir(), `design2-${Date.now()}.pdf`)
    writeFileSync(source, 'PDF-V1')
    await attachTechPack(data.ctx.sqlite, data.userId, { orderId: data.orderId, sourcePath: source })

    await expect(
      recordTechPackApproval(
        data.ctx.sqlite,
        { userId: data.userId, name: 'محاسب', role: 'accountant' },
        { orderId: data.orderId, kind: 'production' }
      )
    ).rejects.toThrow('للمدير أو المالك')

    const approval = await recordTechPackApproval(
      data.ctx.sqlite,
      { userId: data.userId, name: 'محمد', role: 'admin' },
      { orderId: data.orderId, kind: 'production', note: 'اتوافق على النسخة الأولى' }
    )
    expect(approval.approvedByName).toBe('محمد')
    expect(approval.fileHash).toHaveLength(64)

    const customer = await recordTechPackApproval(
      data.ctx.sqlite,
      { userId: data.userId, name: 'محمد', role: 'admin' },
      { orderId: data.orderId, kind: 'customer' }
    )
    expect(customer.kind).toBe('customer')

    const all = listTechPackApprovals(data.ctx.sqlite, data.orderId)
    expect(all).toHaveLength(2)
    expect(all.map((a) => a.kind).sort()).toEqual(['customer', 'production'])
    data.ctx.sqlite.close()
  })
})
