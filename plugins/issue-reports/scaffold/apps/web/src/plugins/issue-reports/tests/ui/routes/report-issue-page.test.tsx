/**
 * The Ideas & issues page, which points an admin to its settings until reports have somewhere to go, and
 * Settings → Ideas & issues, where the repository is chosen.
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
import { fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { issueReportsSettingsTabs } from '../../../ui'
import IssueReportsSettingsPage from '../../../ui/pages/IssueReportsSettings'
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
    page = <IssueReportsSettingsPage />,
  }: { role?: string; status?: IssueReportsStatus; page?: ReactElement } = {}
) {
  const fetchMock = stubFetch({
    '/api/issue-reports/status': status,
    '/api/issue-reports/repository': repository,
    'PUT /api/issue-reports/repository': () =>
      jsonResponse({ ...repository, check: { repository: 'acme/app', problem: null } }, 202),
    '/api/agents/runs': { items: [], nextCursor: null },
  })
  renderWithProviders(page, {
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

describe('the page people share from', () => {
  const page = <ReportIssuePage />
  const nowhere: IssueReportsStatus = { configured: false, repo: null }

  it('has no repository to choose, for an admin too', async () => {
    const { asked } = mount(CONNECTED, { page })
    expect(await screen.findByText(/you share show up here/)).toBeInTheDocument()
    expect(panel()).toBeNull()
    expect(asked('GET')).toEqual([])
  })

  it('with nowhere to log a report, sends an admin to the settings', async () => {
    mount(CONNECTED, { page, status: nowhere })
    expect(await screen.findByRole('link', { name: 'Open settings' })).toHaveAttribute(
      'href',
      '/settings?tab=issue-reports'
    )
  })

  it('with nowhere to log a report, tells a member who chooses it', async () => {
    mount(CONNECTED, { page, role: 'member', status: nowhere })
    expect(await screen.findByText(/an administrator has to say/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Open settings' })).toBeNull()
  })

  it('says what is wrong with the organisation’s account', async () => {
    mount(CONNECTED, { page, status: { ...nowhere, problem: 'Connect GitHub again.' } })
    expect(await screen.findByText('Connect GitHub again.')).toBeInTheDocument()
  })
})

describe('Settings → Ideas & issues', () => {
  it('is a tab only for whoever may choose the repository', () => {
    expect(issueReportsSettingsTabs({ can: () => false })).toEqual([])
    const [tab] = issueReportsSettingsTabs({
      can: (action, subject) => action === 'manage' && subject === 'IssueReports',
    })
    expect(tab).toMatchObject({ id: 'issue-reports', group: 'Integrations' })
  })

  it('without a GitHub account, says where reports go and what to connect', async () => {
    mount(NONE)
    expect(await screen.findByText(/connect your organisation’s GitHub account/)).toBeVisible()
    expect(screen.getByText('operator/reports')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Check and use' })).toBeNull()
  })

  it('says whether it is on, and an admin can turn it off', async () => {
    const { asked } = mount({
      ...CONNECTED,
      deploymentRepo: null,
      chosen: { repository: 'acme/app', isPublic: false, problem: null },
    })
    const strip = await screen.findByRole('group', { name: 'On or off' })
    expect(strip).toHaveTextContent(/^On/)
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(asked('DELETE')).toHaveLength(1))
  })

  it('with nowhere to log a report, says it is not set up', async () => {
    mount({ ...CONNECTED, deploymentRepo: null })
    expect(await screen.findByRole('group', { name: 'On or off' })).toHaveTextContent(/^Not set up/)
    expect(screen.queryByRole('button', { name: 'Turn off' })).toBeNull()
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
    mount({
      ...CONNECTED,
      connection: { account: 'acme-bot', status: 'needs_reconnect' },
      chosen: { repository: 'acme/app', isPublic: false, problem: 'Connect it again.' },
    })
    expect(await screen.findByText(/Connect it again/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Check and use' })).toBeNull()
  })
})
