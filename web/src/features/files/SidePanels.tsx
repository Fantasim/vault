import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { SpacePanel } from '@/components/space-panel'
import { Button, TrustDiagram } from '@/components/ui'
import type { Me } from '@/lib/api'

/** "Your space": the shared panel (components/space-panel) in the glass column of the folder screen. */
function SpaceColumn({ me }: { me: Me }) {
  return (
    <section aria-label="Your space" className="v-glass v-panel flex min-h-0 flex-1 flex-col items-center justify-center gap-7">
      <SpacePanel me={me} />
    </section>
  )
}

/** The three-node diagram, its one sentence, and the way to "How it works". */
function TrustPanel() {
  return (
    <section aria-label="Locked on your device" className="v-glass v-panel flex flex-col gap-[22px]">
      <TrustDiagram />
      <p className="t-heading">
        Locked on your device.
        <br />
        Only you hold the key.
      </p>
      <Button variant="glass" block render={<Link to="/how-it-works" />}>
        How it works
        <ChevronRight className="size-[18px]" aria-hidden="true" />
      </Button>
    </section>
  )
}

/** The 336 px right column of the folder screen (computers). */
export function SidePanels({ me }: { me: Me }) {
  return (
    <>
      <SpaceColumn me={me} />
      <TrustPanel />
    </>
  )
}
