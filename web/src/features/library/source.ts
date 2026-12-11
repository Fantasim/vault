// Where the library reads file data from. Normally the member's own routes (session cookie, the member's keys). On the
// page of a shared link (/s/<id>, features/share-visit) the visitor has no account: the same readers and viewers then
// read through the share (PROTOCOL 4.6, 6.6) with its grant, and each file's key comes from the share's rows. The two
// never meet: the visitor page is its own page load and never starts the member's library.

export interface ShareSource {
  /** The share's id (the part of the link before the #) */
  id: string
  /** The current grant (the page renews it before it runs out) */
  grant(): string
  /** The file's key, opened from its key_wrap_s with the link's key (non-extractable) */
  fileKey(fileId: string): Promise<CryptoKey>
  /** A chunk of a shared file (locked), with the download intent for a save */
  chunk(fileId: string, i: number, o: { download?: boolean; signal?: AbortSignal }): Promise<ArrayBuffer>
  /** A shared file's locked thumbnail */
  thumb(fileId: string, signal?: AbortSignal): Promise<ArrayBuffer>
}

let source: ShareSource | null = null

/** The visitor page sets this once, before showing anything; nothing else does. */
export function setShareSource(s: ShareSource | null): void {
  source = s
}

/** The shared link being read, or null in the member's app. */
export function shareSource(): ShareSource | null {
  return source
}
