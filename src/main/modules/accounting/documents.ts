import type Database from 'better-sqlite3'

/** أنواع المستندات اللي ليها ترقيم متسلسل مركزي. */
export type DocumentType = 'invoice' | 'credit_note'

const DOC_PREFIX: Record<DocumentType, string> = {
  invoice: 'INV',
  credit_note: 'CN'
}

export function ensureDocSequences(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS doc_sequences (
      doc_type TEXT NOT NULL,
      year INTEGER NOT NULL,
      last_seq INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (doc_type, year)
    );
  `)
}

function maxExistingSeq(sqlite: Database.Database, docType: DocumentType, prefix: string): number {
  if (docType === 'invoice') {
    const row = sqlite
      .prepare(
        `SELECT COALESCE(MAX(CAST(substr(invoice_number, ?) AS INTEGER)), 0) AS mx
         FROM invoices WHERE invoice_number LIKE ?`
      )
      .get(prefix.length + 1, `${prefix}%`) as { mx: number }
    return row.mx
  }
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(note_number, ?) AS INTEGER)), 0) AS mx
       FROM credit_notes WHERE note_number LIKE ?`
    )
    .get(prefix.length + 1, `${prefix}%`) as { mx: number }
  return row.mx
}

/**
 * مولّد أرقام المستندات المركزي: INV-YYYY-NNNN للفواتير و CN-YYYY-NNNN لإشعارات الدائن.
 * التسلسل لكل نوع مستند داخل السنة، ومحمي من التكرار حتى لو فيه أرقام قديمة بنفس الصيغة.
 */
export function nextDocumentNumber(
  sqlite: Database.Database,
  docType: DocumentType,
  dateStr?: string
): string {
  const date = (dateStr ?? new Date().toISOString()).slice(0, 10)
  const year = Number(date.slice(0, 4))
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new Error('تاريخ المستند غير صحيح')
  }
  const prefix = `${DOC_PREFIX[docType]}-${year}-`
  ensureDocSequences(sqlite)
  const next = sqlite.transaction(() => {
    const row = sqlite
      .prepare(`SELECT last_seq AS lastSeq FROM doc_sequences WHERE doc_type = ? AND year = ?`)
      .get(docType, year) as { lastSeq: number } | undefined
    const seq = Math.max(row?.lastSeq ?? 0, maxExistingSeq(sqlite, docType, prefix)) + 1
    sqlite
      .prepare(
        `INSERT INTO doc_sequences (doc_type, year, last_seq) VALUES (?, ?, ?)
         ON CONFLICT(doc_type, year) DO UPDATE SET last_seq = excluded.last_seq`
      )
      .run(docType, year, seq)
    return seq
  })()
  return `${prefix}${String(next).padStart(4, '0')}`
}
