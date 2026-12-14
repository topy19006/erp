import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { executeInventoryOperation } from '@main/modules/inventory/service'
import {
  applyWasteMethod,
  createMatrixSewingOrder,
  deleteSewingOrder,
  getSewingOrderFullDetail,
  issueSewingMaterial,
  listSewingOperations,
  nextSewingOrderNumber,
  previewMatrixSewingOrder,
  saveSewingOperation,
  saveStyle,
  transitionSewingOrderStatus
} from '@main/modules/sewing/service'
import { toMoneyInt, toQtyInt } from '@shared/money'

function setupSewingDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('admin_sew', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const userId = 1

  ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-SEW', 'عميل الخياطة', '01000000001', 0, ?)`
    )
    .run(nowIso)
  const customerId = 1

  // Item 1: Fabric (WAC = 100 EGP/m)
  ctx.sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
       VALUES ('FAB-PIQ', 'قماش بيكيه', 'متر', 'fabric', 1, 0, 10000, 1000000, ?)`
    )
    .run(nowIso)
  // Item 2: Thread/Buttons (WAC = 10 EGP/pc)
  ctx.sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
       VALUES ('TRM-BTN', 'زراير وخيط', 'قطعة', 'trims', 0, 0, 10000, 100000, ?)`
    )
    .run(nowIso)

  const op1 = saveSewingOperation(ctx.sqlite, userId, 'admin', {
    code: 'OP-CUT',
    name: 'قص',
    samMinutes: 2,
    skillLevel: 'skilled', // 2 * 1.8 = 3.60 EGP
    pieceRate: 4
  })
  const op2 = saveSewingOperation(ctx.sqlite, userId, 'admin', {
    code: 'OP-SEW',
    name: 'خياطة',
    samMinutes: 5,
    skillLevel: 'master', // 5 * 2.5 = 12.50 EGP
    pieceRate: 11
  })
  // Total SAM labor/pc = 3.60 + 12.50 = 16.10 EGP; Total pieceRate/pc = 4 + 11 = 15.00 EGP

  const style = saveStyle(ctx.sqlite, userId, 'admin', {
    code: 'STY-POLO',
    name: 'تيشيرت بولو',
    sizes: ['S', 'XL'],
    colors: ['أبيض', 'أسود'],
    versionNo: 'v1',
    notes: '',
    attachments: [],
    bomLines: [
      {
        groupName: 'body',
        itemId: 1,
        qtyPerPiece: 1.2,
        sizeVariations: { XL: 1.6 },
        wastePct: 10,
        sourceDefault: 'own'
      },
      {
        groupName: 'trims',
        itemId: 2,
        qtyPerPiece: 1,
        sizeVariations: {},
        wastePct: 0,
        sourceDefault: 'own'
      }
    ],
    routingOperationIds: [op1.id, op2.id]
  })

  return {
    sqlite: ctx.sqlite,
    userId,
    customerId,
    fabricId: 1,
    trimsId: 2,
    styleId: style.id,
    versionId: style.versions[0]!.id
  }
}

describe('SEW-1 Golden Tests', () => {
  it('1. computes additive vs gross_yield waste methods accurately', () => {
    // 100 with 10% additive = 110; gross_yield = 100 / 0.9 = 111.111...
    expect(applyWasteMethod(new Decimal(100), 10, 'additive').toNumber()).toBeCloseTo(110, 4)
    expect(applyWasteMethod(new Decimal(100), 10, 'gross_yield').toNumber()).toBeCloseTo(111.1111, 3)
  })

  it('2. calculates own mode costing with size variations, SAM labor, overhead, VAT, profit & margin', () => {
    const { sqlite, customerId, styleId, versionId } = setupSewingDb()
    // 50 S (1.2m) + 50 XL (1.6m) = 60 + 80 = 140m net; +10% additive = 154m * 100 = 15,400 EGP
    // Trims: 100 * 1 * 10 = 1,000 EGP -> Material = 16,400 EGP
    // SAM Labor: 100 * 16.10 = 1,610 EGP
    // Overhead (per_piece = 8): 100 * 8 = 800 EGP
    // Total Estimated Cost = 16,400 + 1,610 + 800 = 18,810 EGP
    // Selling = 100 * 250 = 25,000 EGP; VAT (14%) = 3,500 EGP; Profit = 6,190 EGP
    const res = previewMatrixSewingOrder(sqlite, 'admin', {
      customerId,
      styleId,
      styleVersionId: versionId,
      mode: 'own',
      startDate: '2026-11-01',
      dueDate: '2026-11-10',
      notes: '',
      matrix: [
        { size: 'S', color: 'أبيض', qty: 50 },
        { size: 'XL', color: 'أسود', qty: 50 }
      ],
      sourceOverrides: {},
      serviceFeePerPiece: 0,
      chargeOwnTrims: true,
      sellingPricePerPiece: 250,
      initialStatus: 'draft'
    })

    expect(res.totalQty).toBe(100)
    expect(res.materialCostInt).toBe(toMoneyInt(16400))
    expect(res.laborCostInt).toBe(toMoneyInt(1610))
    expect(res.overheadCostInt).toBe(toMoneyInt(800))
    expect(res.estimatedCostInt).toBe(toMoneyInt(18810))
    expect(res.sellingPriceInt).toBe(toMoneyInt(25000))
    expect(res.vatAmountInt).toBe(toMoneyInt(3500))
    expect(res.profitInt).toBe(toMoneyInt(6190))
  })

  it('3. calculates gross_yield waste method when setting is gross_yield', () => {
    const { sqlite, customerId, styleId, versionId } = setupSewingDb()
    sqlite
      .prepare(`UPDATE app_settings SET value = 'gross_yield' WHERE key = 'sewing_waste_method'`)
      .run()
    // 100 S * 1.2m = 120m net / 0.9 = 133.333m * 100 = 13,333.33 EGP + 1,000 trims = 14,333.33 EGP
    const res = previewMatrixSewingOrder(sqlite, 'admin', {
      customerId,
      styleId,
      styleVersionId: versionId,
      mode: 'own',
      startDate: '2026-11-01',
      dueDate: '2026-11-10',
      notes: '',
      matrix: [{ size: 'S', color: 'أبيض', qty: 100 }],
      sourceOverrides: {},
      serviceFeePerPiece: 0,
      chargeOwnTrims: true,
      sellingPricePerPiece: 200,
      initialStatus: 'draft'
    })
    expect(res.materialCostInt).toBe(143333333)
  })

  it('4. calculates piece_rate labor & pct_of_labor overhead when configured in settings', () => {
    const { sqlite, customerId, styleId, versionId } = setupSewingDb()
    sqlite.prepare(`UPDATE app_settings SET value = 'piece_rate' WHERE key = 'sewing_labor_method'`).run()
    sqlite.prepare(`UPDATE app_settings SET value = 'pct_of_labor' WHERE key = 'sewing_overhead_method'`).run()
    sqlite.prepare(`UPDATE app_settings SET value = '20' WHERE key = 'sewing_overhead_value'`).run()

    // 100 pcs * (4 + 11 = 15) = 1,500 EGP labor; 20% overhead = 300 EGP
    const res = previewMatrixSewingOrder(sqlite, 'admin', {
      customerId,
      styleId,
      styleVersionId: versionId,
      mode: 'own',
      startDate: '2026-11-01',
      dueDate: '2026-11-10',
      notes: '',
      matrix: [{ size: 'S', color: 'أبيض', qty: 100 }],
      sourceOverrides: {},
      serviceFeePerPiece: 0,
      chargeOwnTrims: true,
      sellingPricePerPiece: 200,
      initialStatus: 'draft'
    })
    expect(res.laborCostInt).toBe(toMoneyInt(1500))
    expect(res.overheadCostInt).toBe(toMoneyInt(300))
  })

  it('5. CMT mode excludes customer fabric from cost and charges service fee + own trims', () => {
    const { sqlite, customerId, styleId, versionId } = setupSewingDb()
    // Fabric is customer (0 cost), Trims is own (100 * 10 = 1,000 EGP)
    // Labor = 1,610, Overhead = 800 -> Cost = 3,410 EGP
    // Revenue = 100 * 40 serviceFee + 1,000 own trims = 5,000 EGP -> Profit = 1,590 EGP
    const res = previewMatrixSewingOrder(sqlite, 'admin', {
      customerId,
      styleId,
      styleVersionId: versionId,
      mode: 'cmt',
      startDate: '2026-11-01',
      dueDate: '2026-11-10',
      notes: '',
      matrix: [{ size: 'S', color: 'أبيض', qty: 100 }],
      sourceOverrides: {},
      serviceFeePerPiece: 40,
      chargeOwnTrims: true,
      sellingPricePerPiece: 0,
      initialStatus: 'draft'
    })
    expect(res.materialCostInt).toBe(toMoneyInt(1000))
    expect(res.estimatedCostInt).toBe(toMoneyInt(3410))
    expect(res.sellingPriceInt).toBe(toMoneyInt(5000))
    expect(res.profitInt).toBe(toMoneyInt(1590))
  })

  it('6. mixed mode allows per-line source override (customer fabric + own trims)', () => {
    const { sqlite, customerId, styleId, versionId, fabricId, trimsId } = setupSewingDb()
    const res = previewMatrixSewingOrder(sqlite, 'admin', {
      customerId,
      styleId,
      styleVersionId: versionId,
      mode: 'mixed',
      startDate: '2026-11-01',
      dueDate: '2026-11-10',
      notes: '',
      matrix: [{ size: 'S', color: 'أبيض', qty: 50 }],
      sourceOverrides: {
        [String(fabricId)]: 'customer',
        [String(trimsId)]: 'own'
      },
      serviceFeePerPiece: 35,
      chargeOwnTrims: false,
      sellingPricePerPiece: 0,
      initialStatus: 'draft'
    })
    expect(res.materialCostInt).toBe(toMoneyInt(500)) // only 50 trims * 10
    expect(res.sellingPriceInt).toBe(toMoneyInt(1750)) // 50 * 35 serviceFee only
  })

  it('7. generates gapless SEW-YYYY-NNNN order numbers', () => {
    const { sqlite } = setupSewingDb()
    expect(nextSewingOrderNumber(sqlite, 2026)).toBe('SEW-2026-0001')
    expect(nextSewingOrderNumber(sqlite, 2026)).toBe('SEW-2026-0002')
    expect(nextSewingOrderNumber(sqlite, 2026)).toBe('SEW-2026-0003')
  })

  it('8. checks shortage against SEWING store split by own vs customer', () => {
    const { sqlite, customerId, styleId, versionId, fabricId, trimsId } = setupSewingDb()
    const res = previewMatrixSewingOrder(sqlite, 'admin', {
      customerId,
      styleId,
      styleVersionId: versionId,
      mode: 'cmt',
      startDate: '2026-11-01',
      dueDate: '2026-11-10',
      notes: '',
      matrix: [{ size: 'S', color: 'أبيض', qty: 10 }],
      sourceOverrides: {},
      serviceFeePerPiece: 40,
      chargeOwnTrims: true,
      sellingPricePerPiece: 0,
      initialStatus: 'draft'
    })
    const fabReq = res.requirements.find((r) => r.itemId === fabricId)
    const trmReq = res.requirements.find((r) => r.itemId === trimsId)
    expect(fabReq?.shortageStatus).toBe('waiting_customer_fabric')
    expect(trmReq?.shortageStatus).toBe('suggest_transfer_or_purchase')
  })

  it('9. orders with no actual data show null actualCostInt ("—" in UI) and freeze snapshot on approval', () => {
    const { sqlite, userId, customerId, styleId, versionId } = setupSewingDb()
    const po = createMatrixSewingOrder(sqlite, userId, 'admin', {
      customerId,
      styleId,
      styleVersionId: versionId,
      mode: 'own',
      startDate: '2026-11-01',
      dueDate: '2026-11-10',
      notes: '',
      matrix: [{ size: 'S', color: 'أبيض', qty: 10 }],
      sourceOverrides: {},
      serviceFeePerPiece: 0,
      chargeOwnTrims: true,
      sellingPricePerPiece: 250,
      initialStatus: 'draft'
    })
    const detailDraft = getSewingOrderFullDetail(sqlite, 'admin', po.id)
    expect(detailDraft.hasActualData).toBe(false)
    expect(detailDraft.actualCostDisplay).toBeNull()
    expect(detailDraft.estimatedSnapshotJson).toBe('')

    transitionSewingOrderStatus(sqlite, userId, 'admin', {
      orderId: po.id,
      nextStatus: 'confirmed',
      reason: ''
    })
    const detailApproved = getSewingOrderFullDetail(sqlite, 'admin', po.id)
    expect(detailApproved.order.status).toBe('confirmed')
    expect(detailApproved.estimatedSnapshotJson).toContain('frozenAt')
  })

  it('10. enforces approval before start (draft -> in_progress blocked)', () => {
    const { sqlite, userId, customerId, styleId, versionId } = setupSewingDb()
    const po = createMatrixSewingOrder(sqlite, userId, 'admin', {
      customerId,
      styleId,
      styleVersionId: versionId,
      mode: 'own',
      startDate: '2026-11-01',
      dueDate: '2026-11-10',
      notes: '',
      matrix: [{ size: 'S', color: 'أبيض', qty: 10 }],
      sourceOverrides: {},
      serviceFeePerPiece: 0,
      chargeOwnTrims: true,
      sellingPricePerPiece: 250,
      initialStatus: 'draft'
    })
    expect(() =>
      transitionSewingOrderStatus(sqlite, userId, 'admin', {
        orderId: po.id,
        nextStatus: 'in_progress',
        reason: ''
      })
    ).toThrow()
  })

  it('11. material issue enforces source isolation, over-BOM reason, and blocks deletion after issue', () => {
    const { sqlite, userId, customerId, styleId, versionId, fabricId } = setupSewingDb()
    // Receive 100m own fabric into SEWING
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'purchase_receipt',
      itemId: fabricId,
      locationCode: 'SEWING',
      ownerType: 'own',
      qty: 100,
      unitCost: 100,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })

    const po = createMatrixSewingOrder(sqlite, userId, 'admin', {
      customerId,
      styleId,
      styleVersionId: versionId,
      mode: 'own',
      startDate: '2026-11-01',
      dueDate: '2026-11-10',
      notes: '',
      matrix: [{ size: 'S', color: 'أبيض', qty: 10 }], // req = 10 * 1.2 * 1.1 = 13.2m
      sourceOverrides: {},
      serviceFeePerPiece: 0,
      chargeOwnTrims: true,
      sellingPricePerPiece: 250,
      initialStatus: 'confirmed'
    })

    // Over-BOM (> 13.2 * 1.05 = 13.86m) without reason throws
    expect(() =>
      issueSewingMaterial(sqlite, userId, 'admin', {
        productionOrderId: po.id,
        itemId: fabricId,
        source: 'own',
        qty: 20,
        reason: ''
      })
    ).toThrow()

    // With reason succeeds & updates actualCostInt
    issueSewingMaterial(sqlite, userId, 'admin', {
      productionOrderId: po.id,
      itemId: fabricId,
      source: 'own',
      qty: 15,
      reason: 'عيب فردة'
    })

    const detail = getSewingOrderFullDetail(sqlite, 'admin', po.id)
    expect(detail.hasActualData).toBe(true)
    expect(detail.actualCostDisplay).toBe(toMoneyInt(1500)) // 15m * 100

    // Delete blocked after material issue
    expect(() => deleteSewingOrder(sqlite, userId, po.id)).toThrow()
  })

  it('12. cancelling order requires reason and returns issued materials to SEWING store', () => {
    const { sqlite, userId, customerId, styleId, versionId, fabricId } = setupSewingDb()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'purchase_receipt',
      itemId: fabricId,
      locationCode: 'SEWING',
      ownerType: 'own',
      qty: 50,
      unitCost: 100,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    const po = createMatrixSewingOrder(sqlite, userId, 'admin', {
      customerId,
      styleId,
      styleVersionId: versionId,
      mode: 'own',
      startDate: '2026-11-01',
      dueDate: '2026-11-10',
      notes: '',
      matrix: [{ size: 'S', color: 'أبيض', qty: 10 }],
      sourceOverrides: {},
      serviceFeePerPiece: 0,
      chargeOwnTrims: true,
      sellingPricePerPiece: 250,
      initialStatus: 'confirmed'
    })
    issueSewingMaterial(sqlite, userId, 'admin', {
      productionOrderId: po.id,
      itemId: fabricId,
      source: 'own',
      qty: 10,
      reason: ''
    })

    expect(() =>
      transitionSewingOrderStatus(sqlite, userId, 'admin', {
        orderId: po.id,
        nextStatus: 'cancelled',
        reason: ''
      })
    ).toThrow()

    const cancelled = transitionSewingOrderStatus(sqlite, userId, 'admin', {
      orderId: po.id,
      nextStatus: 'cancelled',
      reason: 'إلغاء العميل'
    })
    expect(cancelled.status).toBe('cancelled')

    const detail = getSewingOrderFullDetail(sqlite, 'admin', po.id)
    const fabMat = detail.materials.find((m) => m.itemId === fabricId)
    expect(fabMat?.issuedQtyInt).toBe(0)
    expect(fabMat?.availableInSewingInt).toBe(toQtyInt(50))
  })

  it('13. hides cost, profit, margin, VAT, and piece rates from unauthorized roles (operator/storekeeper)', () => {
    const { sqlite, userId, customerId, styleId, versionId } = setupSewingDb()
    const ops = listSewingOperations(sqlite, 'operator')
    expect(ops[0]?.pieceRateInt).toBeNull()

    const previewOp = previewMatrixSewingOrder(sqlite, 'storekeeper', {
      customerId,
      styleId,
      styleVersionId: versionId,
      mode: 'own',
      startDate: '2026-11-01',
      dueDate: '2026-11-10',
      notes: '',
      matrix: [{ size: 'S', color: 'أبيض', qty: 10 }],
      sourceOverrides: {},
      serviceFeePerPiece: 0,
      chargeOwnTrims: true,
      sellingPricePerPiece: 250,
      initialStatus: 'draft'
    })
    expect(previewOp.materialCostInt).toBeNull()
    expect(previewOp.laborCostInt).toBeNull()
    expect(previewOp.estimatedCostInt).toBeNull()
    expect(previewOp.profitInt).toBeNull()
    expect(previewOp.profitMarginPctInt).toBeNull()

    const po = createMatrixSewingOrder(sqlite, userId, 'admin', {
      customerId,
      styleId,
      styleVersionId: versionId,
      mode: 'own',
      startDate: '2026-11-01',
      dueDate: '2026-11-10',
      notes: '',
      matrix: [{ size: 'S', color: 'أبيض', qty: 10 }],
      sourceOverrides: {},
      serviceFeePerPiece: 0,
      chargeOwnTrims: true,
      sellingPricePerPiece: 250,
      initialStatus: 'draft'
    })
    const detailOp = getSewingOrderFullDetail(sqlite, 'operator', po.id)
    expect(detailOp.order.estimatedCostInt).toBeNull()
    expect(detailOp.order.profitInt).toBeNull()
    expect(detailOp.estimatedSnapshotJson).toBe('')
  })
})
