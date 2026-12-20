import { app, BrowserWindow, dialog, ipcMain, session } from 'electron'
import log from 'electron-log'
import { join } from 'path'
import { existsSync, mkdirSync, readFileSync } from 'fs'
// Inline `is.dev` to avoid @electron-toolkit/utils being bundled inline
// (which causes "Cannot read isPackaged of undefined" when ELECTRON_RUN_AS_NODE is set)
const is = { dev: !app.isPackaged }
import type Database from 'better-sqlite3'
import { APP_ID, APP_NAME, APP_VERSION } from '@shared/constants'
import type { AppSessionInfo } from '@shared/contracts'
import { openDatabase, ensureSchemaAndIndexes } from './db/client'
import { seedDatabaseIfEmpty } from './db/seed'
import { runStartupMigrations } from './db/migrations'
import {
  createDatabaseBackup,
  getBackupDirectory,
  getBackupHealth,
  shouldRunDailyBackup
} from './services/backup'
import { runIntegrityCheck, shouldRunScheduledIntegrityCheck } from './modules/system/service'
import { registerClientIpcHandlers, registerIpcHandlers, registerNetworkLocalHandlers } from './ipc/handlers'
import type { HandlerContext } from './ipc/types'
import { networkConfigPath, readNetworkConfig, type NetworkConfig } from './network/config'
import { startBackupScheduler, type BackupSchedulerHandle } from './services/backupSchedule'
import { initAutoUpdate, disposeAutoUpdate } from './services/autoUpdate'
import { startNetworkServer, type NetworkServerHandle } from './network/server'
import { createNetworkConnection, type NetworkConnection } from './network/connection'
import { materializeRemoteFile, withLocalFilePath } from './network/files'
import { configureMachineIdentity, warmMachineFingerprint } from './services/machineFingerprint'
import { defaultTrialStorages, openTrialState } from './services/trialGuard'
import { allIpcHandlers } from './ipc/handlers/index'

// Rotating local log file (5 MB max per file)
log.transports.file.level = 'info'
log.transports.file.maxSize = 5 * 1024 * 1024

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
  app.exit(0)
}

let mainWindow: BrowserWindow | null = null
let activeSqlite: Database.Database | null = null
let activeBackupDir = ''
let currentSession: AppSessionInfo | null = null
let isQuitting = false
let networkServer: NetworkServerHandle | null = null
let networkConfig: NetworkConfig | null = null
let networkConnection: NetworkConnection | null = null
let backupScheduler: BackupSchedulerHandle | null = null

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1366,
    height: 840,
    minWidth: 1100,
    minHeight: 700,
    title: APP_NAME,
    frame: false,
    show: false,
    backgroundColor: '#f7f9fb',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  })

  win.on('ready-to-show', () => {
    win.show()
  })

  // Renderer failures should be visible in the local application log instead of leaving a blank window.
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedUrl) => {
    log.error(`Renderer load failed (${errorCode}) for ${validatedUrl}: ${errorDescription}`)
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    log.error(`Renderer process exited: ${details.reason} (exit ${details.exitCode})`)
  })
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) log.warn(`Renderer console [${sourceId}:${line}]: ${message}`)
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

/**
 * هل الجهاز ده عليه ترخيص أو تجربة اتكتبت بالبصمة القديمة (قطعة واحدة)؟
 * لو أيوه، بنتبنّى البصمة القديمة كهوية الجهاز عشان ملف الترخيص وبيانات
 * التجربة يفضلوا صالحين بعد التحديث بدل ما يتقفلوا كأنهم تلاعب.
 */
function hasLegacyIdentity(
  legacyFingerprint: string,
  licensePath: string,
  userDataDir: string
): boolean {
  try {
    if (existsSync(licensePath)) {
      const parsed = JSON.parse(readFileSync(licensePath, 'utf8')) as {
        payload?: { machineFingerprint?: string }
      }
      if (parsed?.payload?.machineFingerprint === legacyFingerprint) return true
    }
  } catch {
    // ملف ترخيص تالف — مش دليل على نسخة قديمة
  }
  try {
    return defaultTrialStorages(userDataDir).some((storage) => {
      const raw = storage.read()
      return raw ? openTrialState(raw, legacyFingerprint) !== null : false
    })
  } catch {
    return false
  }
}

app.setAppUserModelId(APP_ID)

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

process.on('uncaughtException', (err) => {
  log.error('Uncaught exception:', err)
})

process.on('unhandledRejection', (reason) => {
  log.error('Unhandled rejection:', reason)
})

app.whenReady().then(async () => {
  try {
    const contentSecurityPolicy = is.dev
      ? "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' http://localhost:* ws://localhost:*; object-src 'none';"
      : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; object-src 'none';"
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [contentSecurityPolicy]
        }
      })
    })

    const userDataDir = app.getPath('userData')
    const dataDir = join(userDataDir, 'data')
    const defaultBackupDir = join(userDataDir, 'backups')
    mkdirSync(dataDir, { recursive: true })
    mkdirSync(defaultBackupDir, { recursive: true })

    const dbPath = join(dataDir, 'allam.db')
    const licensePath = join(userDataDir, 'license.lic')

    // هوية الجهاز: بصمة مركّبة (لوحة + هارد + ماك) بتتثبت في machine-id.json عشان
    // تغيير قطعة واحدة ما يقفلش الترخيص على العميل. الأجهزة اللي اشتغلت بنسخة
    // قديمة (بصمة قطعة واحدة) بتتبنّى بصمتها القديمة بدل ما تتقفل بعد التحديث.
    configureMachineIdentity({
      anchorPath: join(userDataDir, 'machine-id.json'),
      legacyProbe: (legacyFingerprint) =>
        hasLegacyIdentity(legacyFingerprint, licensePath, userDataDir)
    })
    // قراءة السيريالات في الخلفية — أول طلب ترخيص بيوصل بعد فتح النافذة
    warmMachineFingerprint()

    // أزرار النافذة (شريط العنوان المخصص) — لازم تتسجل في كل الأوضاع،
    // حتى شاشة الإعداد الأولى وقبل تسجيل الدخول.
    ipcMain.on('window:minimize', () => mainWindow?.minimize())
    ipcMain.on('window:maximize', () => {
      if (!mainWindow) return
      if (mainWindow.isMaximized()) mainWindow.unmaximize()
      else mainWindow.maximize()
    })
    ipcMain.on('window:close', () => mainWindow?.close())

    // وضع الشبكة (حل 26): محلي افتراضياً — نفس السلوك القديم بالحرف.
    networkConfig = readNetworkConfig(userDataDir)

    /**
     * سياق الأوامر المحلية: إعداد الشبكة وحالة الاتصال بتتنفذ على الجهاز نفسه
     * قبل وجود قاعدة بيانات (أول تشغيل) وقبل تسجيل الدخول (جهاز عميل).
     * الأوامر دي مش بتلمس sqlite خالص.
     */
    const localContext = (connection: NetworkConnection | null): HandlerContext => ({
      sqlite: null as unknown as Database.Database,
      dbPath: '',
      backupDir: defaultBackupDir,
      licensePath: '',
      getMainWindow: () => mainWindow,
      getSession: () => currentSession,
      setSession: (s) => {
        currentSession = s
      },
      userDataDir,
      networkStats: () => networkServer?.stats() ?? null,
      networkConnection: connection
        ? {
            retryNow: () => connection.retryNow(),
            status: () => connection.status()
          }
        : undefined
    })

    // أول تشغيل: مفيش network.json. البرنامج بيسأل: الجهاز ده رئيسي ولا عميل؟
    if (!existsSync(networkConfigPath(userDataDir))) {
      registerNetworkLocalHandlers(localContext(null))
      mainWindow = createMainWindow()
      log.info(`${APP_NAME} v${APP_VERSION} first run: waiting for network setup`)
      return
    }

    if (networkConfig.mode === 'client') {
      // جهاز تاني: مفيش قاعدة بيانات محلية. كل أمر بيتنفذ على الجهاز الرئيسي.
      if (!networkConfig.serverUrl || !networkConfig.token) {
        // إعداد ناقص: نرجّع شاشة الإعداد بدل ما البرنامج يقفل.
        log.warn('Client mode without server address/token: opening setup screen')
        registerNetworkLocalHandlers(localContext(null))
        mainWindow = createMainWindow()
        return
      }
      const connection = createNetworkConnection({
        serverUrl: networkConfig.serverUrl,
        token: networkConfig.token,
        onStatus: (status) => {
          mainWindow?.webContents.send('network:connection-status', status)
        }
      })
      networkConnection = connection
      registerClientIpcHandlers(localContext(connection), {
        call: async (channel, input) => {
          const outcome = await connection.call(channel, input)
          if (!outcome.file) return outcome.result
          // الأمر كتب ملف على الجهاز الرئيسي (تصدير/طباعة): المستخدم بيحفظه
          // على جهازه هو، وبنرجع له مساره.
          const saved = await materializeRemoteFile(() => mainWindow, outcome.file)
          if (saved.canceled) return { canceled: true }
          if (saved.printed || !saved.filePath) return { canceled: false }
          return withLocalFilePath(outcome.result, saved.filePath)
        }
      })
      mainWindow = createMainWindow()
      connection.start()
      log.info(`${APP_NAME} v${APP_VERSION} started as client → ${networkConfig.serverUrl}`)
      return
    }

    const { sqlite } = openDatabase(dbPath)
    activeSqlite = sqlite
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)

    activeBackupDir = getBackupDirectory(sqlite, defaultBackupDir)
    await runStartupMigrations(sqlite, activeBackupDir)

    if (shouldRunDailyBackup(sqlite)) {
      await createDatabaseBackup(sqlite, activeBackupDir, 'daily')
    }

    // فحص دوري لسلامة قاعدة البيانات: لو آخر فحص بقى قديم بيتعمل فحص سريع عند الإقلاع
    // ونتيجته بتتسجل، والفشل بيتكتب في السجل المحلي.
    if (shouldRunScheduledIntegrityCheck(sqlite)) {
      const check = runIntegrityCheck(sqlite, null, 'startup', 'quick')
      if (!check.ok) {
        log.error(`DB integrity check failed at startup: ${check.message}`)
      }
      const health = getBackupHealth(sqlite, activeBackupDir)
      for (const problem of health.problems) {
        if (problem.severity === 'danger') {
          log.warn(`Backup problem: ${problem.code}`)
        }
      }
    }

    const serverCtx: HandlerContext = {
      sqlite,
      dbPath,
      backupDir: defaultBackupDir,
      licensePath,
      getMainWindow: () => mainWindow,
      getSession: () => currentSession,
      setSession: (s) => {
        currentSession = s
      },
      userDataDir,
      networkStats: () => networkServer?.stats() ?? null
    }
    registerIpcHandlers(serverCtx)
    // أوامر إعداد الشبكة وحالة الاتصال بتتنفذ محلياً في كل الأوضاع.
    registerNetworkLocalHandlers(serverCtx)

    if (networkConfig.mode === 'server') {
      if (!networkConfig.token) {
        throw new Error('وضع الجهاز الرئيسي محتاج سر اتصال في network.json')
      }
      networkServer = await startNetworkServer({
        sqlite,
        defs: allIpcHandlers(),
        host: networkConfig.host,
        port: networkConfig.port,
        token: networkConfig.token,
        dbPath,
        backupDir: defaultBackupDir,
        licensePath,
        appVersion: APP_VERSION
      })
      log.info(`Network server listening on ${networkServer.url}`)
    }

    mainWindow = createMainWindow()

    // النسخ الاحتياطي المجدول: فحص أول بعد الإقلاع وبعدها كل دقيقة (الميعاد نفسه من الإعدادات).
    backupScheduler = startBackupScheduler({
      sqlite,
      defaultBackupDir: activeBackupDir,
      onRun: (entry) => {
        log.info(`Scheduled backup created: ${entry.filePath} (integrity=${entry.integrityOk})`)
      },
      onError: (error) => log.error('Scheduled backup failed:', error)
    })

    // التحديث التلقائي: فحص أول بعد ٤٥ ثانية وبعدها كل ٦ ساعات (بيتقفل من الإعدادات).
    initAutoUpdate({
      getWindow: () => mainWindow,
      sqlite,
      currentVersion: APP_VERSION,
      logger: (message) => log.info(`[updater] ${message}`)
    })

    log.info(`${APP_NAME} v${APP_VERSION} started. DB: ${dbPath}`)
  } catch (err) {
    log.error('Startup failed:', err)
    dialog.showErrorBox(
      'خطأ في تشغيل النظام',
      `تعذر تشغيل ${APP_NAME}:\n${err instanceof Error ? err.message : String(err)}`
    )
    app.exit(1)
  }
})

app.on('before-quit', async (event) => {
  if (isQuitting || !activeSqlite) return
  isQuitting = true
  event.preventDefault()
  try {
    networkConnection?.stop()
    backupScheduler?.stop()
    backupScheduler = null
    disposeAutoUpdate()
    if (networkServer) await networkServer.close()
    const dir = getBackupDirectory(activeSqlite, activeBackupDir)
    await createDatabaseBackup(activeSqlite, dir, 'shutdown')
    activeSqlite.pragma('wal_checkpoint(TRUNCATE)')
    activeSqlite.close()
  } catch (err) {
    log.error('Shutdown backup failed:', err)
  } finally {
    app.exit(0)
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
