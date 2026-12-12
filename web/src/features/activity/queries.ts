import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, qk } from '@/lib/api'
import { tzMinutes } from './model'

/** Days asked for: 53 weeks, the most a calendar shows. */
export const SUMMARY_DAYS = 371
const PAGE = 50

/**
 * The calendar, the devices and the wrong passwords. Something can happen on another device at any time, so it is
 * asked again on focus and every minute while the tab is visible.
 */
export const useActivitySummary = (enabled = true) =>
  useQuery({
    queryKey: qk.activitySummary,
    queryFn: () => api.activitySummary(tzMinutes(), SUMMARY_DAYS),
    enabled,
    staleTime: 0,
    refetchInterval: 60_000,
  })

/** The lines, newest first, 50 at a time; `from`/`to` (Unix ms) keep one day. */
export const useActivityEvents = (from?: number, to?: number) =>
  useInfiniteQuery({
    queryKey: [...qk.activityEvents, from ?? 0, to ?? 0],
    queryFn: ({ pageParam }) => api.activity({ from, to, before: pageParam || undefined, limit: PAGE }),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.length === PAGE ? last[last.length - 1]!.id : undefined),
    staleTime: 0,
    refetchInterval: 60_000,
  })

/** After "It was me" or a device signed out: everything about activity is asked again. */
export function useRefreshActivity(): () => void {
  const qc = useQueryClient()
  return () => void qc.invalidateQueries({ queryKey: qk.activity })
}
