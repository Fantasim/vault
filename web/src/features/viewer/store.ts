import { create } from 'zustand'

// The files grid, search results, Photos and Music call useViewer.getState().open(...).
// <ViewerHost /> (src/features/viewer/ViewerHost.tsx, mounted once in the app shell) shows the right viewer.
export interface ViewerState {
  fileIds: string[] // the sequence the user can step through (the folder's files, or the Photos list)
  index: number
  open(fileIds: string[], index: number): void
  close(): void
  step(delta: number): void
}

export const useViewer = create<ViewerState>((set, get) => ({
  fileIds: [],
  index: -1,
  open: (fileIds, index) => set({ fileIds, index }),
  close: () => set({ fileIds: [], index: -1 }),
  step: (delta) => {
    const { fileIds, index } = get()
    const next = index + delta
    if (next >= 0 && next < fileIds.length) set({ index: next })
  },
}))
