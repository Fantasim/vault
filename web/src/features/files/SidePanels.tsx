import { SpacePanel } from '@/components/space-panel'
import { RecentDownloadsPanel } from '@/features/downloads/RecentDownloads'
import type { Me } from '@/lib/api'

/** "Your space": the shared panel (components/space-panel), as tall as its ring and legend, no more. */
function SpaceColumn({ me }: { me: Me }) {
  return (
    <section aria-label="Your space" className="v-glass v-panel flex flex-none flex-col items-center gap-5">
      <SpacePanel me={me} size={168} />
    </section>
  )
}

/** The 336 px right column of the folder screen (computers): the space at its natural height, then the list of downloads, which takes what is left and scrolls. */
export function SidePanels({ me }: { me: Me }) {
  return (
    <>
      <SpaceColumn me={me} />
      <RecentDownloadsPanel />
    </>
  )
}
