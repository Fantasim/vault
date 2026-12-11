import { Download, FileText, Lock, RefreshCw, SquarePlay, TriangleAlert, WifiOff } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { Button, KindIcon, Message, Spinner } from '@/components/ui'
import { formatBytes } from '@/components/format'
import type { LibFile } from '@/features/library/types'
import { PROBLEM_TEXT, type OpenProblem } from './errors'
import { viewerType } from './limits'
import { useSaveWord, useVisitor } from './mode'

/**
 * Name and size on the top line of a document surface, before the viewer has anything of its own to put there. A
 * phone already shows the name above the surface, so there the line only stays when it has something to say.
 */
export function DocHead({ file, children }: { file: Pick<LibFile, 'name' | 'size'>; children?: ReactNode }) {
  return (
    <div className={children ? 'd-tools' : 'd-tools max-md:hidden'}>
      <span className="label v-clip max-md:hidden">{file.name}</span>
      <span className="v-muted small flex-none max-md:hidden">{formatBytes(file.size)}</span>
      <span className="grow" />
      {children}
    </div>
  )
}

/**
 * The Message state of a document surface: too large, cannot show, damaged, own password, empty. The same place for
 * every case: the surface's own top line, then the icon, one title, one sentence, one action in the middle.
 * Without a `file` (inside a ZIP, where the toolbar already names the item) there is no top line of its own.
 */
export function DocMessage({
  file,
  testId,
  ...message
}: {
  file?: Pick<LibFile, 'name' | 'size'>
  testId?: string
  icon: ReactNode
  tone?: 'neutral' | 'gold' | 'warn' | 'danger'
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <>
      {file ? <DocHead file={file} /> : null}
      <div className="d-scroll" data-testid={testId}>
        <Message layout="fill" {...message} />
      </div>
    </>
  )
}

const SKELETON: [number, number][] = [
  [54, 0],
  [78, 24],
  [66, 24],
  [42, 24],
  [58, 0],
  [72, 0],
  [86, 24],
  [48, 24],
  [62, 0],
]

/**
 * What a surface shows while its file is being read: the name, "Opening…" with a ring, and grey lines in place of the
 * text. It only appears after a moment, so a small file that opens at once never flashes it.
 */
export function Opening({ file, label = 'Opening…' }: { file: Pick<LibFile, 'name' | 'size'>; label?: string }) {
  return (
    <div className="vault-late flex min-h-0 flex-1 flex-col" role="status" aria-label={`Opening ${file.name}`}>
      <DocHead file={file}>
        <span className="v-muted small tabular-nums">{label}</span>
        <Spinner className="size-5 text-text-muted" />
      </DocHead>
      <div className="d-scroll flex flex-col gap-4 px-6 py-7" aria-hidden="true">
        {SKELETON.map(([w, indent], i) => (
          <span key={i} className="block h-3.5 rounded-[7px] bg-track" style={{ width: `${w}%`, marginLeft: indent }} />
        ))}
      </div>
    </div>
  )
}

/** The ring over a picture while it opens (the gallery). */
export function OpeningRing({ label }: { label: string }) {
  return (
    <span className="vw-ring v-float" role="status">
      <Spinner className="size-9 text-text" />
      <span className="sr-only">{label}</span>
    </span>
  )
}

function DownloadButton({ onDownload, size, children, big }: { onDownload: () => void; size?: number; children?: ReactNode; big?: boolean }) {
  const word = useSaveWord()
  return (
    <Button variant="primary" size={big ? 'lg' : 'md'} onClick={onDownload} icon={<Download size={22} strokeWidth={2} aria-hidden="true" />}>
      {children ?? `${word}${size !== undefined ? ` ${formatBytes(size)}` : ''}`}
    </Button>
  )
}

const OPEN_WITH: Record<string, string> = {
  doc: 'Word or LibreOffice',
  docx: 'Word or LibreOffice',
  odt: 'Word or LibreOffice',
  rtf: 'Word or LibreOffice',
  xls: 'Excel or LibreOffice',
  xlsx: 'Excel or LibreOffice',
  ods: 'Excel or LibreOffice',
  ppt: 'PowerPoint or LibreOffice',
  pptx: 'PowerPoint or LibreOffice',
  odp: 'PowerPoint or LibreOffice',
}

/** Too big to read in the page: no partial view, download only (docs/mockup/SPEC.md "Too large to browse"). */
export function TooLarge({ file, onDownload, big }: { file: LibFile; onDownload: () => void; big?: boolean }) {
  const word = useSaveWord()
  const table = viewerType(file) === 'csv'
  const photo = file.kind === 'photo'
  return (
    <DocMessage
      file={big ? undefined : file}
      testId="too-large"
      icon={<KindIcon kind={file.kind} />}
      tone={photo ? 'neutral' : 'warn'}
      title={table ? 'Too large to scroll through here' : 'Too large to show here'}
      action={<DownloadButton onDownload={onDownload} size={photo ? undefined : file.size} big={big} />}
    >
      {table
        ? `${word} it to open it in a spreadsheet app.`
        : `${photo ? 'This photo' : file.name} is ${formatBytes(file.size)}. ${word} it to open it.`}
    </DocMessage>
  )
}

/** A file with nothing in it. */
export function Empty({ file, onDownload }: { file: LibFile; onDownload: () => void }) {
  const word = useSaveWord()
  return (
    <DocMessage
      file={file}
      testId="empty-file"
      icon={<FileText />}
      title="This file is empty"
      action={
        <Button variant="glass" onClick={onDownload} icon={<Download size={22} strokeWidth={2} aria-hidden="true" />}>
          {word}
        </Button>
      }
    >
      {`There is nothing to show. It is ${formatBytes(file.size)}.`}
    </DocMessage>
  )
}

export function Unsupported({ file, onDownload }: { file: LibFile; onDownload: () => void }) {
  const word = useSaveWord()
  return (
    <DocMessage
      file={file}
      testId="unsupported"
      icon={<FileText />}
      title="Vault can't show this kind of file yet"
      action={<DownloadButton onDownload={onDownload} />}
    >
      {`${word} it to open it in ${OPEN_WITH[file.ext] ?? 'an app on your computer'}.`}
    </DocMessage>
  )
}

export function CannotPlay({ onDownload, big }: { onDownload: () => void; big?: boolean }) {
  const word = useSaveWord()
  return (
    <DocMessage
      testId="cannot-play"
      icon={<SquarePlay />}
      title="Can't play this video"
      action={<DownloadButton onDownload={onDownload} big={big} />}
    >
      {`This browser can't play this kind of video, recorded in the iPhone's space-saving format. ${word} it, or open ${word === 'Save' ? 'this link' : 'Vault'} in Safari.`}
    </DocMessage>
  )
}

const PROBLEM_ICON: Record<OpenProblem, ReactNode> = {
  damaged: <TriangleAlert />,
  unreachable: <WifiOff />,
  expired: <RefreshCw />,
  signin: <Lock />,
  other: <TriangleAlert />,
}

const PROBLEM_TONE: Record<OpenProblem, 'neutral' | 'warn' | 'danger'> = {
  damaged: 'danger',
  unreachable: 'warn',
  expired: 'neutral',
  signin: 'neutral',
  other: 'warn',
}

/** Something went wrong while reading the file: what happened in plain words, and the one thing to do next. */
export function ProblemScreen({
  problem,
  file,
  onRetry,
  onDownload,
  big,
}: {
  problem: OpenProblem
  file?: Pick<LibFile, 'name' | 'size'>
  onRetry?: () => void
  onDownload?: () => void
  big?: boolean
}) {
  const t = PROBLEM_TEXT[problem]
  const size = big ? 'lg' : 'md'
  const damaged = problem === 'damaged'
  const visitor = useVisitor()
  const word = useSaveWord()
  // On a shared link's page, a read that failed may mean the link was stopped or the file taken out of it: the page
  // listens and asks the server again (features/share-visit).
  useEffect(() => {
    if (visitor) window.dispatchEvent(new CustomEvent('vault:viewer-problem', { detail: problem }))
  }, [visitor, problem])
  const action =
    damaged && onDownload ? (
      <DownloadButton onDownload={onDownload} big={big}>
        {word} anyway
      </DownloadButton>
    ) : t.retry && onRetry ? (
      <Button variant="primary" size={size} onClick={onRetry} icon={<RefreshCw size={22} strokeWidth={2} aria-hidden="true" />}>
        Try again
      </Button>
    ) : undefined
  return (
    <DocMessage file={file} testId={`problem-${problem}`} icon={PROBLEM_ICON[problem]} tone={PROBLEM_TONE[problem]} title={t.title} action={action}>
      {t.body}
    </DocMessage>
  )
}
