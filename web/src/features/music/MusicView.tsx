import { ArrowLeft, Download, Ellipsis, ListPlus, Music, Play, Shuffle } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button, EmptyState, IconButton, Menu, toast } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { Page, PageHeader } from '@/components/page'
import type { LibFile, LibFolder } from '@/features/library/types'
import * as lib from '@/features/viewer/lib'
import { useThumb } from '@/features/viewer/useThumb'
import { useTrackInfo, usePrefetchInfo } from './info'
import { NowPlayingPanel } from './NowPlaying'
import { Cover, Equalizer, clock, totalLength, trackSeconds } from './parts'
import { selectCurrentId, usePlayer } from './store'

type Playlist = { folder: LibFolder; tracks: LibFile[] }

function lengthOf(tracks: LibFile[]): number | undefined {
  if (tracks.length === 0 || tracks.some((t) => !t.dur)) return undefined
  return tracks.reduce((a, t) => a + (t.dur ?? 0), 0)
}

function countLabel(p: Playlist): string {
  const len = lengthOf(p.tracks)
  return `${p.tracks.length} ${p.tracks.length === 1 ? 'track' : 'tracks'}${len ? ` · ${totalLength(len)}` : ''}`
}

function AlbumButton({ p, active, onPick }: { p: Playlist; active: boolean; onPick: () => void }) {
  const art = useThumb(p.tracks.find((t) => t.thumb))
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={active}
      className={cn(
        'flex min-h-16 w-full items-center gap-3 rounded-control border p-2.5 text-left',
        active ? 'border-mint-line bg-mint-deep' : 'border-border bg-surface hover:bg-raise',
      )}
    >
      <Cover info={{ cover: art }} className="size-14 rounded-sm" iconClass="size-6" />
      <span className="flex min-w-0 flex-col">
        <strong className="truncate">{p.folder.name}</strong>
        <span className="truncate text-small text-muted">{countLabel(p)}</span>
      </span>
    </button>
  )
}

function TrackRow({ file, n, tracks, playing }: { file: LibFile; n: number; tracks: LibFile[]; playing: boolean }) {
  const info = useTrackInfo(file)
  const isPlaying = usePlayer((s) => s.playing)
  const play = usePlayer((s) => s.play)
  const toggle = usePlayer((s) => s.toggle)
  const enqueue = usePlayer((s) => s.enqueue)
  return (
    <tr className={cn('border-t border-border', playing && 'bg-mint-deep/60')} aria-current={playing ? 'true' : undefined}>
      <td className="w-12 py-1 pl-3 text-right text-muted tabular-nums">{playing ? <Equalizer active={isPlaying} className="ml-auto" /> : n}</td>
      <td className="max-w-0 py-1 pl-4">
        <button
          type="button"
          className="flex min-h-12 w-full flex-col justify-center text-left"
          onClick={() => (playing ? toggle() : play(tracks, n - 1))}
          aria-label={`${playing && isPlaying ? 'Pause' : 'Play'} ${info?.title ?? file.name}`}
        >
          <span className={cn('truncate', playing && 'font-semibold text-mint')}>{info?.title}</span>
          <span className="truncate text-small text-muted md:hidden">{info?.artist}</span>
        </button>
      </td>
      <td className="hidden max-w-0 truncate py-1 pl-4 text-text-2 md:table-cell">{info?.artist}</td>
      <td className="w-20 py-1 pl-4 text-right text-text-2 tabular-nums">{clock(trackSeconds(file, info))}</td>
      <td className="w-14 py-1 pr-2 text-right">
        <Menu
          label={`Options for ${info?.title ?? file.name}`}
          trigger={
            <IconButton aria-label={`More for ${info?.title ?? file.name}`} tip="More">
              <Ellipsis className="size-5" aria-hidden="true" />
            </IconButton>
          }
          items={[
            {
              label: 'Add to queue',
              icon: <ListPlus className="size-5" />,
              onSelect: () => {
                enqueue(file)
                toast('Added to the queue')
              },
            },
            { label: 'Download', icon: <Download className="size-5" />, onSelect: () => void lib.downloadFile(file) },
          ]}
        />
      </td>
    </tr>
  )
}

function PlaylistPane({ p, onBack }: { p: Playlist; onBack?: () => void }) {
  const play = usePlayer((s) => s.play)
  const current = usePlayer(selectCurrentId)
  usePrefetchInfo(p.tracks)
  const len = lengthOf(p.tracks)
  return (
    <section aria-label={p.folder.name} className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        {onBack ? (
          <IconButton aria-label="Back to all playlists" onClick={onBack} className="md:hidden">
            <ArrowLeft className="size-6" aria-hidden="true" />
          </IconButton>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="truncate text-2xl font-bold">{p.folder.name}</h2>
          <p className="text-text-2">
            {p.tracks.length} {p.tracks.length === 1 ? 'track' : 'tracks'}
            {len ? ` · ${totalLength(len)}` : ''}
          </p>
        </div>
        <Button icon={<Play className="size-5" aria-hidden="true" />} onClick={() => play(p.tracks, 0)}>
          Play
        </Button>
        <Button variant="secondary" icon={<Shuffle className="size-5" aria-hidden="true" />} onClick={() => play(p.tracks, 0, { shuffle: true })}>
          Shuffle
        </Button>
      </div>
      <div className="overflow-x-auto rounded-panel border border-border bg-surface">
        <table className="w-full table-fixed border-collapse text-[1.0625rem]">
          <caption className="sr-only">Tracks in {p.folder.name}</caption>
          <thead className="text-small text-muted">
            <tr>
              <th scope="col" className="w-12 py-2 pl-3 text-right font-semibold">#</th>
              <th scope="col" className="py-2 pl-4 text-left font-semibold">Title</th>
              <th scope="col" className="hidden py-2 pl-4 text-left font-semibold md:table-cell">Artist</th>
              <th scope="col" className="w-20 py-2 pl-4 text-right font-semibold">Length</th>
              <th scope="col" className="w-14 py-2"><span className="sr-only">Options</span></th>
            </tr>
          </thead>
          <tbody>
            {p.tracks.map((f, i) => (
              <TrackRow key={f.id} file={f} n={i + 1} tracks={p.tracks} playing={current === f.id} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/** Music: every folder holding music is a playlist. Playing continues while the user moves around (see MusicDock). */
export function MusicView() {
  const lists = lib.useMusicFolders()
  const [picked, setPicked] = useState<string | null>(null)
  const currentId = usePlayer(selectCurrentId)
  const library = lib.useLibrary()
  const nowFile = currentId ? library.files.get(currentId) : undefined
  const selected = useMemo(() => lists.find((l) => l.folder.id === picked) ?? null, [lists, picked])
  const wide = selected ?? lists[0]

  if (lists.length === 0) {
    return (
      <Page>
        <PageHeader title="Music" description="Every folder with music becomes a playlist." />
        <EmptyState icon={<Music className="size-8" aria-hidden="true" />} title="No music yet">
          Folders with music become playlists here.
        </EmptyState>
      </Page>
    )
  }

  return (
    <Page className="max-w-[88rem]">
      <PageHeader title="Music" description="Every folder with music becomes a playlist." />
      {/* The "Now playing" column only exists while something plays, and only where the page is wide enough for three columns; the bottom bar covers the rest */}
      <div className={cn('grid gap-6 md:grid-cols-[17rem_minmax(0,1fr)]', nowFile && '2xl:grid-cols-[17rem_minmax(0,1fr)_21rem]')}>
        <nav aria-label="Playlists" className={cn('flex flex-col gap-2', selected && 'max-md:hidden')}>
          {lists.map((p) => (
            <AlbumButton key={p.folder.id} p={p} active={(wide?.folder.id ?? '') === p.folder.id} onPick={() => setPicked(p.folder.id)} />
          ))}
        </nav>
        <div className={cn('min-w-0', !selected && 'max-md:hidden')}>
          {wide ? <PlaylistPane p={wide} onBack={() => setPicked(null)} /> : null}
        </div>
        {nowFile ? (
          <aside aria-label="Now playing" className="hidden rounded-panel border border-border bg-surface p-5 md:col-start-2 md:block 2xl:col-start-3 2xl:row-start-1">
            <NowPlayingPanel file={nowFile} showVolume />
          </aside>
        ) : null}
      </div>
      <p className="text-small text-muted">Keeps playing while you browse.</p>
    </Page>
  )
}
