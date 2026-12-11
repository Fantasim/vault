import { create } from 'zustand'
import type { Kind } from '@/components/ui/kinds'

/** Where one file is on its way in. */
export type UploadState =
  | 'queued' // waiting for its turn to be checked
  | 'checking' // reading it once to see whether it is already here
  | 'smaller' // being made smaller (the compress feature sets this)
  | 'ready' // checked, waiting for a free slot to send
  | 'sending' // locking and sending
  | 'paused' // no connection; continues on its own
  | 'done'
  | 'duplicate' // already in the vault
  | 'in-bin' // the same file is in Recently deleted
  | 'too-big' // over 20 GB
  | 'no-space' // does not fit in the member's space
  | 'error'
  | 'skipped' // the person chose to leave it out

export const TERMINAL: ReadonlySet<UploadState> = new Set(['done', 'duplicate', 'in-bin', 'too-big', 'no-space', 'error', 'skipped'])

export interface UploadItem {
  id: string
  batch: string
  name: string
  size: number
  kind: Kind
  /** Folder it goes into (may be created while the batch runs) */
  folderId: string
  /** Folder path shown in the panel, e.g. "Family › Summer 2026" */
  where: string
  state: UploadState
  /** Plain bytes locked and sent so far (including pieces the server already had) */
  sent: number
  /** Checking progress 0..1 while the state is "checking" */
  checked: number
  /** True when this continues an unfinished upload */
  continued: boolean
  smaller: boolean
  message?: string
  /** For duplicates: the file already in the vault */
  dupFile?: string
  /** For videos over 20 GB: the compress feature can offer to make it smaller */
  canShrink?: boolean
  /** Set when done: the id of the new file */
  fileId?: string
  /** When the state or a progress figure last changed (ms): a row that sits still for 30 s says "Still working…" */
  progressAt?: number
}

export interface Notice {
  kind: 'paused-account' | 'service-full'
}

/** Questions the engine asks the person and waits for. */
export type Ask =
  | { id: string; kind: 'clash'; names: string[]; folder: string; resolve: (keepBoth: boolean) => void }
  | { id: string; kind: 'no-space'; needed: number; left: number; used: number; quota: number; resolve: (v: 'fit' | 'cancel') => void }
  | {
      id: string
      kind: 'folder'
      name: string
      /** how many folders were dropped (names above) */
      tops: number
      /** folders inside them */
      folders: number
      files: number
      bytes: number
      into: string
      sample: string
      resolve: (ok: boolean) => void
    }

export interface UploadStore {
  items: UploadItem[]
  /** The panel is expanded (otherwise a small pill) */
  open: boolean
  /** "Pause all" */
  paused: boolean
  notice: Notice | null
  asks: Ask[]
  /** Bytes per second, averaged over the last few seconds */
  speed: number
  /** Where "Show in folder" goes */
  lastFolder: string
  unfinished: number
  setOpen: (v: boolean) => void
  setPaused: (v: boolean) => void
  setNotice: (n: Notice | null) => void
  add: (items: UploadItem[]) => void
  patch: (id: string, p: Partial<UploadItem>) => void
  patchMany: (ids: string[], p: Partial<UploadItem>) => void
  setSpeed: (v: number) => void
  setUnfinished: (n: number) => void
  pushAsk: (a: Ask) => void
  popAsk: (id: string) => void
  /** Removes finished items (the "Close" button). Active ones stay. */
  clearFinished: () => void
  setLastFolder: (id: string) => void
  reset: () => void
}

/** Does this change mean the file moved on (a new state or more done)? */
const moved = (p: Partial<UploadItem>) => 'state' in p || 'sent' in p || 'checked' in p

const empty = () => ({
  items: [] as UploadItem[],
  open: false,
  paused: false,
  notice: null as Notice | null,
  asks: [] as Ask[],
  speed: 0,
  lastFolder: '',
  unfinished: 0,
})

export const useUploads = create<UploadStore>((set) => ({
  ...empty(),
  setOpen: (open) => set({ open }),
  setPaused: (paused) => set({ paused }),
  setNotice: (notice) => set({ notice }),
  add: (items) => set((s) => ({ items: [...s.items, ...items.map((i) => ({ ...i, progressAt: Date.now() }))], open: true })),
  patch: (id, p) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...p, progressAt: moved(p) ? Date.now() : i.progressAt } : i)) })),
  patchMany: (ids, p) => {
    const set_ = new Set(ids)
    set((s) => ({ items: s.items.map((i) => (set_.has(i.id) ? { ...i, ...p, progressAt: moved(p) ? Date.now() : i.progressAt } : i)) }))
  },
  setSpeed: (speed) => set({ speed }),
  setUnfinished: (unfinished) => set({ unfinished }),
  pushAsk: (a) => set((s) => ({ asks: [...s.asks, a] })),
  popAsk: (id) => set((s) => ({ asks: s.asks.filter((a) => a.id !== id) })),
  clearFinished: () => set((s) => ({ items: s.items.filter((i) => !TERMINAL.has(i.state)) })),
  setLastFolder: (lastFolder) => set({ lastFolder }),
  reset: () => set(empty()),
}))

export interface BatchSummary {
  total: number
  active: number
  done: number
  duplicates: number
  inBin: number
  tooBig: number
  noSpace: number
  errors: number
  skipped: number
  bytesTotal: number
  bytesSent: number
  bytesDone: number
}

export function summarize(items: UploadItem[]): BatchSummary {
  const s: BatchSummary = {
    total: items.length,
    active: 0,
    done: 0,
    duplicates: 0,
    inBin: 0,
    tooBig: 0,
    noSpace: 0,
    errors: 0,
    skipped: 0,
    bytesTotal: 0,
    bytesSent: 0,
    bytesDone: 0,
  }
  for (const i of items) {
    switch (i.state) {
      case 'done':
        s.done++
        s.bytesDone += i.size
        break
      case 'duplicate':
        s.duplicates++
        break
      case 'in-bin':
        s.inBin++
        break
      case 'too-big':
        s.tooBig++
        break
      case 'no-space':
        s.noSpace++
        break
      case 'error':
        s.errors++
        break
      case 'skipped':
        s.skipped++
        break
      default:
        s.active++
        s.bytesTotal += i.size
        s.bytesSent += i.sent
    }
  }
  return s
}
