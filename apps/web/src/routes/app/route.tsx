import { useUser } from '@clerk/tanstack-react-start'
import { PostHogProvider, usePostHog } from '@posthog/react'
import { createFileRoute, isRedirect, Outlet, redirect, useRouter } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { getFinancialAppState } from '../../features/financial/financial.functions'
import { ErrorPage } from '../../components/ErrorPage'
import { AppShell } from './-components/AppShell'
import { DashboardLocked } from './-components/HomeRouteStates'

export const Route = createFileRoute('/app')({
  beforeLoad: async ({ location }) => {
    try {
      return await getFinancialAppState()
    } catch (error) {
      if (isRedirect(error) && error.options.to === '/sign-in/$') {
        throw redirect({
          to: '/sign-in/$',
          params: { _splat: '' },
          search: { redirect_url: location.href },
        })
      }
      throw error
    }
  },
  component: AppLayout,
  errorComponent: AppRouteError,
})

function AppRouteError() {
  const router = useRouter()
  return (
    <ErrorPage
      title="Algo salió mal"
      description={"No pudimos cargar esta página.\nProbá de nuevo en unos instantes."}
      homeHref="/app"
      onRetry={() => router.invalidate()}
    />
  )
}

function AppLayout() {
  const { profile } = Route.useRouteContext()
  const unlocked = profile !== 'missing'
  return (
    <PostHogProvider
      apiKey={import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN}
      options={{
        api_host: '/ingest',
        capture_exceptions: true,
        ui_host: 'https://us.posthog.com',
      }}
    >
      <IdentifyAppUser unlocked={unlocked} />
      {unlocked ? (
        <AppShell>
          <Outlet />
        </AppShell>
      ) : <DashboardLocked />}
    </PostHogProvider>
  )
}

function IdentifyAppUser({ unlocked }: { unlocked: boolean }) {
  const posthog = usePostHog()
  const { isLoaded, isSignedIn, user } = useUser()
  const captured = useRef(new Set<string>())

  useEffect(function identifyAppUser() {
    if (!isLoaded || !isSignedIn || !user) return

    posthog.identify(user.id, appUserProperties(user))
    if (unlocked && shouldCaptureDashboard(user.id, captured.current))
      posthog.capture('dashboard_abierto')

    return () => posthog.reset()
  }, [isLoaded, isSignedIn, posthog, unlocked, user])

  return null
}

function appUserProperties(user: NonNullable<ReturnType<typeof useUser>['user']>) {
  const email = user.primaryEmailAddress?.emailAddress
  return {
    ...(user.fullName ? { $name: user.fullName } : {}),
    ...(email ? { $email: email } : {}),
    ...(user.createdAt ? { created_at: user.createdAt.toISOString() } : {}),
  }
}

function shouldCaptureDashboard(userId: string, captured: Set<string>) {
  if (captured.has(userId)) return false
  captured.add(userId)
  // shortcut: once per browser and user; upgrade to server deduplication for cross-device counts.
  const key = `dashboard_abierto:${userId}`
  try {
    if (localStorage.getItem(key) === '1') return false
    localStorage.setItem(key, '1')
  } catch {
    // Storage can be blocked; deduplicate within this mount instead.
  }
  return true
}
