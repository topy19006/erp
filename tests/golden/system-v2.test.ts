import { describe, expect, it } from 'vitest'
import { mkdtempSync, statSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { listSettings, markAllSettingsReviewed, updateSetting } from '@main/modules/settings/service'
import { hashPassword } from '@main/db/seed'
import {
  authenticateUser,
  createUser,
  listRolePermissions,
  listRoles,
  listUsers,
  resetUserPassword,
  saveRolePermission,
  unlockUserAccount,
  updateUser
} from '@main/modules/auth/service'
import {
  exportAuditLogsExcel,
  exportBackupToPath,
  getCompanyBranding,
  getLoginHistory,
  getSystemHealth,
  queryAuditLogs,
  runDatabaseMaintenance
} from '@main/modules/system/service'

function setupSystemDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(
      `INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES
         ('admin', 'مدير النظام', 1), ('accountant', 'محاسب', 1), ('operator', 'مشغل', 0)`
    )
    .run()

  const u = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('sysadmin', ?, 'مدير النظام', 'admin', 0, ?)`
    )
    .run(hashPassword('pass1234'), nowIso)

  return { ctx, adminId: Number(u.lastInsertRowid), nowIso }
}

describe('System & Admin V2 — Part A', () => {
  it('seeds company identity settings and marks example settings as reviewed', () => {
    const { ctx, adminId } = setupSystemDb()
    const settings = listSettings(ctx.sqlite)
    expect(settings.some((s) => s.key === 'company_name')).toBe(true)
    expect(settings.some((s) => s.key === 'company_tax_id')).toBe(true)

    const res = markAllSettingsReviewed(ctx.sqlite, adminId)
    expect(res.updatedCount).toBeGreaterThanOrEqual(0)
    expect(listSettings(ctx.sqlite).every((s) => !s.isExample)).toBe(true)
  })

  it('supports user update, last-admin protection, password reset, unlock, and role listing', () => {
    const { ctx, adminId } = setupSystemDb()
    const roles = listRoles(ctx.sqlite)
    expect(roles.length).toBeGreaterThanOrEqual(3)

    // Cannot demote the only admin
    expect(() =>
      updateUser(ctx.sqlite, adminId, { id: adminId, fullName: 'مدير', role: 'operator' })
    ).toThrow(/آخر مدير/)

    const op = createUser(ctx.sqlite, adminId, {
      username: 'op_user',
      fullName: 'مشغل وردية',
      role: 'operator',
      password: 'secret123'
    })
    const updated = updateUser(ctx.sqlite, adminId, {
      id: op.id,
      fullName: 'محاسب مساعد',
      role: 'accountant'
    })
    expect(updated.role).toBe('accountant')
    expect(updated.fullName).toBe('محاسب مساعد')

    // Lock user after 5 failed attempts, then unlock
    for (let i = 0; i < 5; i++) {
      expect(() => authenticateUser(ctx.sqlite, 'op_user', 'wrong')).toThrow()
    }
    expect(listUsers(ctx.sqlite).find((u) => u.id === op.id)!.isLocked).toBe(true)

    unlockUserAccount(ctx.sqlite, adminId, op.id)
    expect(listUsers(ctx.sqlite).find((u) => u.id === op.id)!.isLocked).toBe(false)

    resetUserPassword(ctx.sqlite, adminId, op.id, 'newpass99')
    const auth = authenticateUser(ctx.sqlite, 'op_user', 'newpass99')
    expect(auth.mustChangePassword).toBe(true)
  })

  it('queries and exports audit logs, checks system health, and exports SQLite backup', async () => {
    const { ctx, adminId } = setupSystemDb()
    markAllSettingsReviewed(ctx.sqlite, adminId)

    const logs = queryAuditLogs(ctx.sqlite, { action: 'MARK_SETTINGS_REVIEWED' })
    expect(logs).toHaveLength(1)
    expect(logs[0]!.tableName).toBe('app_settings')

    const dir = mkdtempSync(join(tmpdir(), 'sys-v2-'))
    const auditXlsx = join(dir, 'audit.xlsx')
    await exportAuditLogsExcel(ctx.sqlite, {}, auditXlsx)
    expect(statSync(auditXlsx).size).toBeGreaterThan(200)

    const backupDb = join(dir, 'backup.sqlite')
    const bRes = await exportBackupToPath(ctx.sqlite, adminId, backupDb)
    expect(bRes.sizeBytes).toBeGreaterThan(4096)

    const health = getSystemHealth(ctx.sqlite)
    expect(health.integrityOk).toBe(true)
    expect(health.counts.users).toBe(1)
    expect(health.lastBackupAt).not.toBeNull()
  })

  it('Part C: manages granular role permissions, dynamic password/lockout policies, DB maintenance, login history, and branding', () => {
    const { ctx, adminId } = setupSystemDb()

    const adminPerms = listRolePermissions(ctx.sqlite, 'admin')
    expect(adminPerms.length).toBeGreaterThanOrEqual(8)

    expect(() =>
      saveRolePermission(ctx.sqlite, adminId, {
        roleName: 'admin',
        moduleKey: 'system',
        canView: false,
        canCreate: true,
        canEdit: true,
        canDelete: true,
        canApprove: true,
        canExport: true
      })
    ).toThrow(/سحب صلاحية/)

    const updatedAcc = saveRolePermission(ctx.sqlite, adminId, {
      roleName: 'accountant',
      moduleKey: 'expenses',
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
      canApprove: true,
      canExport: true
    })
    expect(updatedAcc.canDelete).toBe(true)

    updateSetting(ctx.sqlite, adminId, 'auth_min_password_length', '8')
    expect(() =>
      createUser(ctx.sqlite, adminId, {
        username: 'short_pwd',
        fullName: 'مستخدم',
        role: 'operator',
        password: '12345'
      })
    ).toThrow(/8 أحرف/)

    const u = createUser(ctx.sqlite, adminId, {
      username: 'policy_ok',
      fullName: 'مستخدم صالح',
      role: 'operator',
      password: 'password123'
    })
    authenticateUser(ctx.sqlite, u.username, 'password123')
    const loginHist = getLoginHistory(ctx.sqlite, 10)
    expect(loginHist.some((l) => l.action === 'LOGIN_SUCCESS')).toBe(true)

    const maint = runDatabaseMaintenance(ctx.sqlite, adminId)
    expect(maint.quickCheckOk).toBe(true)

    updateSetting(ctx.sqlite, adminId, 'company_name', 'مصنع النسيج الحديث')
    const branding = getCompanyBranding(ctx.sqlite)
    expect(branding.companyName).toBe('مصنع النسيج الحديث')
  })
})
