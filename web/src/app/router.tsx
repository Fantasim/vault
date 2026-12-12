import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router'
import { Link } from '@tanstack/react-router'
import { Page, PageHeader } from '@/components/page'
import { Button } from '@/components/ui'
import { api, qk } from '@/lib/api'
import { AuthGate } from './auth/AuthGate'
import { queryClient } from './query'
import { Shell } from './shell/Shell'

function RootLayout() {
  return (
    <AuthGate>
      <Shell>
        <Outlet />
      </Shell>
    </AuthGate>
  )
}

function NotFound() {
  return (
    <Page>
      <PageHeader title="Not found" description="That page isn't here." />
      <Button variant="glass" render={<Link to="/" />} className="self-start">
        Go to My files
      </Button>
    </Page>
  )
}

const rootRoute = createRootRoute({ component: RootLayout, notFoundComponent: NotFound })

// Screens are lazy: each route file in src/routes is its own chunk and holds a default-exported component.
const files = lazyRouteComponent(() => import('@/routes/files'))

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: files })
const folderRoute = createRoute({ getParentRoute: () => rootRoute, path: '/f/$folderId', component: files })
const photosRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/photos',
  component: lazyRouteComponent(() => import('@/routes/photos')),
})
const musicRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/music',
  component: lazyRouteComponent(() => import('@/routes/music')),
})
const binRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/bin',
  component: lazyRouteComponent(() => import('@/routes/bin')),
})
const downloadsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/downloads',
  component: lazyRouteComponent(() => import('@/routes/downloads')),
})
const activityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/activity',
  component: lazyRouteComponent(() => import('@/routes/activity')),
})
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: lazyRouteComponent(() => import('@/routes/settings')),
})
const howItWorksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/how-it-works',
  component: lazyRouteComponent(() => import('@/routes/how-it-works')),
})
const sharedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/shared',
  component: lazyRouteComponent(() => import('@/routes/shared')),
})
const moreRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/more',
  component: lazyRouteComponent(() => import('@/routes/more')),
})

/** Admin pages are for the admin only: anyone else goes back to My files. */
export async function requireAdmin(): Promise<void> {
  const st = await queryClient.ensureQueryData({ queryKey: qk.state, queryFn: api.state, staleTime: 60_000 })
  if (!st.user?.admin) throw redirect({ to: '/' })
}
const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin',
  beforeLoad: requireAdmin,
  component: lazyRouteComponent(() => import('@/routes/admin')),
})

// An invitation link is `/#join=CODE` (captured at startup); a stray /join just goes home.
const joinRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/join',
  beforeLoad: () => {
    throw redirect({ to: '/' })
  },
})

const routeTree = rootRoute.addChildren([
  indexRoute,
  folderRoute,
  photosRoute,
  musicRoute,
  binRoute,
  downloadsRoute,
  activityRoute,
  settingsRoute,
  howItWorksRoute,
  sharedRoute,
  moreRoute,
  adminRoute,
  joinRoute,
])

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, history, defaultPreload: 'intent', scrollRestoration: true })
}

export const router = createAppRouter()

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
