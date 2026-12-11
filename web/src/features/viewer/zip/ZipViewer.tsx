import { Button, KindIcon, Message, extOf, kindForExt, toast } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { ChevronLeft, ChevronRight, Download, Eye, FolderOpen, Lock } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { formatBytes } from '@/components/format'
import type { LibFile } from '@/features/library/types'
import { ICON } from '../chrome'
import { CsvBody } from '../CsvViewer'
import { JsonBody } from '../JsonViewer'
import { MarkdownBody } from '../MarkdownViewer'
import { DocMessage, Opening, ProblemScreen } from '../Screens'
import { TextBody } from '../TextViewer'
import { problemOf, type OpenProblem } from '../errors'
import { useReportActions, useReportExtra } from '../extras'
import { formatCount } from '../facts'
import { SHOW_LIMIT, viewerType } from '../limits'
import { ToolButton } from '../tools'
import { childrenOf, openZip, type OpenedZip, type ZipItem } from './zipReader'

const MEMORY_DOWNLOAD_LIMIT = 1024 * 1024 * 1024

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

const IMAGE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml',
}

/** What can be shown from inside an archive: pictures and the text-like kinds, up to the show limit. */
export function entryPreviewable(item: Pick<ZipItem, 'name' | 'size' | 'dir' | 'encrypted'>): boolean {
  if (item.dir || item.encrypted || item.size > SHOW_LIMIT) return false
  const ext = extOf(item.name)
  if (IMAGE_TYPES[ext]) return true
  const t = viewerType({ kind: kindForExt(ext), ext })
  return t === 'text' || t === 'code' || t === 'json' || t === 'csv' || t === 'markdown'
}

/** How many items each folder holds, all depths ("412 items"). */
function itemCounts(items: ZipItem[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const it of items) {
    let at = it.path.lastIndexOf('/')
    while (at > 0) {
      const dir = it.path.slice(0, at)
      out.set(dir, (out.get(dir) ?? 0) + 1)
      at = dir.lastIndexOf('/')
    }
  }
  return out
}

export function ZipViewer({
  file,
  url,
  onDownload,
}: {
  file: LibFile
  url: string
  onDownload: () => void
}) {
  const [zip, setZip] = useState<OpenedZip | null>(null)
  const [problem, setProblem] = useState<OpenProblem | null>(null)
  const [broken, setBroken] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [dir, setDir] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [opened, setOpened] = useState<{ item: ZipItem; bytes: Uint8Array<ArrayBuffer> | null } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const ctl = new AbortController()
    let z: OpenedZip | undefined
    setZip(null)
    setProblem(null)
    setBroken(false)
    openZip(url, file.size, ctl.signal).then(
      (o) => {
        if (ctl.signal.aborted) void o.close()
        else {
          z = o
          setZip(o)
        }
      },
      (e: unknown) => {
        if (ctl.signal.aborted) return
        const p = problemOf(e)
        if (p === 'other') setBroken(true)
        else setProblem(p)
      },
    )
    return () => {
      ctl.abort()
      void z?.close()
    }
  }, [url, file.size, attempt])

  const list = useMemo(() => (zip ? childrenOf(zip.items, dir) : []), [zip, dir])
  const counts = useMemo(() => (zip ? itemCounts(zip.items) : new Map<string, number>()), [zip])
  useReportExtra(zip && !opened ? { icon: 'items', text: `${formatCount(zip.items.length)} ${zip.items.length === 1 ? 'item' : 'items'}` } : undefined)

  async function open(item: ZipItem) {
    if (!zip) return
    if (item.encrypted || item.size > SHOW_LIMIT || !entryPreviewable(item)) {
      setOpened({ item, bytes: null })
      return
    }
    setBusy(true)
    try {
      setOpened({ item, bytes: await zip.bytes(item) })
    } catch {
      toast("Couldn't open that item. Try downloading it.")
    } finally {
      setBusy(false)
    }
  }

  async function download(item: ZipItem) {
    if (!zip) return
    if (item.size > MEMORY_DOWNLOAD_LIMIT) {
      toast('This item is too big to take out here. Download the whole ZIP instead.')
      return
    }
    setBusy(true)
    try {
      saveBlob(await zip.blob(item), item.name)
    } catch {
      toast("Couldn't take that item out. Try downloading the whole ZIP.")
    } finally {
      setBusy(false)
    }
  }

  if (broken) {
    return (
      <DocMessage
        file={file}
        testId="zip-broken"
        tone="danger"
        icon={<FolderOpen />}
        title="Couldn't read this ZIP"
        action={
          <Button onClick={onDownload} icon={<Download size={22} strokeWidth={2} aria-hidden="true" />}>
            Download
          </Button>
        }
      >
        Its list of contents is damaged. Download it to try another app.
      </DocMessage>
    )
  }
  if (problem) return <ProblemScreen problem={problem} file={file} onRetry={() => setAttempt((n) => n + 1)} onDownload={onDownload} />
  if (!zip) return <Opening file={file} label="Reading the list of contents…" />

  const crumbs = dir ? dir.split('/') : []
  const up = () => setDir(dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '')
  const trail = (
    <nav aria-label="Inside the archive" className="label flex min-w-0 flex-[0_1_auto] items-center gap-2">
      <button type="button" className={cn('v-clip flex-[0_1_auto] text-left hover:underline', (crumbs.length > 0 || opened) && 'text-text-muted')} onClick={() => (setOpened(null), setDir(''))}>
        {file.name}
      </button>
      {crumbs.map((c, i) => {
        const last = i === crumbs.length - 1 && !opened
        // A phone has room for the archive and where we are, not for every folder in between.
        return (
          <span key={i} className={cn('flex min-w-0 items-center gap-2', !last && 'max-md:hidden')}>
            <ChevronRight size={16} className="flex-none text-text-muted" aria-hidden="true" />
            <button
              type="button"
              className={cn('v-clip flex-[0_1_auto] text-left hover:underline', !last && 'text-text-muted')}
              aria-current={last ? 'location' : undefined}
              onClick={() => (setOpened(null), setDir(crumbs.slice(0, i + 1).join('/')))}
            >
              {c}
            </button>
          </span>
        )
      })}
      {opened ? (
        <span className="flex min-w-0 items-center gap-2">
          <ChevronRight size={16} className="flex-none text-text-muted" aria-hidden="true" />
          <span className="v-clip" aria-current="location">
            {opened.item.name}
          </span>
        </span>
      ) : null}
    </nav>
  )

  if (opened) {
    const back = (
      <ToolButton label="Back to the archive" onClick={() => setOpened(null)}>
        <ChevronLeft {...ICON} aria-hidden="true" />
      </ToolButton>
    )
    return <EntryPreview opened={opened} lead={<>{back}{trail}</>} head={<>{back}{trail}<span className="grow" /></>} onDownload={() => void download(opened.item)} onDownloadZip={onDownload} />
  }

  return (
    <>
      <div className="d-tools">
        {dir ? (
          <ToolButton label="Up one folder" onClick={up}>
            <ChevronLeft {...ICON} aria-hidden="true" />
          </ToolButton>
        ) : null}
        {trail}
        <span className="grow" />
        <span className="v-muted small flex-none tabular-nums">
          {dir ? `${formatCount(list.length)} ${list.length === 1 ? 'item' : 'items'}` : formatBytes(file.size)}
        </span>
      </div>
      <div className="d-scroll v-scroll vw-zip">
        <ul aria-label="Contents" data-testid="zip-list" className="flex flex-col gap-0.5 px-2.5 py-2">
          {list.map((it) => {
            const ext = extOf(it.name)
            const active = selected === it.path
            const inside = counts.get(it.path) ?? 0
            const meta = it.dir ? `${formatCount(inside)} ${inside === 1 ? 'item' : 'items'}` : formatBytes(it.size)
            return (
              <li key={it.path} className="v-row group" data-selected={active || undefined}>
                <button
                  type="button"
                  aria-pressed={it.dir ? undefined : active}
                  aria-label={it.dir ? `Open folder ${it.name}` : it.name}
                  className="vw-zip-main"
                  onClick={() => (it.dir ? (setDir(it.path), setSelected(null)) : setSelected(it.path))}
                  onDoubleClick={() => (it.dir ? undefined : void open(it))}
                >
                  <span aria-hidden="true" className={cn('v-chip', it.dir && 'v-chip--gold')}>
                    <KindIcon kind={it.dir ? 'folder' : kindForExt(ext)} />
                  </span>
                  <span className="v-row-name">{it.name}</span>
                  <span className="v-row-meta">{meta}</span>
                  <span className="vw-zip-end text-text-muted" aria-hidden="true">
                    {it.dir ? <ChevronRight size={20} /> : null}
                  </span>
                </button>
                {it.dir ? null : (
                  <span className="vw-zip-actions">
                    <ToolButton label={`Open ${it.name}`} disabled={busy} onClick={() => void open(it)}>
                      <Eye {...ICON} aria-hidden="true" />
                    </ToolButton>
                    <ToolButton label={it.encrypted ? 'Download the ZIP' : `Download ${it.name}`} disabled={busy} onClick={() => (it.encrypted ? onDownload() : void download(it))}>
                      <Download {...ICON} aria-hidden="true" />
                    </ToolButton>
                  </span>
                )}
              </li>
            )
          })}
          {list.length === 0 ? <li className="v-muted px-4 py-8 text-center">This folder is empty.</li> : null}
        </ul>
      </div>
    </>
  )
}

function EntryPreview({
  opened,
  lead,
  head,
  onDownload,
  onDownloadZip,
}: {
  opened: { item: ZipItem; bytes: Uint8Array<ArrayBuffer> | null }
  /** The way back and where we are, for the top line of a viewer that has its own tools */
  lead: ReactNode
  /** The same, for a state with no tools of its own */
  head: ReactNode
  onDownload: () => void
  onDownloadZip: () => void
}) {
  const { item, bytes } = opened
  const ext = extOf(item.name)
  const t = viewerType({ kind: kindForExt(ext), ext })
  const imageType = IMAGE_TYPES[ext]
  const imageUrl = useMemo(() => (bytes && imageType ? URL.createObjectURL(new Blob([bytes], { type: imageType })) : null), [bytes, imageType])
  useEffect(() => () => (imageUrl ? URL.revokeObjectURL(imageUrl) : undefined), [imageUrl])
  const meta = { ext, name: item.name, kind: kindForExt(ext), size: item.size }
  useReportActions(
    useMemo(
      () => [{ id: 'entry-download', label: 'Download this file', icon: <Download {...ICON} aria-hidden="true" />, onClick: onDownload }],
      [onDownload],
    ),
  )
  const download = (label: string, run: () => void) => (
    <Button variant="primary" onClick={run} icon={<Download size={22} strokeWidth={2} aria-hidden="true" />}>
      {label}
    </Button>
  )
  if (item.encrypted) {
    return (
      <>
        <div className="d-tools pl-2">{head}</div>
        <div className="d-scroll">
          <Message layout="fill" tone="gold" icon={<Lock />} title="This item has its own password" action={download('Download this file', onDownloadZip)}>
            It was locked by the program that made the ZIP. Download it to open it with that password.
          </Message>
        </div>
      </>
    )
  }
  if (!bytes) {
    const big = item.size > SHOW_LIMIT
    return (
      <>
        <div className="d-tools pl-2">{head}</div>
        <div className="d-scroll" data-testid={big ? 'too-large' : 'unsupported'}>
          <Message
            layout="fill"
            tone={big ? 'warn' : 'neutral'}
            icon={<KindIcon kind={kindForExt(ext)} />}
            title={big ? 'Too large to show here' : "Vault can't show this kind of file yet"}
            action={download('Download this file', onDownload)}
          >
            {big ? `${item.name} is ${formatBytes(item.size)}. Download it to open it.` : 'Download it to open it in an app on your computer.'}
          </Message>
        </div>
      </>
    )
  }
  if (imageUrl) {
    return (
      <>
        <div className="d-tools pl-2">{head}</div>
        <div className="d-scroll">
          <img src={imageUrl} alt={item.name} className="absolute inset-4 size-[calc(100%-2rem)] rounded-[14px] object-contain" />
        </div>
      </>
    )
  }
  return t === 'markdown' ? (
    <MarkdownBody file={meta} bytes={bytes} lead={lead} />
  ) : t === 'json' ? (
    <JsonBody file={meta} bytes={bytes} lead={lead} />
  ) : t === 'csv' ? (
    <CsvBody file={meta} bytes={bytes} lead={lead} />
  ) : (
    <TextBody file={meta} bytes={bytes} lead={lead} />
  )
}
