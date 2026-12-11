import { Link } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { useMe } from '@/lib/api'
import { openDialog } from '@/features/files/dialogs-store'
import { TABS, tabFor, useHasContent, useSection, type NavItem } from './nav'

function Tab({ tab, active }: { tab: NavItem; active: boolean }) {
  const Icon = tab.icon
  return (
    <Link to={tab.to} aria-current={active ? 'page' : undefined} className="v-tab">
      <Icon size={22} aria-hidden="true" />
      {tab.label}
    </Link>
  )
}

/**
 * Phone navigation: the floating glass dock (docs/mockup/obsidian M-Files, M-More): Files, Photos, the white Add button
 * in the middle, Music, More. A 13 px word under each icon, because a phone has no tooltips. Add opens the Add sheet
 * (`openDialog({ type: 'add' })`, drawn by the files screen or by AddHost); it is dimmed while the account is paused.
 * Screens leave `var(--dock-clear)` free at the bottom (the shell's content area does).
 */
export function TabBar() {
  const active = tabFor(useSection())
  const shown = useHasContent()
  const paused = Boolean(useMe().data?.disabled)
  const tabs = TABS.filter((t) => shown(t.section))
  const before = tabs.filter((t) => t.section === 'files' || t.section === 'photos')
  const after = tabs.filter((t) => t.section === 'music' || t.section === 'more')
  return (
    <>
      <div aria-hidden="true" className="v-dock-fade md:hidden" />
      <nav aria-label="Main" className="v-dock v-tabbar v-float md:hidden">
        {before.map((t) => (
          <Tab key={t.section} tab={t} active={t.section === active} />
        ))}
        <button type="button" className="v-add" aria-label="Add files" disabled={paused} onClick={() => openDialog({ type: 'add' })}>
          <Plus size={26} strokeWidth={2.25} aria-hidden="true" />
        </button>
        {after.map((t) => (
          <Tab key={t.section} tab={t} active={t.section === active} />
        ))}
      </nav>
    </>
  )
}
