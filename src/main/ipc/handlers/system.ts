import type Database from 'better-sqlite3'
import type { IpcHandlerDef } from '../registry'
import { command, publicCommand, publicQuery, query } from '../registry'
import { dialog, app } from 'electron'
import { z } from 'zod'
import {
  ActivateLicenseCodeSchema,
  ActivateLicenseSchema,
  OfflineUpdateSchema,
  RestoreBackupSchema
} from '@shared/contracts'
import { APP_VERSION, ROLES } from '@shared/constants'
import { listRolePermissions, saveRolePermission } from '@main/modules/auth/service'
import { exportAuditLogsExcel, exportBackupToPath, getCompanyBranding, getLoginHistory, getSystemHealth, listIntegrityChecks, queryAuditLogs, runDatabaseMaintenance, runIntegrityCheck } from '@main/modules/system/service'
import { listDeletedRecords, restoreDeletedRecord } from '@main/modules/system/recycleBin'
import { createDatabaseBackup, getBackupDirectory, getBackupHealth, getBackupKeyFile, listBackups, restoreDatabaseBackup } from '@main/services/backup'
import { ensureBackupKey } from '@main/services/backupCrypto'
import {
  importBundledLicenseWithDiagnostics,
  loadLicenseFromFile,
  loadLicenseOrStartTrial,
  saveAndVerifyLicenseFile
} from '@main/services/license'
import { defaultTrialStorages, resolveTrialStatus } from '@main/services/trialGuard'
import {
  activateWithCode,
  detachCloudLicense,
  getLicensePlans,
  resolveCloudLicenseStatus
} from '@main/services/cloudLicense'
import { applyOfflineUpdate, loadUpdatePackageFromFile } from '@main/services/updater'
import { writeAuditLog } from '@main/services/audit'
import { bundledLicenseDirs } from '@main/services/licenseDirs'
import { dirname, join } from 'path'
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { saveDialog } from '@main/services/saveFile'

/** مخطط تحقق لأمر SystemAuditLogsInput */
const SystemAuditLogsInput =   z
  .object({
  userId: z.number().int().positive().optional(),
  action: z.string().optional(),
  tableName: z.string().optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
  search: z.string().optional(),
  limit: z.number().int().positive().optional()
  })

/** مخطط تحقق لأمر SystemExportAuditInput */
const SystemExportAuditInput =   z
  .object({
  userId: z.number().int().positive().optional(),
  action: z.string().optional(),
  tableName: z.string().optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
  search: z.string().optional()
  })

/** مخطط تحقق لأمر SystemRolePermissionsInput */
const SystemRolePermissionsInput = z.object({ roleName: z.enum(ROLES).optional() })

/** مخطط تحقق لأمر SystemSaveRolePermissionInput */
const SystemSaveRolePermissionInput =   z
  .object({
  roleName: z.enum(ROLES),
  moduleKey: z.string().min(1),
  canView: z.boolean(),
  canCreate: z.boolean(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
  canApprove: z.boolean(),
  canExport: z.boolean()
  })

/** مخطط تحقق لأمر SystemLoginHistoryInput */
const SystemLoginHistoryInput = z.object({ limit: z.number().int().positive().optional() })

/** مخطط تحقق لأمر SystemRecycleBinInput */
const SystemRecycleBinInput = z.object({
  table: z.string().min(1).max(60).optional(),
  search: z.string().max(120).optional()
})

/** مخطط تحقق لأمر SystemRestoreRecordInput */
const SystemRestoreRecordInput = z.object({
  table: z.string().min(1).max(60),
  recordId: z.number().int().positive()
})


/** عدد أيام السماح في الترخيص كما هو مضبوط في الإعدادات. */
function getGraceDaysFromSettings(sqlite: Database.Database): number {
  const row = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = 'license_grace_days'`)
    .get() as { value: string } | undefined
  const parsed = row ? Number(row.value) : 7
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 7
}

/**
 * تسجيل محاولة تلاعب في السيرفر (best-effort) عشان تبان في لوحة التراخيص.
 * مش بيوقف البرنامج لو النت مقطوع.
 */
async function reportTrialTamper(kind: string, detail: string): Promise<void> {
  try {
    const { LICENSE_API_BASE, LICENSE_CLIENT_KEY } = await import('@shared/licenseConfig')
    const { getMachineFingerprint } = await import('@main/services/license')
    await fetch(`${LICENSE_API_BASE}/v1/tamper`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': LICENSE_CLIENT_KEY },
      body: JSON.stringify({ fingerprint: getMachineFingerprint(), kind, detail }),
      signal: AbortSignal.timeout(5000)
    })
  } catch {
    // مفيش نت — المحاولة هتتسجل لما النت يرجع (والسيرفر كمان بيمنع تجربة تانية)
  }
}

/**
 * أماكن تدوير ترخيص التثبيت: ملف `license.lic` جوه مجلد البرنامج أو جوار الـexe.
 * ده بيخلّي النسخة اللي جاية من المورد تتفعّل من غير أي خطوة يدوية.
 */
/** آخر نتيجة تشخيص لقراءة الترخيص المدموج — بتتعرض في شاشة التفعيل. */
interface BundledLicenseDiagnostics {
  licensePath: string
  alreadyInstalled: boolean
  attempts: Array<{ dir: string; file: string; found: boolean; outcome: string; status?: string }>
  searchDirs: string[]
  resourcesPath: string | null
  execPath: string
  portableDir: string | null
  isPackaged: boolean
  platform: string
  checkedAt: string
}

let lastBundledDiagnostics: BundledLicenseDiagnostics | null = null

function recordBundledDiagnostics(
  result: import('@main/services/license').BundledLicenseResult,
  licensePath: string,
  searchDirs: string[]
): void {
  const diagnostics: BundledLicenseDiagnostics = {
    licensePath,
    alreadyInstalled: result.alreadyInstalled,
    attempts: result.attempts.map((a) => ({
      dir: a.dir,
      file: a.file,
      found: a.found,
      outcome: a.outcome,
      status: a.status
    })),
    searchDirs,
    resourcesPath: (() => {
      try {
        return process.resourcesPath ?? null
      } catch {
        return null
      }
    })(),
    execPath: process.execPath,
    portableDir: process.env.PORTABLE_EXECUTABLE_DIR ?? null,
    isPackaged: (() => {
      try {
        return app.isPackaged
      } catch {
        return false
      }
    })(),
    platform: process.platform,
    checkedAt: new Date().toISOString()
  }
  lastBundledDiagnostics = diagnostics
  // ملف تشخيص جنب بيانات البرنامج: لو العميل قال «الترخيص مش بيتقرأ» نطلب
  // الملف ده ونعرف بالظبط جرّبنا إيه. فشل الكتابة مش مشكلة.
  try {
    const file = join(app.getPath('userData'), 'license-diag.json')
    writeFileSync(file, JSON.stringify(diagnostics, null, 2), 'utf8')
  } catch {
    // مش مشكلة
  }
}

/** أيام النسخة التجريبية على الجهاز (0 = مفيش تجربة، لازم ملف ترخيص). */
function getTrialDaysFromSettings(sqlite: Database.Database): number {
  const row = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = 'license_trial_days'`)
    .get() as { value: string } | undefined
  const parsed = row ? Number(row.value) : 30
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 30
}

/** أوامر system. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function systemHandlers(): IpcHandlerDef[] {
  return [
    query({
      channel: 'backup:list',
      handler: ({ ctx }) => {
        return listBackups(ctx.sqlite)
      }
    }),
    query({
      channel: 'backup:create',
      handler: async ({ ctx, session }) => {
        const targetDir = getBackupDirectory(ctx.sqlite, ctx.backupDir)
        const entry = await createDatabaseBackup(ctx.sqlite, targetDir, 'manual')
        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: 'CREATE_BACKUP',
          tableName: 'backup_log',
          recordId: String(entry.id),
          newValue: entry
        })
        return entry
      }
    }),
    command({
      channel: 'backup:restore',
      input: RestoreBackupSchema,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const targetDir = getBackupDirectory(ctx.sqlite, ctx.backupDir)
        const res = await restoreDatabaseBackup(ctx.sqlite, ctx.dbPath, targetDir, parsed.backupId)
        app.relaunch()
        app.exit(0)
        return { success: true, safetyBackupPath: res.safetyBackupPath }
      }
    }),
    command({
      channel: 'system:audit-logs',
      input: SystemAuditLogsInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        const parsed = input
        return queryAuditLogs(ctx.sqlite, parsed)
      }
    }),
    command({
      channel: 'system:export-audit',
      input: SystemExportAuditInput,
      emptyInputIsValid: true,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await saveDialog(ctx, win, {
          title: 'تصدير سجل التدقيق',
          defaultPath: `audit-log-${new Date().toISOString().slice(0, 10)}.xlsx`,
          filters: [{ name: 'Excel', extensions: ['xlsx'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportAuditLogsExcel(ctx.sqlite, parsed, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    query({
      channel: 'system:health',
      handler: ({ ctx }) => {
        return getSystemHealth(ctx.sqlite)
      }
    }),
    query({
      channel: 'backup:health',
      handler: ({ ctx }) => {
        return getBackupHealth(ctx.sqlite, ctx.backupDir)
      }
    }),
    query({
      channel: 'backup:export-key',
      handler: async ({ ctx, session }) => {
        const win = ctx.getMainWindow()
        const keyPath = getBackupKeyFile(ctx.sqlite, ctx.backupDir)
        const { key } = ensureBackupKey(keyPath)
        const res = await saveDialog(ctx, win, {
          title: 'حفظ نسخة من مفتاح تشفير النسخ',
          defaultPath: `allam-backup-key-${new Date().toISOString().slice(0, 10)}.key`,
          filters: [{ name: 'Backup Key', extensions: ['key'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        writeFileSync(res.filePath, key, { mode: 0o600 })
        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: 'EXPORT_BACKUP_KEY',
          tableName: 'backup_log',
          recordId: res.filePath
        })
        return { canceled: false, filePath: res.filePath }
      }
    }),
    query({
      channel: 'system:integrity-check',
      handler: ({ ctx, session }) => {
        return runIntegrityCheck(ctx.sqlite, session.userId, 'manual', 'quick')
      }
    }),
    query({
      channel: 'system:integrity-history',
      handler: ({ ctx }) => listIntegrityChecks(ctx.sqlite, 10)
    }),
    command({
      channel: 'system:recycle-bin',
      input: SystemRecycleBinInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => listDeletedRecords(ctx.sqlite, input)
    }),
    command({
      channel: 'system:restore-record',
      input: SystemRestoreRecordInput,
      handler: ({ ctx, session, input }) =>
        restoreDeletedRecord(ctx.sqlite, session.userId, input.table, input.recordId)
    }),
    query({
      channel: 'system:export-backup-to',
      handler: async ({ ctx, session }) => {
        const win = ctx.getMainWindow()
        const res = await saveDialog(ctx, win, {
          title: 'حفظ نسخة احتياطية في مسار خارجي',
          defaultPath: `allam-erp-backup-${new Date().toISOString().slice(0, 10)}.db`,
          filters: [{ name: 'SQLite Database', extensions: ['db', 'sqlite'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        const out = await exportBackupToPath(ctx.sqlite, session.userId, res.filePath)
        return { canceled: false, filePath: out.filePath, sizeBytes: out.sizeBytes }
      }
    }),
    command({
      channel: 'system:role-permissions',
      input: SystemRolePermissionsInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        const parsed = input
        return listRolePermissions(ctx.sqlite, parsed.roleName)
      }
    }),
    command({
      channel: 'system:save-role-permission',
      input: SystemSaveRolePermissionInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveRolePermission(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'system:db-maintenance',
      handler: ({ ctx, session }) => {
        return runDatabaseMaintenance(ctx.sqlite, session.userId)
      }
    }),
    command({
      channel: 'system:login-history',
      input: SystemLoginHistoryInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getLoginHistory(ctx.sqlite, parsed.limit)
      }
    }),
    query({
      channel: 'system:branding',
      handler: ({ ctx }) => {
        return getCompanyBranding(ctx.sqlite)
      }
    }),
    publicQuery({
      // أسعار الخطط من السيرفر (كاش ٦ ساعات) — الواجهة بتستخدم الأرقام
      // المحفوظة جواها لو رجعت null.
      channel: 'license:get-plans',
      handler: () => getLicensePlans()
    }),
    publicQuery({
      // تشخيص قراءة الترخيص المدموج: المسارات اللي جرّبناها ونتيجة كل واحد.
      // بيظهر في شاشة التفعيل عشان أي فشل يبقى مفهوم بدل شاشة تفعيل صامتة.
      channel: 'license:diagnostics',
      handler: () => lastBundledDiagnostics
    }),
    publicQuery({
      channel: 'license:status',
      handler: async ({ ctx }) => {
        const graceDays = getGraceDaysFromSettings(ctx.sqlite)
        const trialDays = getTrialDaysFromSettings(ctx.sqlite)

        // ترخيص جاي مع التثبيت؟ بيتنسخ لمكانه الدائم ويتفعّل من غير أي سؤال.
        const searchDirs = bundledLicenseDirs()
        const bundledResult = importBundledLicenseWithDiagnostics(
          ctx.licensePath,
          searchDirs,
          graceDays
        )
        recordBundledDiagnostics(bundledResult, ctx.licensePath, searchDirs)
        if (bundledResult.status) return bundledResult.status

        // ترخيص سحابي متفعّل؟ القرار بيتاخد من السيرفر (نبضة كل ٧ أيام) + الملف الموقّع محليًا.
        const cloud = await resolveCloudLicenseStatus({
          licensePath: ctx.licensePath,
          graceDays,
          appVersion: APP_VERSION
        })
        if (cloud) return cloud

        // ملف ترخيص موقّع؟ هو الأولوية.
        if (existsSync(ctx.licensePath)) {
          return loadLicenseFromFile(ctx.licensePath, graceDays)
        }

        // النسخة التجريبية المحصّنة: ١٤ يوم، تجربة واحدة لكل جهاز،
        // بتقفل لو الساعة رجعت لورا أو بياناتها اتعدلت/اتمسحت.
        const trial = await resolveTrialStatus({
          storages: defaultTrialStorages(app.getPath('userData')),
          trialDays,
          now: new Date(),
          allowNetwork: Boolean(app.isPackaged) || process.env.ALLAM_TRIAL_NETWORK === '1',
          onTamper: (kind, detail) => {
            void reportTrialTamper(kind, detail)
          }
        })
        if (trial) return trial

        return loadLicenseOrStartTrial(
          ctx.licensePath,
          join(dirname(ctx.licensePath), 'trial.json'),
          trialDays,
          graceDays
        )
      }
    }),
    publicCommand({
      channel: 'license:activate-code',
      input: ActivateLicenseCodeSchema,
      handler: async ({ ctx, input }) => {
        const result = await activateWithCode({
          licensePath: ctx.licensePath,
          code: input.code,
          appVersion: APP_VERSION
        })
        writeAuditLog(ctx.sqlite, {
          userId: ctx.getSession()?.userId ?? null,
          action: 'ACTIVATE_LICENSE_CODE',
          tableName: 'license',
          recordId: result.status?.machineFingerprint ?? '',
          newValue: { ok: result.ok, error: result.error ?? null }
        })
        return result
      }
    }),
    publicCommand({
      channel: 'license:activate',
      input: ActivateLicenseSchema,
      handler: ({ ctx, input }) => {
        const parsed = input
        const graceDays = getGraceDaysFromSettings(ctx.sqlite)
        // ملف أوفلاين جديد بيلغي أي ربط سحابي قديم عشان المسارين ما يتلخبطوش.
        detachCloudLicense(ctx.licensePath)
        const status = saveAndVerifyLicenseFile(ctx.licensePath, parsed.licenseJson, graceDays)
        writeAuditLog(ctx.sqlite, {
          userId: ctx.getSession()?.userId ?? null,
          action: 'ACTIVATE_LICENSE',
          tableName: 'license',
          recordId: status.machineFingerprint,
          newValue: { status: status.status, allowed: status.allowed }
        })
        return status
      }
    }),
    publicQuery({
      channel: 'license:select-file',
      handler: async ({ ctx }) => {
        const win = ctx.getMainWindow()
        const openResult = await dialog.showOpenDialog(win ?? undefined!, {
          title: 'اختر ملف الترخيص',
          filters: [{ name: 'License File', extensions: ['lic', 'json'] }],
          properties: ['openFile']
        })
        if (openResult.canceled || !openResult.filePaths[0]) return null
        const raw = readFileSync(openResult.filePaths[0], 'utf8')
        const graceDays = getGraceDaysFromSettings(ctx.sqlite)
        detachCloudLicense(ctx.licensePath)
        return saveAndVerifyLicenseFile(ctx.licensePath, raw, graceDays)
      }
    }),
    command({
      channel: 'updater:run',
      input: OfflineUpdateSchema,
      emptyInputIsValid: true,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        let pkgPath = parsed.packagePath
        if (!pkgPath) {
          const win = ctx.getMainWindow()
          const picked = await dialog.showOpenDialog(win ?? undefined!, {
            title: 'اختر حزمة التحديث الأوفلاين',
            filters: [{ name: 'Update Package', extensions: ['json'] }],
            properties: ['openFile']
          })
          if (picked.canceled || !picked.filePaths[0]) {
            return {
              success: false,
              backupPath: '',
              appliedMigrations: 0,
              rolledBack: false,
              error: 'canceled'
            }
          }
          pkgPath = picked.filePaths[0]
        }

        const pkg = loadUpdatePackageFromFile(pkgPath)
        const result = await applyOfflineUpdate(ctx.dbPath, join(ctx.backupDir, 'updates'), pkg)

        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: 'OFFLINE_UPDATE',
          tableName: 'system',
          recordId: pkg.version ?? APP_VERSION,
          newValue: result
        })

        return result
      }
    }),
  ]
}
