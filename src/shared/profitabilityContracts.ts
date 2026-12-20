import { z } from 'zod'
import { DEPARTMENTS } from './constants'

/**
 * حل 28: ربحية العميل والمنتج + لوحة مؤشرات (WIP، متوسط الهامش، المتأخرات).
 * كل الأرقام بترجع كأعداد صحيحة مُقاسة (فلوس ×10000، نسب ×10000) زي باقي البرنامج.
 */

export const ProfitabilityQueryInput = z.object({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  department: z.enum(DEPARTMENTS).nullable().optional()
})

export type ProfitabilityQuery = z.infer<typeof ProfitabilityQueryInput>

export interface ProfitabilityRowDto {
  /** مفتاح الصف: `customer:<id>` أو `product:<الاسم>` أو `dept:<القسم>` */
  key: string
  name: string
  /** الاسم قسم مش منتج — الواجهة بتترجمه */
  isDepartmentFallback: boolean
  ordersCount: number
  qty: number
  revenueInt: number
  costInt: number
  marginInt: number
  /** هامش الربح منسوب للإيراد — 100% = 1000000 زي profit_margin_pct_int */
  marginPctInt: number
  wipCount: number
  wipValueInt: number
  overdueCount: number
  overdueValueInt: number
  /** عدد الأوامر اللي مالهاش أي تكلفة مسجلة (لا فعلية ولا تقديرية) */
  missingCostCount: number
  lowMargin: boolean
}

export interface ProfitabilityKpiDto {
  ordersCount: number
  qty: number
  revenueInt: number
  costInt: number
  marginInt: number
  avgMarginPctInt: number
  wipCount: number
  wipValueInt: number
  overdueCount: number
  overdueValueInt: number
  /** أوامر بإيراد من غير أي تكلفة مسجلة — لازم تظهر كتحذير مش كصفر حقيقي */
  missingCostCount: number
  lowMarginCustomers: number
}

export interface ProfitabilityReportDto {
  fromDate: string
  toDate: string
  department: string | null
  kpis: ProfitabilityKpiDto
  customers: ProfitabilityRowDto[]
  products: ProfitabilityRowDto[]
  thresholds: {
    /** أقل هامش مقبول % (من الإعدادات) */
    lowMarginPct: number
    /** بعد كام يوم تأخير يتحسب متأخر حرج (من الإعدادات) */
    overdueCriticalDays: number
  }
}
