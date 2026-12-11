// The page hands the service worker what it needs to open one file; the worker forgets it after 10 minutes without
// use (PROTOCOL 7). Held in memory only: a restarted worker simply asks the page to register again.

export type StreamInfo = {
  fileId: string
  fileKey: CryptoKey
  size: number
  chunks: number
  type: string
  name: string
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

  /** Drops every registration (sign-out: the worker must not keep a member's file keys). */
  clear(): void {
    this.entries.clear()
  }

  sweep(): void {
    const t = this.now()
    for (const [k, e] of this.entries) if (t - e.lastUsed > this.ttl) this.entries.delete(k)
  }

  get size(): number {
    return this.entries.size
  }
}
