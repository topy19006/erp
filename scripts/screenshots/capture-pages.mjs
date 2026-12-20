#!/usr/bin/env node
/**
 * يلتقط سكرين شوت لكل صفحة في البرنامج من التطبيق المبني فعليًا، ثم يطلع PDF
 * صفحة لكل صورة واسم الصفحة فوقها.
 *
 * التشغيل (بعد الدمج على main):
 *   npm run build
 *   ALLAM_USER=admin ALLAM_PASS='كلمة المرور' node scripts/screenshots/capture-pages.mjs
 *
 * خيارات:
 *   --out DIR        مكان الصور والـPDF (افتراضي screens/)
 *   --dev-license    يرقّع out/main/index.js مؤقتًا ليتخطى الترخيص (بناء محلي فقط،
 *                    out/ مش بيتعملها commit)
 *   --port N         بورت الـCDP (افتراضي 9222)
 *   --no-launch      ميشغّلش الإلكترون، يتصل بتطبيق شغال بالفعل على نفس البورت
 *
 * ملاحظة: شغّل البرنامج على شاشة 1600×1000 على الأقل. الصور بتطلع بدقة @2x.
 */
import { spawn } from 'node:child_process'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const arg = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i === -1 ? def : args[i + 1]
}
const flag = (name) => args.includes(`--${name}`)

const OUT = path.resolve(arg('out', 'screens'))
const PORT = Number(arg('port', 9222))
const W = 1600
const H = 1000
const USER = process.env.ALLAM_USER || 'admin'
const PASS = process.env.ALLAM_PASS || ''

/** كل صفحة في البرنامج: المسار + الاسم اللي يظهر فوق الصورة في الـPDF
 *  (وبعدهم اختياري: نص التاب اللي يتفتح جوه الصفحة قبل التصوير). */
const PAGES = [
  ['/login', 'شاشة تسجيل الدخول'],
  ['/', 'لوحة التحكم'],
  ['/customers', 'العملاء والموردون'],
  ['/orders', 'أوامر التشغيل والإنتاج'],
  ['/silk-screen', 'السلك سكرين'],
  ['/dtf', 'الـDTF'],
  ['/lc', 'القص والنقش (ليزر وكتر بلوتر)'],
  ['/sewing', 'الخياطة والتفصيل'],
  ['/costing', 'الخامات والتكلفة'],
  ['/inventory', 'المخزن'],
  ['/accounting', 'الحسابات والفواتير'],
  ['/accounting', 'الحسابات — دفتر الأستاذ', 'دفتر الأستاذ'],
  ['/accounting', 'الحسابات — المطابقة البنكية', 'المطابقة البنكية'],
  ['/accounting', 'الحسابات — التدفقات النقدية', 'التدفقات النقدية'],
  ['/accounting', 'الحسابات — مراكز التكلفة', 'مراكز التكلفة'],
  ['/expenses', 'المصروفات'],
  ['/hr', 'الموارد البشرية والرواتب'],
  ['/reports', 'التقارير'],
  ['/settings', 'الإعدادات'],
  ['/users', 'المستخدمين والصلاحيات'],
  ['/update', 'التحديث والنسخ الاحتياطي']
]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function launch() {
  if (flag('dev-license')) {
    const p = 'out/main/index.js'
    const s = await readFile(p, 'utf8')
    const anchor = 'loadLicenseFromFile(licenseFilePath, defaultGraceDays = DEFAULT_GRACE_PERIOD_DAYS) {'
    if (s.includes(anchor) && !s.includes('SCREENSHOT-DEV')) {
      await writeFile(
        p,
        s.replace(
          anchor,
          `${anchor}\n  return { status: 'valid', allowed: true, machineFingerprint: 'SCREENSHOT-DEV', customerName: 'Screenshots', expiresAt: '2030-01-01', messageKey: 'license.status.valid' };`
        )
      )
    }
  }
  const child = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['electron', '.', `--remote-debugging-port=${PORT}`, '--user-data-dir=' + path.join(OUT, '.profile')],
    { stdio: 'ignore', detached: false }
  )
  return child
}

async function cdp() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) return page.webSocketDebuggerUrl
    } catch {
      /* not up yet */
    }
    await sleep(500)
  }
  throw new Error('CDP not reachable — التطبيق مفتحش')
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    let id = 0
    const pending = new Map()
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data)
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id)
        pending.delete(msg.id)
        msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result)
      }
    }
    ws.onerror = reject
    ws.onopen = () =>
      resolve({
        send: (method, params = {}) =>
          new Promise((res, rej) => {
            const myId = ++id
            pending.set(myId, { res, rej })
            ws.send(JSON.stringify({ id: myId, method, params }))
          }),
        close: () => ws.close()
      })
  })
}

const main = async () => {
  await mkdir(OUT, { recursive: true })
  let child = null
  if (!flag('no-launch')) child = await launch()
  const ws = await connect(await cdp())
  const { send } = ws
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    return r?.result?.value
  }
  const setInput = (sel, v) =>
    `(() => { const el=document.querySelectorAll('input')[${sel}]; if(!el) return 'no-el'; const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set; s.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input',{bubbles:true})); return el.value })()`

  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', {
    width: W,
    height: H,
    deviceScaleFactor: 2,
    mobile: false
  })

  const shots = []
  const slug = (text) =>
    text
      .replace(/[^a-z0-9\u0600-\u06FF]+/gi, '-')
      .replace(/^-|-$/g, '')

  for (const [route, label, tabText] of PAGES) {
    if (route === '/login') {
      // شاشة الدخول: نصورها قبل تسجيل الدخول
      await ev(`window.api && window.api.logout ? window.api.logout() : null`)
      await ev(`location.hash = '#/login'`)
      await sleep(1800)
    } else {
      if (await ev(`!!document.querySelector('input[name=username]')`)) {
        await ev(setInput('0', USER))
        await ev(
          `(() => { const el=document.querySelector('input[name=password]'); const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set; s.call(el, ${JSON.stringify(PASS)}); el.dispatchEvent(new Event('input',{bubbles:true})) })()`
        )
        await ev(`[...document.querySelectorAll('button')].find(b=>/دخول|Sign in/.test(b.innerText))?.click()`)
        await sleep(2500)
      }
      await ev(`location.hash = '#${route}'`)
      await sleep(1800)
    }
    if (tabText) {
      const clicked = await ev(
        `(() => { const b=[...document.querySelectorAll('[role=tab]')].find(el=>el.textContent.trim()===${JSON.stringify(tabText)}); if(!b) return false; b.click(); return true })()`
      )
      if (!clicked) console.warn('التاب مش موجود:', tabText, 'في', route)
      await sleep(1600)
    }
    const data = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    const base = route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'dashboard'
    const file = path.join(OUT, `${base}${tabText ? `-${slug(tabText)}` : ''}.png`)
    await writeFile(file, Buffer.from(data.data, 'base64'))
    shots.push({ file, label })
    console.log('captured', label)
  }

  // PDF: كل صورة في صفحة لوحدها، والاسم فوقها
  const TITLE_H = 64
  const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8">
<style>
  @page { size: ${W}px ${H + TITLE_H}px; margin: 0 }
  * { box-sizing: border-box }
  body { margin: 0; font-family: "IBM Plex Sans Arabic", "Segoe UI", Tahoma, sans-serif; background: #fff }
  .page { width: ${W}px; height: ${H + TITLE_H}px; page-break-after: always; overflow: hidden; display: flex; flex-direction: column }
  .page:last-child { page-break-after: auto }
  .cap { height: ${TITLE_H}px; display: flex; align-items: center; justify-content: space-between;
         padding: 0 28px; background: #0b7a57; color: #fff; font-size: 22px; font-weight: 600 }
  .cap span { font-size: 14px; font-weight: 500; opacity: .8; direction: ltr }
  img { width: ${W}px; height: ${H}px; display: block; object-fit: cover }
</style></head><body>
${shots
  .map(
    (s, i) =>
      `<div class="page"><div class="cap">${s.label}<span>${s.file.split('/').pop()}</span></div><img src="file://${s.file}"></div>`
  )
  .join('\n')}
</body></html>`
  const htmlFile = path.join(OUT, '_pages.html')
  await writeFile(htmlFile, html)

  const tab = await send('Target.createTarget', { url: 'file://' + htmlFile })
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const pdfTab = list.find((t) => t.id === tab.targetId)
  const ws2 = await connect(pdfTab.webSocketDebuggerUrl)
  await ws2.send('Page.enable')
  await sleep(2500)
  const pdf = await ws2.send('Page.printToPDF', {
    printBackground: true,
    preferCSSPageSize: true,
    marginTop: 0,
    marginBottom: 0,
    marginLeft: 0,
    marginRight: 0
  })
  const pdfFile = path.join(OUT, 'allam-erp-pages.pdf')
  await writeFile(pdfFile, Buffer.from(pdf.data, 'base64'))
  console.log('PDF:', pdfFile)
  ws.close()
  ws2.close()
  if (child) child.kill()
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
