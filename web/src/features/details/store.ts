import { create } from 'zustand'
import type { LibFile } from '@/features/library/types'

interface DetailsStore {
  fileId: string | null
  /** True while the folder screen shows the panel in its right column (then the floating one stays away) */
  inline: boolean
  open: (id: string) => void
  close: () => void
  setInline: (inline: boolean) => void
}

export const useDetails = create<DetailsStore>((set) => ({
  fileId: null,
  inline: false,
  open: (fileId) => set({ fileId }),
  close: () => set({ fileId: null }),
  setInline: (inline) => set({ inline }),
}))

/** Opens the Details panel (kind, size, added, folder, last downloads) for a file. The viewers use this too. */
export function openDetails(file: Pick<LibFile, 'id'>): void {
  useDetails.getState().open(file.id)
}
