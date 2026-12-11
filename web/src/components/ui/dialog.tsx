import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { X } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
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
  /** A square chip with an icon above the title (the questions of the adding panel) */
  icon?: ReactNode
  /** The Vault mark (or another picture) beside the title; the title is then 22 px and may take two lines */
  mark?: ReactNode
  /** false: no close button in the corner; Escape still closes it, as Cancel */
  closeButton?: boolean
  /** Start with the focus on the first button of the actions row instead of the first control of the body */
  focusActions?: boolean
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
  icon,
  mark,
  closeButton = true,
  focusActions,
  className,
}: DialogProps) {
  const sheet = variant === 'sheet'
  const buttons = useRef<HTMLDivElement>(null)
  return (
    <BaseDialog.Root open={open} onOpenChange={(o) => onOpenChange(o)} disablePointerDismissal={persistent}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="v-scrim fixed inset-0 z-[var(--z-overlay)]" />
        <BaseDialog.Viewport className={cn('fixed inset-0 z-[var(--z-overlay)] flex items-end justify-center', !sheet && 'sm:items-center sm:p-4')}>
          <BaseDialog.Popup
            className={cn('v-dialog v-float', SIZE[size], sheet && 'v-dialog--sheet', fixed && 'v-dialog--fixed', className)}
            initialFocus={focusActions ? () => buttons.current?.querySelector('button') ?? true : undefined}
          >
            <span aria-hidden="true" className={cn('v-grab', !sheet && 'sm:hidden')} />
            {icon ? (
              <span aria-hidden="true" className="v-chip">
                {icon}
              </span>
            ) : null}
            <div className={cn('v-dialog-head', mark && 'v-dialog-head--mark')}>
              {mark}
              <BaseDialog.Title title={title}>{title}</BaseDialog.Title>
            </div>
            {description ? <BaseDialog.Description>{description}</BaseDialog.Description> : null}
            {children ? <div className="v-dialog-body v-scroll">{children}</div> : null}
            {actions ? (
              <div ref={buttons} className="v-actions">
                {actions}
              </div>
            ) : null}
            {closeButton ? (
              <BaseDialog.Close render={<IconButton variant="quiet" aria-label="Close" className="v-dialog-close size-10" />}>
                <X className="size-5" aria-hidden="true" />
              </BaseDialog.Close>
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
