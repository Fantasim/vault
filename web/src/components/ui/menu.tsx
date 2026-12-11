import { Menu as BaseMenu } from '@base-ui/react/menu'
import type { ReactElement, ReactNode } from 'react'
import { cn } from './cn'

export type MenuEntry =
  | {
      type?: 'item'
      label: string
      icon?: ReactNode
      onSelect: () => void
      tone?: 'danger'
      disabled?: boolean
    }
  | { type: 'separator' }

/** Dropdown menu opened by `trigger` (a button element). Arrow keys, Home/End, type-ahead and Escape come from Base UI. */
export function Menu({
  trigger,
  items,
  align = 'end',
  label,
}: {
  trigger: ReactElement
  items: MenuEntry[]
  align?: 'start' | 'center' | 'end'
  /** Accessible name of the menu itself */
  label?: string
}) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner align={align} sideOffset={6} className="z-50">
          <BaseMenu.Popup
            aria-label={label}
            className="vault-menu min-w-52 rounded-control border border-border-strong bg-raise p-1.5 shadow-float outline-none"
          >
            {items.map((it, i) =>
              it.type === 'separator' ? (
                <BaseMenu.Separator key={`sep-${i}`} className="my-1.5 h-px bg-border" />
              ) : (
                <BaseMenu.Item
                  key={it.label}
                  disabled={it.disabled}
                  onClick={it.onSelect}
                  className={cn(
                    'flex min-h-11 cursor-default items-center gap-3 rounded-sm px-3 text-[0.9375rem] outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-white/10',
                    it.tone === 'danger' ? 'text-danger' : 'text-text',
                  )}
                >
                  {it.icon ? <span aria-hidden="true" className="flex size-5 items-center justify-center">{it.icon}</span> : null}
                  {it.label}
                </BaseMenu.Item>
              ),
            )}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  )
}
