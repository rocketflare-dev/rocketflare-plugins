/**
 * Microsoft 365 as an integration of the kit, inside the host on real Postgres: the consent hook
 * (what it binds and refuses), the health probe, and the two rules the integration is built to
 * keep, each named by its number — R1 "foundational capabilities that make building integrations
 * fast, secure, simple to maintain and operate" and R2 "they need to be manageable". Who may
 * read what is synced is `./page-access.test.ts`.
 */
import { rows } from '@rocketflare/kit-sdk/db'
import { IntegrationError } from '@rocketflare/kit-sdk/integrations'
import {
  integrationConnections,
  integrationInstallations,
} from '@rocketflare/kit-sdk/schema-symbols'
import {
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  sessionCookieHeader,
  setupTestDatabase,
  stubs,
} from '@rocketflare/kit-testkit/integration'
import { connectAs, fakeVendor } from '@rocketflare/kit-testkit/integrations'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ConsentError } from '../../src/graph'
import { consentWaits, m365Integration } from '../../src/integration'
import { fakeEntra, fakeMicrosoft } from '../entra-fixture'

/** A queued job, as the test queue records it. */
type QueuedSync = { type: string; payload: { tenantId: string; connectionId?: string } }

const db = setupTestDatabase()
const KEY = 'testkit-integrations-key-0123456789-abcdefghijklmnopqrstuvwxyz'
const env = createTestEnv({ FEATURES_ENABLED: 'integrations', OAUTH_ENCRYPTION_KEY: KEY })
const TENANT = '0b1c2d3e-4f50-4a61-8b72-9c83d4e5f607'
const OTHER = '11111111-2222-4333-8444-555555555555'
const ROLES = ['User.Read.All', 'Group.Read.All', 'Calendars.Read']

function jwt(payload: object): string {
  const b64 = (o: object) =>
    btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `${b64({ alg: 'none' })}.${b64(payload)}.sig`
}
const grantedToken = (tid = TENANT, roles = ROLES) => jwt({ tid, roles })

const vendor = fakeVendor({
  hosts: ['graph.microsoft.com', 'login.microsoftonline.com'],
  routes: {
    '/v1.0/organization': { value: [{ id: TENANT, displayName: 'Contoso' }] },
    // The kit subscribes a connection to Graph change notifications when it is made.
    'POST /v1.0/subscriptions': () => ({ id: crypto.randomUUID() }),
  },
})

let tenantId: string
let ownerId: string
let ownerCookie: Record<string, string>

beforeAll(async () => {
  consentWaits.ms = [0, 0]
  tenantId = (await createTestTenant(db)).id
  const owner = await createTestUser(db)
  ownerId = owner.id
  await linkUserToTenant(db, owner.id, tenantId, 'owner')
  ownerCookie = sessionCookieHeader(await createTestSession(db, owner.id, tenantId))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vendor.reset()
})

describe('the consent hook, step by step', () => {
  const app = { clientId: 'entra-app', clientSecret: 'entra-secret' }
  const REDIRECT = 'https://app.example.com/api/integrations/callback'
  const step = (
    params: Record<string, string>,
    over: { token?: string; continuation?: Record<string, string>; fetch?: typeof fetch } = {}
  ) =>
    m365Integration.completeConsent?.({
      params,
      exchange: async () => ({ accessToken: over.token ?? grantedToken() }),
      redirectUri: REDIRECT,
      app,
      fetch: over.fetch ?? (async () => new Response('{}', { status: 500 })),
      nonce: 'n-1',
      ...(over.continuation ? { continuation: over.continuation } : {}),
    } as never)

  it('answers a second sign-in at the named tenant, on a declared host, and binds nothing itself', async () => {
    const answer = await step({ admin_consent: 'True', tenant: TENANT.toUpperCase() })
    expect(answer).toHaveProperty('continue')
    const next = (answer as { continue: { url: string; state: Record<string, string> } }).continue
    const url = new URL(next.url)
    expect(url.host).toBe('login.microsoftonline.com')
    expect(url.pathname).toBe(`/${TENANT}/oauth2/v2.0/authorize`)
    expect(url.searchParams.get('client_id')).toBe(app.clientId)
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT)
    expect(url.searchParams.get('nonce')).toBe('n-1')
    expect(url.searchParams.has('state')).toBe(false)
    expect(next.state).toEqual({ tenant: TENANT })
  })

  it('refuses a redirect that is not a granted consent for the tenant it names, before any sign-in', async () => {
    const refused: [Record<string, string>, string][] = [
      [{ admin_consent: 'False', tenant: TENANT }, grantedToken()],
      [{ admin_consent: 'True', tenant: 'common' }, grantedToken()],
      [{ admin_consent: 'True' }, grantedToken()],
      [{ admin_consent: 'True', tenant: TENANT }, grantedToken(OTHER)],
      [{ admin_consent: 'True', tenant: TENANT }, grantedToken(TENANT, ['User.Read.All'])],
      [{ error: 'access_denied', error_description: 'AADSTS65004: declined\r\nTrace ID: x' }, ''],
    ]
    for (const [params, token] of refused) {
      await expect(step(params, { token })).rejects.toBeInstanceOf(ConsentError)
    }
    await expect(step({ error: 'consent_required' })).rejects.toMatchObject({
      code: 'admin_consent_required',
    })
  })

  it('waits for Microsoft to catch up with an approval, and gives up on one that never comes', async () => {
    const late = (answers: (string | Error)[]) => {
      let asked = 0
      const answer = m365Integration.completeConsent?.({
        params: { admin_consent: 'True', tenant: TENANT },
        exchange: async () => {
          const next = answers[Math.min(asked++, answers.length - 1)] as string | Error
          if (next instanceof Error) throw next
          return { accessToken: next }
        },
        redirectUri: REDIRECT,
        app,
        fetch: async () => new Response('{}', { status: 500 }),
        nonce: 'n-1',
      } as never)
      return { answer, asked: () => asked }
    }
    const partial = grantedToken(TENANT, ['User.Read.All'])
    const caughtUp = late([new Error('AADSTS7000229'), partial, grantedToken()])
    await expect(caughtUp.answer).resolves.toHaveProperty('continue')
    const never = late([partial])
    await expect(never.answer).rejects.toMatchObject({ code: 'admin_consent_required' })
    expect(never.asked()).toBe(3)
  })

  it('the second step needs a code, the app’s secret and the tenant the kit carried', async () => {
    const entra = await fakeEntra(TENANT, { aud: app.clientId, nonce: 'n-1' })
    const continuation = { tenant: TENANT }
    await expect(step({ code: 'c' }, { continuation, fetch: entra.fetch })).resolves.toEqual({
      externalTenantId: TENANT,
    })
    await expect(step({}, { continuation, fetch: entra.fetch })).rejects.toBeInstanceOf(
      ConsentError
    )
    await expect(
      step({ code: 'c' }, { continuation: { tenant: 'common' }, fetch: entra.fetch })
    ).rejects.toBeInstanceOf(ConsentError)
    const noSecret = m365Integration.completeConsent?.({
      params: { code: 'c' },
      exchange: async () => ({ accessToken: grantedToken() }),
      redirectUri: REDIRECT,
      app: { clientId: app.clientId },
      fetch: entra.fetch,
      nonce: 'n-1',
      continuation,
    } as never)
    await expect(noSecret).rejects.toBeInstanceOf(ConsentError)
  })
})

/** The whole connect, over HTTP against a fake Microsoft: what is bound, and when. */
describe('the admin proof, end to end', () => {
  const SETTINGS = '/settings/integrations'
  const CLIENT_ID = 'entra-app'

  async function newOrg() {
    const t = (await createTestTenant(db)).id
    const owner = await createTestUser(db)
    await linkUserToTenant(db, owner.id, t, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, owner.id, t))
    const on = await request(
      '/api/integrations/m365/installation',
      { method: 'PUT', headers: cookie },
      {
        env,
        json: {
          enabled: true,
          appMode: 'own_app',
          ownApp: { clientId: CLIENT_ID, clientSecret: 'entra-secret' },
        },
      }
    )
    expect(on.status).toBe(200)
    return { tenantId: t, cookie }
  }

  // The public callback is rate limited per client address; each call here is a different "browser".
  let browser = 0
  const callback = (cookie: Record<string, string>, query: Record<string, string>) =>
    request(
      `/api/integrations/callback?${new URLSearchParams(query)}`,
      {
        method: 'GET',
        headers: { ...cookie, 'cf-connecting-ip': `10.20.${browser >> 8}.${browser++ & 255}` },
      },
      { env }
    )

  async function bound(tenantId: string) {
    const [installation] = await db
      .select()
      .from(integrationInstallations)
      .where(eq(integrationInstallations.tenantId, tenantId))
    const connections = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.tenantId, tenantId))
    return { tenant: installation?.externalTenantId ?? null, connections: connections.length }
  }

  /** Start, come back from the consent page, then from the sign-in; answer where each redirect led. */
  async function connect(microsoft: Awaited<ReturnType<typeof fakeMicrosoft>>, tenant = TENANT) {
    const org = await newOrg()
    vi.stubGlobal('fetch', microsoft.fetch)
    const started = await request(
      '/api/integrations/m365/connections',
      { method: 'POST', headers: org.cookie },
      { env, json: { method: 'oauth2', owner: 'org', flow: 'admin_consent' } }
    )
    expect(started.status).toBe(200)
    const consentUrl = new URL(((await started.json()) as { url: string }).url)
    expect(consentUrl.host).toBe('login.microsoftonline.com')
    // Everything Entra requires here: it refuses the address when one is missing.
    expect(consentUrl.pathname).toBe('/organizations/v2.0/adminconsent')
    expect(consentUrl.searchParams.get('scope')).toBe('https://graph.microsoft.com/.default')
    for (const name of ['client_id', 'redirect_uri', 'state']) {
      expect(consentUrl.searchParams.get(name), name).toBeTruthy()
    }
    // Entra's redirect after consent: a claim, nothing more.
    const first = await callback(org.cookie, {
      state: consentUrl.searchParams.get('state') as string,
      admin_consent: 'True',
      tenant,
    })
    const afterConsent = new URL(first.headers.get('location') as string, 'https://app.example.com')
    const signIn = afterConsent.host === 'login.microsoftonline.com' ? afterConsent : null
    let afterSignIn: URL | null = null
    if (signIn) {
      microsoft.setNonce(signIn.searchParams.get('nonce') as string)
      const second = await callback(org.cookie, {
        state: signIn.searchParams.get('state') as string,
        code: 'the-code',
      })
      afterSignIn = new URL(second.headers.get('location') as string, 'https://app.example.com')
    }
    return { org, afterConsent, signIn, afterSignIn }
  }

  it('R1 the tenant is bound only after the administrator who signed in is proved', async () => {
    const microsoft = await fakeMicrosoft({ tenant: TENANT, clientId: CLIENT_ID })
    const run = await connect(microsoft)
    // Step one sent the browser to the named tenant's own sign-in, and bound nothing.
    expect(run.signIn?.pathname).toBe(`/${TENANT}/oauth2/v2.0/authorize`)
    expect(run.signIn?.searchParams.get('client_id')).toBe(CLIENT_ID)
    expect(run.signIn?.searchParams.get('nonce')).toMatch(/^[0-9a-f-]{36}$/)
    expect(new URL(run.signIn?.searchParams.get('redirect_uri') as string).pathname).toBe(
      '/api/integrations/callback'
    )
    // Step two proved it, then the kit bound the tenant and made the connection.
    expect(run.afterSignIn?.pathname).toBe(SETTINGS)
    expect(run.afterSignIn?.searchParams.get('connected')).toBe('m365')
    expect(await bound(run.org.tenantId)).toEqual({ tenant: TENANT, connections: 1 })
    expect(microsoft.signIns).toBe(1)
  })

  it('R1 connecting queues the first sync for this organisation, ids only, without waiting for the hourly tick', async () => {
    const own = crypto.randomUUID() // a tenant no other test in this file has bound
    const microsoft = await fakeMicrosoft({ tenant: own, clientId: CLIENT_ID })
    const queued = () => stubs(env).queue.messages.map(m => m.body as QueuedSync)
    const before = queued().length
    const run = await connect(microsoft, own)
    expect(run.afterSignIn?.searchParams.get('connected')).toBe('m365')
    const [connection] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.tenantId, run.org.tenantId))
    const mine = queued()
      .slice(before)
      .filter(job => job.payload.tenantId === run.org.tenantId)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({
      type: 'm365.sync',
      payload: { tenantId: run.org.tenantId, connectionId: connection?.id },
    })
    // Ids only: nothing but the two ids travels, and no other organisation is addressed.
    expect(Object.keys(mine[0]?.payload ?? {}).sort()).toEqual(['connectionId', 'tenantId'])
    expect(JSON.stringify(mine[0])).not.toMatch(/token|secret|entra/i)
  })

  const refusals: [string, Parameters<typeof fakeMicrosoft>[0]['idClaims'], 'other-key'?][] = [
    ['a sign-in for another tenant (tid)', { tid: OTHER }],
    ['a nonce that is not the one the kit asked for', { nonce: 'not-the-nonce' }],
    [
      'a person with no administrator role among wids',
      { wids: ['b79fbf4d-3ef9-4689-8143-76b194e85509'] },
    ],
    ['a signature that is not the tenant’s', {}, 'other-key'],
  ]
  for (const [name, idClaims, signWith] of refusals) {
    it(`R1 refuses ${name} and binds nothing`, async () => {
      const microsoft = await fakeMicrosoft({
        tenant: TENANT,
        clientId: CLIENT_ID,
        idClaims,
        ...(signWith ? { signWith } : {}),
      })
      const run = await connect(microsoft)
      expect(run.afterSignIn?.pathname).toBe(SETTINGS)
      expect(run.afterSignIn?.searchParams.get('integration_error')).toBe('consent_refused')
      expect(await bound(run.org.tenantId)).toEqual({ tenant: null, connections: 0 })
    })
  }

  it('R1 refuses a consent the tenant did not grant before it asks anybody to sign in', async () => {
    const microsoft = await fakeMicrosoft({
      tenant: TENANT,
      clientId: CLIENT_ID,
      appToken: { roles: ['User.Read.All'] },
    })
    const run = await connect(microsoft)
    expect(run.signIn).toBeNull()
    expect(run.afterConsent.searchParams.get('integration_error')).toBe('consent_refused')
    expect(microsoft.signIns).toBe(0)
    expect(await bound(run.org.tenantId)).toEqual({ tenant: null, connections: 0 })
  })

  it('R2 a refused proof is a plain code on Settings, leaves nothing to clean up, and the admin may start again', async () => {
    const bad = await fakeMicrosoft({ tenant: TENANT, clientId: CLIENT_ID, idClaims: { wids: [] } })
    const first = await connect(bad)
    expect(first.afterSignIn?.searchParams.get('integration_error')).toBe('consent_refused')
    expect(first.afterSignIn?.toString()).not.toMatch(/AADSTS|id_token|entra-secret/)
    expect(await bound(first.org.tenantId)).toEqual({ tenant: null, connections: 0 })
    // The same organisation starts again from Settings and gets through with an administrator.
    const good = await fakeMicrosoft({ tenant: TENANT, clientId: CLIENT_ID })
    vi.stubGlobal('fetch', good.fetch)
    const started = await request(
      '/api/integrations/m365/connections',
      { method: 'POST', headers: first.org.cookie },
      { env, json: { method: 'oauth2', owner: 'org', flow: 'admin_consent' } }
    )
    expect(started.status).toBe(200)
  })
})

describe('a migrated 4.x connection', () => {
  const CLIENT_ID = 'entra-app'
  const credentialNames = async (connectionId: string) =>
    rows<{ name: string }>(
      await db.execute(
        sql`select name from integration_credentials where connection_id = ${connectionId}::uuid order by name`
      )
    ).map(r => r.name)

  it('R2 mints its own app-only token and calls Graph with no grant row, and the plugin writes no credential', async () => {
    const t = (await createTestTenant(db)).id
    const owner = await createTestUser(db)
    await linkUserToTenant(db, owner.id, t, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, owner.id, t))
    const on = await request(
      '/api/integrations/m365/installation',
      { method: 'PUT', headers: cookie },
      {
        env,
        json: {
          enabled: true,
          appMode: 'own_app',
          ownApp: { clientId: CLIENT_ID, clientSecret: 'entra-secret' },
        },
      }
    )
    expect(on.status).toBe(200)
    const externalTenant = crypto.randomUUID()
    // What the 4.x data migration leaves: the tenant bound, a connection, a cached token that has
    // expired, and no `grant` (SQL has no keyring to seal one with).
    await db
      .update(integrationInstallations)
      .set({ externalTenantId: externalTenant })
      .where(eq(integrationInstallations.tenantId, t))
    const microsoft = await fakeMicrosoft({ tenant: externalTenant, clientId: CLIENT_ID })
    const connected = await connectAs(
      db,
      { id: t },
      { id: owner.id },
      m365Integration,
      { access: { value: 'expired-4x-token', expiresAt: new Date(Date.now() - 3_600_000) } },
      { owner: 'org', vendor: { fetchAs: () => microsoft.fetch } }
    )
    expect(await credentialNames(connected.connection.id)).toEqual(['access'])
    const client = connected.client({ ranAs: 'system:m365', userId: null })
    const res = await client.fetch('https://graph.microsoft.com/v1.0/organization')
    expect(res.status).toBe(200)

    // The kit minted the token: the installation's app, in the installation's tenant.
    const mint = microsoft.calls.find(c => c.grant === 'client_credentials')
    expect(mint?.path).toBe(`/${externalTenant}/oauth2/v2.0/token`)
    expect(microsoft.calls.map(c => c.path).at(-1)).toBe('/v1.0/organization')
    // Only the kit's cached token is stored: no `grant` appeared, written by anybody.
    expect(await credentialNames(connected.connection.id)).toEqual(['access'])
  })

  it('R2 an installation with no tenant bound is refused rather than guessed', async () => {
    const t = (await createTestTenant(db)).id
    const owner = await createTestUser(db)
    await linkUserToTenant(db, owner.id, t, 'owner')
    const microsoft = await fakeMicrosoft({ tenant: TENANT, clientId: CLIENT_ID })
    const connected = await connectAs(
      db,
      { id: t },
      { id: owner.id },
      m365Integration,
      {},
      { owner: 'org', vendor: { fetchAs: () => microsoft.fetch } }
    )
    const failure = await connected
      .client({ ranAs: 'system:m365', userId: null })
      .fetch('https://graph.microsoft.com/v1.0/organization')
      .catch(e => e)
    expect(failure).toMatchObject({ code: 'credential_missing' })
    expect(microsoft.calls).toHaveLength(0)
  })
})

describe('health', () => {
  const probe = (
    client = vendor.client('system:test', { credentials: { access: grantedToken() } })
  ) => m365Integration.health?.(client)

  it('is ok when the organisation reads and the permissions are still granted', async () => {
    await expect(probe()).resolves.toMatchObject({ ok: true })
  })

  it('asks for a reconnect, in plain words, when Microsoft refuses', async () => {
    const refusing = fakeVendor({
      hosts: ['graph.microsoft.com'],
      routes: { '/v1.0/organization': new Response('{}', { status: 403 }) },
    })
    const result = await m365Integration.health?.(refusing.client('system:test'))
    expect(result).toMatchObject({ ok: false, needsReconnect: true })
    expect(JSON.stringify(result)).not.toMatch(/AADSTS|403|Bearer/)
  })

  it('asks for a reconnect when a permission was withdrawn', async () => {
    const result = await probe(
      vendor.client('system:test', {
        credentials: { access: grantedToken(TENANT, ['User.Read.All']) },
      })
    )
    expect(result).toMatchObject({ ok: false, needsReconnect: true })
  })
})

describe('R1 foundational: fast to build, secure by construction', () => {
  it('R1 the integration is a declaration: pinned hosts, no token of its own, and the client refuses any other host', async () => {
    expect(m365Integration.hosts).toEqual(['graph.microsoft.com', 'login.microsoftonline.com'])
    expect(m365Integration.ownership).toBe('org')
    const connected = await connectAs(
      db,
      { id: tenantId },
      { id: ownerId },
      m365Integration,
      { access: { value: grantedToken(), expiresAt: new Date(Date.now() + 3_600_000) } },
      { owner: 'org', vendor }
    )
    const client = connected.client({ ranAs: 'system:m365', userId: null })
    // The kit's client attaches the credential; the call is recorded as the system's.
    const res = await client.fetch('https://graph.microsoft.com/v1.0/organization')
    expect(res.ok).toBe(true)
    expect(vendor.calls[0]?.headers.get('authorization')).toBe(`Bearer ${grantedToken()}`)
    expect(vendor.calls[0]?.ranAs).toBe('system:m365')
    // Nothing else is reachable with it, however it is asked for.
    await expect(client.fetch('https://evil.example/steal')).rejects.toBeInstanceOf(
      IntegrationError
    )
    await expect(client.fetch('https://graph.microsoft.com.evil.example/x')).rejects.toBeInstanceOf(
      IntegrationError
    )
    expect(vendor.calls).toHaveLength(1)
  })

  it('R1 the connection a person reads never carries a token', async () => {
    const list = await request('/api/integrations/connections', { headers: ownerCookie }, { env })
    expect(list.status).toBe(200)
    expect(JSON.stringify(await json(list))).not.toContain(grantedToken())
  })
})

describe('R2 manageable: seen, tested, explained and removable in Settings → Integrations', () => {
  it('R2 an admin sees the connection, tests it, and is told in plain words when Microsoft stops accepting it', async () => {
    const t = (await createTestTenant(db)).id
    const owner = await createTestUser(db)
    await linkUserToTenant(db, owner.id, t, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, owner.id, t))
    const connected = await connectAs(
      db,
      { id: t },
      { id: owner.id },
      m365Integration,
      { access: { value: grantedToken(), expiresAt: new Date(Date.now() + 3_600_000) } },
      { owner: 'org', vendor }
    )
    const id = connected.connection.id

    const list = await json<{ items: { id: string; integrationId: string }[] }>(
      await request('/api/integrations/connections', { headers: cookie }, { env })
    )
    expect(list.items.find(c => c.id === id)).toMatchObject({ integrationId: 'm365' })

    vendor.install()
    const ok = await request(
      `/api/integrations/connections/${id}/test`,
      { method: 'POST', headers: cookie },
      { env }
    )
    expect(ok.status).toBe(200)
    expect(await json(ok)).toMatchObject({ state: 'healthy' })

    const refusing = fakeVendor({
      hosts: ['graph.microsoft.com', 'login.microsoftonline.com'],
      routes: { '/v1.0/organization': new Response('{}', { status: 403 }) },
    })
    vi.stubGlobal('fetch', refusing.fetch)
    const bad = await request(
      `/api/integrations/connections/${id}/test`,
      { method: 'POST', headers: cookie },
      { env }
    )
    const body = await json<{ state: string; problem: { message: string } | null }>(bad)
    expect(body.state).toBe('needs_reconnect')
    expect(body.problem?.message).toMatch(/consent again/)
  })
})
