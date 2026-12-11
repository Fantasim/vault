import { Menu as BaseMenu } from '@base-ui/react/menu'
import { useContext, type ReactElement, type ReactNode } from 'react'
import { cn } from './cn'
import { PortalContainer } from './tooltip'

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

/**
 * Dropdown menu opened by `trigger` (a button element): floating glass, 48 px items, the danger item in red. Arrow keys,
 * Home/End, type-ahead and Escape come from Base UI.
 */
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
  const container = useContext(PortalContainer)
  const icons = items.some((it) => it.type !== 'separator' && it.icon)
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal container={container ?? undefined}>
        <BaseMenu.Positioner align={align} sideOffset={8} className="z-[var(--z-overlay)]">
          <BaseMenu.Popup aria-label={label} className="v-menu v-float">
            {items.map((it, i) =>
              it.type === 'separator' ? (
                <BaseMenu.Separator key={`sep-${i}`} className="v-menu-sep" />
              ) : (
                <BaseMenu.Item
                  key={it.label}
                  disabled={it.disabled}
                  onClick={it.onSelect}
                  className={cn('v-menu-item', it.tone === 'danger' && 'v-menu-danger')}
                >
                  {icons ? (
                    <span aria-hidden="true" className="flex size-6 items-center justify-center">
                      {it.icon}
                    </span>
                  ) : null}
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
