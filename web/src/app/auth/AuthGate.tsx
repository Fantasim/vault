import { useEffect, useState, type ReactNode } from 'react'
import { api, setUnauthorizedHandler, useStateQuery } from '@/lib/api'
import { loadKeys } from '@/lib/crypto'
import { browserSupportsVault, useSession } from '@/lib/state'
import { useQuery } from '@tanstack/react-query'
import { queryClient } from '@/app/query'
import { sessionEnded } from './actions'
import { SignInForm } from './SignInForm'
import { SignUpForm } from './SignUpForm'
import { DeviceLanding } from './DeviceLanding'
import { isUnreachable, rememberUser, seedFromDevice, watchMe } from './offline'
import { HowItWorksPage } from '@/features/trust/HowItWorksPage'
import { InviteInvalid, OpeningVault, ServerDown, SignedOutNotice, UnsupportedBrowser } from './screens'

/**
 * Decides what to show before the app: unsupported browser, a QR code from another device, server down, first-time
 * setup, invite, sign in, unlock (session still good, keys gone from this device), or the app itself.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const supported = browserSupportsVault()
  const state = useStateQuery()
  const { keys, keysChecked, invite, signedOut, expired, deviceCode } = useSession()
  const [skipInvite, setSkipInvite] = useState(false)
  const [showSignIn, setShowSignIn] = useState(false)
  const [showHow, setShowHow] = useState(false)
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
  // A QR code from another device is waiting (#device=…): it takes over until it signed this device in or failed.
  if (deviceCode) {
    return (
      <DeviceLanding
        signedInAs={state.data ? (state.data.user?.username ?? null) : undefined}
        serverDown={state.isError && !state.data}
        onRetry={() => void state.refetch()}
      />
    )
  }
  if (state.isPending) return <OpeningVault />
  if (state.isError && !state.data) return <ServerDown onRetry={() => void state.refetch()} />

  // Reading how Vault keeps files safe, from the link under the sign-in form (no account needed).
  if (showHow) return <HowItWorksPage onBack={() => setShowHow(false)} />

  const { user, first } = state.data
  if (user) {
    if (!keys) {
      if (!keysChecked) return <OpeningVault />
      return <SignInForm lockedName={user.username} onHowItWorks={() => setShowHow(true)} />
    }
    return <>{children}</>
  }

  if ((signedOut || expired) && !showSignIn) return <SignedOutNotice expired={expired} onSignIn={() => setShowSignIn(true)} />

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

  return <SignInForm onHowItWorks={() => setShowHow(true)} />
}
