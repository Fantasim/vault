import { useMemo } from 'react'
import { Cover, Controls, Failed, Scrubber, Volume, clock, trackSeconds } from './parts'
import * as lib from '@/features/viewer/lib'
import type { LibFile } from '@/features/library/types'
import { useTrackInfo, useTrackInfoStore } from './info'
import { upNext } from './queue'
import { usePlayer } from './store'

/** Big cover, title, scrubber and controls, then what plays next. Used beside the playlist and as the phone's full screen. */
export function NowPlayingPanel({ file, showVolume }: { file: LibFile; showVolume?: boolean }) {
  const info = useTrackInfo(file)
  const queue = usePlayer((s) => s.queue)
  const failed = usePlayer((s) => s.failed)
  const loading = usePlayer((s) => s.loading)
  const library = lib.useLibrary()
  const infos = useTrackInfoStore((s) => s.byId)
  const folder = library.folders.get(file.folder)?.name
  const coming = useMemo(() => upNext(queue).slice(0, 4), [queue])
  return (
    <div className="flex flex-col gap-5" data-testid="now-playing">
      <Cover info={info} className="aspect-square w-full max-w-80 self-center rounded-panel" iconClass="size-1/3" />
      <div className="flex flex-col gap-1 text-center">
        <h2 className="text-2xl font-bold text-balance" data-testid="np-title">{info?.title}</h2>
        {info?.artist ? <p className="text-lg text-text-2">{info.artist}</p> : null}
        {info?.album || folder ? <p className="text-text-2">{[info?.album, folder].filter(Boolean).join(' · ')}</p> : null}
        {loading ? <p className="text-small text-muted">Opening…</p> : null}
        {failed ? <Failed>This track couldn't be played. It will skip to the next one.</Failed> : null}
      </div>
      <Scrubber />
      <Controls large />
      {showVolume ? <Volume className="self-center" /> : null}
      {coming.length ? (
        <section aria-label="Up next" className="flex flex-col gap-1">
          <h3 className="text-small font-semibold text-muted">Up next</h3>
          <ol className="flex flex-col divide-y divide-border">
            {coming.map((id) => {
              const f = library.files.get(id)
              if (!f) return null
              const i = infos[id]
              return (
                <li key={id} className="flex min-h-11 items-center gap-3 py-1.5">
                  <span className="min-w-0 flex-1 truncate">{i?.title ?? f.name}</span>
                  <span className="text-small text-muted tabular-nums">{clock(trackSeconds(f, i))}</span>
                </li>
              )
            })}
          </ol>
        </section>
      ) : null}
    </div>
  )
}
