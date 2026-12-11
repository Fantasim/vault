import { useLightboxState } from 'yet-another-react-lightbox'
import { useRouter } from '@tanstack/react-router'
import { X } from 'lucide-react'
import { Button, Help, IconButton } from '@/components/ui'
import { formatBytes } from '@/components/format'
import type { LibFile } from '@/features/library/types'
import * as lib from '../lib'

const WHEN = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

function clock(sec: number): string {
  const s = Math.round(sec)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function kindLabel(file: Pick<LibFile, 'kind' | 'ext'>): string {
  const noun = file.kind === 'video' ? 'Video' : file.kind === 'photo' ? 'Photo' : file.kind === 'music' ? 'Music' : 'File'
  return file.ext ? `${noun} (${file.ext.toUpperCase()})` : noun
}

/** Facts about the open photo or video, from its own locked details (nothing the server can read). */
export function FileFacts({ file }: { file: LibFile }) {
  const date = file.taken ?? file.mtime
  const rows: [string, string][] = []
  if (date) rows.push(['Date taken', WHEN.format(date)])
  if (file.dur) rows.push(['Length', clock(file.dur)])
  rows.push(['Size', `${formatBytes(file.size)}${file.w && file.h ? ` · ${file.w} × ${file.h}` : ''}`])
  rows.push(['Added', DAY.format(file.created)])
  rows.push(['Kind', kindLabel(file)])
  rows.push(['Made smaller', file.smaller ? 'Yes, a smaller copy was added' : 'No, this is the original'])
  return (
    <dl className="flex flex-col gap-3">
      {rows.map(([k, v]) => (
        <div key={k} className="flex flex-col">
          <dt className="text-small text-muted">{k}</dt>
          <dd className="text-[1.0625rem]">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

export function InfoPanel({ onClose, onLeave }: { onClose: () => void; onLeave: () => void }) {
  const { currentSlide } = useLightboxState()
  const file = currentSlide && (currentSlide.type === 'vault-photo' || currentSlide.type === 'vault-video') ? currentSlide.file : undefined
  const router = useRouter({ warn: false })
  const path = lib.useFolderPath(file?.folder ?? '')
  if (!file) return null
  const where = ['My files', ...path.map((f) => f.name)].join(' › ')
  return (
    <aside
      aria-label="Details"
      className="absolute inset-x-0 bottom-0 z-20 flex max-h-[70%] flex-col gap-4 overflow-y-auto rounded-t-dialog border border-border-strong bg-raise p-5 shadow-float md:inset-x-auto md:top-0 md:right-0 md:bottom-[88px] md:max-h-none md:w-80 md:rounded-none md:border-y-0 md:border-r-0"
      data-testid="gallery-info"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold">Details</h2>
        <IconButton aria-label="Close details" onClick={onClose}>
          <X className="size-5" aria-hidden="true" />
        </IconButton>
      </div>
      <FileFacts file={file} />
      <div className="flex flex-col">
        <span className="text-small text-muted">Folder</span>
        <span className="text-[1.0625rem]">{where}</span>
      </div>
      <p className="flex items-center gap-1 text-small text-muted">
        Opened from the real file
        <Help label="About this picture">Shown from the real file, unlocked on this device. Nobody else can see it.</Help>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => lib.openDetails(file)}>
          Last downloads
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            onLeave()
            void router?.navigate(file.folder ? { to: '/f/$folderId', params: { folderId: file.folder } } : { to: '/' })
          }}
        >
          Show in folder
        </Button>
      </div>
    </aside>
  )
}
