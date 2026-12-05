/**
 * `@rocketflare/plugin-connectors/testing` — test support, never imported by the Worker.
 *
 * The fake vendor both halves of the connectors api tests drive (the package's
 * `tests/api/connectors.test.ts`, the engine; the scaffold's `tests/api/routes/connectors.test.ts`,
 * the routes): a `ConnectorProvider` that exists only in the tests, answering from `script`, which
 * each test may change and `resetScript` puts back. And `setConnectorProvidersForTests`, which
 * swaps the provider registry for it, so a suite proves the engine whether or not a real provider
 * plugin is installed beside it.
 */
import type { CalendarEventItem, ConnectorProvider, DirectoryUserItem, SyncPage } from './providers'
import { ConsentError } from './providers'

export { setConnectorProvidersForTests } from './providers'

export const EXTERNAL_TENANT = '11111111-2222-4333-8444-555555555555'

// ---- The fake vendor ------------------------------------------------------------------------------

/** What the fake answers next. Tests mutate it; `beforeEach` resets it. */
export const script = {
  mints: 0,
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
  docsUrl: null,
  adminSteps: ['Press connect.'],
  operatorSteps: ['None.'],
  permissions: [{ scope: 'Everything.Read', reason: 'tests' }],
  supportsByo: true,
  tokenPerSubject: false,
  operatorCredentials: () => ({ clientId: 'operator-client', clientSecret: 'operator-secret' }),
  consentUrl: ({ credentials, redirectUri, state }) =>
    `https://consent.example.test/?client_id=${credentials.clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`,
  completeConsent: ({ query, continuation }) => {
    if (query.get('ok') !== '1') throw new ConsentError('Cancelled', 'consent_not_granted')
    if (query.get('twoStep') === '1' && !continuation) {
      return {
        continueAt: state => `https://signin.example.test/?state=${state}`,
        continuation: { claimed: query.get('tenant') ?? EXTERNAL_TENANT },
      }
    }
    return {
      externalTenantId: continuation?.claimed ?? query.get('tenant') ?? EXTERNAL_TENANT,
      displayName: 'Contoso',
    }
  },
  mintToken: async () => {
    script.mints++
    return {
      accessToken: `token-${script.mints}`,
      expiresAt: new Date(Date.now() + 3_600_000),
      scopes: ['Everything.Read'],
    }
  },
  directory: {
    users: async (ctx, cursor) => {
      await ctx.token()
      takeFailure()
      return script.users.get(cursor) ?? empty('users-delta-idle')
    },
    groups: async (ctx, cursor) => {
      await ctx.token()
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
      await ctx.token()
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
