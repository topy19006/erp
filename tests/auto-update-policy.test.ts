import { describe, it, expect } from 'vitest'
import { compareVersions, isNewerVersion, isVersionLike, parseVersion } from '@shared/versionCompare'
import { getUpdateState, readAutoUpdatePrefs, updateUnsupportedReason } from '@main/services/autoUpdate'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import type Database from 'better-sqlite3'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'

describe('مقارنة إصدارات التحديث', () => {
  it('بيقرأ الإصدار بأجزائه الرقمية', () => {
    expect(parseVersion('1.2.3')).toEqual([1, 2, 3])
    expect(parseVersion('v2.0')).toEqual([2, 0])
    expect(parseVersion('1.0.0-beta.2')).toEqual([1, 0, 0])
  })

  it('بيحدد الأحدث صح', () => {
    expect(compareVersions('1.0.1', '1.0.0')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('1.0', '1.0.1')).toBeLessThan(0)
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0)
    expect(isNewerVersion('1.2.0', '1.1.9')).toBe(true)
    expect(isNewerVersion('1.1.9', '1.2.0')).toBe(false)
    expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false)
  })

  it('بيرفض النصوص اللي مش إصدار', () => {
    expect(isVersionLike('1.0.0')).toBe(true)
    expect(isVersionLike('v1.2.3')).toBe(true)
    expect(isVersionLike('latest')).toBe(false)
  })
})

describe('حالة التحديث التلقائي', () => {
  let tempDir = ''
  let sqlite: Database.Database

  function setup(): void {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-update-'))
    const opened = openDatabase(join(tempDir, 'allam.db'))
    sqlite = opened.sqlite
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
  }

  it('بيقرأ الإعدادات الافتراضية (فحص تلقائي مفعّل)', () => {
    setup()
    try {
      const prefs = readAutoUpdatePrefs(sqlite)
      expect(prefs.autoCheck).toBe(true)
      expect(prefs.skippedVersion).toBeNull()
    } finally {
      sqlite.close()
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('التشغيل من الكود بيتعامل كنسخة غير مدعومة في التحديث التلقائي', () => {
    expect(updateUnsupportedReason()).toBe('dev')
  })

  it('بترجّع حالة ابتدائية مفهومة قبل أي فحص', () => {
    const state = getUpdateState()
    expect(state.status).toBe('idle')
    expect(state.hashVerified).toBe(false)
    expect(state.progressPct).toBeNull()
  })
})
