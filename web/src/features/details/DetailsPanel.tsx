import { Calendar, Database, Folder, LockOpen, Shrink, ShieldCheck, Timer, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Fact, HoverTip, IconButton, KindIcon } from '@/components/ui'
import { formatBytes } from '@/components/format'
import { pathLabel } from '@/features/library/derive'
import { useFile } from '@/features/library/hooks'
import { useLibraryStore } from '@/features/library/store'
import type { LibFile } from '@/features/library/types'
import { useDownloads } from '@/lib/api'
import { DownloadsSection } from './Downloads'
import { ShareFact } from '@/features/share/ShareFact'
import { useCoveringShare } from '@/features/share/queries'
import { protectionOf } from '@/features/viewer/facts'
import { clockOf, kindLine } from './lib'
import { useDetails } from './store'

/** The facts of a file as icon and value, and the last 10 downloads as cards in a row (docs/mockup/obsidian D-Details). */
function DetailsFacts({ file }: { file: LibFile }) {
  const folders = useLibraryStore((s) => s.folders)
  const q = useDownloads(file.id)
  const rows = q.data ?? []
  const where = pathLabel(folders, file.folder)
  const here = where.split(' › ').at(-1)!
  const covered = !!useCoveringShare(file)
  const added = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(file.created))
  return (
    <>
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @min-[300px]:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
          <Fact icon={<KindIcon kind={file.kind} />} label="Kind">
            {kindLine(file.ext, file.kind)}
          </Fact>
          <Fact icon={<Database size={22} />} label="Size">
            {formatBytes(file.size)}
          </Fact>
          <Fact icon={<Calendar size={22} />} label="Added">
            {added}
          </Fact>
          <HoverTip content={where} side="top">
            <div tabIndex={0} aria-label={`Folder: ${where}`} className="min-w-0 rounded-chip">
              <Fact icon={<Folder size={22} />} label="Folder">
                {here}
              </Fact>
            </div>
          </HoverTip>
          {file.dur ? (
            <Fact icon={<Timer size={22} />} label="Length">
              {clockOf(file.dur)}
            </Fact>
          ) : null}
          {file.smaller ? (
            <Fact className="@min-[300px]:col-span-2" icon={<Shrink size={22} />} label="Size">
              Made smaller before adding
            </Fact>
          ) : null}
          <Fact className="@min-[300px]:col-span-2" icon={file.open ? <LockOpen size={22} /> : <ShieldCheck size={22} />} label="Protection">
            {protectionOf(file, covered)}
          </Fact>
          <ShareFact className="@min-[300px]:col-span-2" target={{ kind: 'file', id: file.id }} />
        </div>
      </div>
      <DownloadsSection rows={rows} loading={q.isLoading} error={q.isError ? q.error : null} />
    </>
  )
}

/** The Details panel in the right column of the folder screen: it takes the place of Your space and the trust panel. */
export function DetailsPanel({ fileId }: { fileId: string }) {
  const file = useFile(fileId)
  const close = useDetails((s) => s.close)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true })
  }, [fileId])
  if (!file) return null
  return (
    <section
      aria-label="Details"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
      className="v-glass v-panel flex min-h-0 flex-1 flex-col gap-5 overflow-hidden p-6"
    >
      <div className="flex items-center gap-3.5">
        <span aria-hidden="true" className="v-chip v-chip--gold size-[52px]">
          <KindIcon kind={file.kind} size={26} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="v-hint">Details</span>
          <h2 className="t-title v-clip" title={file.name}>
            {file.name}
          </h2>
        </div>
        <IconButton ref={closeRef} variant="quiet" size="phone" aria-label="Close details" onClick={close}>
          <X size={22} aria-hidden="true" />
        </IconButton>
      </div>
      <DetailsFacts file={file} />
    </section>
  )
}

/** The same facts inside a dialog (a sheet on a phone): used where the folder screen is not showing its column (over a viewer, on a phone). */
export function DetailsBody({ fileId }: { fileId: string }) {
  const file = useFile(fileId)
  if (!file) return null
  return (
    <div className="flex min-h-0 flex-col gap-5">
      <div className="flex items-center gap-3.5">
        <span aria-hidden="true" className="v-chip v-chip--gold size-[52px]">
          <KindIcon kind={file.kind} size={26} />
        </span>
        <h2 className="v-clip min-w-0 flex-1 !text-[19px]" title={file.name}>
          {file.name}
        </h2>
      </div>
      <DetailsFacts file={file} />
    </div>
  )
}
