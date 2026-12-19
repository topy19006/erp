import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { STARTUP_MIGRATIONS } from '@main/db/migrations'
import {
  getWorkCenterHourlyRate,
  listWorkCenterRateHistory,
  listWorkCenters,
  saveWorkCenter,
  type WorkCenterSaveInput
} from '@main/modules/workCenters/service'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  return ctx
}

const pressInput: WorkCenterSaveInput = {
  code: 'WC-SILK',
  name: 'مكبس السلك سكرين',
  department: 'silk_screen',
  monthlyDirectLaborEgp: 8000,
  monthlyDepreciationEgp: 1850,
  monthlyMaintenanceEgp: 900,
  monthlyConsumablesEgp: 300,
  monthlySpaceEgp: 5000,
  billableHoursPerMonth: 1040
}

describe('مراكز العمل في قاعدة البيانات', () => {
  it('يحفظ المركز ويحسب سعر الساعة', () => {
    const { sqlite } = setup()
    const saved = saveWorkCenter(sqlite, 1, pressInput)
    expect(saved.id).toBeGreaterThan(0)
    expect(saved.hourlyRateEgp).toBe(15.4327)
    expect(saved.hourlyRateInt).toBe(154327)
    expect(saved.totalMonthlyCostEgp).toBe(16050)
  })

  it('يسجّل السعر مرة واحدة في السجل عند أول حفظ', () => {
    const { sqlite } = setup()
    const saved = saveWorkCenter(sqlite, 1, pressInput)
    const history = listWorkCenterRateHistory(sqlite, saved.id)
    expect(history).toHaveLength(1)
    expect(history[0]!.hourlyRateEgp).toBe(15.4327)
  })

  it('مايكررش السجل لو الحفظ بنفس الأرقام', () => {
    const { sqlite } = setup()
    const saved = saveWorkCenter(sqlite, 1, pressInput)
    saveWorkCenter(sqlite, 1, { ...pressInput, id: saved.id })
    expect(listWorkCenterRateHistory(sqlite, saved.id)).toHaveLength(1)
  })

  it('يسجّل سعر جديد ويحتفظ بالسابق لما التكلفة تتغير', () => {
    const { sqlite } = setup()
    const saved = saveWorkCenter(sqlite, 1, pressInput)
    const updated = saveWorkCenter(sqlite, 1, {
      ...pressInput,
      id: saved.id,
      monthlyDirectLaborEgp: 16000
    })
    expect(updated.hourlyRateEgp).toBe(23.125)
    expect(updated.previousHourlyRateInt).toBe(154327)

    const history = listWorkCenterRateHistory(sqlite, saved.id)
    expect(history).toHaveLength(2)
    expect(history[0]!.hourlyRateEgp).toBe(23.125)
    expect(history[1]!.hourlyRateEgp).toBe(15.4327)
  })

  it('سعر الساعة اللي بيتقرأ هو نفسه اللي بيتحسب', () => {
    const { sqlite } = setup()
    const saved = saveWorkCenter(sqlite, 1, pressInput)
    expect(getWorkCenterHourlyRate(sqlite, saved.id)).toBe(15.4327)
    expect(getWorkCenterHourlyRate(sqlite, 9999)).toBeNull()
  })

  it('يرفض مدخلات مستحيلة قبل أي كتابة', () => {
    const { sqlite } = setup()
    expect(() => saveWorkCenter(sqlite, 1, { ...pressInput, billableHoursPerMonth: 0 })).toThrow()
    expect(listWorkCenters(sqlite)).toHaveLength(0)
  })

  it('يرفض كود مكرر', () => {
    const { sqlite } = setup()
    saveWorkCenter(sqlite, 1, pressInput)
    expect(() => saveWorkCenter(sqlite, 1, { ...pressInput, name: 'مركز تاني' })).toThrow(/مستخدم/)
  })

  it('مركز لسه من غير تكاليف بيتعرض بصفر بدون ما يرمي خطأ', () => {
    const { sqlite } = setup()
    sqlite
      .prepare(
        `INSERT INTO work_centers (code, name, department, billable_hours_per_month, created_at)
         VALUES ('WC-EMPTY', 'مركز جديد', 'dtf', 0, ?)`
      )
      .run(new Date().toISOString())
    const list = listWorkCenters(sqlite)
    expect(list).toHaveLength(1)
    expect(list[0]!.hourlyRateEgp).toBe(0)
    expect(list[0]!.formula).toContain('مفيش تكاليف')
  })

  it('الميجريشن 003 بينشئ الجدولين وبيمشي أكتر من مرة بأمان', () => {
    const migration = STARTUP_MIGRATIONS.find((m) => m.id === '003_work_centers')
    expect(migration?.sql).toBeTruthy()
    const { sqlite } = setup()
    sqlite.exec(migration!.sql!)
    sqlite.exec(migration!.sql!)
    const tables = sqlite
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('work_centers','work_center_rates')`)
      .all() as Array<{ name: string }>
    expect(tables.map((t) => t.name).sort()).toEqual(['work_center_rates', 'work_centers'])
  })
})
