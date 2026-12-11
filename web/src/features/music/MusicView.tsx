import { ArrowLeft, Download, Ellipsis, Folder, ListPlus, Music, Play, Shuffle } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button, EmptyState, HoverTip, IconButton, Menu, ScrollArea, Sealed, toast } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { Page, PageHeader } from '@/components/page'
import { useIsPhone } from '@/features/files/shared'
import type { LibFile, LibFolder } from '@/features/library/types'
import * as lib from '@/features/viewer/lib'
import { useTrackInfo, usePrefetchInfo } from './info'
import { Equalizer, clock, totalLength, trackSeconds } from './parts'
import { selectCurrentId, usePlayer, usePlayerActive } from './store'

type Playlist = { folder: LibFolder; tracks: LibFile[] }

function lengthOf(tracks: LibFile[]): number | undefined {
  if (tracks.length === 0 || tracks.some((t) => !t.dur)) return undefined
  return tracks.reduce((a, t) => a + (t.dur ?? 0), 0)
}

function countLabel(p: Playlist): string {
  const len = lengthOf(p.tracks)
  return `${p.tracks.length} ${p.tracks.length === 1 ? 'track' : 'tracks'}${len ? ` · ${totalLength(len)}` : ''}`
}

/** A playlist: a folder card with its number of tracks; the length shows on hover. */
function PlaylistCard({ p, active, phone, onPick }: { p: Playlist; active: boolean; phone: boolean; onPick: () => void }) {
  return (
    <HoverTip content={countLabel(p)} disabled={phone}>
      <button
        type="button"
        onClick={onPick}
        aria-pressed={active}
        aria-label={`${p.folder.name}, ${countLabel(p)}`}
        className={cn('v-folder v-glass w-full text-left max-md:h-[104px] max-md:rounded-[22px] max-md:px-4 max-md:py-3.5', active && 'outline-2 outline-offset-3 outline-gold')}
      >
        <span className="v-folder-top">
          <Folder size={34} strokeWidth={1.5} aria-hidden="true" />
          <span className="v-folder-count" aria-hidden="true">
            {p.tracks.length}
          </span>
        </span>
        <span className="v-folder-name">{p.folder.name}</span>
      </button>
    </HoverTip>
  )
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
      <span role="cell" className="relative z-10 flex justify-end md:absolute md:top-1/2 md:right-3 md:-translate-y-1/2">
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

/** The open playlist: its name and length, Shuffle and Play, then the tracks in a list that scrolls and fades at its edges. */
function PlaylistPane({ p, onBack }: { p: Playlist; onBack?: () => void }) {
  const play = usePlayer((s) => s.play)
  const current = usePlayer(selectCurrentId)
  usePrefetchInfo(p.tracks)
  return (
    <section aria-label={p.folder.name} className="v-glass v-panel flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden max-md:border-transparent max-md:bg-transparent max-md:p-0 max-md:shadow-none max-md:backdrop-blur-none md:pr-3 md:pb-0 md:pl-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 md:px-4">
        {onBack ? (
          <IconButton aria-label="Back to all playlists" size="phone" onClick={onBack} className="md:hidden">
            <ArrowLeft size={22} aria-hidden="true" />
          </IconButton>
        ) : null}
        <span className="v-chip v-chip--gold" aria-hidden="true">
          <Folder size={22} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="t-heading truncate">{p.folder.name}</h2>
          <span className="text-small text-text-muted">{countLabel(p)}</span>
        </div>
        <div className="flex gap-3 max-md:w-full max-md:[&>*]:flex-1">
          <Button variant="glass" icon={<Shuffle size={20} aria-hidden="true" />} onClick={() => play(p.tracks, 0, { shuffle: true })}>
            Shuffle
          </Button>
          <Button icon={<Play size={20} className="fill-current" aria-hidden="true" />} onClick={() => play(p.tracks, 0)}>
            Play
          </Button>
        </div>
      </div>
      <div role="table" aria-label={`Tracks in ${p.folder.name}`} className="flex min-h-0 flex-1 flex-col">
        <div role="rowgroup" className="sr-only">
          <div role="row">
            <span role="columnheader">Number</span>
            <span role="columnheader">Title</span>
            <span role="columnheader">Length</span>
            <span role="columnheader">Options</span>
          </div>
        </div>
        <ScrollArea role="rowgroup" className="flex min-h-0 flex-1 flex-col gap-0.5 pb-6">
          {p.tracks.map((f, i) => (
            <TrackRow key={f.id} file={f} n={i + 1} tracks={p.tracks} playing={current === f.id} />
          ))}
        </ScrollArea>
      </div>
    </section>
  )
}

/** Music: every folder holding music is a playlist. Playing continues while the user moves around (see MusicDock). */
export function MusicView() {
  const lists = lib.useMusicFolders()
  const phone = useIsPhone()
  const playerOn = usePlayerActive()
  const [picked, setPicked] = useState<string | null>(null)
  const selected = useMemo(() => lists.find((l) => l.folder.id === picked) ?? null, [lists, picked])
  const wide = selected ?? lists[0]
  // On a phone nothing is open until a playlist is picked, so no card is marked then
  const open = selected ?? (phone ? null : lists[0])
  const header = <PageHeader title="Music" actions={<Sealed variant={phone ? 'icon' : 'badge'} />} />

  if (lists.length === 0) {
    return (
      <Page fill className="flex-1 [contain:size]">
        {header}
        <EmptyState icon={<Music size={44} strokeWidth={1.25} aria-hidden="true" />} title="No music yet">
          Folders with music become playlists here.
        </EmptyState>
      </Page>
    )
  }

  return (
    // flex-1 + size containment: the shell's content column has no min-height of 0 yet, so without them a long list would stretch the page instead of scrolling inside
    <Page fill className="flex-1 [contain:size]">
      {header}
      <div className={cn('flex min-h-0 flex-1 flex-col gap-4 md:mt-4', playerOn && 'md:mb-3')}>
        {/* On a phone the playlists and the open playlist take turns; on a computer the cards sit above the list */}
        <nav
          aria-label="Playlists"
          className={cn(
            'grid grid-cols-2 content-start gap-3 max-md:min-h-0 max-md:flex-1 max-md:overflow-y-auto',
            // the padding (undone by the negative margin) leaves room for the cards' outline and shadow, which the scroll box would cut
            'md:-mt-3 md:-mb-8 md:-mx-3 md:px-3 md:pt-3 md:pb-8 md:auto-cols-[max(15rem,calc((100%-3rem)/4))] md:grid-flow-col md:grid-cols-none md:gap-4 md:overflow-x-auto md:[scrollbar-width:thin]',
            selected && 'max-md:hidden',
          )}
        >
          {lists.map((p) => (
            <PlaylistCard key={p.folder.id} p={p} phone={phone} active={open?.folder.id === p.folder.id} onPick={() => setPicked(p.folder.id)} />
          ))}
        </nav>
        <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', !selected && 'max-md:hidden')}>
          {wide ? <PlaylistPane p={wide} onBack={() => setPicked(null)} /> : null}
        </div>
      </div>
    </Page>
  )
}
