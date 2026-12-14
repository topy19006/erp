import * as Dialog from '@radix-ui/react-dialog'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { Button } from './Button'
import { Icon } from './Icon'

/**
 * Guard hook for modals/drawers with unsaved form state.
 * Returns a wrapped `onOpenChange` handler and confirmation state.
 */
export function useUnsavedChangesGuard(
  isDirty: boolean,
  onOpenChange: (open: boolean) => void
) {
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false)

  function guardedOnOpenChange(nextOpen: boolean) {
    if (!nextOpen && isDirty) {
      setConfirmDiscardOpen(true)
      return
    }
    onOpenChange(nextOpen)
  }

  function confirmDiscard() {
    setConfirmDiscardOpen(false)
    onOpenChange(false)
  }

  return {
    guardedOnOpenChange,
    confirmDiscardOpen,
    setConfirmDiscardOpen,
    confirmDiscard
  }
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  wide = false
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  wide?: boolean
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-glass-backdrop backdrop-blur-md z-modal" />
        <Dialog.Content
          dir="rtl"
          aria-describedby={description ? undefined : undefined}
          className={`fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-2rem)] ${
            wide ? 'max-w-4xl' : 'max-w-lg'
          } max-h-[calc(100vh-3rem)] overflow-y-auto bg-surface-raised rounded-2xl shadow-lg border border-border p-space-xl z-modal animate-modal-enter`}
        >
          <div className="flex items-start justify-between gap-space-md mb-space-md">
            <div>
              <Dialog.Title className="text-lg font-bold text-text">{title}</Dialog.Title>
              {description && (
                <Dialog.Description className="text-xs text-text-subtle mt-0.5">
                  {description}
                </Dialog.Description>
              )}
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-text-subtle hover:text-text hover:bg-surface-subtle transition-colors duration-fast shrink-0"
              >
                <Icon icon={X} size={16} />
              </button>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  side = 'left',
  children
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  side?: 'left' | 'right'
  children: ReactNode
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-glass-backdrop backdrop-blur-md z-modal" />
        <Dialog.Content
          dir="rtl"
          aria-describedby={description ? undefined : undefined}
          className={`fixed top-2 bottom-2 ${
            side === 'left'
              ? 'left-2 border animate-sheet-left'
              : 'right-2 border animate-sheet-right'
          } w-[calc(100%-1rem)] max-w-md bg-surface-raised rounded-2xl border-border shadow-lg p-space-xl z-modal flex flex-col overflow-y-auto`}
        >
          <div className="flex items-start justify-between gap-space-md mb-space-md pb-space-md border-b border-border">
            <div>
              <Dialog.Title className="text-lg font-bold text-text">{title}</Dialog.Title>
              {description && (
                <Dialog.Description className="text-xs text-text-subtle mt-0.5">
                  {description}
                </Dialog.Description>
              )}
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-text-subtle hover:text-text hover:bg-surface-subtle transition-colors duration-fast shrink-0"
              >
                <Icon icon={X} size={16} />
              </button>
            </Dialog.Close>
          </div>
          <div className="flex-1">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  message,
  onConfirm,
  danger = false
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  message: string
  onConfirm: () => void
  danger?: boolean
}) {
  const { t } = useTranslation()
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={title}>
      <p className="text-sm text-text-muted mb-space-lg">{message}</p>
      <div className="flex items-center justify-end gap-space-sm">
        <Button variant="ghost" type="button" onClick={() => onOpenChange(false)}>
          {t('common.cancel')}
        </Button>
        <Button
          variant={danger ? 'danger' : 'primary'}
          type="button"
          onClick={() => {
            onConfirm()
            onOpenChange(false)
          }}
        >
          {t('common.confirm')}
        </Button>
      </div>
    </Modal>
  )
}
