import { useMemo, useState } from 'react'
import { Segmented } from '@/components/ui'
import type { LibFile } from '@/features/library/types'
import { BytesGate, ViewerBar } from './BytesGate'
import { CodeView } from './code/CodeView'
import { renderMarkdown } from './markdown'
import { fitForText, measureText, useReportFit } from './fit'
import { decodeText } from './text'
import { useBytes, type FileSource } from './useBytes'

export function MarkdownViewer({ file, source, onDownload }: { file: LibFile; source: FileSource; onDownload: () => void }) {
  const state = useBytes(source)
  return (
    <BytesGate state={state} retry={state.retry} onDownload={onDownload}>
      {(bytes) => <MarkdownBody file={file} bytes={bytes} />}
    </BytesGate>
  )
}

export function MarkdownBody({ file, bytes }: { file: Pick<LibFile, 'name'>; bytes: Uint8Array }) {
  const text = useMemo(() => decodeText(bytes), [bytes])
  const rendered = useMemo(() => renderMarkdown(text), [text])
  const [mode, setMode] = useState<'formatted' | 'source'>('formatted')
  useReportFit(
    useMemo(() => {
      if (mode === 'source') return fitForText(text, true)
      // Formatted text reads best at a fixed measure; it only needs the whole height when it is long.
      const { lines } = measureText(text)
      return { width: 'md' as const, tall: lines > 30 || text.length > 2_500 }
    }, [mode, text]),
  )
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewerBar>
        <Segmented
          aria-label="How to show this file"
          value={mode}
          onValueChange={setMode}
          options={[
            { value: 'formatted', label: 'Formatted' },
            { value: 'source', label: 'Source' },
          ]}
        />
        {rendered.blockedImages > 0 ? (
          <span role="status">Pictures from the internet are not loaded</span>
        ) : null}
      </ViewerBar>
      <div className="min-h-0 flex-1 overflow-auto">
        {mode === 'formatted' ? (
          <article
            className="vault-markdown mx-auto max-w-3xl px-5 py-6 text-lg"
            data-testid="markdown"
            // Sanitised by renderMarkdown (DOMPurify allow-list, no raw HTML, no pictures, no scripts).
            dangerouslySetInnerHTML={{ __html: rendered.html }}
          />
        ) : (
          <CodeView text={text} language="markdown" wrap label={file.name} />
        )}
      </div>
    </div>
  )
}
