import type { Extension } from '@codemirror/state'
import { StreamLanguage, type StreamParser } from '@codemirror/language'

// One loader per language id (see LANGUAGE_BY_EXT in ../limits.ts). Each is a lazy `import()`, so only the language
// of the file being read is downloaded.

type Loader = () => Promise<Extension>

function legacy<T extends Record<string, unknown>>(load: () => Promise<T>, pick: (m: T) => unknown): Loader {
  return async () => StreamLanguage.define(pick(await load()) as StreamParser<unknown>)
}

const LOADERS: Record<string, Loader> = {
  javascript: () => import('@codemirror/lang-javascript').then((m) => m.javascript()),
  jsx: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ jsx: true })),
  typescript: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ typescript: true })),
  tsx: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ typescript: true, jsx: true })),
  json: () => import('@codemirror/lang-json').then((m) => m.json()),
  python: () => import('@codemirror/lang-python').then((m) => m.python()),
  go: () => import('@codemirror/lang-go').then((m) => m.go()),
  rust: () => import('@codemirror/lang-rust').then((m) => m.rust()),
  java: () => import('@codemirror/lang-java').then((m) => m.java()),
  cpp: () => import('@codemirror/lang-cpp').then((m) => m.cpp()),
  css: () => import('@codemirror/lang-css').then((m) => m.css()),
  html: () => import('@codemirror/lang-html').then((m) => m.html()),
  sql: () => import('@codemirror/lang-sql').then((m) => m.sql()),
  xml: () => import('@codemirror/lang-xml').then((m) => m.xml()),
  yaml: () => import('@codemirror/lang-yaml').then((m) => m.yaml()),
  markdown: () => import('@codemirror/lang-markdown').then((m) => m.markdown()),
  shell: legacy(() => import('@codemirror/legacy-modes/mode/shell'), (m) => m.shell),
  powershell: legacy(() => import('@codemirror/legacy-modes/mode/powershell'), (m) => m.powerShell),
  ruby: legacy(() => import('@codemirror/legacy-modes/mode/ruby'), (m) => m.ruby),
  swift: legacy(() => import('@codemirror/legacy-modes/mode/swift'), (m) => m.swift),
  lua: legacy(() => import('@codemirror/legacy-modes/mode/lua'), (m) => m.lua),
  r: legacy(() => import('@codemirror/legacy-modes/mode/r'), (m) => m.r),
  perl: legacy(() => import('@codemirror/legacy-modes/mode/perl'), (m) => m.perl),
  haskell: legacy(() => import('@codemirror/legacy-modes/mode/haskell'), (m) => m.haskell),
  clojure: legacy(() => import('@codemirror/legacy-modes/mode/clojure'), (m) => m.clojure),
  protobuf: legacy(() => import('@codemirror/legacy-modes/mode/protobuf'), (m) => m.protobuf),
  diff: legacy(() => import('@codemirror/legacy-modes/mode/diff'), (m) => m.diff),
  stex: legacy(() => import('@codemirror/legacy-modes/mode/stex'), (m) => m.stex),
  dockerfile: legacy(() => import('@codemirror/legacy-modes/mode/dockerfile'), (m) => m.dockerFile),
  groovy: legacy(() => import('@codemirror/legacy-modes/mode/groovy'), (m) => m.groovy),
  toml: legacy(() => import('@codemirror/legacy-modes/mode/toml'), (m) => m.toml),
  properties: legacy(() => import('@codemirror/legacy-modes/mode/properties'), (m) => m.properties),
  csharp: legacy(() => import('@codemirror/legacy-modes/mode/clike'), (m) => m.csharp),
  scala: legacy(() => import('@codemirror/legacy-modes/mode/clike'), (m) => m.scala),
  dart: legacy(() => import('@codemirror/legacy-modes/mode/clike'), (m) => m.dart),
}

/** The CodeMirror language for an id from `languageFor`, or null (plain text) when there is none. */
export async function loadLanguage(id: string): Promise<Extension | null> {
  const load = LOADERS[id]
  if (!load) return null
  try {
    return await load()
  } catch {
    return null
  }
}

export const KNOWN_LANGUAGES = Object.keys(LOADERS)
