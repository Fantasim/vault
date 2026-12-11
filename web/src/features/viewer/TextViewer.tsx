import { openSearchPanel } from '@codemirror/search'
import type { EditorView } from '@codemirror/view'
import { Copy, Search } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Button, Switch, toast } from '@/components/ui'
import type { LibFile } from '@/features/library/types'
import { BytesGate, ViewerBar } from './BytesGate'
import { CodeView } from './code/CodeView'
import { fitForText, useReportFit } from './fit'
import { LANGUAGE_LABEL, languageFor } from './limits'
import { lineCount, decodeText } from './text'
import { useBytes, type FileSource } from './useBytes'

/** Text, source code and settings-like data files in a read-only editor. */
export function TextViewer({ file, source, onDownload }: { file: LibFile; source: FileSource; onDownload: () => void }) {
  const state = useBytes(source)
  return (
    <BytesGate state={state} retry={state.retry} onDownload={onDownload}>
      {(bytes) => <TextBody file={file} bytes={bytes} />}
    </BytesGate>
  )
}

export function TextBody({ file, bytes, language }: { file: Pick<LibFile, 'ext' | 'name' | 'kind'>; bytes: Uint8Array; language?: string }) {
  const text = useMemo(() => decodeText(bytes), [bytes])
  const lang = language ?? (file.kind === 'text' ? 'plain' : languageFor(file.ext, file.name))
  const [wrap, setWrap] = useState(file.kind === 'text')
  const view = useRef<EditorView | null>(null)
  const lines = useMemo(() => lineCount(text), [text])
  useReportFit(useMemo(() => fitForText(text, wrap), [text, wrap]))
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewerBar>
        <span className="font-semibold text-text">{LANGUAGE_LABEL[lang] ?? 'Plain text'}</span>
        <span className="tabular-nums">{lines.toLocaleString('en-GB')} lines</span>
        <span className="ml-auto flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-2">
            <span aria-hidden="true">Wrap</span>
            <Switch checked={wrap} onCheckedChange={setWrap} aria-label="Wrap long lines" />
          </span>
          <Button
            variant="ghost"
            size="sm"
            icon={<Search className="size-4" aria-hidden="true" />}
            onClick={() => view.current && openSearchPanel(view.current)}
          >
            Find
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon={<Copy className="size-4" aria-hidden="true" />}
            onClick={() => {
              void navigator.clipboard?.writeText(text).then(() => toast('Copied'))
            }}
          >
            Copy
          </Button>
        </span>
      </ViewerBar>
      <div className="min-h-0 flex-1">
        <CodeView text={text} language={lang} wrap={wrap} viewRef={view} label={file.name} />
      </div>
    </div>
  )
}

