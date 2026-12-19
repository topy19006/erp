import type { ReactNode } from 'react'

/**
 * «النظام» v2 — المكونات المشتركة اللي كل الشاشات بتستخدمها.
 * مفيش أي تنسيق محلي هنا: كل الحاجات مربوطة بكلاسات index.css
 * (sys-section-head / sys-field / sys-total-bar / sys-kpi / sys-gate).
 */

export function SectionHeader({
  icon,
  title,
  hint,
  actions
}: {
  icon?: ReactNode
  title: string
  hint?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="sys-section-head">
      {icon ? <span className="sys-section-icon">{icon}</span> : null}
      <div className="sys-section-titles">
        <h2 className="sys-section-title">{title}</h2>
        {hint ? <p className="sys-section-hint">{hint}</p> : null}
      </div>
      {actions ? <div className="sys-section-actions">{actions}</div> : null}
    </div>
  )
}

/** شريط الإجمالي: تسمية + تفصيل ثابت/متغير + الرقم الكبير. */
export function TotalBar({
  label,
  amount,
  currency = 'ج.م',
  splits
}: {
  label: ReactNode
  amount: ReactNode
  currency?: string
  splits?: { label: ReactNode; value: ReactNode }[]
}) {
  return (
    <div className="sys-total-bar">
      <div className="sys-total-label">{label}</div>
      {splits && splits.length > 0 ? (
        <div className="sys-total-split">
          {splits.map((s, i) => (
            <span key={i}>
              {s.label} <b>{s.value}</b>
            </span>
          ))}
        </div>
      ) : null}
      <div className="sys-total-amount">
        <small>{currency}</small>
        {amount}
      </div>
    </div>
  )
}

export function KpiTile({
  label,
  value,
  unit,
  tone
}: {
  label: ReactNode
  value: ReactNode
  unit?: string
  tone?: 'primary'
}) {
  return (
    <div className="sys-kpi" data-tone={tone}>
      <div className="sys-kpi-label">{label}</div>
      <div className="sys-kpi-value">
        {value}
        {unit ? <span className="sys-unit" style={{ fontSize: 10, marginInlineStart: 4 }}>{unit}</span> : null}
      </div>
    </div>
  )
}

/** عمود الوزن النسبي جوه ورقة التكلفة. */
export function WeightBar({ pct, tone }: { pct: number; tone?: 'fixed' }) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0))
  return (
    <div className="sys-weight" data-tone={tone}>
      <span style={{ width: `${clamped}%` }} />
    </div>
  )
}

/** دايرة الهامش — بتتقري من نظرة واحدة. */
export function MarginRing({
  value,
  label,
  size = 112
}: {
  value: number | null
  label?: string
  size?: number
}) {
  const pct = value === null || !Number.isFinite(value) ? 0 : Math.max(0, Math.min(100, value))
  const r = size / 2 - 8
  const c = 2 * Math.PI * r
  const dash = (pct / 100) * c
  return (
    <div style={{ position: 'relative', width: size, height: size, flex: `0 0 ${size}px` }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-muted)" strokeWidth="9" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--primary)"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${c - dash}`}
        />
      </svg>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 0
        }}
      >
        <div className="sys-num" style={{ fontSize: 25, fontWeight: 700, letterSpacing: '-1px', color: 'var(--text)' }}>
          {value === null || !Number.isFinite(value) ? '—' : `${value.toFixed(1)}%`}
        </div>
        {label ? <div style={{ fontSize: 9.5, color: 'var(--text-subtle)' }}>{label}</div> : null}
      </div>
    </div>
  )
}

/** بلوك تسمية + قيمة، زي حقول أمر الإنتاج. */
export function FieldBlock({
  label,
  value,
  active
}: {
  label: ReactNode
  value: ReactNode
  active?: boolean
}) {
  return (
    <div className="sys-field" data-active={active ? 'true' : 'false'}>
      <div className="sys-field-label">{label}</div>
      <div className="sys-field-value">{value}</div>
    </div>
  )
}

/** إطار بوابة الموافقة: عنوان صغير + محتوى. */
export function GateCard({ eyebrow, icon, children }: { eyebrow: ReactNode; icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="sys-gate">
      <div className="sys-gate-eyebrow">
        {icon}
        {eyebrow}
      </div>
      {children}
    </div>
  )
}
