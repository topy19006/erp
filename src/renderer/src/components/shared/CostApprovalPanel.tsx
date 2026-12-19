import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Loader2, Receipt, ShieldCheck } from 'lucide-react'
import { Icon } from '@renderer/components/ui/Icon'
import { Modal } from '@renderer/components/ui/Modal'
import { GateCard, KpiTile, TotalBar, WeightBar } from '@renderer/components/ui/SystemV2'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'

export interface CostApprovalLine {
  key: string
  category: string
  description: string
  isFixed?: boolean
  costInt: number | null
}

export interface CostApprovalTotals {
  qty: number
  unitLabel: string
  totalCostInt: number | null
  unitCostInt: number | null
  sellingInt: number | null
  profitInt: number | null
  marginPctInt: number | null
}

interface Props {
  /** بنود التكلفة كلها، بترتيب القسم نفسه. */
  lines: CostApprovalLine[]
  totals: CostApprovalTotals
  /** أي تغيير في أي مدخل بيعيد الشاشة لمرحلة المراجعة من الأول. */
  resetKey: string
  /** بيانات الأمر (عميل/منتج/تاريخ...) بتترسم فوق ورقة التكلفة. */
  children?: ReactNode
  approveDisabledReason?: string | null
  onApprove: () => Promise<{ orderNumber: string } | null>
  onOpenOrders?: () => void
}

const CATEGORY_LABELS: Record<string, string> = {
  ink: 'حبر',
  screens: 'شبلونات',
  setup: 'تحضير',
  film: 'فيلم',
  powder: 'مسحوق',
  material: 'خامات',
  blanks: 'تيشيرتات',
  machine: 'تشغيل ماكينة',
  printer: 'تشغيل الطابعة',
  piece_labor: 'أجور قطعة',
  printing_labor: 'أجور طباعة',
  curing_labor: 'أجور كبس وتثبيت',
  pressing: 'كبس',
  finishing: 'تشطيب',
  htv_press: 'كبس HTV',
  surcharges: 'إضافات',
  overhead: 'مصاريف تشغيل',
  waste: 'هالك',
  labor: 'أجور',
  screen_prep: 'تحضير شبلونة'
}

function categoryLabel(code: string): string {
  return CATEGORY_LABELS[code] ?? code
}

function egp(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : fromMoneyInt(value).toFixed(2)
}

/**
 * ورقة التكلفة والموافقة داخل شاشة القسم.
 *
 * بتعرض كل بند تكلفة بسطره والإجماليات، والأمر ما بيتعملش غير لما المستخدم
 * يضغط «موافق — اعمل أمر». «رجوع للتعديل» بيرجّعه للمدخلات من غير أي إنشاء.
 */
export function CostApprovalPanel({
  lines,
  totals,
  resetKey,
  children,
  approveDisabledReason,
  onApprove,
  onOpenOrders
}: Props) {
  const { t } = useTranslation()
  const [phase, setPhase] = useState<'edit' | 'confirm' | 'creating' | 'done'>('edit')
  const [createdNumber, setCreatedNumber] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setPhase('edit')
    setCreatedNumber(null)
    setError(null)
  }, [resetKey])

  const blocked = approveDisabledReason ?? (lines.length === 0 ? t('approval.noLines') : null)

  async function approve() {
    setPhase('creating')
    setError(null)
    try {
      const result = await onApprove()
      setCreatedNumber(result?.orderNumber ?? '')
      setPhase('done')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
      setPhase('confirm')
    }
  }

  const fixedSum = lines.filter((l) => l.isFixed).reduce((sum, l) => sum + (l.costInt ?? 0), 0)
  const variableSum = lines.filter((l) => !l.isFixed).reduce((sum, l) => sum + (l.costInt ?? 0), 0)
  const totalCost = totals.totalCostInt
  const sharePct = (value: number | null | undefined): number =>
    totalCost && totalCost > 0 ? ((value ?? 0) / totalCost) * 100 : 0
  const marginPct =
    totals.marginPctInt === null || totals.marginPctInt === undefined
      ? null
      : totals.marginPctInt / 10000

  const summaryTiles = (
    <>
      <KpiTile label={t('approval.unitCost')} value={egp(totals.unitCostInt)} unit={totals.unitLabel} />
      <KpiTile label={t('approval.totalSelling')} value={egp(totals.sellingInt)} tone="primary" />
      <KpiTile label={t('approval.profit')} value={egp(totals.profitInt)} />
      <KpiTile
        label={t('approval.margin')}
        value={marginPct === null ? '—' : `${marginPct.toFixed(1)}%`}
      />
    </>
  )

  return (
    <Section
      icon={<Icon icon={Receipt} size={15} />}
      title={t('approval.title')}
      hint={
        <>
          {lines.length} · {t('approval.fixed')} <b>{egp(fixedSum)}</b> · {t('approval.variable')}{' '}
          <b>{egp(variableSum)}</b>
        </>
      }
    >
      {children}

      <div className="overflow-x-auto mt-3">
        <table className="sys-num-table">
          <thead>
            <tr>
              <th>{t('approval.colLine')}</th>
              <th style={{ width: 92 }}>{t('approval.colType')}</th>
              <th className="sys-col-num" style={{ width: 118 }}>
                {t('approval.colCost')}
              </th>
              <th style={{ width: 84 }}>%</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.key}>
                <td>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>{line.description}</div>
                  <div style={{ fontSize: 10, color: 'var(--text-subtle)' }}>
                    {categoryLabel(line.category)}
                  </div>
                </td>
                <td>
                  <Badge tone={line.isFixed ? 'info' : 'neutral'}>
                    {line.isFixed ? t('approval.fixed') : t('approval.variable')}
                  </Badge>
                </td>
                <td className="sys-col-num" dir="ltr">
                  {egp(line.costInt)}
                </td>
                <td>
                  <WeightBar pct={sharePct(line.costInt)} tone={line.isFixed ? 'fixed' : undefined} />
                </td>
              </tr>
            ))}
            {lines.length === 0 && (
              <tr>
                <td colSpan={4} style={{ color: 'var(--text-subtle)' }}>
                  {t('approval.noLines')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <TotalBar
        label={t('approval.totalCost')}
        amount={egp(totals.totalCostInt)}
        splits={[
          { label: t('approval.fixed'), value: egp(fixedSum) },
          { label: t('approval.variable'), value: egp(variableSum) }
        ]}
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mt-3">{summaryTiles}</div>

      <div className="mt-3">
        <GateCard eyebrow={t('approval.review')} icon={<Icon icon={ShieldCheck} size={13} />}>
          {phase === 'edit' && (
            <div className="flex flex-wrap items-center gap-2 mt-2">
              <span className="text-xs text-text-muted flex-1 min-w-[180px]">
                {t('approval.snapshotNote')}
              </span>
              <Button
                type="button"
                variant="accent"
                disabled={Boolean(blocked)}
                onClick={() => setPhase('confirm')}
              >
                <Icon icon={ShieldCheck} size={15} className="ml-1" />
                {t('approval.review')}
              </Button>
            </div>
          )}

          {blocked && phase === 'edit' && (
            <div className="mt-2 text-xs text-warning">{blocked}</div>
          )}

          {phase === 'creating' && (
            <div className="flex items-center gap-2 text-xs text-text-muted mt-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              {t('approval.creating')}
            </div>
          )}

          {phase === 'done' && (
            <div className="flex flex-wrap items-center gap-2 text-xs mt-2">
              <CheckCircle2 className="w-4 h-4 text-primary" />
              <span className="font-semibold">
                {t('approval.approved')}
                {createdNumber ? `: ${createdNumber}` : ''}
              </span>
              <span className="text-text-muted">{t('approval.snapshotNote')}</span>
              {onOpenOrders && (
                <Button type="button" variant="secondary" className="ms-auto" onClick={onOpenOrders}>
                  {t('approval.openOrders')}
                </Button>
              )}
            </div>
          )}
        </GateCard>
      </div>

      <Modal
        open={phase === 'confirm'}
        onOpenChange={(open) => {
          if (!open) setPhase('edit')
        }}
        title={t('approval.confirmQuestion')}
      >
        <div className="grid grid-cols-3 gap-2">{summaryTiles}</div>
        <div className="sys-notice sys-notice-warn mt-3 text-xs">{t('approval.snapshotNote')}</div>
        {error && <div className="text-xs text-danger mt-2">{error}</div>}
        <div className="flex items-center justify-end gap-2 mt-4">
          <Button type="button" variant="secondary" onClick={() => setPhase('edit')}>
            {t('approval.backToEdit')}
          </Button>
          <Button type="button" variant="accent" disabled={Boolean(blocked)} onClick={approve}>
            <Icon icon={CheckCircle2} size={15} className="ml-1" />
            {t('approval.approve')}
          </Button>
        </div>
      </Modal>
    </Section>
  )
}
