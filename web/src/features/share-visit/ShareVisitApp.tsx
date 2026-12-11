import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ArrowLeft, Clock, Download, Play, Unlink, WifiOff } from 'lucide-react'
import { LucideProvider } from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from 'react'
import { AuthCard, AuthMessage, AuthWait } from '@/app/auth/AuthCard'
import { LogoMark } from '@/components/logo'
import { formatBytes } from '@/components/format'
import { Button, HoverTip, IconButton, KindIcon, PasswordField, Sealed, Spinner, Toaster, TooltipProvider } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { DownloadsPanel } from '@/features/files/DownloadsPanel'
import { clock, drawsPicture, metaLine, splitName, useThumbUrl } from '@/features/files/shared'
import { downloadFile, downloadMany } from '@/features/library/access'
import { getIndex, useLibraryStore } from '@/features/library/store'
import type { LibFile, LibFolder } from '@/features/library/types'
import { HowItWorksPage } from '@/features/trust/HowItWorksPage'
import { isGallery, viewerType } from '@/features/viewer/limits'
import { useViewer } from '@/features/viewer/store'
import { retryClock } from '@/lib/api'
import { useIsPhone } from '@/lib/viewport'
import { retryVisit, startVisit, submitSharePassword, useVisit } from './visit'

const ViewerHost = lazy(() => import('@/features/viewer/ViewerHost'))

const ICON = { size: 44, strokeWidth: 1.25, 'aria-hidden': true } as const

// A client of its own: nothing of a member's session (no query of theirs ever runs on this page).
const visitClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const SEALED_LABEL = 'Sealed: locked on the sender’s device, only this link opens it. How it works'

function Opening() {
  return (
    <AuthWait label="Opening the link">
      <div className="flex items-center gap-4">
        <span aria-hidden="true" className="flex w-11 justify-center">
          <Spinner className="size-10 text-gold" />
        </span>
        <span className="t-heading">Opening…</span>
      </div>
    </AuthWait>
  )
}

function PasswordStep({ error, triesLeft }: { error?: string; triesLeft?: number }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!password || busy) return
    setBusy(true)
    try {
      await submitSharePassword(password)
    } finally {
      setBusy(false)
    }
  }
  const tries = triesLeft === undefined ? '' : triesLeft > 0 ? ` ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left before a pause.` : ' Opening is paused for a little while.'
  return (
    <AuthCard
      title="This link has a password"
      intro="The person who sent it will tell you the password."
      actions={
        <Button type="submit" form="share-password" size="lg" block loading={busy} disabled={!password}>
          Open
        </Button>
      }
    >
      <form id="share-password" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <PasswordField
          label="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="off"
          error={error ? `${error}${tries}` : undefined}
          autoFocus
        />
      </form>
    </AuthCard>
  )
}

function Ended() {
  return (
    <AuthMessage icon={<Unlink {...ICON} />} title="This link no longer works">
      Ask the person who sent it for a new one.
    </AuthMessage>
  )
}

function Locked({ retryAfter }: { retryAfter: number }) {
  return (
    <AuthMessage
      icon={<Clock {...ICON} />}
      tone="warn"
      title="Too many tries"
      action={
        <Button size="lg" block onClick={retryVisit}>
          Try again
        </Button>
      }
    >
      {`Opening is paused. Try again at ${retryClock(retryAfter)}.`}
    </AuthMessage>
  )
}

function Offline() {
  return (
    <AuthMessage
      icon={<WifiOff {...ICON} />}
      tone="warn"
      title="No connection"
      action={
        <Button size="lg" block onClick={retryVisit}>
          Try again
        </Button>
      }
    >
      Check your connection and try again.
    </AuthMessage>
  )
}

// ---------------------------------------------------------------- what was shared

function openInViewer(files: LibFile[], file: LibFile) {
  const i = files.findIndex((f) => f.id === file.id)
  useViewer.getState().open(
    files.map((f) => f.id),
    Math.max(0, i),
  )
}

/** A file as a square tile (pictures carry no text; other files their icon and name) with its own Save. */
function FileTile({ file, siblings, phone }: { file: LibFile; siblings: LibFile[]; phone: boolean }) {
  const thumb = useThumbUrl(file)
  const picture = drawsPicture(file)
  return (
    <div className={cn('v-tile group outline-0', picture ? 'bg-track' : 'v-tile--file')}>
      {picture ? (
        <>
          {thumb ? (
            <img src={thumb} alt="" loading="lazy" draggable={false} className="absolute inset-0 size-full object-cover" />
          ) : (
            <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-text-muted">
              <KindIcon kind={file.kind} size={44} />
            </span>
          )}
          {file.kind === 'video' ? (
            <span className="v-badge pointer-events-none">
              <Play className="size-3.5 fill-current" aria-hidden="true" />
              {file.dur ? clock(file.dur) : 'Video'}
            </span>
          ) : null}
        </>
      ) : (
        <>
          <KindIcon kind={file.kind} size={44} />
          <span className="v-tile-name pointer-events-none">{splitName(file.name).base}</span>
        </>
      )}
      <HoverTip
        disabled={phone}
        side="bottom"
        content={
          <span className="flex flex-col gap-0.5">
            <span>{file.name}</span>
            <span className="text-text-muted">{metaLine(file)}</span>
          </span>
        }
      >
        <button type="button" onClick={() => openInViewer(siblings, file)} aria-label={`Open ${file.name}`} className="absolute inset-0 rounded-[inherit] outline-0" />
      </HoverTip>
      {/* One file is saved from its viewer (and everything with Save all); a computer also offers it on hover or keyboard focus */}
      {phone ? null : (
        <IconButton
          aria-label={`Save ${file.name}`}
          tip="Save"
          // top right: clear of the name (bottom) and the kind icon (middle) of a tile without a picture
          className="v-float absolute top-2 right-2 z-[1] !size-10 rounded-full opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100"
          onClick={() => void downloadFile(file)}
        >
          <Download className="size-5" aria-hidden="true" />
        </IconButton>
      )}
    </div>
  )
}

function FolderTile({ folder, onOpen, phone }: { folder: LibFolder; onOpen: () => void; phone: boolean }) {
  const kids = getIndex().children.get(folder.id)
  const n = (kids?.files.length ?? 0) + (kids?.folders.length ?? 0)
  return (
    <div className={cn('v-folder v-glass group relative outline-0', phone && 'h-[104px] w-[148px] shrink-0 rounded-tile px-4 py-3.5')}>
      <span className="v-folder-top pointer-events-none">
        <KindIcon kind="folder" size={phone ? 30 : 34} />
        <span className="v-folder-count">{n}</span>
      </span>
      <span className="v-folder-name pointer-events-none">{folder.name}</span>
      <button type="button" className="absolute inset-0 rounded-[inherit] outline-0" aria-label={`Open folder ${folder.name}`} onClick={onOpen} />
    </div>
  )
}

/** All files under a folder of the share (any depth), for "N files · size". */
function allUnder(id: string): LibFile[] {
  const idx = getIndex()
  const out: LibFile[] = []
  const walk = (f: string) => {
    const kids = idx.children.get(f)
    if (!kids) return
    out.push(...kids.files)
    for (const d of kids.folders) walk(d.id)
  }
  walk(id)
  return out
}

function FolderView({ title }: { title: string }) {
  const phone = useIsPhone()
  const folders = useLibraryStore((s) => s.folders)
  const files = useLibraryStore((s) => s.files)
  const [at, setAt] = useState('')
  // A folder that is no longer there (the share changed): back to the top.
  useEffect(() => {
    if (at && !folders.has(at)) setAt('')
  }, [at, folders])
  const kids = useMemo(() => getIndex({ folders, files }).children.get(at) ?? { folders: [], files: [] }, [at, folders, files])
  const trail = useMemo(() => {
    const out: LibFolder[] = []
    let id = at
    for (let i = 0; i < 256 && id; i++) {
      const f = folders.get(id)
      if (!f) break
      out.unshift(f)
      id = f.parent
    }
    return out
  }, [at, folders])
  const everything = useMemo(() => allUnder(''), [folders, files]) // eslint-disable-line react-hooks/exhaustive-deps
  const total = everything.reduce((n, f) => n + f.size, 0)
  const here = trail.at(-1)
  // The whole share as one zip, its files under a folder of the share's name (as a member's folder download).
  const saveAll = () => void downloadMany([], [{ id: '', parent: '', name: title || 'Shared', rev: 0 }], `${title || 'Shared'}.zip`)
  return (
    <section aria-label={here ? here.name : title} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        {here ? (
          <IconButton aria-label={`Back to ${trail.at(-2)?.name ?? title}`} size="auto" onClick={() => setAt(here.parent)}>
            <ArrowLeft size={22} aria-hidden="true" />
          </IconButton>
        ) : null}
        <nav aria-label="Where you are" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-text-muted">
          {here ? (
            <>
              <button type="button" className="t-label rounded-chip px-1 hover:text-text" onClick={() => setAt('')}>
                {title}
              </button>
              {trail.map((f) => (
                <span key={f.id} className="flex min-w-0 items-center gap-1">
                  <span aria-hidden="true">›</span>
                  {f.id === at ? (
                    <span className="t-label v-clip text-text" aria-current="page">
                      {f.name}
                    </span>
                  ) : (
                    <button type="button" className="t-label v-clip rounded-chip px-1 hover:text-text" onClick={() => setAt(f.id)}>
                      {f.name}
                    </button>
                  )}
                </span>
              ))}
            </>
          ) : (
            <span className="t-label">
              {everything.length} {everything.length === 1 ? 'file' : 'files'} · {formatBytes(total)}
            </span>
          )}
        </nav>
        {everything.length ? (
          <Button icon={<Download className="size-5" aria-hidden="true" />} onClick={saveAll}>
            Save all
          </Button>
        ) : null}
      </div>
      {kids.folders.length ? (
        <div className={cn(phone ? 'flex gap-3 overflow-x-auto pb-1' : 'grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4')}>
          {kids.folders.map((f) => (
            <FolderTile key={f.id} folder={f} phone={phone} onOpen={() => setAt(f.id)} />
          ))}
        </div>
      ) : null}
      {kids.files.length ? (
        <ul aria-label="Files" className="grid grid-cols-3 gap-3 md:grid-cols-[repeat(auto-fill,minmax(168px,1fr))] md:gap-4">
          {kids.files.map((f) => (
            <li key={f.id} className="contents">
              <FileTile file={f} siblings={kids.files} phone={phone} />
            </li>
          ))}
        </ul>
      ) : !kids.folders.length ? (
        <p className="v-hint">This folder is empty.</p>
      ) : null}
    </section>
  )
}

/** One shared file: shown at once in the viewer; behind it, its picture or icon, its name and size, Open and Save. */
function FileView() {
  const files = useLibraryStore((s) => s.files)
  const file = useMemo(() => [...files.values()][0], [files])
  const thumb = useThumbUrl(file ?? ({ id: '', thumb: false } as LibFile))
  const viewable = file ? isGallery(file) || viewerType(file) !== 'unsupported' : false
  // Open it straight away, once, the way the person expects from a link.
  const [opened, setOpened] = useState(false)
  useEffect(() => {
    if (file && !opened) {
      setOpened(true)
      openInViewer([file], file)
    }
  }, [file, opened])
  if (!file) return <p className="v-hint">This file is no longer shared.</p>
  return (
    <section aria-label={file.name} className="v-glass v-panel mx-auto flex w-full max-w-xl flex-col items-center gap-5 p-6 text-center md:p-8">
      {thumb ? (
        <button type="button" onClick={() => openInViewer([file], file)} aria-label={`Open ${file.name}`} className="overflow-hidden rounded-tile">
          <img src={thumb} alt="" className="max-h-72 w-auto object-contain" />
        </button>
      ) : (
        <span aria-hidden="true" className="v-chip v-chip--gold size-20">
          <KindIcon kind={file.kind} size={40} />
        </span>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="t-title break-words">{file.name}</h2>
        <p className="v-hint">{formatBytes(file.size)}</p>
      </div>
      <div className="flex w-full flex-col-reverse gap-3 md:w-auto md:flex-row">
        {viewable ? (
          <Button variant="glass" size="lg" onClick={() => openInViewer([file], file)}>
            Open
          </Button>
        ) : null}
        <Button size="lg" icon={<Download className="size-5" aria-hidden="true" />} onClick={() => void downloadFile(file)}>
          Save
        </Button>
      </div>
    </section>
  )
}

function SharedView({ onHow }: { onHow: () => void }) {
  const phone = useIsPhone()
  const title = useVisit((s) => s.title)
  const kind = useVisit((s) => s.kind)
  const viewerOpen = useViewer((s) => s.index >= 0)
  return (
    <div className="h-full overflow-y-auto pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex min-h-full w-full max-w-[1200px] flex-col gap-5 px-4 pt-4 pb-6 md:gap-6 md:px-8 md:pt-7">
        <header className="flex min-h-12 items-center gap-3 md:gap-3.5">
          <LogoMark />
          {/* A single file says its name on its card, centred: the header only keeps the mark and the seal. */}
          <h1 className={cn('v-page-title v-clip min-w-0 flex-1', kind !== 'folder' && 'sr-only')} title={title}>
            {title}
          </h1>
          {kind !== 'folder' ? <span className="flex-1" /> : null}
          <Sealed variant={phone ? 'icon' : 'badge'} onClick={onHow} label={SEALED_LABEL} />
        </header>
        <main className={cn('flex flex-1 flex-col', kind !== 'folder' && 'items-center justify-center md:pb-16')}>{kind === 'folder' ? <FolderView title={title} /> : <FileView />}</main>
        <footer className="t-small pt-4 text-center text-text-muted">Shared from Vault. Only people with this link can open it.</footer>
      </div>
      <DownloadsPanel />
      <Suspense fallback={null}>{viewerOpen ? <ViewerHost /> : null}</Suspense>
    </div>
  )
}

function Screen() {
  const phase = useVisit((s) => s.phase)
  const [how, setHow] = useState(false)
  useEffect(() => startVisit(), [])
  if (how && phase.s === 'ready') return <HowItWorksPage onBack={() => setHow(false)} />
  switch (phase.s) {
    case 'opening':
    case 'checking':
      return <Opening />
    case 'password':
      return <PasswordStep error={phase.error} triesLeft={phase.triesLeft} />
    case 'ended':
      return <Ended />
    case 'locked':
      return <Locked retryAfter={phase.retryAfter} />
    case 'offline':
      return <Offline />
    case 'ready':
      return <SharedView onHow={() => setHow(true)} />
  }
}

/**
 * The page of a shared link: no account, no shell, no rail. Opening, the password, the files, and the plain screens
 * for a link that no longer works, too many tries, or no connection.
 */
export default function ShareVisitApp() {
  return (
    <QueryClientProvider client={visitClient}>
      <LucideProvider strokeWidth={1.75}>
        <TooltipProvider>
          <Screen />
        </TooltipProvider>
        <Toaster />
      </LucideProvider>
    </QueryClientProvider>
  )
}
