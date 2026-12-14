import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Spinner } from './Feedback'

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline'
type ButtonSize = 'sm' | 'md' | 'lg' | 'default' | 'icon'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  iconOnly?: boolean
  children: ReactNode
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-on-primary hover:bg-primary-hover active:bg-primary-active border border-transparent shadow-xs',
  secondary:
    'bg-surface-subtle text-text hover:bg-surface-muted border border-border-strong',
  danger: 'bg-danger text-on-danger hover:opacity-90 border border-transparent shadow-xs',
  ghost:
    'bg-transparent text-text-muted hover:bg-surface-subtle hover:text-text border border-transparent',
  outline:
    'bg-surface text-text hover:bg-surface-subtle border border-border-strong'
}

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-7 px-space-sm text-xs',
  md: 'h-[var(--control-h)] px-space-md text-xs',
  default: 'h-[var(--control-h)] px-space-md text-xs',
  lg: 'h-10 px-space-lg text-sm',
  icon: 'h-[var(--control-h)] w-[var(--control-h)] p-0'
}

const ICON_ONLY_SIZE: Record<ButtonSize, string> = {
  sm: 'h-7 w-7 p-0',
  md: 'h-[var(--control-h)] w-[var(--control-h)] p-0',
  default: 'h-[var(--control-h)] w-[var(--control-h)] p-0',
  lg: 'h-10 w-10 p-0',
  icon: 'h-[var(--control-h)] w-[var(--control-h)] p-0'
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  iconOnly = false,
  disabled,
  className = '',
  children,
  ...props
}: ButtonProps) {
  const sizeCls = iconOnly ? ICON_ONLY_SIZE[size] : SIZE_CLASSES[size]

  return (
    <button
      {...props}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`rounded-full font-semibold transition-all duration-fast ease-spring active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${sizeCls} ${VARIANT_CLASSES[variant]} ${className}`}
    >
      {loading && <Spinner size={size === 'sm' ? 13 : 15} />}
      {children}
    </button>
  )
}
