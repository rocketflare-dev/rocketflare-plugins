/**
 * The FreeAgent page in each state the connection can be in, for the person who may sync and
 * connect and for the member who may only read: what they are told, and what they can press.
 */
import {
  jsonResponse,
  makeSession,
  makeTenant,
  paged,
  renderWithProviders,
  stubFetch,
} from '@rocketflare/kit-testkit/integration'
import type { FreeAgentStatus } from '@rocketflare/plugin-freeagent/contracts'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import FreeAgentPage from '../../../ui/pages/FreeAgentPage'

const CONNECTED = {
  environment: 'production',
  connected: true,
  status: 'connected',
  connectionEnvironment: 'production',
  companyName: 'Acme Ltd',
  companyCurrency: 'GBP',
  connectedAt: '2026-10-01T00:00:00.000Z',
  lastSyncAt: '2026-10-02T00:00:00.000Z',
  lastSyncStartedAt: '2026-10-02T00:00:00.000Z',
  lastError: null,
  lastErrorAt: null,
  counts: { bankAccounts: 1, transactions: 7, unexplained: 2, invoices: 3, bills: 4 },
} satisfies Record<keyof FreeAgentStatus, unknown>

function mount(status: Partial<Record<keyof FreeAgentStatus, unknown>>, role = 'owner') {
  const fetchMock = stubFetch({
    '/api/freeagent/status': { ...CONNECTED, ...status },
    '/api/freeagent/transactions': paged([]),
    '/api/freeagent/invoices': paged([]),
    'POST /api/freeagent/sync': () =>
      jsonResponse({ jobId: crypto.randomUUID(), type: 'freeagent.sync' }, 202),
  })
  renderWithProviders(<FreeAgentPage />, {
    session: makeSession({ tenant: makeTenant({ role: role as never }) }),
    route: '/freeagent',
  })
  return fetchMock
}
const syncButton = () => screen.queryByRole('button', { name: 'Sync now' })
const settingsLink = () => screen.queryByRole('link', { name: /Integrations/ })

afterEach(() => void vi.unstubAllGlobals())

describe('the FreeAgent page', () => {
  it('connected: the last copy, and Sync now for whoever may manage the books', async () => {
    const fetchMock = mount({})
    expect(await screen.findByText(/7 transactions \(2 unexplained\)/)).toBeInTheDocument()
    fireEvent.click(syncButton() as HTMLElement)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Sync requested' })).toBeDisabled()
    )
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/freeagent/sync'))).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a member reads the same figures, with nothing to press and no way into Settings', async () => {
    mount({ status: 'needs_reconnect', connected: false }, 'member')
    expect(await screen.findByText(/7 transactions/)).toBeInTheDocument()
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(syncButton()).toBeNull()
    expect(settingsLink()).toBeNull()
  })

  it.each(['needs_reconnect', 'disconnected', 'turned_off'])(
    '%s: says so beside the last copy, and links to where it is put right',
    async status => {
      mount({ status, connected: false })
      expect(await screen.findByRole('alert')).toBeInTheDocument()
      expect(settingsLink()).toHaveAttribute('href', '/settings/integrations/freeagent')
      expect(screen.getByText(/7 transactions/)).toBeInTheDocument()
      expect(syncButton()).toBeNull()
    }
  )

  it('never connected: only the way to connect', async () => {
    mount({ status: null, connected: false, connectionEnvironment: null, lastSyncAt: null })
    expect(await screen.findByText('FreeAgent is not connected')).toBeInTheDocument()
    expect(screen.queryByText('Last copied')).toBeNull()
  })

  it('shows the last failure, and a connection to the other environment', async () => {
    mount({
      connectionEnvironment: 'sandbox',
      lastError: 'FreeAgent is rate limiting us',
      lastErrorAt: '2026-10-02T01:00:00.000Z',
    })
    expect(await screen.findByText(/rate limiting us/)).toBeInTheDocument()
    expect(screen.getAllByRole('alert')).toHaveLength(2)
  })
})
