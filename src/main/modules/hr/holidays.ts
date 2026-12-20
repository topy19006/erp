import type Database from 'better-sqlite3'
import { writeAuditLog } from '@main/services/audit'

export interface HrHolidayDto {
  id: number
  holidayDate: string
  name: string
  createdAt: string
}

/** العطلات الرسمية: بيستخدمها حساب الإضافي عشان يفرق بين اليوم العادي والعطلة. */
export function listHolidays(sqlite: Database.Database): HrHolidayDto[] {
  return sqlite
    .prepare(
      `SELECT id, holiday_date AS holidayDate, name, created_at AS createdAt
       FROM hr_holidays ORDER BY holiday_date ASC`
    )
    .all() as HrHolidayDto[]
}

export function saveHoliday(
  sqlite: Database.Database,
  actorUserId: number,
  input: { id?: number; holidayDate: string; name: string }
): HrHolidayDto {
  const name = input.name.trim()
  if (!name) throw new Error('اسم العطلة مطلوب')
  const duplicate = sqlite
    .prepare(`SELECT id FROM hr_holidays WHERE holiday_date = ? AND id != ?`)
    .get(input.holidayDate, input.id ?? 0) as { id: number } | undefined
  if (duplicate) throw new Error('التاريخ ده متسجل كعطلة بالفعل')

  let id = input.id ?? 0
  if (input.id) {
    sqlite
      .prepare(`UPDATE hr_holidays SET holiday_date = ?, name = ? WHERE id = ?`)
      .run(input.holidayDate, name, input.id)
    id = input.id
  } else {
    const res = sqlite
      .prepare(`INSERT INTO hr_holidays (holiday_date, name, created_at) VALUES (?, ?, ?)`)
      .run(input.holidayDate, name, new Date().toISOString())
    id = Number(res.lastInsertRowid)
  }
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: input.id ? 'UPDATE_HR_HOLIDAY' : 'CREATE_HR_HOLIDAY',
    tableName: 'hr_holidays',
    recordId: String(id),
    newValue: input
  })
  return listHolidays(sqlite).find((h) => h.id === id)!
}

export function deleteHoliday(sqlite: Database.Database, actorUserId: number, id: number): void {
  sqlite.prepare(`DELETE FROM hr_holidays WHERE id = ?`).run(id)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DELETE_HR_HOLIDAY',
    tableName: 'hr_holidays',
    recordId: String(id)
  })
}
