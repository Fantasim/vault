import { create } from 'zustand'
import type { LibFile, LibFolder } from '@/features/library/types'

export type Item = { kind: 'file'; file: LibFile } | { kind: 'folder'; folder: LibFolder }

export type DialogState =
  | { type: 'new-folder'; parent: string; onCreated?: (f: LibFolder) => void }
  | { type: 'rename'; item: Item }
  | { type: 'move'; files: string[]; folders: string[] }
  | { type: 'delete'; files: string[]; folders: string[] }
  /** The phone's "what do you want to do with this file" sheet */
  | { type: 'actions'; item: Item }
  | { type: 'add' }

export interface ClashAsk {
  names: string[]
  where: string
  resolve: (keepBoth: boolean) => void
}

interface DialogsStore {
  main: DialogState | null
  clash: ClashAsk | null
  open: (d: DialogState) => void
  close: () => void
  setClash: (c: ClashAsk | null) => void
}

export const useDialogs = create<DialogsStore>((set) => ({
  main: null,
  clash: null,
  open: (main) => set({ main }),
  close: () => set({ main: null }),
  setClash: (clash) => set({ clash }),
}))

export const openDialog = (d: DialogState) => useDialogs.getState().open(d)
export const closeDialog = () => useDialogs.getState().close()

/** "There is already a Budget.csv here." Resolves true for "Keep both", false for "Cancel". */
export function askClash(names: string[], where: string): Promise<boolean> {
  return new Promise((resolve) => useDialogs.getState().setClash({ names, where, resolve }))
}
