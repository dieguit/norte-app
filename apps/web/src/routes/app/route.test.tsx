// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import {
  createMemoryHistory,
  createRoute,
  createRouter,
  isRedirect,
  redirect,
  RouterProvider,
} from '@tanstack/react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getFinancialAppState } from '../../features/financial/financial.functions'
import { getHomeRoadmap } from '../../features/home/home.functions'
import { Route as IndexRoute } from './index'
import { Route as rootRoute } from '../__root'
import { Route as AppRoute } from './route'

const analytics = vi.hoisted(() => ({
  identify: vi.fn(),
  capture: vi.fn(),
  provider: vi.fn(),
  reset: vi.fn(),
  user: {
    isLoaded: true,
    isSignedIn: true,
    user: {
      id: 'user_123',
      fullName: 'Ana Norte' as string | null,
      primaryEmailAddress: { emailAddress: 'ana@example.com' } as {
        emailAddress: string
      } | null,
      createdAt: new Date('2026-01-02T03:04:05.000Z') as Date | null,
    },
  },
}))

vi.mock('@clerk/tanstack-react-start', () => ({
  ClerkProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  UserButton: () => <button type="button">Cuenta</button>,
  useUser: () => analytics.user,
}))

vi.mock('@posthog/react', () => ({
  PostHogProvider: ({
    children,
    ...props
  }: {
    children: React.ReactNode
    apiKey: string
    options: Record<string, unknown>
  }) => {
    analytics.provider(props)
    return <>{children}</>
  },
  usePostHog: () => ({
    identify: analytics.identify,
    capture: analytics.capture,
    reset: analytics.reset,
  }),
}))

vi.mock('@tanstack/react-devtools', () => ({
  TanStackDevtools: () => null,
}))

vi.mock('@tanstack/react-router-devtools', () => ({
  TanStackRouterDevtoolsPanel: () => null,
}))

vi.mock('../../features/financial/financial.functions', () => ({
  getFinancialAppState: vi.fn(),
}))

vi.mock('../../features/home/home.functions', () => ({
  getHomeRoadmap: vi.fn(),
}))

afterEach(() => {
  cleanup()
  localStorage.clear()
  analytics.capture.mockClear()
  analytics.identify.mockClear()
  analytics.provider.mockClear()
  analytics.reset.mockClear()
  analytics.user.user = {
    id: 'user_123',
    fullName: 'Ana Norte',
    primaryEmailAddress: { emailAddress: 'ana@example.com' },
    createdAt: new Date('2026-01-02T03:04:05.000Z'),
  }
})

const emptyRoadmap = {
  undatedObjectives: [],
  futureMonths: [],
  currentMonth: {
    month: '2026-08',
    objectives: [],
    oneTimeExpenses: [],
    recurringExpenses: [],
    endingExpenses: [],
    oneTimeIncomes: [],
    recurringIncomes: [],
    contributions: [],
  },
  historyMonths: [],
}

function createTestRouter() {
  const appRoute = AppRoute.update({
    id: '/app',
    path: '/app',
    getParentRoute: () => rootRoute,
  } as any)

  const childRoute = IndexRoute.update({
    getParentRoute: () => appRoute,
    id: '/',
    path: '/',
  } as any)
  const goalsRoute = createRoute({ getParentRoute: () => appRoute, path: '/goals' })
  const linkRoute = createRoute({ getParentRoute: () => rootRoute, path: '/link/whatsapp' })

  const routeTree = rootRoute.addChildren([appRoute.addChildren([childRoute, goalsRoute]), linkRoute])
  const history = createMemoryHistory({ initialEntries: ['/app'] })
  return createRouter({ routeTree, history })
}

describe('App route layout', () => {
  it('renders AppShell with main navigation around /app outlet', async () => {
    vi.mocked(getHomeRoadmap).mockResolvedValue({ roadmap: emptyRoadmap, completionGoals: [] })
    vi.mocked(getFinancialAppState).mockResolvedValue({
      profile: 'present',
      home: {
        income: { amount: '500000.00', currency: 'ARS' },
        expensesKnowledge: 'known',
        expenses: { amount: '250000.00', currency: 'ARS' },
        plan: {
          fundingMethod: 'save',
          destinationCurrency: 'USD',
          monthlyCommitment: { amount: '50000.00', currency: 'ARS' },
          destinationAmount: { amount: '33.33', currency: 'USD' },
          effectiveMonth: '2026-09',
          allocationPercentage: '100.00',
        },
        goal: {
          type: 'emergency_fund',
          name: 'Colchón financiero',
          targetAmount: { amount: '1000.00', currency: 'USD' },
          currentAmount: { amount: '0.00', currency: 'USD' },
          emergencyFundMonths: 6,
        },
        previousMonthShortfalls: [],
      },
    })

    const router = createTestRouter()
    render(<RouterProvider router={router} />)

    expect(await screen.findByRole('heading', { name: /Inicio/ })).toBeDefined()
    expect(screen.getAllByRole('navigation', { name: 'Navegación principal' })).toHaveLength(2)
  })

  it('locks /app without a baseline', async () => {
    vi.mocked(getFinancialAppState).mockResolvedValue({ profile: 'missing' })
    render(<RouterProvider router={createTestRouter()} />)

    expect(await screen.findByRole('heading', { name: 'Completá tu punto de partida en el chat de Norte' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Cómo empezar o retomar' }).getAttribute('href')).toBe('/link/whatsapp')
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(analytics.capture).not.toHaveBeenCalled()
  })

  it('renders capacity and a link to goals after baseline confirmation, tracking only the first view', async () => {
    vi.mocked(getFinancialAppState).mockResolvedValue({
      profile: 'baseline_only',
      savingsCapacity: { amount: '50000.00', currency: 'ARS' },
    })
    const view = render(<RouterProvider router={createTestRouter()} />)

    expect(await screen.findByRole('heading', { name: 'Tu capacidad de ahorro mensual' })).toBeDefined()
    expect(screen.getByText('$ 50.000,00')).toBeDefined()
    expect(screen.getByRole('link', { name: 'Crear mi primer objetivo' }).getAttribute('href')).toBe('/app/goals')
    await waitFor(() => expect(analytics.capture).toHaveBeenCalledExactlyOnceWith('dashboard_abierto'))
    view.unmount()

    render(<RouterProvider router={createTestRouter()} />)
    await screen.findByRole('heading', { name: 'Tu capacidad de ahorro mensual' })
    expect(analytics.capture).toHaveBeenCalledOnce()
  })

  it('provides PostHog and identifies the authenticated Clerk user', async () => {
    vi.mocked(getFinancialAppState).mockResolvedValue({ profile: 'missing' })

    const router = createTestRouter()
    const view = render(<RouterProvider router={router} />)

    await waitFor(() => {
      expect(analytics.provider).toHaveBeenCalledWith({
        apiKey: import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN,
        options: {
          api_host: '/ingest',
          capture_exceptions: true,
          ui_host: 'https://us.posthog.com',
        },
      })
      expect(analytics.identify).toHaveBeenCalledWith('user_123', {
        $name: 'Ana Norte',
        $email: 'ana@example.com',
        created_at: '2026-01-02T03:04:05.000Z',
      })
    })

    view.unmount()
    expect(analytics.reset).toHaveBeenCalledOnce()
  })

  it('omits unavailable Clerk profile properties', async () => {
    analytics.user.user = {
      id: 'user_456',
      fullName: null,
      primaryEmailAddress: null,
      createdAt: null,
    }
    vi.mocked(getFinancialAppState).mockResolvedValue({ profile: 'missing' })

    const router = createTestRouter()
    render(<RouterProvider router={router} />)

    await waitFor(() => {
      expect(analytics.identify).toHaveBeenCalledWith('user_456', {})
    })
  })

  it('sends signed-out users back to the requested page after sign-in', async () => {
    vi.mocked(getFinancialAppState).mockRejectedValue(
      redirect({ to: '/sign-in/$', params: { _splat: '' } }),
    )
    const beforeLoad = AppRoute.options.beforeLoad as (ctx: unknown) => Promise<unknown>

    const error = await beforeLoad({ location: { href: '/app/finances?month=2026-09' } }).catch(
      (e: unknown) => e,
    )

    expect(isRedirect(error)).toBe(true)
    expect((error as { options: { search: unknown } }).options.search).toEqual({
      redirect_url: '/app/finances?month=2026-09',
    })
  })
})
