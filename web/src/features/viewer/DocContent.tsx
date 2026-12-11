import { lazy, Suspense, useMemo } from 'react'
import type { LibFile } from '@/features/library/types'
import { Empty, Opening, ProblemScreen, TooLarge, Unsupported } from './Screens'
import { streamSource } from './useBytes'
import { useFileStream } from './useFileStream'
import { tooLargeToShow, viewerType } from './limits'

// Each viewer is its own chunk: opening a text file does not download PDF.js, Video.js or zip.js.
const TextViewer = lazy(() => import('./TextViewer').then((m) => ({ default: m.TextViewer })))
const JsonViewer = lazy(() => import('./JsonViewer').then((m) => ({ default: m.JsonViewer })))
const MarkdownViewer = lazy(() => import('./MarkdownViewer').then((m) => ({ default: m.MarkdownViewer })))
const CsvViewer = lazy(() => import('./CsvViewer').then((m) => ({ default: m.CsvViewer })))
const PdfViewer = lazy(() => import('./pdf/PdfViewer').then((m) => ({ default: m.PdfViewer })))
const ZipViewer = lazy(() => import('./zip/ZipViewer').then((m) => ({ default: m.ZipViewer })))
const AudioViewer = lazy(() => import('./audio/AudioViewer').then((m) => ({ default: m.AudioViewer })))

/** Chooses and mounts the viewer for a file that is not a photo or a video. */
export function DocContent({ file, onDownload }: { file: LibFile; onDownload: () => void }) {
  const type = viewerType(file)
  if (type === 'unsupported') return <Unsupported file={file} onDownload={onDownload} />
  if (file.size === 0 && type !== 'audio') return <Empty file={file} onDownload={onDownload} />
  if (tooLargeToShow(file)) return <TooLarge file={file} onDownload={onDownload} />
  if (type === 'audio') {
    return (
      <Suspense fallback={<Opening file={file} />}>
        <AudioViewer file={file} onDownload={onDownload} />
      </Suspense>
    )
  }
  return <Streamed file={file} onDownload={onDownload} />
}

function Streamed({ file, onDownload }: { file: LibFile; onDownload: () => void }) {
  const stream = useFileStream(file)
  const url = stream.status === 'ready' ? stream.stream.url : null
  const source = useMemo(() => (url ? streamSource(url, file.size) : undefined), [url, file.size])
  if (stream.status === 'error') return <ProblemScreen problem={stream.problem} file={file} onRetry={stream.retry} onDownload={onDownload} />
  if (!url || !source) return <Opening file={file} />
  const type = viewerType(file)
  return (
    <Suspense fallback={<Opening file={file} />}>
      {type === 'pdf' ? (
        <PdfViewer file={file} url={url} onDownload={onDownload} />
      ) : type === 'zip' ? (
        <ZipViewer file={file} url={url} onDownload={onDownload} />
      ) : type === 'json' ? (
        <JsonViewer file={file} source={source} onDownload={onDownload} />
      ) : type === 'csv' ? (
        <CsvViewer file={file} source={source} onDownload={onDownload} />
      ) : type === 'markdown' ? (
        <MarkdownViewer file={file} source={source} onDownload={onDownload} />
      ) : (
        <TextViewer file={file} source={source} onDownload={onDownload} />
      )}
    </Suspense>
  )
}
