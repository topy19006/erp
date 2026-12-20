import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { z } from 'zod'
import type Database from 'better-sqlite3'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import type { AppSessionInfo } from '@shared/contracts'
import type { UserRole } from '@shared/constants'
import { allIpcHandlers } from '@main/ipc/handlers/index'
import { localHandlers } from '@main/ipc/handlers/local'
import {
  IPC_ACCESS,
  getChannelAccess,
  rolesForAccess
} from '@main/ipc/access-matrix'
import {
  assertHandlerDefinitions,
  command,
  publicCommand,
  runHandlerDef,
  type HandlerContext
} from '@main/ipc/registry'
import { rolesForPermission } from '@main/ipc/permissions'
import { formatZodError } from '@main/ipc/validation'

const TOTAL_CHANNELS = 500

function sessionFor(role: UserRole): AppSessionInfo {
  return {
    userId: 1,
    username: 'tester',
    fullName: 'مستخدم اختبار',
    role,
    mustChangePassword: false,
    appVersion: '1.0.0',
    dbPath: '/tmp/test.db',
    lastBackupAt: null
  }
}

function makeContext(session: AppSessionInfo | null): {
  ctx: HandlerContext
  sqlite: Database.Database
  tempDir: string
} {
  const tempDir = mkdtempSync(join(tmpdir(), 'allam-ipc-'))
  const dbPath = join(tempDir, 'allam.db')
  const { sqlite } = openDatabase(dbPath)
  ensureSchemaAndIndexes(sqlite)
  seedDatabaseIfEmpty(sqlite)
  return {
    ctx: {
      sqlite,
      dbPath,
      backupDir: join(tempDir, 'backups'),
      licensePath: join(tempDir, 'license.json'),
      getMainWindow: () => null,
      getSession: () => session,
      setSession: () => {}
    },
    sqlite,
    tempDir
  }
}

function defOf(channel: string) {
  const def = allIpcHandlers().find((item) => item.channel === channel)
  if (!def) throw new Error(`الأمر غير موجود: ${channel}`)
  return def
}

describe('مصفوفة الصلاحيات لكل أمر IPC', () => {
  it('كل أمر له سطر صلاحية صريح، ولا يوجد أمر بلا دور', () => {
    const defs = allIpcHandlers()
    const channels = defs.map((def) => def.channel)
    expect(channels).toHaveLength(TOTAL_CHANNELS)
    expect(new Set(channels).size).toBe(TOTAL_CHANNELS)
    // أوامر الشبكة المحلية (localHandlers) بتتسجل على الجهاز نفسه قبل الدخول،
    // مش جوه أوامر الشغل — فبتتشال من المقارنة دي (اختبارها في network-multi-user).
    const localChannels = new Set(localHandlers().map((def) => def.channel))
    const businessAccess = Object.keys(IPC_ACCESS).filter((channel) => !localChannels.has(channel))
    expect([...channels].sort()).toEqual(businessAccess.sort())

    for (const def of defs) {
      const access = getChannelAccess(def.channel)
      expect(access.kind).toBe(def.access.kind)
      if (access.kind === 'public') continue
      expect(rolesForAccess(access).length).toBeGreaterThan(0)
    }
  })

  it('كل أمر يستقبل مدخلات له مخطط Zod', () => {
    const withInput = allIpcHandlers().filter((def) => def.expectsInput)
    expect(withInput.length).toBeGreaterThan(200)
    for (const def of withInput) {
      expect(def.schema).toBeInstanceOf(z.ZodType)
    }
  })

  it('أمر غير مسجل في المصفوفة يُرفض عند التعريف', () => {
    expect(() =>
      command({
        channel: 'ghost:not-registered',
        input: z.object({}),
        handler: () => null
      })
    ).toThrow(/غير مسجل في مصفوفة الصلاحيات/)
  })

  it('الأمر العام لا يمكن تعريفه بأدوار، والعكس صحيح', () => {
    expect(() =>
      publicCommand({
        channel: 'users:list',
        input: z.object({}),
        handler: () => null
      })
    ).toThrow(/مسجل بأدوار/)

    expect(() =>
      command({
        channel: 'auth:login',
        input: z.object({}),
        handler: () => null
      })
    ).toThrow(/مسجل كأمر عام/)
  })

  it('مصفوفة الوحدات: النظام للمدير فقط، والاعتماد بلا أمين مخزن أو مشغل', () => {
    expect(rolesForPermission('system', 'view')).toEqual(['admin'])
    expect(rolesForPermission('system', 'delete')).toEqual(['admin'])
    expect(rolesForPermission('accounting', 'approve')).not.toContain('operator')
    expect(rolesForPermission('accounting', 'approve')).not.toContain('storekeeper')
    expect(rolesForPermission('accounting', 'delete')).toEqual(['admin'])
  })

  it('كل أوامر الحذف في النظام محصورة في المدير', () => {
    const deleteChannels = Object.entries(IPC_ACCESS).filter(
      ([, access]) => access.kind === 'permission' && access.action === 'delete'
    )
    expect(deleteChannels.length).toBeGreaterThan(0)
    for (const [channel, access] of deleteChannels) {
      expect(rolesForAccess(access), channel).toEqual(['admin'])
    }
  })
})

describe('تنفيذ الأوامر: الصلاحية ثم التحقق', () => {
  let sqlite: Database.Database | null = null
  let ctx: HandlerContext
  let tempDir = ''

  beforeEach(() => {
    const built = makeContext(null)
    ctx = built.ctx
    sqlite = built.sqlite
    tempDir = built.tempDir
  })

  afterEach(() => {
    sqlite?.close()
    if (tempDir) rmSync(tempDir, { recursive: true, force: true })
  })

  it('أمر بلا جلسة يُرفض برسالة عربية', () => {
    expect(() => runHandlerDef(defOf('users:list'), ctx, undefined)).toThrow(/يجب تسجيل الدخول/)
  })

  it('أمر بدور غير مسموح يُرفض حتى لو كان مسجلاً للدخول', () => {
    const withStorekeeper = makeContext(sessionFor('storekeeper'))
    try {
      expect(() => runHandlerDef(defOf('users:list'), withStorekeeper.ctx, undefined)).toThrow(
        /ليس لديك صلاحية/
      )
      expect(() =>
        runHandlerDef(defOf('settings:update'), withStorekeeper.ctx, { key: 'x', value: 'y' })
      ).toThrow(/ليس لديك صلاحية/)
    } finally {
      withStorekeeper.sqlite.close()
    }
  })

  it('مدخل غلط يُرجع رسالة عربية فيها اسم الحقل', () => {
    const admin = makeContext(sessionFor('admin'))
    try {
      expect(() =>
        runHandlerDef(defOf('users:create'), admin.ctx, { username: 'ab' })
      ).toThrow(/بيانات غير صحيحة|الحقل|مطلوب|قصير/)
      let message = ''
      try {
        runHandlerDef(defOf('users:create'), admin.ctx, { username: 'ab' })
      } catch (err) {
        message = err instanceof Error ? err.message : ''
      }
      expect(message).toMatch(/[\u0600-\u06FF]/)
    } finally {
      admin.sqlite.close()
    }
  })

  it('قيمة غير مسموح بها تُشرح بالعربي مع البدائل', () => {
    const admin = makeContext(sessionFor('admin'))
    try {
      expect(() => runHandlerDef(defOf('parties:list'), admin.ctx, 'not-a-party-type')).toThrow(
        /قيمة غير مسموح بها/
      )
    } finally {
      admin.sqlite.close()
    }
  })

  it('أمر لا يستقبل مدخلات يرفض أي payload', () => {
    const admin = makeContext(sessionFor('admin'))
    try {
      expect(() => runHandlerDef(defOf('users:list'), admin.ctx, { sneaky: true })).toThrow(
        /لا يستقبل مدخلات/
      )
    } finally {
      admin.sqlite.close()
    }
  })

  it('السجل يرفض تعريفات مكررة', () => {
    const defs = allIpcHandlers()
    expect(() => assertHandlerDefinitions([...defs, defs[0]!])).toThrow(/مكرر/)
    expect(() => assertHandlerDefinitions(defs)).not.toThrow()
  })

  it('رسالة Zod المنسقة عربية وتذكر القناة والحقل', () => {
    const schema = z.object({ amount: z.number().positive() })
    const result = schema.safeParse({ amount: -5 })
    if (result.success) throw new Error('كان يجب أن يفشل التحقق')
    const message = formatZodError(result.error, 'expenses:create')
    expect(message).toContain('expenses:create')
    expect(message).toContain('amount')
    expect(message).toMatch(/[\u0600-\u06FF]/)
  })
})
