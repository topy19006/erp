import type Database from 'better-sqlite3'
import {
  DEFAULT_DRAFT_RETENTION_DAYS,
  MAX_DRAFT_PAYLOAD_BYTES,
  draftByteLength,
  isValidDraftScope,
  isDraftExpired,
  isDraftPayloadEmpty,
  parseDraft,
  serializeDraft
} from '@shared/formDraft'

/**
 * مسودات الفورم (حل 2) — مخزّنة في قاعدة البيانات مش في ذاكرة الشاشة.
 *
 * ليه في الداتابيز: المسودة لازم تعيش بعد قفل الشاشة أو انقطاع الكهربا، ولكل
 * مستخدم مسوداته لوحده (نفس الجهاز عليه أكتر من مستخدم). الحفظ من الشاشة
 * بيتنده بعد ما المستخدم يبطّل كتابة لحظة، مش مع كل حرف.
 */

export interface SaveDraftInput {
  scope: string
  payload: unknown
}

export interface SaveDraftResult {
  savedAt: string
  /** المسودة اتفضّت لأن الفورم بقى فاضي. */
  cleared: boolean
  bytes: number
}

export interface DraftDto<T = unknown> {
  scope: string
  payload: T
  savedAt: string
  version: number
}

export interface DraftSummaryDto {
  scope: string
  savedAt: string
  bytes: number
}

function assertScope(scope: string): void {
  if (!isValidDraftScope(scope)) {
    throw new Error('نطاق المسودة غير صالح (حروف إنجليزي وأرقام ونقطة وشَرطة بس)')
  }
}

/** مدة بقاء المسودة بالأيام من الإعدادات (قابلة للتعديل من شاشة الإعدادات). */
export function getDraftRetentionDays(sqlite: Database.Database): number {
  const row = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = 'draft_retention_days'`)
    .get() as { value: string } | undefined
  const value = Number(row?.value)
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_DRAFT_RETENTION_DAYS
}

/**
 * حفظ مسودة. لو الفورم فاضي، المسودة بتتشال بدل ما تتخزن فاضية —
 * عشان ما يطلعش إشعار «استرجاع مسودة» لفورم فاضي.
 */
export function saveDraft(
  sqlite: Database.Database,
  userId: number,
  input: SaveDraftInput
): SaveDraftResult {
  assertScope(input.scope)
  if (isDraftPayloadEmpty(input.payload)) {
    deleteDraft(sqlite, userId, input.scope)
    return { savedAt: '', cleared: true, bytes: 0 }
  }

  const now = new Date()
  const raw = serializeDraft(input.payload, now)
  const bytes = draftByteLength(raw)
  if (bytes > MAX_DRAFT_PAYLOAD_BYTES) {
    throw new Error('المسودة أكبر من المسموح — قلّل البيانات المحفوظة مؤقتًا')
  }

  sqlite
    .prepare(
      `INSERT INTO form_drafts (user_id, scope, payload_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, scope) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`
    )
    .run(userId, input.scope, raw, now.toISOString())

  return { savedAt: now.toISOString(), cleared: false, bytes }
}

/** قراءة مسودة. المسودة القديمة بتموت أول ما تتقرأ، فمش بترجع. */
export function getDraft(
  sqlite: Database.Database,
  userId: number,
  scope: string,
  retentionDays: number = getDraftRetentionDays(sqlite)
): DraftDto | null {
  assertScope(scope)
  const row = sqlite
    .prepare(
      `SELECT payload_json AS payloadJson, updated_at AS updatedAt
       FROM form_drafts WHERE user_id = ? AND scope = ?`
    )
    .get(userId, scope) as { payloadJson: string; updatedAt: string } | undefined
  if (!row) return null

  const snapshot = parseDraft<unknown>(row.payloadJson)
  if (!snapshot) {
    deleteDraft(sqlite, userId, scope)
    return null
  }
  if (isDraftExpired(row.updatedAt, retentionDays)) {
    deleteDraft(sqlite, userId, scope)
    return null
  }
  return { scope, payload: snapshot.payload, savedAt: row.updatedAt, version: snapshot.version }
}

/** كل مسودات المستخدم — للعرض في شاشة «مسوداتي» وللتنظيف. */
export function listDrafts(sqlite: Database.Database, userId: number): DraftSummaryDto[] {
  return sqlite
    .prepare(
      `SELECT scope, updated_at AS savedAt, LENGTH(payload_json) AS bytes
       FROM form_drafts WHERE user_id = ? ORDER BY updated_at DESC`
    )
    .all(userId) as DraftSummaryDto[]
}

export function deleteDraft(sqlite: Database.Database, userId: number, scope: string): void {
  assertScope(scope)
  sqlite.prepare(`DELETE FROM form_drafts WHERE user_id = ? AND scope = ?`).run(userId, scope)
}

/** تقليم المسودات القديمة — بيترجع عدد المسودات اللي اتشالت. */
export function pruneExpiredDrafts(
  sqlite: Database.Database,
  retentionDays: number = getDraftRetentionDays(sqlite),
  now: Date = new Date()
): number {
  const days =
    Number.isFinite(retentionDays) && retentionDays > 0 ? retentionDays : DEFAULT_DRAFT_RETENTION_DAYS
  const cutoff = new Date(now.getTime() - days * 86_400_000).toISOString()
  const info = sqlite.prepare(`DELETE FROM form_drafts WHERE updated_at < ?`).run(cutoff)
  return info.changes
}
