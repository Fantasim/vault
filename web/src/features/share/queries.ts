import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, qk, type Share } from '@/lib/api'
import { queryClient } from '@/app/query'
import { useLibraryStore } from '@/features/library/store'
import type { LibFile } from '@/features/library/types'
import { standing } from './model'

// The app's one query client is named here, so the marks and facts of a shared item also work where a part of the app
// is shown without the provider around it (the viewers' tests render them alone).

/** The member's links: the standing ones and those that ended in the last 30 days, newest first. */
export const useShares = (enabled = true) => useQuery({ queryKey: qk.shares, queryFn: api.shares, enabled, staleTime: 30_000 }, queryClient)

const pickStanding = (rootId: string) => (list: Share[]) => list.find((s) => s.root === rootId && standing(s))

/** The newest link of an item that still opens, if any (what a tile's badge and Details show). */
export function useStandingShare(rootId: string | undefined): Share | undefined {
  const q = useQuery({
    queryKey: qk.shares,
    queryFn: api.shares,
    staleTime: 30_000,
    enabled: !!rootId,
    select: rootId ? pickStanding(rootId) : undefined,
  }, queryClient)
  return rootId ? (q.data as Share | undefined) : undefined
}

/** How many links still open (the Settings row). */
export function useStandingCount(): number | undefined {
  const q = useShares()
  return q.data ? q.data.filter((s) => standing(s)).length : undefined
}

/** The link that opens this file, if any: one of the file itself, or of a folder above it. */
export function useCoveringShare(file: Pick<LibFile, 'id' | 'folder'> | undefined): Share | undefined {
  const folders = useLibraryStore((s) => s.folders)
  const q = useShares(!!file)
  return useMemo(() => {
    if (!file || !q.data) return undefined
    const roots = new Map(q.data.filter((s) => standing(s)).map((s) => [s.root, s]))
    if (!roots.size) return undefined
    if (roots.has(file.id)) return roots.get(file.id)
    let id = file.folder
    for (let i = 0; i < 512 && id; i++) {
      const hit = roots.get(id)
      if (hit) return hit
      id = folders.get(id)?.parent ?? ''
    }
    return undefined
  }, [file, q.data, folders])
}
