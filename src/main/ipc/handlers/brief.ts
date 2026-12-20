import { dialog } from 'electron'
import { z } from 'zod'
import { command, query, type IpcHandlerDef } from '../registry'
import { getSilkMaterialForecast } from '@main/modules/silkscreen/materialForecast'
import {
  exportDailyBriefFile,
  getDailyBrief,
  renderDailyBriefHtml
} from '@main/modules/reports/dailyBrief'
import {
  defaultNetworkConfig,
  generateNetworkToken,
  networkConfigPath,
  normalizeServerUrl,
  readNetworkConfig,
  writeNetworkConfig,
  type NetworkConfig
} from '@main/network/config'
import { createNetworkClient } from '@main/network/client'

/** مخطط توقع احتياج السلك سكرين. */
const SilkMaterialForecastInput = z.object({
  fromDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  days: z.number().int().min(1).max(90).optional()
})

/** مخطط الموجز اليومي. */
const DailyBriefInput = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
})

/** مخطط تصدير الموجز كملف. */
const DailyBriefExportInput = DailyBriefInput.extend({
  format: z.enum(['pdf', 'png'])
})

/** مخطط حفظ إعدادات الشبكة. */
const NetworkConfigInput = z.object({
  mode: z.enum(['local', 'server', 'client']),
  serverUrl: z.string().trim().max(200).default(''),
  port: z.number().int().min(1024).max(65535),
  host: z.string().trim().max(60).default('0.0.0.0'),
  token: z.string().trim().max(200).default(''),
  deviceName: z.string().trim().max(80).default('')
})

/** مخطط اختبار الاتصال بجهاز رئيسي. */
const NetworkTestInput = z.object({
  serverUrl: z.string().trim().min(1).max(200),
  token: z.string().trim().min(1).max(200)
})

function userDataDirOf(ctx: { dbPath: string }): string {
  // dbPath = <userData>/data/allam.db
  return ctx.dbPath.replace(/[\\/]data[\\/][^\\/]+$/, '')
}

/** أوامر الموجز اليومي وتوقع الخامات والشبكة. */
export function briefHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'silkscreen:material-forecast',
      input: SilkMaterialForecastInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getSilkMaterialForecast(ctx.sqlite, {
          fromDate: parsed.fromDate,
          days: parsed.days
        })
      }
    }),
    command({
      channel: 'reports:daily-brief',
      input: DailyBriefInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => getDailyBrief(ctx.sqlite, { date: input.date })
    }),
    command({
      channel: 'reports:daily-brief-export',
      input: DailyBriefExportInput,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const brief = getDailyBrief(ctx.sqlite, { date: parsed.date })
        const win = ctx.getMainWindow()
        const ext = parsed.format
        const res = await dialog.showSaveDialog(win ?? undefined!, {
          title: 'حفظ الموجز اليومي',
          defaultPath: `daily-brief-${brief.date}.${ext}`,
          filters: [
            parsed.format === 'pdf'
              ? { name: 'PDF', extensions: ['pdf'] }
              : { name: 'صورة PNG', extensions: ['png'] }
          ]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportDailyBriefFile(ctx.sqlite, brief, parsed.format, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    query({
      channel: 'reports:daily-brief-preview',
      handler: ({ ctx }) => {
        const brief = getDailyBrief(ctx.sqlite, {})
        return { html: renderDailyBriefHtml(ctx.sqlite, brief), brief }
      }
    }),
    query({
      channel: 'network:status',
      handler: ({ ctx }) => {
        const userDataDir = ctx.userDataDir ?? userDataDirOf(ctx)
        const config = readNetworkConfig(userDataDir)
        const stats = ctx.networkStats?.() ?? null
        return {
          config,
          configPath: networkConfigPath(userDataDir),
          server: stats,
          localAddress: config.mode === 'server' ? `http://<ip-address>:${config.port}` : null
        }
      }
    }),
    command({
      channel: 'network:save-config',
      input: NetworkConfigInput,
      handler: ({ ctx, input }) => {
        const userDataDir = ctx.userDataDir ?? userDataDirOf(ctx)
        const current = readNetworkConfig(userDataDir)
        const next: NetworkConfig = {
          mode: input.mode,
          serverUrl: normalizeServerUrl(input.serverUrl),
          port: input.port,
          host: input.host || defaultNetworkConfig().host,
          // السر بيتولّد تلقائياً أول مرة لو الجهاز ده سيرفر ومفيش سر محفوظ.
          token:
            input.token.trim() ||
            current.token ||
            (input.mode === 'server' ? generateNetworkToken() : ''),
          deviceName: input.deviceName
        }
        writeNetworkConfig(userDataDir, next)
        return {
          config: next,
          restartRequired: next.mode !== current.mode || next.port !== current.port
        }
      }
    }),
    command({
      channel: 'network:test',
      input: NetworkTestInput,
      handler: async ({ input }) => {
        const client = createNetworkClient({
          serverUrl: normalizeServerUrl(input.serverUrl),
          token: input.token,
          timeoutMs: 8_000
        })
        try {
          const health = await client.health()
          return { ok: true, version: health.version ?? '' }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      }
    })
  ]
}
