import { Link } from '@tanstack/react-router'
import { Tip } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { LogoMark } from '@/components/logo'
import { useCounts } from '@/lib/state'
import type { Me } from '@/lib/api'
import { SIDEBAR, useHasContent, useSection, type NavItem } from './nav'

function RailItem({ item, active, count }: { item: NavItem; active: boolean; count?: number }) {
  const Icon = item.icon
  return (
    <Tip label={count ? `${item.label} (${count})` : item.label} side="right">
      <Link to={item.to} aria-label={item.label} aria-current={active ? 'page' : undefined} className="v-rail-item">
        <Icon size={24} aria-hidden="true" />
        {count ? (
          <span aria-hidden="true" className="v-dot">
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
      </Link>
    </Tip>
  )
}

/**
 * Desktop navigation: the 72 px icon-only glass rail (docs/mockup/obsidian Main). The gold mark on top, the sections,
 * a spacer, Settings and the member's avatar at the bottom. Each icon has its name as aria-label and as a tooltip.
 */
export function Rail({ me }: { me: Me }) {
  const section = useSection()
  const shown = useHasContent()
  const bin = useCounts((s) => s.bin)
  const items = SIDEBAR.filter((i) => (!i.adminOnly || me.user.admin) && shown(i.section))
  const main = items.filter((i) => i.section !== 'settings')
  const settings = items.find((i) => i.section === 'settings')
  return (
    <nav aria-label="Main" className="v-rail v-glass my-5 ml-5 hidden shrink-0 self-stretch md:flex">
      <LogoMark />
      {main.map((item) => (
        <RailItem key={item.section} item={item} active={item.section === section} count={item.section === 'bin' ? bin : undefined} />
      ))}
      <span className="v-rail-spacer" />
      {settings ? <RailItem item={settings} active={settings.section === section} /> : null}
      <Tip label={me.user.username} side="right">
        <Link to="/settings" aria-label={`${me.user.username}, your account`} className={cn('v-avatar', me.disabled && 'opacity-60')}>
          {me.user.username.slice(0, 1)}
        </Link>
      </Tip>
    </nav>
  )
}
