import { Link } from '@tanstack/react-router'
import { Avatar } from '@/components/ui'
import { SpaceUsage } from '@/components/space-usage'
import { cn } from '@/components/ui/cn'
import { Logo } from '@/components/logo'
import { formatBytes } from '@/components/format'
import { useCounts } from '@/lib/state'
import type { Me } from '@/lib/api'
import { SIDEBAR, useHasContent, useSection } from './nav'

/** Desktop navigation (280 px): sections, the member's space, and who is signed in. */
export function Sidebar({ me }: { me: Me }) {
  const section = useSection()
  const shown = useHasContent()
  const bin = useCounts((s) => s.bin)
  const quota = me.quota
  return (
    <nav
      aria-label="Main"
      className="hidden w-70 shrink-0 flex-col gap-1.5 overflow-y-auto border-r border-border bg-surface px-4 py-5 md:flex"
    >
      <div className="px-2 pb-4">
        <Logo />
      </div>
      {SIDEBAR.filter((i) => (!i.adminOnly || me.user.admin) && shown(i.section)).map((item) => {
        const active = item.section === section
        const Icon = item.icon
        return (
          <Link
            key={item.section}
            to={item.to}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-text-2 no-underline hover:bg-white/5 hover:text-text',
              active && 'bg-mint-deep font-semibold text-text hover:bg-mint-deep',
            )}
          >
            <Icon className={cn('size-5', active && 'text-mint')} aria-hidden="true" />
            {item.label}
            {item.section === 'bin' && bin > 0 ? (
              <span className="ml-auto text-caption text-muted">{bin}</span>
            ) : null}
          </Link>
        )
      })}
      <div className="mt-auto flex flex-col gap-2 rounded-control border border-border bg-[#0e1512] p-4">
        <div className="text-small text-text-2">Your space</div>
        <SpaceUsage used={me.used} quota={quota} bin={me.bin} adding={me.adding ?? 0} />
      </div>
      <div className="flex items-center gap-2.5 px-2 pt-3">
        <Avatar name={me.user.username} dim={me.disabled} />
        <span className="truncate text-[0.9375rem] capitalize">{me.user.username}</span>
      </div>
    </nav>
  )
}
