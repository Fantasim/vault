import { AlertTriangle, Download, FileQuestion, RefreshCw, WifiOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button, FileTile, Spinner } from '@/components/ui'
import { formatBytes } from '@/components/format'
import type { LibFile } from '@/features/library/types'
import { PROBLEM_TEXT, type OpenProblem } from './errors'
import { SHOW_LIMIT, viewerType } from './limits'

/** Centred message inside a viewer: a tile or icon, a heading, words, and the buttons that help. */
export function Message({
  icon,
  title,
  children,
  actions,
  tone = 'neutral',
  testId,
}: {
  icon: ReactNode
  title: string
  children: ReactNode
  actions?: ReactNode
  tone?: 'neutral' | 'danger' | 'amber'
  testId?: string
}) {
  const box =
    tone === 'danger'
      ? 'flex size-20 items-center justify-center rounded-panel bg-danger-deep text-danger'
      : tone === 'amber'
        ? 'flex size-20 items-center justify-center rounded-panel bg-amber-deep text-amber'
        : 'flex items-center justify-center'
  return (
    <div className="flex min-h-full flex-1 flex-col items-center justify-center gap-4 px-6 py-10 text-center" data-testid={testId}>
      <span className={box}>{icon}</span>
      <h2 className="text-2xl font-bold text-balance">{title}</h2>
      <div className="max-w-md text-text-2 text-pretty">{children}</div>
      {actions ? <div className="flex flex-wrap justify-center gap-3 pt-1">{actions}</div> : null}
    </div>
  )
}

export function Opening({ label = 'Opening…' }: { label?: string }) {
  return (
    // Fills the window (at least a comfortable block when the window is sized to its content), and only shows after a
    // moment: a small file opens before it would appear, so nothing flashes.
    <div className="vault-late flex min-h-40 flex-1 items-center justify-center gap-3 text-text-2" role="status">
      <Spinner className="size-6 text-mint" />
      <span>{label}</span>
    </div>
  )
}

export function DownloadButton({
  onDownload,
  size,
  variant = 'primary',
  children,
}: {
  onDownload: () => void
  size?: number
  variant?: 'primary' | 'secondary'
  children?: ReactNode
}) {
  return (
    <Button variant={variant} onClick={onDownload} icon={<Download className="size-5" aria-hidden="true" />}>
      {children ?? `Download${size !== undefined ? ` ${formatBytes(size)}` : ''}`}
    </Button>
  )
}

const OPEN_WITH: Partial<Record<ReturnType<typeof viewerType>, string>> = {
  csv: 'a spreadsheet app',
}

/** Too big to read in the page: no partial view, download only (docs/mockup/SPEC.md "Too large to browse"). */
export function TooLarge({ file, onDownload }: { file: LibFile; onDownload: () => void }) {
  const t = viewerType(file)
  return (
    <Message
      testId="too-large"
      icon={<FileTile kind={file.kind} ext={file.ext} size="md" className="size-20 rounded-panel text-lg" />}
      title="Too large to scroll through"
      actions={<DownloadButton onDownload={onDownload} size={file.size} />}
    >
      <p>
        {file.kind === 'photo'
          ? `This photo is too large to show here (${formatBytes(file.size)}). Download it to open it.`
          : `This file is too large to scroll through here (${formatBytes(file.size)}). Download it to open it in ${OPEN_WITH[t] ?? 'an app on your computer'}.`}
      </p>
      <p className="mt-3 text-small text-muted">
        Files up to {formatBytes(SHOW_LIMIT)} can be shown here. Downloads go straight through; Vault keeps no copy on
        its server.
      </p>
    </Message>
  )
}

export function Unsupported({ file, onDownload }: { file: LibFile; onDownload: () => void }) {
  return (
    <Message
      testId="unsupported"
      icon={<FileTile kind="other" ext={file.ext} size="md" className="size-24 rounded-panel text-xl" />}
      title="Vault can't show this kind of file yet"
      actions={<DownloadButton onDownload={onDownload} size={file.size} />}
    >
      {null}
    </Message>
  )
}

export function CannotPlay({ onDownload, size }: { onDownload: () => void; size: number }) {
  return (
    <Message
      testId="cannot-play"
      icon={<FileQuestion className="size-10" aria-hidden="true" />}
      tone="amber"
      title="This browser can't play this video"
      actions={<DownloadButton onDownload={onDownload} size={size} />}
    >
      <p>
        This browser can't play this kind of video, recorded in the iPhone's space-saving format. Download it, or open
        Vault in Safari.
      </p>
    </Message>
  )
}

export function ProblemScreen({
  problem,
  onRetry,
  onDownload,
}: {
  problem: OpenProblem
  onRetry?: () => void
  onDownload?: () => void
}) {
  const t = PROBLEM_TEXT[problem]
  const damaged = problem === 'damaged'
  return (
    <Message
      testId={`problem-${problem}`}
      tone={damaged ? 'danger' : 'amber'}
      icon={damaged ? <AlertTriangle className="size-10" aria-hidden="true" /> : <WifiOff className="size-10" aria-hidden="true" />}
      title={t.title}
      actions={
        <>
          {t.retry && onRetry ? (
            <Button onClick={onRetry} icon={<RefreshCw className="size-5" aria-hidden="true" />}>
              Try again
            </Button>
          ) : null}
          {(damaged || problem === 'unreachable') && onDownload ? (
            <Button variant={damaged ? 'primary' : 'secondary'} onClick={onDownload} icon={<Download className="size-5" aria-hidden="true" />}>
              {damaged ? 'Download anyway' : 'Download'}
            </Button>
          ) : null}
        </>
      }
    >
      <p>{t.body}</p>
    </Message>
  )
}
