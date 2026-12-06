/**
 * Swaps the provider registry for a fixture (`setConnectorProvidersForTests`) and puts it back in
 * `afterAll`, so the file shares the host's `api` registry.
 *
 * The connectors plugin's ROUTES on real Postgres, against a FAKE vendor (`@rocketflare/plugin-connectors/testing`):
 * `/api/connectors` (roles, no secrets out), the public consent callback (signed state or nothing),
 * the per-person visibility of calendar events, "Sync now" after revoked consent, disconnect — and
 * tenant isolation. The engine those routes call (the sync, the cron) is `../connectors.test.ts`.
 *
 * The provider registry is replaced with `fakeProvider` for this file, so the suite proves the
 * routes whether or not any real provider plugin is installed beside it.
 */

import { allTables } from '@rocketflare/kit-sdk/db'
import { tenantUsers } from '@rocketflare/kit-sdk/schema-symbols'
import { signState } from '@rocketflare/kit-sdk/secrets'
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
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { CONNECTORS_FLAG, CONNECTORS_SYNC_JOB } from '@rocketflare/plugin-connectors/contracts'
import {
  CONSENT_STATE_PURPOSE,
  ConnectorAuthError,
  connectorsCalendarEvents,
  connectorsConnections,
  connectorsDirectoryGroups,
  connectorsDirectoryUsers,
  connectorsGroupMembers,
  connectorsInstallations,
  connectorsSyncCursors,
  runSync,
} from '@rocketflare/plugin-connectors/public'
import {
  EXTERNAL_TENANT,
  event,
  fakeProvider,
  resetScript,
  script,
  setConnectorProvidersForTests,
} from '@rocketflare/plugin-connectors/testing'
import { and, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const db = setupTestDatabase()
const BASE = '/api/connectors'

// ---- Fixtures -------------------------------------------------------------------------------------

let tenantId: string
let otherTenantId: string
let ownerId: string
let aliceId: string
let ownerCookie: Record<string, string>
let aliceCookie: Record<string, string>
let bobCookie: Record<string, string>
let otherCookie: Record<string, string>

const suffix = crypto.randomUUID().slice(0, 8)
const aliceEmail = `alice-${suffix}@contoso.test`
const bobEmail = `bob-${suffix}@contoso.test`

async function member(email: string, role: 'owner' | 'member', tenant: string) {
  const user = await createTestUser(db, { email })
  await linkUserToTenant(db, user.id, tenant, role)
  return { id: user.id, cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant)) }
}

function jobCtx() {
  const env = createTestEnv()
  return { env, ctx: makeJobCtx({ db, env }) }
}

/** Connect the fake provider for `tenant` the way a browser would: start, then the callback. */
async function connect(cookie: Record<string, string>, tenant: string, env = createTestEnv()) {
  const started = await request(
    `${BASE}/installations`,
    { method: 'POST', headers: cookie },
    { json: { provider: 'fake' }, env }
  )
  expect(started.status).toBe(201)
  const { installationId, consentUrl } = await json<{ installationId: string; consentUrl: string }>(
    started
  )
  const state = new URL(consentUrl).searchParams.get('state') ?? ''
  const back = await request(
    `/api/hooks/connectors/fake/callback?ok=1&tenant=${EXTERNAL_TENANT}&state=${state}`,
    {},
    { env }
  )
  expect(back.status).toBe(302)
  expect(back.headers.get('location')).toContain('connected=fake')
  const [row] = await db
    .select()
    .from(connectorsInstallations)
    .where(
      and(
        eq(connectorsInstallations.id, installationId),
        eq(connectorsInstallations.tenantId, tenant)
      )
    )
  return row
}

async function cursorsOf(tenant: string, resource: string) {
  return db
    .select()
    .from(connectorsSyncCursors)
    .where(
      and(eq(connectorsSyncCursors.tenantId, tenant), eq(connectorsSyncCursors.resource, resource))
    )
}

/** Run a cursor's job until the pass ends (the engine hands over after ten pages). */
async function drain(tenant: string, cursorId: string) {
  const { ctx } = jobCtx()
  for (let i = 0; i < 5; i++) {
    const outcome = await runSync(ctx, { tenantId: tenant, cursorId })
    if (outcome.kind !== 'continued' && outcome.kind !== 'reset') return outcome
  }
  throw new Error('the pass never finished')
}

beforeAll(async () => {
  setConnectorProvidersForTests([fakeProvider])
  tenantId = (await createTestTenant(db)).id
  otherTenantId = (await createTestTenant(db)).id
  const owner = await member(`owner-${suffix}@example.test`, 'owner', tenantId)
  ownerId = owner.id
  ownerCookie = owner.cookie
  const alice = await member(aliceEmail, 'member', tenantId)
  aliceId = alice.id
  aliceCookie = alice.cookie
  const bob = await member(bobEmail, 'member', tenantId)
  bobCookie = bob.cookie
  otherCookie = (await member(`outsider-${suffix}@example.test`, 'owner', otherTenantId)).cookie
})

afterAll(async () => {
  setConnectorProvidersForTests(null)
  const { tenantFeatureOverrides } = allTables(db)
  await db
    .delete(tenantFeatureOverrides)
    .where(
      and(
        eq(tenantFeatureOverrides.flagKey, CONNECTORS_FLAG),
        inArray(tenantFeatureOverrides.tenantId, [tenantId, otherTenantId])
      )
    )
})

beforeEach(() => resetScript(suffix, aliceEmail, bobEmail))

// ---- Routes ----------------------------------------------------------------------------------------

describe('routes', () => {
  it('401 without a session, 403 for a member on the admin surface', async () => {
    expect((await request(`${BASE}/installations`)).status).toBe(401)
    expect((await request(`${BASE}/installations`, { headers: aliceCookie })).status).toBe(403)
    const start = await request(
      `${BASE}/installations`,
      { method: 'POST', headers: aliceCookie },
      { json: { provider: 'fake' } }
    )
    expect(start.status).toBe(403)
  })

  it('lists the contributed providers for an admin, without the operator’s steps', async () => {
    const res = await request(`${BASE}/providers`, { headers: ownerCookie })
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(JSON.parse(text)).toMatchObject({
      items: [
        {
          id: 'fake',
          operatorConfigured: true,
          resources: ['users', 'groups', 'calendar'],
          adminSteps: ['Press connect.'],
          // A tenant admin cannot act on the deployment's setup, so it is not sent at all.
          operatorSteps: [],
          redirectUri: expect.stringMatching(/\/api\/hooks\/connectors\/fake\/callback$/),
        },
      ],
      viewer: { isOperator: false },
    })
    // Configured is a boolean; the credential behind it never travels.
    expect(text).not.toContain('operator-client')
    expect(text).not.toContain('operator-secret')
  })

  it('sends the operator’s steps to a platform operator (global admin) only', async () => {
    const operator = await createTestUser(db, {
      email: `operator-${suffix}@example.test`,
      isGlobalAdmin: true,
    })
    await linkUserToTenant(db, operator.id, tenantId, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, operator.id, tenantId))
    const res = await request(`${BASE}/providers`, { headers: cookie })
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(JSON.parse(text)).toMatchObject({
      items: [{ id: 'fake', operatorSteps: ['None.'] }],
      viewer: { isOperator: true },
    })
    expect(text).not.toContain('operator-secret')
  })

  it('404s an unknown provider, and seals a BYO secret without ever returning it', async () => {
    const unknown = await request(
      `${BASE}/installations`,
      { method: 'POST', headers: otherCookie },
      { json: { provider: 'nope' } }
    )
    expect(unknown.status).toBe(404)

    const byo = await request(
      `${BASE}/installations`,
      { method: 'POST', headers: otherCookie },
      {
        json: {
          provider: 'fake',
          appMode: 'byo',
          clientId: 'their-app',
          clientSecret: 'their-secret-xyz',
        },
      }
    )
    expect(byo.status).toBe(201)
    const { consentUrl } = await json<{ consentUrl: string }>(byo)
    expect(consentUrl).toContain('client_id=their-app')
    const [row] = await db
      .select()
      .from(connectorsInstallations)
      .where(eq(connectorsInstallations.tenantId, otherTenantId))
    expect(row?.byoSecretEnc).toBeTruthy()
    expect(row?.byoSecretEnc).not.toContain('their-secret-xyz')
    const list = await request(`${BASE}/installations`, { headers: otherCookie })
    const text = await list.text()
    expect(text).not.toContain('their-secret-xyz')
    expect(JSON.parse(text)).toMatchObject({
      items: [{ status: 'pending', appMode: 'byo', hasCredential: true }],
    })
    await db
      .delete(connectorsInstallations)
      .where(eq(connectorsInstallations.tenantId, otherTenantId))
  })
})

describe('the consent callback', () => {
  /** Start a consent as `cookie` and answer the signed state it handed out. */
  async function startConsent(cookie: Record<string, string>, env = createTestEnv()) {
    const started = await request(
      `${BASE}/installations`,
      { method: 'POST', headers: cookie },
      { json: { provider: 'fake' }, env }
    )
    expect(started.status).toBe(201)
    const { consentUrl, installationId } = await json<{
      consentUrl: string
      installationId: string
    }>(started)
    return { state: new URL(consentUrl).searchParams.get('state') ?? '', installationId, env }
  }

  it('completes nothing once the admin who started it can no longer manage connectors', async () => {
    const tenant = (await createTestTenant(db)).id
    const admin = await member(`admin-${crypto.randomUUID()}@example.test`, 'owner', tenant)
    const { state, installationId, env } = await startConsent(admin.cookie)
    await db
      .update(tenantUsers)
      .set({ role: 'member' })
      .where(and(eq(tenantUsers.tenantId, tenant), eq(tenantUsers.userId, admin.id)))

    const res = await request(
      `/api/hooks/connectors/fake/callback?ok=1&tenant=${crypto.randomUUID()}&state=${state}`,
      {},
      { env }
    )

    expect(res.headers.get('location')).toContain('connectError=invalid_state')
    const [row] = await db
      .select()
      .from(connectorsInstallations)
      .where(
        and(
          eq(connectorsInstallations.id, installationId),
          eq(connectorsInstallations.tenantId, tenant)
        )
      )
    expect(row).toMatchObject({ status: 'pending', externalTenantId: null })
  })

  it('binds one external organisation to one workspace', async () => {
    const shared = crypto.randomUUID()
    const first = (await createTestTenant(db)).id
    const second = (await createTestTenant(db)).id
    const firstAdmin = await member(`a-${crypto.randomUUID()}@example.test`, 'owner', first)
    const secondAdmin = await member(`b-${crypto.randomUUID()}@example.test`, 'owner', second)

    const a = await startConsent(firstAdmin.cookie)
    const accepted = await request(
      `/api/hooks/connectors/fake/callback?ok=1&tenant=${shared}&state=${a.state}`,
      {},
      { env: a.env }
    )
    expect(accepted.headers.get('location')).toContain('connected=fake')

    const b = await startConsent(secondAdmin.cookie)
    const refused = await request(
      `/api/hooks/connectors/fake/callback?ok=1&tenant=${shared}&state=${b.state}`,
      {},
      { env: b.env }
    )
    expect(refused.headers.get('location')).toContain('connectError=external_tenant_in_use')
    const [row] = await db
      .select()
      .from(connectorsInstallations)
      .where(
        and(
          eq(connectorsInstallations.id, b.installationId),
          eq(connectorsInstallations.tenantId, second)
        )
      )
    expect(row).toMatchObject({ status: 'pending', externalTenantId: null })
  })

  it('carries a second consent step through a fresh signed state', async () => {
    const tenant = (await createTestTenant(db)).id
    const admin = await member(`c-${crypto.randomUUID()}@example.test`, 'owner', tenant)
    const claimed = crypto.randomUUID()
    const { state, installationId, env } = await startConsent(admin.cookie)

    const first = await request(
      `/api/hooks/connectors/fake/callback?ok=1&twoStep=1&tenant=${claimed}&state=${state}`,
      {},
      { env }
    )
    const onward = new URL(first.headers.get('location') ?? '')
    expect(onward.host).toBe('signin.example.test')
    const load = () =>
      db
        .select()
        .from(connectorsInstallations)
        .where(
          and(
            eq(connectorsInstallations.id, installationId),
            eq(connectorsInstallations.tenantId, tenant)
          )
        )
    expect((await load())[0]).toMatchObject({ status: 'pending', externalTenantId: null })

    const done = await request(
      `/api/hooks/connectors/fake/callback?ok=1&state=${onward.searchParams.get('state')}`,
      {},
      { env }
    )
    expect(done.headers.get('location')).toContain('connected=fake')
    expect((await load())[0]).toMatchObject({ status: 'active', externalTenantId: claimed })
  })

  it('refuses a tampered, foreign-purpose or cross-provider state', async () => {
    const env = createTestEnv()
    const config = makeJobCtx({ db, env }).config
    const forged = await signState(config, 'something.else', {
      tenantId,
      userId: ownerId,
      provider: 'fake',
      installationId: crypto.randomUUID(),
    })
    for (const state of ['garbage', `${forged}x`, forged]) {
      const res = await request(
        `/api/hooks/connectors/fake/callback?ok=1&state=${state}`,
        {},
        { env }
      )
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toContain('connectError=invalid_state')
    }
    const right = await signState(config, CONSENT_STATE_PURPOSE, {
      tenantId,
      userId: ownerId,
      provider: 'fake',
      installationId: crypto.randomUUID(),
    })
    const other = await request(
      `/api/hooks/connectors/m365/callback?ok=1&state=${right}`,
      {},
      { env }
    )
    expect(other.headers.get('location')).toContain('connectError=invalid_state')
  })

  it('reports a refused consent and leaves the installation pending', async () => {
    const started = await request(
      `${BASE}/installations`,
      { method: 'POST', headers: ownerCookie },
      { json: { provider: 'fake' } }
    )
    const { consentUrl, installationId } = await json<{
      consentUrl: string
      installationId: string
    }>(started)
    const state = new URL(consentUrl).searchParams.get('state')
    const res = await request(`/api/hooks/connectors/fake/callback?state=${state}`)
    expect(res.headers.get('location')).toContain('connectError=consent_not_granted')
    const [row] = await db
      .select()
      .from(connectorsInstallations)
      .where(
        and(
          eq(connectorsInstallations.id, installationId),
          eq(connectorsInstallations.tenantId, tenantId)
        )
      )
    expect(row?.status).toBe('pending')
  })

  it('activates the installation, creates the organisation cursors and enqueues them', async () => {
    const env = createTestEnv()
    const row = await connect(ownerCookie, tenantId, env)
    expect(row).toMatchObject({
      status: 'active',
      externalTenantId: EXTERNAL_TENANT,
      displayName: 'Contoso',
    })
    const users = await cursorsOf(tenantId, 'users')
    const groups = await cursorsOf(tenantId, 'groups')
    expect(users).toHaveLength(1)
    expect(groups).toHaveLength(1)
    const sent = stubs(env).queue.messages.map(
      m => m.body as { type: string; payload: { cursorId: string } }
    )
    expect(
      sent
        .filter(m => m.type === CONNECTORS_SYNC_JOB)
        .map(m => m.payload.cursorId)
        .sort()
    ).toEqual([users[0]?.id, groups[0]?.id].sort())
  })
})

// ---- Visibility ---------------------------------------------------------------------------------------

describe('calendar visibility', () => {
  const window = () => {
    const from = new Date(Date.now() - 86_400_000).toISOString()
    const to = new Date(Date.now() + 10 * 86_400_000).toISOString()
    return `from=${from}&to=${to}`
  }

  // The calendars this describe reads, synced as the engine syncs them: the directory first (which
  // matches Alice and Bob and opens their mailboxes), then each mailbox — Alice's holding the
  // event a full pass left her with, Bob's his 1:1.
  beforeAll(async () => {
    resetScript(suffix, aliceEmail, bobEmail)
    script.events.set('u-alice', () => ({
      items: [event('e-a2', 'Alice planning')],
      removed: [],
      next: null,
      final: 'ev-a-2',
    }))
    for (const resource of ['users', 'calendar']) {
      for (const cursor of await cursorsOf(tenantId, resource)) await drain(tenantId, cursor.id)
    }
  })

  it('a member reads only their own events, whatever they ask for', async () => {
    for (const q of ['', '&scope=all', `&userId=${aliceId}`]) {
      const res = await request(`${BASE}/events?${window()}${q}`, { headers: bobCookie })
      expect(res.status).toBe(200)
      const body = await json<{ items: { ownerUserId: string; title: string }[] }>(res)
      expect(body.items.map(e => e.title)).toEqual(['Bob 1:1'])
    }
  })

  it('an admin may widen to the organisation, or narrow to one person', async () => {
    const all = await json<{ items: { title: string }[] }>(
      await request(`${BASE}/events?${window()}&scope=all`, { headers: ownerCookie })
    )
    expect(all.items.map(e => e.title).sort()).toEqual(['Alice planning', 'Bob 1:1'])
    const one = await json<{ items: { title: string }[] }>(
      await request(`${BASE}/events?${window()}&userId=${aliceId}`, { headers: ownerCookie })
    )
    expect(one.items.map(e => e.title)).toEqual(['Alice planning'])
    // The owner has no mailbox of their own, so "mine" is empty for them.
    const mine = await json<{ items: unknown[] }>(
      await request(`${BASE}/events?${window()}`, { headers: ownerCookie })
    )
    expect(mine.items).toEqual([])
  })

  it('refuses a window longer than the contract allows', async () => {
    const from = new Date().toISOString()
    const to = new Date(Date.now() + 100 * 86_400_000).toISOString()
    expect(
      (await request(`${BASE}/events?from=${from}&to=${to}`, { headers: aliceCookie })).status
    ).toBe(400)
  })
})

// ---- Isolation, revocation, disconnect -----------------------------------------------------------------

describe('tenant isolation', () => {
  it('never lets another organisation see, sync or disconnect this one’s connection', async () => {
    const [mine] = await db
      .select()
      .from(connectorsInstallations)
      .where(eq(connectorsInstallations.tenantId, tenantId))
    if (!mine) throw new Error('no installation')

    const list = await json<{ items: unknown[] }>(
      await request(`${BASE}/installations`, { headers: otherCookie })
    )
    expect(list.items).toEqual([])
    // Even as an admin of THEIR organisation, `scope=all` is their organisation, never ours.
    const narrow = await json<{ items: unknown[] }>(
      await request(
        `${BASE}/events?from=${new Date().toISOString()}&to=${new Date(Date.now() + 30 * 86_400_000).toISOString()}&scope=all`,
        { headers: otherCookie }
      )
    )
    expect(narrow.items).toEqual([])
    const directory = await json<{ items: unknown[] }>(
      await request(`${BASE}/directory/users?installationId=${mine.id}`, { headers: otherCookie })
    )
    expect(directory.items).toEqual([])
    const sync = await request(
      `${BASE}/installations/${mine.id}/sync`,
      { method: 'POST', headers: otherCookie },
      { json: {} }
    )
    expect(sync.status).toBe(404)
    const del = await request(`${BASE}/installations/${mine.id}`, {
      method: 'DELETE',
      headers: otherCookie,
    })
    expect(del.status).toBe(404)
    const [still] = await db
      .select()
      .from(connectorsInstallations)
      .where(eq(connectorsInstallations.id, mine.id))
    expect(still).toBeDefined()
  })
})

describe('revoked consent and disconnect', () => {
  it('a refused app puts the installation in error, and "Sync now" retries it', async () => {
    const [users] = await cursorsOf(tenantId, 'users')
    if (!users) throw new Error('no users cursor')
    script.failNext = new ConnectorAuthError('consent revoked')
    const { ctx } = jobCtx()
    expect(await runSync(ctx, { tenantId, cursorId: users.id })).toMatchObject({
      kind: 'auth_failed',
    })
    const [row] = await db
      .select()
      .from(connectorsInstallations)
      .where(eq(connectorsInstallations.tenantId, tenantId))
    expect(row).toMatchObject({ status: 'error', lastError: 'consent revoked' })
    // An `error` installation is not synced by a job enqueued meanwhile…
    expect(await runSync(ctx, { tenantId, cursorId: users.id })).toMatchObject({ kind: 'skipped' })
    // …until an admin presses Sync now.
    const res = await request(
      `${BASE}/installations/${row?.id}/sync`,
      { method: 'POST', headers: ownerCookie },
      { json: { resource: 'users' } }
    )
    expect(res.status).toBe(202)
    expect(await json(res)).toEqual({ queued: 1 })
  })

  it('disconnect purges every synced row', async () => {
    const [row] = await db
      .select()
      .from(connectorsInstallations)
      .where(eq(connectorsInstallations.tenantId, tenantId))
    const res = await request(`${BASE}/installations/${row?.id}`, {
      method: 'DELETE',
      headers: ownerCookie,
    })
    expect(res.status).toBe(204)
    for (const table of [
      connectorsConnections,
      connectorsSyncCursors,
      connectorsDirectoryUsers,
      connectorsDirectoryGroups,
      connectorsGroupMembers,
      connectorsCalendarEvents,
    ]) {
      expect(await db.select().from(table).where(eq(table.tenantId, tenantId))).toEqual([])
    }
  })
})
