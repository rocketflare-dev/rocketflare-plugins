/**
 * `@rocketflare/plugin-connectors/testing` — test support, never imported by the Worker.
 *
 * The fake vendor both halves of the connectors api tests drive (the package's
 * `tests/api/connectors.test.ts`, the engine; the scaffold's `tests/api/routes/connectors.test.ts`,
 * the routes): an INTEGRATION (`fakeIntegration`, what the kit connects) and a `ConnectorProvider`
 * (`fakeProvider`, what is synced through it) that exist only in the tests. The provider calls the
 * vendor through the kit's client, so every call is pinned to the integration's hosts, carries the
 * credential and is recorded with whom it ran as (`FAKE_HOSTS` and `FAKE_ROUTES`, for
 * the test kit's `fakeVendor`); what it answers comes from `script`, which each test may change and `resetScript`
 * puts back. And `setConnectorProvidersForTests`, which swaps the provider registry for it, so a
 * suite proves the engine whether or not a real provider plugin is installed beside it.
 */
import {
  defineIntegration,
  type IntegrationClient,
  oauth2Auth,
} from '@rocketflare/kit-sdk/integrations'
import type { CalendarEventItem, ConnectorProvider, DirectoryUserItem, SyncPage } from './providers'

export { setConnectorProvidersForTests } from './providers'

export const EXTERNAL_TENANT = '11111111-2222-4333-8444-555555555555'

// ---- The fake vendor ------------------------------------------------------------------------------

export const FAKE_API_HOST = 'api.fake-suite.test'
export const FAKE_LOGIN_HOST = 'login.fake-suite.test'

/** What the kit connects: hosts, OAuth app-only, the organisation as owner. */
export const fakeIntegration = defineIntegration({
  id: 'fake',
  title: 'Fake Suite',
  description: 'A vendor that exists only in this test file.',
  hosts: [FAKE_API_HOST, FAKE_LOGIN_HOST],
  auth: [
    oauth2Auth({
      authorizeUrl: `https://${FAKE_LOGIN_HOST}/authorize`,
      tokenUrl: `https://${FAKE_LOGIN_HOST}/token`,
      scopes: ['Everything.Read'],
      pkce: true,
      flows: ['client_credentials'],
      clientCredentialsScope: 'Everything.Read/.default',
    }),
  ],
  ownership: 'org',
})

/**
 * What the fake vendor answers, for `fakeVendor({ hosts: FAKE_HOSTS, routes: FAKE_ROUTES })` of
 * `@rocketflare/kit-testkit/integrations` (built in the test file, so this module, which an app
 * may import, never loads the test kit): pinned to the hosts, every call recorded with whom it ran as.
 */
export const FAKE_HOSTS = [FAKE_API_HOST, FAKE_LOGIN_HOST] as const
export const FAKE_ROUTES = {
  '/ping': { ok: true },
  '/token': { access_token: 'fresh-token', token_type: 'Bearer', expires_in: 3600 },
}

/** One call through the kit's client, so a source's work is visible to the vendor like a real one's. */
async function call(client: IntegrationClient): Promise<void> {
  const res = await client.fetch(`https://${FAKE_API_HOST}/ping`)
  if (!res.ok) throw new Error(`the fake vendor answered ${res.status}`)
}

/** What the fake answers next. Tests mutate it; `beforeEach` resets it. */
export const script = {
  /** Thrown by the NEXT source call, then cleared. */
  failNext: null as Error | null,
  users: new Map<string | null, SyncPage<DirectoryUserItem>>(),
  events: new Map<string, (cursor: string | null) => SyncPage<CalendarEventItem>>(),
}

export function empty<T>(final: string): SyncPage<T> {
  return { items: [], removed: [], next: null, final }
}

function takeFailure() {
  const err = script.failNext
  script.failNext = null
  if (err) throw err
}

export function event(id: string, title: string, day = 1): CalendarEventItem {
  const startsAt = new Date(Date.now() + day * 86_400_000)
  return {
    externalId: id,
    title,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 3_600_000),
    isAllDay: false,
    location: null,
    organizerEmail: null,
    organizerName: null,
    attendees: [],
    webLink: null,
    isCancelled: false,
  }
}

export const fakeProvider: ConnectorProvider = {
  id: 'fake',
  label: 'Fake Suite',
  description: 'A vendor that exists only in this test file.',
  directory: {
    users: async (ctx, cursor) => {
      await call(ctx.client)
      takeFailure()
      return script.users.get(cursor) ?? empty('users-delta-idle')
    },
    groups: async (ctx, cursor) => {
      await call(ctx.client)
      takeFailure()
      if (cursor === null) {
        return {
          items: [
            {
              externalId: 'g-eng',
              displayName: 'Engineering',
              email: 'ENG@contoso.test',
              description: null,
              members: { mode: 'delta', added: ['u-alice', 'u-bob'], removed: [] },
            },
          ],
          removed: [],
          next: null,
          final: 'groups-delta-1',
        }
      }
      return empty('groups-delta-1')
    },
  },
  calendar: {
    windowDays: { past: 30, future: 90 },
    maxChainDays: 7,
    events: async (ctx, cursor) => {
      await call(ctx.client)
      takeFailure()
      const answer = script.events.get(ctx.subject.externalId)
      return answer ? answer(cursor) : empty(`events-${ctx.subject.externalId}`)
    },
  },
}

/** What the fake answers by default: three directory people over two pages, two mailboxes. */
export function resetScript(suffix: string, aliceEmail: string, bobEmail: string) {
  script.failNext = null
  script.users = new Map<string | null, SyncPage<DirectoryUserItem>>([
    [
      null,
      {
        items: [
          {
            externalId: 'u-alice',
            email: aliceEmail.toUpperCase(),
            displayName: 'Alice',
            jobTitle: null,
            accountEnabled: true,
          },
          {
            externalId: 'u-bob',
            email: bobEmail,
            displayName: 'Bob',
            jobTitle: null,
            accountEnabled: true,
          },
        ],
        removed: [],
        next: 'users-page-2',
        final: null,
      },
    ],
    [
      'users-page-2',
      {
        items: [
          // In the customer's directory but not a member here: synced, never calendared.
          {
            externalId: 'u-carol',
            email: `carol-${suffix}@contoso.test`,
            displayName: 'Carol',
            jobTitle: null,
            accountEnabled: true,
          },
        ],
        removed: [],
        next: null,
        final: 'users-delta-1',
      },
    ],
  ])
  script.events = new Map([
    [
      'u-alice',
      () => ({ items: [event('e-a1', 'Alice standup')], removed: [], next: null, final: 'ev-a-1' }),
    ],
    [
      'u-bob',
      () => ({ items: [event('e-b1', 'Bob 1:1')], removed: [], next: null, final: 'ev-b-1' }),
    ],
  ])
}
