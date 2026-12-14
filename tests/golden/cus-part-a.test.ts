import { describe, expect, it } from 'vitest'
import { mkdtempSync, statSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import {
  checkPartyCreditLimit,
  exportPartiesToExcel,
  findDuplicateParties,
  listPartyMaster,
  lookupPartyPriceOverride,
  mergeParties,
  normalizeArabicName,
  previewAndImportParties,
  savePartyMaster,
  savePartyPriceOverride,
  savePartySpec
} from '@main/modules/customers/master'

function setupCusPartADb() {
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
       VALUES ('admin_cus', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const userId = Number(u.lastInsertRowid)
  return { ctx, userId, nowIso }
}

describe('CUS Part A — party master, migration, credit, duplicates, merge & import', () => {
  it('migrates legacy customers/suppliers keeping IDs & balances and generates gapless CUS/SUP codes', () => {
    const { ctx, userId, nowIso } = setupCusPartADb()

    // Insert legacy customer & supplier directly, then re-run ensureSchemaAndIndexes (idempotent migration)
    const cRes = ctx.sqlite
      .prepare(
        `INSERT INTO customers (code, name, phone, balance_int, created_at)
         VALUES ('OLD-C1', 'شركة النيل للمنسوجات', '01011112222', 2500000, ?)`
      )
      .run(nowIso)
    const sRes = ctx.sqlite
      .prepare(
        `INSERT INTO suppliers (code, name, phone, balance_int, created_at)
         VALUES ('OLD-S1', 'مورد خيوط الدلتا', '01033334444', 1200000, ?)`
      )
      .run(nowIso)
    ensureSchemaAndIndexes(ctx.sqlite)

    const list = listPartyMaster(ctx.sqlite, 'admin')
    const migratedCust = list.find((p) => p.legacyCustomerId === Number(cRes.lastInsertRowid))
    const migratedSup = list.find((p) => p.legacySupplierId === Number(sRes.lastInsertRowid))
    expect(migratedCust).toBeTruthy()
    expect(migratedCust!.balanceInt).toBe(2500000)
    expect(migratedSup).toBeTruthy()
    expect(migratedSup!.balanceInt).toBe(1200000)

    const p1 = savePartyMaster(ctx.sqlite, userId, {
      partyRole: 'customer',
      partyType: 'company',
      name: 'عميل أول'
    })
    const p2 = savePartyMaster(ctx.sqlite, userId, {
      partyRole: 'customer',
      partyType: 'individual',
      name: 'عميل ثاني'
    })
    const codes = listPartyMaster(ctx.sqlite, 'admin')
      .filter((x) => x.id === p1.id || x.id === p2.id)
      .map((x) => String(x.code))
    expect(codes).toContain('CUS-0001')
    expect(codes).toContain('CUS-0002')
  })

  it('normalizes Arabic names, detects duplicates, and merges parties re-linking documents with audit', () => {
    const { ctx, userId, nowIso } = setupCusPartADb()

    expect(normalizeArabicName('أحمد مُحَمَّد القاهره')).toBe(
      normalizeArabicName('احمد محمد القاهرة')
    )

    const p1 = savePartyMaster(ctx.sqlite, userId, {
      partyRole: 'customer',
      partyType: 'company',
      name: 'أحمد إبراهيم للتجارة',
      phone: '01200001111',
      taxRegNo: 'TX-999',
      openingBalanceEgp: 500,
      openingBalanceType: 'debit'
    })

    // Opening balance posted as balanced journal entry
    const unbalanced = ctx.sqlite
      .prepare(
        `SELECT je.id, SUM(jl.debit_int) AS dr, SUM(jl.credit_int) AS cr
         FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id = je.id
         GROUP BY je.id HAVING dr != cr`
      )
      .all()
    expect(unbalanced).toHaveLength(0)

    // Duplicate detection on normalized Arabic name & phone
    const dupsName = findDuplicateParties(ctx.sqlite, { name: 'احمد ابراهيم للتجاره' })
    expect(dupsName.some((d) => d.id === p1.id && d.reason === 'similar_name')).toBe(true)

    const dupsPhone = findDuplicateParties(ctx.sqlite, { name: 'اسم مختلف', phone: '01200001111' })
    expect(dupsPhone.some((d) => d.id === p1.id && d.reason === 'phone')).toBe(true)

    // Create second party and link a production order + spec
    const p2 = savePartyMaster(ctx.sqlite, userId, {
      partyRole: 'customer',
      partyType: 'company',
      name: 'شركة أخرى',
      openingBalanceEgp: 200,
      openingBalanceType: 'debit'
    })
    const p2Row = ctx.sqlite
      .prepare(`SELECT legacy_customer_id AS custId FROM parties WHERE id = ?`)
      .get(p2.id) as { custId: number }
    const p1Row = ctx.sqlite
      .prepare(`SELECT legacy_customer_id AS custId FROM parties WHERE id = ?`)
      .get(p1.id) as { custId: number }

    ctx.sqlite
      .prepare(
        `INSERT INTO production_orders (order_number, customer_id, department, status, start_date, due_date, qty, estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES ('SEW-2026-9001', ?, 'sewing', 'draft', '2026-12-01', '2026-12-10', 10, 0, 0, 0, 0, 0, ?)`
      )
      .run(p2Row.custId, nowIso)
    savePartySpec(ctx.sqlite, userId, {
      partyId: p2.id,
      department: 'sewing',
      specKey: 'packing',
      specValue: 'أكياس فردية'
    })

    // Different role blocks merge without confirmation
    const sup = savePartyMaster(ctx.sqlite, userId, {
      partyRole: 'supplier',
      partyType: 'company',
      name: 'مورد'
    })
    expect(() => mergeParties(ctx.sqlite, userId, { sourcePartyId: sup.id, targetPartyId: p1.id })).toThrow(
      /تأكيد صريح/
    )

    mergeParties(ctx.sqlite, userId, { sourcePartyId: p2.id, targetPartyId: p1.id })

    const relinkedOrder = ctx.sqlite
      .prepare(`SELECT customer_id AS custId FROM production_orders WHERE order_number = 'SEW-2026-9001'`)
      .get() as { custId: number }
    expect(relinkedOrder.custId).toBe(p1Row.custId)

    const mergedBal = listPartyMaster(ctx.sqlite, 'admin').find((x) => x.id === p1.id)!
    expect(mergedBal.balanceInt).toBe(7000000) // 500 + 200 EGP
  })

  it('enforces credit_check_mode (warn/override/block), blocked status, role-based hiding, and import error report', async () => {
    const { ctx, userId } = setupCusPartADb()

    const p = savePartyMaster(ctx.sqlite, userId, {
      partyRole: 'customer',
      partyType: 'company',
      name: 'عميل ائتمان',
      creditLimitEgp: 1000,
      openingBalanceEgp: 900,
      openingBalanceType: 'debit'
    })

    // Default warn mode allows with warning
    const warnRes = checkPartyCreditLimit(ctx.sqlite, userId, 'operator', p.id, 3000000)
    expect(warnRes.allowed).toBe(true)
    expect(warnRes.mode).toBe('warn')

    // Override mode blocks operator, allows manager with written reason
    ctx.sqlite.prepare(`UPDATE app_settings SET value = 'override' WHERE key = 'credit_check_mode'`).run()
    const opFail = checkPartyCreditLimit(ctx.sqlite, userId, 'operator', p.id, 3000000, 'سبب')
    expect(opFail.allowed).toBe(false)
    const mgrOk = checkPartyCreditLimit(ctx.sqlite, userId, 'manager', p.id, 3000000, 'موافقة مدير')
    expect(mgrOk.allowed).toBe(true)

    // Block mode blocks
    ctx.sqlite.prepare(`UPDATE app_settings SET value = 'block' WHERE key = 'credit_check_mode'`).run()
    expect(checkPartyCreditLimit(ctx.sqlite, userId, 'admin', p.id, 3000000).allowed).toBe(false)

    // Blocked status always blocks
    savePartyMaster(ctx.sqlite, userId, {
      id: p.id,
      partyRole: 'customer',
      partyType: 'company',
      name: 'عميل ائتمان',
      status: 'blocked'
    })
    expect(checkPartyCreditLimit(ctx.sqlite, userId, 'admin', p.id, 0).mode).toBe('blocked')

    // Role-based hiding of credit/balance/price override
    savePartyPriceOverride(ctx.sqlite, userId, {
      partyId: p.id,
      department: 'lc',
      serviceOrItemCode: 'LASER-MIN',
      overrideMode: 'fixed',
      value: 5
    })
    expect(
      lookupPartyPriceOverride(ctx.sqlite, 'operator', {
        partyId: p.id,
        department: 'lc',
        serviceOrItemCode: 'LASER-MIN'
      })
    ).toBeNull()
    expect(
      lookupPartyPriceOverride(ctx.sqlite, 'admin', {
        partyId: p.id,
        department: 'lc',
        serviceOrItemCode: 'LASER-MIN'
      })?.valueInt
    ).toBe(50000)

    const opList = listPartyMaster(ctx.sqlite, 'operator')
    expect(opList[0]!.creditLimitInt).toBeNull()
    expect(opList[0]!.balanceInt).toBeNull()

    // Import preview & commit with error report
    const imp = previewAndImportParties(
      ctx.sqlite,
      userId,
      [
        { name: '' },
        { name: 'عميل ائتمان' }, // duplicate
        { name: 'عميل مستورد جديد', phone: '01555556666' }
      ],
      true
    )
    expect(imp.errors).toHaveLength(2)
    expect(imp.importedCount).toBe(1)

    const dir = mkdtempSync(join(tmpdir(), 'cus-xlsx-'))
    const xlsxPath = join(dir, 'parties.xlsx')
    await exportPartiesToExcel(ctx.sqlite, 'admin', xlsxPath)
    expect(statSync(xlsxPath).size).toBeGreaterThan(100)
  })
})
