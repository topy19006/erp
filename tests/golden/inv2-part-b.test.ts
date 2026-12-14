import { describe, expect, it } from 'vitest'
import { mkdtempSync, statSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { createAndInspectReceipt, postReceipt, saveItemMaster } from '@main/modules/inventory/inv2'
import {
  approveCountSession,
  createCountSession,
  getCountSession,
  recordCountEntry,
  resolveScanBarcode,
  saveInvBin,
  transferBetweenBins
} from '@main/modules/inventory/inv2PartB'
import {
  getInv2ReportData,
  getInvDashboardWidgets,
  getStockCard
} from '@main/modules/inventory/inv2Reports'
import { exportBarcodeLabelsPdf, exportStockCardFile } from '@main/services/inv2PrintExport'

function setupInv2PartBDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  const u = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('admin_inv2b', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const userId = Number(u.lastInsertRowid)

  const s = ctx.sqlite
    .prepare(
      `INSERT INTO suppliers (code, name, phone, balance_int, created_at)
       VALUES ('SUP-2B', 'مورد', '01000000055', 0, ?)`
    )
    .run(nowIso)
  const supplierId = Number(s.lastInsertRowid)
  return { ctx, userId, supplierId, nowIso }
}

describe('INV-2 Part B — bins, blind count, stock card, valuation, ABC, dead stock, barcode & roles', () => {
  it('hides system qty in blind count, approves variances with balanced postings, and resolves item/lot/roll/bin scans', async () => {
    const { ctx, userId, supplierId, nowIso } = setupInv2PartBDb()

    const bin = saveInvBin(ctx.sqlite, userId, { locationCode: 'MAIN', binCode: 'A-03-2' })
    const item = saveItemMaster(ctx.sqlite, userId, {
      sku: 'SKU-SCAN',
      name: 'قماش جرد',
      unit: 'متر',
      trackingMode: 'lot'
    })
    transferBetweenBins(ctx.sqlite, userId, { itemId: item.id, fromBinId: bin.id, toBinId: bin.id, qty: 0 })

    // Receive 100m @ 20 EGP = 2000 EGP
    const rec = createAndInspectReceipt(ctx.sqlite, userId, {
      supplierId,
      ownerType: 'own',
      lines: [
        {
          itemId: item.id,
          unitName: 'متر',
          factorToBase: 1,
          receivedQty: 100,
          acceptedQty: 100,
          rejectedQty: 0,
          unitPriceEgp: 20,
          lotNo: 'LOT-SCAN-1'
        }
      ]
    })
    postReceipt(ctx.sqlite, userId, rec.receiptId)

    // Roll for scan test
    const mainId = (ctx.sqlite.prepare(`SELECT id FROM stock_locations WHERE code = 'MAIN'`).get() as { id: number }).id
    ctx.sqlite
      .prepare(
        `INSERT INTO fabric_rolls (roll_no, item_id, location_id, owner_type, initial_qty_int, qty_int, color_lot, status, received_at, created_at)
         VALUES ('ROLL-SCAN-1', ?, ?, 'own', 50000, 50000, 'DL-1', 'in_stock', ?, ?)`
      )
      .run(item.id, mainId, nowIso, nowIso)

    // Scan resolver resolves item, lot, roll, bin
    expect(resolveScanBarcode(ctx.sqlite, 'SKU-SCAN')?.kind).toBe('item')
    expect(resolveScanBarcode(ctx.sqlite, 'LOT-SCAN-1')?.kind).toBe('lot')
    expect(resolveScanBarcode(ctx.sqlite, 'ROLL-SCAN-1')?.kind).toBe('roll')
    expect(resolveScanBarcode(ctx.sqlite, 'A-03-2')?.kind).toBe('bin')

    // Blind count hides system qty while open
    const cs = createCountSession(ctx.sqlite, userId, { locationCode: 'MAIN', isBlind: true })
    const openView = getCountSession(ctx.sqlite, cs.sessionId)
    expect(openView.lines[0]!.systemQtyInt).toBeNull()
    expect(openView.lines[0]!.varianceQtyInt).toBeNull()

    // Enter counted = 95 (-5m variance -> -100 EGP)
    recordCountEntry(ctx.sqlite, cs.sessionId, item.id, 95, 'عجز جرد')

    // Storekeeper cannot approve
    expect(() => approveCountSession(ctx.sqlite, userId, 'storekeeper', cs.sessionId)).toThrow(/للمدير/)
    approveCountSession(ctx.sqlite, userId, 'manager', cs.sessionId)

    // After approval, system qty & variance revealed and session locked
    const approvedView = getCountSession(ctx.sqlite, cs.sessionId)
    expect(approvedView.lines[0]!.systemQtyInt).toBe(100000)
    expect(approvedView.lines[0]!.varianceQtyInt).toBe(-5000)

    // Balanced journal entries check
    const unbalanced = ctx.sqlite
      .prepare(
        `SELECT je.id, SUM(jl.debit_int) AS dr, SUM(jl.credit_int) AS cr
         FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id = je.id
         GROUP BY je.id HAVING dr != cr`
      )
      .all()
    expect(unbalanced).toHaveLength(0)

    // Stock card closing equals item balance (95) & valuation equals ledger 1300 (1900 EGP)
    const card = getStockCard(ctx.sqlite, 'admin', { itemId: item.id })
    expect(card.closingQty).toBe(95)

    const valRep = getInv2ReportData(ctx.sqlite, 'admin', 'valuation_vs_ledger')
    expect(valRep.totalValuationEgp).toBe(1900)
    expect(valRep.ledger1300BalanceEgp).toBe(1900)

    // Role visibility: operator cannot see valuation or stock card unit cost
    expect(getInvDashboardWidgets(ctx.sqlite, 'operator').valuationTotalEgp).toBeNull()
    expect(getStockCard(ctx.sqlite, 'operator', { itemId: item.id }).closingValueEgp).toBeNull()

    // Label PDF & Stock Card Excel at Arabic paths
    const dir = mkdtempSync(join(tmpdir(), 'inv2-lbl-'))
    const lblPdf = join(dir, 'ملصقات-باركود.pdf')
    await exportBarcodeLabelsPdf(
      ctx.sqlite,
      [{ code: 'SKU-SCAN', title: 'قماش جرد' }],
      'a4_grid',
      lblPdf
    )
    expect(statSync(lblPdf).size).toBeGreaterThan(50)

    const cardXlsx = join(dir, 'كارت-صنف.xlsx')
    await exportStockCardFile(ctx.sqlite, 'admin', { itemId: item.id }, 'xlsx', cardXlsx)
    expect(statSync(cardXlsx).size).toBeGreaterThan(100)
  })

  it('computes ABC classification and dead-stock rule accurately', () => {
    const { ctx, userId, supplierId } = setupInv2PartBDb()
    const iA = saveItemMaster(ctx.sqlite, userId, { sku: 'ABC-A', name: 'غالي', unit: 'متر' })
    const iB = saveItemMaster(ctx.sqlite, userId, { sku: 'ABC-B', name: 'متوسط', unit: 'متر' })
    const iC = saveItemMaster(ctx.sqlite, userId, { sku: 'ABC-C', name: 'رخيص', unit: 'متر' })

    // Values: A = 800, B = 150, C = 50 -> Total = 1000 -> A=80% (A), B=95% (B), C=100% (C)
    const rec = createAndInspectReceipt(ctx.sqlite, userId, {
      supplierId,
      ownerType: 'own',
      lines: [
        { itemId: iA.id, unitName: 'متر', factorToBase: 1, receivedQty: 10, acceptedQty: 10, rejectedQty: 0, unitPriceEgp: 80 },
        { itemId: iB.id, unitName: 'متر', factorToBase: 1, receivedQty: 10, acceptedQty: 10, rejectedQty: 0, unitPriceEgp: 15 },
        { itemId: iC.id, unitName: 'متر', factorToBase: 1, receivedQty: 10, acceptedQty: 10, rejectedQty: 0, unitPriceEgp: 5 }
      ]
    })
    postReceipt(ctx.sqlite, userId, rec.receiptId)

    const abc = getInv2ReportData(ctx.sqlite, 'admin', 'abc_by_value')
    expect((abc.rows[0] as Record<string, unknown>).abcClass).toBe('A')
    expect((abc.rows[1] as Record<string, unknown>).abcClass).toBe('B')
    expect((abc.rows[2] as Record<string, unknown>).abcClass).toBe('C')

    // Age movements by 100 days to trigger dead stock (> 90 days)
    const oldDt = new Date(Date.now() - 100 * 86400000).toISOString()
    ctx.sqlite.prepare(`UPDATE stock_movements SET created_at = ?`).run(oldDt)
    const dead = getInv2ReportData(ctx.sqlite, 'admin', 'slow_dead_stock')
    expect(dead.rows).toHaveLength(3)
    expect((dead.rows[0] as Record<string, unknown>).classification).toContain('راكد')
  })
})
