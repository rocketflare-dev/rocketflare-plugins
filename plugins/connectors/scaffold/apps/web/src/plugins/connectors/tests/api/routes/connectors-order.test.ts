/**
 * What `/api/connectors` answers on every failure path, pinned so the routes can be thinned or
 * rewritten in an app without moving a status: each status, error envelope
 * (`{ error, statusCode, code }`) and the ORDER of the checks — the body's validation, then the
 * role, then the id's shape, then the row, then its state. The directory list's paging and response
 * keys are pinned too.
 *
 * Its own provider fixture (`setConnectorProvidersForTests`, put back in `afterAll`), and a
 * connection made the way the kit's test kit makes one (`connectAs`), with no consent screen.
 */

import { allTables } from '@rocketflare/kit-sdk/db'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  sessionCookieHeader,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { connectAs } from '@rocketflare/kit-testkit/integrations'
import { CONNECTORS_FLAG } from '@rocketflare/plugin-connectors/contracts'
import { connectorsDirectoryUsers } from '@rocketflare/plugin-connectors/public'
import {
  fakeIntegration,
  fakeProvider,
  setConnectorProvidersForTests,
} from '@rocketflare/plugin-connectors/testing'
import { and, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const db = setupTestDatabase()
const BASE = '/api/connectors'

let tenantId: string
let connectionId: string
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
  setConnectorProvidersForTests([fakeProvider])
  tenantId = (await createTestTenant(db)).id
  tenants.push(tenantId)
  const o = await person('owner', tenantId)
  owner = o.cookie
  member = (await person('member', tenantId)).cookie
  support = (await person('support', tenantId)).cookie
  const connected = await connectAs(
    db,
    { id: tenantId },
    { id: o.id },
    fakeIntegration,
    { access: 'token' },
    { owner: 'org' }
  )
  connectionId = connected.connection.id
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

const forbidden = (action: string) => ({
  error: `You do not have permission to ${action} Connector`,
  statusCode: 403,
  code: 'forbidden',
})

describe('GET /connections', () => {
  it('401s without a session; a member is refused; support reads', async () => {
    expect((await request(`${BASE}/connections`)).status).toBe(401)
    const denied = await request(`${BASE}/connections`, { headers: member })
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('read'))
    const read = await request(`${BASE}/connections`, { headers: support })
    expect(read.status).toBe(200)
    const body = await json<{ items: Record<string, unknown>[] }>(read)
    expect(Object.keys(body)).toEqual(['items'])
    expect(Object.keys(body.items[0] ?? {}).sort()).toEqual(
      [
        'counts',
        'createdAt',
        'cursors',
        'externalTenantId',
        'grantedScopes',
        'id',
        'label',
        'problem',
        'provider',
        'state',
        'updatedAt',
      ].sort()
    )
  })
})

describe('POST /connections/:id/sync', () => {
  it('validates the body first, then the role, then the id shape, then the row, then its state', async () => {
    const invalid = await post(`/connections/${connectionId}/sync`, member, { resource: 'nope' })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ statusCode: 400, code: 'validation_failed' })

    const denied = await post(`/connections/not-a-uuid/sync`, member, {})
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('manage'))

    const shape = await post(`/connections/not-a-uuid/sync`, owner, {})
    expect(shape.status).toBe(404)

    const missing = await post(`/connections/${crypto.randomUUID()}/sync`, owner, {})
    expect(missing.status).toBe(404)

    const ok = await post(`/connections/${connectionId}/sync`, owner, { resource: 'users' })
    expect(ok.status).toBe(202)
    expect(await ok.json()).toEqual({ queued: 1 })
  })

  it('refuses a connection the kit has marked as needing a reconnect, and says where to fix it', async () => {
    const { integrationConnections } = allTables(db)
    await db
      .update(integrationConnections)
      .set({ state: 'needs_reconnect' })
      .where(
        and(
          eq(integrationConnections.id, connectionId),
          eq(integrationConnections.tenantId, tenantId)
        )
      )
    const res = await post(`/connections/${connectionId}/sync`, owner, {})
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'connection_unusable' })
    await db
      .update(integrationConnections)
      .set({ state: 'healthy' })
      .where(
        and(
          eq(integrationConnections.id, connectionId),
          eq(integrationConnections.tenantId, tenantId)
        )
      )
  })
})

describe('GET /directory/users', () => {
  it('validates the query before the role', async () => {
    const invalid = await request(`${BASE}/directory/users`, { headers: member })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ statusCode: 400, code: 'validation_failed' })
    const denied = await request(`${BASE}/directory/users?connectionId=${connectionId}`, {
      headers: member,
    })
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('manage'))
    const zero = await request(`${BASE}/directory/users?connectionId=${connectionId}&pageSize=0`, {
      headers: owner,
    })
    expect(zero.status).toBe(400)
  })

  it('pages by display name, then id, in the one paginated shape', async () => {
    const ids = [crypto.randomUUID(), crypto.randomUUID()].sort()
    const at = { tenantId, integrationConnectionId: connectionId }
    await db.insert(connectorsDirectoryUsers).values([
      { ...at, externalId: 'x-b', displayName: 'Bea' },
      { ...at, id: ids[1], externalId: 'x-a2', displayName: 'Ann' },
      { ...at, id: ids[0], externalId: 'x-a1', displayName: 'Ann' },
    ])
    const url = (q: string) => `${BASE}/directory/users?connectionId=${connectionId}${q}`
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

describe('the connection is not here', () => {
  it('has no route to start, finish or remove one: those are the kit’s, in Settings → Integrations', async () => {
    for (const [method, path] of [
      ['POST', '/installations'],
      ['GET', '/providers'],
      ['DELETE', `/connections/${connectionId}`],
    ] as const) {
      const res = await request(`${BASE}${path}`, { method, headers: owner })
      expect(res.status).toBe(404)
    }
  })
})
