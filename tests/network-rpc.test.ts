import { describe, expect, it, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { allIpcHandlers } from '@main/ipc/handlers/index'
import { startNetworkServer, type NetworkServerHandle } from '@main/network/server'
import { createNetworkClient } from '@main/network/client'
import { LOCAL_ONLY_CHANNELS } from '@main/network/localOnly'
import {
  generateNetworkToken,
  normalizeServerUrl,
  readNetworkConfig,
  writeNetworkConfig
} from '@main/network/config'
import type Database from 'better-sqlite3'

const TOKEN = 'test-token-0123456789'

let dir = ''
let sqlite: Database.Database
let server: NetworkServerHandle
let baseUrl = ''

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'erp-net-'))
  const dbPath = join(dir, 'data', 'allam.db')
  const ctx = openDatabase(join(dir, 'allam.db'))
  sqlite = ctx.sqlite
  ensureSchemaAndIndexes(sqlite)
  seedDatabaseIfEmpty(sqlite)
  ensureDefaultChartOfAccounts(sqlite)

  server = await startNetworkServer({
    sqlite,
    defs: allIpcHandlers(),
    host: '127.0.0.1',
    port: 0,
    token: TOKEN,
    dbPath,
    backupDir: dir,
    licensePath: join(dir, 'license.lic'),
    appVersion: '1.0.0-test'
  })
  baseUrl = server.url
})

afterAll(async () => {
  await server?.close()
  sqlite?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

describe('سيرفر الشبكة المحلية (حل 29)', () => {
  it('بيرد على فحص الصحة', async () => {
    const client = createNetworkClient({ serverUrl: baseUrl, token: TOKEN })
    const health = await client.health()
    expect(health.ok).toBe(true)
    expect(health.version).toBe('1.0.0-test')
  })

  it('بيرفض أي طلب بسر غلط', async () => {
    const client = createNetworkClient({ serverUrl: baseUrl, token: 'wrong-token' })
    await expect(client.call('app:get-session')).rejects.toThrow(/سر الاتصال/)
  })

  it('بيرفض الأمر المجهول', async () => {
    const client = createNetworkClient({ serverUrl: baseUrl, token: TOKEN })
    await expect(client.call('foo:bar')).rejects.toThrow(/أمر غير معروف/)
  })

  it('بينفذ تسجيل الدخول على السيرفر وبيرجع جلسة', async () => {
    const client = createNetworkClient({ serverUrl: baseUrl, token: TOKEN })
    const session = (await client.call('auth:login', {
      username: 'admin',
      password: 'admin123'
    })) as { userId: number; role: string }
    expect(session.role).toBe('admin')
    expect(client.currentSession()?.userId).toBe(session.userId)
  })

  it('بيحترم الصلاحيات: أمر محمي قبل الدخول بيترفض', async () => {
    const client = createNetworkClient({ serverUrl: baseUrl, token: TOKEN })
    await expect(client.call('settings:list')).rejects.toThrow()
  })

  it('بينفذ أمر محمي بعد الدخول بنفس صلاحية المستخدم', async () => {
    const client = createNetworkClient({ serverUrl: baseUrl, token: TOKEN })
    await client.call('auth:login', { username: 'admin', password: 'admin123' })
    const settings = (await client.call('settings:list')) as unknown[]
    expect(Array.isArray(settings)).toBe(true)
    expect(settings.length).toBeGreaterThan(0)
  })

  it('بيرفض أوامر فتح الملفات اللي بتخص جهاز السيرفر', async () => {
    const client = createNetworkClient({ serverUrl: baseUrl, token: TOKEN })
    await client.call('auth:login', { username: 'admin', password: 'admin123' })
    await expect(client.call('settings:pick-backup-folder')).rejects.toThrow(/الجهاز الرئيسي بس/)
    await expect(client.call('silkscreen:pick-design-image')).rejects.toThrow(/الجهاز الرئيسي بس/)
  })

  it('بيوصل لبيانات الأوامر الفعلية من قاعدة الجهاز الرئيسي', async () => {
    const client = createNetworkClient({ serverUrl: baseUrl, token: TOKEN })
    await client.call('auth:login', { username: 'admin', password: 'admin123' })
    const orders = (await client.call('silkscreen:list-orders-v2')) as unknown[]
    expect(Array.isArray(orders)).toBe(true)
  })

  it('أوامر فتح الملفات على السيرفر مسجلة في القايمة المحلية', () => {
    const defs = allIpcHandlers()
    const channels = new Set(defs.map((d) => d.channel))
    // أوامر بتفتح مربع اختيار/حفظ ملف على جهاز السيرفر نفسه
    for (const channel of [
      'silkscreen:pick-design-image',
      'settings:pick-backup-folder',
      'settings:pick-secondary-backup-folder',
      'updater:run'
    ]) {
      expect(channels.has(channel)).toBe(true)
      expect(LOCAL_ONLY_CHANNELS.has(channel)).toBe(true)
    }
  })

  it('أوامر الطباعة والتصدير مش في القايمة المحلية — بتشتغل من أي جهاز', () => {
    for (const channel of [
      'accounting:print-invoice',
      'reports:export',
      'export:table-xlsx',
      'hr:print-payslip',
      'reports:daily-brief-export'
    ]) {
      expect(LOCAL_ONLY_CHANNELS.has(channel)).toBe(false)
    }
  })

  it('بيحفظ إعدادات الشبكة ويقرأها تاني', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'erp-netcfg-'))
    try {
      const token = generateNetworkToken()
      writeNetworkConfig(configDir, {
        mode: 'server',
        serverUrl: '',
        port: 47825,
        host: '0.0.0.0',
        token,
        deviceName: 'الجهاز الرئيسي'
      })
      const read = readNetworkConfig(configDir)
      expect(read.mode).toBe('server')
      expect(read.token).toBe(token)
      expect(read.port).toBe(47825)
      expect(normalizeServerUrl('192.168.1.10:47825')).toBe('http://192.168.1.10:47825')
    } finally {
      rmSync(configDir, { recursive: true, force: true })
    }
  })

  it('بيرجع الافتراضي المحلي لو ملف الإعدادات مش موجود', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'erp-netcfg2-'))
    try {
      expect(readNetworkConfig(configDir).mode).toBe('local')
    } finally {
      rmSync(configDir, { recursive: true, force: true })
    }
  })
})
