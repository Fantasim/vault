import { vi } from 'vitest'

/** A stand-in for '@/lib/crypto' in component tests: instant, deterministic, no PBKDF2. Use with vi.mock. */
export function cryptoMockFactory() {
  class VaultCryptoError extends Error {
    code: string
    constructor(code: string, message?: string) {
      super(message ?? code)
      this.code = code
    }
  }
  const keys = { metaKey: 'meta', fpKey: 'fp' }
  return {
    VaultCryptoError,
    foldUsername: (s: string) => s.trim().toLowerCase(),
    preparePasswordCheck: () => Promise.resolve(),
    evaluatePassword: (pw: string) => {
      const length = [...pw].length
      const level = length >= 16 ? 4 : length >= 8 ? 2 : 0
      return { level, label: 'x', guesses: 1, length, ok: length >= 16, tips: ['Add more words: 4 or 5 unusual words with spaces work well.'] }
    },
    createAccount: vi.fn(async () => ({ kdf: { salt: 'c2FsdA', iter: 600000 }, auth: 'AUTH', wrapMaster: 'WRAP', keys })),
    startLogin: vi.fn(async () => ({ auth: 'AUTH', unlock: vi.fn(async () => keys) })),
    changePassword: vi.fn(async () => ({ oldAuth: 'OLD', kdf: { salt: 'bmV3c2FsdA', iter: 600000 }, auth: 'NEW', wrapMaster: 'WRAP2' })),
    saveKeys: vi.fn(async () => {}),
    loadKeys: vi.fn(async () => keys),
    clearKeys: vi.fn(async () => {}),
    clearLocalData: vi.fn(async () => {}),
    storedKeyOwners: vi.fn(async () => [] as string[]),
    onClearLocalData: vi.fn(() => () => {}),
  }
}
