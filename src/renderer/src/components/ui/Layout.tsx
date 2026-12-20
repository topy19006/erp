import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { Icon } from './Icon'

export function Card({
  className = '',
  padding = true,
  children
}: {
  className?: string
  padding?: boolean
  children: ReactNode
}) {
  return (
    <div
      className={`sys-card ${
        padding ? 'p-[var(--card-p)]' : ''
      } ${className}`}
    >
      {children}
    </div>
  )
}

export function Section({
  title,
  description,
  hint,
  icon,
  actions,
  children,
  className = '',
  bodyClassName = ''
}: {
  title: string
  description?: string
  /** سطر المساعدة تحت العنوان (نفس description، اسم أوضح للاستخدام الجديد). */
  hint?: ReactNode
  /** أيقونة القسم — بتترسم في مربع زمردي فاتح قبل العنوان. */
  icon?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
}) {
  const sub = hint ?? description
  return (
    <section className={`sys-card overflow-hidden ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-space-sm px-[var(--card-p)] pb-3 pt-[var(--card-p)]">
        <div className="sys-section-head">
          {icon ? <span className="sys-section-icon">{icon}</span> : null}
          <div className="sys-section-titles">
            <h2 className="sys-section-title">{title}</h2>
            {sub ? <p className="sys-section-hint">{sub}</p> : null}
          </div>
        </div>
        {actions && <div className="sys-section-actions">{actions}</div>}
      </div>
      <div className={`px-[var(--card-p)] pb-[var(--card-p)] ${bodyClassName}`}>{children}</div>
    </section>
  )
}

export const Panel = Section

/**
 * شريط أدوات جوه الكارت: بحث وفلاتر على اليمين وأزرار على الشمال.
 * نفس المسافات والارتفاعات في كل الشاشات.
 */
export function Toolbar({
  start,
  end,
  children,
  className = ''
}: {
  start?: ReactNode
  end?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <div className={`sys-toolbar ${className}`}>
      <div className="sys-toolbar-group">{start ?? children}</div>
      {end && <div className="sys-toolbar-group justify-end">{end}</div>}
    </div>
  )
}

export interface StepItem {
  id: string
  label: string
  description?: string
}

export function Stepper({
  steps,
  currentStep,
  onStepClick
}: {
  steps: StepItem[]
  currentStep: number
  onStepClick?: (index: number) => void
}) {
  return (
    <ol className="flex flex-wrap items-center gap-space-md">
      {steps.map((step, index) => {
        const done = index < currentStep
        const active = index === currentStep
        return (
          <li key={step.id} className="flex items-center gap-space-sm">
            <button
              type="button"
              disabled={!onStepClick}
              onClick={() => onStepClick?.(index)}
              className={`flex items-center gap-space-sm text-right rounded-lg p-1 transition-colors ${
                onStepClick ? 'hover:bg-surface-subtle cursor-pointer' : 'cursor-default'
              }`}
            >
              <span
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold tabular-nums shrink-0 transition-colors ${
                  done
                    ? 'bg-success text-on-success'
                    : active
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-subtle text-text-subtle border border-border-strong'
                }`}
              >
                {done ? <Icon icon={Check} size={14} /> : index + 1}
              </span>
              <span className="flex flex-col">
                <span
                  className={`text-xs font-semibold ${
                    active ? 'text-primary' : done ? 'text-text' : 'text-text-subtle'
                  }`}
                >
                  {step.label}
                </span>
                {step.description && (
                  <span className="text-xs text-text-subtle">{step.description}</span>
                )}
              </span>
            </button>
            {index < steps.length - 1 && (
              <span className="hidden sm:block w-8 h-px bg-border-strong" aria-hidden="true" />
            )}
          </li>
        )
      })}
    </ol>
  )
}
