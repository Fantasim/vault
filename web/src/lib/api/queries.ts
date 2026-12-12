import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'
import { ApiError } from './client'

/** One place for every query key, so invalidation never guesses a string. */
export const qk = {
  state: ['state'] as const,
  me: ['me'] as const,
  usage: ['usage'] as const,
  index: ['index'] as const,
  downloads: (fileId: string) => ['downloads', fileId] as const,
  allDownloads: ['downloads'] as const,
  recentDownloads: ['downloads', 'recent'] as const,
  shares: ['shares'] as const,
  activity: ['activity'] as const,
  activitySummary: ['activity', 'summary'] as const,
  activityEvents: ['activity', 'events'] as const,
  admin: {
    all: ['admin'] as const,
    overview: ['admin', 'overview'] as const,
    users: ['admin', 'users'] as const,
    invites: ['admin', 'invites'] as const,
    cache: ['admin', 'cache'] as const,
  },
}

/** Retries network hiccups and server errors, never a "no" the server meant (4xx). */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: true,
        retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      },
      mutations: { retry: false },
    },
  })
}

export const useStateQuery = () => useQuery({ queryKey: qk.state, queryFn: api.state, staleTime: 0 })
export const useMe = (enabled = true) => useQuery({ queryKey: qk.me, queryFn: api.me, enabled })
export const useUsage = (enabled = true) => useQuery({ queryKey: qk.usage, queryFn: api.usage, enabled })
export const useDownloads = (fileId: string, enabled = true) =>
  // The list changes whenever the file is downloaded (also from another device): always ask when Details opens, and every 20 s while it stays open.
  useQuery({ queryKey: qk.downloads(fileId), queryFn: () => api.downloads(fileId), enabled, staleTime: 0, refetchOnMount: 'always', refetchInterval: 20_000 })

/**
 * The member's newest downloads across all their files. A download can finish on another device or in another tab, so
 * it is asked again on focus, every 20 s while the tab is visible, and right after a download here (refreshDownloads).
 */
export const useRecentDownloads = (limit = 20) =>
  useQuery({ queryKey: [...qk.recentDownloads, limit], queryFn: () => api.recentDownloads(limit), staleTime: 0, refetchInterval: 20_000 })

/** The admin page refetches its numbers this often while the tab is visible (the timer pauses in a hidden tab). */
export const ADMIN_REFRESH_MS = 30_000

export const useAdminOverview = () => useQuery({ queryKey: qk.admin.overview, queryFn: api.admin.overview, refetchInterval: ADMIN_REFRESH_MS })
export const useAdminUsers = () => useQuery({ queryKey: qk.admin.users, queryFn: api.admin.users, refetchInterval: ADMIN_REFRESH_MS })
export const useAdminInvites = () => useQuery({ queryKey: qk.admin.invites, queryFn: api.admin.invites, refetchInterval: ADMIN_REFRESH_MS })
export const useAdminCache = () => useQuery({ queryKey: qk.admin.cache, queryFn: api.admin.cache, refetchInterval: ADMIN_REFRESH_MS })

/** Admin changes: each refreshes what it touches. */
export function useAdminMutations() {
  const qc = useQueryClient()
  const refresh = (...keys: (readonly unknown[])[]) => () => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: k })))
  return {
    createInvite: useMutation({
      mutationFn: (v: { quota: number; note: string }) => api.admin.createInvite(v.quota, v.note),
      onSuccess: refresh(qk.admin.invites),
    }),
    cancelInvite: useMutation({ mutationFn: api.admin.cancelInvite, onSuccess: refresh(qk.admin.invites) }),
    setQuota: useMutation({
      mutationFn: (v: { id: number; quota: number }) => api.admin.setQuota(v.id, v.quota),
      onSuccess: refresh(qk.admin.users, qk.admin.overview),
    }),
    setDisabled: useMutation({
      mutationFn: (v: { id: number; disabled: boolean }) => api.admin.setDisabled(v.id, v.disabled),
      onSuccess: refresh(qk.admin.users, qk.admin.overview),
    }),
    setCache: useMutation({
      mutationFn: (v: { limit?: number; max_file?: number }) => api.admin.setCache(v),
      onSuccess: refresh(qk.admin.cache),
    }),
    clearCache: useMutation({ mutationFn: api.admin.clearCache, onSuccess: refresh(qk.admin.cache) }),
  }
}
