import type { ReactNode } from 'react'

/** Small tinted icon chip that sits in the corner of a card or list row. */
export function IconChip({
  children,
  tone = 'neutral',
  size = 28
}: {
  children: ReactNode
  tone?: 'neutral' | 'primary' | 'warning' | 'danger'
  size?: number
}) {
  const tones: Record<string, string> = {
    neutral: 'bg-surface-muted text-text-muted',
    primary: 'bg-primary-container text-primary',
    warning: 'bg-warning-container text-warning',
    danger: 'bg-danger-container text-danger'
  }
  return (
    <span
      className={`inline-flex items-center justify-center rounded-full shrink-0 ${tones[tone]}`}
      style={{ width: size, height: size }}
    >
      {children}
    </span>
  )
}

/** Stat card: label + optional icon chip, big tabular number, caption. */
export function StatCard({
  label,
  value,
  unit,
  caption,
  icon,
  tone = 'neutral',
  className = ''
}: {
  label: string
  value: ReactNode
  unit?: string
  caption?: ReactNode
  icon?: ReactNode
  tone?: 'neutral' | 'primary' | 'warning' | 'danger'
  className?: string
}) {
  return (
    <div
      className={`sys-card flex flex-col gap-1.5 px-[18px] py-[15px] ${className}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {icon && (
          <IconChip tone={tone} size={24}>
            {icon}
          </IconChip>
        )}
        <span className="text-[12px] font-medium text-text-muted truncate">{label}</span>
      </div>
      <div className="flex items-baseline gap-1 min-w-0">
        <span className="text-[26px] leading-[1.15] font-bold tracking-[-0.6px] text-text tabular-nums truncate">
          {value}
        </span>
        {unit && <span className="text-[12px] text-text-subtle shrink-0">{unit}</span>}
      </div>
      {caption && <div className="text-[11.5px] text-text-subtle truncate">{caption}</div>}
    </div>
  )
}

/** The single gradient surface in the system. */
export function HeroCard({
  label,
  value,
  unit,
  delta,
  deltaLabel,
  children,
  footer,
  className = ''
}: {
  label: string
  value: ReactNode
  unit?: string
  delta?: string
  deltaLabel?: string
  children?: ReactNode
  footer?: ReactNode
  className?: string
}) {
  return (
    <div className={`sys-hero flex flex-col gap-2 px-[22px] py-[18px] ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="sys-hero-label text-[12.5px] font-medium">{label}</span>
        {children}
      </div>
      <div className="flex items-center gap-1.5 flex-wrap flex-1">
        <span className="text-[40px] leading-[1.05] font-bold tracking-[-1.2px] tabular-nums">
          {value}
        </span>
        {unit && <span className="text-[13px] font-medium opacity-75 pb-1">{unit}</span>}
      </div>
      {(delta || deltaLabel) && (
        <div className="flex items-center gap-2 text-[11.5px]">
          {delta && (
            <span className="inline-flex items-center gap-1 px-2 h-[22px] rounded-full bg-white/14 font-semibold">
              {/* dir=ltr عشان +47% ما تطلعش 47%+ بسبب اتجاه الصفحة */}
              <span dir="ltr">{delta}</span>
            </span>
          )}
          {deltaLabel && <span className="sys-hero-label">{deltaLabel}</span>}
        </div>
      )}
      {footer && <div className="sys-hero-divider pt-2.5 mt-auto">{footer}</div>}
    </div>
  )
}

/** Status as a 6px dot plus text — never a large colored badge. */
export function StatusDot({
  tone = 'neutral',
  children,
  className = ''
}: {
  tone?: 'success' | 'warning' | 'danger' | 'neutral' | 'primary'
  children: ReactNode
  className?: string
}) {
  const tones: Record<string, string> = {
    success: 'bg-success',
    primary: 'bg-primary',
    warning: 'bg-warning',
    danger: 'bg-danger',
    neutral: 'bg-text-subtle'
  }
  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] ${className}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tones[tone]}`} />
      <span>{children}</span>
    </span>
  )
}

/** Thin progress bar used in table rows and alert lists. */
export function ProgressBar({
  value,
  tone = 'primary',
  width = 64
}: {
  value: number
  tone?: 'primary' | 'warning' | 'danger' | 'neutral'
  width?: number
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0))
  const tones: Record<string, string> = {
    primary: 'bg-primary',
    warning: 'bg-warning',
    danger: 'bg-danger',
    neutral: 'bg-text-subtle'
  }
  return (
    <span
      className="inline-block h-1 rounded-full bg-surface-muted overflow-hidden align-middle"
      style={{ width }}
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span
        className={`block h-full rounded-full ${tones[tone]}`}
        style={{ width: `${clamped}%` }}
      />
    </span>
  )
}

/** Segmented control (payment terms, period pickers). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  size = 'md'
}: {
  value: T
  onChange: (value: T) => void
  options: { value: T; label: string }[]
  size?: 'sm' | 'md'
}) {
  return (
    <div className="inline-flex items-center gap-0.5 p-1 rounded-full bg-surface-muted/60 border border-border">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          className={`rounded-full font-medium transition-all duration-fast ease-spring ${
            size === 'sm' ? 'h-7 px-2.5 text-[12px]' : 'h-8 px-3 text-[13px]'
          } ${
            value === opt.value
              ? 'bg-surface text-text border border-border shadow-xs'
              : 'text-text-muted hover:text-text border border-transparent'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

/** Initial-letter avatar used in the payroll and customer tables. */
export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  const initial = (name || '?').trim().charAt(0)
  return (
    <span
      className="inline-flex items-center justify-center rounded-full bg-surface-muted text-text-muted text-[12px] font-semibold shrink-0"
      style={{ width: size, height: size }}
    >
      {initial}
    </span>
  )
}

/** Count chip that sits in a card header (e.g. "3 أصناف"). */
export function CountChip({
  children,
  tone = 'primary'
}: {
  children: ReactNode
  tone?: 'primary' | 'warning' | 'danger' | 'neutral'
}) {
  const tones: Record<string, string> = {
    primary: 'bg-primary-container text-primary',
    warning: 'bg-warning-container text-warning',
    danger: 'bg-danger-container text-danger',
    neutral: 'bg-surface-muted text-text-muted'
  }
  return (
    <span
      className={`inline-flex items-center gap-1 h-6 px-2 rounded-full text-[12px] font-semibold ${tones[tone]}`}
    >
      {children}
    </span>
  )
}

/** Section title row inside a card. */
export function CardTitle({
  children,
  aside
}: {
  children: ReactNode
  aside?: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-[16px] font-semibold text-text">{children}</h2>
      {aside}
    </div>
  )
}
