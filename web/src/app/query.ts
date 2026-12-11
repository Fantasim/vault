import { createQueryClient } from '@/lib/api'

/** The app's one query client (tests make their own with `createQueryClient`). */
export const queryClient = createQueryClient()
