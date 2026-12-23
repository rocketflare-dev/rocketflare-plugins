/**
 * Microsoft Graph change notifications for the Microsoft 365 integration, inside the host on real
 * Postgres and through the real public route `/api/hooks/integrations/e/:endpointId`, against a fake
 * Microsoft (`../entra-fixture.ts`) that keeps subscriptions, enforces Microsoft's lifetimes and
 * validates a notification URL the way Graph does:
 *
 * - connecting subscribes to `users` and `groups`, with the endpoint's URL and secret (`clientState`);
 * - the `validationToken` handshake is answered before any signature exists;
 * - a `clientState` mismatch, in any item of a batch, is the one 404 and stores nothing;
 * - a notification becomes an event of ids and a request for `connectors` to sync that collection;
 * - renewal extends the expiry in place; a rotated secret re-creates the subscription;
 * - disconnecting ends the subscriptions at Microsoft.
 *
 * R1 "I want this to be a set of foundational capabilities that make building integrations fast,
 * secure, simple to maintain and operate."
 */
import { integrationConnections } from '@rocketflare/kit-sdk/schema-symbols'
import {
  createExecutionContext,
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  deliverEvents,
  json,
  linkUserToTenant,
  request,
  runCron,
  runQueuedJobs,
  sessionCookieHeader,
  setupTestDatabase,
  stubs,
  waitOnExecutionContext,
} from '@rocketflare/kit-testkit/integration'
import { eq, sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DIRECTORY_SUBSCRIPTION_MINUTES } from '../../src/notifications'
import { fakeMicrosoft, MAX_MINUTES } from '../entra-fixture'

const db = setupTestDatabase()
const KEY = 'testkit-integrations-key-0123456789-abcdefghijklmnopqrstuvwxyz'
const env = createTestEnv({
  FEATURES_ENABLED: 'integrations',
  OAUTH_ENCRYPTION_KEY: KEY,
  // Graph refuses a notification URL that is not https.
  APP_URL: 'https://app.example.com',
})
const CLIENT_ID = 'entra-app'
const HOURLY = '16 * * * *'

afterEach(() => vi.unstubAllGlobals())

// ---- helpers --------------------------------------------------------------------------------------

let browser = 0
const callback = (cookie: Record<string, string>, query: Record<string, string>) =>
  request(
    `/api/integrations/callback?${new URLSearchParams(query)}`,
    {
      method: 'GET',
      headers: { ...cookie, 'cf-connecting-ip': `10.40.${browser >> 8}.${browser++ & 255}` },
    },
    { env }
  )

interface Org {
  tenantId: string
  cookie: Record<string, string>
  connectionId: string
  endpointId: string
  url: string
  microsoft: Awaited<ReturnType<typeof fakeMicrosoft>>
}

/** An organisation that has consented and signed in: connected, so subscribed. */
async function connectedOrg(): Promise<Org> {
  const tenantId = (await createTestTenant(db)).id
  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenantId, 'owner')
  const cookie = sessionCookieHeader(await createTestSession(db, owner.id, tenantId))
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

  const azure = crypto.randomUUID()
  const microsoft = await fakeMicrosoft({ tenant: azure, clientId: CLIENT_ID })
  // Graph validates the notification URL by calling it, so the fake reaches the app the same way.
  microsoft.validateWith((url, token) =>
    request(
      `${new URL(url).pathname}?validationToken=${token}`,
      {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'cf-connecting-ip': '10.50.0.1' },
      },
      { env }
    )
  )
  vi.stubGlobal('fetch', microsoft.fetch)
  const started = await request(
    '/api/integrations/m365/connections',
    { method: 'POST', headers: cookie },
    { env, json: { method: 'oauth2', owner: 'org', flow: 'admin_consent' } }
  )
  const consent = new URL(((await started.json()) as { url: string }).url)
  const first = await callback(cookie, {
    state: consent.searchParams.get('state') as string,
    admin_consent: 'True',
    tenant: azure,
  })
  const signIn = new URL(first.headers.get('location') as string, 'https://app.example.com')
  microsoft.setNonce(signIn.searchParams.get('nonce') as string)
  await callback(cookie, { state: signIn.searchParams.get('state') as string, code: 'the-code' })

  const [connection] = await db
    .select()
    .from(integrationConnections)
    .where(eq(integrationConnections.tenantId, tenantId))
  expect(connection).toBeDefined()
  const endpoint = await endpointOf(cookie, connection?.id ?? '')
  return { tenantId, cookie, connectionId: connection?.id ?? '', ...endpoint, microsoft }
}

async function endpointOf(cookie: Record<string, string>, connectionId: string) {
  const res = await request(
    `/api/integrations/webhooks/endpoints?connectionId=${connectionId}`,
    { headers: cookie },
    { env }
  )
  const list = (await json<{ items: { id: string; url: string; connectionId: string }[] }>(res))
    .items
  const mine = list.find(e => e.connectionId === connectionId)
  expect(mine, 'the connection has an endpoint').toBeDefined()
  return { endpointId: mine?.id ?? '', url: mine?.url ?? '' }
}

const hook = (org: Org) => new URL(org.url).pathname

/** What Microsoft sends: one batch, each item carrying the subscription's `clientState`. */
function batch(org: Org, items: { resource: string; changeType?: string }[], clientState?: string) {
  const [first] = [...org.microsoft.subscriptions.values()]
  return {
    value: items.map(i => ({
      subscriptionId: first?.id,
      subscriptionExpirationDateTime: first?.expirationDateTime,
      changeType: i.changeType ?? 'updated',
      resource: i.resource,
      resourceData: { '@odata.type': '#Microsoft.Graph.User', id: i.resource.split('/')[1] },
      clientState: clientState ?? first?.clientState,
      tenantId: 'azure-tenant',
    })),
  }
}

let sender = 0
const send = (org: Org, body: unknown) =>
  request(
    hook(org),
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'cf-connecting-ip': `10.60.${sender >> 8}.${sender++ & 255}`,
      },
      body: JSON.stringify(body),
    },
    { env }
  )

const deliveries = async (org: Org) =>
  (
    await json<{ items: unknown[] }>(
      await request(
        `/api/integrations/webhooks/deliveries?connectionId=${org.connectionId}`,
        { headers: org.cookie },
        { env }
      )
    )
  ).items

const eventsOf = async (org: Org) =>
  (
    (await db.execute(
      sql`select name, payload from plugin_events where tenant_id = ${org.tenantId} and name like 'm365.%' order by name`
    )) as unknown as { rows?: { name: string; payload: Record<string, unknown> }[] }
  ).rows ??
  ((await db.execute(
    sql`select name, payload from plugin_events where tenant_id = ${org.tenantId} and name like 'm365.%' order by name`
  )) as unknown as { name: string; payload: Record<string, unknown> }[])

const connectorJobs = (org: Org) =>
  stubs(env)
    .queue.messages.map(m => m.body as { type: string; payload: Record<string, unknown> })
    .filter(j => j.type === 'connectors.sync' && j.payload.tenantId === org.tenantId)

const minutesLeft = (iso: string) => (Date.parse(iso) - Date.now()) / 60_000

async function hourly(org: Org) {
  const execution = createExecutionContext()
  vi.stubGlobal('fetch', org.microsoft.fetch)
  await runCron(HOURLY, env, execution, { tasks: ['integrationsHealth'], tenants: [org.tenantId] })
  await waitOnExecutionContext(execution)
}

const MISS = async (res: Response) => {
  expect(res.status).toBe(404)
  return res.text()
}

// ---- the tests ------------------------------------------------------------------------------------

describe('Graph change notifications', () => {
  it('R1 connecting subscribes to users and groups at the endpoint URL, with the endpoint’s secret and a lifetime Microsoft allows', async () => {
    const org = await connectedOrg()
    const subs = [...org.microsoft.subscriptions.values()]
    // Microsoft validated the URL, so the handshake worked before the subscription existed.
    expect(subs.map(s => s.resource).sort()).toEqual(['groups', 'users'])
    for (const sub of subs) {
      expect(sub.notificationUrl).toBe(org.url)
      expect(sub.notificationUrl).toMatch(
        /^https:\/\/.+\/api\/hooks\/integrations\/e\/[0-9a-f-]{36}$/
      )
      expect(sub.changeType).toBe('updated,deleted')
      expect(sub.clientState?.length).toBeGreaterThan(16)
      const left = minutesLeft(sub.expirationDateTime)
      expect(left).toBeGreaterThan(DIRECTORY_SUBSCRIPTION_MINUTES - 5)
      expect(left).toBeLessThanOrEqual(MAX_MINUTES.users as number)
    }
    // One secret for both, and never one that is shown to anybody.
    expect(new Set(subs.map(s => s.clientState)).size).toBe(1)
    const list = await request(
      `/api/integrations/webhooks/endpoints?connectionId=${org.connectionId}`,
      { headers: org.cookie },
      { env }
    )
    expect(JSON.stringify(await list.json())).not.toContain(subs[0]?.clientState as string)
  })

  it('R1 answers Graph’s validationToken with the token as text/plain, before any signature, and stores nothing', async () => {
    const org = await connectedOrg()
    const res = await request(
      `${hook(org)}?validationToken=${encodeURIComponent('tok 123+/=')}`,
      {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'cf-connecting-ip': '10.70.0.1' },
      },
      { env }
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/plain')
    expect(await res.text()).toBe('tok 123+/=')
    expect(await deliveries(org)).toHaveLength(0)
  })

  it('R1 refuses a clientState that is not the endpoint’s, and a whole batch when one item’s is wrong', async () => {
    const org = await connectedOrg()
    const user = '00000000-0000-4000-8000-000000000001'
    const unknown = await request(
      `/api/hooks/integrations/e/${crypto.randomUUID()}`,
      { method: 'POST', body: '{}' },
      { env }
    )
    const wanted = await MISS(unknown)

    expect(
      await MISS(await send(org, batch(org, [{ resource: `Users/${user}` }], 'guessed')))
    ).toBe(wanted)
    const good = batch(org, [{ resource: `Users/${user}` }, { resource: 'Groups/g-1' }])
    const second = good.value[1] as { clientState?: string }
    second.clientState = 'forged'
    expect(await MISS(await send(org, good))).toBe(wanted)
    expect(await MISS(await send(org, { value: [] }))).toBe(wanted)
    expect(await deliveries(org)).toHaveLength(0)
    expect(
      stubs(env).queue.messages.filter(
        m =>
          (m.body as { type: string }).type === 'integrations.inbox' &&
          (m.body as { payload: { tenantId: string } }).payload.tenantId === org.tenantId
      )
    ).toHaveLength(0)
  })

  it('R1 turns a notification into events of ids only, and asks connectors to sync that collection now', async () => {
    const org = await connectedOrg()
    const user = '00000000-0000-4000-8000-0000000000a1'
    const group = '00000000-0000-4000-8000-0000000000b2'
    const body = batch(org, [
      { resource: `Users/${user}` },
      { resource: `Users/${user}` },
      { resource: `Groups/${group}`, changeType: 'deleted' },
    ])
    expect((await send(org, body)).status).toBe(202)
    // Microsoft retries when it hears nothing: the same batch again does nothing more.
    expect((await send(org, body)).status).toBe(200)

    await runQueuedJobs(env, db, 'integrations.inbox')
    const events = await eventsOf(org)
    expect(events.map(e => e.name)).toEqual(['m365.group_changed', 'm365.user_changed'])
    expect(events[1]?.payload).toMatchObject({
      userId: user,
      changeType: 'updated',
      connectionId: org.connectionId,
    })
    expect(events[0]?.payload).toMatchObject({ groupId: group, changeType: 'deleted' })
    // Ids and the change's kind: nothing of the person or the group.
    expect(Object.keys(events[1]?.payload ?? {}).sort()).toEqual([
      'changeType',
      'connectionId',
      'inboxId',
      'integrationId',
      'userId',
    ])

    const before = connectorJobs(org).length
    const ran = await deliverEvents(env, db)
    expect(ran.map(r => r.subscriber).sort()).toEqual([
      'handler:m365:sync-groups-on-change',
      'handler:m365:sync-users-on-change',
    ])
    expect(ran.every(r => r.outcome === 'ack')).toBe(true)
    const queued = connectorJobs(org)
      .slice(before)
      .map(j => j.payload)
    expect(queued).toContainEqual({
      tenantId: org.tenantId,
      connectionId: org.connectionId,
      resource: 'users',
    })
    expect(queued).toContainEqual({
      tenantId: org.tenantId,
      connectionId: org.connectionId,
      resource: 'groups',
    })
    expect(queued).toHaveLength(2)
  })

  it('R1 renews both subscriptions in place before they expire, and never creates a second pair', async () => {
    const org = await connectedOrg()
    const ids = [...org.microsoft.subscriptions.keys()].sort()
    // The expiry is a day off: inside the kit's renewal margin.
    await db.execute(
      sql`update integration_webhook_endpoints set subscription_expires_at = now() + interval '3 hours' where tenant_id = ${org.tenantId}`
    )
    for (const s of org.microsoft.subscriptions.values()) {
      s.expirationDateTime = new Date(Date.now() + 3 * 3_600_000).toISOString()
    }
    const before = org.microsoft.calls.length
    await hourly(org)
    const made = org.microsoft.calls
      .slice(before)
      .filter(c => c.path.startsWith('/v1.0/subscriptions'))
    expect(made.filter(c => c.method === 'PATCH')).toHaveLength(2)
    expect(made.filter(c => c.method === 'POST')).toHaveLength(0)
    expect([...org.microsoft.subscriptions.keys()].sort()).toEqual(ids)
    for (const sub of org.microsoft.subscriptions.values()) {
      expect(minutesLeft(sub.expirationDateTime)).toBeGreaterThan(
        DIRECTORY_SUBSCRIPTION_MINUTES - 5
      )
    }
  })

  it('R1 a rotated secret is the new clientState at Microsoft, and the old one is still accepted while the overlap lasts', async () => {
    const org = await connectedOrg()
    const [oldUsers] = [...org.microsoft.subscriptions.values()]
    const oldState = oldUsers?.clientState as string
    const rotated = await request(
      `/api/integrations/webhooks/endpoints/${org.endpointId}/rotate`,
      { method: 'POST', headers: org.cookie },
      { env, json: {} }
    )
    expect(rotated.status).toBe(200)
    const subs = [...org.microsoft.subscriptions.values()]
    expect(subs).toHaveLength(2)
    const newState = subs[0]?.clientState as string
    expect(newState).not.toBe(oldState)
    expect(subs.every(s => s.clientState === newState)).toBe(true)
    const item = [{ resource: 'Users/00000000-0000-4000-8000-0000000000c3' }]
    expect((await send(org, batch(org, item, newState))).status).toBe(202)
    expect(
      (
        await send(
          org,
          batch(
            org,
            item.map(i => ({ ...i, changeType: 'deleted' })),
            oldState
          )
        )
      ).status
    ).toBe(202)
  })

  it('R1 disconnecting ends both subscriptions at Microsoft', async () => {
    const org = await connectedOrg()
    expect(org.microsoft.subscriptions.size).toBe(2)
    const res = await request(
      `/api/integrations/connections/${org.connectionId}/disconnect`,
      { method: 'POST', headers: org.cookie },
      { env }
    )
    expect(res.status).toBe(200)
    expect(org.microsoft.subscriptions.size).toBe(0)
    expect(org.microsoft.calls.filter(c => c.method === 'DELETE')).toHaveLength(2)
  })
})
