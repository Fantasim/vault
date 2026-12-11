/**
 * A tiny in-memory LRU of decrypted chunks, so a video element's repeated Range requests do not decrypt twice. It also
 * remembers the chunks being fetched right now: PDF.js and video elements ask for several ranges of the same 4 MiB
 * chunk at once, and they all wait for one fetch and one decrypt instead of each starting their own.
 */
export class ChunkCache {
  private map = new Map<string, Uint8Array>()
  private loading = new Map<string, Promise<Uint8Array>>()
  /** Bumped by clear(): a load that started before a sign-out must not put its chunk back afterwards. */
  private generation = 0

  constructor(private max = 8) {}

  get(key: string): Uint8Array | undefined {
    const v = this.map.get(key)
    if (v) {
      this.map.delete(key)
      this.map.set(key, v)
    }
    return v
  }

  set(key: string, value: Uint8Array): void {
    this.map.delete(key)
    this.map.set(key, value)
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value
      if (oldest === undefined) break
      this.map.delete(oldest)
    }
  }

  /** The cached chunk, the load already under way for it, or a new load (kept once it succeeds). */
  load(key: string, loader: () => Promise<Uint8Array>): Promise<Uint8Array> {
    const hit = this.get(key)
    if (hit) return Promise.resolve(hit)
    let p = this.loading.get(key)
    if (p) return p
    const gen = this.generation
    p = loader().then(
      (plain) => {
        if (gen === this.generation) {
          this.loading.delete(key)
          this.set(key, plain)
        }
        return plain
      },
      (e: unknown) => {
        if (gen === this.generation) this.loading.delete(key)
        throw e
      },
    )
    this.loading.set(key, p)
    return p
  }

  clear(): void {
    this.map.clear()
    this.loading.clear()
    this.generation++
  }

  get size(): number {
    return this.map.size
  }
}
