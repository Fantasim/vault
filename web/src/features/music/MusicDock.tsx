import { Dialog } from '@base-ui/react/dialog'
import { ChevronDown, Pause, Play } from 'lucide-react'
import { useEffect, useState } from 'react'
import { IconButton } from '@/components/ui'
import * as lib from '@/features/viewer/lib'
import { startPlayerEngine } from './engine'
import { useTrackInfo } from './info'
import { NowPlayingPanel } from './NowPlaying'
import { Controls, Cover, Scrubber, Volume } from './parts'
import { selectCurrentId, usePlayer } from './store'
import './music.css'

/**
 * Mounted once in the shell. Starts the audio engine and shows the player: a bar along the bottom on computers, a
 * small player above the tab bar on phones that opens a full screen.
 */
export default function MusicDock() {
  const library = lib.useLibrary()
  useEffect(() => startPlayerEngine(lib.getFile), [])
  const id = usePlayer(selectCurrentId)
  const queue = usePlayer((s) => s.queue)
  const playing = usePlayer((s) => s.playing)
  const toggle = usePlayer((s) => s.toggle)
  const [full, setFull] = useState(false)
  const file = id ? library.files.get(id) : undefined
  const info = useTrackInfo(file)
  if (!file) return null
  const folder = library.folders.get(file.folder)?.name
  const sub = [folder, `${queue.pos + 1} of ${queue.items.length}`].filter(Boolean).join(' · ')

  return (
    <>
      {/* Computers: bar along the bottom of the content area */}
      <div
        role="region"
        aria-label="Music player"
        className="fixed right-0 bottom-0 left-70 z-30 hidden items-center gap-4 border-t border-border bg-surface px-6 py-3 md:flex"
        data-testid="player-bar"
      >
        <Cover info={info} className="size-11 rounded-sm" iconClass="size-5" />
        <div className="flex w-56 min-w-0 flex-col">
          <strong className="truncate text-[0.9375rem]">{info?.title}</strong>
          <span className="truncate text-caption text-muted">{sub}</span>
        </div>
        <Controls />
        <Scrubber className="min-w-0 flex-1" />
        <Volume className="hidden xl:flex" />
      </div>

      {/* Phones: mini player above the tab bar */}
      <div
        role="region"
        aria-label="Music player"
        className="fixed inset-x-2 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 flex h-16 items-center gap-2 rounded-panel border border-border-strong bg-raise p-2 shadow-float md:hidden"
        data-testid="mini-player"
      >
        <button type="button" onClick={() => setFull(true)} aria-label="Open the player" className="flex min-w-0 flex-1 items-center gap-3 rounded-sm text-left">
          <Cover info={info} className="size-11 rounded-sm" iconClass="size-5" />
          <span className="flex min-w-0 flex-col">
            <strong className="truncate text-[0.9375rem]">{info?.title}</strong>
            <span className="truncate text-caption text-muted">{sub}</span>
          </span>
        </button>
        <IconButton aria-label={playing ? 'Pause' : 'Play'} tone="mint" onClick={toggle}>
          {playing ? <Pause className="size-5" aria-hidden="true" /> : <Play className="size-5" aria-hidden="true" />}
        </IconButton>
      </div>

      <Dialog.Root open={full} onOpenChange={setFull}>
        <Dialog.Portal>
          <Dialog.Popup className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-bg px-5 pt-3 pb-8 outline-none md:hidden" aria-describedby={undefined}>
            <div className="flex items-center justify-between pb-3">
              <Dialog.Title className="text-lg font-semibold">Now playing</Dialog.Title>
              <Dialog.Close render={<IconButton aria-label="Close the player" />}>
                <ChevronDown className="size-6" aria-hidden="true" />
              </Dialog.Close>
            </div>
            <NowPlayingPanel file={file} />
            <p className="pt-4 text-center text-small text-muted">Keeps playing with the screen locked.</p>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}
