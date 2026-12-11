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
  /** Buttons row, pinned at the bottom; right-aligned on a computer, stacked full width on a phone. Quiet "Cancel" first, the one primary last. */
  actions?: ReactNode
  /** "dialog" is a floating glass card on computers and a bottom sheet on phones; "sheet" is a bottom sheet everywhere */
  variant?: 'dialog' | 'sheet'
  size?: 'md' | 'lg' | 'xl'
  /** Same height for every dialog of a screen: title on top, the body scrolls if long, the actions stay in the same place */
  fixed?: boolean
  /** Keep it open on outside click (forms with typed text) */
  persistent?: boolean
  className?: string
}

const SIZE = { md: '', lg: 'v-dialog--lg', xl: 'v-dialog--xl' } as const

/**
 * Modal with a focus trap, Escape to close and a title read out by screen readers: floating glass (radius 30,
 * title 30 px). On a phone it slides up as a bottom sheet with a grab handle. The body scrolls and fades at its edges
 * when it is longer than the screen. `fixed` gives the 460 px height of the boards, so dialogs of one screen match.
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
  fixed,
  persistent,
  className,
}: DialogProps) {
  const sheet = variant === 'sheet'
  return (
    <BaseDialog.Root open={open} onOpenChange={(o) => onOpenChange(o)} disablePointerDismissal={persistent}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="v-scrim fixed inset-0 z-50" />
        <BaseDialog.Viewport className={cn('fixed inset-0 z-50 flex items-end justify-center', !sheet && 'sm:items-center sm:p-4')}>
          <BaseDialog.Popup
            className={cn('v-dialog v-float', SIZE[size], sheet && 'v-dialog--sheet', fixed && 'v-dialog--fixed', className)}
          >
            <span aria-hidden="true" className={cn('v-grab', !sheet && 'sm:hidden')} />
            <div className="v-dialog-head">
              <BaseDialog.Title>{title}</BaseDialog.Title>
            </div>
            {description ? <BaseDialog.Description>{description}</BaseDialog.Description> : null}
            {children ? <div className="v-dialog-body v-scroll">{children}</div> : null}
            {actions ? <div className="v-actions">{actions}</div> : null}
            <BaseDialog.Close render={<IconButton variant="quiet" aria-label="Close" className="v-dialog-close size-10" />}>
              <X className="size-5" aria-hidden="true" />
            </BaseDialog.Close>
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
