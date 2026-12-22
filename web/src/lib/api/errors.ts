import { ApiError } from './client'

/** Plain words for every error code of docs/PROTOCOL.md. Errors say what happened and what to do. */
const MESSAGES: Record<string, string> = {
  network: "Couldn't reach Vault. Try again.",
  server: "Couldn't reach Vault. Try again.",
  error: 'Something went wrong. Try again.',
  unauthorized: 'Please sign in again.',
  not_found: "That isn't here any more.",
  bad_login: 'Wrong name or password.',
  slow_down: 'Too many tries. Wait a little and try again.',
  bad_invite: 'This invite has expired or was already used. Ask Louis for a new one.',
  bad_device_link: 'This code no longer works.',
  bad_share: 'This link no longer works.',
  bad_share_proof: 'That password does not open this link.',
  bad_grant: 'Open the link again.',
  too_many: 'You have too many shared links. Stop one you no longer need.',
  ended: 'This link was stopped or has run out.',
  name_taken: 'Someone already uses this name. Try another.',
  exists: 'That already exists.',
  keys_needed: 'That folder was unlocked a moment ago. Try again.',
  inside_unlocked: 'The folder it is in is unlocked. Lock that one, or move this one out.',
  cycle: "A folder can't go inside itself.",
  duplicate: 'You already have this file.',
  incomplete: 'Some pieces did not arrive. Add the file again to continue.',
  bad_chunk: 'A piece of the file was damaged on the way. Try again.',
  storage_down: "Vault can't reach where the files are kept right now. Try again in a minute.",
  quota_full: 'Your space is full. Delete files or ask Louis for more.',
  service_full: 'Vault is full, so nobody can add files right now. Ask Louis to make room.',
  too_big: 'This file is bigger than 20 GB, the most Vault accepts.',
  account_disabled: "Louis paused your account. You can still open, download, rename, move and delete your files, but you can't add new ones.",
  quota_lower: 'Space can only go up.',
  quota_small: 'At least 100 MB.',
  cache_too_big: 'That is more than the free disk allows.',
  cache_too_small: 'At least 1 GB.',
}

export function messageForCode(code: string): string {
  return MESSAGES[code] ?? MESSAGES.error!
}

/** The sentence to show for any thrown value. */
export function messageFor(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'slow_down' && err.retryAfter) return lockedMessage(err.retryAfter)
    return messageForCode(err.code)
  }
  return MESSAGES.error!
}

/** "Try again at 14:32" for a lock of `seconds`. */
export function retryClock(seconds: number, now = Date.now()): string {
  const d = new Date(now + seconds * 1000)
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function lockedMessage(seconds: number): string {
  return `Too many tries. Try again at ${retryClock(seconds)}.`
}

/** Sign-in failure text, with the tries left when the server tells us. */
export function loginMessage(err: unknown): string {
  if (err instanceof ApiError && err.code === 'bad_login') {
    const left = err.body?.tries_left
    if (typeof left !== 'number') return 'Wrong name or password.'
    // The server locks from the 5th failure on, for a minute first and longer each time (PROTOCOL 6.1).
    return left > 0
      ? `Wrong name or password. ${left} ${left === 1 ? 'try' : 'tries'} left before a pause.`
      : 'Wrong name or password. Signing in is paused for a little while: try again in a minute.'
  }
  return messageFor(err)
}
