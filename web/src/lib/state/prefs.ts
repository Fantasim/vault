import { create } from 'zustand'

/** What to do with photos and videos when adding them (docs/mockup D-Compress, D-Settings). */
export type SmallerPref = 'ask' | 'keep' | 'smaller'

const KEY = 'vault.smallerPref'

export function readSmallerPref(): SmallerPref {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'keep' || v === 'smaller' ? v : 'ask'
  } catch {
    return 'ask'
  }
}

interface PrefsState {
  smaller: SmallerPref
  setSmaller: (p: SmallerPref) => void
}

export const usePrefs = create<PrefsState>((set) => ({
  smaller: readSmallerPref(),
  setSmaller: (smaller) => {
    try {
      localStorage.setItem(KEY, smaller)
    } catch {
      // not remembered in a private window
    }
    set({ smaller })
  },
}))
