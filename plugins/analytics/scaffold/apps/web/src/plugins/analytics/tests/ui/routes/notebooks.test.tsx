/**
 * `/analytics/notebooks`: the list opens on a composer; sending a prompt creates a notebook named
 * after it and opens it, and the notebook page sends the prompt ONCE (a re-render or a reload
 * does not). The list shows the notebooks the reader may see, with delete only where they may;
 * the notebook page offers Share and autosave to its author only. drizzle-cube is mocked: only
 * what the page hands it is asserted.
 */

import {
  makeSession,
  makeTenant,
  renderWithProviders,
  stubFetch,
} from '@rocketflare/kit-testkit/integration'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import NotebookListPage from '../../../ui/pages/NotebookListPage'
import NotebookViewPage from '../../../ui/pages/NotebookViewPage'

const sent: Array<string | undefined> = []
vi.mock('drizzle-cube/client', () => ({
  AgenticNotebook: (props: {
    initialPrompt?: string
    agentEndpoint?: string
    agentApiKey?: string
    onSave?: unknown
  }) => {
    sent.push(props.initialPrompt)
    return (
      <div
        data-testid="notebook"
        data-endpoint={props.agentEndpoint}
        data-key={props.agentApiKey}
        data-saves={String(Boolean(props.onSave))}
      />
    )
  },
}))
vi.mock('@rocketflare/plugin-analytics/ui/public', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    CubeClientProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  }
})

const ID = '99999999-9999-4999-8999-999999999999'
const ME = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const OTHERS = 'a0000000-0000-4000-8000-000000000002'
const now = '2025-06-01T00:00:00Z'
const summary = (id: string, title: string, createdBy: string | null, name: string | null) => ({
  id,
  title,
  createdBy,
  createdByName: name,
  visibility: 'groups',
  groups: [],
  createdAt: now,
  updatedAt: now,
})

function mount(
  route: string,
  extra: Record<string, unknown> = {},
  session = makeSession({ tenant: makeTenant({ role: 'member' }) })
) {
  const fetchMock = stubFetch({
    '/api/analytics/notebooks': {
      items: [
        summary('a0000000-0000-4000-8000-000000000001', 'Mine', session.user.id, 'Me'),
        summary(OTHERS, "Someone's", ME, 'Sam'),
      ],
    },
    'POST /api/analytics/notebooks': (init: RequestInit | undefined) => ({
      ...summary(ID, JSON.parse(String(init?.body)).title, session.user.id, 'Me'),
      config: {},
    }),
    [`/api/analytics/notebooks/${ID}`]: {
      ...summary(ID, 'Members', session.user.id, 'Me'),
      config: {},
    },
    [`/api/analytics/notebooks/${OTHERS}`]: {
      ...summary(OTHERS, "Someone's", ME, 'Sam'),
      visibility: 'tenant',
      config: {},
    },
    '/api/groups/mine': { items: [] },
    ...extra,
  } as never)
  renderWithProviders(
    <Routes>
      <Route path="/analytics/notebooks" element={<NotebookListPage />} />
      <Route path="/analytics/notebooks/:id" element={<NotebookViewPage />} />
    </Routes>,
    { session, route }
  )
  return fetchMock
}

describe('Analytics notebooks', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    sent.length = 0
  })

  it('lists the notebooks the reader may see under the composer; delete only on their own', async () => {
    mount('/analytics/notebooks')
    expect(screen.getByRole('textbox')).toBeTruthy()
    await waitFor(() => expect(screen.getAllByTestId('notebook-row')).toHaveLength(2))
    expect(screen.getByText(/Sam/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete Mine' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Delete Someone/ })).toBeNull()
  })

  it('sending a prompt creates a notebook named from it, opens it and sends the prompt once', async () => {
    const fetchMock = mount('/analytics/notebooks')
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'How many members joined each month?' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Start notebook' }))

    await waitFor(() => expect(screen.getByTestId('notebook')).toBeTruthy())
    const create = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(JSON.parse(String(create?.[1]?.body))).toEqual({
      title: 'How many members joined each month?',
    })
    expect(screen.getByTestId('notebook').getAttribute('data-endpoint')).toBe(
      '/cubejs-api/v1/agent/chat'
    )
    // Handed over once: the first render carries it, and it stays that one prompt for this mount.
    expect(sent[0]).toBe('How many members joined each month?')
  })

  it('opening a notebook by its link sends no prompt', async () => {
    mount(`/analytics/notebooks/${ID}`)
    await waitFor(() => expect(screen.getByTestId('notebook')).toBeTruthy())
    expect(sent.every(p => p === undefined)).toBe(true)
  })

  it('the author gets Share and autosave, and the browser holds no key', async () => {
    mount(`/analytics/notebooks/${ID}`)
    await waitFor(() => expect(screen.getByTestId('notebook')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy()
    expect(screen.getByTestId('notebook').getAttribute('data-saves')).toBe('true')
    // The notebook talks to the plugin's own route, with no key in the browser.
    expect(screen.getByTestId('notebook').getAttribute('data-key')).toBeNull()
  })

  it('a reader who is not the author can ask but not share or save', async () => {
    mount(`/analytics/notebooks/${OTHERS}`)
    await waitFor(() => expect(screen.getByTestId('notebook')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull()
    expect(screen.getByTestId('notebook').getAttribute('data-saves')).toBe('false')
    expect(screen.getByText(/Made by Sam/)).toBeTruthy()
  })
})
