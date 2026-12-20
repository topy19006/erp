import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import type Database from 'better-sqlite3'
import { insertPunches, upsertDeviceUsers } from './store'
import type { DevicePunch } from './types'

export interface AdmsServerState {
  running: boolean
  port: number
  lastError: string
  lastPunchAt: string
  punchesReceived: number
}

let server: Server | null = null
let state: AdmsServerState = {
  running: false,
  port: 0,
  lastError: '',
  lastPunchAt: '',
  punchesReceived: 0
}

export function getAdmsState(): AdmsServerState {
  return { ...state }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (chunk: Buffer) => {
      data += chunk.toString('utf8')
      if (data.length > 5_000_000) {
        req.destroy()
        reject(new Error('حجم البيانات كبير'))
      }
    })
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

/**
 * تحويل سطور ATTLOG اللي الأجهزة بتبعتـها: USERID ثم وقت ثم الحالة ثم التحقق.
 * السطور مفصولة بتاب أو مسافات.
 */
export function parseAdmsAttlog(body: string): DevicePunch[] {
  const punches: DevicePunch[] = []
  for (const rawLine of body.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const parts = line.split(/[\t ]+/)
    if (parts.length < 2) continue
    const userId = parts[0]!
    const timeMatch = /(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(line)
    if (!timeMatch) continue
    const state = parts[2] ?? ''
    punches.push({
      userId,
      at: `${timeMatch[1]}T${timeMatch[2]}`,
      kind: state === '0' ? 'in' : state === '1' ? 'out' : 'unknown',
      raw: line
    })
  }
  return punches
}

function handleHandshake(serial: string): string {
  // رد ZKTeco القياسي على الـhandshake: إعدادات المزامنة
  return [
    `GET OPTION FROM: ${serial}`,
    'ATTLOGStamp=9999',
    'OPERLOGStamp=9999',
    'ATTPHOTOStamp=9999',
    'ErrorDelay=30',
    'Delay=10',
    'TransTimes=00:00;00:00',
    'TransInterval=1',
    'TransFlag=1111000000',
    'Realtime=1',
    'Encrypt=0'
  ].join('\n')
}

function findDeviceBySerial(sqlite: Database.Database, serial: string): number | null {
  const row = sqlite
    .prepare(`SELECT id FROM hr_devices WHERE serial_no = ? LIMIT 1`)
    .get(serial) as { id: number } | undefined
  return row?.id ?? null
}

/**
 * سيرفر استقبال البصمات للأجهزة اللي بتدعم ADMS/iclock.
 * لو المنفذ مشغول بيرجع رسالة واضحة، والبرنامج بيكمل شغله عادي.
 */
export function startAdmsServer(
  sqlite: Database.Database,
  port: number
): Promise<{ ok: boolean; message: string; state: AdmsServerState }> {
  return new Promise((resolve) => {
    if (server && state.running) {
      resolve({ ok: true, message: 'الاستقبال شغال بالفعل', state: getAdmsState() })
      return
    }

    const srv = createServer((req: IncomingMessage, res: ServerResponse) => {
      void (async () => {
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const serial = url.searchParams.get('SN') ?? ''
          const table = (url.searchParams.get('table') ?? '').toUpperCase()

          if (req.method === 'GET' && url.pathname === '/iclock/cdata') {
            res.writeHead(200, { 'Content-Type': 'text/plain' })
            res.end(handleHandshake(serial))
            return
          }
          if (req.method === 'GET' && url.pathname === '/iclock/getrequest') {
            res.writeHead(200, { 'Content-Type': 'text/plain' })
            res.end('OK')
            return
          }
          if (req.method === 'POST' && url.pathname === '/iclock/cdata') {
            const body = await readBody(req)
            if (table === 'ATTLOG' || body.includes('\t')) {
              const punches = parseAdmsAttlog(body)
              if (punches.length > 0) {
                const deviceId = findDeviceBySerial(sqlite, serial)
                if (deviceId === null && serial) {
                  // جهاز جديد: بنسجله تلقائيًا عشان ما نضيعش بصماته
                  sqlite
                    .prepare(
                      `INSERT INTO hr_devices (name, kind, serial_no, created_at)
                       VALUES (?, 'adms', ?, ?)`
                    )
                    .run(`جهاز ${serial}`, serial, new Date().toISOString())
                }
                const resolvedId = deviceId ?? findDeviceBySerial(sqlite, serial)
                const userIds = new Map<string, string>()
                for (const punch of punches) userIds.set(punch.userId, '')
                if (resolvedId !== null) {
                  upsertDeviceUsers(
                    sqlite,
                    resolvedId,
                    [...userIds.keys()].map((userId) => ({ userId, name: '' }))
                  )
                }
                insertPunches(sqlite, {
                  deviceId: resolvedId,
                  deviceSerial: serial,
                  source: 'adms',
                  punches
                })
                state.punchesReceived += punches.length
                state.lastPunchAt = punches[punches.length - 1]!.at
              }
            }
            res.writeHead(200, { 'Content-Type': 'text/plain' })
            res.end('OK')
            return
          }
          if (req.method === 'POST' && url.pathname === '/iclock/devicecmd') {
            await readBody(req)
            res.writeHead(200, { 'Content-Type': 'text/plain' })
            res.end('OK')
            return
          }
          res.writeHead(404, { 'Content-Type': 'text/plain' })
          res.end('not found')
        } catch (err) {
          state.lastError = err instanceof Error ? err.message : 'خطأ غير معروف'
          res.writeHead(500, { 'Content-Type': 'text/plain' })
          res.end('error')
        }
      })()
    })

    srv.on('error', (err: NodeJS.ErrnoException) => {
      state = { ...state, running: false, port, lastError: err.message }
      resolve({
        ok: false,
        message:
          err.code === 'EADDRINUSE'
            ? `المنفذ ${port} مشغول، جرّب منفذ تاني من الإعدادات`
            : `الاستقبال التلقائي مش شغال: ${err.message}`,
        state: getAdmsState()
      })
    })

    srv.listen(port, '0.0.0.0', () => {
      server = srv
      state = { ...state, running: true, port, lastError: '' }
      resolve({ ok: true, message: `الاستقبال شغال على المنفذ ${port}`, state: getAdmsState() })
    })
  })
}

export function stopAdmsServer(): Promise<void> {
  return new Promise((resolve) => {
    if (!server) {
      state = { ...state, running: false }
      resolve()
      return
    }
    const current = server
    server = null
    current.close(() => {
      state = { ...state, running: false }
      resolve()
    })
  })
}

/** اختبار منفذ: بيقول متاح ولا مشغول من غير ما يشغّل الاستقبال. */
export function testPort(port: number): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve) => {
    const probe = createServer()
    probe.once('error', (err: NodeJS.ErrnoException) => {
      resolve({
        ok: false,
        message:
          err.code === 'EADDRINUSE'
            ? `المنفذ ${port} مشغول، جرّب منفذ تاني`
            : `المنفذ مش متاح: ${err.message}`
      })
    })
    probe.listen(port, '0.0.0.0', () => {
      probe.close(() => resolve({ ok: true, message: `المنفذ ${port} متاح` }))
    })
  })
}
