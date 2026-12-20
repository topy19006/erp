import type Database from 'better-sqlite3'
import { createHash } from 'crypto'
import { copyFile, mkdir, readFile } from 'fs/promises'
import { basename, extname, join } from 'path'
import { app } from 'electron'
import { writeAuditLog } from '@main/services/audit'

export type TechPackApprovalKind = 'customer' | 'production'

export interface TechPackApproval {
  id: number
  orderId: number
  kind: TechPackApprovalKind
  filePath: string
  fileHash: string
  approvedByName: string
  approvedAt: string
  note: string
}

/** بصمة الملف (SHA-256) — بتثبت إن اللي اتوافق عليه هو نفس الملف. */
export async function fileHash(path: string): Promise<string> {
  const bytes = await readFile(path)
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * نسخ ملف التصميم جوه مجلد البرنامج (حل 18).
 * بناخد نسخة عشان لو الملف الأصلي اتحرك أو اتغيّر يفضل عندنا اللي اشتغلنا عليه.
 */
export async function storeTechPackFile(
  orderId: number,
  sourcePath: string
): Promise<{ storedPath: string; hash: string }> {
  const root = join(app.getPath('userData'), 'tech-packs', String(orderId))
  await mkdir(root, { recursive: true })
  const ext = extname(sourcePath)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const storedPath = join(root, `${stamp}-${basename(sourcePath, ext)}${ext}`)
  await copyFile(sourcePath, storedPath)
  const hash = await fileHash(storedPath)
  return { storedPath, hash }
}

/** ربط نسخة Tech Pack بالأمر — المسار اللي الشاشة بتقرأ منه. */
export async function attachTechPack(
  sqlite: Database.Database,
  actorUserId: number,
  input: { orderId: number; sourcePath: string }
): Promise<{ storedPath: string; hash: string }> {
  const stored = await storeTechPackFile(input.orderId, input.sourcePath)
  sqlite
    .prepare(`UPDATE silkscreen_order_details SET artwork_file_path = ? WHERE production_order_id = ?`)
    .run(stored.storedPath, input.orderId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'UPDATE',
    tableName: 'silkscreen_order_details',
    recordId: String(input.orderId),
    newValue: { artworkFilePath: stored.storedPath, hash: stored.hash }
  })
  return stored
}

/**
 * تسجيل موافقة: بياخد نسخة الملف الحالية وبصمتها، فلو التصميم اتغيّر بعد كده
 * يبقى فيه دليل على النسخة اللي اتوافق عليها.
 */
export async function recordTechPackApproval(
  sqlite: Database.Database,
  actor: { userId: number; name: string; role: string },
  input: { orderId: number; kind: TechPackApprovalKind; note?: string }
): Promise<TechPackApproval> {
  if (input.kind === 'production' && actor.role !== 'admin' && actor.role !== 'owner') {
    throw new Error('موافقة الإنتاج على Tech Pack للمدير أو المالك فقط')
  }

  const row = sqlite
    .prepare(
      `SELECT artwork_file_path AS filePath FROM silkscreen_order_details WHERE production_order_id = ?`
    )
    .get(input.orderId) as { filePath: string } | undefined
  if (!row || !row.filePath.trim()) {
    throw new Error('مفيش ملف Tech Pack مربوط بالأمر — ارفع الملف الأول')
  }

  const now = new Date().toISOString()
  // بصمة النسخة الحالية من الملف — لو التصميم اتغيّر بعد الموافقة البصمة هتختلف
  const fileHashValue = await fileHash(row.filePath)

  const info = sqlite
    .prepare(
      `INSERT INTO tech_pack_approvals
       (production_order_id, kind, file_path, file_hash, approved_by, approved_by_name, approved_at, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.orderId,
      input.kind,
      row.filePath,
      fileHashValue,
      actor.userId,
      actor.name,
      now,
      input.note ?? ''
    )

  const id = Number(info.lastInsertRowid)

  if (input.kind === 'customer') {
    sqlite
      .prepare(
        `UPDATE silkscreen_order_details
         SET customer_approved = 1, customer_approved_at = ?
         WHERE production_order_id = ?`
      )
      .run(now.slice(0, 10), input.orderId)
  }

  writeAuditLog(sqlite, {
    userId: actor.userId,
    action: 'CREATE',
    tableName: 'tech_pack_approvals',
    recordId: String(id),
    newValue: { orderId: input.orderId, kind: input.kind }
  })

  return listTechPackApprovals(sqlite, input.orderId).find((row2) => row2.id === id)!
}

export function listTechPackApprovals(
  sqlite: Database.Database,
  orderId: number
): TechPackApproval[] {
  return sqlite
    .prepare(
      `SELECT id, production_order_id AS orderId, kind, file_path AS filePath,
              file_hash AS fileHash, approved_by_name AS approvedByName,
              approved_at AS approvedAt, note
       FROM tech_pack_approvals WHERE production_order_id = ? ORDER BY id DESC`
    )
    .all(orderId) as TechPackApproval[]
}
