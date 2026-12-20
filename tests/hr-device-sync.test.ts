import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { STARTUP_MIGRATIONS } from '@main/db/migrations'
import { normalizePunchTime, parseAttendanceFile } from '@main/modules/hr/devices/parsers'
import {
  autoMapDeviceUsersByName,
  insertPunches,
  listDeviceUsers,
  listDevices,
  listPunches,
  mapDeviceUser,
  saveDevice,
  upsertDeviceUsers
} from '@main/modules/hr/devices/store'
import { importAttendanceFromPath, syncDevice } from '@main/modules/hr/devices/sync'
import { applyDeviceAttendance, proposeAttendance, workDateForPunch } from '@main/modules/hr/devices/apply'
import {
  getAdmsState,
  startAdmsServer,
  stopAdmsServer,
  testPort
} from '@main/modules/hr/devices/admsServer'
import { saveShift } from '@main/modules/hr/hrV2'
import { saveEmployeeShift } from '@main/modules/hr/shifts'
import { generatePayrollRun } from '@main/modules/hr/service'
import type { AttendanceDeviceAdapter } from '@main/modules/hr/devices/types'
import { toMoneyInt } from '@shared/money'
import { writeFileSync, mkdtempSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  for (const m of STARTUP_MIGRATIONS) {
    if (m.sql) ctx.sqlite.exec(m.sql)
    if (m.apply) m.apply(ctx.sqlite)
  }
  const sqlite = ctx.sqlite
  const emp = sqlite
    .prepare(
      `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int,
                              fixed_allowance_int, status, hire_date, created_at)
       VALUES ('EMP-1', 'أحمد محمد', 'sewing', 'monthly', ?, 0, 'active', '2026-01-01', ?)`
    )
    .run(toMoneyInt(4000), new Date().toISOString())
  const employeeId = Number(emp.lastInsertRowid)
  const shift = saveShift(sqlite, 1, {
    name: 'صباحي',
    startTime: '08:00',
    endTime: '16:00',
    graceMinutes: 15,
    lateDeductionPerMinEgp: 0,
    earlyLeaveDeductionPerMinEgp: 0
  })
  saveEmployeeShift(sqlite, 1, { employeeId, shiftId: shift.id, effectiveFrom: '2026-01-01' })
  return { sqlite, employeeId, shiftId: shift.id }
}

describe('قراءة ملفات أجهزة البصمة', () => {
  it('بتفهم وقت البصمة بكل الصيغ المعتادة', () => {
    expect(normalizePunchTime('2026-03-10 08:15:22')).toBe('2026-03-10T08:15:22')
    expect(normalizePunchTime('2026-03-10T08:15')).toBe('2026-03-10T08:15:00')
    expect(normalizePunchTime('10/03/2026', '08:15')).toBe('2026-03-10T08:15:00')
    expect(normalizePunchTime('20260310', '081522')).toBe('2026-03-10T08:15:22')
    expect(normalizePunchTime('نص غلط')).toBeNull()
  })

  it('ملف بعناوين: بيقرا الاسم والكود والوقت', () => {
    const content = [
      'No,Name,UserID,Date,Time,State,Type',
      '1,أحمد محمد,101,2026-03-10,08:02:11,0,1',
      '2,أحمد محمد,101,2026-03-10,16:05:40,1,1',
      'سطر مش مفهوم'
    ].join('\n')
    const parsed = parseAttendanceFile(content)
    expect(parsed.format).toBe('csv_header')
    expect(parsed.punches).toHaveLength(2)
    expect(parsed.punches[0]!.kind).toBe('in')
    expect(parsed.users[0]!.name).toBe('أحمد محمد')
    expect(parsed.skippedLines).toBe(1)
  })

  it('ملف attlog بالتاب', () => {
    const content = ['101\t2026-03-11 08:10:00\t0\t1', '101\t2026-03-11 16:20:00\t1\t1'].join('\n')
    const parsed = parseAttendanceFile(content)
    expect(parsed.format).toBe('tab_attlog')
    expect(parsed.punches).toHaveLength(2)
  })

  it('صيغة مبسطة: كود ثم تاريخ ثم وقت', () => {
    const parsed = parseAttendanceFile('101,2026-03-12,08:00:00')
    expect(parsed.format).toBe('csv_simple')
    expect(parsed.punches).toHaveLength(1)
  })
})

describe('حفظ البصمات ومنع التكرار', () => {
  it('نفس البصمة ما تتسجلش مرتين', () => {
    const { sqlite } = setup()
    const device = saveDevice(sqlite, 1, { name: 'جهاز المدخل', kind: 'lan', serialNo: 'ZK-001' })
    const punches = [
      { userId: '101', at: '2026-03-10T08:00:00', kind: 'in' as const },
      { userId: '101', at: '2026-03-10T16:00:00', kind: 'out' as const }
    ]
    const first = insertPunches(sqlite, {
      deviceId: device.id,
      deviceSerial: 'ZK-001',
      source: 'lan',
      punches
    })
    expect(first.inserted).toBe(2)
    expect(first.unmatched).toBe(2)
    const second = insertPunches(sqlite, {
      deviceId: device.id,
      deviceSerial: 'ZK-001',
      source: 'lan',
      punches
    })
    expect(second.inserted).toBe(0)
    expect(second.duplicates).toBe(2)
    expect(listPunches(sqlite)).toHaveLength(2)
  })

  it('نفس الوقت على جهازين مختلفين بيتسجل مرتين', () => {
    const { sqlite } = setup()
    const a = saveDevice(sqlite, 1, { name: 'جهاز ١', kind: 'lan', serialNo: 'ZK-A' })
    const b = saveDevice(sqlite, 1, { name: 'جهاز ٢', kind: 'lan', serialNo: 'ZK-B' })
    const punches = [{ userId: '101', at: '2026-03-10T08:00:00', kind: 'in' as const }]
    insertPunches(sqlite, { deviceId: a.id, deviceSerial: 'ZK-A', source: 'lan', punches })
    insertPunches(sqlite, { deviceId: b.id, deviceSerial: 'ZK-B', source: 'lan', punches })
    expect(listPunches(sqlite)).toHaveLength(2)
  })
})

describe('ربط مستخدمي الجهاز بالموظفين', () => {
  it('الربط التلقائي بالاسم المطابق لموظف واحد بس', () => {
    const { sqlite, employeeId } = setup()
    const device = saveDevice(sqlite, 1, { name: 'جهاز', kind: 'lan', serialNo: 'ZK-1' })
    upsertDeviceUsers(sqlite, device.id, [
      { userId: '101', name: 'أحمد محمد' },
      { userId: '102', name: 'اسم مش موجود' }
    ])
    const mapped = autoMapDeviceUsersByName(sqlite, 1, device.id)
    expect(mapped).toBe(1)
    const users = listDeviceUsers(sqlite, device.id)
    expect(users.find((u) => u.deviceUserId === '101')!.employeeId).toBe(employeeId)
    expect(users.find((u) => u.deviceUserId === '102')!.employeeId).toBeNull()
  })

  it('الربط اليدوي بيوصل البصمات القديمة كمان', () => {
    const { sqlite, employeeId } = setup()
    const device = saveDevice(sqlite, 1, { name: 'جهاز', kind: 'lan', serialNo: 'ZK-2' })
    upsertDeviceUsers(sqlite, device.id, [{ userId: '101', name: '' }])
    insertPunches(sqlite, {
      deviceId: device.id,
      deviceSerial: 'ZK-2',
      source: 'lan',
      punches: [{ userId: '101', at: '2026-03-10T08:00:00', kind: 'in' }]
    })
    const user = listDeviceUsers(sqlite, device.id)[0]!
    mapDeviceUser(sqlite, 1, { id: user.id, employeeId })
    expect(listPunches(sqlite)[0]!.employeeId).toBe(employeeId)
  })
})

describe('مقارنة البصمات بالحضور اليدوي', () => {
  function seedPunchDay(sqlite: ReturnType<typeof setup>['sqlite'], employeeId: number) {
    const device = saveDevice(sqlite, 1, { name: 'جهاز', kind: 'lan', serialNo: 'ZK-3' })
    upsertDeviceUsers(sqlite, device.id, [{ userId: '101', name: 'أحمد محمد' }])
    mapDeviceUser(sqlite, 1, { id: listDeviceUsers(sqlite, device.id)[0]!.id, employeeId })
    insertPunches(sqlite, {
      deviceId: device.id,
      deviceSerial: 'ZK-3',
      source: 'lan',
      punches: [
        { userId: '101', at: '2026-03-10T08:20:00', kind: 'in' },
        { userId: '101', at: '2026-03-10T15:30:00', kind: 'out' }
      ]
    })
  }

  it('يوم عادي: بيتطبق ويحسب التأخير والانصراف المبكر', () => {
    const { sqlite, employeeId, shiftId } = setup()
    seedPunchDay(sqlite, employeeId)
    const proposal = proposeAttendance(sqlite, { month: '2026-03' })
    expect(proposal).toHaveLength(1)
    expect(proposal[0]!.conflicts).toEqual([])

    const result = applyDeviceAttendance(sqlite, 1, { employeeId, workDate: '2026-03-10' })
    expect(result.lateMinutes).toBe(5)
    expect(result.earlyLeaveMinutes).toBe(15)
    const row = sqlite
      .prepare(
        `SELECT check_in AS checkIn, check_out AS checkOut, shift_id AS shiftId,
                applied_from_device AS applied
         FROM hr_daily_attendance WHERE employee_id = ? AND work_date = '2026-03-10'`
      )
      .get(employeeId) as { checkIn: string; checkOut: string; shiftId: number; applied: number }
    expect(row.checkIn).toBe('08:20')
    expect(row.checkOut).toBe('15:30')
    expect(row.shiftId).toBe(shiftId)
    expect(row.applied).toBe(1)
  })

  it('التسجيل اليدوي بيتعرض كتعارض ومش بيتشال غير بتأكيد', () => {
    const { sqlite, employeeId } = setup()
    seedPunchDay(sqlite, employeeId)
    sqlite
      .prepare(
        `INSERT INTO hr_daily_attendance (employee_id, work_date, status, check_in, check_out,
           late_minutes, overtime_hours, deduction_amount_int, notes, created_at)
         VALUES (?, '2026-03-10', 'present', '08:00', '16:00', 0, 0, 0, 'يدوي', ?)`
      )
      .run(employeeId, new Date().toISOString())

    const proposal = proposeAttendance(sqlite, { month: '2026-03' })
    expect(proposal[0]!.conflicts).toContain('manual')
    expect(() => applyDeviceAttendance(sqlite, 1, { employeeId, workDate: '2026-03-10' })).toThrow()
    applyDeviceAttendance(sqlite, 1, { employeeId, workDate: '2026-03-10', overwriteManual: true })
    const row = sqlite
      .prepare(`SELECT check_in AS checkIn FROM hr_daily_attendance WHERE employee_id = ?`)
      .get(employeeId) as { checkIn: string }
    expect(row.checkIn).toBe('08:20')
  })

  it('يوم إجازة معتمدة أو مسير مرحّل: بيتعرض تعارض والتطبيق بيترفض', () => {
    const { sqlite, employeeId } = setup()
    seedPunchDay(sqlite, employeeId)
    sqlite
      .prepare(
        `INSERT INTO hr_leave_requests (employee_id, leave_type, from_date, to_date, days_count,
           reason, status, created_at)
         VALUES (?, 'annual', '2026-03-10', '2026-03-10', 1, '', 'approved', ?)`
      )
      .run(employeeId, new Date().toISOString())

    const proposal = proposeAttendance(sqlite, { month: '2026-03' })
    expect(proposal[0]!.conflicts).toContain('leave')
    expect(() =>
      applyDeviceAttendance(sqlite, 1, { employeeId, workDate: '2026-03-10' })
    ).toThrow(/إجازة معتمدة/)
  })

  it('مسير الشهر مرحّل: مفيش تعديل تلقائي', () => {
    const { sqlite, employeeId } = setup()
    seedPunchDay(sqlite, employeeId)
    generatePayrollRun(sqlite, 1, 'admin', {
      month: '2026-03',
      overtimeHoursByEmployee: {},
      deductionsByEmployee: {}
    })
    const proposal = proposeAttendance(sqlite, { month: '2026-03' })
    expect(proposal[0]!.conflicts).toContain('payroll_locked')
    expect(() =>
      applyDeviceAttendance(sqlite, 1, { employeeId, workDate: '2026-03-10' })
    ).toThrow(/مرحّل/)
  })

  it('وردية الليل: بصمة بعد نص الليل بترجع لليوم اللي قبله', () => {
    expect(workDateForPunch('2026-03-11T01:30:00', '04:00')).toBe('2026-03-10')
    expect(workDateForPunch('2026-03-10T09:00:00', '04:00')).toBe('2026-03-10')
  })
})

describe('محاكاة جهاز على الشبكة', () => {
  it('المزامنة بتسحب المستخدمين والبصمات وتسجل العملية', async () => {
    const { sqlite, employeeId } = setup()
    const device = saveDevice(sqlite, 1, {
      name: 'جهاز الشبكة',
      kind: 'lan',
      ip: '192.168.1.50',
      serialNo: 'ZK-SIM'
    })
    const fake: AttendanceDeviceAdapter = {
      testConnection: async () => ({ ok: true, message: 'متوصل' }),
      fetchUsers: async () => [{ userId: '101', name: 'أحمد محمد' }],
      fetchPunches: async () => [
        { userId: '101', at: '2026-03-10T08:00:00', kind: 'in' },
        { userId: '101', at: '2026-03-10T16:00:00', kind: 'out' }
      ],
      close: async () => undefined
    }
    const result = await syncDevice(sqlite, 1, {
      id: device.id,
      fromDate: '2026-03-01',
      toDate: '2026-03-31',
      adapterFactory: () => fake
    })
    expect(result.ok).toBe(true)
    expect(result.punchesNew).toBe(2)
    expect(listDeviceUsers(sqlite, device.id)[0]!.employeeId).toBe(employeeId)
    const log = sqlite
      .prepare(`SELECT status, punches_new AS punchesNew FROM hr_device_sync_log ORDER BY id DESC LIMIT 1`)
      .get() as { status: string; punchesNew: number }
    expect(log.status).toBe('ok')
    expect(log.punchesNew).toBe(2)
    expect(listDevices(sqlite)[0]!.lastSyncStatus).toContain('2')
  })

  it('جهاز مش متوصل: رسالة واضحة ومفيش انهيار', async () => {
    const { sqlite } = setup()
    const device = saveDevice(sqlite, 1, { name: 'مقفول', kind: 'lan', ip: '10.0.0.9' })
    const fake: AttendanceDeviceAdapter = {
      testConnection: async () => ({ ok: false, message: 'مش قادر أوصل للجهاز: timeout' }),
      fetchUsers: async () => [],
      fetchPunches: async () => [],
      close: async () => undefined
    }
    const result = await syncDevice(sqlite, 1, {
      id: device.id,
      fromDate: '2026-03-01',
      toDate: '2026-03-31',
      adapterFactory: () => fake
    })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('مش قادر')
  })
})

describe('استيراد ملف من فلاشة', () => {
  it('بيستورد ويطلع المكرر', async () => {
    const { sqlite, employeeId } = setup()
    const dir = mkdtempSync(join(tmpdir(), 'zk-file-'))
    const file = join(dir, 'attlog.txt')
    writeFileSync(file, '101\t2026-03-10 08:00:00\t0\t1\n101\t2026-03-10 16:00:00\t1\t1\n', 'utf8')
    const device = saveDevice(sqlite, 1, { name: 'ملف', kind: 'file', serialNo: 'FILE-1' })
    upsertDeviceUsers(sqlite, device.id, [{ userId: '101', name: 'أحمد محمد' }])
    mapDeviceUser(sqlite, 1, { id: listDeviceUsers(sqlite, device.id)[0]!.id, employeeId })

    const first = await importAttendanceFromPath(sqlite, 1, { deviceId: device.id, filePath: file })
    expect(first.punchesNew).toBe(2)
    const second = await importAttendanceFromPath(sqlite, 1, { deviceId: device.id, filePath: file })
    expect(second.punchesNew).toBe(0)
    expect(second.punchesDup).toBe(2)
  })
})

describe('استقبال البصمات تلقائيًا', () => {
  const port = 18081

  afterEach(async () => {
    await stopAdmsServer()
  })

  it('الجهاز بيعمل handshake وبعدها بيرفع بصماته', async () => {
    const { sqlite } = setup()
    const start = await startAdmsServer(sqlite, port)
    expect(start.ok).toBe(true)

    const handshake = await fetch(`http://127.0.0.1:${port}/iclock/cdata?SN=ZK-ADMS&options=all`)
    const text = await handshake.text()
    expect(text).toContain('GET OPTION FROM')

    const body = '101\t2026-03-10 08:00:00\t0\t1\t0\t0\n101\t2026-03-10 16:00:00\t1\t1\t0\t0'
    const push = await fetch(`http://127.0.0.1:${port}/iclock/cdata?SN=ZK-ADMS&table=ATTLOG`, {
      method: 'POST',
      body
    })
    expect(await push.text()).toBe('OK')
    expect(listPunches(sqlite)).toHaveLength(2)

    // نفس الرفع تاني مايزودش بصمات
    await fetch(`http://127.0.0.1:${port}/iclock/cdata?SN=ZK-ADMS&table=ATTLOG`, {
      method: 'POST',
      body
    })
    expect(listPunches(sqlite)).toHaveLength(2)
    expect(getAdmsState().running).toBe(true)
  })

  it('منفذ مشغول: رسالة واضحة والبرنامج بيكمل', async () => {
    const { sqlite } = setup()
    await startAdmsServer(sqlite, port)
    const second = await startAdmsServer(sqlite, port)
    expect(second.ok).toBe(true)

    const busy = await testPort(port)
    expect(busy.ok).toBe(false)
    expect(busy.message).toContain('مشغول')
  })
})
