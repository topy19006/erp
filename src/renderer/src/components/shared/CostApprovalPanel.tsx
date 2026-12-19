import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Loader2, ShieldCheck } from 'lucide-react'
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

  return (
    <Section title={t('approval.title')} description={t('approval.hint')}>
      {children}

      <div className="overflow-x-auto mt-3">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-surface-subtle text-text-muted">
              <th className="text-start font-medium px-2 h-[30px]">{t('approval.colLine')}</th>
              <th className="text-start font-medium px-2 h-[30px]">{t('approval.colCategory')}</th>
              <th className="text-start font-medium px-2 h-[30px]">{t('approval.colType')}</th>
              <th className="text-start font-medium px-2 h-[30px]">{t('approval.colCost')}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.key} className="border-t border-border/60">
                <td className="px-2 py-1.5 font-medium">{line.description}</td>
                <td className="px-2 py-1.5 text-text-muted">{categoryLabel(line.category)}</td>
                <td className="px-2 py-1.5">
                  <Badge tone={line.isFixed ? 'info' : 'neutral'}>
                    {line.isFixed ? t('approval.fixed') : t('approval.variable')}
                  </Badge>
                </td>
                <td className="px-2 py-1.5 tabular-nums" dir="ltr">
                  {egp(line.costInt)}
                </td>
              </tr>
            ))}
            {lines.length === 0 && (
              <tr>
                <td colSpan={4} className="px-2 py-2 text-text-subtle">
                  {t('approval.noLines')}
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border font-bold">
              <td className="px-2 py-2" colSpan={3}>
                {t('approval.totalCost')}
              </td>
              <td className="px-2 py-2 tabular-nums" dir="ltr">
                {egp(totals.totalCostInt)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mt-3">
        <div className="p-2.5 rounded-lg bg-surface-muted text-xs">
          <div className="text-text-muted">{t('approval.unitCost')}</div>
          <div className="font-bold tabular-nums" dir="ltr">
            {egp(totals.unitCostInt)}
          </div>
        </div>
        <div className="p-2.5 rounded-lg bg-surface-muted text-xs">
          <div className="text-text-muted">{t('approval.totalSelling')}</div>
          <div className="font-bold tabular-nums text-primary" dir="ltr">
            {egp(totals.sellingInt)}
          </div>
        </div>
        <div className="p-2.5 rounded-lg bg-surface-muted text-xs">
          <div className="text-text-muted">{t('approval.profit')}</div>
          <div className="font-bold tabular-nums" dir="ltr">
            {egp(totals.profitInt)}
          </div>
        </div>
        <div className="p-2.5 rounded-lg bg-surface-muted text-xs">
          <div className="text-text-muted">{t('approval.margin')}</div>
          <div className="font-bold tabular-nums" dir="ltr">
            {totals.marginPctInt === null ? '—' : `${(totals.marginPctInt / 10000).toFixed(1)}%`}
          </div>
        </div>
      </div>

      <div className="mt-3 rounded-lg border border-border p-3">
        {phase === 'edit' && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-text-muted">{t('approval.snapshotNote')}</span>
            <Button
              type="button"
              variant="primary"
              className="ms-auto"
              disabled={Boolean(blocked)}
              onClick={() => setPhase('confirm')}
            >
              <ShieldCheck className="w-4 h-4 ml-1" />
              {t('approval.review')}
            </Button>
          </div>
        )}

        {blocked && phase === 'edit' && (
          <div className="mt-2 text-xs text-warning">{blocked}</div>
        )}

        {phase === 'confirm' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="text-xs">
              <div className="font-semibold">{t('approval.confirmQuestion')}</div>
              <div className="text-text-muted tabular-nums mt-0.5" dir="rtl">
                {t('approval.totalCost')}: {egp(totals.totalCostInt)} · {t('approval.totalSelling')}:{' '}
                {egp(totals.sellingInt)} · {t('approval.profit')}: {egp(totals.profitInt)}
              </div>
            </div>
            <div className="ms-auto flex items-center gap-2">
              <Button type="button" variant="secondary" onClick={() => setPhase('edit')}>
                {t('approval.backToEdit')}
              </Button>
              <Button type="button" variant="primary" disabled={Boolean(blocked)} onClick={approve}>
                <CheckCircle2 className="w-4 h-4 ml-1" />
                {t('approval.approve')}
              </Button>
            </div>
            {error && <div className="w-full text-xs text-danger mt-1">{error}</div>}
          </div>
        )}

        {phase === 'creating' && (
          <div className="flex items-center gap-2 text-xs text-text-muted">
            <Loader2 className="w-4 h-4 animate-spin" />
            {t('approval.creating')}
          </div>
        )}

        {phase === 'done' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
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
      </div>
    </Section>
  )
}
