import { create } from 'zustand'

/** What to do with photos and videos when adding them (docs/mockup D-Compress, D-Settings). */
export type SmallerPref = 'ask' | 'keep' | 'smaller'

/** Which theme to wear: follow the device, or always dark or light (docs/mockup/obsidian D-Settings "Appearance"). */
export type Appearance = 'device' | 'dark' | 'light'

const KEY = 'vault.smallerPref'
const APPEARANCE_KEY = 'vault.appearance'

export function readSmallerPref(): SmallerPref {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'keep' || v === 'smaller' ? v : 'ask'
  } catch {
    return 'ask'
  }
}

export function readAppearance(): Appearance {
  try {
    const v = localStorage.getItem(APPEARANCE_KEY)
    return v === 'dark' || v === 'light' ? v : 'device'
  } catch {
    return 'device'
  }
}

interface PrefsState {
  smaller: SmallerPref
  setSmaller: (p: SmallerPref) => void
  /** Applied to <html data-theme> by initAppearance (lib/state/appearance.ts). */
  appearance: Appearance
  setAppearance: (a: Appearance) => void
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
  appearance: readAppearance(),
  setAppearance: (appearance) => {
    try {
      localStorage.setItem(APPEARANCE_KEY, appearance)
    } catch {
      // not remembered in a private window
    }
    set({ appearance })
  },
}))
