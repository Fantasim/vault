import { SpacePanel } from '@/components/space-panel'
import { ScrollArea } from '@/components/ui'
import { ActivityPanel } from '@/features/activity/ActivityPanel'
import { RecentDownloadsPanel } from '@/features/downloads/RecentDownloads'
import { SharedPanel } from '@/features/share/SharedPanel'
import type { Me } from '@/lib/api'

/** "Your space": the shared panel (components/space-panel), as tall as its ring and legend, no more. */
function SpaceColumn({ me }: { me: Me }) {
  return (
    <section aria-label="Your space" className="v-glass v-panel flex flex-none flex-col items-center gap-4 !p-5">
      <SpacePanel me={me} size={132} />
    </section>
  )
}

/**
 * The 336 px right column of the folder screen (computers): the space, the newest downloads as one row of cards, the
 * activity mosaic and, when something is shared, the shared links. Each panel is as tall as what it holds; on a short
 * screen the column scrolls (its scrollbar shows only while it is pointed at).
 */
export function SidePanels({ me }: { me: Me }) {
  return (
    <ScrollArea className="v-scroll--quiet -m-3 flex min-h-0 flex-1 flex-col gap-4 p-3">
      <SpaceColumn me={me} />
      <RecentDownloadsPanel />
      <ActivityPanel />
      <SharedPanel className="!flex-none" />
    </ScrollArea>
  )
}
