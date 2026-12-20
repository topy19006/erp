import type { DevicePunch, DeviceUser } from './types'

export interface ParsedAttendanceFile {
  users: DeviceUser[]
  punches: DevicePunch[]
  /** الصيغة اللي اتعرّف عليها، بتظهر في التقرير عشان المستخدم يعرف إيه اللي اتقرا. */
  format: 'csv_header' | 'tab_attlog' | 'csv_simple' | 'unknown'
  skippedLines: number
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** توحيد التاريخ والوقت اللي بيطلعوا من الأجهزة بصيغ مختلفة. */
export function normalizePunchTime(rawDate: string, rawTime?: string): string | null {
  const dateText = (rawDate ?? '').trim()
  const timeText = (rawTime ?? '').trim()
  if (!dateText) return null

  // 2026-03-10 08:15:22 أو 2026-03-10T08:15:22
  const iso = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(dateText)
  if (iso) {
    const [, y, mo, d, h, mi, s] = iso
    return `${y}-${mo}-${d}T${pad(Number(h))}:${mi}:${pad(Number(s ?? '0'))}`
  }
  // تاريخ لوحده ووقت في عمود تاني
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText)
  const timeOnly = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(timeText)
  if (dateOnly && timeOnly) {
    return `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T${pad(Number(timeOnly[1]))}:${timeOnly[2]}:${pad(
      Number(timeOnly[3] ?? '0')
    )}`
  }
  // 10/03/2026 08:15 أو 10-03-2026
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(dateText)
  if (dmy) {
    const [, d, mo, y] = dmy
    const t = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(timeText)
    if (!t) return null
    return `${y}-${pad(Number(mo))}-${pad(Number(d))}T${pad(Number(t[1]))}:${t[2]}:${pad(Number(t[3] ?? '0'))}`
  }
  // 20260310 081522
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(dateText)
  const compactTime = /^(\d{2})(\d{2})(\d{2})$/.exec(timeText)
  if (compact && compactTime) {
    return `${compact[1]}-${compact[2]}-${compact[3]}T${compactTime[1]}:${compactTime[2]}:${compactTime[3]}`
  }
  return null
}

function punchKindFromState(state: string | undefined): 'in' | 'out' | 'unknown' {
  const s = (state ?? '').trim()
  if (s === '0') return 'in'
  if (s === '1') return 'out'
  return 'unknown'
}

function splitLines(content: string): string[] {
  return content
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== '')
}

/**
 * قراءة ملف الحضور اللي الجهاز بيصدّره.
 * بندعم صيغة ZKTeco المعتادة بعناوين، وصيغة attlog الملفوفة بالتاب،
 * وصيغة مبسطة: كود المستخدم ثم التاريخ ثم الوقت.
 */
export function parseAttendanceFile(content: string): ParsedAttendanceFile {
  const lines = splitLines(content)
  const users = new Map<string, DeviceUser>()
  const punches: DevicePunch[] = []
  let skippedLines = 0
  let format: ParsedAttendanceFile['format'] = 'unknown'

  const header = lines[0]?.toLowerCase() ?? ''
  const hasHeader = header.includes('user') || header.includes('name') || header.includes('date')

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (i === 0 && hasHeader) continue

    const tabParts = line.split('\t').map((p) => p.trim())
    const commaParts = line.split(',').map((p) => p.trim())

    // صيغة attlog: USERID ثم وقت كامل ثم الحالة
    if (tabParts.length >= 3 && /\d{4}-\d{2}-\d{2}/.test(tabParts[1] ?? '')) {
      const at = normalizePunchTime(tabParts[1]!, '')
      if (!at) {
        skippedLines++
        continue
      }
      format = 'tab_attlog'
      punches.push({ userId: tabParts[0]!, at, kind: punchKindFromState(tabParts[2]), raw: line })
      continue
    }

    // صيغة بعناوين: No,Name,UserID,Date,Time,...
    if (commaParts.length >= 3) {
      const maybeUser = commaParts[2] ?? ''
      const at = normalizePunchTime(commaParts[3] ?? '', commaParts[4] ?? '')
      if (/^\d+$/.test(maybeUser) && at) {
        format = 'csv_header'
        const name = commaParts[1] ?? ''
        if (name) users.set(maybeUser, { userId: maybeUser, name })
        punches.push({
          userId: maybeUser,
          at,
          kind: punchKindFromState(commaParts[5]),
          raw: line
        })
        continue
      }
      // صيغة مبسطة: UserID,Date,Time
      const simpleAt = normalizePunchTime(commaParts[1] ?? '', commaParts[2] ?? '')
      if (/^\d+$/.test(commaParts[0] ?? '') && simpleAt) {
        format = 'csv_simple'
        punches.push({ userId: commaParts[0]!, at: simpleAt, kind: 'unknown', raw: line })
        continue
      }
    }

    skippedLines++
  }

  return { users: [...users.values()], punches, format, skippedLines }
}

/** استخراج كود المستخدم من اسم ملف بصيغة الاسم ثم الكود. */
export function userIdFromName(name: string): string | null {
  const m = /^(.+?)[_-](\d+)$/.exec(name.trim())
  return m ? m[2]! : null
}
