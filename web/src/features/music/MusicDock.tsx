import { Dialog } from '@base-ui/react/dialog'
import { ListMusic, Pause, Play, SkipForward } from 'lucide-react'
import { useEffect, useState, type CSSProperties } from 'react'
import { HoverTip, IconButton } from '@/components/ui'
import { LessDataButton } from '@/features/light/LessDataButton'
import * as lib from '@/features/viewer/lib'
import { startPlayerEngine } from './engine'
import { useTrackInfo } from './info'
import { NowPlayingScreen, UpNextSheet } from './NowPlaying'
import { Controls, Cover, Failed, RepeatButton, Scrubber, ShuffleButton, Volume } from './parts'
import { selectCurrentId, usePlayer } from './store'
import './music.css'

/**
 * Mounted once in the shell. Starts the audio engine and shows the player: a floating bar along the bottom of the
 * content on computers (docs/mockup D-Music), a mini player above the dock on phones that opens a full screen (M-Media).
 */
export default function MusicDock() {
  const library = lib.useLibrary()
  useEffect(() => startPlayerEngine(lib.getFile), [])
  const id = usePlayer(selectCurrentId)
  const queue = usePlayer((s) => s.queue)
  const playing = usePlayer((s) => s.playing)
  const loading = usePlayer((s) => s.loading)
  const failed = usePlayer((s) => s.failed)
  const position = usePlayer((s) => s.position)
  const duration = usePlayer((s) => s.duration)
  const toggle = usePlayer((s) => s.toggle)
  const next = usePlayer((s) => s.next)
  const [full, setFull] = useState(false)
  const [queueOpen, setQueueOpen] = useState(false)
  const file = id ? library.files.get(id) : undefined
  const info = useTrackInfo(file)
  if (!file) return null
  const folder = library.folders.get(file.folder)?.name
  const details = [info?.artist, info?.album, `${queue.pos + 1} of ${queue.items.length}`].filter(Boolean).join(' · ')
  const status = failed ? (
    <Failed className="truncate">This track couldn't be played. It will skip to the next one.</Failed>
  ) : loading ? (
    <span className="truncate text-small text-text-muted">Opening…</span>
  ) : (
    <span className="truncate text-small text-text-muted">{folder}</span>
  )

  return (
    <>
      {/* Computers: a floating bar over the bottom of the content area, as wide as the page */}
      <div
        role="region"
        aria-label="Music player"
        className="v-float fixed right-8 bottom-7 left-[calc(var(--rail)+52px)] z-[var(--z-dock)] mx-auto hidden h-[92px] max-w-[1376px] items-center gap-3.5 rounded-panel pr-5 pl-3.5 md:flex"
        data-testid="player-bar"
      >
        <Cover info={info} className="size-16 rounded-icon" iconClass="size-6" />
        <HoverTip content={details} side="top">
          <div tabIndex={0} className="hidden w-32 min-w-0 flex-none flex-col gap-0.5 lg:flex min-[1360px]:w-[190px]">
            <span className="t-label truncate">{info?.title}</span>
            {status}
          </div>
        </HoverTip>
        <Controls />
        <Scrubber className="flex-1" />
        <div className="flex flex-none items-center gap-1">
          <ShuffleButton />
          <RepeatButton />
          <LessDataButton file={file} />
          <IconButton variant="quiet" aria-label="Up next" tipSide="top" onClick={() => setQueueOpen(true)}>
            <ListMusic size={24} aria-hidden="true" />
          </IconButton>
        </div>
        <Volume className="hidden min-[1360px]:flex" />
      </div>

      {/* Phones: the mini player above the dock */}
      <div
        role="region"
        aria-label="Music player"
        className="v-float fixed inset-x-4 bottom-[var(--dock-clear)] z-[var(--z-dock)] flex h-[72px] items-center gap-3 overflow-hidden rounded-[22px] pr-2 pl-2.5 md:hidden"
        data-testid="mini-player"
      >
        <button type="button" onClick={() => setFull(true)} aria-label="Open the player" className="flex min-w-0 flex-1 items-center gap-3 rounded-chip text-left">
          <Cover info={info} className="size-[52px] rounded-chip" iconClass="size-6" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="t-label truncate">{info?.title}</span>
            {status}
          </span>
        </button>
        <IconButton variant="quiet" size="phone" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
          {playing ? <Pause size={22} className="fill-current" aria-hidden="true" /> : <Play size={22} className="fill-current" aria-hidden="true" />}
        </IconButton>
        <IconButton variant="quiet" size="phone" aria-label="Next track" onClick={() => next()}>
          <SkipForward size={22} className="fill-current" aria-hidden="true" />
        </IconButton>
        <div aria-hidden="true" className="v-progress absolute inset-x-[22px] bottom-0 h-[3px]" style={{ '--p': duration ? Math.min(100, (position / duration) * 100) : 0 } as CSSProperties}>
          <span />
        </div>
      </div>

      <Dialog.Root open={full} onOpenChange={setFull}>
        <Dialog.Portal>
          <Dialog.Popup
            className="v-ground fixed inset-0 z-[var(--z-viewer)] flex flex-col px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] outline-none md:hidden"
            aria-describedby={undefined}
          >
            <NowPlayingScreen file={file} onUpNext={() => setQueueOpen(true)} />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>

      <UpNextSheet open={queueOpen} onOpenChange={setQueueOpen} />
    </>
  )
}
