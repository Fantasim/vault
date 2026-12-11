import { SpacePanel } from '@/components/space-panel'
import { RecentDownloadsPanel } from '@/features/downloads/RecentDownloads'
import { SharedPanel } from '@/features/share/SharedPanel'
import type { Me } from '@/lib/api'

/** "Your space": the shared panel (components/space-panel), as tall as its ring and legend, no more. */
function SpaceColumn({ me }: { me: Me }) {
  return (
    <section aria-label="Your space" className="v-glass v-panel flex flex-none flex-col items-center gap-5">
      <SpacePanel me={me} size={168} />
    </section>
  )
}

/** The 336 px right column of the folder screen (computers): the space at its natural height, then the downloads and, when something is shared, the shared links: the two split what is left in equal halves and scroll. */
export function SidePanels({ me }: { me: Me }) {
  return (
    <>
      <SpaceColumn me={me} />
      <RecentDownloadsPanel />
      <SharedPanel />
    </>
  )
}
