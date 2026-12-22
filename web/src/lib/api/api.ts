import { del, get, patch, post, putRaw, request, type PutRawOptions } from './client'
import type {
  ActivityEvent,
  ActivitySummary,
  AdminCache,
  AdminInvite,
  AdminOverview,
  AdminUser,
  ChangePasswordBody,
  CreateShareBody,
  Share,
  ShareDetail,
  UnlockBody,
  UpdateShareBody,
  CheckResponse,
  DeviceClaim,
  DeviceLinkBody,
  DeviceLinkState,
  DownloadEntry,
  RecentDownload,
  FileRow,
  Folder,
  IdsBody,
  IndexResponse,
  JoinResponse,
  Kdf,
  Me,
  MoveBody,
  PurgeBody,
  RegisterBody,
  StateResponse,
  UploadRow,
  UploadStartBody,
  UploadStartResponse,
  Usage,
} from './types'

const enc = encodeURIComponent

/** Every endpoint of docs/PROTOCOL.md section 6, typed. Paths are same-origin. */
export const api = {
  // 6.1 Door and session
  state: () => get<StateResponse>('/api/state', { auth: true }),
  join: (code: string) => post<JoinResponse>('/api/join', { code }, { auth: true }),
  kdf: (username: string) => get<Kdf>(`/api/kdf?username=${enc(username)}`, { auth: true }),
  register: (body: RegisterBody) => post<Me>('/api/register', body, { auth: true }),
  login: (username: string, auth: string) => post<Me>('/api/login', { username, auth }, { auth: true }),
  logout: () => post('/api/logout', undefined, { auth: true }),
  me: () => get<Me>('/api/me'),
  changePassword: (body: ChangePasswordBody) => post('/api/me/password', body),
  // 3.1 Signing in on another device with a QR code
  createDeviceLink: (body: DeviceLinkBody) => post<{ expires_at: number }>('/api/me/device-link', body),
  deviceLinkState: () => get<DeviceLinkState>('/api/me/device-link'),
  cancelDeviceLink: () => del('/api/me/device-link'),
  /** The page is going away with a code on screen: cancel it with a request that outlives the page. */
  cancelDeviceLinkOnLeave: () => {
    void globalThis
      .fetch('/api/me/device-link', { method: 'DELETE', headers: { 'X-Vault': '1' }, credentials: 'same-origin', keepalive: true })
      .catch(() => undefined)
  },
  claimDeviceLink: (id: string, auth: string) => post<DeviceClaim>('/api/device-link/claim', { id, auth }, { auth: true }),

  // 6.2 Folders, files, index
  index: (since = 0) => get<IndexResponse>(`/api/index?since=${since}`),
  createFolder: (body: { id: string; parent: string; name: string; open?: boolean }) => post<Folder>('/api/folders', body),
  renameFolder: (id: string, name: string) => patch(`/api/folders/${enc(id)}`, { name }),
  /** With `rev`, refused (`changed`) when the file was changed since that rev. */
  renameFile: (id: string, meta: string, rev?: number) => patch(`/api/files/${enc(id)}`, { meta, rev }),
  move: (body: MoveBody) => post('/api/move', body),
  trash: (body: IdsBody) => post('/api/trash', body),
  restore: (body: IdsBody) => post('/api/bin/restore', body),
  purge: (body: PurgeBody) => post('/api/bin/purge', body),
  check: (fps: string[]) => post<CheckResponse>('/api/check', { fps }),
  usage: () => get<Usage>('/api/usage'),

  /** The encrypted chunk. `download` adds the download intent (never cached by the server, kept in the history). */
  chunk: (
    fileId: string,
    i: number,
    opts: { download?: boolean; via?: 'single' | 'folder'; signal?: AbortSignal } = {},
  ) =>
    request<ArrayBuffer>('GET', `/api/files/${enc(fileId)}/chunks/${i}`, {
      as: 'bytes',
      signal: opts.signal,
      headers: opts.download
        ? { 'X-Vault-Intent': 'download', ...(opts.via ? { 'X-Vault-Via': opts.via } : {}) }
        : undefined,
    }),
  thumb: (fileId: string, signal?: AbortSignal) =>
    request<ArrayBuffer>('GET', `/api/files/${enc(fileId)}/thumb`, { as: 'bytes', signal }),
  putThumb: (fileId: string, bytes: BodyInit) =>
    request<void>('PUT', `/api/files/${enc(fileId)}/thumb`, { raw: bytes, as: 'none' }),
  downloads: (fileId: string) => get<DownloadEntry[]>(`/api/files/${enc(fileId)}/downloads`),
  recentDownloads: (limit = 20) => get<RecentDownload[]>(`/api/downloads?limit=${limit}`),

  // 6.3 Uploads
  startUpload: (body: UploadStartBody) => post<UploadStartResponse>('/api/uploads', body),
  putChunk: (uploadId: string, i: number, bytes: Uint8Array<ArrayBuffer> | Blob, signal?: AbortSignal, opts: Omit<PutRawOptions, 'signal'> = {}) =>
    putRaw(`/api/uploads/${enc(uploadId)}/chunks/${i}`, bytes, { ...opts, signal }),
  /** `openKey`: the file's key, only for an unlocked folder (the server asks for it with `keys_needed`). */
  finishUpload: (uploadId: string, openKey?: string) => post<FileRow>(`/api/uploads/${enc(uploadId)}/finish`, openKey ? { open_key: openKey } : undefined),
  uploads: () => get<UploadRow[]>('/api/uploads'),
  cancelUpload: (uploadId: string) => del(`/api/uploads/${enc(uploadId)}`),

  // 6.8 Light copies (read by the service worker only)
  startLight: (fileId: string, body: { id: string; size: number; chunks: number }) => post(`/api/files/${enc(fileId)}/light`, body),
  putLightChunk: (fileId: string, lightId: string, i: number, bytes: Blob, opts: PutRawOptions = {}) =>
    putRaw(`/api/files/${enc(fileId)}/light/${enc(lightId)}/chunks/${i}`, bytes, opts),
  finishLight: (fileId: string, lightId: string) => post<FileRow>(`/api/files/${enc(fileId)}/light/${enc(lightId)}/finish`),

  // 6.9 Unlocked folders
  unlockFolder: (id: string, body: UnlockBody) => post(`/api/folders/${enc(id)}/unlock`, body),
  lockFolder: (id: string, name: string) => post(`/api/folders/${enc(id)}/lock`, { name }),

  // 6.6 Sharing by link (the member's side; the visitor's page has its own calls, without a session: features/share-visit)
  createShare: (body: CreateShareBody) => post<Share>('/api/shares', body),
  shares: () => get<Share[]>('/api/shares'),
  share: (id: string) => get<ShareDetail>(`/api/shares/${enc(id)}`),
  updateShare: (id: string, body: UpdateShareBody) => request<void>('PUT', `/api/shares/${enc(id)}/items`, { body }),
  stopShare: (id: string) => del(`/api/shares/${enc(id)}`),

  // 6.7 Activity and devices
  activitySummary: (tz: number, days: number) => get<ActivitySummary>(`/api/activity/summary?tz=${tz}&days=${days}`),
  activity: (q: { from?: number; to?: number; before?: number; limit?: number } = {}) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(q)) if (v !== undefined) p.set(k, String(v))
    return get<ActivityEvent[]>(`/api/activity?${p.toString()}`)
  },
  ackActivity: () => post('/api/activity/ack'),
  deviceKnown: (id: number) => post(`/api/devices/${id}/known`),
  deviceSignOut: (id: number) => post(`/api/devices/${id}/signout`),

  // 6.5 Admin
  admin: {
    overview: () => get<AdminOverview>('/api/admin/overview'),
    users: () => get<AdminUser[]>('/api/admin/users'),
    setQuota: (id: number, quota: number) => post(`/api/admin/users/${id}/quota`, { quota }),
    setDisabled: (id: number, disabled: boolean) => post(`/api/admin/users/${id}/disabled`, { disabled }),
    invites: () => get<AdminInvite[]>('/api/admin/invites'),
    createInvite: (quota: number, note: string) =>
      post<{ code: string; expires_at: number }>('/api/admin/invites', { quota, note }),
    cancelInvite: (code: string) => del(`/api/admin/invites/${enc(code)}`),
    cache: () => get<AdminCache>('/api/admin/cache'),
    setCache: (body: { limit?: number; max_file?: number }) => post('/api/admin/cache', body),
    clearCache: () => post('/api/admin/cache/clear'),
  },
}

export type Api = typeof api
