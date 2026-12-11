import { create } from 'zustand'

/**
 * Numbers the shell shows next to navigation items, and which sections have anything in them. The files feature
 * (which owns the decrypted index) sets them; the shell only reads.
 */
interface CountsState {
  /** False until the library has been read once (from this device or the server): until then nothing is hidden */
  known: boolean
  /** Items in Recently deleted */
  bin: number
  photos: number
  videos: number
  /** Audio tracks */
  music: number
  set: (c: Partial<Omit<CountsState, 'set' | 'setBin'>>) => void
  setBin: (n: number) => void
}

export const useCounts = create<CountsState>((set) => ({
  known: false,
  bin: 0,
  photos: 0,
  videos: 0,
  music: 0,
  set: (c) => set(c),
  setBin: (bin) => set({ bin }),
}))
