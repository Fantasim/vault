import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip'
import type { ReactElement } from 'react'

export function TooltipProvider({ children }: { children: ReactElement | ReactElement[] }) {
  // Same feel as Commu: a short pause the first time, then instant while moving along a row of icons.
  return (
    <BaseTooltip.Provider delay={380} timeout={450}>
      {children}
    </BaseTooltip.Provider>
  )
}

/**
 * The name of an action, in Commu's look: a light bubble with dark text and a small arrow.
 * Shown on hover and on keyboard focus. It is only for sight: the trigger keeps its own aria-label.
 */
export function Tip({
  label,
  children,
  side = 'bottom',
  disabled,
}: {
  label: string
  children: ReactElement
  side?: 'top' | 'bottom' | 'left' | 'right'
  disabled?: boolean
}) {
  return (
    <BaseTooltip.Root
      disabled={disabled}
      // A name bubble must never swallow Escape: it closes the bubble and the dialog or menu around it at once.
      onOpenChange={(_open, details) => {
        if (details.reason === 'escape-key') details.allowPropagation()
      }}
    >
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={8} collisionPadding={8} className="z-[10000]">
          <BaseTooltip.Popup
            aria-hidden="true"
            className="vault-tip pointer-events-none max-w-[min(16rem,calc(100vw-1rem))] rounded-[10px] bg-text px-2.5 py-1.5 text-[0.8125rem] leading-tight font-semibold text-ink shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
          >
            <BaseTooltip.Arrow className="vault-tip-arrow" />
            {label}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  )
}
