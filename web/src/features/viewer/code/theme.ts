import { HighlightStyle, defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'

// Vault's look for CodeMirror, from the tokens of the document surface (--doc-* on .d-surface, set in
// styles/components.css): gold keywords, green strings, blue numbers, grey comments, everything else in plain text.
// @lezer/highlight is not a direct dependency, so we reuse the tags of the default style and swap its (light-theme)
// colours for ours.
const TEXT = 'var(--text)'
const REMAP: Record<string, string> = {
  '#708': 'var(--doc-key)', // keywords
  '#219': 'var(--doc-name)', // atoms, booleans
  '#164': 'var(--doc-name)', // literals, numbers
  '#a11': 'var(--doc-string)', // strings
  '#e40': 'var(--doc-string)', // regexps, escapes
  '#00f': TEXT, // definitions
  '#30a': TEXT, // local variables
  '#085': TEXT, // types, namespaces
  '#167': TEXT, // classes
  '#256': TEXT, // properties, macros
  '#940': 'var(--doc-faint)', // comments
  '#f00': 'var(--danger)', // invalid
}

export const vaultHighlight: Extension = syntaxHighlighting(
  HighlightStyle.define(
    defaultHighlightStyle.specs.map((s) => ({
      ...s,
      color: s.color ? (REMAP[s.color.toLowerCase()] ?? TEXT) : undefined,
    })),
  ),
)

export const vaultTheme: Extension = EditorView.theme(
  {
    '&': { backgroundColor: 'transparent', color: TEXT, fontSize: '15px', height: '100%' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.7', overflow: 'auto' },
    '.cm-content': { caretColor: 'transparent', padding: '20px 0' },
    '.cm-line': { padding: '0 24px 0 4px' },
    '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--doc-faint)', border: 'none', paddingLeft: '8px' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 20px 0 0', minWidth: '56px', textAlign: 'right' },
    '.cm-foldGutter .cm-gutterElement': { padding: '0 8px 0 0', cursor: 'pointer', color: 'var(--doc-faint)' },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': { backgroundColor: 'var(--gold-line)' },
    '.cm-foldPlaceholder': { backgroundColor: 'transparent', border: 'none', color: 'var(--doc-faint)', padding: '0 4px' },
    '.cm-searchMatch': { backgroundColor: 'var(--gold-wash)', borderRadius: '4px' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--gold-line)' },
    // The find bar of @codemirror/search, dressed like the find row of the boards.
    '.cm-panels': { backgroundColor: 'transparent', color: TEXT, border: 'none' },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--hairline)' },
    '.cm-panel.cm-search': {
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: '8px',
      padding: '8px 52px 8px 12px',
      fontSize: '14px',
    },
    '.cm-panel.cm-search br': { display: 'none' },
    '.cm-panel.cm-search input.cm-textfield': {
      height: '44px',
      width: '220px',
      padding: '0 14px',
      margin: '0',
      font: 'inherit',
      fontSize: '16px',
      color: TEXT,
      backgroundColor: 'var(--glass)',
      border: '1px solid var(--control-border)',
      borderRadius: '14px',
      outline: 'none',
    },
    '.cm-panel.cm-search input.cm-textfield:focus': { outline: '2px solid var(--gold)', outlineOffset: '2px' },
    '.cm-panel.cm-search button.cm-button': {
      height: '44px',
      margin: '0',
      padding: '0 14px',
      font: 'inherit',
      fontSize: '14px',
      color: TEXT,
      backgroundColor: 'transparent',
      backgroundImage: 'none',
      border: '1px solid var(--hairline)',
      borderRadius: '14px',
      cursor: 'pointer',
    },
    '.cm-panel.cm-search button.cm-button:hover': { backgroundColor: 'var(--glass-hover)' },
    '.cm-panel.cm-search label': { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '14px', color: 'var(--text-muted)' },
    '.cm-panel.cm-search [name=close]': {
      position: 'absolute',
      top: '10px',
      right: '12px',
      width: '40px',
      height: '40px',
      fontSize: '22px',
      color: TEXT,
      backgroundColor: 'transparent',
      border: 'none',
      borderRadius: '14px',
      cursor: 'pointer',
    },
    '.cm-panel.cm-search [name=close]:hover': { backgroundColor: 'var(--glass-hover)' },
  },
  { dark: true },
)
