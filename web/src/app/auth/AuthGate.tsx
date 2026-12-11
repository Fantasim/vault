import { useEffect, useState, type ReactNode } from 'react'
import { api, setUnauthorizedHandler, useStateQuery, qk } from '@/lib/api'
import { loadKeys } from '@/lib/crypto'
import { browserSupportsVault, useSession } from '@/lib/state'
import { useQuery } from '@tanstack/react-query'
import { queryClient } from '@/app/query'
import { sessionEnded } from './actions'
import { SignInForm } from './SignInForm'
import { SignUpForm } from './SignUpForm'
import { isUnreachable, rememberUser, seedFromDevice, watchMe } from './offline'
import { InviteInvalid, OpeningVault, ServerDown, SignedOutNotice, UnsupportedBrowser } from './screens'

/**
 * Decides what to show before the app: unsupported browser, server down, first-time setup, invite, sign in,
 * unlock (session still good, keys gone from this device), or the app itself.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const supported = browserSupportsVault()
  const state = useStateQuery()
  const { keys, keysChecked, invite, signedOut, expired } = useSession()
  const [skipInvite, setSkipInvite] = useState(false)
  const [showSignIn, setShowSignIn] = useState(false)
  const userId = state.data?.user?.id

  // A 401 on any normal call means the session ended: go back to the sign-in form.
  useEffect(() => {
    setUnauthorizedHandler(() => void sessionEnded())
    return () => setUnauthorizedHandler(null)
  }, [])

  // Remember who is signed in on this device (and keep the figures fresh) so the app can open without the network.
  useEffect(() => watchMe(queryClient), [])
  useEffect(() => {
    if (state.data?.user) rememberUser(state.data.user)
  }, [state.data])
  // The server cannot be reached: a member who has signed in on this device carries on from what it remembers.
  useEffect(() => {
    if (state.isError && !state.data && isUnreachable(state.error)) seedFromDevice(queryClient)
  }, [state.isError, state.data, state.error])

  // Session cookie is good: are the keys still on this device?
  useEffect(() => {
    if (!userId || keys || keysChecked) return
    let live = true
    loadKeys(String(userId))
      .then((k) => live && useSession.getState().setKeys(k))
      .catch(() => live && useSession.getState().setKeys(null))
    return () => {
      live = false
    }
  }, [userId, keys, keysChecked])

  const inviteCode = !skipInvite ? invite : null
  const needsInviteCheck = !state.data?.user && !!inviteCode
  const join = useQuery({
    queryKey: ['join', inviteCode],
    queryFn: () => api.join(inviteCode as string),
    enabled: needsInviteCheck,
    retry: false,
    staleTime: Infinity,
  })

  if (!supported) return <UnsupportedBrowser />
  if (state.isPending) return <OpeningVault />
  if (state.isError && !state.data) return <ServerDown onRetry={() => void state.refetch()} />

  const { user, first } = state.data
  if (user) {
    if (!keys) {
      if (!keysChecked) return <OpeningVault />
      return <SignInForm lockedName={user.username} />
    }
    return <>{children}</>
  }

  if (signedOut && !showSignIn) return <SignedOutNotice onSignIn={() => setShowSignIn(true)} />

  if (inviteCode) {
    if (join.isPending) return <OpeningVault />
    if (join.isError) return <InviteInvalid onHaveAccount={() => setSkipInvite(true)} />
    return (
      <SignUpForm
        mode={join.data.first || first ? 'setup' : 'join'}
        invite={inviteCode}
        quota={join.data.quota}
        onHaveAccount={() => setSkipInvite(true)}
      />
    )
  }

  if (first) return <SignUpForm mode="setup" invite={null} />

  return (
    <SignInForm
      notice={expired ? 'You were signed out. Sign in again to continue.' : undefined}
    />
  )
}
