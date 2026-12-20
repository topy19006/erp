import { createHash, createHmac } from 'crypto'
import { execFile, execFileSync } from 'child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import os from 'os'

/**
 * بصمة الجهاز — مركّبة من تلات قطع مستقلة:
 *
 *   1. سيريال اللوحة الأم (BaseBoard)
 *   2. سيريال الهارد ديسك (أول قرص فيزيائي / قرص النظام)
 *   3. عنوان الماك بتاع كارت الشبكة الحقيقي (مش الافتراضي)
 *
 * كل قطعة بتتطبّع (تنضيف + تكبير الحروف) وبعدين بتتاخد لها بصمة HMAC-SHA256
 * بمفتاح ثابت في البرنامج، عشان الأرقام الخام متطلعش من التطبيق ولا من الملف
 * اللي بيتحفظ. الناتج ٣ أجزاء كل واحد ٥ خانات Hex + خانة إصدار = ١٦ خانة،
 * بنفس شكل البصمة القديمة `ALLAM-XXXX-XXXX-XXXX-XXXX` بالحرف — عشان سيرفر
 * التراخيص ولوحة التحكم و«البصمة المتوقعة» في إنشاء العميل تفضل شغالة زي ما هي.
 *
 * **التسامح الجزئي (مهم):**
 * لو العميل غيّر قطعة واحدة (هارد جديد، كارت شبكة جديد، أو سيريال اللوحة اتغيّر
 * بعد تحديث BIOS) الجهاز لسه هو هو — الترخيص بيفضل شغال. لكن لو اتغيّرت قطعتين
 * أو أكتر يبقى ده جهاز تاني ومحتاج تفعيل.
 *
 * التسامح بيتحقق في مكانين:
 *   - ملف التثبيت (`machine-id.json`): أول بصمة بتتكتب على الجهاز وبتفضل هي
 *     «هوية» الجهاز ما دام قطعتين على الأقل لسه مطابقين. يعني البصمة اللي
 *     السيرفر شايفها واللي في ملف الترخيص مبتتغيّرش لما قطعة واحدة تتغير.
 *   - مقارنة ملف الترخيص نفسه (verifyLicenseContent): حتى لو ملف الهوية اتمسح،
 *     الترخيص بيتقبل لو قطعتين على الأقل مطابقين.
 *
 * الأجهزة اللي اشتغلت بنسخة قديمة (بصمة قطعة واحدة) بتتبنّى بصمتها القديمة عند
 * أول تشغيل بعد التحديث، عشان التجربة والترخيص اللي على الجهاز ميتقفلوش بالغلط.
 */

export interface FingerprintParts {
  board: string
  disk: string
  mac: string
}

export interface MachineFingerprint {
  fingerprint: string
  parts: FingerprintParts
}

/** إصدار صيغة البصمة — الخانة الأخيرة في البصمة. */
export const FINGERPRINT_VERSION = 2
const PART_LENGTH = 5
const TOTAL_HEX_LENGTH = PART_LENGTH * 3 + 1
/** القطعة اللي مقدرناش نقراها — مش بتتحسب في التسامح. */
export const UNKNOWN_PART = '0'.repeat(PART_LENGTH)
const PART_SALT = 'allam-erp-hwid-v2-4f7b1c93'
const ANCHOR_VERSION = 1
const PART_KEYS: Array<keyof FingerprintParts> = ['board', 'disk', 'mac']

const SERIALS_TIMEOUT_MS = 8000
const SERIALS_CACHE_VERSION = 1

/* ------------------------------ التطبيع ------------------------------ */

/**
 * القيم الوهمية اللي بعض اللوحات بترجعها بدل السيريال الحقيقي.
 * لو حسبناها كسيريال، كل الأجهزة من نفس النوع هتطلع بنفس البصمة.
 */
const JUNK_SERIALS = new Set([
  'TOBEFILLEDBYOEM',
  'TOBEFILLEDBYOEMBYOEM',
  'DEFAULTSTRING',
  'DEFAULT',
  'NONE',
  'NULL',
  'UNKNOWN',
  'NOTSPECIFIED',
  'NOTAPPLICABLE',
  'INVALID',
  'OEM',
  'NA',
  'SYSTEMSERIALNUMBER',
  'SERIALNUMBER',
  'CHASSISSERIALNUMBER',
  'BASEPLATE',
  'FILLEDBYOEM',
  'TOBEFILLEDBYOEMBYOEM'
])

/** مفتاح المقارنة مع القيم الوهمية: من غير أي رموز (O.E.M. = OEM). */
function junkKey(value: string): string {
  return value.replace(/[^A-Z0-9]/g, '')
}

/** تنضيف سيريال: شيل المسافات والرموز الغريبة، كبّر الحروف، وارفض الوهمي. */
export function normalizeSerial(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, '')
    .replace(/^"+|"+$/g, '')
    .toUpperCase()
    .slice(0, 96)
  if (!cleaned) return ''
  if (/^0+$/.test(cleaned)) return ''
  if (JUNK_SERIALS.has(junkKey(cleaned))) return ''
  if (cleaned.length < 3) return ''
  return cleaned
}

function hashPart(kind: keyof FingerprintParts, value: string): string {
  const normalized = normalizeSerial(value)
  if (!normalized) return UNKNOWN_PART
  const digest = createHmac('sha256', PART_SALT).update(`${kind}|${normalized}`).digest('hex')
  return digest.slice(0, PART_LENGTH).toUpperCase()
}

/* --------------------------- الصيغة والمقارنة --------------------------- */

/** بتبني البصمة من الأجزاء: ١٥ خانة أجزاء + خانة إصدار = ١٦ خانة Hex. */
export function buildFingerprint(parts: FingerprintParts): string {
  const hex = `${parts.board}${parts.disk}${parts.mac}${FINGERPRINT_VERSION}`
  return `ALLAM-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`
}

/**
 * بترجع أجزاء البصمة لو كانت بالصيغة الجديدة، أو null لو دي بصمة قديمة/غريبة.
 * الصيغة القديمة كانت ١٦ خانة عشوائية، فمفيش طريقة نقارن أجزاءها — بتتقارن
 * بالمطابقة الكاملة بس.
 */
export function parseFingerprint(value: string): FingerprintParts | null {
  if (typeof value !== 'string') return null
  const compact = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!new RegExp(`^ALLAM[0-9A-F]{${TOTAL_HEX_LENGTH}}$`).test(compact)) return null
  const body = compact.slice('ALLAM'.length)
  if (body.slice(-1) !== String(FINGERPRINT_VERSION)) return null
  return {
    board: body.slice(0, PART_LENGTH),
    disk: body.slice(PART_LENGTH, PART_LENGTH * 2),
    mac: body.slice(PART_LENGTH * 2, PART_LENGTH * 3)
  }
}

export interface PartsComparison {
  /** أجزاء معروفة على الجهتين واتطابقت. */
  matched: number
  /** أجزاء معروفة على الجهتين (يعني قابلة للمقارنة أصلًا). */
  comparable: number
}

export function compareParts(left: FingerprintParts, right: FingerprintParts): PartsComparison {
  let matched = 0
  let comparable = 0
  for (const key of PART_KEYS) {
    const a = left[key]
    const b = right[key]
    if (!a || !b || a === UNKNOWN_PART || b === UNKNOWN_PART) continue
    comparable += 1
    if (a === b) matched += 1
  }
  return { matched, comparable }
}

/**
 * نفس الجهاز؟
 *
 * - تطابق كامل للبصمة = نفس الجهاز.
 * - الصيغة القديمة (قطعة واحدة) = مطابقة كاملة بس، زي الأول بالحرف.
 * - الصيغة الجديدة: لو التلات قطع معروفة، قطعتين مطابقين كفاية (تسامح قطعة
 *   واحدة). لو المقارنة ناقصة (قطعة أو اتنين مش معروفين)، لازم كل اللي نعرفه
 *   يطابق — عشان ما نبقاش بنقبل جهاز غريب بسبب قطع مش مقروءة.
 */
export function isSameMachine(left: string, right: string): boolean {
  if (!left || !right) return false
  if (left === right) return true
  const a = parseFingerprint(left)
  const b = parseFingerprint(right)
  if (!a || !b) return false
  const { matched, comparable } = compareParts(a, b)
  if (comparable >= PART_KEYS.length) return matched >= PART_KEYS.length - 1
  if (comparable === 0) return false
  return matched === comparable
}

/* --------------------------- قراءة قطع الهاردوير --------------------------- */

export interface RawSerials {
  board: string
  disk: string
}

const PS_SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  '$b=(Get-CimInstance -ClassName Win32_BaseBoard | Select-Object -First 1 -ExpandProperty SerialNumber)',
  '$d=(Get-CimInstance -ClassName Win32_DiskDrive | Where-Object { $_.Index -eq 0 } | Select-Object -First 1 -ExpandProperty SerialNumber)',
  "'BOARD='+$b",
  "'DISK='+$d"
].join('; ')

const PS_ARGS = [
  '-NoProfile',
  '-NonInteractive',
  '-ExecutionPolicy',
  'Bypass',
  '-Command',
  PS_SCRIPT
]

function cleanProbeOutput(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
}

function parseKeyedOutput(text: string, keys: string[]): Record<string, string> {
  const result: Record<string, string> = {}
  for (const line of cleanProbeOutput(text).split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    for (const key of keys) {
      const prefix = `${key}=`
      if (trimmed.toUpperCase().startsWith(prefix)) {
        result[key.toLowerCase()] = trimmed.slice(prefix.length).trim()
      }
    }
  }
  return result
}

/** قراءة سيريالات اللوحة والقرص على ويندوز: PowerShell CIM الأول، وبعدها wmic. */
function probeWindowsSerialsSync(): RawSerials {
  try {
    const out = execFileSync('powershell.exe', PS_ARGS, {
      encoding: 'utf8',
      timeout: SERIALS_TIMEOUT_MS,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    const parsed = parseKeyedOutput(out, ['BOARD', 'DISK'])
    if (parsed.board || parsed.disk) {
      return { board: parsed.board ?? '', disk: parsed.disk ?? '' }
    }
  } catch {
    // PowerShell مش موجودة أو اتأخرت — بنجرب wmic
  }

  const board = wmicValue(['baseboard', 'get', 'serialnumber', '/value'])
  const disk = wmicValue(['diskdrive', 'where', 'index=0', 'get', 'serialnumber', '/value'])
  return { board, disk }
}

function wmicValue(args: string[]): string {
  try {
    const out = execFileSync('wmic', args, {
      encoding: 'utf8',
      timeout: SERIALS_TIMEOUT_MS,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    const match = /SerialNumber\s*=\s*(.+)/i.exec(cleanProbeOutput(out))
    return match?.[1]?.trim() ?? ''
  } catch {
    return ''
  }
}

function posixSerials(): RawSerials {
  const cpu = os.cpus()[0]?.model ?? 'unknown-cpu'
  const board = `${os.hostname()}|${os.platform()}|${os.arch()}|${cpu}`
  let disk = ''
  if (process.platform === 'linux') {
    for (const path of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
      try {
        if (!existsSync(path)) continue
        const value = readFileSync(path, 'utf8').trim()
        if (value) {
          disk = value
          break
        }
      } catch {
        // مفيش صلاحية قراءة — بنكمل
      }
    }
  } else if (process.platform === 'darwin') {
    try {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], {
        encoding: 'utf8',
        timeout: 4000,
        stdio: ['ignore', 'pipe', 'ignore']
      })
      disk = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(out)?.[1] ?? ''
    } catch {
      disk = ''
    }
  }
  return { board, disk }
}

const VIRTUAL_ADAPTER_HINTS = [
  'virtual',
  'vmware',
  'vbox',
  'virtualbox',
  'hyper-v',
  'vethernet',
  'docker',
  'br-',
  'veth',
  'tap',
  'tun',
  'loopback',
  'bluetooth',
  'teredo',
  'isatap',
  'npcap',
  'wintun',
  'zerotier',
  'tailscale',
  'hamachi',
  'vpn',
  'ppp'
]

/**
 * الماك بتاع كارت الشبكة الحقيقي. بنستبعد الكروت الافتراضية (Hyper-V وVMware
 * وVPN) لأن عناوينها بتتولد من جديد وبتغيّر البصمة من غير أي تغيير حقيقي في
 * الجهاز. لو فيه أكتر من كارت حقيقي بناخد الأصغر — اختيار ثابت مش بيعتمد على
 * ترتيب الويندوز.
 */
export function primaryMac(): string {
  const candidates: string[] = []
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (!list) continue
    const lower = name.toLowerCase()
    if (VIRTUAL_ADAPTER_HINTS.some((hint) => lower.includes(hint))) continue
    for (const iface of list) {
      if (iface.internal) continue
      const mac = (iface.mac ?? '').toLowerCase()
      if (!mac || mac === '00:00:00:00:00:00' || mac === 'ff:ff:ff:ff:ff:ff') continue
      candidates.push(mac)
    }
  }
  candidates.sort()
  return candidates[0] ?? ''
}

let serialsCache: { version: number; value: RawSerials } | null = null
let serialsInFlight = false

function readSerials(): RawSerials {
  if (serialsCache && serialsCache.version === SERIALS_CACHE_VERSION) return serialsCache.value
  const value = process.platform === 'win32' ? probeWindowsSerialsSync() : posixSerials()
  serialsCache = { version: SERIALS_CACHE_VERSION, value }
  return value
}

/* ------------------------------ حساب البصمة ------------------------------ */

export function computeHardwareFingerprint(): MachineFingerprint {
  const serials = readSerials()
  const parts: FingerprintParts = {
    board: hashPart('board', serials.board),
    disk: hashPart('disk', serials.disk),
    mac: hashPart('mac', primaryMac())
  }
  return { fingerprint: buildFingerprint(parts), parts }
}

/**
 * البصمة القديمة (قطعة واحدة) — بالحرف زي ما كانت في `license.ts` قبل التحديث.
 * محتاجينها بس عشان نتعرف على الأجهزة اللي اشتغلت قبل كده ونتبنّى بصمتها.
 */
export function computeLegacyFingerprint(): string {
  const cpuModel = os.cpus()[0]?.model ?? 'unknown-cpu'
  const macs: string[] = []
  for (const list of Object.values(os.networkInterfaces())) {
    if (!list) continue
    for (const iface of list) {
      if (!iface.internal && iface.mac && iface.mac !== '00:00:00:00:00:00') {
        macs.push(iface.mac.toLowerCase())
      }
    }
  }
  macs.sort()
  const raw = [os.platform(), os.arch(), os.hostname(), cpuModel, macs[0] ?? 'no-nic'].join('|')
  const hex = createHash('sha256').update(raw).digest('hex').toUpperCase()
  return `ALLAM-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`
}

/* ------------------------------ هوية الجهاز ------------------------------ */

export type IdentitySource = 'fresh' | 'anchor' | 'tolerant' | 'rotated' | 'legacy'

export interface MachineIdentity {
  fingerprint: string
  parts: FingerprintParts
  /** إزاي البصمة دي اتحددت — للتشخيص في السجل. */
  source: IdentitySource
  anchorPath: string | null
}

interface AnchorFile {
  v: number
  fingerprint: string
  parts: FingerprintParts | null
  source: IdentitySource
  createdAt: string
}

export function readMachineIdentityFile(anchorPath: string): AnchorFile | null {
  try {
    if (!existsSync(anchorPath)) return null
    const parsed = JSON.parse(readFileSync(anchorPath, 'utf8')) as Partial<AnchorFile>
    if (!parsed || typeof parsed.fingerprint !== 'string' || !parsed.fingerprint) return null
    const parts =
      parsed.parts &&
      typeof parsed.parts.board === 'string' &&
      typeof parsed.parts.disk === 'string' &&
      typeof parsed.parts.mac === 'string'
        ? { board: parsed.parts.board, disk: parsed.parts.disk, mac: parsed.parts.mac }
        : null
    return {
      v: typeof parsed.v === 'number' ? parsed.v : 0,
      fingerprint: parsed.fingerprint,
      parts,
      source: (parsed.source ?? 'anchor') as IdentitySource,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date(0).toISOString()
    }
  } catch {
    return null
  }
}

function writeMachineIdentityFile(anchorPath: string, anchor: AnchorFile): void {
  try {
    mkdirSync(dirname(anchorPath), { recursive: true })
    writeFileSync(anchorPath, JSON.stringify(anchor, null, 2), 'utf8')
  } catch {
    // مش قادرين نكتب ملف الهوية — البرنامج بيكمل بالبصمة الحالية
  }
}

/** نفس قاعدة `isSameMachine` بس على الأجزاء مباشرة (بدون نص البصمة). */
function partsAreSameMachine(left: FingerprintParts, right: FingerprintParts): boolean {
  const { matched, comparable } = compareParts(left, right)
  if (comparable >= PART_KEYS.length) return matched >= PART_KEYS.length - 1
  if (comparable === 0) return false
  return matched === comparable
}

export interface ResolveIdentityOptions {
  anchorPath?: string | null
  /** البصمة الحالية — الاختبارات بتدّيها جاهزة بدل قراءة الهاردوير. */
  current?: MachineFingerprint
  legacyFingerprint?: string
  /** بترجع true لو الجهاز ده عليه حالة من نسخة قديمة (تجربة/ترخيص) بالبصمة دي. */
  legacyProbe?: (legacyFingerprint: string) => boolean
  now?: Date
}

/**
 * بتحدد هوية الجهاز النهائية:
 *
 * 1. فيه ملف هوية والبصمة الحالية مطابقة → نفس الهوية.
 * 2. فيه ملف هوية وقطعة واحدة اتغيرت → نفس الهوية (تسامح)، والملف بيفضل زي ما هو.
 * 3. فيه ملف هوية وقطعتين اتغيروا → جهاز جديد: بنكتب هوية جديدة.
 * 4. مفيش ملف هوية وجهاز اشتغل قبل كده ببصمة قديمة → بنتبنّى البصمة القديمة
 *    (عشان التجربة والترخيص اللي على الجهاز ميتقفلوش بعد التحديث).
 * 5. مفيش حاجة → هوية جديدة من البصمة المركّبة.
 */
export function resolveMachineIdentity(options: ResolveIdentityOptions = {}): MachineIdentity {
  const current = options.current ?? computeHardwareFingerprint()
  const anchorPath = options.anchorPath ?? null
  const now = options.now ?? new Date()
  const anchor = anchorPath ? readMachineIdentityFile(anchorPath) : null

  if (anchor) {
    if (anchor.fingerprint === current.fingerprint) {
      return { fingerprint: anchor.fingerprint, parts: current.parts, source: 'anchor', anchorPath }
    }
    if (anchor.parts && partsAreSameMachine(anchor.parts, current.parts)) {
      return { fingerprint: anchor.fingerprint, parts: current.parts, source: 'tolerant', anchorPath }
    }
    if (anchorPath) {
      writeMachineIdentityFile(anchorPath, {
        v: ANCHOR_VERSION,
        fingerprint: current.fingerprint,
        parts: current.parts,
        source: 'rotated',
        createdAt: now.toISOString()
      })
    }
    return { fingerprint: current.fingerprint, parts: current.parts, source: 'rotated', anchorPath }
  }

  const legacyFingerprint = options.legacyFingerprint ?? computeLegacyFingerprint()
  const legacy = options.legacyProbe ? safeProbe(options.legacyProbe, legacyFingerprint) : false
  const fingerprint = legacy ? legacyFingerprint : current.fingerprint
  if (anchorPath) {
    writeMachineIdentityFile(anchorPath, {
      v: ANCHOR_VERSION,
      fingerprint,
      parts: current.parts,
      source: legacy ? 'legacy' : 'fresh',
      createdAt: now.toISOString()
    })
  }
  return { fingerprint, parts: current.parts, source: legacy ? 'legacy' : 'fresh', anchorPath }
}

function safeProbe(probe: (fingerprint: string) => boolean, fingerprint: string): boolean {
  try {
    return probe(fingerprint) === true
  } catch {
    return false
  }
}

/* ------------------------------ الحالة العامة ------------------------------ */

let configuredAnchorPath: string | null = null
let configuredLegacyProbe: ((fingerprint: string) => boolean) | null = null
let cachedIdentity: MachineIdentity | null = null

/**
 * بتتنده مرة واحدة من `main/index.ts` بعد ما نعرف مسار بيانات المستخدم.
 * من غيرها البصمة بتتحسب من الهاردوير بس (زي ما الاختبارات محتاجة).
 */
export function configureMachineIdentity(options: {
  anchorPath?: string | null
  legacyProbe?: (legacyFingerprint: string) => boolean
}): void {
  configuredAnchorPath = options.anchorPath ?? null
  configuredLegacyProbe = options.legacyProbe ?? null
  cachedIdentity = null
}

export function getMachineIdentity(): MachineIdentity {
  if (!cachedIdentity) {
    cachedIdentity = resolveMachineIdentity({
      anchorPath: configuredAnchorPath,
      legacyProbe: configuredLegacyProbe ?? undefined
    })
  }
  return cachedIdentity
}

export function getMachineFingerprint(): string {
  return getMachineIdentity().fingerprint
}

/** للاختبارات: بتفضّي الكاش بعد أي تغيير في الهاردوير الوهمي. */
export function resetMachineFingerprintCache(): void {
  cachedIdentity = null
  serialsCache = null
}

/**
 * قراءة سيريالات الهاردوير في الخلفية عند الإقلاع (PowerShell بتاخد نص ثانية
 * تقريبًا)، عشان أول طلب ترخيص ما يستناش. لو اتنده `getMachineFingerprint`
 * قبل ما تخلص، القراءة بتحصل متزامنة — نفس النتيجة، بس أبطأ.
 */
export function warmMachineFingerprint(): void {
  if (cachedIdentity) return
  if (process.platform !== 'win32' || serialsCache || serialsInFlight) {
    getMachineIdentity()
    return
  }
  serialsInFlight = true
  execFile(
    'powershell.exe',
    PS_ARGS,
    { timeout: SERIALS_TIMEOUT_MS, windowsHide: true },
    (error, stdout) => {
      serialsInFlight = false
      if (!error && typeof stdout === 'string' && stdout) {
        const parsed = parseKeyedOutput(stdout, ['BOARD', 'DISK'])
        if (parsed.board || parsed.disk) {
          serialsCache = {
            version: SERIALS_CACHE_VERSION,
            value: { board: parsed.board ?? '', disk: parsed.disk ?? '' }
          }
        }
      }
      try {
        getMachineIdentity()
      } catch {
        // مش هنوقف الإقلاع بسبب البصمة — الطلب الأول هيحسبها متزامن
      }
    }
  )
}
