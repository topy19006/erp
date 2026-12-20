import type Database from 'better-sqlite3'
import type { AppSessionInfo } from '@shared/contracts'
import { writeAuditLog } from '@main/services/audit'
import { verifyPassword } from './service'

/**
 * قفل الشاشة بعد خمول.
 *
 * القفل حالة في العملية الرئيسية (مش في الواجهة) عشان إعادة تحميل الشاشة أو
 * فتح أدوات المطوّر ما تفتحش الجلسة تاني. فتح القفل بكلمة سر نفس المستخدم،
 * وبعد 5 محاولات غلط الجلسة بتتقفل خالص ويرجع لشاشة الدخول.
 */

const MAX_UNLOCK_ATTEMPTS = 5

let locked = false
let lockedAt: string | null = null
let failedUnlocks = 0

export function isSessionLocked(): boolean {
  return locked
}

export function getLockedAt(): string | null {
  return lockedAt
}

export function lockSession(sqlite: Database.Database, session: AppSessionInfo): void {
  if (locked) return
  locked = true
  lockedAt = new Date().toISOString()
  failedUnlocks = 0
  writeAuditLog(sqlite, {
    userId: session.userId,
    action: 'LOCK_SESSION',
    tableName: 'session',
    recordId: String(session.userId),
    newValue: { lockedAt }
  })
}

export function resetLockState(): void {
  locked = false
  lockedAt = null
  failedUnlocks = 0
}

export function getFailedUnlockAttempts(): number {
  return failedUnlocks
}

/**
 * يفتح القفل بكلمة سر المستخدم صاحب الجلسة.
 * بيرجع forcedLogout = true لو المحاولات الفاشلة وصلت الحد.
 */
export function unlockSession(
  sqlite: Database.Database,
  session: AppSessionInfo,
  password: string
): { forcedLogout: boolean } {
  const row = sqlite
    .prepare(`SELECT password_hash AS passwordHash FROM users WHERE id = ? AND deleted_at IS NULL`)
    .get(session.userId) as { passwordHash: string } | undefined

  const ok = row ? verifyPassword(password, row.passwordHash) : false
  if (!ok) {
    failedUnlocks += 1
    if (failedUnlocks >= MAX_UNLOCK_ATTEMPTS) {
      writeAuditLog(sqlite, {
        userId: session.userId,
        action: 'UNLOCK_LOCKED_OUT',
        tableName: 'session',
        recordId: String(session.userId),
        newValue: { failedUnlocks }
      })
      resetLockState()
      return { forcedLogout: true }
    }
    throw new Error(
      `كلمة المرور غير صحيحة (محاولة ${failedUnlocks} من ${MAX_UNLOCK_ATTEMPTS})`
    )
  }

  writeAuditLog(sqlite, {
    userId: session.userId,
    action: 'UNLOCK_SESSION',
    tableName: 'session',
    recordId: String(session.userId),
    oldValue: { lockedAt },
    newValue: { lockedAt: null }
  })
  resetLockState()
  return { forcedLogout: false }
}
