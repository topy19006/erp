'use strict'
/**
 * ALLAM ERP — مولّد التراخيص (Electron)
 * المفتاح الخاص بيتقرا من ملف بيختاره المستخدم، بيتحفظ في
 * %APPDATA%\allam-license-maker\private.pem — ومش بيتضمن جوه الـexe أبدًا.
 */
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron')
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const core = require('./core/license-core')
const { resolvePrivateKey } = require('./core/key-source')

const KEY_FILE_NAME = 'private.pem'
const APP_TITLE = 'ALLAM ERP — مولّد التراخيص'

app.setAppUserModelId('com.allam.license.maker')

function keyFilePath() {
  return path.join(app.getPath('userData'), KEY_FILE_NAME)
}

function keyStatus() {
  const filePath = keyFilePath()
  const resolved = resolvePrivateKey(filePath)
  if (!resolved) return { hasKey: false, path: filePath }
  try {
    const info = core.readPrivateKey(resolved.pem)
    return {
      hasKey: true,
      source: resolved.source,
      path: filePath,
      fingerprint: info.fingerprint,
      matchesEmbedded: info.matchesEmbedded,
      embeddedFingerprint: core.EMBEDDED_PUBLIC_KEY_FINGERPRINT
    }
  } catch (error) {
    return {
      hasKey: false,
      broken: true,
      source: resolved.source,
      path: filePath,
      error: error && error.message ? error.message : String(error)
    }
  }
}

function storeKeyFromFile(sourcePath) {
  const pem = fs.readFileSync(sourcePath, 'utf8')
  const info = core.readPrivateKey(pem) // بيرمي رسالة عربية لو المفتاح مش صالح
  const target = keyFilePath()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, pem, { encoding: 'utf8', mode: 0o600 })
  return {
    hasKey: true,
    path: target,
    fingerprint: info.fingerprint,
    matchesEmbedded: info.matchesEmbedded,
    embeddedFingerprint: core.EMBEDDED_PUBLIC_KEY_FINGERPRINT
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1000,
    height: 800,
    minWidth: 860,
    minHeight: 660,
    title: APP_TITLE,
    backgroundColor: '#0f172a',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })
  win.once('ready-to-show', () => win.show())
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'))
  return win
}

function registerIpc() {
  ipcMain.handle('license-maker:key-status', () => keyStatus())

  ipcMain.handle('license-maker:choose-key', async (event) => {
    const current = keyStatus()
    if (current.hasKey && current.source === 'embedded') {
      return { error: 'المفتاح مدمج جوه الأداة — مش محتاج تختار ملف' }
    }
    const win = BrowserWindow.fromWebContents(event.sender)
    const picked = await dialog.showOpenDialog(win, {
      title: 'اختار ملف المفتاح الخاص (private.pem)',
      buttonLabel: 'استخدام المفتاح',
      properties: ['openFile'],
      filters: [
        { name: 'مفتاح PEM', extensions: ['pem', 'key'] },
        { name: 'كل الملفات', extensions: ['*'] }
      ]
    })
    if (picked.canceled || !picked.filePaths[0]) return { canceled: true }
    try {
      return storeKeyFromFile(picked.filePaths[0])
    } catch (error) {
      return { error: error && error.message ? error.message : String(error) }
    }
  })

  ipcMain.handle('license-maker:generate', async (event, data) => {
    const resolved = resolvePrivateKey(keyFilePath())
    if (!resolved) {
      return { ok: false, error: 'مفيش مفتاح محفوظ — اختار ملف المفتاح الأول' }
    }

    let built
    try {
      built = core.buildLicense({
        privateKeyPem: resolved.pem,
        customerName: data && data.customerName,
        machineFingerprint: data && data.fingerprint,
        mode: data && data.mode === 'perpetual' ? 'perpetual' : 'days',
        days: data && data.days,
        graceDays: data && data.graceDays
      })
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : String(error) }
    }

    const win = BrowserWindow.fromWebContents(event.sender)
    const save = await dialog.showSaveDialog(win, {
      title: 'حفظ ملف الترخيص',
      buttonLabel: 'حفظ الترخيص',
      defaultPath: path.join(
        app.getPath('downloads'),
        core.defaultFileName(built.payload.machineFingerprint)
      ),
      filters: [{ name: 'ملف ترخيص ALLAM', extensions: ['lic'] }]
    })
    if (save.canceled || !save.filePath) return { ok: false, canceled: true }

    try {
      fs.writeFileSync(save.filePath, built.json, 'utf8')
    } catch (error) {
      return {
        ok: false,
        error: 'مش قادر أكتب الملف: ' + (error && error.message ? error.message : String(error))
      }
    }

    return {
      ok: true,
      filePath: save.filePath,
      fileName: path.basename(save.filePath),
      customerName: built.payload.customerName,
      fingerprint: built.payload.machineFingerprint,
      issuedAt: built.issuedAt,
      expiresAt: built.expiresAt,
      days: built.days,
      perpetual: built.perpetual === true
    }
  })

  ipcMain.handle('license-maker:reveal', (_event, filePath) => {
    if (typeof filePath === 'string' && filePath) shell.showItemInFolder(filePath)
  })

  ipcMain.handle('license-maker:close', () => {
    app.quit()
  })
}

/** وضع سطر الأوامر — للاختبار الآلي على ويندوز (نفس الكور اللي الواجهة بتستخدمه). */
function runCli(argv) {
  const arg = (flag) => {
    const i = argv.indexOf(flag)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const resultPath = arg('--result-json')
  const result = { ok: false }
  try {
    const keyArg = arg('--key') || process.env.LICENSE_MAKER_KEY
    const resolved = keyArg
      ? { pem: fs.readFileSync(keyArg, 'utf8'), source: 'file' }
      : resolvePrivateKey(null)
    if (!resolved) throw new Error('مفيش مفتاح: مفيش مفتاح مدمج ولا --key')
    const built = core.buildLicense({
      privateKeyPem: resolved.pem,
      customerName: arg('--customer') || '',
      machineFingerprint: arg('--fp') || '',
      mode: arg('--mode') === 'perpetual' ? 'perpetual' : 'days',
      days: arg('--days') === undefined ? 365 : arg('--days'),
      graceDays: arg('--grace') === undefined ? core.DEFAULT_GRACE_PERIOD_DAYS : arg('--grace'),
      now: arg('--now') ? new Date(arg('--now')) : new Date()
    })
    const outPath = path.resolve(arg('--out') || core.defaultFileName(built.payload.machineFingerprint))
    fs.writeFileSync(outPath, built.json, 'utf8')
    Object.assign(result, {
      ok: true,
      keySource: resolved.source,
      file: outPath,
      sha256: crypto.createHash('sha256').update(fs.readFileSync(outPath)).digest('hex'),
      payload: built.payload
    })
  } catch (error) {
    result.error = error && error.message ? error.message : String(error)
  }
  if (resultPath) {
    fs.writeFileSync(path.resolve(resultPath), JSON.stringify(result, null, 2), 'utf8')
  }
  try {
    process.stdout.write(JSON.stringify(result) + '\n')
  } catch {
    /* الـGUI subsystem مش دايمًا بيملك stdout — النتيجة بتتكتب في --result-json */
  }
  return result.ok ? 0 : 1
}

const isCli = process.argv.includes('--cli')

app.whenReady().then(() => {
  if (isCli) {
    app.exit(runCli(process.argv))
    return
  }
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (!isCli) app.quit()
})
