import { HighlightStyle, defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'

// Vault's dark look for CodeMirror. @lezer/highlight is not a direct dependency, so we reuse the tags of the default
// style and swap its (light-theme) colours for the kind colours of the design system, sparingly.
const REMAP: Record<string, string> = {
  '#708': '#7fe0b2', // keywords
  '#219': '#8ec5ff', // atoms, booleans
  '#164': '#e8d98b', // literals
  '#a11': '#f4a58b', // strings
  '#e40': '#f0b866', // regexps, escapes
  '#00f': '#8ec5ff', // definitions
  '#30a': '#c9a2ff', // local variables
  '#085': '#8fe3e0', // types, namespaces
  '#167': '#8fe3e0', // classes
  '#256': '#8ec5ff', // properties, macros
  '#940': '#9aaaa1', // comments
  '#f00': '#ff8a80', // invalid
}

export const vaultHighlight: Extension = syntaxHighlighting(
  HighlightStyle.define(
    defaultHighlightStyle.specs.map((s) => ({
      ...s,
      color: s.color ? (REMAP[s.color.toLowerCase()] ?? '#e9f0eb') : undefined,
    })),
  ),
)

export const vaultTheme: Extension = EditorView.theme(
  {
    '&': { backgroundColor: 'transparent', color: '#e9f0eb', fontSize: '0.9375rem', height: '100%' },
    '.cm-scroller': { fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace', lineHeight: '1.6' },
    '.cm-content': { caretColor: 'transparent', padding: '12px 0' },
    '.cm-gutters': { backgroundColor: 'transparent', color: '#9aaaa1', border: 'none', paddingLeft: '8px' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 8px', minWidth: '3ch' },
    '.cm-activeLine': { backgroundColor: 'transparent' },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': { backgroundColor: '#1f5a43' },
    '.cm-foldPlaceholder': { backgroundColor: '#22302a', border: '1px solid #3e4f46', color: '#b4c3ba' },
    '.cm-panels': { backgroundColor: '#1a241f', color: '#e9f0eb', borderColor: '#3e4f46' },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid #3e4f46' },
    '.cm-panel input, .cm-panel button': { font: 'inherit', fontSize: '0.9375rem' },
    '.cm-panel input': { backgroundColor: '#121a16', color: '#e9f0eb', border: '1px solid #3e4f46', borderRadius: '8px', padding: '4px 8px' },
    '.cm-panel button': { backgroundColor: 'rgb(255 255 255 / 0.06)', color: '#e9f0eb', border: '1px solid #3e4f46', borderRadius: '8px', padding: '4px 10px', backgroundImage: 'none' },
    '.cm-searchMatch': { backgroundColor: '#3a2e17', outline: '1px solid #5a4618' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: '#1f5a43' },
  },
  { dark: true },
)
