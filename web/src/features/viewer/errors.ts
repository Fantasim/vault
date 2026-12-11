// What went wrong while opening a file, in the words people read (docs/mockup/SPEC.md "Words").

export type OpenProblem = 'damaged' | 'unreachable' | 'expired' | 'signin' | 'other'

export const PROBLEM_TEXT: Record<OpenProblem, { title: string; body: string; retry: boolean }> = {
  damaged: {
    title: "This file couldn't be checked",
    body: 'This file failed its check: part of it was changed or damaged. Download it to try anyway, or ask Louis.',
    retry: false,
  },
  unreachable: {
    title: 'Not reachable right now',
    body: "Couldn't reach where your files are kept. Check your connection and try again.",
    retry: true,
  },
  expired: { title: 'Opening again', body: 'This file needs to be opened again.', retry: true },
  signin: { title: 'Please sign in again', body: 'Your session ended. Sign in again to open this file.', retry: false },
  other: { title: "Couldn't open this file", body: "Couldn't open this file. Try again.", retry: true },
}

/** HTTP status from the file reader (service worker, PROTOCOL 7) to a problem. */
export function problemForStatus(status: number): OpenProblem {
  if (status === 422) return 'damaged'
  if (status === 401 || status === 403) return 'signin'
  if (status === 404) return 'expired'
  if (status === 502 || status === 503 || status === 504 || status === 429 || status === 0) return 'unreachable'
  return 'other'
}

export class OpenError extends Error {
  constructor(
    public problem: OpenProblem,
    message?: string,
  ) {
    super(message ?? PROBLEM_TEXT[problem].body)
    this.name = 'OpenError'
  }
}

/** Asks the file reader for the first byte to learn why an element (video, image, PDF) failed. */
export async function probeProblem(url: string, signal?: AbortSignal): Promise<OpenProblem> {
  try {
    const r = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal })
    if (r.ok || r.status === 206) return 'other'
    return problemForStatus(r.status)
  } catch {
    return 'unreachable'
  }
}

export function problemOf(e: unknown): OpenProblem {
  if (e instanceof OpenError) return e.problem
  if (e instanceof Error && e.name === 'StreamUnavailableError') return 'expired'
  if (e instanceof TypeError) return 'unreachable' // fetch failed
  return 'other'
}
