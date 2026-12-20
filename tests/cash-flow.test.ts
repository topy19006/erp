import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { postSystemJournalEntry } from '@main/modules/accounting/service'
import { cashAccountCodes, classifyCashFlowSection, getCashFlowStatement } from '@main/modules/accounting/cashFlow'
import { formatMoney } from '@shared/money'

type Db = ReturnType<typeof openDatabase>['sqlite']

function post(
  sqlite: Db,
  entryDate: string,
  referenceId: string,
  lines: Array<{ accountCode: string; debitInt: number; creditInt: number }>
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

describe('قائمة التدفقات النقدية', () => {
  let tempDir: string
  let sqlite: Db

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-cash-flow-'))
    const opened = openDatabase(join(tempDir, 'allam.db'))
    sqlite = opened.sqlite
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
    // بيانات البذرة فيها قيود افتتاحية؛ الاختبارات بتحسب من الصفر فبنفضّي الدفاتر
    sqlite.exec(`DELETE FROM journal_lines; DELETE FROM journal_entries; UPDATE accounts SET balance_int = 0;`)
  })

  afterEach(() => {
    sqlite.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('يصنّف الأقسام حسب طبيعة الحساب المقابل', () => {
    expect(classifyCashFlowSection('revenue', '4100')).toBe('operating')
    expect(classifyCashFlowSection('liability', '2100')).toBe('operating')
    expect(classifyCashFlowSection('asset', '1500')).toBe('investing')
    expect(classifyCashFlowSection('expense', '5270')).toBe('investing')
    expect(classifyCashFlowSection('equity', '3100')).toBe('financing')
    expect(classifyCashFlowSection('asset', '1200')).toBe('operating')
    // القروض قصيرة وطويلة الأجل تمويلية (IAS 7)، والموردين والضريبة تشغيلية
    expect(classifyCashFlowSection('liability', '2510')).toBe('financing')
    expect(classifyCashFlowSection('liability', '2600')).toBe('financing')
    expect(classifyCashFlowSection('liability', '2100')).toBe('operating')
    expect(classifyCashFlowSection('liability', '2300')).toBe('operating')
  })

  it('يجمع الحسابات النقدية من الخزائن والبنوك', () => {
    const codes = cashAccountCodes(sqlite)
    expect(codes).toContain('1100')
    expect(codes).toContain('1110')
  })

  it('يفصل التشغيلي والاستثماري والتمويلي ويطابق رصيد آخر المدة', () => {
    // رأس مال نقدي قبل الفترة: 1000
    post(sqlite, '2026-01-05', 'CAP-1', [
      { accountCode: '1100', debitInt: 1000_0000, creditInt: 0 },
      { accountCode: '3100', debitInt: 0, creditInt: 1000_0000 }
    ])
    // مبيعات نقدية داخل الفترة: 500
    post(sqlite, '2026-02-10', 'SALE-1', [
      { accountCode: '1100', debitInt: 500_0000, creditInt: 0 },
      { accountCode: '4100', debitInt: 0, creditInt: 500_0000 }
    ])
    // شراء أصل ثابت نقدي: 300
    post(sqlite, '2026-02-15', 'ASSET-1', [
      { accountCode: '1500', debitInt: 300_0000, creditInt: 0 },
      { accountCode: '1100', debitInt: 0, creditInt: 300_0000 }
    ])

    const statement = getCashFlowStatement(sqlite, '2026-02-01', '2026-02-28')
    expect(formatMoney(statement.openingCashInt)).toBe('1000.00')
    expect(formatMoney(statement.totalOperatingInt)).toBe('500.00')
    expect(formatMoney(statement.totalInvestingInt)).toBe('-300.00')
    expect(formatMoney(statement.totalFinancingInt)).toBe('0.00')
    expect(formatMoney(statement.netChangeInt)).toBe('200.00')
    expect(formatMoney(statement.closingCashInt)).toBe('1200.00')
    expect(statement.checkDifferenceInt).toBe(0)

    expect(statement.operating.find((item) => item.accountCode === '4100')?.amountInt).toBe(
      500_0000
    )
    expect(statement.investing.find((item) => item.accountCode === '1500')?.amountInt).toBe(
      -300_0000
    )
  })

  it('يوزّع القيد المختلط نسبيًا فمجموع الأقسام يساوي حركة النقد', () => {
    // شراء أصل 600: 400 نقدي + 200 على الحساب (قيد مختلط)
    post(sqlite, '2026-03-02', 'MIX-1', [
      { accountCode: '1500', debitInt: 600_0000, creditInt: 0 },
      { accountCode: '1100', debitInt: 0, creditInt: 400_0000 },
      { accountCode: '2100', debitInt: 0, creditInt: 200_0000 }
    ])
    const statement = getCashFlowStatement(sqlite, '2026-03-01', '2026-03-31')
    expect(statement.totalOperatingInt + statement.totalInvestingInt + statement.totalFinancingInt).toBe(
      statement.netChangeInt
    )
    expect(formatMoney(statement.netChangeInt)).toBe('-400.00')
    expect(statement.checkDifferenceInt).toBe(0)
  })

  it('قيد من غير حساب نقدي ما يظهرش في القائمة', () => {
    post(sqlite, '2026-04-01', 'NOCASH-1', [
      { accountCode: '1200', debitInt: 250_0000, creditInt: 0 },
      { accountCode: '4100', debitInt: 0, creditInt: 250_0000 }
    ])
    const statement = getCashFlowStatement(sqlite, '2026-04-01', '2026-04-30')
    expect(statement.netChangeInt).toBe(0)
    expect(statement.operating).toHaveLength(0)
    expect(statement.investing).toHaveLength(0)
    expect(statement.financing).toHaveLength(0)
  })
})
