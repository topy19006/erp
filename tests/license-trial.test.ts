import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { loadLicenseOrStartTrial } from '@main/services/license'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'allam-trial-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('النسخة التجريبية على الجهاز', () => {
  it('أول تشغيل من غير ترخيص بيفتح البرنامج ويكتب ملف تجربة', () => {
    const trialPath = join(dir, 'trial.json')
    const status = loadLicenseOrStartTrial(join(dir, 'license.lic'), trialPath, 30)
    expect(status.allowed).toBe(true)
    expect(status.status).toBe('trial')
    expect(status.trialDaysRemaining).toBe(30)
    expect(existsSync(trialPath)).toBe(true)
  })

  it('الأيام بتنقص من تاريخ أول تشغيل مش من كل تشغيل', () => {
    const trialPath = join(dir, 'trial.json')
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString()
    writeFileSync(trialPath, JSON.stringify({ firstRunAt: tenDaysAgo }), 'utf8')
    const status = loadLicenseOrStartTrial(join(dir, 'license.lic'), trialPath, 30)
    expect(status.allowed).toBe(true)
    expect(status.trialDaysRemaining).toBe(20)
  })

  it('بعد انتهاء التجربة البرنامج بيطلب ترخيص', () => {
    const trialPath = join(dir, 'trial.json')
    const fortyDaysAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString()
    writeFileSync(trialPath, JSON.stringify({ firstRunAt: fortyDaysAgo }), 'utf8')
    const status = loadLicenseOrStartTrial(join(dir, 'license.lic'), trialPath, 30)
    expect(status.allowed).toBe(false)
    expect(status.status).toBe('missing')
  })

  it('لو التجربة متقفلة (٠ يوم) بيدخل على شاشة الترخيص فورًا', () => {
    const status = loadLicenseOrStartTrial(join(dir, 'license.lic'), join(dir, 'trial.json'), 0)
    expect(status.allowed).toBe(false)
    expect(status.status).toBe('missing')
    expect(existsSync(join(dir, 'trial.json'))).toBe(false)
  })
})
