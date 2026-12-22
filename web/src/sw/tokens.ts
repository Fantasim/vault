// The page hands the service worker what it needs to open one file; the worker forgets it after 10 minutes without
// use (PROTOCOL 7). Held in memory only: a restarted worker simply asks the page to register again.

export type StreamInfo = {
  fileId: string
  fileKey: CryptoKey
  size: number
  chunks: number
  type: string
  name: string
  /** The light copy with this id is read instead of the file (PROTOCOL 4.7): size, chunks and type are then its own. */
  light?: string
  /** A file of a shared link (PROTOCOL 4.6, 7): read through /api/s/<id>/... with the grant, without cookies. */
  share?: { id: string; grant: string }
}

export const TOKEN_TTL_MS = 10 * 60 * 1000

export class TokenRegistry {
  private entries = new Map<string, { info: StreamInfo; lastUsed: number }>()

  constructor(
    private now: () => number = () => Date.now(),
    private ttl: number = TOKEN_TTL_MS,
  ) {}

  register(token: string, info: StreamInfo): void {
    this.sweep()
    this.entries.set(token, { info, lastUsed: this.now() })
  }

  /** Looks a token up and counts it as used. Expired tokens are gone. */
  get(token: string): StreamInfo | undefined {
    const e = this.entries.get(token)
    if (!e) return undefined
    const t = this.now()
    if (t - e.lastUsed > this.ttl) {
      this.entries.delete(token)
      return undefined
    }
    e.lastUsed = t
    return e.info
  }

  renew(token: string): boolean {
    return this.get(token) !== undefined
  }

  forget(token: string): void {
    this.entries.delete(token)
  }

  /**
   * Sign-out: drops every registration of the member (the worker must not keep a member's file keys). Those of a
   * shared link stay: they hold no key of the member's, and a visitor page may be open in another tab.
   */
  clear(): void {
    for (const [k, e] of this.entries) if (!e.info.share) this.entries.delete(k)
  }

  /** A shared link's page renewed its grant: every registration of that share reads with the new one. */
  setGrant(shareId: string, grant: string): number {
    let n = 0
    for (const e of this.entries.values()) {
      if (e.info.share?.id === shareId) {
        e.info = { ...e.info, share: { id: shareId, grant } }
        n++
      }
    }
    return n
  }

  sweep(): void {
    const t = this.now()
    for (const [k, e] of this.entries) if (t - e.lastUsed > this.ttl) this.entries.delete(k)
  }

  get size(): number {
    return this.entries.size
  }
}
