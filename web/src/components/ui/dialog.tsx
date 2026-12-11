import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { IconButton } from './button'
import { cn } from './cn'

export interface DialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: ReactNode
  children?: ReactNode
  /** Buttons row; right-aligned on a computer, stacked full width on a phone */
  actions?: ReactNode
  /** "dialog" is centred on computers and a bottom sheet on phones; "sheet" is a bottom sheet everywhere */
  variant?: 'dialog' | 'sheet'
  size?: 'md' | 'lg' | 'xl'
  /** Keep it open on outside click (forms with typed text) */
  persistent?: boolean
  className?: string
}

const WIDTH = { md: 'sm:max-w-md', lg: 'sm:max-w-2xl', xl: 'sm:max-w-5xl' } as const

/**
 * Modal with a focus trap, Escape to close and a title read out by screen readers.
 * On phones it slides up as a bottom sheet (docs/mockup M-Files, M-Cases).
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  actions,
  variant = 'dialog',
  size = 'md',
  persistent,
  className,
}: DialogProps) {
  const sheet = variant === 'sheet'
  return (
    <BaseDialog.Root open={open} onOpenChange={(o) => onOpenChange(o)} disablePointerDismissal={persistent}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="vault-backdrop fixed inset-0 z-50" />
        <BaseDialog.Viewport
          className={cn('fixed inset-0 z-50 flex items-end justify-center', !sheet && 'sm:items-center sm:p-4')}
        >
          <BaseDialog.Popup
            className={cn(
              'vault-popup flex max-h-[92dvh] w-full flex-col gap-5 overflow-y-auto border border-border-strong bg-raise p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-float sm:p-7',
              sheet ? 'rounded-t-dialog' : cn('rounded-t-dialog sm:rounded-dialog', WIDTH[size]),
              className,
            )}
          >
            {sheet ? <span aria-hidden="true" className="mx-auto -mt-1 h-1.5 w-10 rounded-full bg-border-strong" /> : null}
            <div className="flex flex-col gap-2">
              <div className="flex items-start justify-between gap-3">
                <BaseDialog.Title className="text-[1.375rem] leading-snug font-bold">{title}</BaseDialog.Title>
                <BaseDialog.Close render={<IconButton aria-label="Close" className="-mr-2 -mt-2" />}>
                  <X className="size-5" aria-hidden="true" />
                </BaseDialog.Close>
              </div>
              {description ? (
                <BaseDialog.Description className="text-text-2">{description}</BaseDialog.Description>
              ) : null}
            </div>
            {children}
            {actions ? (
              <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end [&>*]:w-full sm:[&>*]:w-auto">
                {actions}
              </div>
            ) : null}
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

/** Bottom sheet on every screen size. */
export function Sheet(props: Omit<DialogProps, 'variant'>) {
  return <Dialog {...props} variant="sheet" />
}
