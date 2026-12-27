/**
 * The plugin's ROUTES on real Postgres, against a connection made the way the kit's test
 * kit makes one (`connectAs`): who sees which calendar events, tenant isolation of the connection and
 * of everything synced through it, and that removing the connection in Settings → Integrations
 * removes what was synced (the composite foreign key). The engine those routes call (the sync, the
 * cron) is `tests/api/sync.test.ts` in the
 * package; the order of each route's checks is `./m365-order.test.ts`.
 *
 * Microsoft is replaced with `fakeProvider`.
 */

import { allTables } from '@rocketflare/kit-sdk/db'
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
import { connectAs } from '@rocketflare/kit-testkit/integrations'
import { M365_FLAG } from '@rocketflare/plugin-m365/contracts'
import {
  m365CalendarEvents,
  m365DirectoryGroups,
  m365DirectoryUsers,
  m365GroupMembers,
  m365SyncCursors,
} from '@rocketflare/plugin-m365/public'
import {
  fakeIntegration,
  fakeProvider,
  setSyncProviderForTests,
} from '@rocketflare/plugin-m365/testing'
import { and, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const db = setupTestDatabase()
const BASE = '/api/m365'
const suffix = crypto.randomUUID().slice(0, 8)

let tenantId: string
let otherTenantId: string
let connectionId: string
let aliceId: string
let bobId: string
let ownerCookie: Record<string, string>
let aliceCookie: Record<string, string>
let bobCookie: Record<string, string>
let otherCookie: Record<string, string>

async function member(email: string, role: 'owner' | 'member', tenant: string) {
  const user = await createTestUser(db, { email })
  await linkUserToTenant(db, user.id, tenant, role)
  return { id: user.id, cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant)) }
}

const hour = 3_600_000

beforeAll(async () => {
  setSyncProviderForTests(fakeProvider)
  tenantId = (await createTestTenant(db)).id
  otherTenantId = (await createTestTenant(db)).id
  const owner = await member(`owner-${suffix}@example.test`, 'owner', tenantId)
  ownerCookie = owner.cookie
  const alice = await member(`alice-${suffix}@contoso.test`, 'member', tenantId)
  aliceId = alice.id
  aliceCookie = alice.cookie
  const bob = await member(`bob-${suffix}@contoso.test`, 'member', tenantId)
  bobId = bob.id
  bobCookie = bob.cookie
  otherCookie = (await member(`outsider-${suffix}@example.test`, 'owner', otherTenantId)).cookie

  const connected = await connectAs(
    db,
    { id: tenantId },
    { id: owner.id },
    fakeIntegration,
    { access: 'token' },
    { owner: 'org' }
  )
  connectionId = connected.connection.id
  const at = { tenantId, integrationConnectionId: connectionId }
  await db.insert(m365SyncCursors).values({ ...at, resource: 'users', subject: '*' })
  await db.insert(m365DirectoryUsers).values([
    { ...at, externalId: 'u-alice', displayName: 'Alice', matchedUserId: aliceId },
    { ...at, externalId: 'u-bob', displayName: 'Bob', matchedUserId: bobId },
  ])
  await db.insert(m365DirectoryGroups).values({ ...at, externalId: 'g-eng', displayName: 'Eng' })
  await db
    .insert(m365GroupMembers)
    .values({ ...at, groupExternalId: 'g-eng', userExternalId: 'u-alice' })
  const when = (h: number) => new Date(Date.now() + h * hour)
  await db.insert(m365CalendarEvents).values([
    {
      ...at,
      subject: 'u-alice',
      externalId: 'e-a',
      ownerUserId: aliceId,
      title: 'Alice planning',
      startsAt: when(1),
      endsAt: when(2),
    },
    {
      ...at,
      subject: 'u-bob',
      externalId: 'e-b',
      ownerUserId: bobId,
      title: 'Bob 1:1',
      startsAt: when(3),
      endsAt: when(4),
    },
  ])
})

afterAll(async () => {
  setSyncProviderForTests(null)
  const { tenantFeatureOverrides } = allTables(db)
  await db
    .delete(tenantFeatureOverrides)
    .where(
      and(
        eq(tenantFeatureOverrides.flagKey, M365_FLAG),
        inArray(tenantFeatureOverrides.tenantId, [tenantId, otherTenantId])
      )
    )
})

describe('routes', () => {
  it('401 without a session, 403 for a member on the admin surface', async () => {
    expect((await request(`${BASE}/connections`)).status).toBe(401)
    expect((await request(`${BASE}/connections`, { headers: aliceCookie })).status).toBe(403)
  })

  it('lists the organisation’s connection with its counts, and never a token', async () => {
    const res = await request(`${BASE}/connections`, { headers: ownerCookie })
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(JSON.parse(text)).toMatchObject({
      items: [{ id: connectionId, state: 'healthy', counts: { users: 2 } }],
    })
    expect(text).not.toContain('token')
  })
})

describe('calendar visibility', () => {
  const window = () => {
    const from = new Date(Date.now() - 86_400_000).toISOString()
    const to = new Date(Date.now() + 10 * 86_400_000).toISOString()
    return `from=${from}&to=${to}`
  }

  it('a member reads only their own events, whatever they ask for', async () => {
    for (const q of ['', '&scope=all', `&userId=${aliceId}`]) {
      const res = await request(`${BASE}/events?${window()}${q}`, { headers: bobCookie })
      expect(res.status).toBe(200)
      const body = await json<{ items: { title: string }[] }>(res)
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

describe('tenant isolation', () => {
  it('never lets another organisation see or sync this one’s connection or what was synced', async () => {
    const list = await json<{ items: unknown[] }>(
      await request(`${BASE}/connections`, { headers: otherCookie })
    )
    expect(list.items).toEqual([])
    const narrow = await json<{ items: unknown[] }>(
      await request(
        `${BASE}/events?from=${new Date().toISOString()}&to=${new Date(Date.now() + 30 * 86_400_000).toISOString()}&scope=all`,
        { headers: otherCookie }
      )
    )
    expect(narrow.items).toEqual([])
    const directory = await json<{ items: unknown[] }>(
      await request(`${BASE}/directory/users?connectionId=${connectionId}`, {
        headers: otherCookie,
      })
    )
    expect(directory.items).toEqual([])
    const sync = await request(
      `${BASE}/connections/${connectionId}/sync`,
      { method: 'POST', headers: otherCookie },
      { json: {} }
    )
    expect(sync.status).toBe(404)
    const rows = await db
      .select()
      .from(m365DirectoryUsers)
      .where(eq(m365DirectoryUsers.tenantId, tenantId))
    expect(rows).toHaveLength(2)
  })

  it('a synced row cannot point at another organisation’s connection (the composite key)', async () => {
    await expect(
      db.insert(m365DirectoryUsers).values({
        tenantId: otherTenantId,
        integrationConnectionId: connectionId,
        externalId: 'stray',
      })
    ).rejects.toThrow()
  })
})

describe('removing the connection in Settings → Integrations', () => {
  it('purges every synced row with it', async () => {
    const res = await request(
      `/api/integrations/connections/${connectionId}`,
      { method: 'DELETE', headers: ownerCookie },
      { env: createTestEnv({ FEATURES_ENABLED: 'integrations' }) }
    )
    expect(res.status).toBe(204)
    for (const table of [
      m365SyncCursors,
      m365DirectoryUsers,
      m365DirectoryGroups,
      m365GroupMembers,
      m365CalendarEvents,
    ]) {
      expect(await db.select().from(table).where(eq(table.tenantId, tenantId))).toEqual([])
    }
  })
})
