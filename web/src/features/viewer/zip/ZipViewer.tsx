import { ArrowLeft, ChevronRight, Download, FolderOpen } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Button, FileTile, Spinner, extOf, kindForExt, toast } from '@/components/ui'
import { formatBytes, formatDate } from '@/components/format'
import type { LibFile } from '@/features/library/types'
import { CsvBody } from '../CsvViewer'
import { JsonBody } from '../JsonViewer'
import { MarkdownBody } from '../MarkdownViewer'
import { Message, ProblemScreen } from '../Screens'
import { TextBody } from '../TextViewer'
import { ViewerBar } from '../BytesGate'
import { problemOf, type OpenProblem } from '../errors'
import { SHOW_LIMIT, viewerType } from '../limits'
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
  const [opened, setOpened] = useState<{ item: ZipItem; bytes: Uint8Array<ArrayBuffer> } | null>(null)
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
  const sel = zip?.items.find((i) => i.path === selected) ?? null

  async function open(item: ZipItem) {
    if (!zip) return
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
      <Message testId="zip-broken" tone="danger" icon={<FolderOpen className="size-10" aria-hidden="true" />} title="Couldn't read this ZIP" actions={<Button onClick={onDownload}>Download</Button>}>
        <p>Its list of contents is damaged. Download it to try another app.</p>
      </Message>
    )
  }
  if (problem) return <ProblemScreen problem={problem} onRetry={() => setAttempt((n) => n + 1)} onDownload={onDownload} />
  if (!zip) {
    return (
      <div className="flex min-h-full items-center justify-center gap-3 text-text-2" role="status">
        <Spinner className="size-6 text-mint" />
        <span>Reading the list of contents…</span>
      </div>
    )
  }

  if (opened) return <EntryPreview opened={opened} onBack={() => setOpened(null)} onDownload={() => void download(opened.item)} />

  const crumbs = dir ? dir.split('/') : []
  const files = zip.items.filter((i) => !i.dir).length
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewerBar>
        <span className="font-semibold text-text tabular-nums">
          {zip.items.length.toLocaleString('en-GB')} items · {formatBytes(file.size)}
        </span>
        <span className="tabular-nums">{files.toLocaleString('en-GB')} files</span>
        <nav aria-label="Folders inside this ZIP" className="flex min-w-0 flex-wrap items-center gap-1">
          <button type="button" className="rounded-chip px-1.5 text-mint hover:underline" onClick={() => setDir('')}>
            {file.name}
          </button>
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              <ChevronRight className="size-4 text-faint" aria-hidden="true" />
              <button type="button" className="rounded-chip px-1.5 text-mint hover:underline" onClick={() => setDir(crumbs.slice(0, i + 1).join('/'))}>
                {c}
              </button>
            </span>
          ))}
        </nav>
      </ViewerBar>
      <ul className="min-h-0 flex-1 divide-y divide-border overflow-auto" aria-label="Contents" data-testid="zip-list">
        {dir ? (
          <li>
            <button
              type="button"
              className="flex min-h-14 w-full items-center gap-3 px-4 text-left text-text-2 hover:bg-white/5"
              onClick={() => setDir(dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '')}
            >
              <ArrowLeft className="size-5" aria-hidden="true" /> Back
            </button>
          </li>
        ) : null}
        {list.map((it) => {
          const k = it.dir ? 'other' : kindForExt(extOf(it.name))
          const active = selected === it.path
          return (
            <li key={it.path} className={active ? 'bg-mint-deep' : ''}>
              <button
                type="button"
                aria-pressed={active}
                className="flex min-h-14 w-full items-center gap-3 px-4 text-left hover:bg-white/5"
                onClick={() => (it.dir ? (setDir(it.path), setSelected(null)) : setSelected(it.path))}
                onDoubleClick={() => (!it.dir && entryPreviewable(it) ? void open(it) : undefined)}
              >
                {it.dir ? (
                  <FolderOpen className="size-8 shrink-0 text-mint" aria-hidden="true" />
                ) : (
                  <FileTile kind={k} ext={extOf(it.name)} size="sm" />
                )}
                <span className="min-w-0 flex-1 truncate font-medium">{it.name}</span>
                <span className="w-24 shrink-0 text-right text-small text-muted tabular-nums">{it.dir ? '' : formatBytes(it.size)}</span>
                <span className="hidden w-24 shrink-0 text-right text-small text-muted sm:block">{it.date ? formatDate(it.date.getTime()) : ''}</span>
              </button>
            </li>
          )
        })}
        {list.length === 0 ? <li className="px-4 py-8 text-center text-text-2">This folder is empty.</li> : null}
      </ul>
      {sel && !sel.dir ? (
        <div className="flex flex-wrap items-center gap-3 border-t border-border bg-surface px-4 py-3" data-testid="zip-actions">
          <span className="min-w-0 flex-1 truncate font-medium">{sel.name}</span>
          {sel.encrypted ? (
            <>
              <span className="text-small text-amber">This item has its own password: download to open it.</span>
              <Button size="sm" onClick={onDownload} icon={<Download className="size-4" aria-hidden="true" />}>Download the ZIP</Button>
            </>
          ) : (
            <>
              {entryPreviewable(sel) ? (
                <Button size="sm" loading={busy} onClick={() => void open(sel)}>Open</Button>
              ) : null}
              <Button size="sm" variant="secondary" loading={busy} onClick={() => void download(sel)} icon={<Download className="size-4" aria-hidden="true" />}>
                Download this file
              </Button>
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}

function EntryPreview({
  opened,
  onBack,
  onDownload,
}: {
  opened: { item: ZipItem; bytes: Uint8Array<ArrayBuffer> }
  onBack: () => void
  onDownload: () => void
}) {
  const ext = extOf(opened.item.name)
  const t = viewerType({ kind: kindForExt(ext), ext })
  const imageType = IMAGE_TYPES[ext]
  const imageUrl = useMemo(
    () => (imageType ? URL.createObjectURL(new Blob([opened.bytes], { type: imageType })) : null),
    [opened.bytes, imageType],
  )
  useEffect(() => () => (imageUrl ? URL.revokeObjectURL(imageUrl) : undefined), [imageUrl])
  const meta = { ext, name: opened.item.name, kind: kindForExt(ext) }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewerBar>
        <Button variant="ghost" size="sm" onClick={onBack} icon={<ArrowLeft className="size-4" aria-hidden="true" />}>Back to the list</Button>
        <span className="min-w-0 truncate font-semibold text-text">{opened.item.name}</span>
        <span className="tabular-nums">{formatBytes(opened.item.size)}</span>
        <Button className="ml-auto" size="sm" variant="secondary" onClick={onDownload} icon={<Download className="size-4" aria-hidden="true" />}>Download</Button>
      </ViewerBar>
      <div className="min-h-0 flex-1 overflow-auto">
        {imageUrl ? (
          <div className="flex min-h-full items-center justify-center p-4">
            <img src={imageUrl} alt={opened.item.name} className="max-h-full max-w-full object-contain" />
          </div>
        ) : t === 'markdown' ? (
          <MarkdownBody file={meta} bytes={opened.bytes} />
        ) : t === 'json' ? (
          <JsonBody file={meta} bytes={opened.bytes} />
        ) : t === 'csv' ? (
          <CsvBody file={meta} bytes={opened.bytes} />
        ) : (
          <TextBody file={meta} bytes={opened.bytes} />
        )}
      </div>
    </div>
  )
}
