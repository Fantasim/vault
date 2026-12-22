import { Dialog } from '@base-ui/react/dialog'
import { ChevronDown, ListMusic } from 'lucide-react'
import { useMemo } from 'react'
import { Dialog as Modal, IconButton } from '@/components/ui'
import { LessDataButton } from '@/features/light/LessDataButton'
import * as lib from '@/features/viewer/lib'
import type { LibFile } from '@/features/library/types'
import { trackInfoOf, useTrackInfo, useTrackInfoStore } from './info'
import { upNext } from './queue'
import { Controls, Cover, Failed, RepeatButton, Scrubber, ShuffleButton, clock, trackSeconds } from './parts'
import { usePlayer } from './store'

/** What plays after the current track (the queue, in the order it will be played). */
export function UpNextSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queue = usePlayer((s) => s.queue)
  const library = lib.useLibrary()
  const infos = useTrackInfoStore((s) => s.byId)
  const coming = useMemo(() => upNext(queue).slice(0, 100), [queue])
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Up next" fixed>
      <section aria-label="Up next">
        {coming.length ? (
          <ol className="flex flex-col gap-0.5">
            {coming.map((id, n) => {
              const f = library.files.get(id)
              if (!f) return null
              const i = trackInfoOf(f, infos[id])
              return (
                <li key={`${id}-${n}`} className="grid h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 rounded-chip px-3">
                  <span className="t-label min-w-0 truncate">{i.title}</span>
                  <span className="v-row-meta">{clock(trackSeconds(f, i))}</span>
                </li>
              )
            })}
          </ol>
        ) : (
          <p className="px-3 text-text-muted">Nothing is queued after this track.</p>
        )}
      </section>
    </Modal>
  )
}

/**
 * The phone's full screen player (docs/mockup M-Media "Now playing"): the playlist's name, a big cover, the title, the
 * slider, large controls, and a bar with Shuffle, Repeat and Up next. Draws its own Dialog content: put it in a Dialog.Popup.
 */
export function NowPlayingScreen({ file, onUpNext }: { file: LibFile; onUpNext: () => void }) {
  const info = useTrackInfo(file)
  const failed = usePlayer((s) => s.failed)
  const loading = usePlayer((s) => s.loading)
  const library = lib.useLibrary()
  const folder = library.folders.get(file.folder)?.name
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4" data-testid="now-playing">
      <div className="flex items-center gap-3">
        <Dialog.Close render={<IconButton aria-label="Close the player" size="phone" />}>
          <ChevronDown size={22} aria-hidden="true" />
        </Dialog.Close>
        <Dialog.Title className="flex min-w-0 flex-1 flex-col items-center text-center">
          <span className="sr-only">Now playing</span>
          {folder ? (
            <>
              <span className="text-small text-text-muted">Playing from</span>
              <span className="t-label max-w-full truncate">{folder}</span>
            </>
          ) : null}
        </Dialog.Title>
        <span className="w-12 shrink-0" />
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center px-3">
        <Cover info={info} className="aspect-square h-full max-h-[318px] max-w-full rounded-[32px] shadow-photo" iconClass="size-1/3" />
      </div>
      <div className="flex flex-col items-center gap-1 px-3 text-center">
        <h2 className="t-title max-w-full text-balance" data-testid="np-title">
          {info?.title}
        </h2>
        {info?.artist ? <p className="t-body-lg text-text-muted">{info.artist}</p> : null}
        {loading ? <p className="text-small text-text-muted">Opening…</p> : null}
        {failed ? <Failed>This track couldn't be played. It will skip to the next one.</Failed> : null}
      </div>
      <Scrubber stacked className="px-3" />
      <Controls large />
      <div className="v-float flex h-[76px] shrink-0 items-center gap-1 rounded-panel px-2">
        <ShuffleButton phone />
        <RepeatButton phone />
        <LessDataButton phone file={file} />
        <button type="button" className="v-act" onClick={onUpNext}>
          <ListMusic size={22} aria-hidden="true" />
          Up next
        </button>
      </div>
    </div>
  )
}
