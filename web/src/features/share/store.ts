import { create } from 'zustand'
import type { ShareTarget } from './model'

// The Share dialog is opened from the item menu, the selection bar, the viewer and Details; it is mounted once with
// the other dialogs (features/files/hosts.tsx), so every place only says which item.
export const useShareDialog = create<{ target: ShareTarget | null; close(): void }>((set) => ({
  target: null,
  close: () => set({ target: null }),
}))

export function openShare(target: ShareTarget): void {
  useShareDialog.setState({ target })
}
