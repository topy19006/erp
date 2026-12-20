import type {
  AttendanceDeviceAdapter,
  ConnectionResult,
  DeviceConfig,
  DevicePunch,
  DeviceUser
} from './types'

interface ZkUserRecord {
  userId?: number | string
  userSn?: number | string
  name?: string
  uid?: number | string
}

interface ZkAttendanceRecord {
  userId?: number | string
  userSn?: number | string
  recordTime?: string
  attTime?: string
  state?: number | string
  status?: number | string
  type?: number | string
}

interface ZkLibInstance {
  createSocket: () => Promise<unknown>
  getUsers: () => Promise<ZkUserRecord[] | { data?: ZkUserRecord[] }>
  getAttendances: () => Promise<ZkAttendanceRecord[] | { data?: ZkAttendanceRecord[] }>
  disconnect: () => Promise<unknown>
}

/**
 * ربط مباشر بجهاز ZKTeco على الشبكة المحلية عبر zkteco-js.
 * المكتبة بتتحمّل وقت الاستخدام مش وقت فتح البرنامج، عشان أي مشكلة فيها
 * ما تمنعش البرنامج إنه يفتح.
 */
export class ZkLanAdapter implements AttendanceDeviceAdapter {
  private client: ZkLibInstance | null = null

  constructor(private readonly config: DeviceConfig, private readonly timeoutSec = 10) {}

  private async connect(): Promise<ZkLibInstance> {
    if (this.client) return this.client
    const mod = (await import('zkteco-js')) as unknown as {
      ZKLib?: new (ip: string, port: number, timeout: number, password?: number) => ZkLibInstance
      default?: new (ip: string, port: number, timeout: number, password?: number) => ZkLibInstance
    }
    const Ctor = mod.ZKLib ?? mod.default
    if (!Ctor) throw new Error('مكتبة قراءة جهاز البصمة مش متاحة في النسخة دي')
    const password = Number(this.config.commPassword || '0')
    const client = new Ctor(this.config.ip, this.config.port || 4370, this.timeoutSec * 1000, Number.isFinite(password) ? password : 0)
    await client.createSocket()
    this.client = client
    return client
  }

  async testConnection(): Promise<ConnectionResult> {
    try {
      const client = await this.connect()
      const users = await client.getUsers()
      const list = Array.isArray(users) ? users : (users.data ?? [])
      return { ok: true, message: `الجهاز متوصل وفيه ${list.length} مستخدم` }
    } catch (err) {
      this.client = null
      return {
        ok: false,
        message: `مش قادر أوصل للجهاز: ${err instanceof Error ? err.message : 'سبب غير معروف'}`
      }
    }
  }

  async fetchUsers(): Promise<DeviceUser[]> {
    const client = await this.connect()
    const users = await client.getUsers()
    const list = Array.isArray(users) ? users : (users.data ?? [])
    return list
      .map((u) => ({
        userId: String(u.userId ?? u.userSn ?? u.uid ?? '').trim(),
        name: String(u.name ?? '').trim()
      }))
      .filter((u) => u.userId !== '')
  }

  async fetchPunches(from: string, to: string): Promise<DevicePunch[]> {
    const client = await this.connect()
    const rows = await client.getAttendances()
    const list = Array.isArray(rows) ? rows : (rows.data ?? [])
    const fromDay = from.slice(0, 10)
    const toDay = to.slice(0, 10)
    const punches: DevicePunch[] = []
    for (const row of list) {
      const rawTime = String(row.recordTime ?? row.attTime ?? '')
      const at = normalizeDeviceTime(rawTime)
      if (!at) continue
      const day = at.slice(0, 10)
      if (day < fromDay || day > toDay) continue
      const state = String(row.state ?? row.status ?? '')
      punches.push({
        userId: String(row.userId ?? row.userSn ?? '').trim(),
        at,
        kind: state === '0' ? 'in' : state === '1' ? 'out' : 'unknown',
        raw: JSON.stringify(row)
      })
    }
    return punches.filter((p) => p.userId !== '')
  }

  async close(): Promise<void> {
    if (!this.client) return
    try {
      await this.client.disconnect()
    } catch {
      /* الجهاز ممكن يكون فصل، مش مشكلة */
    }
    this.client = null
  }
}

/** وقت الجهاز بييجي بصيغة "2026-03-10 08:15:22" أو "2026-03-10T08:15:22". */
export function normalizeDeviceTime(raw: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(raw.trim())
  if (!m) return null
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? '00'}`
}
