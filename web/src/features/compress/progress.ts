// Progress of "Making smaller", readable by the upload panel (written by the FILES work) as well as by the dialog.
//
//   import { useMakeSmaller, progressKey } from '@/features/compress/progress'
//   const item = useMakeSmaller((s) => s.items[progressKey(file)])   // file = the ORIGINAL File of an entry
//   item?.stage  // 'waiting' | 'making' | 'done' | 'kept'
//   item?.pct    // 0 to 100 while 'making'
//   item?.from   // original bytes;  item?.to  // bytes after, when 'done'
//   item?.note   // plain words for 'kept', e.g. "No real gain, keeping the original"
//
// The pre-add step finishes all of its work before the upload engine starts (the contract in
// features/upload/pre-add.ts), so these rows are only live while the member is still in the "making smaller" step.
import { create } from 'zustand'

export type MakeSmallerStage = 'waiting' | 'making' | 'done' | 'kept'

export interface MakeSmallerItem {
  name: string
  stage: MakeSmallerStage
  pct: number
  from: number
  to?: number
  note?: string
}

interface State {
  items: Record<string, MakeSmallerItem>
  set: (key: string, patch: Partial<MakeSmallerItem>) => void
  clear: () => void
}

/** Same key for the same picked file (name, size and modified time). */
export function progressKey(file: { name: string; size: number; lastModified: number }): string {
  return `${file.name}\u0000${file.size}\u0000${file.lastModified}`
}

export const useMakeSmaller = create<State>((set) => ({
  items: {},
  set: (key, patch) =>
    set((s) => {
      const prev: MakeSmallerItem = s.items[key] ?? { name: patch.name ?? '', stage: 'waiting', pct: 0, from: patch.from ?? 0 }
      return { items: { ...s.items, [key]: { ...prev, ...patch } } }
    }),
  clear: () => set({ items: {} }),
}))
