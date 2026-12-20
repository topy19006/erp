import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, MessageCircle } from 'lucide-react'
import { Icon } from '@renderer/components/ui/Icon'

/** خطة ترخيص كما تصل من اللوحة، أو من النسخة الاحتياطية لو مفيش نت. */
type Plan = { key: string; nameAr: string; days: number | null; price: number }

const PLANS_URL = 'https://allam-license.allamtextile.workers.dev/plans'
const DEFAULT_VAT_RATE = 0.14

/** نسخة احتياطية محفوظة جوه البرنامج — نفس أرقام اللوحة. السعر قبل الضريبة. */
const FALLBACK_PLANS: Plan[] = [
  { key: 'daily', nameAr: 'يومي', days: 1, price: 60 },
  { key: 'monthly', nameAr: 'شهري', days: 30, price: 600 },
  { key: 'quarterly', nameAr: 'ربع سنوي', days: 90, price: 1500 },
  { key: 'yearly', nameAr: 'سنوي', days: 365, price: 4800 },
  { key: 'perpetual', nameAr: 'دائم', days: null, price: 12000 }
]

const FEATURED_KEY = 'yearly'

const WA_NUMBERS = [
  { label: '+20 101 237 9950', href: 'https://wa.me/201012379950' },
  { label: '+20 155 165 9399', href: 'https://wa.me/201551659399' }
]

const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function durationLabel(t: (k: string, o?: Record<string, unknown>) => string, days: number | null) {
  if (days === null) return t('license.plans.perpetualDuration')
  if (days === 1) return t('license.plans.oneDay')
  if (days === 30) return t('license.plans.thirtyDays')
  if (days === 90) return t('license.plans.ninetyDays')
  if (days === 365) return t('license.plans.oneYear')
  return t('license.plans.daysCount', { days })
}

export function PlansPage() {
  const { t } = useTranslation()
  const [plans, setPlans] = useState<Plan[]>(FALLBACK_PLANS)
  const [vatRate, setVatRate] = useState(DEFAULT_VAT_RATE)

  useEffect(() => {
    let alive = true
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 6000)
    fetch(PLANS_URL, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((body: unknown) => {
        const list = Array.isArray(body)
          ? body
          : Array.isArray((body as { plans?: unknown[] })?.plans)
            ? (body as { plans: unknown[] }).plans
            : []
        const parsed: Plan[] = (list as Array<Record<string, unknown>>)
          .map((p) => ({
            key: String(p.key ?? ''),
            nameAr: String(p.name_ar ?? ''),
            days: p.days === null || p.days === undefined ? null : Number(p.days),
            price: Number(p.price)
          }))
          .filter((p) => p.key && Number.isFinite(p.price) && p.price > 0)
        const rate = Number((body as { vat_rate?: unknown })?.vat_rate)
        if (alive && parsed.length > 0) {
          setPlans(parsed)
          if (Number.isFinite(rate) && rate >= 0) setVatRate(rate)
        }
      })
      .catch(() => {
        /* مفيش نت أو الطلب فشل — بنكمل بالنسخة الاحتياطية */
      })
      .finally(() => clearTimeout(timer))
    return () => {
      alive = false
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [])

  return (
    <div className="flex flex-col gap-space-md">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold text-text">{t('license.plans.title')}</h1>
        <p className="text-sm text-text-subtle">{t('license.plans.subtitle')}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-space-md">
        {plans.map((plan) => {
          const featured = plan.key === FEATURED_KEY
          const withVat = plan.price * (1 + vatRate)
          return (
            <div
              key={plan.key}
              className={`sys-card p-space-lg flex flex-col gap-space-sm relative ${
                featured ? 'border-2 border-primary shadow-lg' : ''
              }`}
            >
              {featured && (
                <span className="absolute -top-3 right-4 px-2.5 py-1 rounded-full bg-primary text-on-primary text-[11px] font-bold">
                  {t('license.plans.bestValue')}
                </span>
              )}

              <div className="flex flex-col gap-1">
                <span className="text-base font-bold text-text">{plan.nameAr}</span>
                <span className="text-xs text-text-subtle">{durationLabel(t, plan.days)}</span>
              </div>

              <div className="flex items-baseline gap-1.5 pt-1">
                <span className="text-3xl font-bold text-text tabular-nums" dir="ltr">
                  {nf.format(withVat)}
                </span>
                <span className="text-sm font-semibold text-text-muted">{t('app.currency')}</span>
              </div>

              <div className="flex flex-col gap-1.5 pt-space-sm border-t border-border text-xs text-text-muted">
                <span className="flex items-center gap-1.5">
                  <Icon icon={Check} size={13} className="text-primary shrink-0" />
                  <span>{t('license.plans.featureFull')}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <Icon icon={Check} size={13} className="text-primary shrink-0" />
                  <span>{t('license.plans.featureSupport')}</span>
                </span>
              </div>

              <div className="flex flex-col gap-1.5 mt-auto pt-space-sm">
                {WA_NUMBERS.map((num) => (
                  <a
                    key={num.href}
                    href={num.href}
                    target="_blank"
                    rel="noreferrer"
                    className={`inline-flex items-center justify-center gap-2 h-9 px-3 rounded-lg text-xs font-semibold transition-colors ${
                      featured
                        ? 'bg-primary text-on-primary hover:opacity-90'
                        : 'border border-primary/40 text-primary hover:bg-primary-container/40'
                    }`}
                  >
                    <Icon icon={MessageCircle} size={14} />
                    <span>{t('license.plans.buyWhatsapp')}</span>
                    <span dir="ltr" className="tabular-nums opacity-90">
                      {num.label}
                    </span>
                  </a>
                ))}
              </div>
            </div>
          )
        })}
      </div>

      <p className="text-xs text-text-subtle">{t('license.plans.vatNote')}</p>
    </div>
  )
}
