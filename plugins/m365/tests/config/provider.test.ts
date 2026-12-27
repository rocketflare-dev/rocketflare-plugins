/**
 * The Microsoft 365 provider with no database and no network: every Graph and Entra call is a fake
 * `fetch`, so these pin what Microsoft is sent (the consent URL, the token grant, the delta
 * requests and their headers), how its answers are normalised (partial deltas, guests, UTC,
 * removals, membership deltas), and how each of its failures steers the engine.
 */

import { IntegrationError } from '@rocketflare/kit-sdk/integrations'
import { describe, expect, it, vi } from 'vitest'
import {
  ConsentError,
  exchangeCodeForIdToken,
  type FetchLike,
  graphGet,
  graphUrl,
  tokenRoles,
  verifyConsentIdToken,
} from '../../src/graph'
import {
  m365Provider,
  toCalendarEvent,
  toDirectoryGroup,
  toDirectoryUser,
  userEmail,
} from '../../src/sync/graph-provider'
import {
  CursorExpiredError,
  M365AuthError,
  RetryLaterError,
  type SourceCtx,
} from '../../src/sync/provider-contract'
import { ENTRA_CLIENT_ID as CLIENT_ID, fakeEntra as fakeEntraFor } from '../entra-fixture'

type Captured = { url: string; init: RequestInit | undefined }

function fakeFetch(...answers: Response[]) {
  const calls: Captured[] = []
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init })
    const next = answers.shift()
    if (!next) throw new Error(`unexpected request to ${String(input)}`)
    return next
  })
  return { fetch, calls }
}

const header = (c: Captured | undefined, name: string) => new Headers(c?.init?.headers).get(name)
const TENANT = '0b1c2d3e-4f50-4a61-8b72-9c83d4e5f607'
const OTHER_TENANT = '11111111-2222-4333-8444-555555555555'
const fakeEntra = (
  claims: Record<string, unknown> = {},
  options: { signWith?: 'other-key' } = {}
) => fakeEntraFor(TENANT, claims, options)

/** A source context whose client is the kit's, over a fake Graph: no header of ours, the client adds it. */
function ctx(fetch: typeof globalThis.fetch): SourceCtx {
  return {
    connection: { id: 'c', tenantId: 't', externalTenantId: TENANT, settings: {} },
    client: {
      fetch: (input, init) => fetch(input, init),
      credentials: async () => ({}),
      sdk: () => {
        throw new Error('no sdk')
      },
      connection: { id: 'c', ownerType: 'org', ownerUserId: null },
      actingAs: 'system:m365',
      baseUrl: null,
      environment: null,
      settings: async () => ({}) as never,
    } satisfies SourceCtx['client'],
    logger: { debug() {}, info() {}, warn() {}, error() {} } as unknown as SourceCtx['logger'],
  }
}

/** A JWT whose payload carries `roles` — all `tokenRoles` reads. */
function jwt(payload: object): string {
  const b64 = (o: object) =>
    btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `${b64({ alg: 'none' })}.${b64(payload)}.sig`
}

describe("the id_token proof (the consent hook's second step, see integration.ts)", () => {
  const proof = (idToken: string, fetch: FetchLike) =>
    verifyConsentIdToken(fetch, idToken, { tenant: TENANT, clientId: CLIENT_ID, nonce: 'n-1' })

  it('accepts an id token Microsoft signed for that tenant and an administrator', async () => {
    const entra = await fakeEntra()
    const idToken = await exchangeCodeForIdToken(entra.fetch, {
      tenant: TENANT,
      clientId: CLIENT_ID,
      clientSecret: 'shh',
      code: 'the-code',
      redirectUri: 'https://app.example/cb',
    })
    await expect(proof(idToken, entra.fetch)).resolves.toBeUndefined()
    expect(entra.tokenRequests).toEqual([`/${TENANT}/oauth2/v2.0/token`])
  })

  it('refuses evidence that does not hold', async () => {
    const claimsWrong: Record<string, unknown>[] = [
      { tid: OTHER_TENANT },
      { aud: 'someone-else' },
      { iss: `https://login.microsoftonline.com/${OTHER_TENANT}/v2.0` },
      { nonce: 'n-other' },
      { wids: ['b79fbf4d-3ef9-4689-8143-76b194e85509'] },
      { wids: undefined },
    ]
    for (const claims of claimsWrong) {
      const entra = await fakeEntra(claims)
      const idToken = await exchangeCodeForIdToken(entra.fetch, {
        tenant: TENANT,
        clientId: CLIENT_ID,
        clientSecret: 'shh',
        code: 'c',
        redirectUri: 'https://app.example/cb',
      })
      await expect(proof(idToken, entra.fetch)).rejects.toBeInstanceOf(ConsentError)
    }
    const unsigned = await fakeEntra({}, { signWith: 'other-key' })
    const idToken = await exchangeCodeForIdToken(unsigned.fetch, {
      tenant: TENANT,
      clientId: CLIENT_ID,
      clientSecret: 'shh',
      code: 'c',
      redirectUri: 'https://app.example/cb',
    })
    await expect(proof(idToken, unsigned.fetch)).rejects.toBeInstanceOf(ConsentError)
  })
})

describe('tokens', () => {
  it('reads no roles from a token that has none, or is not a JWT', () => {
    expect(tokenRoles(jwt({}))).toEqual([])
    expect(tokenRoles('opaque')).toEqual([])
    expect(tokenRoles(jwt({ roles: ['User.Read.All'] }))).toEqual(['User.Read.All'])
  })
})

describe('Graph requests', () => {
  it('never sends the token anywhere but graph.microsoft.com', async () => {
    expect(() => graphUrl('https://evil.example/v1.0/users/delta')).toThrow(/Refusing/)
    const { fetch } = fakeFetch()
    await expect(
      graphGet(ctx(fetch).client, 'https://graph.microsoft.com.evil.example/x', 'directory')
    ).rejects.toThrow(/Refusing/)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('maps throttling, expired cursors and refusals onto the engine’s errors', async () => {
    const cases: [Response, 'directory' | 'mailbox', unknown][] = [
      [
        new Response('', { status: 429, headers: { 'Retry-After': '12' } }),
        'directory',
        RetryLaterError,
      ],
      [new Response('', { status: 503 }), 'mailbox', RetryLaterError],
      [new Response('', { status: 410 }), 'directory', CursorExpiredError],
      [
        Response.json({ error: { code: 'syncStateNotFound' } }, { status: 400 }),
        'mailbox',
        CursorExpiredError,
      ],
      [
        Response.json({ error: { code: 'Authorization_RequestDenied' } }, { status: 403 }),
        'directory',
        M365AuthError,
      ],
    ]
    for (const [res, access, kind] of cases) {
      const { fetch } = fakeFetch(res)
      await expect(graphGet(ctx(fetch).client, '/v1.0/users/delta', access)).rejects.toBeInstanceOf(
        kind as never
      )
    }
    // A single mailbox refusing is that mailbox's problem, not the installation's.
    const { fetch } = fakeFetch(
      Response.json({ error: { code: 'ErrorAccessDenied' } }, { status: 403 })
    )
    const err = await graphGet(
      ctx(fetch).client,
      '/v1.0/users/x/calendarView/delta',
      'mailbox'
    ).catch(e => e)
    expect(err).not.toBeInstanceOf(M365AuthError)
    expect(String(err)).toContain('ErrorAccessDenied')
  })
})

describe('the kit client’s own throttle', () => {
  it('a 429 longer than the client waits is a retry the engine re-schedules', async () => {
    const client = {
      fetch: async () => {
        throw new IntegrationError('rate_limited', 'slow down', { retryAfterSeconds: 75 })
      },
    }
    await expect(graphGet(client, '/v1.0/users/delta', 'directory')).rejects.toMatchObject({
      retryAfterSeconds: 75,
    })
  })
})

describe('directory', () => {
  it('pages users/delta: a next link, then the delta link, removals separated', async () => {
    const { fetch, calls } = fakeFetch(
      Response.json({
        value: [
          {
            id: 'u1',
            displayName: 'Ada',
            mail: 'Ada@contoso.com',
            jobTitle: null,
            accountEnabled: true,
          },
        ],
        '@odata.nextLink': 'https://graph.microsoft.com/v1.0/users/delta?$skiptoken=abc',
      }),
      Response.json({
        value: [{ id: 'u2', '@removed': { reason: 'deleted' } }],
        '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/users/delta?$deltatoken=xyz',
      })
    )
    const first = await m365Provider.directory.users(ctx(fetch), null)
    expect(first).toMatchObject({
      items: [
        { externalId: 'u1', email: 'Ada@contoso.com', displayName: 'Ada', accountEnabled: true },
      ],
      removed: [],
      next: 'https://graph.microsoft.com/v1.0/users/delta?$skiptoken=abc',
      final: null,
    })
    expect(calls[0]?.url).toContain(
      '/v1.0/users/delta?$select=id,displayName,mail,userPrincipalName,jobTitle,accountEnabled'
    )
    // The plugin sets no credential: the kit's client does.
    expect(header(calls[0], 'authorization')).toBeNull()
    expect(header(calls[0], 'x-ms-throttle-priority')).toBe('low')

    const second = await m365Provider.directory.users(ctx(fetch), first.next)
    expect(second).toEqual({
      items: [],
      removed: ['u2'],
      next: null,
      final: 'https://graph.microsoft.com/v1.0/users/delta?$deltatoken=xyz',
    })
    expect(calls[1]?.url).toBe('https://graph.microsoft.com/v1.0/users/delta?$skiptoken=abc')
  })

  it('keeps a partial delta partial, and never uses a guest UPN as an address', () => {
    expect(toDirectoryUser({ id: 'u1', jobTitle: 'CTO' })).toEqual({
      externalId: 'u1',
      jobTitle: 'CTO',
    })
    expect(userEmail({ mail: null, userPrincipalName: 'ada@contoso.com' })).toBe('ada@contoso.com')
    expect(
      userEmail({ mail: null, userPrincipalName: 'ada_gmail.com#EXT#@contoso.onmicrosoft.com' })
    ).toBeNull()
    expect(toDirectoryUser({ id: 'u1', accountEnabled: false })).toEqual({
      externalId: 'u1',
      accountEnabled: false,
    })
  })

  it('turns members@delta into people added and removed, ignoring non-people', () => {
    expect(
      toDirectoryGroup({
        id: 'g1',
        displayName: 'Eng',
        'members@delta': [
          { '@odata.type': '#microsoft.graph.user', id: 'u1' },
          { '@odata.type': '#microsoft.graph.user', id: 'u2', '@removed': { reason: 'deleted' } },
          { '@odata.type': '#microsoft.graph.group', id: 'g-nested' },
        ],
      })
    ).toEqual({
      externalId: 'g1',
      displayName: 'Eng',
      members: { mode: 'delta', added: ['u1'], removed: ['u2'] },
    })
  })
})

describe('calendar', () => {
  it('asks for the window in UTC and normalises events', async () => {
    const { fetch, calls } = fakeFetch(
      Response.json({
        value: [
          {
            id: 'e1',
            subject: 'Standup',
            start: { dateTime: '2026-10-01T09:00:00.0000000', timeZone: 'UTC' },
            end: { dateTime: '2026-10-01T09:15:00.0000000', timeZone: 'UTC' },
            isAllDay: false,
            location: { displayName: 'Room 1' },
            organizer: { emailAddress: { name: 'Ada', address: 'ada@contoso.com' } },
            attendees: [
              {
                emailAddress: { address: 'bob@contoso.com', name: 'Bob' },
                status: { response: 'accepted' },
              },
            ],
            webLink: 'https://outlook.office365.com/owa/?itemid=e1',
          },
          { id: 'e2', '@removed': { reason: 'deleted' } },
        ],
        '@odata.deltaLink':
          'https://graph.microsoft.com/v1.0/users/u1/calendarView/delta?$deltatoken=d',
      })
    )
    const window = {
      start: new Date('2026-09-01T00:00:00Z'),
      end: new Date('2026-12-30T00:00:00Z'),
    }
    const page = await m365Provider.calendar?.events(
      { ...ctx(fetch), subject: { externalId: 'u1', email: 'ada@contoso.com' }, window },
      null
    )
    const url = new URL(calls[0]?.url ?? '')
    expect(url.pathname).toBe('/v1.0/users/u1/calendarView/delta')
    expect(url.searchParams.get('startDateTime')).toBe('2026-09-01T00:00:00.000Z')
    expect(url.searchParams.get('endDateTime')).toBe('2026-12-30T00:00:00.000Z')
    expect(header(calls[0], 'prefer')).toContain('outlook.timezone="UTC"')
    expect(page?.removed).toEqual(['e2'])
    expect(page?.items[0]).toMatchObject({
      externalId: 'e1',
      title: 'Standup',
      startsAt: new Date('2026-10-01T09:00:00Z'),
      endsAt: new Date('2026-10-01T09:15:00Z'),
      location: 'Room 1',
      organizerEmail: 'ada@contoso.com',
      attendees: [{ email: 'bob@contoso.com', name: 'Bob', response: 'accepted' }],
    })
    expect(page?.final).toContain('$deltatoken=d')
  })

  it('drops an event with no usable time rather than inventing one', () => {
    expect(toCalendarEvent({ id: 'x', subject: 'broken' })).toBeNull()
  })
})
