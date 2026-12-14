import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Inbox, Loader2, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react'
import { Button } from './Button'
import { Icon } from './Icon'

export function Spinner({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <Loader2
      size={size}
      strokeWidth={2}
      aria-hidden="true"
      className={`animate-spin text-current ${className}`}
    />
  )
}

export type BadgeTone = 'info' | 'success' | 'warning' | 'danger' | 'neutral'

const TONE_CLASSES: Record<BadgeTone, string> = {
  info: 'bg-info-container text-on-info-container',
  success: 'bg-success-container text-on-success-container',
  warning: 'bg-warning-container text-on-warning-container',
  danger: 'bg-danger-container text-on-danger-container',
  neutral: 'bg-surface-subtle text-text-muted border border-border'
}

export function Badge({
  tone = 'neutral',
  className = '',
  children
}: {
  tone?: BadgeTone
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  )
}

export const StatusBadge = Badge

export interface KpiTrend {
  value: string
  direction: 'up' | 'down' | 'neutral'
  label?: string
}

export function KpiCard({
  subtitle,
  title,
  value,
  unit,
  accentClass = 'text-text',
  icon,
  trend
}: {
  subtitle: string
  title: string
  value: string | number
  unit?: string
  accentClass?: string
  icon?: ReactNode
  trend?: KpiTrend
}) {
  return (
    <div className="bg-surface rounded-2xl p-[var(--card-p)] border border-border shadow-sm flex flex-col gap-1.5 transition-all duration-fast ease-spring hover:shadow-md hover:border-border-strong">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-text-subtle truncate">{subtitle}</span>
        {icon && (
          <span className="w-8 h-8 rounded-xl bg-primary-container text-primary flex items-center justify-center shrink-0">
            {icon}
          </span>
        )}
      </div>
      <h3 className="text-sm font-semibold text-text-muted">{title}</h3>
      <div className="mt-0.5 flex items-baseline justify-between gap-2 tabular-nums">
        <div className="flex items-baseline gap-1.5">
          <span className={`text-xl font-bold tracking-tight ${accentClass}`}>{value}</span>
          {unit && <span className="text-xs font-semibold text-text-muted">{unit}</span>}
        </div>
        {trend && (
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${
              trend.direction === 'up'
                ? 'bg-success-container text-on-success-container'
                : trend.direction === 'down'
                  ? 'bg-danger-container text-on-danger-container'
                  : 'bg-surface-subtle text-text-subtle'
            }`}
          >
            {trend.direction === 'up' && <Icon icon={TrendingUp} size={12} />}
            {trend.direction === 'down' && <Icon icon={TrendingDown} size={12} />}
            <span>{trend.value}</span>
            {trend.label && <span className="opacity-75 font-normal">{trend.label}</span>}
          </span>
        )}
      </div>
    </div>
  )
}

export function EmptyState({
  title,
  description,
  icon,
  action
}: {
  title: string
  description?: string
  icon?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="p-space-xl text-center bg-surface rounded-2xl border border-dashed border-border-strong shadow-sm flex flex-col items-center gap-2">
      <div className="w-10 h-10 rounded-full bg-surface-subtle text-text-subtle flex items-center justify-center">
        {icon ?? <Icon icon={Inbox} size={20} />}
      </div>
      <div className="text-md font-semibold text-text">{title}</div>
      {description && <p className="text-xs text-text-subtle max-w-md">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function ErrorState({
  title,
  description,
  onRetry,
  retryLabel
}: {
  title?: string
  description?: string
  onRetry?: () => void
  retryLabel?: string
}) {
  const { t } = useTranslation()
  const resolvedTitle = title ?? t('common.loadErrorTitle')
  const resolvedRetryLabel = retryLabel ?? t('common.retry')
  return (
    <div
      role="alert"
      className="p-space-xl text-center bg-danger-container/60 rounded-2xl border border-danger/30 shadow-sm flex flex-col items-center gap-2"
    >
      <div className="w-10 h-10 rounded-full bg-danger-container text-danger flex items-center justify-center">
        <Icon icon={AlertTriangle} size={20} />
      </div>
      <div className="text-md font-semibold text-danger">{resolvedTitle}</div>
      {description && <p className="text-xs text-on-danger-container max-w-md">{description}</p>}
      {onRetry && (
        <Button variant="outline" size="sm" type="button" onClick={onRetry} className="mt-2">
          <Icon icon={RefreshCw} size={14} />
          <span>{resolvedRetryLabel}</span>
        </Button>
      )}
    </div>
  )
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-lg bg-surface-muted ${className}`} />
}

export function PageSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-space-lg">
      <div className="bg-surface rounded-2xl border border-border p-[var(--card-p)] flex items-center justify-between">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-3.5 w-72" />
        </div>
        <Skeleton className="h-9 w-28" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-space-md">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="bg-surface rounded-2xl border border-border p-[var(--card-p)] flex flex-col gap-2"
          >
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-7 w-24 mt-1" />
          </div>
        ))}
      </div>
      <div className="bg-surface rounded-2xl border border-border p-[var(--card-p)] flex flex-col gap-3">
        {Array.from({ length: rows }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    </div>
  )
}
