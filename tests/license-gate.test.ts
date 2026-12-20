import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { tmpdir } from 'os'
import {
  FEATURE_MESSAGES,
  READ_ONLY_MESSAGE,
  checkLicenseGate,
  requiredFeature
} from '@main/ipc/licenseGate'
import { cloudStatePath } from '@main/services/cloudLicense'

const DAY_MS = 24 * 60 * 60 * 1000

let dir = ''
let licensePath = ''

function writeState(overrides: Record<string, unknown>): void {
  const path = cloudStatePath(licensePath)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(
    path,
    JSON.stringify({
      licenseId: 'lic_test',
      kind: 'annual',
      apiBase: 'http://127.0.0.1:9',
      activatedAt: new Date().toISOString(),
      lastContactAt: new Date().toISOString(),
      serverStatus: 'active',
      statusChangedAt: null,
      features: ['reports_export', 'cloud_backup', 'eta'],
      graceDays: 7,
      limitedReportedAt: null,
      ...overrides
    }),
    'utf8'
  )
}

const mutation = { channel: 'customers:create', mutates: true }
const read = { channel: 'customers:list', mutates: false }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'allam-gate-'))
  licensePath = join(dir, 'license.lic')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('بوابة الترخيص في طبقة الأوامر', () => {
  it('من غير ترخيص سحابي مفيش قيود', () => {
    expect(checkLicenseGate(mutation, licensePath)).toBeNull()
  })

  it('من غير مسار ترخيص (وضع الجهاز البعيد) مفيش قيود', () => {
    writeState({ lastContactAt: new Date(Date.now() - 30 * DAY_MS).toISOString() })
    expect(checkLicenseGate(mutation, null)).toBeNull()
  })

  it('داخل المهلة: الكتابة مسموحة', () => {
    writeState({ lastContactAt: new Date(Date.now() - 2 * DAY_MS).toISOString() })
    expect(checkLicenseGate(mutation, licensePath)).toBeNull()
  })

  it('بعد ٧ أيام من غير اتصال: الكتابة بتترفض والقراءة شغالة', () => {
    writeState({ lastContactAt: new Date(Date.now() - 8 * DAY_MS).toISOString() })
    expect(checkLicenseGate(mutation, licensePath)).toBe(READ_ONLY_MESSAGE)
    expect(checkLicenseGate(read, licensePath)).toBeNull()
  })

  it('أوامر الترخيص والدخول مسموحة في الوضع المحدود', () => {
    writeState({ lastContactAt: new Date(Date.now() - 8 * DAY_MS).toISOString() })
    expect(checkLicenseGate({ channel: 'license:activate-code', mutates: true }, licensePath)).toBeNull()
    expect(checkLicenseGate({ channel: 'auth:login', mutates: true }, licensePath)).toBeNull()
  })

  it('مهلة ٣٠ يوم لعميل نتّه بيقطع: ٨ أيام مش كفاية للقفل', () => {
    writeState({
      lastContactAt: new Date(Date.now() - 8 * DAY_MS).toISOString(),
      graceDays: 30
    })
    expect(checkLicenseGate(mutation, licensePath)).toBeNull()
  })

  it('الترخيص الدائم مش بيتقفل أوفلاين', () => {
    writeState({
      kind: 'perpetual',
      lastContactAt: new Date(Date.now() - 400 * DAY_MS).toISOString()
    })
    expect(checkLicenseGate(mutation, licensePath)).toBeNull()
  })

  it('ميزة التصدير المقفولة بتمنع أوامر التصدير بس', () => {
    writeState({ features: ['cloud_backup'] })
    expect(checkLicenseGate({ channel: 'export:table-xlsx', mutates: false }, licensePath)).toBe(
      FEATURE_MESSAGES.reports_export
    )
    expect(checkLicenseGate({ channel: 'reports:daily-brief-export', mutates: true }, licensePath)).toBe(
      FEATURE_MESSAGES.reports_export
    )
    expect(checkLicenseGate({ channel: 'backup:create', mutates: true }, licensePath)).toBeNull()
  })

  it('ميزة النسخ الاحتياطي المقفولة بتمنع أوامر النسخ بس', () => {
    writeState({ features: ['reports_export'] })
    expect(checkLicenseGate({ channel: 'backup:create', mutates: true }, licensePath)).toBe(
      FEATURE_MESSAGES.cloud_backup
    )
    expect(checkLicenseGate({ channel: 'system:export-backup-to', mutates: true }, licensePath)).toBe(
      FEATURE_MESSAGES.cloud_backup
    )
    expect(checkLicenseGate({ channel: 'backup:list', mutates: false }, licensePath)).toBeNull()
  })

  it('تصنيف القنوات على الميزات', () => {
    expect(requiredFeature('export:table-xlsx')).toBe('reports_export')
    expect(requiredFeature('customers:export-statement-pdf')).toBe('reports_export')
    expect(requiredFeature('backup:create')).toBe('cloud_backup')
    expect(requiredFeature('customers:list')).toBeNull()
  })
})
