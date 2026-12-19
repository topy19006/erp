import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Spinner } from './Feedback'

type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger' | 'outline' | 'onHero'
type ButtonSize = 'sm' | 'md' | 'lg' | 'default' | 'icon'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  iconOnly?: boolean
  children: ReactNode
}

/**
 * «النظام» buttons.
 * primary  — solid dark pill in the light theme, solid white pill in the dark theme.
 * accent   — emerald pill, for a single emphasis action inside a card.
 * onHero   — solid light pill used inside the dark hero card.
 */
const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--btn-solid-bg)] text-[var(--btn-solid-fg)] hover:bg-[var(--btn-solid-hover)] border border-transparent shadow-xs',
  accent:
    'bg-primary text-on-primary hover:bg-primary-hover active:bg-primary-active border border-transparent shadow-xs',
  secondary:
    'bg-surface text-text hover:bg-surface-subtle border border-border',
  danger:
    'bg-transparent text-danger hover:bg-danger-container border border-transparent',
  ghost:
    'bg-transparent text-text-muted hover:bg-surface-subtle hover:text-text border border-transparent',
  outline: 'bg-surface text-text hover:bg-surface-subtle border border-border-strong',
  onHero: 'bg-surface text-[#0a0b0f] hover:bg-white/90 border border-transparent shadow-xs'
}

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-7 px-2.5 text-xs',
  md: 'h-[var(--control-h)] px-3.5 text-[13px]',
  default: 'h-[var(--control-h)] px-3.5 text-[13px]',
  lg: 'h-10 px-4 text-sm',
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

/** Small keyboard hint chip that sits inside a primary action (⌘K / N). */
export function ShortcutChip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-md bg-white/15 text-[11px] font-semibold leading-none text-current">
      {children}
    </span>
  )
}
