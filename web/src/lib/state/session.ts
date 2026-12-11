import { create } from 'zustand'
import type { SessionKeys } from '@/lib/crypto'

/**
 * In-memory session state. Keys live here as non-extractable CryptoKeys; they are persisted only through the
 * crypto module's `saveKeys` (IndexedDB) and never anywhere else.
 */
interface SessionState {
  /** Keys for the signed-in member, once unlocked on this device */
  keys: SessionKeys | null
  /** The IndexedDB lookup for keys has finished (so "no keys" is a fact, not "not looked yet") */
  keysChecked: boolean
  /** Invite code read from #join=CODE, kept in memory only */
  invite: string | null
  /**
   * A QR code from another device (#device=…) is waiting to sign this device in: "pending", or "bad" when the
   * address held something that is not a code. The secret itself is never here (app/device-code.ts keeps it).
   */
  deviceCode: 'pending' | 'bad' | null
  /** Shown once after "Sign out of this device" */
  signedOut: boolean
  /** The server ended the session (401 on a normal call) */
  expired: boolean
  setKeys: (keys: SessionKeys | null) => void
  setKeysChecked: (checked: boolean) => void
  setInvite: (code: string | null) => void
  setDeviceCode: (v: 'pending' | 'bad' | null) => void
  setSignedOut: (v: boolean) => void
  setExpired: (v: boolean) => void
  reset: () => void
}

export const useSession = create<SessionState>((set) => ({
  keys: null,
  keysChecked: false,
  invite: null,
  deviceCode: null,
  signedOut: false,
  expired: false,
  setKeys: (keys) => set({ keys, keysChecked: true }),
  setKeysChecked: (keysChecked) => set({ keysChecked }),
  setInvite: (invite) => set({ invite }),
  setDeviceCode: (deviceCode) => set({ deviceCode }),
  setSignedOut: (signedOut) => set({ signedOut }),
  setExpired: (expired) => set({ expired }),
  reset: () => set({ keys: null, keysChecked: false, expired: false }),
}))
