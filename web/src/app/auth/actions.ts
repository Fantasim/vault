import {
  clearLocalData,
  createAccount,
  foldUsername,
  openDeviceLink,
  saveKeys,
  startLogin,
  storedKeyOwners,
  type SessionKeys,
} from '@/lib/crypto'
import { api, qk, type Me } from '@/lib/api'
import { useSession } from '@/lib/state'
import { queryClient } from '@/app/query'

function signedIn(me: Me) {
  queryClient.setQueryData(qk.me, me)
  useSession.setState({ signedOut: false, expired: false, invite: null })
  return queryClient.invalidateQueries({ queryKey: qk.state })
}

/**
 * Removes everything this device kept for whoever was signed in: keys (here, in IndexedDB and in the file reader),
 * the file list and its cache, the remembered figures, and what the screens hold in memory. It always finishes the
 * in-memory part, even when a piece of device storage refuses to clear.
 */
export async function wipeThisDevice(): Promise<void> {
  try {
    await clearLocalData()
  } catch (e) {
    console.error('Could not clear everything this device kept', e instanceof Error ? e.message : '')
  } finally {
    queryClient.clear()
    useSession.getState().reset()
  }
}

/** The server says the session is over (a 401 on a normal call): the keys must not outlive it on this device. */
export async function sessionEnded(): Promise<void> {
  await wipeThisDevice()
  useSession.getState().setExpired(true)
  void queryClient.invalidateQueries({ queryKey: qk.state })
}

/** A different member signing in on a device that still holds someone else's keys starts from a clean device. */
async function forgetOtherMembers(userId: string): Promise<void> {
  let owners: string[] = []
  try {
    owners = await storedKeyOwners()
  } catch {
    // Unreadable storage: nothing to compare with; saveKeys below will fail loudly if it is really broken.
  }
  if (owners.some((id) => id !== userId)) await wipeThisDevice()
}

/** Sign up with an invite (or the first-account code): keys are made here and only locked material is sent. */
export async function signUp(input: { username: string; password: string; invite: string }): Promise<Me> {
  const username = foldUsername(input.username)
  const acc = await createAccount(username, input.password)
  const me = await api.register({
    invite: input.invite,
    username,
    kdf: acc.kdf,
    auth: acc.auth,
    wrap_master: acc.wrapMaster,
  })
  await forgetOtherMembers(String(me.user.id))
  await saveKeys(String(me.user.id), acc.keys)
  useSession.getState().setKeys(acc.keys)
  await signedIn(me)
  return me
}

/** Sign in (also used to unlock this device when the session cookie is still good but the keys are gone). */
export async function signIn(input: { username: string; password: string }): Promise<Me> {
  const username = foldUsername(input.username)
  const kdf = await api.kdf(username)
  const login = await startLogin(username, input.password, kdf)
  const me = await api.login(username, login.auth)
  const keys = await login.unlock(me.wrap_master)
  await forgetOtherMembers(String(me.user.id))
  await saveKeys(String(me.user.id), keys)
  useSession.getState().setKeys(keys)
  await signedIn(me)
  return me
}

/**
 * Claim a QR code from another device (PROTOCOL 3.1): claim the link with what the code derives and open the master key
 * it returns. Nothing is kept yet: the keys stay with the caller until the person confirms the account the code
 * opened (acceptCode) or refuses it (refuseCode). The secret is the caller's to wipe.
 */
export async function claimWithCode(secret: Uint8Array): Promise<{ me: Me; keys: SessionKeys }> {
  const link = await openDeviceLink(secret)
  const out = await api.claimDeviceLink(link.id, link.auth)
  try {
    return { me: out.me, keys: await link.unlock(out.wrap_dl, out.me.user.username) }
  } catch (e) {
    // The server opened a session but what came back does not open: do not stay half signed in.
    try {
      await api.logout()
    } catch {
      // Offline: the session cookie stays, but without keys the device shows the sign-in form anyway.
    }
    throw e
  }
}

/** "Continue": keep the keys exactly as a normal sign-in does, and open the app. */
export async function acceptCode(claimed: { me: Me; keys: SessionKeys }): Promise<void> {
  await forgetOtherMembers(String(claimed.me.user.id))
  await saveKeys(String(claimed.me.user.id), claimed.keys)
  useSession.getState().setKeys(claimed.keys)
  await signedIn(claimed.me)
}

/** "This is not me": end the session the code opened and remove everything this device kept. */
export async function refuseCode(): Promise<void> {
  try {
    await api.logout()
  } catch {
    // Offline: the keys still go (they were never stored).
  }
  await wipeThisDevice()
  try {
    await queryClient.invalidateQueries({ queryKey: qk.state })
  } catch {
    // The sign-in form shows anyway.
  }
}

/** Before a code signs in someone else: end this device's session and remove what it kept, as "Sign out" does. */
export async function signOutForCode(): Promise<void> {
  try {
    await api.logout()
  } catch {
    // Offline: the keys still go.
  }
  await wipeThisDevice()
}

/** "Sign out of this device": ends the session, removes keys and everything else this device kept. */
export async function signOut(): Promise<void> {
  try {
    await api.logout()
  } catch {
    // Offline: the keys still go, which is what protects this device.
  }
  try {
    await wipeThisDevice()
  } finally {
    useSession.getState().setSignedOut(true)
    try {
      await queryClient.invalidateQueries({ queryKey: qk.state })
    } catch {
      // The sign-in form shows anyway.
    }
  }
}
