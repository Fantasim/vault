import { Popover } from '@base-ui/react/popover'
import { Info } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from './cn'

/**
 * A small (i) button. The long explanation opens in a popover on click, hover and keyboard focus, and never sits
 * in the main view. `label` is the button's name and the popover's title ("About the disk cache").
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
          'inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 align-middle text-muted -my-3 hover:text-text',
          className,
        )}
      >
        <Info className="size-5" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side={side} sideOffset={4} collisionPadding={12} className="z-[60]">
          <Popover.Popup className="vault-menu flex max-w-80 flex-col gap-2 rounded-control border border-border-strong bg-raise p-4 text-small leading-relaxed text-text-2 shadow-float outline-none">
            <Popover.Title className="text-small font-bold text-text">{label}</Popover.Title>
            <div className="flex flex-col gap-2">{children}</div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
