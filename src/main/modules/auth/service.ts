import { scryptSync, timingSafeEqual } from 'crypto'
import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import type { AppSessionInfo, UserDto } from '@shared/contracts'
import { hashPassword } from '@main/db/seed'
import { writeAuditLog } from '@main/services/audit'

const DEFAULT_MAX_FAILED_ATTEMPTS = 5
const DEFAULT_LOCKOUT_MINUTES = 5

function getAuthPolicyNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  const n = row ? Number(row.value) : fallback
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':')
  if (!salt || !expectedHex) return false
  const derived = scryptSync(password, salt, 64)
  const expected = Buffer.from(expectedHex, 'hex')
  if (derived.length !== expected.length) return false
  return timingSafeEqual(derived, expected)
}

export function requireRole(
  session: AppSessionInfo | null,
  allowedRoles?: readonly UserRole[]
): AppSessionInfo {
  if (!session) {
    throw new Error('Unauthorized: يجب تسجيل الدخول أولاً')
  }
  if (allowedRoles && !allowedRoles.includes(session.role)) {
    throw new Error('Forbidden: ليس لديك صلاحية لتنفيذ هذا الإجراء')
  }
  return session
}

interface UserRow {
  id: number
  username: string
  fullName: string
  role: UserRole
  passwordHash: string
  mustChangePassword: number
  failedAttempts: number
  lockedUntil: string | null
  createdAt: string
}

export function authenticateUser(
  sqlite: Database.Database,
  username: string,
  password: string,
  now = new Date()
): Omit<AppSessionInfo, 'appVersion' | 'dbPath' | 'lastBackupAt'> {
  const user = sqlite
    .prepare(
      `SELECT id, username, full_name AS fullName, role, password_hash AS passwordHash,
              must_change_password AS mustChangePassword, failed_attempts AS failedAttempts,
              locked_until AS lockedUntil, created_at AS createdAt
       FROM users
       WHERE username = ? AND deleted_at IS NULL`
    )
    .get(username) as UserRow | undefined

  if (!user) {
    throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة')
  }

  if (user.lockedUntil) {
    const lockTime = new Date(user.lockedUntil)
    if (now < lockTime) {
      const minsLeft = Math.max(1, Math.ceil((lockTime.getTime() - now.getTime()) / 60000))
      throw new Error(`الحساب مقفل مؤقتاً بعد 5 محاولات فاشلة. حاول بعد ${minsLeft} دقيقة`)
    }
  }

  if (!verifyPassword(password, user.passwordHash)) {
    const maxAttempts = getAuthPolicyNum(sqlite, 'auth_max_failed_attempts', DEFAULT_MAX_FAILED_ATTEMPTS)
    const lockMins = getAuthPolicyNum(sqlite, 'auth_lockout_minutes', DEFAULT_LOCKOUT_MINUTES)
    const nextAttempts = user.failedAttempts + 1
    if (nextAttempts >= maxAttempts) {
      const lockUntil = new Date(now.getTime() + lockMins * 60 * 1000).toISOString()
      sqlite
        .prepare(`UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?`)
        .run(nextAttempts, lockUntil, user.id)
      writeAuditLog(sqlite, {
        userId: user.id,
        action: 'LOGIN_LOCKED',
        tableName: 'users',
        recordId: String(user.id),
        newValue: { failedAttempts: nextAttempts, lockedUntil: lockUntil }
      })
      throw new Error(`تم قفل الحساب لمدة ${lockMins} دقائق بعد ${maxAttempts} محاولات دخول فاشلة`)
    }

    sqlite
      .prepare(`UPDATE users SET failed_attempts = ? WHERE id = ?`)
      .run(nextAttempts, user.id)
    throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة')
  }

  sqlite
    .prepare(`UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?`)
    .run(user.id)

  writeAuditLog(sqlite, {
    userId: user.id,
    action: 'LOGIN_SUCCESS',
    tableName: 'users',
    recordId: String(user.id)
  })

  return {
    userId: user.id,
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    mustChangePassword: Boolean(user.mustChangePassword)
  }
}

export function changeUserPassword(
  sqlite: Database.Database,
  userId: number,
  currentPassword: string,
  newPassword: string
): void {
  const minLen = getAuthPolicyNum(sqlite, 'auth_min_password_length', 6)
  if (newPassword.length < minLen) {
    throw new Error(`كلمة المرور يجب أن لا تقل عن ${minLen} أحرف`)
  }
  const row = sqlite
    .prepare(`SELECT password_hash AS passwordHash FROM users WHERE id = ? AND deleted_at IS NULL`)
    .get(userId) as { passwordHash: string } | undefined

  if (!row || !verifyPassword(currentPassword, row.passwordHash)) {
    throw new Error('كلمة المرور الحالية غير صحيحة')
  }

  sqlite
    .prepare(`UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`)
    .run(hashPassword(newPassword), userId)

  writeAuditLog(sqlite, {
    userId,
    action: 'CHANGE_PASSWORD',
    tableName: 'users',
    recordId: String(userId)
  })
}

export function listUsers(sqlite: Database.Database, now = new Date()): UserDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, username, full_name AS fullName, role,
              must_change_password AS mustChangePassword, locked_until AS lockedUntil,
              created_at AS createdAt
       FROM users
       WHERE deleted_at IS NULL
       ORDER BY id ASC`
    )
    .all() as Array<{
    id: number
    username: string
    fullName: string
    role: UserRole
    mustChangePassword: number
    lockedUntil: string | null
    createdAt: string
  }>

  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    fullName: r.fullName,
    role: r.role,
    mustChangePassword: Boolean(r.mustChangePassword),
    isLocked: Boolean(r.lockedUntil && new Date(r.lockedUntil) > now),
    createdAt: r.createdAt
  }))
}

export function createUser(
  sqlite: Database.Database,
  actorUserId: number,
  input: { username: string; fullName: string; role: UserRole; password: string }
): UserDto {
  const minLen = getAuthPolicyNum(sqlite, 'auth_min_password_length', 6)
  if (input.password.length < minLen) {
    throw new Error(`كلمة المرور يجب أن لا تقل عن ${minLen} أحرف`)
  }
  const nowIso = new Date().toISOString()
  const info = sqlite
    .prepare(
      `INSERT INTO users (username, full_name, role, password_hash, must_change_password, created_at)
       VALUES (?, ?, ?, ?, 1, ?)`
    )
    .run(input.username, input.fullName, input.role, hashPassword(input.password), nowIso)

  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE_USER',
    tableName: 'users',
    recordId: String(id),
    newValue: { username: input.username, fullName: input.fullName, role: input.role }
  })

  return {
    id,
    username: input.username,
    fullName: input.fullName,
    role: input.role,
    mustChangePassword: true,
    isLocked: false,
    createdAt: nowIso
  }
}

export function softDeleteUser(
  sqlite: Database.Database,
  actorUserId: number,
  targetUserId: number
): void {
  if (actorUserId === targetUserId) {
    throw new Error('لا يمكن حذف المستخدم الحالي')
  }
  const nowIso = new Date().toISOString()
  sqlite.prepare(`UPDATE users SET deleted_at = ? WHERE id = ?`).run(nowIso, targetUserId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'SOFT_DELETE_USER',
    tableName: 'users',
    recordId: String(targetUserId),
    newValue: { deletedAt: nowIso }
  })
}

export function updateUser(
  sqlite: Database.Database,
  actorUserId: number,
  input: { id: number; fullName: string; role: UserRole }
): UserDto {
  const cur = sqlite
    .prepare(`SELECT id, username, full_name AS fullName, role FROM users WHERE id = ? AND deleted_at IS NULL`)
    .get(input.id) as { id: number; username: string; fullName: string; role: UserRole } | undefined
  if (!cur) throw new Error('المستخدم غير موجود')

  if (cur.role === 'admin' && input.role !== 'admin') {
    const adminCount = (
      sqlite
        .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND deleted_at IS NULL`)
        .get() as { cnt: number }
    ).cnt
    if (adminCount <= 1) {
      throw new Error('لا يمكن تغيير دور آخر مدير نظام')
    }
  }

  sqlite
    .prepare(`UPDATE users SET full_name = ?, role = ? WHERE id = ?`)
    .run(input.fullName.trim(), input.role, input.id)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'UPDATE_USER',
    tableName: 'users',
    recordId: String(input.id),
    oldValue: { fullName: cur.fullName, role: cur.role },
    newValue: { fullName: input.fullName.trim(), role: input.role }
  })

  return listUsers(sqlite).find((u) => u.id === input.id)!
}

export function resetUserPassword(
  sqlite: Database.Database,
  actorUserId: number,
  targetUserId: number,
  newPassword: string
): void {
  const minLen = getAuthPolicyNum(sqlite, 'auth_min_password_length', 6)
  if (newPassword.length < minLen) {
    throw new Error(`كلمة المرور يجب أن لا تقل عن ${minLen} أحرف`)
  }
  const cur = sqlite
    .prepare(`SELECT id FROM users WHERE id = ? AND deleted_at IS NULL`)
    .get(targetUserId) as { id: number } | undefined
  if (!cur) throw new Error('المستخدم غير موجود')

  sqlite
    .prepare(
      `UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?`
    )
    .run(hashPassword(newPassword), targetUserId)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'RESET_USER_PASSWORD',
    tableName: 'users',
    recordId: String(targetUserId)
  })
}

export function unlockUserAccount(
  sqlite: Database.Database,
  actorUserId: number,
  targetUserId: number
): void {
  sqlite
    .prepare(`UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?`)
    .run(targetUserId)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'UNLOCK_USER',
    tableName: 'users',
    recordId: String(targetUserId)
  })
}

export function listRoles(
  sqlite: Database.Database
): Array<{ name: UserRole; labelAr: string; canViewCost: boolean }> {
  const rows = sqlite
    .prepare(`SELECT name, label_ar AS labelAr, can_view_cost AS canViewCost FROM roles ORDER BY name ASC`)
    .all() as Array<{ name: UserRole; labelAr: string; canViewCost: number }>
  return rows.map((r) => ({ ...r, canViewCost: Boolean(r.canViewCost) }))
}

export interface RolePermissionDto {
  id: number
  roleName: UserRole
  moduleKey: string
  canView: boolean
  canCreate: boolean
  canEdit: boolean
  canDelete: boolean
  canApprove: boolean
  canExport: boolean
}

export function listRolePermissions(
  sqlite: Database.Database,
  roleName?: UserRole
): RolePermissionDto[] {
  const where = roleName ? `WHERE role_name = ?` : ''
  const params = roleName ? [roleName] : []
  const rows = sqlite
    .prepare(
      `SELECT id, role_name AS roleName, module_key AS moduleKey,
              can_view AS canView, can_create AS canCreate, can_edit AS canEdit,
              can_delete AS canDelete, can_approve AS canApprove, can_export AS canExport
       FROM role_permissions
       ${where}
       ORDER BY role_name ASC, id ASC`
    )
    .all(...params) as Array<
    Omit<RolePermissionDto, 'canView' | 'canCreate' | 'canEdit' | 'canDelete' | 'canApprove' | 'canExport'> & {
      canView: number
      canCreate: number
      canEdit: number
      canDelete: number
      canApprove: number
      canExport: number
    }
  >
  return rows.map((r) => ({
    ...r,
    canView: Boolean(r.canView),
    canCreate: Boolean(r.canCreate),
    canEdit: Boolean(r.canEdit),
    canDelete: Boolean(r.canDelete),
    canApprove: Boolean(r.canApprove),
    canExport: Boolean(r.canExport)
  }))
}

export function saveRolePermission(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    roleName: UserRole
    moduleKey: string
    canView: boolean
    canCreate: boolean
    canEdit: boolean
    canDelete: boolean
    canApprove: boolean
    canExport: boolean
  }
): RolePermissionDto {
  if (input.roleName === 'admin' && input.moduleKey === 'system' && !input.canView) {
    throw new Error('لا يمكن سحب صلاحية عرض قسم النظام من مدير النظام')
  }

  sqlite
    .prepare(
      `INSERT INTO role_permissions
         (role_name, module_key, can_view, can_create, can_edit, can_delete, can_approve, can_export)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(role_name, module_key) DO UPDATE SET
         can_view = excluded.can_view,
         can_create = excluded.can_create,
         can_edit = excluded.can_edit,
         can_delete = excluded.can_delete,
         can_approve = excluded.can_approve,
         can_export = excluded.can_export`
    )
    .run(
      input.roleName,
      input.moduleKey,
      input.canView ? 1 : 0,
      input.canCreate ? 1 : 0,
      input.canEdit ? 1 : 0,
      input.canDelete ? 1 : 0,
      input.canApprove ? 1 : 0,
      input.canExport ? 1 : 0
    )

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'UPDATE_ROLE_PERMISSION',
    tableName: 'role_permissions',
    recordId: `${input.roleName}:${input.moduleKey}`,
    newValue: input
  })

  return listRolePermissions(sqlite, input.roleName).find((p) => p.moduleKey === input.moduleKey)!
}
