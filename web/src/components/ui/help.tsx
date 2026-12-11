import { Popover } from '@base-ui/react/popover'
import { Info } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from './cn'

/**
 * A small (i) button. The long explanation opens in a floating glass card on click, hover and keyboard focus, and
 * never sits in the main view. `label` is the button's name and the card's title ("About the disk cache").
 * Escape or a tap outside closes it. The hit area is 44 px; the drawn icon is 20 px.
 */
export function Help({
  label,
  children,
  side = 'bottom',
  className,
}: {
  label: string
  children: ReactNode
  side?: 'top' | 'bottom' | 'left' | 'right'
  className?: string
}) {
  return (
    <Popover.Root>
      <Popover.Trigger
        openOnHover
        delay={250}
        closeDelay={150}
        aria-label={label}
        className={cn(
          'inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-icon border-0 bg-transparent p-0 align-middle text-text-muted -my-3 transition-colors hover:text-text',
          className,
        )}
      >
        <Info className="size-5" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side={side} sideOffset={8} collisionPadding={12} className="z-[var(--z-popover)]">
          <Popover.Popup className="v-menu v-float max-w-80 gap-2 p-4 text-small leading-relaxed font-normal text-text-muted">
            <Popover.Title className="t-label text-text">{label}</Popover.Title>
            <div className="flex flex-col gap-2">{children}</div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
