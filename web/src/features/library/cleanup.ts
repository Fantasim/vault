import { onClearLocalData } from '@/lib/crypto'

// Everything this feature keeps for the signed-in member (the index copy, keys, thumbnail URLs) goes when they sign out.
const fns = new Set<() => void | Promise<void>>()
let hooked = false

/** Registers something to clear on sign-out. */
export function onSignOut(fn: () => void | Promise<void>): void {
  fns.add(fn)
}

/** Hooks the registered functions into the crypto module's sign-out. Called when the library starts. */
export function hookSignOut(): void {
  if (hooked) return
  hooked = true
  try {
    onClearLocalData(async () => {
      await Promise.allSettled([...fns].map((f) => f()))
    })
  } catch {
    // a test double without the hook
  }
}
