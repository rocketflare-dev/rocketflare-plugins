/**
 * What `/api/connectors` and its public consent callback answer on every failure path, pinned
 * BEFORE the routes were thinned into the plugin's services, so the move is provably byte-for-byte:
 * each status, error envelope (`{ error, statusCode, code }`) and redirect, and the ORDER of the
 * checks — the body's validation, then the role, then the id's shape, then the row, then its state.
 * The response keys and the directory list's paging are pinned too, and the activity each write
 * records.
 *
 * Its own provider fixtures (`setConnectorProvidersForTests`, put back in `afterAll`): one that
 * takes a bring-your-own app, one that does not, and one with no operator app on this deployment.
 */

import { allTables } from '@rocketflare/kit-sdk/db'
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
} from '@rocketflare/kit-testkit/integration'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { CONNECTORS_FLAG } from '@rocketflare/plugin-connectors/contracts'
import {
  type ConnectorProvider,
  connectorsDirectoryUsers,
  connectorsInstallations,
} from '@rocketflare/plugin-connectors/public'
import { setConnectorProvidersForTests } from '@rocketflare/plugin-connectors/testing'
import { and, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const db = setupTestDatabase()
const BASE = '/api/connectors'
const CONSENT_PURPOSE = 'connectors.consent'

function provider(id: string, over: Partial<ConnectorProvider> = {}): ConnectorProvider {
  return {
    id,
    label: `Label ${id}`,
    description: 'A vendor that exists only in this test file.',
    docsUrl: null,
    adminSteps: ['Press connect.'],
    operatorSteps: ['None.'],
    permissions: [{ scope: 'Everything.Read', reason: 'tests' }],
    supportsByo: true,
    tokenPerSubject: false,
    operatorCredentials: () => ({ clientId: 'operator-client', clientSecret: 'operator-secret' }),
    consentUrl: ({ credentials, state }) =>
      `https://consent.example.test/?client_id=${credentials.clientId}&state=${state}`,
    completeConsent: () => ({ externalTenantId: crypto.randomUUID(), displayName: 'Contoso' }),
    mintToken: async () => ({
      accessToken: 'token',
      expiresAt: new Date(Date.now() + 3_600_000),
      scopes: [],
    }),
    directory: {
      users: async () => ({ items: [], removed: [], next: null, final: 'u' }),
      groups: async () => ({ items: [], removed: [], next: null, final: 'g' }),
    },
    ...over,
  }
}

const FAKE = 'ord-fake'
const NO_BYO = 'ord-nobyo'
const NO_OPERATOR = 'ord-nooperator'

let tenantId: string
let ownerId: string
let memberId: string
let owner: Record<string, string>
let member: Record<string, string>
let support: Record<string, string>
const tenants: string[] = []

async function person(role: 'owner' | 'member' | 'support', tenant: string) {
  const user = await createTestUser(db, {
    email: `ord-${role}-${crypto.randomUUID()}@example.test`,
  })
  await linkUserToTenant(db, user.id, tenant, role)
  return { id: user.id, cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant)) }
}

beforeAll(async () => {
  setConnectorProvidersForTests([
    provider(FAKE),
    provider(NO_BYO, { supportsByo: false }),
    provider(NO_OPERATOR, { operatorCredentials: () => null }),
  ])
  tenantId = (await createTestTenant(db)).id
  tenants.push(tenantId)
  const o = await person('owner', tenantId)
  ownerId = o.id
  owner = o.cookie
  const m = await person('member', tenantId)
  memberId = m.id
  member = m.cookie
  support = (await person('support', tenantId)).cookie
})

afterAll(async () => {
  setConnectorProvidersForTests(null)
  const { tenantFeatureOverrides } = allTables(db)
  await db
    .delete(tenantFeatureOverrides)
    .where(
      and(
        eq(tenantFeatureOverrides.flagKey, CONNECTORS_FLAG),
        inArray(tenantFeatureOverrides.tenantId, tenants)
      )
    )
})

const post = (path: string, cookie: Record<string, string>, body: unknown) =>
  request(`${BASE}${path}`, { method: 'POST', headers: cookie }, { json: body })

async function activities(type: string) {
  const { activityEvents } = allTables(db)
  return db
    .select()
    .from(activityEvents)
    .where(and(eq(activityEvents.tenantId, tenantId), eq(activityEvents.type, type)))
}

const forbidden = (action: string) => ({
  error: `You do not have permission to ${action} Connector`,
  statusCode: 403,
  code: 'forbidden',
})

describe('GET /providers', () => {
  it('403s a member; support reads; the item and viewer keys', async () => {
    const denied = await request(`${BASE}/providers`, { headers: member })
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('read'))

    const res = await request(`${BASE}/providers`, { headers: support })
    expect(res.status).toBe(200)
    const body = await json<{ items: Record<string, unknown>[]; viewer: unknown }>(res)
    expect(Object.keys(body).sort()).toEqual(['items', 'viewer'])
    expect(body.viewer).toEqual({ isOperator: false })
    expect(body.items.map(i => i.id)).toEqual([FAKE, NO_BYO, NO_OPERATOR])
    expect(Object.keys(body.items[0] ?? {})).toEqual([
      'id',
      'label',
      'description',
      'operatorConfigured',
      'supportsByo',
      'resources',
      'adminSteps',
      'operatorSteps',
      'permissions',
      'docsUrl',
      'redirectUri',
    ])
    expect(body.items[0]).toMatchObject({
      resources: ['users', 'groups'],
      redirectUri: `http://localhost:3001/api/hooks/connectors/${FAKE}/callback`,
    })
    expect(body.items[2]).toMatchObject({ operatorConfigured: false })
  })
})

describe('GET /installations', () => {
  it('403s a member; support reads an empty list', async () => {
    const denied = await request(`${BASE}/installations`, { headers: member })
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('read'))
    const res = await request(`${BASE}/installations`, { headers: support })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ items: [] })
  })
})

describe('POST /installations', () => {
  it('validates the body before the role', async () => {
    const res = await post('/installations', member, {})
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ statusCode: 400, code: 'validation_failed' })
    const byo = await post('/installations', member, { provider: FAKE, appMode: 'byo' })
    expect(byo.status).toBe(400)
  })

  it('checks the role before the provider', async () => {
    for (const cookie of [member, support]) {
      const res = await post('/installations', cookie, { provider: 'ord-unknown' })
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual(forbidden('manage'))
    }
  })

  it('404s an unknown provider, 400s a refused own app, 503s a missing operator app', async () => {
    const unknown = await post('/installations', owner, { provider: 'ord-unknown' })
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toEqual({
      error: 'No installed plugin provides "ord-unknown"',
      statusCode: 404,
      code: 'provider_unknown',
    })
    const byo = await post('/installations', owner, {
      provider: NO_BYO,
      appMode: 'byo',
      clientId: 'id',
      clientSecret: 'secret',
    })
    expect(byo.status).toBe(400)
    expect(await byo.json()).toEqual({
      error: `Label ${NO_BYO} does not support bring-your-own apps`,
      statusCode: 400,
      code: 'byo_unsupported',
    })
    const operator = await post('/installations', owner, { provider: NO_OPERATOR })
    expect(operator.status).toBe(503)
    expect(await operator.json()).toEqual({
      error: `The Label ${NO_OPERATOR} app is not configured on this deployment — ask the operator, or connect your own app`,
      statusCode: 503,
      code: 'connector_not_configured',
    })
    // Nothing was written for any of the three.
    expect(
      await db
        .select()
        .from(connectorsInstallations)
        .where(eq(connectorsInstallations.tenantId, tenantId))
    ).toEqual([])
  })

  it('201s with exactly the installation and the consent URL, and records who started it', async () => {
    const res = await post('/installations', owner, { provider: FAKE })
    expect(res.status).toBe(201)
    const body = await json<{ installationId: string; consentUrl: string }>(res)
    expect(Object.keys(body)).toEqual(['installationId', 'consentUrl'])
    expect(body.consentUrl).toMatch(
      /^https:\/\/consent\.example\.test\/\?client_id=operator-client&state=/
    )
    const [activity] = await activities('connectors.installation.started')
    expect(activity).toMatchObject({
      userId: ownerId,
      subjectType: 'Connector',
      subjectId: body.installationId,
      metadata: { provider: FAKE, appMode: 'operator' },
    })
  })
})

describe('DELETE /installations/:id', () => {
  it('checks the role before the id, then the id shape, then the row', async () => {
    const denied = await request(`${BASE}/installations/not-a-uuid`, {
      method: 'DELETE',
      headers: member,
    })
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('manage'))

    const shape = await request(`${BASE}/installations/not-a-uuid`, {
      method: 'DELETE',
      headers: owner,
    })
    expect(shape.status).toBe(404)
    expect(await shape.json()).toEqual({
      error: 'Not found: id',
      statusCode: 404,
      code: 'not_found',
    })

    const missing = await request(`${BASE}/installations/${crypto.randomUUID()}`, {
      method: 'DELETE',
      headers: owner,
    })
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({
      error: 'Installation not found',
      statusCode: 404,
      code: 'not_found',
    })
  })

  it('204s with an empty body and records the removal', async () => {
    const started = await json<{ installationId: string }>(
      await post('/installations', owner, { provider: NO_BYO })
    )
    const res = await request(`${BASE}/installations/${started.installationId}`, {
      method: 'DELETE',
      headers: owner,
    })
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    const [activity] = await activities('connectors.installation.removed')
    expect(activity).toMatchObject({
      userId: ownerId,
      subjectType: 'Connector',
      subjectId: started.installationId,
      metadata: { provider: NO_BYO, externalTenantId: null },
    })
  })
})

describe('POST /installations/:id/sync', () => {
  it('validates the body first, then the role, then the id shape, then the row, then its state', async () => {
    const invalid = await post('/installations/not-a-uuid/sync', member, { resource: 'bogus' })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ statusCode: 400, code: 'validation_failed' })

    const denied = await post('/installations/not-a-uuid/sync', member, {})
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('manage'))

    const shape = await post('/installations/not-a-uuid/sync', owner, {})
    expect(shape.status).toBe(404)
    expect(await shape.json()).toEqual({
      error: 'Not found: id',
      statusCode: 404,
      code: 'not_found',
    })

    const missing = await post(`/installations/${crypto.randomUUID()}/sync`, owner, {})
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({
      error: 'Installation not found',
      statusCode: 404,
      code: 'not_found',
    })

    const [pending] = await db
      .select()
      .from(connectorsInstallations)
      .where(eq(connectorsInstallations.tenantId, tenantId))
    if (!pending) throw new Error('no pending installation')
    const conflict = await post(`/installations/${pending.id}/sync`, owner, {})
    expect(conflict.status).toBe(409)
    expect(await conflict.json()).toEqual({
      error: 'Finish connecting before syncing',
      statusCode: 409,
      code: 'installation_pending',
    })
  })
})

describe('GET /directory/users', () => {
  it('validates the query before the role', async () => {
    const invalid = await request(`${BASE}/directory/users`, { headers: member })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ statusCode: 400, code: 'validation_failed' })
    const denied = await request(`${BASE}/directory/users?installationId=${crypto.randomUUID()}`, {
      headers: member,
    })
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('manage'))
    const zero = await request(
      `${BASE}/directory/users?installationId=${crypto.randomUUID()}&pageSize=0`,
      { headers: owner }
    )
    expect(zero.status).toBe(400)
  })

  it('pages by display name, then id, in the one paginated shape', async () => {
    const [installation] = await db
      .select()
      .from(connectorsInstallations)
      .where(eq(connectorsInstallations.tenantId, tenantId))
    if (!installation) throw new Error('no installation')
    const ids = [crypto.randomUUID(), crypto.randomUUID()].sort()
    await db.insert(connectorsDirectoryUsers).values([
      { tenantId, installationId: installation.id, externalId: 'x-b', displayName: 'Bea' },
      {
        id: ids[1],
        tenantId,
        installationId: installation.id,
        externalId: 'x-a2',
        displayName: 'Ann',
      },
      {
        id: ids[0],
        tenantId,
        installationId: installation.id,
        externalId: 'x-a1',
        displayName: 'Ann',
      },
    ])
    const url = (q: string) => `${BASE}/directory/users?installationId=${installation.id}${q}`
    const first = await json<{ items: Record<string, unknown>[]; pagination: unknown }>(
      await request(url('&pageSize=2'), { headers: owner })
    )
    expect(Object.keys(first)).toEqual(['items', 'pagination'])
    expect(first.pagination).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2 })
    expect(first.items.map(i => i.externalId)).toEqual(['x-a1', 'x-a2'])
    expect(Object.keys(first.items[0] ?? {})).toEqual([
      'id',
      'externalId',
      'email',
      'displayName',
      'jobTitle',
      'accountEnabled',
      'matchedUserId',
      'deletedAt',
    ])
    const second = await json<{ items: { externalId: string }[] }>(
      await request(url('&pageSize=2&page=2'), { headers: owner })
    )
    expect(second.items.map(i => i.externalId)).toEqual(['x-b'])
    const beyond = await json<{ items: unknown[]; pagination: unknown }>(
      await request(url('&pageSize=2&page=9'), { headers: owner })
    )
    expect(beyond).toEqual({
      items: [],
      pagination: { page: 9, pageSize: 2, total: 3, totalPages: 2 },
    })
    await db.delete(connectorsDirectoryUsers).where(eq(connectorsDirectoryUsers.tenantId, tenantId))
  })
})

describe('GET /events', () => {
  it('needs no grant, validates the window, and answers items and truncated', async () => {
    const from = new Date().toISOString()
    const invalid = await request(`${BASE}/events?from=${from}&to=${from}`, { headers: member })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ statusCode: 400, code: 'validation_failed' })
    const to = new Date(Date.now() + 86_400_000).toISOString()
    const res = await request(`${BASE}/events?from=${from}&to=${to}`, { headers: member })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ items: [], truncated: false })
  })
})

describe('the consent callback', () => {
  const env = createTestEnv()
  const back = (q: string) => `http://localhost:3001/settings?tab=connections&${q}`
  const callback = async (providerId: string, state: string, q = '') => {
    const res = await request(
      `/api/hooks/connectors/${providerId}/callback?state=${state}${q}`,
      {},
      { env }
    )
    expect(res.status).toBe(302)
    return res.headers.get('location')
  }
  const stateFor = (over: Record<string, unknown>) =>
    signState(makeJobCtx({ db, env }).config, CONSENT_PURPOSE, {
      tenantId,
      userId: ownerId,
      provider: FAKE,
      installationId: crypto.randomUUID(),
      ...over,
    })

  it('reads who may finish before which provider it is', async () => {
    expect(
      await callback('ord-ghost', await stateFor({ provider: 'ord-ghost', userId: memberId }))
    ).toBe(back('connectError=invalid_state'))
    expect(await callback('ord-ghost', await stateFor({ provider: 'ord-ghost' }))).toBe(
      back('connectError=provider_unknown')
    )
  })

  it('answers feature_disabled, then installation_missing, then consent_failed', async () => {
    const { featureFlags, tenantFeatureOverrides } = allTables(db)
    await db
      .insert(featureFlags)
      .values({ key: CONNECTORS_FLAG, state: 'on' })
      .onConflictDoNothing()
    await db
      .insert(tenantFeatureOverrides)
      .values({ tenantId, flagKey: CONNECTORS_FLAG, enabled: false })
      .onConflictDoUpdate({
        target: [tenantFeatureOverrides.tenantId, tenantFeatureOverrides.flagKey],
        set: { enabled: false },
      })
    expect(await callback(FAKE, await stateFor({}))).toBe(back('connectError=feature_disabled'))
    await db
      .delete(tenantFeatureOverrides)
      .where(
        and(
          eq(tenantFeatureOverrides.tenantId, tenantId),
          eq(tenantFeatureOverrides.flagKey, CONNECTORS_FLAG)
        )
      )

    expect(await callback(FAKE, await stateFor({}))).toBe(back('connectError=installation_missing'))

    // An installation of ANOTHER provider is missing for this one.
    const started = await json<{ installationId: string }>(
      await post('/installations', owner, { provider: FAKE })
    )
    expect(
      await callback(
        NO_BYO,
        await stateFor({ provider: NO_BYO, installationId: started.installationId })
      )
    ).toBe(back('connectError=installation_missing'))

    // An operator-mode installation whose provider has no operator app: no credentials.
    const [row] = await db
      .insert(connectorsInstallations)
      .values({ tenantId, provider: NO_OPERATOR, appMode: 'operator' })
      .returning()
    if (!row) throw new Error('no row')
    expect(
      await callback(NO_OPERATOR, await stateFor({ provider: NO_OPERATOR, installationId: row.id }))
    ).toBe(back('connectError=consent_failed'))
  })

  it('redirects to the settings tab with the provider once connected, and records it', async () => {
    const [row] = await db
      .select()
      .from(connectorsInstallations)
      .where(
        and(
          eq(connectorsInstallations.tenantId, tenantId),
          eq(connectorsInstallations.provider, FAKE)
        )
      )
    if (!row) throw new Error('no row')
    expect(await callback(FAKE, await stateFor({ installationId: row.id }))).toBe(
      back(`connected=${FAKE}`)
    )
    const [activity] = await activities('connectors.installation.connected')
    expect(activity).toMatchObject({
      userId: ownerId,
      subjectType: 'Connector',
      subjectId: row.id,
      metadata: { provider: FAKE },
    })

    // Sync now on the active installation: 202 with how many cursors were queued.
    const sync = await post(`/installations/${row.id}/sync`, owner, { resource: 'users' })
    expect(sync.status).toBe(202)
    expect(await sync.json()).toEqual({ queued: 1 })
  })
})
