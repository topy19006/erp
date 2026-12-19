import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import {
  createAndIssueInvoice,
  postSystemJournalEntry,
  listJournalEntries
} from '@main/modules/accounting/service'
import { createCreditNote, listCreditNotes } from '@main/modules/accounting/creditNotes'
import { nextDocumentNumber } from '@main/modules/accounting/documents'

type Db = ReturnType<typeof openDatabase>['sqlite']

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

function firstCustomerId(sqlite: Db): number {
  const row = sqlite.prepare(`SELECT id FROM customers WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1`).get() as
    | { id: number }
    | undefined
  if (row) return row.id
  const info = sqlite
    .prepare(`INSERT INTO customers (code, name, phone, balance_int, created_at) VALUES (?, ?, ?, 0, ?)`)
    .run('T-CUST', 'عميل اختبار', '01000000000', new Date().toISOString())
  return Number(info.lastInsertRowid)
}

describe('ترقيم القيود الموحّد وقفل الفترات والسنة المالية', () => {
  let tempDir: string
  let sqlite: Db

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-journal-'))
    const opened = openDatabase(join(tempDir, 'allam.db'))
    sqlite = opened.sqlite
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
  })

  afterEach(() => {
    sqlite.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('يولّد أرقام قيود متسلسلة بصيغة JE-YYYY-NNNN داخل السنة المالية', () => {
    const year = Number(today().slice(0, 4))
    // البذرة بتولّد قيود مخزون بأرقام JE-YYYY-NNNN، فالتسلسل بيكمل بعدها
    const startSeq = (
      sqlite
        .prepare(
          `SELECT COALESCE(MAX(CAST(substr(entry_number, 9) AS INTEGER)), 0) AS mx
           FROM journal_entries WHERE entry_number LIKE ?`
        )
        .get(`JE-${year}-%`) as { mx: number }
    ).mx
    const expected = (offset: number): string => `JE-${year}-${String(startSeq + offset).padStart(4, '0')}`
    const first = postSystemJournalEntry(sqlite, {
      entryDate: today(),
      description: 'قيد اختبار أول',
      referenceType: 'test',
      referenceId: '1',
      lines: [
        { accountCode: '1100', debitInt: 1000, creditInt: 0 },
        { accountCode: '4100', debitInt: 0, creditInt: 1000 }
      ]
    })
    const second = postSystemJournalEntry(sqlite, {
      entryDate: today(),
      description: 'قيد اختبار ثانٍ',
      referenceType: 'test',
      referenceId: '2',
      lines: [
        { accountCode: '1100', debitInt: 500, creditInt: 0 },
        { accountCode: '4100', debitInt: 0, creditInt: 500 }
      ]
    })
    expect(first.entryNumber).toBe(expected(1))
    expect(second.entryNumber).toBe(expected(2))
    expect(second.entryId).toBeGreaterThan(first.entryId)
    const numbers = listJournalEntries(sqlite).map((entry) => entry.entryNumber)
    expect(numbers).toContain(expected(1))
    expect(numbers).toContain(expected(2))
  })

  it('يرفض الترحيل في فترة مالية مقفولة', () => {
    const day = today()
    sqlite
      .prepare(`UPDATE acc_fiscal_periods SET status = 'locked' WHERE start_date <= ? AND end_date >= ?`)
      .run(day, day)
    expect(() =>
      postSystemJournalEntry(sqlite, {
        entryDate: day,
        description: 'قيد في فترة مقفولة',
        referenceType: 'test',
        referenceId: '3',
        lines: [
          { accountCode: '1100', debitInt: 100, creditInt: 0 },
          { accountCode: '4100', debitInt: 0, creditInt: 100 }
        ]
      })
    ).toThrow(/مغلقة أو مقفولة/)
  })

  it('يشتق السنة المالية من تاريخ القيد بدل سنة مثبتة', () => {
    const result = postSystemJournalEntry(sqlite, {
      entryDate: '2027-03-15',
      description: 'قيد سنة 2027',
      referenceType: 'test',
      referenceId: '4',
      lines: [
        { accountCode: '1100', debitInt: 250, creditInt: 0 },
        { accountCode: '4100', debitInt: 0, creditInt: 250 }
      ]
    })
    expect(result.entryNumber).toBe('JE-2027-0001')
    const row = sqlite
      .prepare(`SELECT fiscal_year AS fiscalYear FROM journal_entries WHERE id = ?`)
      .get(result.entryId) as { fiscalYear: number }
    expect(row.fiscalYear).toBe(2027)
  })
})

describe('ترقيم الفواتير المركزي والإشعار الدائن المستقل', () => {
  let tempDir: string
  let sqlite: Db

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-docs-'))
    const opened = openDatabase(join(tempDir, 'allam.db'))
    sqlite = opened.sqlite
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
  })

  afterEach(() => {
    sqlite.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('يولّد أرقام فواتير متسلسلة INV-YYYY-NNNN ويرفض التكرار', () => {
    const year = Number(today().slice(0, 4))
    const customerId = firstCustomerId(sqlite)
    const first = createAndIssueInvoice(sqlite, 1, {
      customerId,
      totalAmount: 1000,
      vatRate: 14,
      dueDate: today()
    })
    const second = createAndIssueInvoice(sqlite, 1, {
      customerId,
      totalAmount: 2000,
      vatRate: 14,
      dueDate: today()
    })
    // البذرة فيها فواتير بأرقام INV-YYYY-NNNN، فالتسلسل بيكمل بعدها
    expect(first.invoiceNumber).toMatch(new RegExp(`^INV-${year}-\\d{4}$`))
    const seqOf = (value: string): number => Number(value.split('-')[2])
    expect(seqOf(second.invoiceNumber)).toBe(seqOf(first.invoiceNumber) + 1)
    expect(() =>
      createAndIssueInvoice(sqlite, 1, {
        invoiceNumber: first.invoiceNumber,
        customerId,
        totalAmount: 300,
        dueDate: today()
      })
    ).toThrow(/مستخدم بالفعل/)
  })

  it('ينشئ إشعار دائن مستقل بترقيم CN-YYYY-NNNN وقيد عكسي متوازن', () => {
    const year = Number(today().slice(0, 4))
    const customerId = firstCustomerId(sqlite)
    const invoice = createAndIssueInvoice(sqlite, 1, {
      customerId,
      totalAmount: 1000,
      vatRate: 14,
      dueDate: today()
    })
    const balanceBefore = (
      sqlite.prepare(`SELECT balance_int AS balanceInt FROM customers WHERE id = ?`).get(customerId) as {
        balanceInt: number
      }
    ).balanceInt

    const note = createCreditNote(sqlite, 1, {
      invoiceId: invoice.id,
      issueDate: today(),
      reason: 'مرتجع كامل'
    })
    expect(note.noteNumber).toMatch(new RegExp(`^CN-${year}-\\d{4}$`))
    expect(note.totalInt).toBe(invoice.totalAmountInt)
    expect(note.journalEntryId).toBeGreaterThan(0)
    expect(listCreditNotes(sqlite)).toHaveLength(1)

    const balanceAfter = (
      sqlite.prepare(`SELECT balance_int AS balanceInt FROM customers WHERE id = ?`).get(customerId) as {
        balanceInt: number
      }
    ).balanceInt
    expect(balanceAfter).toBe(balanceBefore - note.totalInt)

    const entry = sqlite
      .prepare(`SELECT entry_number AS entryNumber, fiscal_year AS fiscalYear FROM journal_entries WHERE id = ?`)
      .get(note.journalEntryId) as { entryNumber: string; fiscalYear: number }
    expect(entry.entryNumber).toMatch(/^JE-\d{4}-\d{4}$/)
    expect(entry.fiscalYear).toBe(year)

    const totals = sqlite
      .prepare(
        `SELECT COALESCE(SUM(debit_int),0) AS debitInt, COALESCE(SUM(credit_int),0) AS creditInt
         FROM journal_lines WHERE journal_entry_id = ?`
      )
      .get(note.journalEntryId) as { debitInt: number; creditInt: number }
    expect(totals.debitInt).toBe(totals.creditInt)
    expect(totals.debitInt).toBe(note.totalInt)

    expect(() =>
      createCreditNote(sqlite, 1, { invoiceId: invoice.id, issueDate: today(), reason: 'مرتجع تاني' })
    ).toThrow(/بالفعل/)
  })

  it('يحفظ تسلسل المستندات لكل سنة على حدة', () => {
    const a = nextDocumentNumber(sqlite, 'invoice', '2027-01-05')
    const b = nextDocumentNumber(sqlite, 'invoice', '2027-02-05')
    const c = nextDocumentNumber(sqlite, 'invoice', '2028-01-05')
    expect(a).toBe('INV-2027-0001')
    expect(b).toBe('INV-2027-0002')
    expect(c).toBe('INV-2028-0001')
  })
})
