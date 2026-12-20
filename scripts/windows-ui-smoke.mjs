/**
 * اختبار واجهة حقيقي على ويندوز عن طريق CDP (DevTools Protocol).
 *
 * البرنامج بيتشغّل بـ`--remote-debugging-port`، والسكربت بيتكلم مع الواجهة زي
 * المستخدم بالظبط:
 *   1. يستنى شاشة التفعيل تظهر (مش شاشة بيضا ومش ErrorBoundary) ويصوّرها.
 *   2. يلصق محتوى ملف ترخيص في الخانة ويضغط «تفعيل الترخيص».
 *   3. يستنى شاشة الدخول ويصوّرها.
 *
 * أي خطأ = exit code غير صفر مع سبب مقروء.
 *
 *   SMOKE_CDP_PORT=9222 SMOKE_LICENSE_FILE=... SMOKE_OUT_DIR=... node scripts/windows-ui-smoke.mjs
 */
import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

const PORT = process.env.SMOKE_CDP_PORT || '9222'
const LICENSE_FILE = process.env.SMOKE_LICENSE_FILE || ''
const OUT_DIR = process.env.SMOKE_OUT_DIR || '.'
const ACTIVATION_MARK = 'تفعيل ترخيص نظام علام'
const LOGIN_MARK = 'تسجيل الدخول إلى النظام'
const ERROR_MARK = 'حصل خطأ في الشاشة'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function findTarget() {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
      const list = await res.json()
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) return page
    } catch {
      // البرنامج لسه بيفتح
    }
    await sleep(1000)
  }
  throw new Error('CDP: مفيش صفحة ظهرت على منفذ التصحيح')
}

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message))
        else resolve(msg.result)
      }
    })
  }

  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`CDP timeout: ${method}`))
        }
      }, 60000)
    })
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    })
    if (res.exceptionDetails) {
      throw new Error(`JS error: ${res.exceptionDetails.text} ${res.result?.description ?? ''}`)
    }
    return res.result?.value
  }

  async shot(path) {
    const res = await this.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(path, Buffer.from(res.data, 'base64'))
    console.log(`screenshot: ${path}`)
  }

  async waitForText(mark, timeoutMs) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const text = await this.eval('document.body ? document.body.innerText : ""')
      if (typeof text === 'string' && text.includes(mark)) return true
      await sleep(700)
    }
    return false
  }
}

async function main() {
  const target = await findTarget()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', () => reject(new Error('CDP: فشل الاتصال بالواجهة')), { once: true })
  })
  const cdp = new Cdp(ws)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')

  // البرنامج بيفتح على شاشة التحميل لحظة، بعدها التفعيل أو الدخول.
  const activation = await cdp.waitForText(ACTIVATION_MARK, 120000)
  const body = await cdp.eval('document.body ? document.body.innerText : ""')

  if (typeof body === 'string' && body.includes(ERROR_MARK)) {
    await cdp.shot(join(OUT_DIR, 'windows-error.png'))
    throw new Error('البرنامج فتح على شاشة خطأ (ErrorBoundary) بدل شاشة التفعيل')
  }

  if (!activation) {
    const login = typeof body === 'string' && body.includes(LOGIN_MARK)
    await cdp.shot(join(OUT_DIR, login ? 'windows-login.png' : 'windows-unknown.png'))
    if (login) {
      console.log('LOGIN SCREEN (الترخيص كان مقبول أصلاً)')
      return
    }
    throw new Error(`مش شاشة التفعيل ولا شاشة الدخول. أول ٣٠٠ حرف: ${String(body).slice(0, 300)}`)
  }

  await cdp.shot(join(OUT_DIR, 'windows-activation.png'))
  console.log('ACTIVATION SCREEN OK')

  // لو مفيش ملف ترخيص، الاختبار بيقف هنا (شاشة التفعيل اتعرضت واشتغلت).
  if (!LICENSE_FILE) {
    console.log('مفيش SMOKE_LICENSE_FILE — وقفنا عند شاشة التفعيل')
    return
  }

  const licenseJson = readFileSync(LICENSE_FILE, 'utf8')
  const pasted = await cdp.eval(`(() => {
    const ta = document.querySelector('textarea')
    if (!ta) return 'no-textarea'
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    setter.call(ta, ${JSON.stringify(licenseJson)})
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    return 'ok'
  })()`)
  if (pasted !== 'ok') throw new Error(`مش لاقي خانة لصق الترخيص (${pasted})`)
  await sleep(600)

  const clicked = await cdp.eval(`(() => {
    const btn = [...document.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === 'تفعيل الترخيص'
    )
    if (!btn) return 'no-button'
    if (btn.disabled) return 'disabled'
    const r = btn.getBoundingClientRect()
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
      btn.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: r.x + 5, clientY: r.y + 5, button: 0 }))
    }
    return 'ok'
  })()`)
  if (clicked !== 'ok') throw new Error(`زرار التفعيل مش متاح (${clicked})`)

  const loggedIn = await cdp.waitForText(LOGIN_MARK, 90000)
  const after = await cdp.eval('document.body ? document.body.innerText : ""')
  if (typeof after === 'string' && after.includes(ERROR_MARK)) {
    await cdp.shot(join(OUT_DIR, 'windows-error.png'))
    throw new Error('بعد التفعيل ظهرت شاشة خطأ')
  }
  await cdp.shot(join(OUT_DIR, loggedIn ? 'windows-login.png' : 'windows-after-activation.png'))
  if (!loggedIn) {
    throw new Error(`التفعيل ما وصلش لشاشة الدخول. أول ٣٠٠ حرف: ${String(after).slice(0, 300)}`)
  }
  console.log('ACTIVATION → LOGIN OK')
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(`SMOKE FAIL: ${error.message}`)
    process.exit(1)
  }
)
