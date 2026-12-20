import { describe, expect, it, beforeEach } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, unlinkSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import {
  TRIAL_DAYS,
  fileTrialStorage,
  openTrialState,
  resolveTrialStatus,
  sealTrialState,
  type TrialStorage
} from '@main/services/trialGuard'

const FINGERPRINT = 'ALLAM-33D4-EE97-DA0B-12BD'
const DAY_MS = 24 * 60 * 60 * 1000

let dir = ''
let paths: string[] = []

function storages(): TrialStorage[] {
  return paths.map((path) => fileTrialStorage(path))
}

function readState(path: string): Record<string, unknown> | null {
  try {
    const raw = readFileSync(path, 'utf8')
    return openTrialState(raw, FINGERPRINT) as unknown as Record<string, unknown> | null
  } catch {
    return null
  }
}

beforeEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = mkdtempSync(join(tmpdir(), 'allam-guard-'))
  paths = [
    join(dir, 'userData', 'trial-guard.dat'),
    join(dir, 'shared', 'ALLAM', 'trial-guard.dat')
  ]
})

describe('حماية النسخة التجريبية', () => {
  it('أول تشغيل: تجربة ١٤ يوم وبيكتبها في كل الأماكن', async () => {
    const status = await resolveTrialStatus({
      storages: storages(),
      fingerprint: FINGERPRINT,
      allowNetwork: false,
      now: new Date('2026-12-20T10:00:00.000Z')
    })
    expect(status?.status).toBe('trial')
    expect(status?.allowed).toBe(true)
    expect(status?.trialDaysRemaining).toBe(TRIAL_DAYS)
    for (const path of paths) expect(readState(path)).toBeTruthy()
  })

  it('بعد ٥ أيام: فاضل ٩', async () => {
    const start = new Date('2026-12-20T10:00:00.000Z')
    await resolveTrialStatus({ storages: storages(), fingerprint: FINGERPRINT, allowNetwork: false, now: start })
    const later = await resolveTrialStatus({
      storages: storages(),
      fingerprint: FINGERPRINT,
      allowNetwork: false,
      now: new Date(start.getTime() + 5 * DAY_MS)
    })
    expect(later?.trialDaysRemaining).toBe(9)
  })

  it('بعد ١٤ يوم: التجربة بتخلص', async () => {
    const start = new Date('2026-12-20T10:00:00.000Z')
    await resolveTrialStatus({ storages: storages(), fingerprint: FINGERPRINT, allowNetwork: false, now: start })
    const later = await resolveTrialStatus({
      storages: storages(),
      fingerprint: FINGERPRINT,
      allowNetwork: false,
      now: new Date(start.getTime() + (TRIAL_DAYS + 1) * DAY_MS)
    })
    expect(later?.allowed).toBe(false)
  })

  it('تعديل نسخة = تلاعب = التجربة تتقفل', async () => {
    const start = new Date('2026-12-20T10:00:00.000Z')
    await resolveTrialStatus({ storages: storages(), fingerprint: FINGERPRINT, allowNetwork: false, now: start })
    const raw = readFileSync(paths[0] as string, 'utf8')
    writeFileSync(paths[0] as string, raw.slice(0, -4) + 'beef', 'utf8')
    let tamperKind = ''
    const status = await resolveTrialStatus({
      storages: storages(),
      fingerprint: FINGERPRINT,
      allowNetwork: false,
      now: new Date(start.getTime() + DAY_MS),
      onTamper: (kind) => {
        tamperKind = kind
      }
    })
    expect(tamperKind).toBe('corrupt_copy')
    expect(status?.allowed).toBe(false)
    expect(status?.messageKey).toBe('license.status.trialTampered')
  })

  it('مسح نسخة من الأماكن = تلاعب = التجربة تتقفل', async () => {
    const start = new Date('2026-12-20T10:00:00.000Z')
    await resolveTrialStatus({ storages: storages(), fingerprint: FINGERPRINT, allowNetwork: false, now: start })
    unlinkSync(paths[0] as string)
    let tamperKind = ''
    const status = await resolveTrialStatus({
      storages: storages(),
      fingerprint: FINGERPRINT,
      allowNetwork: false,
      now: new Date(start.getTime() + DAY_MS),
      onTamper: (kind) => {
        tamperKind = kind
      }
    })
    expect(tamperKind).toBe('deleted_copy')
    expect(status?.allowed).toBe(false)
  })

  it('الساعة رجعت لورا أكتر من يوم = تلاعب = التجربة تتقفل', async () => {
    const start = new Date('2026-12-20T10:00:00.000Z')
    await resolveTrialStatus({ storages: storages(), fingerprint: FINGERPRINT, allowNetwork: false, now: start })
    let tamperKind = ''
    const status = await resolveTrialStatus({
      storages: storages(),
      fingerprint: FINGERPRINT,
      allowNetwork: false,
      now: new Date(start.getTime() - 3 * DAY_MS),
      onTamper: (kind) => {
        tamperKind = kind
      }
    })
    expect(tamperKind).toBe('clock_rollback')
    expect(status?.allowed).toBe(false)
  })

  it('فرق ساعة بسيط مش تلاعب', async () => {
    const start = new Date('2026-12-20T10:00:00.000Z')
    await resolveTrialStatus({ storages: storages(), fingerprint: FINGERPRINT, allowNetwork: false, now: start })
    const status = await resolveTrialStatus({
      storages: storages(),
      fingerprint: FINGERPRINT,
      allowNetwork: false,
      now: new Date(start.getTime() - 2 * 60 * 60 * 1000)
    })
    expect(status?.allowed).toBe(true)
  })

  it('السيرفر بيدّي التجربة الأولى ويسجّل رقمها', async () => {
    const calls: string[] = []
    const fetchImpl = (async (url: string) => {
      calls.push(String(url))
      return new Response(
        JSON.stringify({
          ok: true,
          licenseId: 'lic_trial_1',
          expiresAt: '2027-01-03',
          trialDays: 14
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }) as unknown as typeof fetch

    const status = await resolveTrialStatus({
      storages: storages(),
      fingerprint: FINGERPRINT,
      allowNetwork: true,
      apiBase: 'http://license.test',
      fetchImpl,
      now: new Date('2026-12-20T10:00:00.000Z')
    })
    expect(status?.status).toBe('trial')
    expect(calls[0]).toBe('http://license.test/v1/trial')
    expect(readState(paths[0] as string)?.licenseId).toBe('lic_trial_1')
  })

  it('السيرفر رفض التجربة (استُخدمت قبل كده) = التجربة مقفولة حتى لو محليًا جديد', async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          ok: false,
          error: 'trial_already_used',
          expiresAt: '2026-12-25'
        }),
        { status: 409, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch

    let tamperKind = ''
    const status = await resolveTrialStatus({
      storages: storages(),
      fingerprint: FINGERPRINT,
      allowNetwork: true,
      apiBase: 'http://license.test',
      fetchImpl,
      now: new Date('2026-12-20T10:00:00.000Z'),
      onTamper: (kind) => {
        tamperKind = kind
      }
    })
    expect(tamperKind).toBe('server_expired')
    expect(status?.allowed).toBe(false)
  })

  it('السيرفر قال إن التجربة انتهت = بنلتزم بيه', async () => {
    const start = new Date('2026-12-20T10:00:00.000Z')
    await resolveTrialStatus({ storages: storages(), fingerprint: FINGERPRINT, allowNetwork: false, now: start })

    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          ok: true,
          known: true,
          status: 'expired',
          expiresAt: '2026-12-30'
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch

    const status = await resolveTrialStatus({
      storages: storages(),
      fingerprint: FINGERPRINT,
      allowNetwork: true,
      apiBase: 'http://license.test',
      fetchImpl,
      now: new Date(start.getTime() + 2 * DAY_MS)
    })
    expect(status?.allowed).toBe(false)
  })

  it('الشبكة مقطوعة: التجربة بتكمل عادي', async () => {
    const start = new Date('2026-12-20T10:00:00.000Z')
    await resolveTrialStatus({ storages: storages(), fingerprint: FINGERPRINT, allowNetwork: false, now: start })
    const fetchImpl = (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    const status = await resolveTrialStatus({
      storages: storages(),
      fingerprint: FINGERPRINT,
      allowNetwork: true,
      apiBase: 'http://license.test',
      fetchImpl,
      now: new Date(start.getTime() + 3 * DAY_MS)
    })
    expect(status?.allowed).toBe(true)
    expect(status?.trialDaysRemaining).toBe(11)
  })

  it('النسخة المشفّرة مربوطة بالبصمة: نفس الملف على جهاز تاني مبيتفتحش', () => {
    const state = {
      v: 1,
      fingerprint: FINGERPRINT,
      firstRunAt: '2026-12-20T00:00:00.000Z',
      lastSeenAt: '2026-12-20T00:00:00.000Z',
      expiresAt: '2027-01-03T00:00:00.000Z',
      licenseId: null,
      closed: false,
      closedReason: null,
      copies: 2
    }
    const sealed = sealTrialState(state, FINGERPRINT)
    expect(openTrialState(sealed, FINGERPRINT)).toBeTruthy()
    expect(openTrialState(sealed, 'ALLAM-9999-8888-7777-6666')).toBeNull()
  })

  it('مكان مش قابل للكتابة ميعملش «نسخة ناقصة»', async () => {
    const start = new Date('2026-12-20T10:00:00.000Z')
    const broken: TrialStorage = {
      name: 'broken',
      read: () => null,
      write: () => {
        throw new Error('nope')
      }
    }
    let tamperKind = ''
    const status = await resolveTrialStatus({
      storages: [...storages(), broken],
      fingerprint: FINGERPRINT,
      allowNetwork: false,
      now: new Date(start.getTime() + DAY_MS),
      onTamper: (kind) => {
        tamperKind = kind
      }
    })
    expect(tamperKind).toBe('')
    expect(status?.status).toBe('trial')
  })

  it('إعداد التجربة ٣٠ يوم بيتقصّر لـ١٤', async () => {
    const status = await resolveTrialStatus({
      storages: storages(),
      fingerprint: FINGERPRINT,
      allowNetwork: false,
      trialDays: 30,
      now: new Date('2026-12-20T10:00:00.000Z')
    })
    expect(status?.status).toBe('trial')
    expect(status?.trialDaysRemaining).toBe(TRIAL_DAYS)
  })

  it('إعداد التجربة ٠ = مفيش تجربة (بيرجع null للمسار القديم)', async () => {
    const status = await resolveTrialStatus({
      storages: storages(),
      fingerprint: FINGERPRINT,
      allowNetwork: false,
      trialDays: 0,
      now: new Date('2026-12-20T10:00:00.000Z')
    })
    expect(status).toBeNull()
    expect(readState(paths[0] as string)).toBeNull()
  })
})
