import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { LucideProvider } from 'lucide-react'
import { Toaster, TooltipProvider } from '@/components/ui'
import { queryClient } from './query'
import { router } from './router'

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      {/* Icons are 24 px at stroke 1.75 (docs/mockup/obsidian ICONS.md); a larger icon passes its own thinner stroke. */}
      <LucideProvider strokeWidth={1.75}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
        <Toaster />
      </LucideProvider>
    </QueryClientProvider>
  )
}
