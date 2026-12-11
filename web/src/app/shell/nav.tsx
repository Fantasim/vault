import { useRouterState } from '@tanstack/react-router'
import { useCounts } from '@/lib/state'
import { Ellipsis, Folder, Image, Music, Settings, Trash2, Users, type LucideIcon } from 'lucide-react'

export type Section = 'files' | 'photos' | 'music' | 'bin' | 'downloads' | 'admin' | 'settings' | 'more'

export interface NavItem {
  section: Section
  to: '/' | '/photos' | '/music' | '/bin' | '/admin' | '/settings' | '/more'
  label: string
  icon: LucideIcon
  adminOnly?: boolean
}

/** Desktop rail items, in order: icon-only, the label is the accessible name and the tooltip (docs/mockup/obsidian Main). */
export const SIDEBAR: NavItem[] = [
  { section: 'files', to: '/', label: 'My files', icon: Folder },
  { section: 'photos', to: '/photos', label: 'Photos', icon: Image },
  { section: 'music', to: '/music', label: 'Music', icon: Music },
  { section: 'bin', to: '/bin', label: 'Recently deleted', icon: Trash2 },
  { section: 'admin', to: '/admin', label: 'Admin', icon: Users, adminOnly: true },
  { section: 'settings', to: '/settings', label: 'Settings', icon: Settings },
]

/** Phone dock: four tabs around the Add button; Recently deleted, Settings and Admin live under More. */
export const TABS: NavItem[] = [
  { section: 'files', to: '/', label: 'Files', icon: Folder },
  { section: 'photos', to: '/photos', label: 'Photos', icon: Image },
  { section: 'music', to: '/music', label: 'Music', icon: Music },
  { section: 'more', to: '/more', label: 'More', icon: Ellipsis },
]

export function sectionOf(pathname: string): Section {
  if (pathname === '/' || pathname.startsWith('/f/')) return 'files'
  if (pathname.startsWith('/photos')) return 'photos'
  if (pathname.startsWith('/music')) return 'music'
  if (pathname.startsWith('/bin')) return 'bin'
  if (pathname.startsWith('/downloads')) return 'downloads'
  if (pathname.startsWith('/admin')) return 'admin'
  if (pathname.startsWith('/settings') || pathname.startsWith('/how-it-works') || pathname.startsWith('/shared')) return 'settings'
  if (pathname.startsWith('/more')) return 'more'
  return 'files'
}

export function useSection(): Section {
  return useRouterState({ select: (s) => sectionOf(s.location.pathname) })
}

/** On the phone, the tab that owns a section. */
export function tabFor(section: Section): Section {
  return section === 'bin' || section === 'downloads' || section === 'admin' || section === 'settings' ? 'more' : section
}

/**
 * Photos, Music and Recently deleted only show when they hold something: an empty section is a dead end.
 * Nothing is hidden before the library has been read once, and the section on screen always stays.
 */
export function useHasContent(): (section: Section) => boolean {
  const known = useCounts((s) => s.known)
  const media = useCounts((s) => s.photos + s.videos)
  const music = useCounts((s) => s.music)
  const bin = useCounts((s) => s.bin)
  const current = useSection()
  return (section) => {
    if (!known || section === current) return true
    if (section === 'photos') return media > 0
    if (section === 'music') return music > 0
    if (section === 'bin') return bin > 0
    return true
  }
}
