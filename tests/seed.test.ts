import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { authenticateUser } from '@main/modules/auth/service'
import { generateReport } from '@main/modules/reports/service'
import type Database from 'better-sqlite3'

interface SeededMovement {
  itemId: number
  locationId: number | null
  toLocationId: number | null
  movementType: string
  qtyInt: number
}

const OUT_TYPES = new Set(['issue_to_order', 'waste', 'customer_return', 'out'])
const IN_TYPES = new Set(['purchase_receipt', 'customer_receipt', 'return_from_order', 'in'])

const SEEDED_USERS: Array<[string, string]> = [
  ['admin', 'admin123'],
  ['manager', 'manager123'],
  ['accountant', 'acc123'],
  ['storekeeper', 'store123'],
  ['operator', 'op123']
]

function readMovements(sqlite: Database.Database): SeededMovement[] {
  return sqlite
    .prepare(
      `SELECT item_id AS itemId, location_id AS locationId, to_location_id AS toLocationId,
              movement_type AS movementType, qty_int AS qtyInt
       FROM stock_movements
       ORDER BY created_at ASC, id ASC`
    )
    .all() as SeededMovement[]
}

describe('Seed data consistency', () => {
  let tempDir: string
  let dbPath: string

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-seed-'))
    dbPath = join(tempDir, 'allam.db')
    const { sqlite } = openDatabase(dbPath)
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
    sqlite.close()
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('leaves no negative stock balance on a fresh install', () => {
    const { sqlite } = openDatabase(dbPath)

    const negativeBalances = sqlite
      .prepare(`SELECT item_id AS itemId, location_id AS locationId, qty_int AS qtyInt
                FROM stock_balances WHERE qty_int < 0`)
      .all() as Array<{ itemId: number; locationId: number; qtyInt: number }>
    expect(negativeBalances).toEqual([])

    const negativeItems = sqlite
      .prepare(`SELECT id, current_qty_int AS currentQtyInt FROM items WHERE current_qty_int < 0`)
      .all() as Array<{ id: number; currentQtyInt: number }>
    expect(negativeItems).toEqual([])

    // الرصيد الافتتاحي الحقيقي لازم يكون موجود في المخزن الرئيسي، مش صفر
    const openingRows = sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt FROM stock_movements WHERE movement_type = 'purchase_receipt'`
      )
      .get() as { cnt: number }
    expect(openingRows.cnt).toBeGreaterThan(0)

    const valuation = generateReport(sqlite, 'admin', {
      reportType: 'inventory_valuation',
      from: '2020-01-01',
      to: '2030-12-31'
    })
    expect(valuation.rows.length).toBeGreaterThan(0)

    sqlite.close()
  })

  it('keeps stock_movements, stock_balances and items.current_qty_int in agreement', () => {
    const { sqlite } = openDatabase(dbPath)

    const balances = sqlite
      .prepare(
        `SELECT item_id AS itemId, location_id AS locationId, qty_int AS qtyInt
         FROM stock_balances WHERE owner_type = 'own'`
      )
      .all() as Array<{ itemId: number; locationId: number; qtyInt: number }>
    const balanceKey = (itemId: number, locationId: number): string => `${itemId}:${locationId}`

    const running = new Map<string, number>()
    for (const move of readMovements(sqlite)) {
      if (IN_TYPES.has(move.movementType)) {
        const key = balanceKey(move.itemId, move.locationId ?? 0)
        running.set(key, (running.get(key) ?? 0) + move.qtyInt)
      } else if (OUT_TYPES.has(move.movementType)) {
        const key = balanceKey(move.itemId, move.locationId ?? 0)
        const next = (running.get(key) ?? 0) - move.qtyInt
        expect(next).toBeGreaterThanOrEqual(0)
        running.set(key, next)
      } else if (move.movementType === 'transfer') {
        const fromKey = balanceKey(move.itemId, move.locationId ?? 0)
        const toKey = balanceKey(move.itemId, move.toLocationId ?? 0)
        const nextFrom = (running.get(fromKey) ?? 0) - move.qtyInt
        expect(nextFrom).toBeGreaterThanOrEqual(0)
        running.set(fromKey, nextFrom)
        running.set(toKey, (running.get(toKey) ?? 0) + move.qtyInt)
      }
    }

    const expected = new Map<string, number>()
    for (const row of balances) {
      expected.set(balanceKey(row.itemId, row.locationId), row.qtyInt)
    }

    const seen = new Set<string>()
    for (const [key, qty] of running) {
      seen.add(key)
      expect(qty).toBe(expected.get(key) ?? 0)
    }
    for (const [key, qty] of expected) {
      if (!seen.has(key)) expect(qty).toBe(0)
    }

    const items = sqlite
      .prepare(`SELECT id, current_qty_int AS currentQtyInt FROM items`)
      .all() as Array<{ id: number; currentQtyInt: number }>
    for (const item of items) {
      const total = sqlite
        .prepare(
          `SELECT COALESCE(SUM(qty_int), 0) AS total FROM stock_balances
           WHERE item_id = ? AND owner_type = 'own'`
        )
        .get(item.id) as { total: number }
      expect(item.currentQtyInt).toBe(total.total)
    }

    sqlite.close()
  })

  it('forces a password change for every seeded account', () => {
    const { sqlite } = openDatabase(dbPath)

    const notForced = sqlite
      .prepare(`SELECT username FROM users WHERE must_change_password = 0`)
      .all() as Array<{ username: string }>
    expect(notForced).toEqual([])

    for (const [username, password] of SEEDED_USERS) {
      const session = authenticateUser(sqlite, username, password)
      expect(session.username).toBe(username)
      expect(session.mustChangePassword).toBe(true)
    }

    sqlite.close()
  })
})
