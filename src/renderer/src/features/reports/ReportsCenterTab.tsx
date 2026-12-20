import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ArrowLeft, Download, FileSpreadsheet, Search } from 'lucide-react'
import { REPORT_TYPES, type ReportType } from '@shared/constants'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
/** نفس أنواع تقارير العملاء المعرّفة في وحدة تقارير العملاء. */
type CustomerReportKind =
  | 'top_customers'
  | 'customer_ranking_over_time'
  | 'receivables_by_customer'
  | 'dormant_customers'
  | 'sales_by_department'
  | 'custody_held_by_customer'
  | 'payment_behavior'
  | 'receivables_aging'

/**
 * مركز التقارير: شاشة واحدة بتجمع كل التقارير اللي كانت متفرقة على شاشات
 * العملاء والمخزن والحسابات والموارد البشرية وDTF والسلك سكرين.
 * كل تقرير بيتفتح من مكانه، ولو ليه تصدير مباشر بيطلع منه Excel أو PDF من هنا.
 */

type ReportGroupKey = 'sales' | 'profit' | 'inventory' | 'production' | 'accounting' | 'expenses'

interface ReportEntry {
  id: string
  titleKey: string
  descKey: string
  group: ReportGroupKey
  /** تقرير جوه شاشة التقارير نفسها: بيتفتح تفصيلي. */
  detailType?: ReportType
  /** تاب مخصوص جوه شاشة التقارير (زي تقرير الهالك). */
  detailTab?: ReportType | 'waste'
  /** شاشة تانية في البرنامج: بنروح لها. */
  route?: string
  /** تصدير مباشر من المركز. */
  exportXlsx?: () => Promise<{ canceled: boolean; filePath?: string }>
  exportPdf?: () => Promise<{ canceled: boolean; filePath?: string }>
}

const CUSTOMER_REPORT_IDS: CustomerReportKind[] = [
  'receivables_aging',
  'top_customers',
  'payment_behavior',
  'dormant_customers',
  'receivables_by_customer'
]

function buildEntries(
  t: TFunction,
  from: string,
  to: string,
  month: string
): ReportEntry[] {
  const reportTypes: ReportType[] = [...REPORT_TYPES]
  const has = (rt: ReportType) => reportTypes.includes(rt)

  const entries: ReportEntry[] = []

  // ── المبيعات والعملاء ─────────────────────────────────────────────────────
  if (has('top_customers')) {
    entries.push({
      id: 'top_customers',
      titleKey: 'reports.types.top_customers',
      descKey: 'reportsCenter.desc.topCustomers',
      group: 'sales',
      detailType: 'top_customers',
      exportXlsx: () =>
        window.api.exportReport({ reportType: 'top_customers', from, to, format: 'excel' })
    })
  }
  if (has('monthly_sales')) {
    entries.push({
      id: 'monthly_sales',
      titleKey: 'reports.types.monthly_sales',
      descKey: 'reportsCenter.desc.monthlySales',
      group: 'sales',
      detailType: 'monthly_sales',
      exportXlsx: () =>
        window.api.exportReport({ reportType: 'monthly_sales', from, to, format: 'excel' })
    })
  }
  if (has('receivables')) {
    entries.push({
      id: 'receivables',
      titleKey: 'reports.types.receivables',
      descKey: 'reportsCenter.desc.receivables',
      group: 'sales',
      detailType: 'receivables',
      exportXlsx: () =>
        window.api.exportReport({ reportType: 'receivables', from, to, format: 'excel' })
    })
  }
  for (const kind of CUSTOMER_REPORT_IDS) {
    entries.push({
      id: `customer_${kind}`,
      titleKey: `parties.reports.${kind}`,
      descKey: 'reportsCenter.desc.customerReport',
      group: 'sales',
      route: '/customers',
      exportXlsx: () => window.api.exportCustomerReport(kind, 'xlsx'),
      exportPdf: () => window.api.exportCustomerReport(kind, 'pdf')
    })
  }
  entries.push({
    id: 'customer_statement',
    titleKey: 'reportsCenter.customerStatement',
    descKey: 'reportsCenter.desc.customerStatement',
    group: 'sales',
    route: '/customers'
  })

  // ── الأرباح والتكلفة ──────────────────────────────────────────────────────
  if (has('profit_by_order')) {
    entries.push({
      id: 'profit_by_order',
      titleKey: 'reports.types.profit_by_order',
      descKey: 'reportsCenter.desc.profitByOrder',
      group: 'profit',
      detailType: 'profit_by_order',
      exportXlsx: () =>
        window.api.exportReport({ reportType: 'profit_by_order', from, to, format: 'excel' })
    })
  }
  if (has('profit_by_department')) {
    entries.push({
      id: 'profit_by_department',
      titleKey: 'reports.types.profit_by_department',
      descKey: 'reportsCenter.desc.profitByDepartment',
      group: 'profit',
      detailType: 'profit_by_department',
      exportXlsx: () =>
        window.api.exportReport({ reportType: 'profit_by_department', from, to, format: 'excel' })
    })
  }
  if (has('production_profitability')) {
    entries.push({
      id: 'production_profitability',
      titleKey: 'reports.types.production_profitability',
      descKey: 'reportsCenter.desc.productionProfitability',
      group: 'profit',
      detailType: 'production_profitability',
      exportXlsx: () =>
        window.api.exportReport({
          reportType: 'production_profitability',
          from,
          to,
          format: 'excel'
        })
    })
  }
  if (has('cogs_summary')) {
    entries.push({
      id: 'cogs_summary',
      titleKey: 'reports.types.cogs_summary',
      descKey: 'reportsCenter.desc.cogsSummary',
      group: 'profit',
      detailType: 'cogs_summary',
      exportXlsx: () =>
        window.api.exportReport({ reportType: 'cogs_summary', from, to, format: 'excel' })
    })
  }
  if (has('financial_summary')) {
    entries.push({
      id: 'financial_summary',
      titleKey: 'reports.types.financial_summary',
      descKey: 'reportsCenter.desc.financialSummary',
      group: 'profit',
      detailType: 'financial_summary',
      exportXlsx: () =>
        window.api.exportReport({ reportType: 'financial_summary', from, to, format: 'excel' })
    })
  }
  entries.push({
    id: 'unified_report',
    titleKey: 'reportsCenter.unifiedReport',
    descKey: 'reportsCenter.desc.unifiedReport',
    group: 'profit',
    route: '/reports',
    exportXlsx: () => window.api.exportUnifiedReport({ fromDate: from, toDate: to }, 'xlsx'),
    exportPdf: () => window.api.exportUnifiedReport({ fromDate: from, toDate: to }, 'pdf')
  })

  // ── المخزن ────────────────────────────────────────────────────────────────
  if (has('inventory_valuation')) {
    entries.push({
      id: 'inventory_valuation',
      titleKey: 'reports.types.inventory_valuation',
      descKey: 'reportsCenter.desc.inventoryValuation',
      group: 'inventory',
      detailType: 'inventory_valuation',
      exportXlsx: () =>
        window.api.exportInventoryReport({ reportKind: 'valuation', format: 'excel' })
    })
  }
  if (has('stock_by_location')) {
    entries.push({
      id: 'stock_by_location',
      titleKey: 'reports.types.stock_by_location',
      descKey: 'reportsCenter.desc.stockByLocation',
      group: 'inventory',
      detailType: 'stock_by_location',
      exportXlsx: () =>
        window.api.exportInventoryReport({ reportKind: 'stock_by_location', format: 'excel' })
    })
  }
  if (has('stock_by_owner')) {
    entries.push({
      id: 'stock_by_owner',
      titleKey: 'reports.types.stock_by_owner',
      descKey: 'reportsCenter.desc.stockByOwner',
      group: 'inventory',
      detailType: 'stock_by_owner',
      exportXlsx: () =>
        window.api.exportInventoryReport({ reportKind: 'stock_by_owner', format: 'excel' })
    })
  }
  if (has('custody_reconciliation')) {
    entries.push({
      id: 'custody_reconciliation',
      titleKey: 'reports.types.custody_reconciliation',
      descKey: 'reportsCenter.desc.custodyReconciliation',
      group: 'inventory',
      detailType: 'custody_reconciliation',
      exportXlsx: () =>
        window.api.exportInventoryReport({
          reportKind: 'custody_reconciliation',
          format: 'excel'
        })
    })
  }
  if (has('material_consumption')) {
    entries.push({
      id: 'material_consumption',
      titleKey: 'reports.types.material_consumption',
      descKey: 'reportsCenter.desc.materialConsumption',
      group: 'inventory',
      detailType: 'material_consumption',
      exportXlsx: () =>
        window.api.exportReport({ reportType: 'material_consumption', from, to, format: 'excel' })
    })
  }
  entries.push({
    id: 'stock_movements',
    titleKey: 'reportsCenter.stockMovements',
    descKey: 'reportsCenter.desc.stockMovements',
    group: 'inventory',
    route: '/inventory'
  })

  // ── الإنتاج والموارد البشرية ──────────────────────────────────────────────
  if (has('productivity')) {
    entries.push({
      id: 'productivity',
      titleKey: 'reports.types.productivity',
      descKey: 'reportsCenter.desc.productivity',
      group: 'production',
      detailType: 'productivity',
      exportXlsx: () =>
        window.api.exportReport({ reportType: 'productivity', from, to, format: 'excel' })
    })
  }
  if (has('piecework')) {
    entries.push({
      id: 'piecework',
      titleKey: 'reports.types.piecework',
      descKey: 'reportsCenter.desc.piecework',
      group: 'production',
      detailType: 'piecework',
      exportXlsx: () =>
        window.api.exportReport({ reportType: 'piecework', from, to, format: 'excel' })
    })
  }
  entries.push({
    id: 'hr_attendance',
    titleKey: 'reportsCenter.hrAttendance',
    descKey: 'reportsCenter.desc.hrAttendance',
    group: 'production',
    route: '/hr',
    exportXlsx: () => window.api.exportHrAttendance({ month, format: 'excel' })
  })
  entries.push({
    id: 'hr_payroll',
    titleKey: 'reportsCenter.hrPayroll',
    descKey: 'reportsCenter.desc.hrPayroll',
    group: 'production',
    route: '/hr',
    exportXlsx: () => window.api.exportHrPayroll({ month, format: 'excel' })
  })
  entries.push({
    id: 'dtf_reports',
    titleKey: 'reportsCenter.dtfReports',
    descKey: 'reportsCenter.desc.dtfReports',
    group: 'production',
    route: '/dtf',
    exportXlsx: () => window.api.exportDtfReport('order_profit', 'excel')
  })
  entries.push({
    id: 'silk_reports',
    titleKey: 'reportsCenter.silkReports',
    descKey: 'reportsCenter.desc.silkReports',
    group: 'production',
    route: '/silk-screen'
  })
  entries.push({
    id: 'sewing_reports',
    titleKey: 'reportsCenter.sewingReports',
    descKey: 'reportsCenter.desc.sewingReports',
    group: 'production',
    route: '/sewing'
  })
  entries.push({
    id: 'floor_variance',
    titleKey: 'reportsCenter.floorVariance',
    descKey: 'reportsCenter.desc.floorVariance',
    group: 'production',
    route: '/workshop-floor'
  })
  entries.push({
    id: 'waste_report',
    titleKey: 'wasteReport.title',
    descKey: 'wasteReport.subtitle',
    group: 'production',
    detailTab: 'waste',
    exportXlsx: () => window.api.exportWasteReport({ from, to }, 'excel'),
    exportPdf: () => window.api.exportWasteReport({ from, to }, 'pdf')
  })

  // ── الحسابات ──────────────────────────────────────────────────────────────
  entries.push({
    id: 'financial_statements',
    titleKey: 'reportsCenter.financialStatements',
    descKey: 'reportsCenter.desc.financialStatements',
    group: 'accounting',
    route: '/accounting',
    exportPdf: () => window.api.exportFinancialStatementsPdf(from, to)
  })
  entries.push({
    id: 'accounting_books',
    titleKey: 'reportsCenter.accountingBooks',
    descKey: 'reportsCenter.desc.accountingBooks',
    group: 'accounting',
    route: '/accounting'
  })
  entries.push({
    id: 'lc_reports',
    titleKey: 'reportsCenter.lcReports',
    descKey: 'reportsCenter.desc.lcReports',
    group: 'accounting',
    route: '/lc',
    exportXlsx: () => window.api.exportLcReport('job_profitability', 'xlsx')
  })

  // ── المصروفات ─────────────────────────────────────────────────────────────
  entries.push({
    id: 'expenses_report',
    titleKey: 'reportsCenter.expensesReport',
    descKey: 'reportsCenter.desc.expensesReport',
    group: 'expenses',
    route: '/expenses',
    exportXlsx: () => window.api.exportExpensesFile({ month }, 'xlsx'),
    exportPdf: () => window.api.exportExpensesFile({ month }, 'pdf')
  })
  entries.push({
    id: 'daily_brief',
    titleKey: 'reportsCenter.dailyBrief',
    descKey: 'reportsCenter.desc.dailyBrief',
    group: 'expenses',
    route: '/daily-brief'
  })

  void t
  return entries
}

const GROUP_ORDER: ReportGroupKey[] = [
  'sales',
  'profit',
  'inventory',
  'production',
  'accounting',
  'expenses'
]

export function ReportsCenterTab({
  from,
  to,
  onOpenDetail
}: {
  from: string
  to: string
  onOpenDetail: (type: ReportType | 'waste') => void
}): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const pushToast = useToastStore((s) => s.push)
  const [q, setQ] = useState('')
  const month = (to || new Date().toISOString()).slice(0, 7)

  const entries = useMemo(() => buildEntries(t, from, to, month), [t, from, to, month])

  const filtered = useMemo(() => {
    const needle = q.trim()
    if (!needle) return entries
    return entries.filter((e) => {
      const title = t(e.titleKey)
      const desc = t(e.descKey)
      const group = t(`reportsCenter.groups.${e.group}`)
      return [title, desc, group].some((v) => v.includes(needle))
    })
  }, [entries, q, t])

  async function runExport(entry: ReportEntry, format: 'xlsx' | 'pdf') {
    const fn = format === 'xlsx' ? entry.exportXlsx : entry.exportPdf
    if (!fn) return
    try {
      const res = await fn()
      if (!res.canceled && res.filePath) {
        pushToast('success', `${t('reportsCenter.exported')}: ${res.filePath}`)
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="sys-card p-4 flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[220px]">
          <Input
            label={t('reportsCenter.search')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('reportsCenter.searchPlaceholder')}
          />
        </div>
        <div className="flex items-center gap-2 text-[12px] text-text-muted">
          <Search size={14} />
          <span>
            {filtered.length} / {entries.length}
          </span>
        </div>
      </div>

      {filtered.length === 0 && (
        <div className="sys-card p-8 text-center text-[13px] text-text-muted">
          {t('common.noData')}
        </div>
      )}

      {GROUP_ORDER.map((group) => {
        const items = filtered.filter((e) => e.group === group)
        if (items.length === 0) return null
        return (
          <Section key={group} title={t(`reportsCenter.groups.${group}`)}>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {items.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-col gap-2 rounded-[10px] border border-border bg-surface p-3"
                >
                  <div>
                    <h4 className="text-[13.5px] font-semibold text-text">{t(entry.titleKey)}</h4>
                    <p className="text-[12px] text-text-muted leading-5">{t(entry.descKey)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-auto">
                    {(entry.detailTab || entry.detailType) && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          onOpenDetail((entry.detailTab ?? entry.detailType) as ReportType | 'waste')
                        }
                      >
                        <ArrowLeft size={13} />
                        <span>{t('reportsCenter.openReport')}</span>
                      </Button>
                    )}
                    {!entry.detailTab && !entry.detailType && entry.route && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => navigate(entry.route as string)}
                      >
                        <ArrowLeft size={13} />
                        <span>{t('reportsCenter.openScreen')}</span>
                      </Button>
                    )}
                    {entry.exportXlsx && (
                      <Button size="sm" variant="ghost" onClick={() => void runExport(entry, 'xlsx')}>
                        <FileSpreadsheet size={13} />
                        <span>Excel</span>
                      </Button>
                    )}
                    {entry.exportPdf && (
                      <Button size="sm" variant="ghost" onClick={() => void runExport(entry, 'pdf')}>
                        <Download size={13} />
                        <span>PDF</span>
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Section>
        )
      })}
    </div>
  )
}
