import { createRequire } from 'node:module'
import type { D1Database, D1Result, D1Statement } from '../../cloud/src/db'

// Vite مش بيعرف يـresolve `node:sqlite` (مدمج في Node 22) — بنحمّله من غير ما
// يعدي على محلّل الـimports.
const nodeRequire = createRequire(import.meta.url)
const { DatabaseSync } = nodeRequire('node:sqlite') as {
  DatabaseSync: new (path: string) => {
    prepare(sql: string): {
      get(...params: unknown[]): unknown
      all(...params: unknown[]): unknown[]
      run(...params: unknown[]): unknown
    }
    exec(sql: string): void
  }
}

type Database = InstanceType<typeof DatabaseSync>

/**
 * شيم D1 فوق SQLite المدمجة في Node — بيسمح للاختبارات إنها تشغّل نفس
 * الاستعلامات اللي بتشتغل على D1 في السحابة، من غير أي حساب أو شبكة.
 */
class SqliteStatement implements D1Statement {
  constructor(
    private readonly db: Database,
    private readonly sql: string,
    private readonly values: unknown[] = []
  ) {}

  bind(...values: unknown[]): D1Statement {
    return new SqliteStatement(this.db, this.sql, values)
  }

  async first<T = unknown>(column?: string): Promise<T | null> {
    const statement = this.db.prepare(this.sql)
    const row = statement.get(...(this.values as never[])) as Record<string, unknown> | undefined
    if (!row) return null
    if (column) return (row[column] ?? null) as T | null
    return row as T
  }

  async all<T = unknown>(): Promise<D1Result<T>> {
    const statement = this.db.prepare(this.sql)
    const rows = statement.all(...(this.values as never[])) as T[]
    return { success: true, results: rows }
  }

  async run(): Promise<D1Result> {
    const statement = this.db.prepare(this.sql)
    statement.run(...(this.values as never[]))
    return { success: true }
  }
}

export class TestD1 implements D1Database {
  readonly db: Database

  constructor(schema: string) {
    this.db = new DatabaseSync(':memory:')
    this.db.exec(schema)
  }

  prepare(query: string): D1Statement {
    return new SqliteStatement(this.db, query)
  }

  async batch(statements: D1Statement[]): Promise<D1Result[]> {
    const results: D1Result[] = []
    for (const statement of statements) results.push(await statement.run())
    return results
  }

  async exec(query: string): Promise<unknown> {
    this.db.exec(query)
    return {}
  }
}
