import { create } from 'zustand'
import type { LibFile } from '@/features/library/types'

interface DetailsStore {
  fileId: string | null
  open: (id: string) => void
  close: () => void
}

export const useDetails = create<DetailsStore>((set) => ({
  fileId: null,
  open: (fileId) => set({ fileId }),
  close: () => set({ fileId: null }),
}))

/** Opens the Details panel (kind, size, added, folder, last downloads) for a file. The viewers use this too. */
export function openDetails(file: Pick<LibFile, 'id'>): void {
  useDetails.getState().open(file.id)
}
