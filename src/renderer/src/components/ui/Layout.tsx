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
      className={`bg-surface rounded-2xl border border-border shadow-sm ${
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
  actions,
  children,
  className = ''
}: {
  title: string
  description?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`bg-surface rounded-2xl border border-border shadow-sm overflow-hidden ${className}`}>
      <div className="px-[var(--card-p)] py-space-md border-b border-border flex flex-wrap items-center justify-between gap-space-sm">
        <div>
          <h2 className="text-md font-semibold text-text">{title}</h2>
          {description && <p className="text-xs text-text-subtle mt-0.5">{description}</p>}
        </div>
        {actions && <div className="flex items-center gap-space-xs">{actions}</div>}
      </div>
      <div className="p-[var(--card-p)]">{children}</div>
    </section>
  )
}

export const Panel = Section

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
