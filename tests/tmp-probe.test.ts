import { it, expect } from 'vitest'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
it('probe', () => {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const cols = ctx.sqlite.prepare('PRAGMA table_info(payroll_runs)').all() as any[]
  const emp = ctx.sqlite.prepare('PRAGMA table_info(employees)').all() as any[]
  console.log('PAYROLL', cols.map(c=>c.name).join(','))
  console.log('EMP', emp.map(c=>c.name).join(','))
  expect(1).toBe(1)
})
