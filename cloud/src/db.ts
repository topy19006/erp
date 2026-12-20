/**
 * طبقة البيانات — D1 في الإنتاج، ونفس الواجهة دي بيتنفذ عليها شيم SQLite
 * في الاختبارات (tests/stubs/d1.ts)، فالاستعلامات اللي بتتجرّب هي نفسها اللي بتشتغل.
 */

export interface D1Result<T = unknown> {
  success: boolean
  results?: T[]
  meta?: Record<string, unknown>
}

export interface D1Statement {
  bind(...values: unknown[]): D1Statement
  first<T = unknown>(column?: string): Promise<T | null>
  all<T = unknown>(): Promise<D1Result<T>>
  run(): Promise<D1Result>
}

export interface D1Database {
  prepare(query: string): D1Statement
  batch(statements: D1Statement[]): Promise<D1Result[]>
  exec(query: string): Promise<unknown>
}

export type LicenseKind = 'trial' | 'annual' | 'perpetual'
export type LicenseState = 'active' | 'suspended' | 'revoked'

export interface LicenseRow {
  id: string
  code: string
  customer_name: string
  contact: string | null
  note: string | null
  edition: string
  kind: LicenseKind
  status: LicenseState
  issued_at: string
  expires_at: string | null
  grace_days: number
  max_devices: number
  /** لو متحددة، الكود مقفول على البصمة دي ومرفوض على أي جهاز تاني. */
  expected_fingerprint?: string | null
  /** خطة المدة التجارية: daily / monthly / quarterly / annual / perpetual. */
  plan?: string | null
  /** السعر بالجنيه — null يعني مش مسجّل. */
  price_egp?: number | null
  /** ميزات الترخيص (JSON array) — null = كل الميزات. */
  features?: string | null
  created_at: string
  updated_at: string
}

export interface LicenseListRow extends LicenseRow {
  devices_active: number
  last_seen_at: string | null
}

export interface DeviceRow {
  id: string
  license_id: string
  fingerprint: string
  machine_name: string | null
  app_version: string | null
  activated_at: string
  last_seen_at: string | null
  deactivated_at: string | null
}

export interface LogRow {
  id: number
  ts: string
  endpoint: string
  license_id: string | null
  fingerprint: string | null
  ip: string | null
  status: number
  reason: string | null
}

function likeTerm(q: string): string {
  return `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
}

export async function getLicenseByCode(db: D1Database, code: string): Promise<LicenseRow | null> {
  return db.prepare('SELECT * FROM licenses WHERE code = ?').bind(code).first<LicenseRow>()
}

export async function getLicenseById(db: D1Database, id: string): Promise<LicenseRow | null> {
  return db.prepare('SELECT * FROM licenses WHERE id = ?').bind(id).first<LicenseRow>()
}

export async function listLicenses(
  db: D1Database,
  options: { q?: string; status?: string; limit?: number }
): Promise<LicenseListRow[]> {
  const where: string[] = []
  const params: unknown[] = []
  if (options.q) {
    where.push(
      "(l.customer_name LIKE ? ESCAPE '\\' OR l.code LIKE ? ESCAPE '\\' OR IFNULL(l.contact,'') LIKE ? ESCAPE '\\')"
    )
    const term = likeTerm(options.q)
    params.push(term, term, term)
  }
  if (options.status && options.status !== 'all') {
    where.push('l.status = ?')
    params.push(options.status)
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const limit = Math.min(Math.max(options.limit ?? 200, 1), 500)
  const result = await db
    .prepare(
      `SELECT l.*,
              (SELECT COUNT(*) FROM devices d WHERE d.license_id = l.id AND d.deactivated_at IS NULL) AS devices_active,
              (SELECT MAX(d.last_seen_at) FROM devices d WHERE d.license_id = l.id) AS last_seen_at
         FROM licenses l
         ${clause}
        ORDER BY l.created_at DESC
        LIMIT ?`
    )
    .bind(...params, limit)
    .all<LicenseListRow>()
  return result.results ?? []
}

export async function insertLicense(db: D1Database, row: LicenseRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO licenses
        (id, code, customer_name, contact, note, edition, kind, status, issued_at, expires_at, grace_days, max_devices, expected_fingerprint, plan, price_egp, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      row.id,
      row.code,
      row.customer_name,
      row.contact,
      row.note,
      row.edition,
      row.kind,
      row.status,
      row.issued_at,
      row.expires_at,
      row.grace_days,
      row.max_devices,
      row.expected_fingerprint ?? null,
      row.plan ?? null,
      row.price_egp ?? null,
      row.created_at,
      row.updated_at
    )
    .run()
}

export async function updateLicense(
  db: D1Database,
  id: string,
  fields: Partial<
    Pick<
      LicenseRow,
      | 'status'
      | 'expires_at'
      | 'max_devices'
      | 'note'
      | 'customer_name'
      | 'contact'
      | 'expected_fingerprint'
      | 'plan'
      | 'price_egp'
      | 'updated_at'
    >
  >
): Promise<void> {
  const keys = Object.keys(fields) as (keyof typeof fields)[]
  if (keys.length === 0) return
  const assignments = keys.map((key) => `${key} = ?`).join(', ')
  const values = keys.map((key) => fields[key] as unknown)
  await db
    .prepare(`UPDATE licenses SET ${assignments} WHERE id = ?`)
    .bind(...values, id)
    .run()
}

export async function listDevices(db: D1Database, licenseId: string): Promise<DeviceRow[]> {
  const result = await db
    .prepare('SELECT * FROM devices WHERE license_id = ? ORDER BY activated_at DESC')
    .bind(licenseId)
    .all<DeviceRow>()
  return result.results ?? []
}

export async function findDevice(
  db: D1Database,
  licenseId: string,
  fingerprint: string
): Promise<DeviceRow | null> {
  return db
    .prepare('SELECT * FROM devices WHERE license_id = ? AND fingerprint = ?')
    .bind(licenseId, fingerprint)
    .first<DeviceRow>()
}

export async function countActiveDevices(db: D1Database, licenseId: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS c FROM devices WHERE license_id = ? AND deactivated_at IS NULL')
    .bind(licenseId)
    .first<{ c: number }>()
  return Number(row?.c ?? 0)
}

export async function insertDevice(
  db: D1Database,
  row: Pick<DeviceRow, 'id' | 'license_id' | 'fingerprint' | 'machine_name' | 'app_version' | 'activated_at' | 'last_seen_at'>
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO devices (id, license_id, fingerprint, machine_name, app_version, activated_at, last_seen_at, deactivated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`
    )
    .bind(
      row.id,
      row.license_id,
      row.fingerprint,
      row.machine_name,
      row.app_version,
      row.activated_at,
      row.last_seen_at
    )
    .run()
}

export async function touchDevice(
  db: D1Database,
  deviceId: string,
  lastSeenAt: string,
  appVersion: string | null,
  machineName: string | null
): Promise<void> {
  await db
    .prepare(
      `UPDATE devices
          SET last_seen_at = ?,
              app_version = COALESCE(?, app_version),
              machine_name = COALESCE(?, machine_name),
              deactivated_at = NULL
        WHERE id = ?`
    )
    .bind(lastSeenAt, appVersion, machineName, deviceId)
    .run()
}

export async function deactivateDeviceById(
  db: D1Database,
  deviceId: string,
  at: string
): Promise<void> {
  await db.prepare('UPDATE devices SET deactivated_at = ? WHERE id = ?').bind(at, deviceId).run()
}

export async function deactivateDeviceByFingerprint(
  db: D1Database,
  licenseId: string,
  fingerprint: string,
  at: string
): Promise<void> {
  await db
    .prepare(
      'UPDATE devices SET deactivated_at = ? WHERE license_id = ? AND fingerprint = ? AND deactivated_at IS NULL'
    )
    .bind(at, licenseId, fingerprint)
    .run()
}

export async function logRequest(
  db: D1Database,
  entry: {
    ts: string
    endpoint: string
    license_id?: string | null
    fingerprint?: string | null
    ip?: string | null
    status: number
    reason?: string | null
  }
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO api_log (ts, endpoint, license_id, fingerprint, ip, status, reason) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      entry.ts,
      entry.endpoint,
      entry.license_id ?? null,
      entry.fingerprint ?? null,
      entry.ip ?? null,
      entry.status,
      entry.reason ?? null
    )
    .run()
}

/** عدّاد نافذة زمنية — بيرجّع عدد الطلبات في النافذة الحالية بعد الزيادة. */
export async function hitRateLimit(
  db: D1Database,
  bucket: string,
  windowStart: number
): Promise<number> {
  await db
    .prepare(
      `INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(bucket) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END,
         window_start = excluded.window_start`
    )
    .bind(bucket, windowStart)
    .run()
  const row = await db
    .prepare('SELECT count FROM rate_limits WHERE bucket = ?')
    .bind(bucket)
    .first<{ count: number }>()
  return Number(row?.count ?? 0)
}

export async function pruneRateLimits(db: D1Database, olderThanEpoch: number): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(olderThanEpoch).run()
}

export interface StatsRow {
  total: number
  active: number
  suspended: number
  revoked: number
  expiring_30: number
  devices_active: number
  /** إجمالي اللي دخل بالجنيه (مجموع الأسعار المسجّلة). */
  revenue_egp: number
  /** عدد التراخيص اللي ليها سعر مسجّل. */
  paid_licenses: number
}

export async function getStats(
  db: D1Database,
  todayIso: string,
  in30DaysIso: string
): Promise<StatsRow> {
  const licenses = await db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
              SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) AS suspended,
              SUM(CASE WHEN status = 'revoked' THEN 1 ELSE 0 END) AS revoked,
              SUM(CASE WHEN status = 'active' AND expires_at IS NOT NULL AND expires_at >= ? AND expires_at <= ? THEN 1 ELSE 0 END) AS expiring_30,
              COALESCE(SUM(CASE WHEN price_egp IS NOT NULL AND price_egp > 0 THEN price_egp ELSE 0 END), 0) AS revenue_egp,
              SUM(CASE WHEN price_egp IS NOT NULL AND price_egp > 0 THEN 1 ELSE 0 END) AS paid_licenses
         FROM licenses`
    )
    .bind(todayIso, in30DaysIso)
    .first<Omit<StatsRow, 'devices_active'>>()
  const devices = await db
    .prepare('SELECT COUNT(*) AS c FROM devices WHERE deactivated_at IS NULL')
    .first<{ c: number }>()
  return {
    total: Number(licenses?.total ?? 0),
    active: Number(licenses?.active ?? 0),
    suspended: Number(licenses?.suspended ?? 0),
    revoked: Number(licenses?.revoked ?? 0),
    expiring_30: Number(licenses?.expiring_30 ?? 0),
    devices_active: Number(devices?.c ?? 0),
    revenue_egp: Number(licenses?.revenue_egp ?? 0),
    paid_licenses: Number(licenses?.paid_licenses ?? 0)
  }
}

export interface PlanRow {
  key: string
  name_ar: string
  days: number | null
  price_egp: number
  sort_order: number
}

/** كتالوج الخطط — مصدر الأسعار والمدد الوحيد اللي البرنامج واللوحة بيقروا منه. */
export async function listPlans(db: D1Database): Promise<PlanRow[]> {
  const result = await db
    .prepare('SELECT key, name_ar, days, price_egp, sort_order FROM plan_catalog ORDER BY sort_order')
    .all<PlanRow>()
  return result.results ?? []
}

export interface TrialGrantRow {
  fingerprint: string
  license_id: string
  issued_at: string
  expires_at: string
  last_seen_at: string | null
  status: 'active' | 'expired' | 'tampered'
  tamper_kind: string | null
  tamper_at: string | null
}

export async function getTrialGrant(
  db: D1Database,
  fingerprint: string
): Promise<TrialGrantRow | null> {
  return db
    .prepare('SELECT * FROM trial_grants WHERE fingerprint = ?')
    .bind(fingerprint)
    .first<TrialGrantRow>()
}

export async function insertTrialGrant(db: D1Database, row: TrialGrantRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO trial_grants
        (fingerprint, license_id, issued_at, expires_at, last_seen_at, status, tamper_kind, tamper_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      row.fingerprint,
      row.license_id,
      row.issued_at,
      row.expires_at,
      row.last_seen_at,
      row.status,
      row.tamper_kind,
      row.tamper_at
    )
    .run()
}

export async function touchTrialGrant(
  db: D1Database,
  fingerprint: string,
  lastSeenAt: string
): Promise<void> {
  await db
    .prepare('UPDATE trial_grants SET last_seen_at = ? WHERE fingerprint = ?')
    .bind(lastSeenAt, fingerprint)
    .run()
}

export async function markTrialTampered(
  db: D1Database,
  fingerprint: string,
  kind: string,
  at: string
): Promise<void> {
  await db
    .prepare(
      "UPDATE trial_grants SET status = 'tampered', tamper_kind = ?, tamper_at = ? WHERE fingerprint = ?"
    )
    .bind(kind.slice(0, 60), at, fingerprint)
    .run()
}

/** مفاتيح الميزات اللي التطبيق بيفهمها. */
export const LICENSE_FEATURES = ['reports_export', 'cloud_backup', 'eta'] as const
export type LicenseFeatureKey = (typeof LICENSE_FEATURES)[number]

/** ميزات الترخيص من الصف — فاضي أو غلط = كل الميزات. */
export function licenseFeatures(row: LicenseRow): LicenseFeatureKey[] {
  const raw = row.features
  if (!raw) return [...LICENSE_FEATURES]
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return [...LICENSE_FEATURES]
    const picked = parsed.filter(
      (item): item is LicenseFeatureKey =>
        typeof item === 'string' && (LICENSE_FEATURES as readonly string[]).includes(item)
    )
    return picked
  } catch {
    return [...LICENSE_FEATURES]
  }
}

export async function updateLicenseFeatures(
  db: D1Database,
  id: string,
  features: LicenseFeatureKey[],
  updatedAt: string
): Promise<void> {
  await db
    .prepare('UPDATE licenses SET features = ?, updated_at = ? WHERE id = ?')
    .bind(JSON.stringify(features), updatedAt, id)
    .run()
}

export interface AttentionEventRow {
  ts: string
  endpoint: string
  license_id: string | null
  fingerprint: string | null
  status: number
  reason: string | null
}

/** أحداث محتاجة متابعة من اللوحة: تلاعب + دخول الوضع المحدود. */
export async function listAttentionEvents(
  db: D1Database,
  limit = 50
): Promise<AttentionEventRow[]> {
  const result = await db
    .prepare(
      `SELECT ts, endpoint, license_id, fingerprint, status, reason
       FROM api_log
       WHERE endpoint IN ('tamper', 'limited')
       ORDER BY ts DESC
       LIMIT ?`
    )
    .bind(limit)
    .all<AttentionEventRow>()
  return result.results ?? []
}

export async function recentLog(db: D1Database, licenseId: string, limit = 20): Promise<LogRow[]> {
  const result = await db
    .prepare('SELECT * FROM api_log WHERE license_id = ? ORDER BY id DESC LIMIT ?')
    .bind(licenseId, limit)
    .all<LogRow>()
  return result.results ?? []
}

export async function globalLog(db: D1Database, limit = 50): Promise<LogRow[]> {
  const result = await db
    .prepare('SELECT * FROM api_log ORDER BY id DESC LIMIT ?')
    .bind(limit)
    .all<LogRow>()
  return result.results ?? []
}

export async function pruneLog(db: D1Database, olderThanIso: string): Promise<void> {
  await db.prepare('DELETE FROM api_log WHERE ts < ?').bind(olderThanIso).run()
}
