import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { formatMoney } from '@renderer/lib/format'
import { MONEY_SCALE } from '@shared/money'

interface BracketRow {
  from: string
  to: string
  pct: string
}

const EMPTY: BracketRow = { from: '', to: '', pct: '' }

/**
 * التأمينات وضريبة المرتبات: كل الأرقام يدخلها المستخدم.
 * مفيش نسبة ولا شريحة ولا حد أجر جاهز في البرنامج — المرجع القانوني بس مكتوب جانب الحقل.
 * لو الحقول فاضية، المسير بيشتغل من غير خصم وبيظهر تنبيه إن الإعداد مش مكتمل.
 */
export function PayrollStatutoryTab() {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const qc = useQueryClient()

  const settingsQ = useQuery({ queryKey: ['settings'], queryFn: () => window.api.listSettings() })

  const valueOf = (key: string): string =>
    (settingsQ.data ?? []).find((s) => s.key === key)?.value ?? ''

  const [employeePct, setEmployeePct] = useState('')
  const [employerPct, setEmployerPct] = useState('')
  const [wageMin, setWageMin] = useState('')
  const [wageMax, setWageMax] = useState('')
  const [brackets, setBrackets] = useState<BracketRow[]>([])
  const [dirty, setDirty] = useState(false)

  const savedEmployeePct = valueOf('hr_insurance_employee_pct')
  const savedEmployerPct = valueOf('hr_insurance_employer_pct')
  const savedWageMin = valueOf('hr_insurance_wage_min_int')
  const savedWageMax = valueOf('hr_insurance_wage_max_int')
  const savedBrackets = valueOf('hr_tax_brackets_json')

  // القيم بتتزامن مع المحفوظ لحد ما المستخدم يبدأ يعدّل، وبعد الحفظ بترجع تتزامن.
  useEffect(() => {
    if (!settingsQ.data || dirty) return
    setEmployeePct(savedEmployeePct)
    setEmployerPct(savedEmployerPct)
    setWageMin(savedWageMin)
    setWageMax(savedWageMax)
    if (!savedBrackets) {
      setBrackets([])
      return
    }
    try {
      const parsed = JSON.parse(savedBrackets) as Array<{
        fromInt?: number
        toInt?: number | null
        pct?: number
      }>
      setBrackets(
        parsed.map((b) => ({
          from: b.fromInt === undefined ? '' : String(b.fromInt),
          to: b.toInt === null || b.toInt === undefined ? '' : String(b.toInt),
          pct: b.pct === undefined ? '' : String(b.pct)
        }))
      )
    } catch {
      setBrackets([])
    }
  }, [settingsQ.data, dirty, savedEmployeePct, savedEmployerPct, savedWageMin, savedWageMax, savedBrackets])

  const configured = useMemo(
    () => employeePct.trim() !== '' || employerPct.trim() !== '' || brackets.length > 0,
    [employeePct, employerPct, brackets.length]
  )

  const saveM = useMutation({
    mutationFn: async () => {
      const pairs: Array<[string, string]> = [
        ['hr_insurance_employee_pct', employeePct.trim()],
        ['hr_insurance_employer_pct', employerPct.trim()],
        ['hr_insurance_wage_min_int', wageMin.trim()],
        ['hr_insurance_wage_max_int', wageMax.trim()],
        [
          'hr_tax_brackets_json',
          brackets.length
            ? JSON.stringify(
                brackets
                  .filter((b) => b.from.trim() !== '' && b.pct.trim() !== '')
                  .map((b) => ({
                    fromInt: Math.round(Number(b.from)),
                    toInt: b.to.trim() === '' ? null : Math.round(Number(b.to)),
                    pct: Number(b.pct)
                  }))
              )
            : ''
        ]
      ]
      for (const [key, value] of pairs) {
        await window.api.updateSetting(key, value)
      }
    },
    onSuccess: async () => {
      pushToast('success', t('common.saved'))
      await qc.invalidateQueries({ queryKey: ['settings'] })
      setDirty(false)
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : t('common.error'))
  })

  const money = (v: string) => (v.trim() === '' ? '—' : formatMoney(Math.round(Number(v) * MONEY_SCALE)))

  return (
    <Section title={t('statutory.title')} description={t('statutory.subtitle')}>
      <div className="mb-4 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-text">
        {configured ? t('statutory.configuredNote') : t('statutory.emptyWarning')}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">{t('statutory.employeePct')}</span>
          <Input value={employeePct} onChange={(e) => { setDirty(true); setEmployeePct(e.target.value) }} dir="ltr" placeholder="%" />
          <span className="text-text-muted">{t('statutory.employeePctRef')}</span>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">{t('statutory.employerPct')}</span>
          <Input value={employerPct} onChange={(e) => { setDirty(true); setEmployerPct(e.target.value) }} dir="ltr" placeholder="%" />
          <span className="text-text-muted">{t('statutory.employerPctRef')}</span>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">{t('statutory.wageMin')}</span>
          <Input value={wageMin} onChange={(e) => { setDirty(true); setWageMin(e.target.value) }} dir="ltr" placeholder="0" />
          <span className="text-text-muted">{t('statutory.wageMinRef')}</span>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">{t('statutory.wageMax')}</span>
          <Input value={wageMax} onChange={(e) => { setDirty(true); setWageMax(e.target.value) }} dir="ltr" placeholder="0" />
          <span className="text-text-muted">{t('statutory.wageMaxRef')}</span>
        </label>
      </div>

      <div className="mb-2 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold">{t('statutory.bracketsTitle')}</h3>
          <p className="text-xs text-text-muted mt-1">{t('statutory.bracketsHint')}</p>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={() => { setDirty(true); setBrackets((b) => [...b, { ...EMPTY }]) }}>
          {t('statutory.addBracket')}
        </Button>
      </div>

      {brackets.length === 0 ? (
        <p className="text-xs text-text-muted mb-4">{t('statutory.noBrackets')}</p>
      ) : (
        <div className="overflow-x-auto mb-4">
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="p-2">{t('statutory.from')}</th>
                <th className="p-2">{t('statutory.to')}</th>
                <th className="p-2">{t('statutory.pct')}</th>
                <th className="p-2"></th>
              </tr>
            </thead>
            <tbody>
              {brackets.map((row, i) => (
                <tr key={i} className="border-b border-border/40">
                  <td className="p-2">
                    <Input
                      dir="ltr"
                      value={row.from}
                      onChange={(e) =>
                        (() => { setDirty(true); return setBrackets((b) => b.map((r, j) => (j === i ? { ...r, from: e.target.value } : r))) })()
                      }
                    />
                  </td>
                  <td className="p-2">
                    <Input
                      dir="ltr"
                      value={row.to}
                      onChange={(e) =>
                        (() => { setDirty(true); return setBrackets((b) => b.map((r, j) => (j === i ? { ...r, to: e.target.value } : r))) })()
                      }
                    />
                  </td>
                  <td className="p-2">
                    <Input
                      dir="ltr"
                      value={row.pct}
                      onChange={(e) =>
                        (() => { setDirty(true); return setBrackets((b) => b.map((r, j) => (j === i ? { ...r, pct: e.target.value } : r))) })()
                      }
                    />
                  </td>
                  <td className="p-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => { setDirty(true); setBrackets((b) => b.filter((_, j) => j !== i)) }}
                    >
                      {t('common.delete')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-text-muted mb-4">
        {t('statutory.bracketRef')} · {t('statutory.sampleNote')}: {money(wageMin)} / {money(wageMax)}
      </p>

      <Button type="button" disabled={saveM.isPending} onClick={() => saveM.mutate()}>
        {saveM.isPending ? t('common.saving') : t('common.save')}
      </Button>
    </Section>
  )
}
