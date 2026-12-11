import { openSearchPanel } from '@codemirror/search'
import type { EditorView } from '@codemirror/view'
import { Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Segmented } from '@/components/ui'
import type { LibFile } from '@/features/library/types'
import { BytesGate } from './BytesGate'
import { ICON } from './chrome'
import { CodeView } from './code/CodeView'
import { useReportActions, useReportExtra } from './extras'
import { formatCount } from './facts'
import { renderMarkdown } from './markdown'
import { decodeText, lineCount } from './text'
import { ToolButton, copyAction } from './tools'
import { useBytes, type FileSource } from './useBytes'

export function MarkdownViewer({ file, source, onDownload }: { file: LibFile; source: FileSource; onDownload: () => void }) {
  const state = useBytes(source)
  return (
    <BytesGate file={file} state={state} retry={state.retry} onDownload={onDownload}>
      {(bytes) => <MarkdownBody file={file} bytes={bytes} />}
    </BytesGate>
  )
}

export function MarkdownBody({ file, bytes, lead }: { file: Pick<LibFile, 'name'>; bytes: Uint8Array; lead?: ReactNode }) {
  const text = useMemo(() => decodeText(bytes), [bytes])
  const rendered = useMemo(() => renderMarkdown(text), [text])
  const [mode, setMode] = useState<'reading' | 'source'>('reading')
  const view = useRef<EditorView | null>(null)
  const findNext = useRef(false)
  useReportExtra({ icon: 'lines', text: `${formatCount(lineCount(text))} lines` })
  useReportActions(useMemo(() => [copyAction(text)], [text]))
  // "Find" from the reading view goes to the source, where the text can be searched.
  useEffect(() => {
    if (mode !== 'source' || !findNext.current) return
    findNext.current = false
    if (view.current) openSearchPanel(view.current)
  }, [mode])
  return (
    <>
      <div className="d-tools">
        {lead}
        <Segmented
          aria-label="Show as"
          value={mode}
          onValueChange={setMode}
          options={[
            { value: 'reading', label: 'Reading' },
            { value: 'source', label: 'Source' },
          ]}
        />
        {rendered.blockedImages > 0 ? (
          <span role="status" className="v-muted small">
            Pictures from the internet are not loaded
          </span>
        ) : null}
        <span className="grow" />
        <ToolButton
          label="Find in file"
          onClick={() => {
            if (mode === 'source' && view.current) openSearchPanel(view.current)
            else {
              findNext.current = true
              setMode('source')
            }
          }}
        >
          <Search {...ICON} aria-hidden="true" />
        </ToolButton>
      </div>
      <div className={mode === 'reading' ? 'd-scroll v-scroll' : 'd-scroll'}>
        {mode === 'reading' ? (
          <article
            className="vault-markdown d-prose"
            data-testid="markdown"
            // Sanitised by renderMarkdown (DOMPurify allow-list, no raw HTML, no pictures, no scripts).
            dangerouslySetInnerHTML={{ __html: rendered.html }}
          />
        ) : (
          <CodeView text={text} language="markdown" wrap viewRef={view} label={file.name} />
        )}
      </div>
    </>
  )
}
