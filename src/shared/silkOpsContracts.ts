import { z } from 'zod'

/**
 * 15 + 26: إذن تسليم السلك سكرين (تسليم جزئي) وتسجيل توقف الماكينة وسببها.
 */

export const SILK_STOP_REASONS = [
  'breakdown',
  'maintenance',
  'ink_change',
  'screen_change',
  'material_wait',
  'no_order',
  'power',
  'other'
] as const

export type SilkStopReason = (typeof SILK_STOP_REASONS)[number]

export const SilkDeliveryInput = z.object({
  orderId: z.number().int().positive(),
  deliveredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  deliveredQty: z.number().int().positive(),
  receiverName: z.string().max(120).default(''),
  notes: z.string().max(300).default('')
})

export const SilkDeliveryOrderInput = z.object({ orderId: z.number().int().positive() })

export const SilkStartStopInput = z.object({
  orderId: z.number().int().positive().nullable().optional(),
  machineName: z.string().max(120).default(''),
  reason: z.enum(SILK_STOP_REASONS).default('other'),
  startedAt: z.string().min(16).max(30),
  note: z.string().max(300).default('')
})

export const SilkEndStopInput = z.object({
  stopId: z.number().int().positive(),
  endedAt: z.string().min(16).max(30),
  note: z.string().max(300).default('')
})

export const SilkStopsQuery = z.object({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
})

export interface SilkDeliveryNoteDto {
  id: number
  deliveryNumber: string
  deliveredDate: string
  deliveredQty: number
  receiverName: string
  notes: string
  createdAt: string
}

export interface SilkDeliverySummaryDto {
  orderId: number
  orderNumber: string
  orderStatus: string
  orderedQty: number
  deliveredQty: number
  remainingQty: number
  /** نسبة المسلّم ×10000 (100% = 10000) */
  deliveredPctInt: number
  notes: SilkDeliveryNoteDto[]
}

export interface SilkMachineStopDto {
  id: number
  orderId: number | null
  orderNumber: string
  machineName: string
  reason: SilkStopReason
  startedAt: string
  endedAt: string | null
  minutes: number
  note: string
  running: boolean
}

export interface SilkDowntimeSummaryDto {
  fromDate: string
  toDate: string
  totalMinutes: number
  runningCount: number
  byReason: Array<{ reason: SilkStopReason; minutes: number; stops: number }>
}
