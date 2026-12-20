import { describe, expect, it, beforeAll, afterAll } from 'vitest'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { allIpcHandlers } from '@main/ipc/handlers/index'
import { localHandlers } from '@main/ipc/handlers/local'
import { assertHandlerDefinitions, type IpcHandlerDef } from '@main/ipc/registry'
import { startNetworkServer, type NetworkServerHandle } from '@main/network/server'
import { createNetworkClient } from '@main/network/client'
import {
  createNetworkConnection,
  MAIN_UNAVAILABLE_MESSAGE,
  SESSION_EXPIRED_MESSAGE
} from '@main/network/connection'
import { LOCAL_ONLY_CHANNELS } from '@main/network/localOnly'
import { readSetupState, saveSetupConfig } from '@main/network/setup'
import { withLocalFilePath } from '@main/network/files'
import { createDeliveryCollector } from '@main/ipc/delivery'
import type { HandlerContext } from '@main/ipc/types'
import type Database from 'better-sqlite3'

/**
 * أكتر من مستخدم في نفس الوقت على الشبكة (حل 26).
 *
 * الاختبارات دي بتغطي الحاجات اللي بتفرق في الشغل اليومي:
 * - الملفات (طباعة/تصدير) بتنزل على جهاز اللي طلبها، مش على جهاز السيرفر،
 * - الجهاز الرئيسي لما يقف بيبان «مش متاح» مش «خطأ في الاتصال»، والبرنامج
 *   بيعيد المحاولة ويرجع لوحده،
 * - لو السيرفر اتقفل وفتح، الجلسة بتنتهي وبتقول كده صريح،
 * - إعداد أول تشغيل (رئيسي/عميل) بيتحفظ ويتقرأ صح.
 */

const TOKEN = 'test-token-multi-user-01'
const DELIVER_CHANNEL = 'test:deliver-file'
const PDF_BYTES = 'PDF-CONTENT-1234'

let dir = ''
let sqlite: Database.Database
let server: NetworkServerHandle
let baseUrl = ''

/** أمر اختباري بيكتب ملف في المسار اللي جامع التسليم بيديه. */
function deliverStub(): IpcHandlerDef {
  return {
    channel: DELIVER_CHANNEL,
    access: { kind: 'public' },
    expectsInput: false,
    mutates: false,
    validate: () => undefined,
    invoke: (ctx: HandlerContext) => {
      const target = ctx.delivery?.allocate({ title: 'ملف اختبار', defaultPath: 'test.pdf' })
      if (!target) throw new Error('مفيش جامع ملفات في السياق')
      writeFileSync(target, PDF_BYTES)
      return { canceled: false, filePath: target }
    }
  }
}

function serverOptions(overrides: { port: number }) {
  return {
    sqlite,
    defs: [...allIpcHandlers(), deliverStub()],
    host: '127.0.0.1',
    port: overrides.port,
    token: TOKEN,
    dbPath: join(dir, 'data', 'allam.db'),
    backupDir: dir,
    licensePath: join(dir, 'license.lic'),
    appVersion: '1.0.0-test'
  }
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'erp-net26-'))
  const ctx = openDatabase(join(dir, 'allam.db'))
  sqlite = ctx.sqlite
  ensureSchemaAndIndexes(sqlite)
  seedDatabaseIfEmpty(sqlite)
  ensureDefaultChartOfAccounts(sqlite)
  server = await startNetworkServer(serverOptions({ port: 0 }))
  baseUrl = server.url
})

afterAll(async () => {
  await server?.close()
  sqlite?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

describe('ملفات الطباعة والتصدير على الشبكة', () => {
  it('بيرجّع الملف اللي الأمر كتبه للجهاز اللي طلبه', async () => {
    const client = createNetworkClient({ serverUrl: baseUrl, token: TOKEN })
    const outcome = await client.callWithFile(DELIVER_CHANNEL)
    expect(outcome.file?.base64).toBe(Buffer.from(PDF_BYTES, 'utf8').toString('base64'))
    expect(outcome.file?.defaultPath).toBe('test.pdf')
    expect(outcome.file?.byteSize).toBe(Buffer.byteLength(PDF_BYTES))
  })

  it('بيحط مسار الجهاز المحلي في نتيجة الأمر', () => {
    const patched = withLocalFilePath(
      { canceled: false, filePath: '/server/temp/out.pdf' },
      'C:\\Users\\accountant\\out.pdf'
    )
    expect(patched).toEqual({ canceled: false, filePath: 'C:\\Users\\accountant\\out.pdf' })
    // نتيجة مش ملف (زي قايمة) بترجع زي ما هي.
    expect(withLocalFilePath([1, 2], 'x')).toEqual([1, 2])
  })

  it('جامع التسليم بيقرأ الملف وينضف المؤقت', () => {
    const collector = createDeliveryCollector()
    const path = collector.allocate({ title: 'تجربة', defaultPath: 'sheet.xlsx' })
    writeFileSync(path, PDF_BYTES)
    const payload = collector.finish()
    expect(payload?.defaultPath).toBe('sheet.xlsx')
    expect(payload?.base64).toBe(Buffer.from(PDF_BYTES, 'utf8').toString('base64'))
    collector.dispose()
    expect(existsSync(path)).toBe(false)
  })

  it('أوامر الطباعة مسموحة على الشبكة، وأوامر فتح ملفات السيرفر ممنوعة', () => {
    for (const channel of [
      'accounting:print-invoice',
      'accounting:print-credit-note',
      'production:print-job-card',
      'sewing:print-pdf',
      'silkscreen:print-tech-sheet',
      'hr:print-payslip',
      'reports:export',
      'export:table-xlsx'
    ]) {
      expect(LOCAL_ONLY_CHANNELS.has(channel)).toBe(false)
    }
    for (const channel of [
      'settings:pick-backup-folder',
      'silkscreen:pick-design-image',
      'sewing:pick-attachments',
      'updater:run',
      'network:save-config'
    ]) {
      expect(LOCAL_ONLY_CHANNELS.has(channel)).toBe(true)
    }
  })
})

describe('انقطاع الشبكة وإعادة الاتصال', () => {
  it('بيقف على رجليه: «مش متاح» وبعدين بيرجع لوحده، والجلسة بتنتهي بعد إعادة تشغيل السيرفر', async () => {
    const first = await startNetworkServer(serverOptions({ port: 0 }))
    const port = first.port
    const connection = createNetworkConnection({
      serverUrl: first.url,
      token: TOKEN,
      retryDelaysMs: [40]
    })
    try {
      await connection.call('auth:login', { username: 'admin', password: 'admin123' })
      expect(connection.status().state).toBe('online')

      // الجهاز الرئيسي اتقفل.
      await first.close()
      await expect(connection.call('app:get-session')).rejects.toThrow(MAIN_UNAVAILABLE_MESSAGE)
      expect(connection.status().state).toBe('offline')

      // الجهاز الرئيسي رجع تاني على نفس المنفذ.
      const second = await startNetworkServer(serverOptions({ port }))
      try {
        const afterRetry = await connection.retryNow()
        expect(afterRetry.state).toBe('online')

        // الجلسة القديمة ضاعت مع إعادة تشغيل السيرفر.
        await expect(connection.call('settings:list')).rejects.toThrow(SESSION_EXPIRED_MESSAGE)
        expect(connection.status().state).toBe('session-expired')

        // وبعد تسجيل دخول جديد الشغل بيكمل عادي.
        await connection.call('auth:login', { username: 'admin', password: 'admin123' })
        expect(connection.status().state).toBe('online')
        const settings = await connection.call('settings:list')
        expect(Array.isArray(settings.result)).toBe(true)
      } finally {
        await second.close()
      }
    } finally {
      connection.stop()
    }
  }, 30000)
})

describe('إعداد أول تشغيل', () => {
  it('بيقول إن الجهاز محتاج إعداد، وبعد الحفظ بيكتب network.json', () => {
    const setupDir = mkdtempSync(join(tmpdir(), 'erp-net-setup-'))
    try {
      expect(readSetupState(setupDir).setupRequired).toBe(true)

      const saved = saveSetupConfig(setupDir, {
        mode: 'server',
        serverUrl: '',
        token: '',
        port: 47825,
        host: '0.0.0.0',
        deviceName: 'جهاز المحاسبة'
      })
      expect(saved.config.mode).toBe('server')
      expect(saved.config.token.length).toBeGreaterThan(20)

      const after = readSetupState(setupDir)
      expect(after.setupRequired).toBe(false)
      expect(after.mode).toBe('server')
      expect(after.token).toBe(saved.config.token)
    } finally {
      rmSync(setupDir, { recursive: true, force: true })
    }
  })

  it('جهاز العميل لازم عنوان الجهاز الرئيسي وسر الاتصال', () => {
    const setupDir = mkdtempSync(join(tmpdir(), 'erp-net-setup2-'))
    try {
      expect(() =>
        saveSetupConfig(setupDir, {
          mode: 'client',
          serverUrl: '',
          token: '',
          port: 47825,
          host: '0.0.0.0',
          deviceName: ''
        })
      ).toThrow(/عنوان الجهاز الرئيسي/)

      const saved = saveSetupConfig(setupDir, {
        mode: 'client',
        serverUrl: '192.168.1.10:47825',
        token: 'shared-secret',
        port: 47825,
        host: '0.0.0.0',
        deviceName: 'جهاز المحاسب'
      })
      expect(saved.config.serverUrl).toBe('http://192.168.1.10:47825')
      expect(saved.config.token).toBe('shared-secret')
    } finally {
      rmSync(setupDir, { recursive: true, force: true })
    }
  })

  it('أوامر الإعداد المحلية مش متكررة مع أوامر الشغل وكلها عامة', () => {
    const business = new Set(allIpcHandlers().map((def) => def.channel))
    expect(() => assertHandlerDefinitions(localHandlers())).not.toThrow()
    for (const def of localHandlers()) {
      expect(business.has(def.channel)).toBe(false)
      expect(def.access.kind).toBe('public')
    }
  })
})
