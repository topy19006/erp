import type Database from 'better-sqlite3'
import { writeAuditLog } from '@main/services/audit'
import {
  computeOperationsCost,
  type OperationTimeScope,
  type RecipeOperationInput
} from '@shared/recipeOperations'
import { listWorkCenters } from '@main/modules/workCenters/service'

/**
 * عمليات الوصفة (الحل 2): مسار التشغيل من التصميم للتغليف.
 *
 * كل عملية ليها مركز عمل وزمن لكل قطعة أو لكل أمر. التكلفة **مش** بتتخزن في
 * الجدول: بتتحسب من سعر ساعة المركز (اللي هو نفسه محسوب من تكاليفه في الحل 1)
 * في لحظة العرض. فلو تكاليف المركز اتغيرت، تكلفة العملية تتغير معاها، ومفيش
 * رقم قديم عايش في الجدول.
 */

export interface RecipeOperationDto {
  id: number
  recipeId: number
  seq: number
  name: string
  workCenterId: number | null
  workCenterName: string | null
  minutesPerPiece: number
  minutesPerOrder: number
  /** سعر ساعة المركز وقت العرض. */
  hourlyRateEgp: number
  /** تكلفة العملية بزمنها الأصلي (لكل قطعة أو لكل أمر). */
  costEgp: number
  /** التكلفة اللي بتدخل في تكلفة القطعة عند الكمية المعروضة. */
  perPieceShareEgp: number
  formula: string
}

export interface RecipeOperationsViewDto {
  recipeId: number
  qty: number
  lines: RecipeOperationDto[]
  perPieceEgp: number
  perOrderEgp: number
  perOrderSharePerPieceEgp: number
  totalPerPieceEgp: number
  /** عمليات على مركز سعره لسه صفر (المركز مفيهوش تكاليف) — تنبيه للواجهة. */
  hasCenterWithoutRate: boolean
}

export interface RecipeOperationSaveInput {
  id?: number
  recipeId: number
  name: string
  workCenterId?: number | null
  minutesPerPiece: number
  minutesPerOrder: number
  seq?: number
}

interface Row {
  id: number
  recipeId: number
  seq: number
  name: string
  workCenterId: number | null
  perPieceX1000: number
  perOrderX1000: number
}

const EMPTY_TOTALS = {
  perPieceEgp: 0,
  perOrderEgp: 0,
  perOrderSharePerPieceEgp: 0,
  totalPerPieceEgp: 0
}

function readRows(sqlite: Database.Database, recipeId: number): Row[] {
  return sqlite
    .prepare(
      `SELECT id, recipe_id AS recipeId, seq, name, work_center_id AS workCenterId,
              minutes_per_piece_x1000 AS perPieceX1000, minutes_per_order_x1000 AS perOrderX1000
       FROM recipe_operations WHERE recipe_id = ? ORDER BY seq, id`
    )
    .all(recipeId) as Row[]
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000
}

export function listRecipeOperations(
  sqlite: Database.Database,
  recipeId: number,
  qty: number
): RecipeOperationsViewDto {
  if (!Number.isInteger(recipeId) || recipeId <= 0) throw new Error('الوصفة غير موجودة')
  const quantity = Number.isFinite(qty) && qty > 0 ? Math.floor(qty) : 1
  const rows = readRows(sqlite, recipeId)
  const centers = new Map(listWorkCenters(sqlite).map((center) => [center.id, center]))

  if (rows.length === 0) {
    return { recipeId, qty: quantity, lines: [], hasCenterWithoutRate: false, ...EMPTY_TOTALS }
  }

  const inputs: RecipeOperationInput[] = []
  const owner: Array<{ rowIndex: number; scope: OperationTimeScope }> = []
  let hasCenterWithoutRate = false

  rows.forEach((row, rowIndex) => {
    const center = row.workCenterId ? centers.get(row.workCenterId) : undefined
    const rate = center?.hourlyRateEgp ?? 0
    if (row.workCenterId && rate <= 0) hasCenterWithoutRate = true
    const perPiece = row.perPieceX1000 / 1000
    const perOrder = row.perOrderX1000 / 1000
    if (perPiece > 0) {
      inputs.push({ name: row.name, hourlyRateEgp: rate, minutes: perPiece, scope: 'per_piece', workCenterId: row.workCenterId })
      owner.push({ rowIndex, scope: 'per_piece' })
    }
    if (perOrder > 0) {
      inputs.push({ name: row.name, hourlyRateEgp: rate, minutes: perOrder, scope: 'per_order', workCenterId: row.workCenterId })
      owner.push({ rowIndex, scope: 'per_order' })
    }
  })

  const computed = computeOperationsCost(inputs, quantity)

  const lines: RecipeOperationDto[] = rows.map((row) => {
    const center = row.workCenterId ? centers.get(row.workCenterId) : undefined
    const rate = center?.hourlyRateEgp ?? 0
    const perPiece = row.perPieceX1000 / 1000
    const perOrder = row.perOrderX1000 / 1000
    const cost = computed.lines.reduce((sum, line, index) => {
      const meta = owner[index]
      return meta && meta.rowIndex === rows.indexOf(row) ? sum + line.costEgp : sum
    }, 0)
    const perPieceCost = computed.lines.reduce((sum, line, index) => {
      const meta = owner[index]
      return meta && meta.rowIndex === rows.indexOf(row) && meta.scope === 'per_piece' ? sum + line.costEgp : sum
    }, 0)
    const perOrderCost = computed.lines.reduce((sum, line, index) => {
      const meta = owner[index]
      return meta && meta.rowIndex === rows.indexOf(row) && meta.scope === 'per_order' ? sum + line.costEgp : sum
    }, 0)
    return {
      id: row.id,
      recipeId: row.recipeId,
      seq: row.seq,
      name: row.name,
      workCenterId: row.workCenterId,
      workCenterName: center?.name ?? null,
      minutesPerPiece: perPiece,
      minutesPerOrder: perOrder,
      hourlyRateEgp: rate,
      costEgp: round4(cost),
      perPieceShareEgp: round4(perPieceCost + perOrderCost / quantity),
      formula: `${perPiece > 0 ? `${perPiece} د/قطعة` : ''}${perPiece > 0 && perOrder > 0 ? ' + ' : ''}${
        perOrder > 0 ? `${perOrder} د/أمر` : ''
      } × (${rate.toFixed(4)} ÷ 60)`
    }
  })

  return {
    recipeId,
    qty: quantity,
    lines,
    perPieceEgp: computed.perPieceEgp,
    perOrderEgp: computed.perOrderEgp,
    perOrderSharePerPieceEgp: computed.perOrderSharePerPieceEgp,
    totalPerPieceEgp: computed.totalPerPieceEgp,
    hasCenterWithoutRate
  }
}

function assertRecipeExists(sqlite: Database.Database, recipeId: number): void {
  const row = sqlite.prepare(`SELECT id FROM cost_recipes WHERE id = ?`).get(recipeId)
  if (!row) throw new Error('الوصفة غير موجودة')
}

export function saveRecipeOperation(
  sqlite: Database.Database,
  actorUserId: number,
  input: RecipeOperationSaveInput
): { id: number } {
  const name = input.name.trim()
  if (!name) throw new Error('اسم العملية مطلوب')
  const perPiece = Number(input.minutesPerPiece) || 0
  const perOrder = Number(input.minutesPerOrder) || 0
  if (!Number.isFinite(perPiece) || !Number.isFinite(perOrder) || perPiece < 0 || perOrder < 0) {
    throw new Error('زمن العملية لازم يكون صفر أو أكتر')
  }
  if (perPiece === 0 && perOrder === 0) {
    throw new Error('العملية لازم يكون ليها زمن لكل قطعة أو لكل أمر')
  }
  assertRecipeExists(sqlite, input.recipeId)

  const workCenterId = input.workCenterId ?? null
  if (workCenterId !== null) {
    const center = sqlite.prepare(`SELECT id FROM work_centers WHERE id = ?`).get(workCenterId)
    if (!center) throw new Error('مركز العمل غير موجود')
  }

  const perPieceX1000 = Math.round(perPiece * 1000)
  const perOrderX1000 = Math.round(perOrder * 1000)

  return sqlite.transaction(() => {
    if (input.id) {
      const old = sqlite.prepare(`SELECT * FROM recipe_operations WHERE id = ?`).get(input.id)
      if (!old) throw new Error('العملية غير موجودة')
      const seq =
        input.seq ??
        Number((old as { seq: number }).seq)
      sqlite
        .prepare(
          `UPDATE recipe_operations SET seq = ?, name = ?, work_center_id = ?,
             minutes_per_piece_x1000 = ?, minutes_per_order_x1000 = ? WHERE id = ?`
        )
        .run(seq, name, workCenterId, perPieceX1000, perOrderX1000, input.id)
      writeAuditLog(sqlite, {
        userId: actorUserId,
        action: 'UPDATE_RECIPE_OPERATION',
        tableName: 'recipe_operations',
        recordId: String(input.id),
        oldValue: old,
        newValue: { name, workCenterId, perPieceX1000, perOrderX1000 }
      })
      return { id: input.id }
    }

    const nextSeq =
      input.seq ??
      ((
        sqlite
          .prepare(`SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM recipe_operations WHERE recipe_id = ?`)
          .get(input.recipeId) as { maxSeq: number }
      ).maxSeq +
        1)
    const info = sqlite
      .prepare(
        `INSERT INTO recipe_operations (recipe_id, seq, name, work_center_id, minutes_per_piece_x1000, minutes_per_order_x1000)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(input.recipeId, nextSeq, name, workCenterId, perPieceX1000, perOrderX1000)
    const id = Number(info.lastInsertRowid)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE_RECIPE_OPERATION',
      tableName: 'recipe_operations',
      recordId: String(id),
      newValue: { recipeId: input.recipeId, name, workCenterId, perPieceX1000, perOrderX1000 }
    })
    return { id }
  })()
}

export function deleteRecipeOperation(
  sqlite: Database.Database,
  actorUserId: number,
  id: number
): { deleted: boolean } {
  const old = sqlite.prepare(`SELECT * FROM recipe_operations WHERE id = ?`).get(id)
  if (!old) throw new Error('العملية غير موجودة')
  sqlite.prepare(`DELETE FROM recipe_operations WHERE id = ?`).run(id)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DELETE_RECIPE_OPERATION',
    tableName: 'recipe_operations',
    recordId: String(id),
    oldValue: old
  })
  return { deleted: true }
}
