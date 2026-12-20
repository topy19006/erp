import type Database from 'better-sqlite3'

/**
 * افتراضات تسجيل الإنتاج: الماكينة والوردية.
 *
 * الهدف إن العامل ما يكتبش حاجة كل مرة، وفي نفس الوقت ما يتجبرش على إدخال
 * بيبطّأه: لو مفيش اقتراح بنسيب الحقل فاضي، والتقرير يعرضه «غير مسجل».
 *
 *  1. الوردية بتتحسب من وقت التسجيل: بنقرأ ورديات الموارد البشرية (hr_shifts)،
 *     ولو مفيش بنستخدم نوافذ افتراضية (٨ص–٨م صباحي، ٨م–٨ص مسائي)، ولو فيه
 *     إعداد `shift_windows_json` في app_settings بياخد الأولوية.
 *  2. الماكينة بتتقترح من آخر ماكينة سجّلها نفس العامل في نفس القسم.
 */

export interface ShiftWindow {
  name: string
  start: string
  end: string
}

export interface EntryDefaultsInput {
  department: string
  employeeId?: number | null
  /** وقت التسجيل (ISO أو HH:MM). فاضي = الوقت الحالي. */
  at?: string | null
}

export interface EntryDefaults {
  machineName: string
  shiftName: string
  machines: string[]
  shifts: ShiftWindow[]
}

const DEFAULT_WINDOWS: ShiftWindow[] = [
  { name: 'صباحي', start: '08:00', end: '20:00' },
  { name: 'مسائي', start: '20:00', end: '08:00' }
]

function minutesOfDay(raw: string): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(raw.trim())
  if (!match) return null
  const h = Number(match[1])
  const m = Number(match[2])
  if (h < 0 || h > 23 || m < 0 || m > 59) return null
  return h * 60 + m
}

function clockOf(at?: string | null): number {
  if (at) {
    const hhmm = minutesOfDay(at)
    if (hhmm !== null) return hhmm
    const parsed = new Date(at)
    if (!Number.isNaN(parsed.getTime())) return parsed.getHours() * 60 + parsed.getMinutes()
  }
  const now = new Date()
  return now.getHours() * 60 + now.getMinutes()
}

function parseWindows(json: string): ShiftWindow[] {
  try {
    const raw = JSON.parse(json) as unknown
    if (!Array.isArray(raw)) return []
    const out: ShiftWindow[] = []
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const name = typeof row.name === 'string' ? row.name.trim() : ''
      const start = typeof row.start === 'string' ? row.start : ''
      const end = typeof row.end === 'string' ? row.end : ''
      if (name && minutesOfDay(start) !== null && minutesOfDay(end) !== null) {
        out.push({ name, start, end })
      }
    }
    return out
  } catch {
    return []
  }
}

export function listShiftWindows(sqlite: Database.Database): ShiftWindow[] {
  const rows = sqlite
    .prepare(`SELECT name, start_time AS startTime, end_time AS endTime FROM hr_shifts ORDER BY start_time ASC`)
    .all() as Array<{ name: string; startTime: string; endTime: string }>
  const windows = rows
    .filter((r) => minutesOfDay(r.startTime) !== null && minutesOfDay(r.endTime) !== null)
    .map((r) => ({ name: r.name, start: r.startTime, end: r.endTime }))
  if (windows.length > 0) return windows

  const setting = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = 'shift_windows_json'`)
    .get() as { value: string } | undefined
  const configured = setting ? parseWindows(setting.value) : []
  if (configured.length > 0) return configured

  return DEFAULT_WINDOWS
}

/** اسم الوردية اللي الوقت الحالي (أو الوقت المُمرَّر) واقع فيها. */
export function resolveShiftName(sqlite: Database.Database, at?: string | null): string {
  const windows = listShiftWindows(sqlite)
  const now = clockOf(at)
  for (const w of windows) {
    const start = minutesOfDay(w.start)!
    const end = minutesOfDay(w.end)!
    if (start === end) continue
    const inside = start < end ? now >= start && now < end : now >= start || now < end
    if (inside) return w.name
  }
  // الوقت مش جوه أي وردية: بنرجع الوردية اللي بدأت آخر مرة (أقرب بداية قبل الوقت).
  let best: ShiftWindow | null = null
  let bestStart = -1
  for (const w of windows) {
    const start = minutesOfDay(w.start)!
    if (start <= now && start > bestStart) {
      best = w
      bestStart = start
    }
  }
  return (best ?? windows[0])?.name ?? ''
}

/** آخر ماكينة سجّلها نفس العامل في نفس القسم (فاضية = مفيش سجل). */
export function suggestMachineName(
  sqlite: Database.Database,
  employeeId: number | null | undefined,
  department: string
): string {
  if (!employeeId) return ''
  const queries: Record<string, string> = {
    silk_screen: `SELECT machine_name AS machineName FROM silk_stage_logs
                  WHERE employee_id = ? AND TRIM(machine_name) <> ''
                  ORDER BY work_date DESC, id DESC LIMIT 1`,
    sewing_own: `SELECT machine_name AS machineName FROM sewing_operation_logs
                 WHERE employee_id = ? AND TRIM(machine_name) <> ''
                 ORDER BY work_date DESC, id DESC LIMIT 1`,
    sewing_cmt: `SELECT machine_name AS machineName FROM sewing_operation_logs
                 WHERE employee_id = ? AND TRIM(machine_name) <> ''
                 ORDER BY work_date DESC, id DESC LIMIT 1`,
    dtf: `SELECT '' AS machineName`
  }
  const sql = queries[department]
  if (!sql) return ''
  const row = sqlite.prepare(sql).get(employeeId) as { machineName: string } | undefined
  return (row?.machineName ?? '').trim()
}

/** الماكينات المعروفة في القسم: اللي اتسجلت قبل كده + مراكز العمل. */
export function listMachineNames(sqlite: Database.Database, department: string): string[] {
  const names = new Set<string>()
  const add = (rows: Array<{ name: string | null }>): void => {
    for (const r of rows) {
      const value = (r.name ?? '').trim()
      if (value) names.add(value)
    }
  }
  if (department === 'silk_screen') {
    add(
      sqlite
        .prepare(
          `SELECT DISTINCT machine_name AS name FROM silk_stage_logs WHERE TRIM(machine_name) <> ''`
        )
        .all() as Array<{ name: string | null }>
    )
  }
  if (department === 'sewing_own' || department === 'sewing_cmt') {
    add(
      sqlite
        .prepare(
          `SELECT DISTINCT machine_name AS name FROM sewing_operation_logs WHERE TRIM(machine_name) <> ''`
        )
        .all() as Array<{ name: string | null }>
    )
    add(
      sqlite
        .prepare(
          `SELECT DISTINCT machine_name AS name FROM sewing_cutting_logs WHERE TRIM(machine_name) <> ''`
        )
        .all() as Array<{ name: string | null }>
    )
  }
  if (department === 'dtf') {
    add(sqlite.prepare(`SELECT name FROM dtf_printers`).all() as Array<{ name: string | null }>)
  }
  if (department === 'lc') {
    add(sqlite.prepare(`SELECT name FROM lc_machines`).all() as Array<{ name: string | null }>)
  }
  add(
    sqlite
      .prepare(`SELECT name FROM work_centers WHERE department = ?`)
      .all(department) as Array<{ name: string | null }>
  )
  return Array.from(names).sort((a, b) => a.localeCompare(b, 'ar'))
}

export function getEntryDefaults(
  sqlite: Database.Database,
  input: EntryDefaultsInput
): EntryDefaults {
  return {
    machineName: suggestMachineName(sqlite, input.employeeId, input.department),
    shiftName: resolveShiftName(sqlite, input.at),
    machines: listMachineNames(sqlite, input.department),
    shifts: listShiftWindows(sqlite)
  }
}

/** القيمة النهائية المخزّنة: اللي المستخدم كتبه، وإلا الوردية المحسوبة من الوقت. */
export function resolveEntryShift(
  sqlite: Database.Database,
  provided: string | null | undefined,
  at?: string | null
): string {
  const value = (provided ?? '').trim()
  if (value) return value
  return resolveShiftName(sqlite, at)
}
