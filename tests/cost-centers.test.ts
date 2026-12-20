import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { postSystemJournalEntry } from '@main/modules/accounting/service'
import {
  archiveCostCenter,
  getCostCenterLines,
  getCostCenterReport,
  listCostCenters,
  saveCostCenter
} from '@main/modules/accounting/costCenters'
import { formatMoney } from '@shared/money'

type Db = ReturnType<typeof openDatabase>['sqlite']

function post(
  sqlite: Db,
  entryDate: string,
  referenceId: string,
  lines: Array<{ accountCode: string; debitInt: number; creditInt: number; department?: string }>
): void {
  postSystemJournalEntry(sqlite, {
    journalType: 'manual',
    entryDate,
    description: referenceId,
    referenceType: 'manual_journal',
    referenceId,
    lines
  })
}

describe('مراكز التكلفة', () => {
  let tempDir: string
  let sqlite: Db

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-cost-centers-'))
    const opened = openDatabase(join(tempDir, 'allam.db'))
    sqlite = opened.sqlite
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
    sqlite.exec(`DELETE FROM journal_lines; DELETE FROM journal_entries; UPDATE accounts SET balance_int = 0;`)
  })

  afterEach(() => {
    sqlite.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('يزرع مراكز الأقسام الافتراضية مرة واحدة', () => {
    const centers = listCostCenters(sqlite)
    const codes = centers.map((center) => center.code)
    expect(codes).toContain('sewing')
    expect(codes).toContain('silk_screen')
    expect(codes).toContain('general')
    // استدعاء تاني ما يكررش البذور
    expect(listCostCenters(sqlite)).toHaveLength(centers.length)
  })

  it('يضيف مركز جديد ويرفض كوداً مكرراً أو غير صالح', () => {
    const created = saveCostCenter(sqlite, 1, 'accountant', { code: 'packing', name: 'التغليف' })
    expect(created.id).toBeGreaterThan(0)
    expect(() => saveCostCenter(sqlite, 1, 'accountant', { code: 'packing', name: 'مكرر' })).toThrow(
      /مستخدم بالفعل/
    )
    expect(() => saveCostCenter(sqlite, 1, 'accountant', { code: 'كود عربي', name: 'خطأ' })).toThrow(
      /كود مركز التكلفة/
    )
  })

  it('يجمع الإيراد والمصروف لكل مركز ويفصل غير المخصص', () => {
    post(sqlite, '2026-02-10', 'CC-SALE', [
      { accountCode: '1200', debitInt: 1000_0000, creditInt: 0, department: 'sewing' },
      { accountCode: '4100', debitInt: 0, creditInt: 1000_0000, department: 'sewing' }
    ])
    post(sqlite, '2026-02-11', 'CC-EXP', [
      { accountCode: '5220', debitInt: 400_0000, creditInt: 0, department: 'sewing' },
      { accountCode: '1100', debitInt: 0, creditInt: 400_0000, department: 'sewing' }
    ])
    post(sqlite, '2026-02-12', 'CC-SILK', [
      { accountCode: '5250', debitInt: 150_0000, creditInt: 0, department: 'silk_screen' },
      { accountCode: '1100', debitInt: 0, creditInt: 150_0000, department: 'silk_screen' }
    ])
    // بند بدون مركز تكلفة
    post(sqlite, '2026-02-13', 'CC-NONE', [
      { accountCode: '5230', debitInt: 90_0000, creditInt: 0 },
      { accountCode: '1100', debitInt: 0, creditInt: 90_0000 }
    ])

    const report = getCostCenterReport(sqlite, '2026-02-01', '2026-02-28')
    const sewing = report.rows.find((row) => row.code === 'sewing')!
    expect(formatMoney(sewing.revenueInt)).toBe('1000.00')
    expect(formatMoney(sewing.expenseInt)).toBe('400.00')
    expect(formatMoney(sewing.netInt)).toBe('600.00')

    const silk = report.rows.find((row) => row.code === 'silk_screen')!
    expect(formatMoney(silk.expenseInt)).toBe('150.00')

    expect(formatMoney(report.unassigned.expenseInt)).toBe('90.00')
    expect(formatMoney(report.totalRevenueInt)).toBe('1000.00')
    expect(formatMoney(report.totalExpenseInt)).toBe('640.00')
    expect(formatMoney(report.totalNetInt)).toBe('360.00')

    const lines = getCostCenterLines(sqlite, 'sewing', '2026-02-01', '2026-02-28')
    expect(lines.length).toBe(4)
  })

  it('يؤرشف المركز المستخدم في قيود بدل حذفه', () => {
    post(sqlite, '2026-02-10', 'CC-ARCH', [
      { accountCode: '5250', debitInt: 50_0000, creditInt: 0, department: 'dtf' },
      { accountCode: '1100', debitInt: 0, creditInt: 50_0000, department: 'dtf' }
    ])
    const dtf = listCostCenters(sqlite).find((center) => center.code === 'dtf')!
    const result = archiveCostCenter(sqlite, 1, 'manager', dtf.id)
    expect(result.archived).toBe(true)
    expect(result.deleted).toBe(false)
    const after = listCostCenters(sqlite).find((center) => center.code === 'dtf')!
    expect(after.isActive).toBe(false)

    // مركز غير مستخدم يتشال نهائيًا
    const created = saveCostCenter(sqlite, 1, 'accountant', { code: 'unused', name: 'غير مستخدم' })
    const deleted = archiveCostCenter(sqlite, 1, 'manager', created.id)
    expect(deleted.deleted).toBe(true)
  })
})
