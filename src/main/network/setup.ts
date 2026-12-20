import { existsSync } from 'fs'
import { networkInterfaces } from 'os'
import { z } from 'zod'
import {
  DEFAULT_NETWORK_PORT,
  defaultNetworkConfig,
  generateNetworkToken,
  networkConfigPath,
  normalizeServerUrl,
  readNetworkConfig,
  writeNetworkConfig,
  type NetworkConfig,
  type NetworkMode
} from './config'

/**
 * إعداد الجهاز أول مرة (حل 26).
 *
 * أول تشغيل البرنامج بيسأل سؤال واحد: الجهاز ده هو الرئيسي اللي فيه قاعدة
 * البيانات، ولا جهاز عميل بيتصل بيه؟ الإجابة بتتكتب في network.json، وبعد
 * إعادة تشغيل واحدة البرنامج بيفتح في الوضع الصح.
 *
 * الملف ده فيه منطق الإعداد بس (بدون Electron) عشان يتختبر بسهولة.
 */

export const NetworkSetupInput = z.object({
  mode: z.enum(['local', 'server', 'client']),
  serverUrl: z.string().trim().max(200).default(''),
  token: z.string().trim().max(200).default(''),
  port: z.number().int().min(1024).max(65535).default(DEFAULT_NETWORK_PORT),
  host: z.string().trim().max(100).default('0.0.0.0'),
  deviceName: z.string().trim().max(100).default('')
})

export type NetworkSetupInput = z.infer<typeof NetworkSetupInput>

export interface NetworkSetupState {
  /** أول تشغيل: مفيش network.json لسه. */
  setupRequired: boolean
  mode: NetworkMode
  serverUrl: string
  port: number
  host: string
  deviceName: string
  /** السر المشترك المحفوظ على الجهاز ده (فاضي لو لسه ما اتولّدش). */
  token: string
  /** عناوين الجهاز على الشبكة المحلية — بتتنسخ في الأجهزة التانية. */
  addresses: string[]
  /** عنوان السيرفر الكامل لو الجهاز ده رئيسي، مثال http://192.168.1.10:47825 */
  serverAddress: string | null
}

export interface NetworkSetupResult {
  config: NetworkConfig
  addresses: string[]
  serverAddress: string | null
  restartRequired: boolean
}

/** عناوين IPv4 للجهاز على الشبكة المحلية (بدون loopback وبدون عناوين تلقائية). */
export function localAddresses(): string[] {
  const out: string[] = []
  const nets = networkInterfaces()
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family !== 'IPv4' || net.internal) continue
      if (net.address.startsWith('169.254.')) continue
      out.push(net.address)
    }
  }
  return out
}

function serverAddressOf(config: NetworkConfig, addresses: string[]): string | null {
  if (config.mode !== 'server') return null
  const host = addresses[0]
  return host ? `http://${host}:${config.port}` : `http://<ip-address>:${config.port}`
}

export function readSetupState(userDataDir: string): NetworkSetupState {
  const config = readNetworkConfig(userDataDir)
  const addresses = localAddresses()
  return {
    setupRequired: !existsSync(networkConfigPath(userDataDir)),
    mode: config.mode,
    serverUrl: config.serverUrl,
    port: config.port,
    host: config.host,
    deviceName: config.deviceName,
    token: config.token,
    addresses,
    serverAddress: serverAddressOf(config, addresses)
  }
}

/**
 * حفظ إعداد الجهاز. بيرمي رسالة عربية واضحة لو ناقص حاجة (مثلاً جهاز عميل
 * من غير عنوان أو سر).
 */
export function saveSetupConfig(
  userDataDir: string,
  input: NetworkSetupInput
): NetworkSetupResult {
  const current = readNetworkConfig(userDataDir)
  const serverUrl = normalizeServerUrl(input.serverUrl)
  const token = input.token || current.token

  if (input.mode === 'client') {
    if (!serverUrl) {
      throw new Error('جهاز العميل محتاج عنوان الجهاز الرئيسي (مثال: 192.168.1.10)')
    }
    if (!token) {
      throw new Error('جهاز العميل محتاج سر الاتصال اللي ظاهر على الجهاز الرئيسي')
    }
  }

  const next: NetworkConfig = {
    mode: input.mode,
    serverUrl: input.mode === 'client' ? serverUrl : '',
    port: input.port || defaultNetworkConfig().port,
    host: input.host || defaultNetworkConfig().host,
    token: input.mode === 'server' ? token || generateNetworkToken() : token,
    deviceName: input.deviceName
  }

  writeNetworkConfig(userDataDir, next)
  const addresses = localAddresses()
  return {
    config: next,
    addresses,
    serverAddress: serverAddressOf(next, addresses),
    restartRequired: next.mode !== current.mode || next.port !== current.port
  }
}
