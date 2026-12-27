/**
 * The Ideas & issues page: who is shown where reports go, and what an admin is told while choosing.
 */
import {
  jsonResponse,
  makeSession,
  makeTenant,
  renderWithProviders,
  stubFetch,
} from '@rocketflare/kit-testkit/integration'
import type {
  IssueReportsRepository,
  IssueReportsStatus,
} from '@rocketflare/plugin-issue-reports/contracts'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ReportIssuePage from '../../../ui/pages/ReportIssuePage'

const NONE: IssueReportsRepository = {
  deploymentRepo: 'operator/reports',
  connection: null,
  chosen: null,
  check: null,
}
const CONNECTED: IssueReportsRepository = {
  ...NONE,
  connection: { account: 'acme-bot', status: 'connected' },
}

function mount(
  repository: IssueReportsRepository,
  {
    role = 'admin',
    status = { configured: true, repo: 'operator/reports' },
  }: { role?: string; status?: IssueReportsStatus } = {}
) {
  const fetchMock = stubFetch({
    '/api/issue-reports/status': status,
    '/api/issue-reports/repository': repository,
    'PUT /api/issue-reports/repository': () =>
      jsonResponse({ ...repository, check: { repository: 'acme/app', problem: null } }, 202),
    '/api/agents/runs': { items: [], nextCursor: null },
  })
  renderWithProviders(<ReportIssuePage />, {
    session: makeSession({ tenant: makeTenant({ role: role as never }) }),
    route: '/report-an-issue',
  })
  const asked = (method: string) =>
    fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).endsWith('/issue-reports/repository') && (init?.method ?? 'GET') === method
    )
  return { asked }
}
const panel = () => screen.queryByText('Where reports go')

afterEach(() => void vi.unstubAllGlobals())

describe('where reports go', () => {
  it('a member neither sees it nor asks for it', async () => {
    const { asked } = mount(CONNECTED, { role: 'member' })
    expect(await screen.findByText(/you share show up here/)).toBeInTheDocument()
    expect(panel()).toBeNull()
    expect(asked('GET')).toEqual([])
  })

  it('an admin without a GitHub account sees the page as it was', async () => {
    const { asked } = mount(NONE)
    await waitFor(() => expect(asked('GET')).toHaveLength(1))
    // The answer has been drawn by the time this resolves.
    await act(() => new Promise(done => setTimeout(done)))
    expect(await screen.findByText(/you share show up here/)).toBeInTheDocument()
    expect(panel()).toBeNull()
  })

  it('before there is a repository, an admin is told to choose it and finds that first', async () => {
    mount({ ...CONNECTED, deploymentRepo: null }, { status: { configured: false, repo: null } })
    expect(
      await screen.findByText(/Choose the GitHub repository reports go to, below/)
    ).toBeVisible()
    expect(screen.queryByText(/an administrator has to say/)).toBeNull()
    const form = screen.getByText('What’s on your mind?')
    const where = screen.getByText('Where reports go')
    expect(where.compareDocumentPosition(form)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('before there is a repository, a member is told who chooses it', async () => {
    mount(CONNECTED, { role: 'member', status: { configured: false, repo: null } })
    expect(await screen.findByText(/an administrator has to say/)).toBeInTheDocument()
    expect(panel()).toBeNull()
  })

  it('an admin names a repository, and a bad name is refused before it is sent', async () => {
    const { asked } = mount(CONNECTED)
    const input = await screen.findByLabelText('Repository')
    const submit = screen.getByRole('button', { name: 'Check and use' })
    fireEvent.change(input, { target: { value: 'nonsense' } })
    fireEvent.click(submit)
    expect(await screen.findByText(/owner\/name, such as/)).toBeInTheDocument()
    expect(asked('PUT')).toEqual([])
    fireEvent.change(input, { target: { value: 'https://github.com/acme/app' } })
    fireEvent.click(submit)
    expect(await screen.findByText(/Checking acme\/app/)).toBeInTheDocument()
    expect(JSON.parse(String(asked('PUT')[0]?.[1]?.body))).toEqual({ repository: 'acme/app' })
  })

  it('warns that a public repository can be read by anybody', async () => {
    mount({ ...CONNECTED, chosen: { repository: 'acme/open', isPublic: true, problem: null } })
    expect(await screen.findByText(/acme\/open is public/)).toBeInTheDocument()
  })

  it('says why one was refused, beside the one still in use', async () => {
    mount({
      ...CONNECTED,
      chosen: { repository: 'acme/app', isPublic: false, problem: null },
      check: { repository: 'acme/gone', problem: 'GitHub has no acme/gone.' },
    })
    expect(await screen.findByText(/GitHub has no acme\/gone/)).toBeInTheDocument()
    expect(screen.getByText('acme/app')).toBeInTheDocument()
  })

  it('a broken account: says so, and offers no repository to check', async () => {
    mount(
      {
        ...CONNECTED,
        connection: { account: 'acme-bot', status: 'needs_reconnect' },
        chosen: { repository: 'acme/app', isPublic: false, problem: 'Connect it again.' },
      },
      { status: { configured: false, repo: null, problem: 'Connect GitHub again.' } }
    )
    expect(await screen.findByText(/Connect it again/)).toBeInTheDocument()
    expect(screen.getByText('Connect GitHub again.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Check and use' })).toBeNull()
  })
})
