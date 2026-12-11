import { Link } from '@tanstack/react-router'
import { cn } from '@/components/ui/cn'
import { TABS, tabFor, useHasContent, useSection } from './nav'

/** Phone navigation: Files, Photos, Music, More (docs/mockup M-Files). */
export function TabBar() {
  const active = tabFor(useSection())
  const shown = useHasContent()
  const tabs = TABS.filter((t) => shown(t.section))
  return (
    <nav
      aria-label="Main"
      style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      className="pb-safe fixed inset-x-0 bottom-0 z-30 grid h-20 border-t border-border bg-surface px-2 pt-2 md:hidden"
    >
      {tabs.map((t) => {
        const on = t.section === active
        const Icon = t.icon
        return (
          <Link
            key={t.section}
            to={t.to}
            aria-current={on ? 'page' : undefined}
            className={cn(
              'flex flex-col items-center gap-0.5 pt-1 text-caption no-underline',
              on ? 'font-semibold text-mint hover:text-mint' : 'text-text-2 hover:text-text',
            )}
          >
            <Icon className="size-6" aria-hidden="true" />
            {t.label}
          </Link>
        )
      })}
    </nav>
  )
}
