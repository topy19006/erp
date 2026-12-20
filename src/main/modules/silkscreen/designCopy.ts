import type Database from 'better-sqlite3'
import { basename } from 'path'
import { writeAuditLog } from '@main/services/audit'
import {
  storeDesignCopy,
  verifyDesignCopy,
  type DesignCopyStatus,
  type StoredDesign
} from '@main/services/designStore'

/**
 * ربط نسخة التصميم بالأمر (حل 5).
 *
 * الملف بيتنسخ جوّه مجلد البرنامج أول ما المستخدم يختاره، والبصمة بتتسجل على
 * الأمر. بعد كده الشاشة بتقدر تقول: النسخة موجودة وسليمة، ولا اتحركت، ولا
 * اتغيّرت — وده اللي بيمنع ورقة فنية بلا تصميم في نص الشغل.
 */

export interface DesignCopyDto {
  storedPath: string
  hash: string
  bytes: number
  fileName: string
  status: DesignCopyStatus
}

export interface DesignCopyCheckDto {
  status: DesignCopyStatus
  storedPath: string
  expectedHash: string
  actualHash: string | null
  bytes: number
  fileName: string
}

function assertOrderExists(sqlite: Database.Database, orderId: number): void {
  const row = sqlite
    .prepare(`SELECT id FROM silkscreen_order_details WHERE production_order_id = ?`)
    .get(orderId)
  if (!row) throw new Error('أمر السلك سكرين غير موجود')
}

/** نسخ ملف التصميم جوه البرنامج وربطه بالأمر. */
export async function attachDesignCopyToOrder(
  sqlite: Database.Database,
  actorUserId: number,
  orderId: number,
  sourcePath: string
): Promise<DesignCopyDto> {
  assertOrderExists(sqlite, orderId)
  const stored: StoredDesign = await storeDesignCopy(sourcePath)
  sqlite
    .prepare(
      `UPDATE silkscreen_order_details
       SET design_image_path = ?, design_image_hash = ?, design_image_bytes = ?, design_image_stored_at = ?
       WHERE production_order_id = ?`
    )
    .run(stored.storedPath, stored.hash, stored.bytes, new Date().toISOString(), orderId)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'UPDATE',
    tableName: 'silkscreen_order_details',
    recordId: String(orderId),
    newValue: {
      designImagePath: stored.storedPath,
      designImageHash: stored.hash,
      designImageBytes: stored.bytes,
      deduped: stored.deduped
    }
  })

  return {
    storedPath: stored.storedPath,
    hash: stored.hash,
    bytes: stored.bytes,
    fileName: stored.fileName,
    status: 'ok'
  }
}

/** فحص نسخة التصميم المرتبطة بالأمر: موجودة؟ بنفس البصمة؟ */
export async function verifyOrderDesignCopy(
  sqlite: Database.Database,
  orderId: number
): Promise<DesignCopyCheckDto> {
  const row = sqlite
    .prepare(
      `SELECT design_image_path AS storedPath, design_image_hash AS expectedHash,
              design_image_bytes AS bytes
       FROM silkscreen_order_details WHERE production_order_id = ?`
    )
    .get(orderId) as { storedPath: string; expectedHash: string; bytes: number } | undefined
  if (!row) throw new Error('أمر السلك سكرين غير موجود')

  const check = await verifyDesignCopy(row.storedPath, row.expectedHash)
  return {
    status: check.status,
    storedPath: row.storedPath,
    expectedHash: row.expectedHash,
    actualHash: check.actualHash,
    bytes: row.bytes,
    fileName: row.storedPath ? basename(row.storedPath) : ''
  }
}
