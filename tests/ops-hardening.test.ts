import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'fs'
import { dirname, join } from 'path'
import { tmpdir } from 'os'
import ExcelJS from 'exceljs'
import type Database from 'better-sqlite3'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { hashPassword, seedDatabaseIfEmpty } from '@main/db/seed'
import {
  createDatabaseBackup,
  getBackupHealth,
  getBackupKeyFile,
  listBackups,
  verifySqliteIntegrity
} from '@main/services/backup'
import { decryptFileTo, isEncryptedBackupFile, readBackupKey } from '@main/services/backupCrypto'
import {
  listIntegrityChecks,
  runIntegrityCheck,
  shouldRunScheduledIntegrityCheck
} from '@main/modules/system/service'
import { listDeletedRecords, restoreDeletedRecord } from '@main/modules/system/recycleBin'
import { archiveOldOrders, previewArchivableOrders } from '@main/modules/production/archive'
import { listProductionOrders } from '@main/modules/production/core'
import { commitImport, previewImportFile } from '@main/modules/system/excelImport'
import { isSessionLocked, lockSession, resetLockState, unlockSession } from '@main/modules/auth/lock'
import type { AppSessionInfo } from '@shared/contracts'

/**
 * حماية البيانات: نسخة تانية برّه الجهاز، تشفير النسخ، فحص السلامة،
 * سلة المحذوفات، أرشفة الأوامر، الاستيراد من Excel، وقفل الشاشة.
 */

let tempDir = ''
let dbPath = ''
let backupDir = ''
let sqlite: Database.Database

function setSetting(key: string, value: string): void {
  sqlite
    .prepare(
      `INSERT INTO app_settings (key, value, unit, min, max, is_example) VALUES (?, ?, '', NULL, NULL, 0)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .run(key, value)
}

function insertCustomer(code: string, name: string, deletedAt: string | null = null): number {
  const info = sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, deleted_at, created_at)
       VALUES (?, ?, '', 0, ?, ?)`
    )
    .run(code, name, deletedAt, new Date().toISOString())
  return Number(info.lastInsertRowid)
}

function insertProductionOrder(params: {
  orderNumber: string
  customerId: number
  status: string
  dueDate: string
}): number {
  const info = sqlite
    .prepare(
      `INSERT INTO production_orders
         (order_number, customer_id, department, status, start_date, due_date, qty, created_at)
       VALUES (?, ?, 'silk_screen', ?, ?, ?, 100, ?)`
    )
    .run(
      params.orderNumber,
      params.customerId,
      params.status,
      params.dueDate,
      params.dueDate,
      new Date().toISOString()
    )
  return Number(info.lastInsertRowid)
}

async function writeWorkbook(
  fileName: string,
  headers: string[],
  rows: Array<Array<string | number>>
): Promise<string> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('ورقة1')
  ws.addRow(headers)
  for (const row of rows) ws.addRow(row)
  const filePath = join(tempDir, fileName)
  await wb.xlsx.writeFile(filePath)
  return filePath
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'allam-ops-'))
  dbPath = join(tempDir, 'data', 'allam.db')
  backupDir = join(tempDir, 'backups')
  mkdirSync(dirname(dbPath), { recursive: true })
  const opened = openDatabase(dbPath)
  sqlite = opened.sqlite
  ensureSchemaAndIndexes(sqlite)
  seedDatabaseIfEmpty(sqlite)
  resetLockState()
})

afterEach(() => {
  try {
    sqlite.close()
  } catch {
    // القاعدة ممكن تكون اتقفلت في اختبار الاسترجاع.
  }
  rmSync(tempDir, { recursive: true, force: true })
})

describe('النسخ الاحتياطي: نسخة تانية وتشفير وتنبيهات', () => {
  it('بياخد نسخة على المسار التاني ويسجلها', async () => {
    const secondaryDir = join(tempDir, 'usb')
    setSetting('backup_secondary_folder', secondaryDir)

    const backup = await createDatabaseBackup(sqlite, backupDir, 'manual')
    expect(backup.integrityOk).toBe(true)
    expect(backup.secondaryOk).toBe(true)
    expect(backup.secondaryPath).not.toBeNull()
    expect(existsSync(backup.secondaryPath as string)).toBe(true)

    const health = getBackupHealth(sqlite, backupDir)
    expect(health.secondaryConfigured).toBe(true)
    expect(health.secondaryCopyCount).toBe(1)
    expect(health.lastBackupIntegrityOk).toBe(true)
    expect(health.problems.map((p) => p.code)).not.toContain('secondary_failed')
  })

  it('بيشفّر النسخة ولازم المفتاح عشان تتقري', async () => {
    // المفتاح الافتراضي بيتحفظ جوه مجلد بيانات البرنامج (جنب قاعدة البيانات) مش جوه مجلد النسخ.
    const keyPath = getBackupKeyFile(sqlite, backupDir)
    const backup = await createDatabaseBackup(sqlite, backupDir, 'manual', {
      encrypt: true,
      keyPath,
      secondaryDir: ''
    })

    expect(backup.encrypted).toBe(true)
    expect(backup.filePath.endsWith('.db.enc')).toBe(true)
    expect(isEncryptedBackupFile(backup.filePath)).toBe(true)
    // الملف المشفّر مش قاعدة بيانات قابلة للفتح
    expect(verifySqliteIntegrity(backup.filePath)).toBe(false)

    const key = readBackupKey(keyPath)
    expect(key).not.toBeNull()
    const plainPath = join(tempDir, 'decrypted.db')
    await decryptFileTo(backup.filePath, plainPath, key as Buffer)
    expect(verifySqliteIntegrity(plainPath)).toBe(true)
    expect(statSync(plainPath).size).toBeGreaterThan(0)

    const health = getBackupHealth(sqlite, backupDir)
    expect(health.encryptionEnabled).toBe(false)
    expect(health.encryptionKeyExists).toBe(true)
    expect(health.lastBackupEncrypted).toBe(true)
  })

  it('بينبّه لو آخر نسخة قديمة أو فاشلة', () => {
    const oldDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString()
    sqlite
      .prepare(
        `INSERT INTO backup_log (file_path, trigger_type, integrity_ok, size_bytes, created_at)
         VALUES (?, 'daily', 0, 1000, ?)`
      )
      .run(join(backupDir, 'missing.db'), oldDate)

    const health = getBackupHealth(sqlite, backupDir)
    const codes = health.problems.map((p) => p.code)
    expect(codes).toContain('stale')
    expect(codes).toContain('last_failed')
    expect(codes).toContain('secondary_missing')
    expect(health.lastBackupIntegrityOk).toBe(false)
    expect(health.lastBackupAgeHours).toBeGreaterThan(200)
  })

  it('بيسجل التشفير والنسخة التانية في قايمة النسخ', async () => {
    const secondaryDir = join(tempDir, 'usb2')
    await createDatabaseBackup(sqlite, backupDir, 'manual', {
      encrypt: true,
      keyPath: getBackupKeyFile(sqlite, backupDir),
      secondaryDir
    })
    const list = listBackups(sqlite)
    expect(list).toHaveLength(1)
    expect(list[0]!.encrypted).toBe(true)
    expect(list[0]!.secondaryOk).toBe(true)
  })
})

describe('فحص سلامة قاعدة البيانات', () => {
  it('بيسجل نتيجة الفحص وميعيدهوش قبل الميعاد', () => {
    expect(shouldRunScheduledIntegrityCheck(sqlite)).toBe(true)
    const result = runIntegrityCheck(sqlite, null, 'manual', 'quick')
    expect(result.ok).toBe(true)
    expect(result.message).toBe('ok')

    const history = listIntegrityChecks(sqlite, 5)
    expect(history).toHaveLength(1)
    expect(history[0]!.ok).toBe(true)
    expect(history[0]!.source).toBe('manual')
    expect(shouldRunScheduledIntegrityCheck(sqlite)).toBe(false)
  })
})

describe('سلة المحذوفات', () => {
  it('بتعرض المحذوف وترجّعه', () => {
    const deletedAt = new Date().toISOString()
    const id = insertCustomer('C-900', 'ورشة النور', deletedAt)

    const rows = listDeletedRecords(sqlite)
    const found = rows.find((r) => r.table === 'customers' && r.recordId === id)
    expect(found).toBeDefined()
    expect(found!.label).toContain('ورشة النور')

    const res = restoreDeletedRecord(sqlite, 1, 'customers', id)
    expect(res.restored).toBe(true)

    const row = sqlite.prepare(`SELECT deleted_at AS deletedAt FROM customers WHERE id = ?`).get(id) as {
      deletedAt: string | null
    }
    expect(row.deletedAt).toBeNull()
    expect(listDeletedRecords(sqlite).some((r) => r.recordId === id && r.table === 'customers')).toBe(false)
  })

  it('بترفض جدول غير مدعوم', () => {
    expect(() => restoreDeletedRecord(sqlite, 1, 'sqlite_master', 1)).toThrow()
  })
})

describe('أرشفة الأوامر القديمة', () => {
  it('بتأرشف المُسلَّم القديم بس وتخرجه من قوائم الشغل', () => {
    const customerId = insertCustomer('C-901', 'عميل أرشيف')
    const oldDelivered = insertProductionOrder({
      orderNumber: 'PO-OLD-1',
      customerId,
      status: 'delivered',
      dueDate: '2024-01-15'
    })
    const newDelivered = insertProductionOrder({
      orderNumber: 'PO-NEW-1',
      customerId,
      status: 'delivered',
      dueDate: new Date().toISOString().slice(0, 10)
    })

    const preview = previewArchivableOrders(sqlite, 12)
    expect(preview.count).toBe(1)
    expect(preview.rows[0]!.id).toBe(oldDelivered)

    const res = archiveOldOrders(sqlite, 1, 12)
    expect(res.archivedCount).toBe(1)

    const visible = listProductionOrders(sqlite, 'admin').map((o) => o.id)
    expect(visible).not.toContain(oldDelivered)
    expect(visible).toContain(newDelivered)

    // الأمر المؤرشف لسه في الجدول ومش متحذف
    const row = sqlite
      .prepare(`SELECT deleted_at AS deletedAt, archived_at AS archivedAt FROM production_orders WHERE id = ?`)
      .get(oldDelivered) as { deletedAt: string | null; archivedAt: string | null }
    expect(row.deletedAt).toBeNull()
    expect(row.archivedAt).not.toBeNull()

    expect(previewArchivableOrders(sqlite, 12).archivedCount).toBe(1)
  })
})

describe('الاستيراد من Excel', () => {
  it('بيعاين الأطراف ويرفض الصفوف الغلط قبل أي كتابة', async () => {
    const filePath = await writeWorkbook(
      'parties.xlsx',
      ['الاسم', 'الهاتف', 'حد الائتمان'],
      [
        ['مصنع الدلتا للطباعة', '01000000001', 5000],
        ['', '01000000002', 0]
      ]
    )

    const preview = await previewImportFile(sqlite, filePath, 'parties')
    expect(preview.totalRows).toBe(2)
    expect(preview.validCount).toBe(1)
    expect(preview.errors).toHaveLength(1)
    expect(preview.errors[0]!.rowIndex).toBe(3)

    // المعاينة مش بتكتب حاجة
    const before = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM parties`).get() as { cnt: number }
    expect(preview.parties).toHaveLength(1)

    const commit = commitImport(sqlite, 1, 'admin', 'parties', { parties: preview.parties })
    expect(commit.importedCount).toBe(1)
    const after = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM parties`).get() as { cnt: number }
    expect(after.cnt).toBe(before.cnt + 1)
  })

  it('بيرفض الأصناف المكررة في نفس الملف', async () => {
    const filePath = await writeWorkbook(
      'items.xlsx',
      ['الكود', 'الاسم', 'الوحدة', 'كمية افتتاحية'],
      [
        ['IMP-DUP-1', 'قماش قطن', 'متر', 100],
        ['IMP-DUP-1', 'قماش قطن تاني', 'متر', 5]
      ]
    )
    const preview = await previewImportFile(sqlite, filePath, 'items')
    expect(preview.validCount).toBe(1)
    expect(preview.errors[0]!.error).toContain('مكرر')
  })

  it('بيستورد صنف بكمية افتتاحية كحركة مخزون', async () => {
    const filePath = await writeWorkbook(
      'items2.xlsx',
      ['الكود', 'الاسم', 'الوحدة', 'حد أدنى', 'كمية افتتاحية', 'تكلفة الوحدة'],
      [['IMP-OPEN-1', 'قماش كتان', 'متر', 10, 250, 45]]
    )
    const preview = await previewImportFile(sqlite, filePath, 'items')
    expect(preview.validCount).toBe(1)

    const commit = commitImport(sqlite, 1, 'admin', 'items', { items: preview.items })
    expect(commit.importedCount).toBe(1)

    const item = sqlite
      .prepare(`SELECT id, current_qty_int AS qty FROM items WHERE sku = 'IMP-OPEN-1'`)
      .get() as { id: number; qty: number } | undefined
    expect(item).toBeDefined()
    expect(item!.qty).toBe(250 * 1000)
  })

  it('بيحدّث الأرصدة الافتتاحية للأطراف الموجودة بس', async () => {
    const partyId = Number(
      sqlite
        .prepare(
          `INSERT INTO parties (party_role, code, party_type, name, normalized_name, created_at)
           VALUES ('customer', 'P-100', 'company', 'شركة الأمل', 'شركه الامل', ?)`
        )
        .run(new Date().toISOString()).lastInsertRowid
    )

    const filePath = await writeWorkbook(
      'balances.xlsx',
      ['كود الطرف', 'الرصيد', 'النوع'],
      [
        ['P-100', 1500.5, 'debit'],
        ['P-999', 200, 'credit']
      ]
    )
    const preview = await previewImportFile(sqlite, filePath, 'opening_balances')
    expect(preview.validCount).toBe(1)
    expect(preview.errors).toHaveLength(1)

    const commit = commitImport(sqlite, 1, 'admin', 'opening_balances', {
      openingBalances: preview.openingBalances
    })
    expect(commit.importedCount).toBe(1)

    const row = sqlite
      .prepare(`SELECT opening_balance_int AS balance, opening_balance_type AS type FROM parties WHERE id = ?`)
      .get(partyId) as { balance: number; type: string }
    expect(row.balance).toBe(1_500.5 * 10000)
    expect(row.type).toBe('debit')
  })
})

describe('قفل الشاشة بعد خمول', () => {
  function sessionFor(userId: number): AppSessionInfo {
    return {
      userId,
      username: 'tester',
      fullName: 'مستخدم اختبار',
      role: 'admin',
      mustChangePassword: false,
      appVersion: '1.0.0',
      dbPath,
      lastBackupAt: null
    }
  }

  it('بيقفل ويفتح بكلمة السر، وبيرفض الغلط', () => {
    const userId = Number(
      (sqlite.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get() as { id: number }).id
    )
    sqlite
      .prepare(`UPDATE users SET password_hash = ? WHERE id = ?`)
      .run(hashPassword('secret123'), userId)

    const session = sessionFor(userId)
    lockSession(sqlite, session)
    expect(isSessionLocked()).toBe(true)

    expect(() => unlockSession(sqlite, session, 'wrong')).toThrow()
    expect(isSessionLocked()).toBe(true)

    const res = unlockSession(sqlite, session, 'secret123')
    expect(res.forcedLogout).toBe(false)
    expect(isSessionLocked()).toBe(false)
  })

  it('بعد 5 محاولات غلط بيطرد لشاشة الدخول', () => {
    const userId = Number(
      (sqlite.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get() as { id: number }).id
    )
    sqlite
      .prepare(`UPDATE users SET password_hash = ? WHERE id = ?`)
      .run(hashPassword('secret123'), userId)

    const session = sessionFor(userId)
    lockSession(sqlite, session)
    for (let i = 0; i < 4; i++) {
      expect(() => unlockSession(sqlite, session, 'wrong')).toThrow()
    }
    const res = unlockSession(sqlite, session, 'wrong')
    expect(res.forcedLogout).toBe(true)
    expect(isSessionLocked()).toBe(false)
  })
})

describe('ربح أمر الإنتاج قبل تحميل التكلفة', () => {
  it('بيرجع «غير معروف» بدل صفر لحد ما التكلفة الفعلية تتحمل', () => {
    const customerId = insertCustomer('C-902', 'عميل تكلفة')
    const orderId = insertProductionOrder({
      orderNumber: 'PO-PROFIT-1',
      customerId,
      status: 'in_progress',
      dueDate: '2026-12-31'
    })

    const before = listProductionOrders(sqlite, 'admin').find((o) => o.id === orderId)
    expect(before).toBeDefined()
    expect(before!.actualCostInt).toBe(0)
    expect(before!.profitKnown).toBe(false)
    expect(before!.profitInt).toBeNull()
    expect(before!.profitMarginPctInt).toBeNull()

    sqlite.prepare(`UPDATE production_orders SET actual_cost_int = 40000, selling_price_int = 55000 WHERE id = ?`).run(orderId)

    const after = listProductionOrders(sqlite, 'admin').find((o) => o.id === orderId)
    expect(after!.profitKnown).toBe(true)
    expect(after!.profitInt).toBe(15000)
  })

  it('مش بيوري الربح لدور مالوش صلاحية التكلفة', () => {
    const customerId = insertCustomer('C-903', 'عميل صلاحية')
    const orderId = insertProductionOrder({
      orderNumber: 'PO-PROFIT-2',
      customerId,
      status: 'in_progress',
      dueDate: '2026-12-31'
    })
    sqlite.prepare(`UPDATE production_orders SET actual_cost_int = 10000 WHERE id = ?`).run(orderId)

    const opRow = listProductionOrders(sqlite, 'operator').find((o) => o.id === orderId)
    expect(opRow!.profitInt).toBeNull()
    expect(opRow!.profitKnown).toBe(false)
  })
})
