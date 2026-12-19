import type Database from 'better-sqlite3'

/**
 * كود الحساب بيتقرأ من جدول الربط account_mapping بدل ما يكون مثبت نصًا في الوحدات.
 * ده بيسمح بتغيير دليل الحسابات من الإعدادات من غير تعديل كود أي وحدة.
 */
export function getMappedAccountCode(sqlite: Database.Database, mappingKey: string): string {
  const row = sqlite
    .prepare(`SELECT account_code AS code FROM account_mapping WHERE mapping_key = ?`)
    .get(mappingKey) as { code: string } | undefined
  if (!row) throw new Error(`ربط الحساب غير موجود في account_mapping: ${mappingKey}`)
  return row.code
}

export function listAccountMapping(sqlite: Database.Database) {
  return sqlite
    .prepare(
      `SELECT id, mapping_key AS mappingKey, account_code AS accountCode, description
       FROM account_mapping ORDER BY id ASC`
    )
    .all()
}
