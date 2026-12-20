import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, BarChart3, Download, FileSpreadsheet } from 'lucide-react'
import type { Department } from '@shared/constants'
import {
  WASTE_NOT_RECORDED,
  type WasteBreakdownRow,
  type WasteCoverageRow,
  type WasteReportResult
} from '@shared/wasteReport'
import { DataTable } from '@renderer/components/ui/DataTable'
import { Button } from '@renderer/components/ui/Button'
import { KpiCard } from '@renderer/components/ui/Feedback'
import { Icon } from '@renderer/components/ui/Icon'
import { Section } from '@renderer/components/ui/Layout'

/**
 * تاب تقرير الهالك (بند 8): الهالك من كل مصدر مسجّل، مقسّم على الماكينة
 * والوردية والعامل والصنف وسبب العيب، بنسبة من الإنتاج وتكلفة بالجنيه
 * ومقارنة بالفترة السابقة. المصادر اللي مش مسجّلة بتظهر «غير مسجل» في
 * جدول التغطية — مش صفر.
 */

type Row = Record<string, string | number | null>

function qty(value: number | null | undefined): string {
  if (value === null || value === undefined) return '0'
  const rounded = Math.round(value * 1000) / 1000
  return String(rounded)
}

function money(value: number | null | undefined): string {
  if (value === null || value === undefined) return WASTE_NOT_RECORDED
  return (value / 10000).toFixed(2)
}

function pct(value: number | null | undefined): string {
  if (value === null || value === undefined) return WASTE_NOT_RECORDED
  return `${(value / 100).toFixed(2)}%`
}

function delta(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  const p = value / 100
  return `${p > 0 ? '+' : ''}${p.toFixed(2)}%`
}

function toRows(rows: WasteBreakdownRow[]): Row[] {
  return rows.map((r) => ({
    label: r.label,
    unitLabel: r.unitLabel,
    goodQty: qty(r.goodQty),
    wasteQty: qty(r.wasteQty),
    wastePct: pct(r.wastePctInt),
    cost: money(r.costInt),
    unknownCostQty: r.unknownCostQty > 0 ? qty(r.unknownCostQty) : '—',
    prevWasteQty: qty(r.prevWasteQty),
    prevWastePct: pct(r.prevWastePctInt),
    wasteDelta: delta(r.wasteDeltaPctInt)
  }))
}

export function WasteReportTab({
  from,
  to,
  department
}: {
  from: string
  to: string
  department?: Department | ''
}) {
  const { t } = useTranslation()

  const query = useQuery({
    queryKey: ['waste-report', from, to, department || 'all'],
    queryFn: () =>
      window.api.getWasteReport({
        from,
        to,
        department: department || undefined
      })
  })

  const report = query.data as WasteReportResult | undefined

  const columns = useMemo<ColumnDef<Row, unknown>[]>(() => {
    const base: ColumnDef<Row, unknown>[] = [
      { id: 'label', accessorKey: 'label', header: () => t('wasteReport.col.name') },
      { id: 'unitLabel', accessorKey: 'unitLabel', header: () => t('wasteReport.col.unit') },
      {
        id: 'goodQty',
        accessorKey: 'goodQty',
        header: () => t('wasteReport.col.good'),
        meta: { align: 'numeric' }
      },
      {
        id: 'wasteQty',
        accessorKey: 'wasteQty',
        header: () => t('wasteReport.col.waste'),
        meta: { align: 'numeric' }
      },
      {
        id: 'wastePct',
        accessorKey: 'wastePct',
        header: () => t('wasteReport.col.pct'),
        meta: { align: 'numeric' }
      },
      {
        id: 'cost',
        accessorKey: 'cost',
        header: () => t('wasteReport.col.cost'),
        meta: { align: 'numeric' }
      },
      {
        id: 'unknownCostQty',
        accessorKey: 'unknownCostQty',
        header: () => t('wasteReport.col.unknownCost'),
        meta: { align: 'numeric' }
      },
      {
        id: 'prevWasteQty',
        accessorKey: 'prevWasteQty',
        header: () => t('wasteReport.col.prevWaste'),
        meta: { align: 'numeric' }
      },
      {
        id: 'prevWastePct',
        accessorKey: 'prevWastePct',
        header: () => t('wasteReport.col.prevPct'),
        meta: { align: 'numeric' }
      },
      {
        id: 'wasteDelta',
        accessorKey: 'wasteDelta',
        header: () => t('wasteReport.col.delta'),
        meta: { align: 'numeric' }
      }
    ]
    return base
  }, [t])

  const coverageRows = useMemo<Row[]>(() => {
    if (!report) return []
    return report.coverage.map((c: WasteCoverageRow) => ({
      label: c.label,
      rows: c.rows,
      qty: c.unitLabels.length ? `${qty(c.wasteQty)} ${c.unitLabels.join(' / ')}` : '—',
      machine: c.machineRecorded ? t('wasteReport.recorded') : WASTE_NOT_RECORDED,
      shift: c.shiftRecorded ? t('wasteReport.recorded') : WASTE_NOT_RECORDED,
      worker: c.workerRecorded ? t('wasteReport.recorded') : WASTE_NOT_RECORDED,
      reason: c.reasonRecorded ? t('wasteReport.recorded') : WASTE_NOT_RECORDED,
      costBasis: c.costBasisLabels.length
        ? c.costBasisLabels.join(' · ')
        : WASTE_NOT_RECORDED,
      missing:
        c.status === 'missing'
          ? t('wasteReport.noMovements')
          : c.missingFields.join(' · ') || '—'
    }))
  }, [report, t])

  const coverageColumns = useMemo<ColumnDef<Row, unknown>[]>(
    () => [
      { id: 'label', accessorKey: 'label', header: () => t('wasteReport.col.source') },
      {
        id: 'rows',
        accessorKey: 'rows',
        header: () => t('wasteReport.col.movements'),
        meta: { align: 'numeric' }
      },
      { id: 'qty', accessorKey: 'qty', header: () => t('wasteReport.col.qty'), meta: { align: 'numeric' } },
      { id: 'machine', accessorKey: 'machine', header: () => t('wasteReport.col.machine') },
      { id: 'shift', accessorKey: 'shift', header: () => t('wasteReport.col.shift') },
      { id: 'worker', accessorKey: 'worker', header: () => t('wasteReport.col.worker') },
      { id: 'reason', accessorKey: 'reason', header: () => t('wasteReport.col.reason') },
      { id: 'costBasis', accessorKey: 'costBasis', header: () => t('wasteReport.col.costBasis') },
      { id: 'missing', accessorKey: 'missing', header: () => t('wasteReport.col.missing') }
    ],
    [t]
  )

  const pieceTotals = report?.summary.units.find((u) => u.unit === 'piece')
  const totalCost = report?.summary.totalCostInt ?? null

  const [exporting, setExporting] = useState(false)
  const [exportMsg, setExportMsg] = useState('')

  async function handleExport(format: 'excel' | 'pdf') {
    setExporting(true)
    setExportMsg('')
    try {
      const res = await window.api.exportWasteReport(
        { from, to, department: department || undefined },
        format
      )
      if (!res.canceled && res.filePath) setExportMsg(res.filePath)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          onClick={() => void handleExport('excel')}
          disabled={exporting}
        >
          <Icon icon={FileSpreadsheet} size={14} /> {t('export.reportExcel')}
        </Button>
        <Button variant="secondary" onClick={() => void handleExport('pdf')} disabled={exporting}>
          <Icon icon={Download} size={14} /> {t('export.reportPdf')}
        </Button>
        {exportMsg && (
          <span className="text-xs text-primary font-semibold truncate max-w-md">{exportMsg}</span>
        )}
        {report && (
          <span className="text-xs text-text-subtle">
            {t('wasteReport.prevPeriod', { from: report.prevFrom, to: report.prevTo })}
          </span>
        )}
      </div>

      {report?.redactedCostFields && (
        <div className="rounded-lg bg-warning-container text-on-warning-container px-4 py-2.5 text-sm font-medium">
          {t('reports.redactedBanner')}
        </div>
      )}

      {report && (report.summary.missingSources.length > 0 || report.summary.costMissingSources.length > 0) && (
        <div className="rounded-lg bg-warning-container text-on-warning-container px-4 py-3 text-[13px] leading-6">
          <div className="flex items-start gap-2">
            <Icon icon={AlertTriangle} size={16} />
            <div>
              {report.summary.missingSources.length > 0 && (
                <div>
                  <strong>{t('wasteReport.missingSources')}:</strong>{' '}
                  {report.summary.missingSources.join(' · ')}
                </div>
              )}
              {report.summary.costMissingSources.length > 0 && (
                <div>
                  <strong>{t('wasteReport.costMissingSources')}:</strong>{' '}
                  {report.summary.costMissingSources.join(' · ')}
                </div>
              )}
              <div className="text-xs opacity-80">{t('wasteReport.notRecordedNote')}</div>
            </div>
          </div>
        </div>
      )}

      {report && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
          <KpiCard
            title={t('wasteReport.kpi.cost')}
            subtitle={t('wasteReport.kpi.cost')}
            value={totalCost === null ? WASTE_NOT_RECORDED : money(totalCost)}
            unit={t('app.currency')}
            accentClass="text-danger"
          />
          <KpiCard
            title={t('wasteReport.kpi.piecePct')}
            subtitle={t('wasteReport.kpi.piecePct')}
            value={pieceTotals ? pct(pieceTotals.wastePctInt) : WASTE_NOT_RECORDED}
            accentClass="text-warning"
          />
          <KpiCard
            title={t('wasteReport.kpi.pieceWaste')}
            subtitle={t('wasteReport.kpi.pieceWaste')}
            value={pieceTotals ? qty(pieceTotals.wasteQty) : '0'}
            unit={t('wasteReport.unitPiece')}
          />
          <KpiCard
            title={t('wasteReport.kpi.unknownCost')}
            subtitle={t('wasteReport.kpi.unknownCost')}
            value={qty(report.summary.unknownCostQty)}
            accentClass="text-text-subtle"
          />
        </div>
      )}

      <Section
        icon={<Icon icon={BarChart3} size={15} />}
        title={t('wasteReport.tables.source')}
        hint={t('wasteReport.hint')}
        bodyClassName="px-0 pb-0"
      >
        <DataTable
          data={report ? toRows(report.bySource) : []}
          columns={columns}
          loading={query.isLoading}
          error={
            query.isError
              ? query.error instanceof Error
                ? query.error.message
                : t('common.loadError')
              : null
          }
          onRetry={() => void query.refetch()}
        />
      </Section>

      <Section
        icon={<Icon icon={BarChart3} size={15} />}
        title={t('wasteReport.tables.machine')}
        bodyClassName="px-0 pb-0"
      >
        <DataTable data={report ? toRows(report.byMachine) : []} columns={columns} />
      </Section>

      <Section
        icon={<Icon icon={BarChart3} size={15} />}
        title={t('wasteReport.tables.shift')}
        bodyClassName="px-0 pb-0"
      >
        <DataTable data={report ? toRows(report.byShift) : []} columns={columns} />
      </Section>

      <Section
        icon={<Icon icon={BarChart3} size={15} />}
        title={t('wasteReport.tables.worker')}
        bodyClassName="px-0 pb-0"
      >
        <DataTable data={report ? toRows(report.byWorker) : []} columns={columns} />
      </Section>

      <Section
        icon={<Icon icon={BarChart3} size={15} />}
        title={t('wasteReport.tables.item')}
        bodyClassName="px-0 pb-0"
      >
        <DataTable data={report ? toRows(report.byItem) : []} columns={columns} />
      </Section>

      <Section
        icon={<Icon icon={BarChart3} size={15} />}
        title={t('wasteReport.tables.reason')}
        bodyClassName="px-0 pb-0"
      >
        <DataTable data={report ? toRows(report.byReason) : []} columns={columns} />
      </Section>

      <Section
        icon={<Icon icon={AlertTriangle} size={15} />}
        title={t('wasteReport.tables.coverage')}
        hint={t('wasteReport.coverageHint')}
        bodyClassName="px-0 pb-0"
      >
        <DataTable data={coverageRows} columns={coverageColumns} hideSearch />
      </Section>
    </div>
  )
}
