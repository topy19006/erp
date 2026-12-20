import { app, dialog } from 'electron'
import type { BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { createHash } from 'crypto'
import { createReadStream, existsSync } from 'fs'
import type { UpdateInfo, UpdateDownloadedEvent, ProgressInfo } from 'electron-updater'
import type { UpdateStateDto, UpdateStatus, UpdatePrefsInput } from '@shared/contracts'
import { isNewerVersion } from '@shared/versionCompare'

/**
 * التحديث التلقائي (مهمة ٢٥).
 *
 * المسار: GitHub Releases على المستودع نفسه (topy19006/erp) — مجاني ومفيش سيرفر مدفوع.
 * electron-updater بيقرأ latest.yml من آخر Release، بينزّل مثبّت NSIS الكامل،
 * والبرنامج بيسأل المستخدم قبل التنزيل وقبل إعادة التشغيل.
 *
 * التحصين (scripts/fuse-config.cjs):
 *  - التحديث مثبّت NSIS كامل، يعني بيستبدل الـexe والـapp.asar مع بعض. الهاشات
 *    اللي جوه الـexe (asar integrity) بتتحدّث مع نفس البناء، فالقفل بيفضل شغال.
 *    ممنوع أي تحديث بيستبدل app.asar لوحده — بيتحقق من كده قبل التركيب.
 *  - قبل التركيب بيتأكد إن الـsha512 بتاع الملف المتنزّل مطابق للمانفست (latest.yml).
 *    لو البناء اتصدّر بشهادة توقيع كود، electron-updater بيضيف تحقق Authenticode
 *    تلقائياً بمجرد ضبط win.publisherName في electron-builder.yml.
 *
 * ملاحظات تشغيلية:
 *  - نسخة portable مبتقدرش تحدّث نفسها، والواجهة بتقول للمستخدم كده.
 *  - التشغيل من الكود (dev) مش بيلمس التحديثات أصلاً.
 */

const KEY_AUTO_CHECK = 'update_auto_check'
const KEY_SKIPPED_VERSION = 'update_skipped_version'
const KEY_LAST_CHECK = 'update_last_check_at'

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
const FIRST_CHECK_DELAY_MS = 45 * 1000

export interface AutoUpdateDeps {
  getWindow: () => BrowserWindow | null
  sqlite: Database.Database
  currentVersion: string
  logger?: (message: string) => void
}

export interface AutoUpdatePrefs {
  autoCheck: boolean
  skippedVersion: string | null
  lastCheckedAt: string | null
}

let deps: AutoUpdateDeps | null = null
let updater: import('electron-updater').AppUpdater | null = null
let pendingInfo: UpdateInfo | null = null
let periodicTimer: ReturnType<typeof setInterval> | null = null
let firstTimer: ReturnType<typeof setTimeout> | null = null
let promptingVersion: string | null = null
let state: UpdateStateDto = {
  status: 'idle',
  currentVersion: '',
  availableVersion: null,
  releaseNotes: null,
  progressPct: null,
  error: null,
  lastCheckedAt: null,
  hashVerified: false,
  unsupportedReason: null,
  autoCheck: true,
  skippedVersion: null
}

function log(message: string): void {
  deps?.logger?.(message)
}

function setState(patch: Partial<UpdateStateDto>): UpdateStateDto {
  state = { ...state, ...patch }
  return state
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function readSetting(sqlite: Database.Database, key: string): string | null {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value ?? null
}

function writeSetting(sqlite: Database.Database, key: string, value: string): void {
  sqlite
    .prepare(
      `INSERT INTO app_settings (key, value, unit, min, max, is_example)
       VALUES (?, ?, '', NULL, NULL, 0)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .run(key, value)
}

export function readAutoUpdatePrefs(sqlite: Database.Database): AutoUpdatePrefs {
  const skipped = (readSetting(sqlite, KEY_SKIPPED_VERSION) ?? '').trim()
  return {
    autoCheck: (readSetting(sqlite, KEY_AUTO_CHECK) ?? '1').trim() !== '0',
    skippedVersion: skipped.length > 0 ? skipped : null,
    lastCheckedAt: (readSetting(sqlite, KEY_LAST_CHECK) ?? '').trim() || null
  }
}

export function saveAutoUpdatePrefs(
  sqlite: Database.Database,
  input: UpdatePrefsInput
): AutoUpdatePrefs {
  if (typeof input.autoCheck === 'boolean') {
    writeSetting(sqlite, KEY_AUTO_CHECK, input.autoCheck ? '1' : '0')
  }
  if (input.skippedVersion !== undefined) {
    writeSetting(sqlite, KEY_SKIPPED_VERSION, (input.skippedVersion ?? '').trim())
  }
  const prefs = readAutoUpdatePrefs(sqlite)
  setState({ autoCheck: prefs.autoCheck, skippedVersion: prefs.skippedVersion })
  return prefs
}

/** سبب تعطيل التحديث التلقائي على الجهاز ده (أو null لو مدعوم). */
export function updateUnsupportedReason(): string | null {
  if (!app.isPackaged) return 'dev'
  // النسخة المحمولة (portable) بتتشغّل من ملف exe مستقل ومبتقدرش تستبدل نفسها.
  if (process.env.PORTABLE_EXECUTABLE_DIR) return 'portable'
  return null
}

function releaseNotesText(info: UpdateInfo): string | null {
  const notes = info.releaseNotes
  if (!notes) return null
  if (typeof notes === 'string') return notes.slice(0, 4000)
  const joined = notes
    .map((entry) => (typeof entry === 'string' ? entry : entry.note ?? ''))
    .filter((entry) => entry.trim().length > 0)
    .join('\n\n')
  return joined.length > 0 ? joined.slice(0, 4000) : null
}

async function sha512Base64(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('base64')))
  })
}

async function showPrompt(
  options: Electron.MessageBoxOptions
): Promise<Electron.MessageBoxReturnValue | null> {
  const win = deps?.getWindow() ?? null
  try {
    return win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
  } catch (error) {
    log(`فشل عرض رسالة التحديث: ${errorText(error)}`)
    return null
  }
}

async function promptToDownload(info: UpdateInfo): Promise<void> {
  const prefs = deps ? readAutoUpdatePrefs(deps.sqlite) : null
  if (prefs?.skippedVersion === info.version) return
  if (promptingVersion === info.version) return
  promptingVersion = info.version
  try {
    const answer = await showPrompt({
      type: 'info',
      title: 'تحديث جديد متاح',
      message: `يوجد إصدار جديد من البرنامج: ${info.version}`,
      detail:
        (releaseNotesText(info) ? `${releaseNotesText(info)}\n\n` : '') +
        'التنزيل بيحصل في الخلفية والبرنامج بيفضل شغال. بعد ما ينتهي بنسألك قبل إعادة التشغيل، والنسخة الاحتياطية بتتعمل تلقائياً قبل التحديث.',
      buttons: ['تنزيل التحديث', 'لاحقاً'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    })
    if (answer?.response === 0) await downloadAvailableUpdate()
  } finally {
    promptingVersion = null
  }
}

async function promptToInstall(version: string): Promise<void> {
  const answer = await showPrompt({
    type: 'info',
    title: 'التحديث جاهز',
    message: `الإصدار ${version} اتنزّل واتأكد من الـhash بتاعه`,
    detail:
      'إعادة التشغيل هتطبّق التحديث. قاعدة البيانات بتتنسخ احتياطياً قبل التحديث، ولو حصل أي خطأ البرنامج بيرجع للنسخة القديمة.',
    buttons: ['إعادة التشغيل والتركيب', 'لاحقاً'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  })
  if (answer?.response === 0) installDownloadedUpdate()
}

/**
 * بيتأكد إن الملف المتنزّل هو مثبّت exe كامل وإن الـsha512 مطابق للمانفست،
 * وبعدها بس يعلن إن التحديث جاهز للتركيب.
 */
async function verifyDownloadedUpdate(event: UpdateDownloadedEvent): Promise<void> {
  const downloadedFile = event.downloadedFile
  const files = event.files ?? pendingInfo?.files ?? []
  const expected = files.find((file) => typeof file.sha512 === 'string' && file.sha512.length > 0)

  if (!downloadedFile || !existsSync(downloadedFile)) {
    setState({ status: 'error', error: 'ملف التحديث المتنزّل مش موجود على القرص' })
    return
  }
  if (!downloadedFile.toLowerCase().endsWith('.exe')) {
    setState({
      status: 'error',
      error: 'التحديث لازم يكون مثبّت Windows كامل (exe) — تحديث جزئي مرفوض لحماية أقفال التحصين'
    })
    return
  }
  if (!expected?.sha512) {
    setState({ status: 'error', error: 'مانفست التحديث مفيهوش sha512 — التنزيل مرفوض' })
    return
  }

  try {
    const actual = await sha512Base64(downloadedFile)
    if (actual !== expected.sha512) {
      setState({ status: 'error', error: 'بصمة التحديث لا تطابق المانفست — تم رفض التحديث' })
      return
    }
  } catch (error) {
    setState({ status: 'error', error: `تعذر التحقق من بصمة التحديث: ${errorText(error)}` })
    return
  }

  setState({
    status: 'downloaded',
    hashVerified: true,
    progressPct: 100,
    error: null,
    availableVersion: event.version ?? pendingInfo?.version ?? state.availableVersion
  })
  log(`تحديث ${event.version} جاهز للتركيب (sha512 مطابق)`)
  await promptToInstall(event.version ?? state.availableVersion ?? '')
}

async function loadUpdater(): Promise<import('electron-updater').AppUpdater | null> {
  if (updater) return updater
  const mod = await import('electron-updater')
  const autoUpdater = mod.autoUpdater
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowDowngrade = false
  autoUpdater.allowPrerelease = false

  autoUpdater.on('checking-for-update', () => {
    setState({ status: 'checking', error: null })
  })
  autoUpdater.on('update-available', (info: UpdateInfo) => {
    pendingInfo = info
    setState({
      status: 'available',
      availableVersion: info.version,
      releaseNotes: releaseNotesText(info),
      error: null,
      lastCheckedAt: new Date().toISOString(),
      hashVerified: false
    })
    void promptToDownload(info)
  })
  autoUpdater.on('update-not-available', () => {
    setState({
      status: 'up-to-date',
      availableVersion: null,
      error: null,
      lastCheckedAt: new Date().toISOString()
    })
  })
  autoUpdater.on('download-progress', (progress: ProgressInfo) => {
    setState({ status: 'downloading', progressPct: Math.round(progress.percent) })
  })
  autoUpdater.on('update-downloaded', (event: UpdateDownloadedEvent) => {
    void verifyDownloadedUpdate(event)
  })
  autoUpdater.on('error', (error: Error) => {
    setState({ status: 'error', error: errorText(error) })
  })

  updater = autoUpdater
  return updater
}

export function getUpdateState(): UpdateStateDto {
  if (!deps) return state
  const prefs = readAutoUpdatePrefs(deps.sqlite)
  const reason = updateUnsupportedReason()
  return {
    ...state,
    currentVersion: deps.currentVersion,
    autoCheck: prefs.autoCheck,
    skippedVersion: prefs.skippedVersion,
    unsupportedReason: reason,
    status: reason && state.status === 'idle' ? 'unsupported' : state.status
  }
}

export async function checkForUpdates(): Promise<UpdateStateDto> {
  const reason = updateUnsupportedReason()
  if (reason) {
    setState({ status: 'unsupported', unsupportedReason: reason })
    return getUpdateState()
  }
  if (!deps) return state

  setState({ status: 'checking', error: null })
  try {
    const autoUpdater = await loadUpdater()
    if (!autoUpdater) return getUpdateState()
    const result = await autoUpdater.checkForUpdates()
    const now = new Date().toISOString()
    writeSetting(deps.sqlite, KEY_LAST_CHECK, now)
    if (!result) {
      setState({ status: 'up-to-date', lastCheckedAt: now })
    } else if (isNewerVersion(result.updateInfo.version, deps.currentVersion)) {
      // الحدث update-available بيحدّث الحالة، بس لو سبق الحدث الفحص بنثبّتها هنا كمان.
      setState({
        status: state.status === 'available' ? 'available' : state.status,
        availableVersion: result.updateInfo.version,
        lastCheckedAt: now
      })
    } else {
      setState({ status: 'up-to-date', availableVersion: null, lastCheckedAt: now })
    }
  } catch (error) {
    setState({ status: 'error', error: errorText(error) })
    log(`فحص التحديث فشل: ${errorText(error)}`)
  }
  return getUpdateState()
}

export async function downloadAvailableUpdate(): Promise<UpdateStateDto> {
  const autoUpdater = updater
  if (!autoUpdater) return getUpdateState()
  if (state.status !== 'available' && state.status !== 'error') return getUpdateState()
  setState({ status: 'downloading', progressPct: 0, error: null })
  try {
    await autoUpdater.downloadUpdate()
  } catch (error) {
    setState({ status: 'error', error: errorText(error) })
  }
  return getUpdateState()
}

export function installDownloadedUpdate(): void {
  if (state.status !== 'downloaded') return
  const autoUpdater = updater
  if (!autoUpdater) return
  log('إعادة التشغيل لتركيب التحديث')
  // isSilent=false، isForceRunAfter=true: المثبّت يشتغل بهدوء والبرنامج يفتح تاني.
  setImmediate(() => autoUpdater.quitAndInstall(false, true))
}

/**
 * تشغيل المتابعة: أول فحص بعد ٤٥ ثانية (عشان ما يعطّلش الإقلاع)، وبعدها كل ٦ ساعات.
 * الفحص التلقائي بيتخطّى لو المستخدم قافله أو لو الإصدار اللي رفضه لسه هو المتاح.
 */
export function initAutoUpdate(options: AutoUpdateDeps): void {
  deps = options
  const prefs = readAutoUpdatePrefs(options.sqlite)
  state = {
    ...state,
    currentVersion: options.currentVersion,
    autoCheck: prefs.autoCheck,
    skippedVersion: prefs.skippedVersion,
    lastCheckedAt: prefs.lastCheckedAt
  }

  const reason = updateUnsupportedReason()
  if (reason) {
    setState({ status: 'unsupported', unsupportedReason: reason })
    return
  }

  if (!prefs.autoCheck) return

  firstTimer = setTimeout(() => {
    void checkForUpdates()
  }, FIRST_CHECK_DELAY_MS)

  periodicTimer = setInterval(() => {
    void checkForUpdates()
  }, CHECK_INTERVAL_MS)
}

export function disposeAutoUpdate(): void {
  if (firstTimer) clearTimeout(firstTimer)
  if (periodicTimer) clearInterval(periodicTimer)
  firstTimer = null
  periodicTimer = null
  deps = null
}

/** للاختبارات فقط: تصفير الحالة بين الاختبارات. */
export function resetAutoUpdateStateForTests(): void {
  disposeAutoUpdate()
  updater = null
  pendingInfo = null
  promptingVersion = null
  state = {
    status: 'idle' as UpdateStatus,
    currentVersion: '',
    availableVersion: null,
    releaseNotes: null,
    progressPct: null,
    error: null,
    lastCheckedAt: null,
    hashVerified: false,
    unsupportedReason: null,
    autoCheck: true,
    skippedVersion: null
  }
}
