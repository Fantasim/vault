import { useEffect, useState } from 'react'
import { create } from 'zustand'

/** True while the browser says it has a connection. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

/** "A new version of Vault is ready": the service worker layer calls `offer(reload)` when an update waits. */
interface UpdateState {
  reload: (() => void) | null
  offer: (reload: () => void) => void
  dismiss: () => void
}
export const useAppUpdate = create<UpdateState>((set) => ({
  reload: null,
  offer: (reload) => set({ reload }),
  dismiss: () => set({ reload: null }),
}))

/** The browser's "install" prompt (Chrome and Edge), captured so Settings can offer an Install button. */
interface InstallState {
  prompt: (() => Promise<void>) | null
  installed: boolean
  set: (v: Partial<Pick<InstallState, 'prompt' | 'installed'>>) => void
}
export const useInstall = create<InstallState>((set) => ({
  prompt: null,
  installed: typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches === true,
  set: (v) => set(v),
}))

/** Can this browser lock files at all? WebCrypto and IndexedDB are both required (docs/mockup D-GettingIn). */
export function browserSupportsVault(): boolean {
  try {
    return (
      typeof crypto !== 'undefined' &&
      typeof crypto.subtle?.importKey === 'function' &&
      typeof indexedDB !== 'undefined'
    )
  } catch {
    return false
  }
}
