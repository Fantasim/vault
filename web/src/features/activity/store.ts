import { create } from 'zustand'

/** The day picked on a calendar (null: every day). The home panel sets it before it opens the Activity page. */
export const useActivityDay = create<{ day: number | null; set: (day: number | null) => void }>((set) => ({
  day: null,
  set: (day) => set({ day }),
}))
