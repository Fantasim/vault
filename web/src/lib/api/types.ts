// Shapes of docs/PROTOCOL.md section 6. If the server and this file disagree, the protocol wins: change it first.
// Binary values are base64url strings ("b64u"); times are Unix milliseconds; sizes are bytes.

export type Kind = 'photo' | 'video' | 'music' | 'pdf' | 'text' | 'data' | 'code' | 'archive' | 'other'

export interface Kdf {
  salt: string
  iter: number
}

export interface UserBrief {
  id: number
  username: string
  admin: boolean
  created_at?: number
}

// 6.1 Door and session
export interface StateResponse {
  user: UserBrief | null
  version: string
  /** No account exists yet: the first one becomes the admin */
  first: boolean
}
export interface JoinResponse {
  /** null = no quota (the first account) */
  quota: number | null
  first: boolean
  /** the admin's username; "" for the first account */
  inviter?: string
}
export interface RegisterBody {
  invite: string
  username: string
  kdf: Kdf
  auth: string
  wrap_master: string
}
export interface Me {
  user: UserBrief
  wrap_master: string
  kdf: Kdf
  disabled: boolean
  quota: number | null
  /** Finished files, the bin included */
  used: number
  bin: number
  /** Bytes reserved by uploads that are not finished (not shown as "used") */
  adding?: number
  session_id: string
  /** The server makes the light copies of unlocked folders by itself (4.8) */
  makes_light?: boolean
}
/** PROTOCOL 3.1: what the signed-in device sends to make a QR code work (none of it opens anything by itself) */
export interface DeviceLinkBody {
  id: string
  auth: string
  wrap: string
}
/** The state of the account's newest device link; `id` tells this device's link from a newer one */
export interface DeviceLinkState {
  open: boolean
  id?: string
  expires_at?: number
  used_at?: number
}
/** A claimed device link: the account and the master key locked for this device, plus a session (cookie) */
export interface DeviceClaim {
  me: Me
  wrap_dl: string
}
export interface ChangePasswordBody {
  old_auth: string
  kdf: Kdf
  auth: string
  wrap_master: string
}

// 6.2 Folders, files, index
export interface Folder {
  id: string
  /** "" = top level */
  parent: string
  /** encrypted name (b64u) */
  name: string
  rev: number
  /** Unlocked (4.8), and so is everything in it */
  open?: boolean
  deleted_at?: number
}
export interface FileRow {
  id: string
  folder: string
  /** size_ct: stored (encrypted) bytes */
  size: number
  chunks: number
  meta: string
  key_wrap: string
  ext: string
  kind: Kind
  thumb: boolean
  /** Its light copy (4.7): size in plain bytes */
  light?: { id: string; size: number }
  /** The server has its key: it is in an unlocked folder (4.8) */
  open?: boolean
  created_at: number
  rev: number
  deleted_at?: number
}
export interface IndexResponse {
  rev: number
  folders: Folder[]
  files: FileRow[]
  removed: { folders: string[]; files: string[] }
}
export interface MoveBody {
  files: string[]
  folders: string[]
  to: string
  /** Locked things into an unlocked folder (4.8): the password's proof and the keys of those files */
  auth?: string
  keys?: Record<string, string>
}
export interface UnlockBody {
  auth: string
  /** The folder's name, sealed again as an unlocked folder */
  name: string
  keys: Record<string, string>
}
export interface IdsBody {
  files: string[]
  folders: string[]
}
export type PurgeBody = IdsBody | { all: true }
export interface DupInfo {
  file: string
  deleted: boolean
  smaller: boolean
}
export interface CheckResponse {
  dups: Record<string, DupInfo>
}
export interface Usage {
  used: number
  quota: number | null
  bin: number
  adding?: number
  files: number
  folders: number
}

// 6.3 Uploads
export interface UploadStartBody {
  id: string
  folder: string
  /** plain bytes */
  size: number
  chunks: number
  fp: string
  src_fp?: string
  key_wrap: string
  meta: string
  ext: string
  kind: Kind
}
export interface UploadStartResponse {
  id: string
  have: number[]
  /** present when an unfinished upload with the same fp is continued */
  key_wrap?: string
  /** present on resume: bound to the id of the first attempt, keep using that id */
  meta?: string
  resume?: boolean
}
export interface UploadRow {
  id: string
  folder: string
  size: number
  chunks: number
  have: number[]
  fp: string
  key_wrap: string
  meta: string
  created_at: number
}

// 6.4 Download history ("link": read through a shared link, 4.6)
export type DownloadHow = 'single' | 'folder' | 'page' | 'link'
export interface DownloadEntry {
  at: number
  device: string
  ip: string
  how: DownloadHow
  sent: number
  size: number
  complete: boolean
  this_device: boolean
}

/** An entry of the member's newest downloads across all their files (GET /api/downloads): `file` is the file's id. */
export interface RecentDownload extends DownloadEntry {
  file: string
}

// 6.6 Sharing by link
export type ShareKind = 'file' | 'folder'
export interface ShareRowBody {
  file: string
  /** key_wrap_s */
  key_wrap: string
  /** meta_s */
  meta: string
}
export interface CreateShareBody {
  id: string
  kind: ShareKind
  root: string
  /** s_auth */
  auth: string
  /** salt_s, only with a password */
  salt?: string
  /** title_s */
  title: string
  owner_wrap: string
  expires_at?: number
  items: ShareRowBody[]
}
export interface ShareOpenEntry {
  at: number
  device: string
  ip: string
}
export interface Share {
  id: string
  kind: ShareKind
  root: string
  title: string
  owner_wrap: string
  has_password: boolean
  salt?: string
  created_at: number
  expires_at?: number
  stopped_at?: number
  /** rows it has (or had, once it ended) */
  files: number
  opens: number
  last_open?: ShareOpenEntry
  /** bytes served through it */
  sent: number
}
export interface ShareDetail extends Share {
  items: string[]
  opens_list: ShareOpenEntry[]
}
export interface UpdateShareBody {
  add: ShareRowBody[]
  remove: string[]
  title?: string
}
/** What anyone with the link may ask (no session) */
export interface ShareInfo {
  kind: ShareKind
  has_password: boolean
  salt?: string
}
export interface SharedItem {
  file: string
  /** size_ct */
  size: number
  chunks: number
  ext: string
  kind: Kind
  thumb: boolean
  key_wrap: string
  meta: string
}
export interface ShareOpened {
  grant: string
  grant_expires_at: number
  kind: ShareKind
  title: string
  expires_at?: number
  items: SharedItem[]
}

// 6.5 Admin
export interface AdminOverview {
  members: number
  paused: number
  stored: number
  service_cap: number
  box: { kind: string; total: number; used: number; price_month: number; currency: string }
  files: number
  snapshots_note: string
  vps: { thumbs: number; db: number; free_disk: number }
  last_backup: number | null
}
export interface AdminUser {
  id: number
  username: string
  admin: boolean
  created_at: number
  last_seen: number | null
  quota: number | null
  used: number
  bin: number
  files: number
  disabled: boolean
  cost_month: number
  kinds: { kind: Kind; files: number; bytes: number }[]
  exts: { ext: string; files: number; bytes: number }[]
}
export interface AdminInvite {
  code: string
  quota: number | null  // null for the first-account code made on the server
  note: string
  created_at: number
  expires_at: number
  used_by: string | null
  used_at: number | null
}
export interface AdminCache {
  limit: number
  used: number
  pieces: number
  hits: number
  misses: number
  max_file: number
  free_disk: number
  max_limit: number
}

export interface ApiErrorBody {
  error: string
  message?: string
  retry_after?: number
  /** Optional: tries left before a lock, if the server says so */
  tries_left?: number
  [extra: string]: unknown
}

// 6.7 Activity and devices
export interface ActivityDay {
  /** Days since 1 Jan 1970 at the asked offset */
  day: number
  n: number
  /** Of n: not from the asking device */
  other: number
  /** Of n: from a device that is not known (and not the asking one), or a wrong password */
  alert: number
}
export interface Device {
  id: number
  label: string
  ip: string
  first_seen: number
  last_seen: number
  this_device: boolean
  known: boolean
  signed_in: boolean
}
export interface ActivitySummary {
  days: ActivityDay[]
  devices: Device[]
  /** Wrong passwords since the member last said "It was me" */
  failed: { n: number; last_at: number; device: string; ip: string } | null
}
export type ActivityKind =
  | 'signin'
  | 'signin_failed'
  | 'password'
  | 'added'
  | 'opened'
  | 'downloaded'
  | 'deleted'
  | 'restored'
  | 'purged'
  | 'share_made'
  | 'share_stopped'
  | 'share_opened'
  | 'unlocked'
  | 'locked'
export interface ActivityEvent {
  id: number
  at: number
  last_at: number
  kind: ActivityKind
  n: number
  /** Up to 30 file ids */
  files: string[]
  device_id: number
  device: string
  ip: string
  this_device: boolean
  known: boolean
}
