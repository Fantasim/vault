import { Download, Ellipsis, ListPlus, Music, Play, Search, Shuffle, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button, EmptyState, IconButton, Input, Menu, ScrollArea, Skeleton, toast } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { Page, PageHeader, SealedLink } from '@/components/page'
import { useIsPhone } from '@/lib/viewport'
import type { LibFile } from '@/features/library/types'
import * as lib from '@/features/viewer/lib'
import { trackInfoOf, useTrackInfo, usePrefetchInfo, useTrackInfoStore, type TrackInfo } from './info'
import { Equalizer, clock, totalLength, trackSeconds } from './parts'
import { selectCurrentId, usePlayer } from './store'

/** How long all the tracks play, when the length of each is known. */
function lengthOf(tracks: LibFile[], infos: Record<string, TrackInfo>): number | undefined {
  let sum = 0
  for (const t of tracks) {
    const s = trackSeconds(t, infos[t.id])
    if (!s) return undefined
    sum += s
  }
  return sum || undefined
}

function countLabel(tracks: LibFile[], infos: Record<string, TrackInfo>): string {
  const len = lengthOf(tracks, infos)
  return `${tracks.length.toLocaleString('en-GB')} ${tracks.length === 1 ? 'track' : 'tracks'}${len ? ` · ${totalLength(len)}` : ''}`
}

function TrackRow({ file, n, tracks, playing }: { file: LibFile; n: number; tracks: LibFile[]; playing: boolean }) {
  const info = useTrackInfo(file)
  const isPlaying = usePlayer((s) => s.playing)
  const play = usePlayer((s) => s.play)
  const toggle = usePlayer((s) => s.toggle)
  const enqueue = usePlayer((s) => s.enqueue)
  const title = info?.title ?? file.name
  return (
    <div
      role="row"
      aria-current={playing ? 'true' : undefined}
      className={cn(
        'v-row group relative h-14 flex-none grid-cols-[28px_minmax(0,1fr)_auto_44px] gap-2 rounded-chip px-1 md:h-11 md:grid-cols-[48px_minmax(0,1fr)_auto] md:gap-4 md:px-4',
        playing && 'bg-glass-active',
      )}
    >
      <span role="cell" className="v-row-meta flex justify-center">
        {playing ? <Equalizer active={isPlaying} /> : n}
      </span>
      <span role="cell" className="min-w-0">
        {/* The whole row is the button: the name stretches over it */}
        <button
          type="button"
          className="flex w-full min-w-0 flex-col justify-center text-left after:absolute after:inset-0 after:rounded-chip md:block md:truncate"
          onClick={() => (playing ? toggle() : play(tracks, n - 1))}
          aria-label={`${playing && isPlaying ? 'Pause' : 'Play'} ${title}`}
        >
          <span className={cn('v-row-name block md:inline', playing && 'font-semibold')}>{info?.title}</span>
          {info?.artist ? <span className="v-row-meta block truncate md:ml-3 md:inline">{info.artist}</span> : null}
        </button>
      </span>
      <span role="cell" className="v-row-meta md:group-focus-within:opacity-0 md:group-hover:opacity-0">
        {clock(trackSeconds(file, info))}
      </span>
      {/* On a computer the menu button takes the place of the length while the row is pointed at or has focus */}
      <span role="cell" className="relative z-[var(--z-raised)] flex justify-end md:absolute md:top-1/2 md:right-3 md:-translate-y-1/2">
        <Menu
          label={`Options for ${title}`}
          trigger={
            <IconButton
              variant="quiet"
              size="phone"
              aria-label={`More for ${title}`}
              tip="More"
              className="size-11 md:size-9 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100 md:data-popup-open:opacity-100"
            >
              <Ellipsis size={22} aria-hidden="true" />
            </IconButton>
          }
          items={[
            {
              label: 'Add to queue',
              icon: <ListPlus size={22} />,
              onSelect: () => {
                enqueue(file)
                toast('Added to the queue')
              },
            },
            { label: 'Download', icon: <Download size={22} />, onSelect: () => void lib.downloadFile(file) },
          ]}
        />
      </span>
    </div>
  )
}

/** True when the words typed are all in the track's title, artist, album or file name. */
function matches(file: LibFile, read: TrackInfo | undefined, words: string[]): boolean {
  const info = trackInfoOf(file, read)
  const hay = `${info.title} ${info.artist ?? ''} ${info.album ?? ''} ${file.name}`.toLowerCase()
  return words.every((w) => hay.includes(w))
}

/**
 * Music: every track of every folder in ONE list, in the order of the folders, with how many there are and how long
 * they play, a box to find a track, Shuffle and Play. The list scrolls and fades at its edges. Playing continues while
 * the user moves around (see MusicDock).
 */
export function MusicView() {
  const lists = lib.useMusicFolders()
  const phone = useIsPhone()
  const opening = lib.useLibrary().status === 'loading'
  const all = useMemo(() => lists.flatMap((l) => l.tracks), [lists])
  const infos = useTrackInfoStore((s) => s.byId)
  const [query, setQuery] = useState('')
  const play = usePlayer((s) => s.play)
  const current = usePlayer(selectCurrentId)
  usePrefetchInfo(all, phone)
  const tracks = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return words.length ? all.filter((f) => matches(f, infos[f.id], words)) : all
  }, [all, infos, query])
  const finding = query.trim().length > 0
  const header = <PageHeader title="Music" actions={<SealedLink />} />

  // the list of files is still being read on this device: not "No music yet"
  if (all.length === 0 && opening) {
    return (
      <Page fill>
        {header}
        <div role="status" aria-label="Opening your music" className="flex flex-col gap-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      </Page>
    )
  }
  if (all.length === 0) {
    return (
      <Page fill>
        {header}
        <EmptyState icon={<Music size={44} strokeWidth={1.25} aria-hidden="true" />} title="No music yet">
          The music you add shows here, ready to play.
        </EmptyState>
      </Page>
    )
  }

  return (
    <Page fill>
      {header}
      <section aria-label="All your music" className={cn('flex min-h-0 min-w-0 flex-1 flex-col gap-3', phone ? '' : 'v-glass v-panel overflow-hidden pr-3 pb-0 pl-5')}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 md:px-4">
          <span className="v-chip v-chip--gold max-md:hidden" aria-hidden="true">
            <Music size={22} />
          </span>
          <p className="t-label min-w-0 flex-none tabular-nums max-md:order-2 max-md:w-full max-md:text-text-muted" aria-live="polite">
            {finding ? `${tracks.length.toLocaleString('en-GB')} of ${all.length.toLocaleString('en-GB')}` : countLabel(all, infos)}
          </p>
          <Input
            search
            icon={<Search className="size-5" aria-hidden="true" />}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            placeholder="Find a track"
            aria-label="Find a track"
            autoComplete="off"
            className="min-w-0 flex-1 max-md:order-1 max-md:basis-full md:max-w-[420px]"
            inputClassName="min-w-0"
            trailing={
              query ? (
                <IconButton variant="quiet" aria-label="Clear" tip="Clear" className="-mr-2.5 size-10 rounded-full" onClick={() => setQuery('')}>
                  <X className="size-5" aria-hidden="true" />
                </IconButton>
              ) : undefined
            }
          />
          <span className="hidden flex-1 md:block" />
          <div className="flex gap-3 max-md:order-3 max-md:w-full max-md:[&>*]:flex-1">
            <Button variant="glass" disabled={tracks.length === 0} icon={<Shuffle size={20} aria-hidden="true" />} onClick={() => play(tracks, 0, { shuffle: true })}>
              Shuffle
            </Button>
            <Button disabled={tracks.length === 0} icon={<Play size={20} className="fill-current" aria-hidden="true" />} onClick={() => play(tracks, 0)}>
              Play
            </Button>
          </div>
        </div>
        {tracks.length === 0 ? (
          <p className="v-hint flex flex-1 items-start justify-center pt-10">No track with these words</p>
        ) : (
          <div role="table" aria-label="Tracks" className="flex min-h-0 flex-1 flex-col">
            <div role="rowgroup" className="sr-only">
              <div role="row">
                <span role="columnheader">Number</span>
                <span role="columnheader">Title</span>
                <span role="columnheader">Length</span>
                <span role="columnheader">Options</span>
              </div>
            </div>
            <ScrollArea role="rowgroup" className="flex min-h-0 flex-1 flex-col gap-0.5 pb-6">
              {tracks.map((f, i) => (
                <TrackRow key={f.id} file={f} n={i + 1} tracks={tracks} playing={current === f.id} />
              ))}
            </ScrollArea>
          </div>
        )}
      </section>
    </Page>
  )
}
