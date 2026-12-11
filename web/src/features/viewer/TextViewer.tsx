import { openSearchPanel } from '@codemirror/search'
import type { EditorView } from '@codemirror/view'
import { Search, WrapText } from 'lucide-react'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { FileTile } from '@/components/ui'
import type { LibFile } from '@/features/library/types'
import { BytesGate } from './BytesGate'
import { ICON } from './chrome'
import { CodeView } from './code/CodeView'
import { useReportActions, useReportExtra } from './extras'
import { formatCount } from './facts'
import { LANGUAGE_LABEL, languageFor } from './limits'
import { lineCount, decodeText } from './text'
import { ToolButton, copyAction } from './tools'
import { useBytes, type FileSource } from './useBytes'

/** Text, source code and settings-like data files in a read-only editor. */
export function TextViewer({ file, source, onDownload }: { file: LibFile; source: FileSource; onDownload: () => void }) {
  const state = useBytes(source)
  return (
    <BytesGate file={file} state={state} retry={state.retry} onDownload={onDownload}>
      {(bytes) => <TextBody file={file} bytes={bytes} />}
    </BytesGate>
  )
}

/** `lead` goes first on the top line (the way back, inside a ZIP). */
export function TextBody({ file, bytes, language, lead }: { file: Pick<LibFile, 'ext' | 'name' | 'kind'>; bytes: Uint8Array; language?: string; lead?: ReactNode }) {
  const text = useMemo(() => decodeText(bytes), [bytes])
  const lang = language ?? (file.kind === 'text' ? 'plain' : languageFor(file.ext, file.name))
  const [wrap, setWrap] = useState(file.kind === 'text')
  const view = useRef<EditorView | null>(null)
  const lines = useMemo(() => lineCount(text), [text])
  useReportExtra({ icon: 'lines', text: `${formatCount(lines)} lines` })
  useReportActions(useMemo(() => [copyAction(text)], [text]))
  return (
    <>
      <div className="d-tools">
        {lead}
        <FileTile kind={file.kind} size="sm" />
        <span className="label">{LANGUAGE_LABEL[lang] ?? 'Plain text'}</span>
        <span className="v-muted small tabular-nums">{formatCount(lines)} lines</span>
        <span className="grow" />
        <ToolButton label="Wrap long lines" pressed={wrap} onClick={() => setWrap((w) => !w)}>
          <WrapText {...ICON} aria-hidden="true" />
        </ToolButton>
        <ToolButton label="Find in file" onClick={() => view.current && openSearchPanel(view.current)}>
          <Search {...ICON} aria-hidden="true" />
        </ToolButton>
      </div>
      <div className="d-scroll">
        <CodeView text={text} language={lang} wrap={wrap} viewRef={view} label={file.name} />
      </div>
    </>
  )
}
