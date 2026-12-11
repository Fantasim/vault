import { create } from 'zustand'

export type ViewMode = 'grid' | 'list'

/** Small UI state shared across screens: grid or list, and the current selection of files and folders. */
interface UiState {
  viewMode: ViewMode
  setViewMode: (m: ViewMode) => void
  /** Selected ids (files and folders share one id space: 22-character random ids) */
  selected: ReadonlySet<string>
  toggleSelected: (id: string) => void
  selectMany: (ids: string[]) => void
  clearSelection: () => void
  /** A file the folder screen should highlight (select and scroll to) when it opens: "Show in folder" from the viewer */
  reveal: string | null
  setReveal: (id: string | null) => void
}

const KEY = 'vault.viewMode'

function readMode(): ViewMode {
  try {
    return localStorage.getItem(KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}

export const useUi = create<UiState>((set) => ({
  viewMode: readMode(),
  setViewMode: (viewMode) => {
    try {
      localStorage.setItem(KEY, viewMode)
    } catch {
      // private window: the choice just is not remembered
    }
    set({ viewMode })
  },
  selected: new Set<string>(),
  toggleSelected: (id) =>
    set((s) => {
      const next = new Set(s.selected)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return { selected: next }
    }),
  selectMany: (ids) => set({ selected: new Set(ids) }),
  clearSelection: () => set({ selected: new Set<string>() }),
  reveal: null,
  setReveal: (reveal) => set({ reveal }),
}))
