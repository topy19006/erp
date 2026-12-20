import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import { randomBytes } from 'crypto'

/**
 * إعدادات الشبكة (حل 29) — محطة تانية على نفس قاعدة البيانات.
 *
 * الملف ده ملف إعدادات صغير جنب قاعدة البيانات (network.json في مجلد بيانات
 * البرنامج)، وبيتحكم في وضع الجهاز:
 * - local: الجهاز شغال لوحده زي ما هو. مفيش سيرفر ومفيش اتصال.
 * - server: الجهاز ده هو الجهاز الرئيسي — بيفتح قاعدة البيانات زي العادة
 *   وبيشغّل مستمع على الشبكة المحلية، والأجهزة التانية بتتصل بيه.
 * - client: الجهاز ده ما بيفتحش قاعدة بيانات خالص؛ كل أمر IPC بيتبعت
 *   للسيرفر ويرجع بنفس الشكل، فالواجهة ما بتعرفش الفرق.
 *
 * التصميم الكامل في docs/network-second-workstation.md.
 */

export type NetworkMode = 'local' | 'server' | 'client'

export interface NetworkConfig {
  mode: NetworkMode
  /** عنوان السيرفر في وضع client (مثال: http://192.168.1.10:47825). */
  serverUrl: string
  /** المنفذ اللي بيسمع عليه السيرفر في وضع server. */
  port: number
  /** عنوان الاستماع: 0.0.0.0 يعني الشبكة المحلية كلها. */
  host: string
  /** السر المشترك: الأجهزة التانية لازم تعرفه عشان تتصل. */
  token: string
  /** اسم الجهاز ده كما يظهر في سجل السيرفر. */
  deviceName: string
}

export const DEFAULT_NETWORK_PORT = 47825

export function networkConfigPath(userDataDir: string): string {
  return join(userDataDir, 'network.json')
}

export function generateNetworkToken(): string {
  return randomBytes(24).toString('hex')
}

export function defaultNetworkConfig(): NetworkConfig {
  return {
    mode: 'local',
    serverUrl: '',
    port: DEFAULT_NETWORK_PORT,
    host: '0.0.0.0',
    token: '',
    deviceName: ''
  }
}

/** يقرأ الإعدادات، ويرجع الافتراضي (local) لو الملف مش موجود أو تالف. */
export function readNetworkConfig(userDataDir: string): NetworkConfig {
  const path = networkConfigPath(userDataDir)
  const fallback = defaultNetworkConfig()
  if (!existsSync(path)) return fallback
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<NetworkConfig>
    const mode: NetworkMode =
      raw.mode === 'server' || raw.mode === 'client' ? raw.mode : 'local'
    const port =
      typeof raw.port === 'number' && raw.port >= 1024 && raw.port <= 65535
        ? Math.trunc(raw.port)
        : fallback.port
    return {
      mode,
      serverUrl: typeof raw.serverUrl === 'string' ? raw.serverUrl.trim() : '',
      port,
      host: typeof raw.host === 'string' && raw.host.trim() ? raw.host.trim() : fallback.host,
      token: typeof raw.token === 'string' ? raw.token : '',
      deviceName: typeof raw.deviceName === 'string' ? raw.deviceName : ''
    }
  } catch {
    return fallback
  }
}

export function writeNetworkConfig(userDataDir: string, config: NetworkConfig): NetworkConfig {
  const path = networkConfigPath(userDataDir)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  return config
}

/** تنظيف العنوان المدخل من المستخدم قبل تخزينه. */
export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
}
