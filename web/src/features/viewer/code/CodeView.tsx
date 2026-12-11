import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, drawSelection } from '@codemirror/view'
import { codeFolding, foldGutter, foldKeymap, indentOnInput } from '@codemirror/language'
import { search, searchKeymap } from '@codemirror/search'
import { useEffect, useRef } from 'react'
import { loadLanguage } from './languages'
import { vaultHighlight, vaultTheme } from './theme'

/**
 * Read-only CodeMirror 6: line numbers, wrap, search, optional folding, language loaded on demand.
 * Nothing in the file is ever run or rendered as HTML: it is text in an editor.
 */
export function CodeView({
  text,
  language,
  wrap,
  fold,
  viewRef,
  label,
}: {
  text: string
  language: string
  wrap: boolean
  fold?: boolean
  viewRef?: { current: EditorView | null }
  label: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const wrapC = useRef(new Compartment())
  const langC = useRef(new Compartment())

  useEffect(() => {
    if (!host.current) return
    const extensions: Extension[] = [
      lineNumbers(),
      drawSelection(),
      indentOnInput(),
      EditorState.readOnly.of(true),
      EditorView.contentAttributes.of({ inputmode: 'none', 'aria-readonly': 'true', 'aria-label': label }),
      search({ top: true }),
      keymap.of([...searchKeymap, ...foldKeymap]),
      vaultTheme,
      vaultHighlight,
      wrapC.current.of(wrap ? EditorView.lineWrapping : []),
      langC.current.of([]),
      ...(fold ? [codeFolding(), foldGutter()] : []),
    ]
    const v = new EditorView({ state: EditorState.create({ doc: text, extensions }), parent: host.current })
    view.current = v
    if (viewRef) viewRef.current = v
    return () => {
      v.destroy()
      view.current = null
      if (viewRef) viewRef.current = null
    }
    // The document is replaced as a whole; wrap and language are reconfigured below without rebuilding.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, fold, label])

  useEffect(() => {
    view.current?.dispatch({ effects: wrapC.current.reconfigure(wrap ? EditorView.lineWrapping : []) })
  }, [wrap, text, fold, label])

  useEffect(() => {
    let cancelled = false
    void loadLanguage(language).then((ext) => {
      if (!cancelled && ext) view.current?.dispatch({ effects: langC.current.reconfigure(ext) })
    })
    return () => {
      cancelled = true
    }
  }, [language, text, fold, label])

  return <div ref={host} className="h-full min-h-0 overflow-hidden" data-testid="code-view" />
}
