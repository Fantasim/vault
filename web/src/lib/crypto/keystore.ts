// Session keys live in IndexedDB as non-extractable CryptoKeys, so a reload or a new tab does not ask for the
// password again. "Sign out of this device" deletes them (PROTOCOL 3).

import { openDB } from 'idb'
import type { SessionKeys } from './account'

const DB = 'vault-keys'
const STORE = 'keys'

function db() {
  return openDB(DB, 1, {
    upgrade(d) {
      d.createObjectStore(STORE)
    },
  })
}

export async function saveKeys(userId: string, keys: SessionKeys): Promise<void> {
  const d = await db()
  try {
    await d.put(STORE, { metaKey: keys.metaKey, fpKey: keys.fpKey }, userId)
  } finally {
    d.close()
  }
}

export async function loadKeys(userId: string): Promise<SessionKeys | null> {
  const d = await db()
  try {
    const v = (await d.get(STORE, userId)) as Partial<SessionKeys> | undefined
    if (!v || !v.metaKey || !v.fpKey) return null
    return { metaKey: v.metaKey, fpKey: v.fpKey }
  } finally {
    d.close()
  }
}

/** Ids of the members whose keys this device holds (normally zero or one). */
export async function storedKeyOwners(): Promise<string[]> {
  const d = await db()
  try {
    return (await d.getAllKeys(STORE)).map(String)
  } finally {
    d.close()
  }
}

export async function clearKeys(): Promise<void> {
  const d = await db()
  try {
    await d.clear(STORE)
  } finally {
    d.close()
  }
}

type Hook = () => void | Promise<void>
const hooks = new Set<Hook>()

/** Other modules (the index cache, the upload queue) register what must go when someone signs out. */
export function onClearLocalData(fn: Hook): () => void {
  hooks.add(fn)
  return () => hooks.delete(fn)
}

/** Everything this device keeps for the signed-in member: keys first, then whatever else registered. */
export async function clearLocalData(): Promise<void> {
  // Keys go first and independently: one hook failing must never leave them behind.
  const results = await Promise.allSettled([clearKeys(), ...[...hooks].map((h) => h())])
  const failed = results.find((r) => r.status === 'rejected')
  if (failed && failed.status === 'rejected') throw failed.reason
}
