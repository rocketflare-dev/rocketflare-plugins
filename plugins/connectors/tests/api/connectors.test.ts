/**
 * Swaps the provider registry for a fixture (`setConnectorProvidersForTests`) and puts it back in
 * `afterAll`, so the file shares the host's `api` registry.
 *
 * The connectors plugin's ENGINE on real Postgres, against a FAKE vendor (`../../src/testing.ts`):
 * the sync engine (paging, cursors, claims, full passes and their sweeps, throttling, revoked
 * consent), member matching, the reconcile when a member leaves, the cron — and a job that names
 * another tenant. It drives no route: the organisation's connection is made the way the kit's test
 * kit makes one (`connectAs`, no consent screen), and every call the engine makes to the vendor
 * goes through the kit's client, so the fake vendor sees the credential, the pinned hosts and whom
 * the call ran as. What the routes answer is `../../scaffold/…/routes/connectors.test.ts`.
 *
 * The provider registry is replaced with `fakeProvider` for this file, so the suite proves the
 * engine whether or not any real provider plugin is installed beside it.
 */

import { readFileSync } from 'node:fs'
import { allTables } from '@rocketflare/kit-sdk/db'
import { IntegrationError } from '@rocketflare/kit-sdk/integrations'
import type { JobEnvelope, JobInput } from '@rocketflare/kit-sdk/jobs'
import { tenants } from '@rocketflare/kit-sdk/schema-symbols'
import {
  createExecutionContext,
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  runCron,
  SCHEDULED_TASKS,
  sessionCookieHeader,
  setupTestDatabase,
  stubs,
  waitOnExecutionContext,
} from '@rocketflare/kit-testkit/integration'
import { type ConnectedAs, connectAs, fakeVendor } from '@rocketflare/kit-testkit/integrations'
import { makeCronCtx, makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONNECTORS_FLAG, connectorsSyncPayloadSchema } from '../../src/contracts/index'
import { syncCursor } from '../../src/jobs/sync'
import { CursorExpiredError, RetryLaterError } from '../../src/providers'
import {
  connectorsCalendarEvents,
  connectorsDirectoryGroups,
  connectorsDirectoryUsers,
  connectorsGroupMembers,
  connectorsSyncCursors,
} from '../../src/schema'
import { ensureOrganisationCursors } from '../../src/services/cursors'
import { CONNECTORS_CRON, enqueueDueSyncs, SYNC_INTERVAL_MS } from '../../src/services/scheduled'
import { requestSync, startConnection, startFirstSync, syncChanged } from '../../src/services/start'
import { runSync } from '../../src/services/sync'
import {
  empty,
  event,
  FAKE_HOSTS,
  FAKE_ROUTES,
  fakeIntegration,
  fakeProvider,
  resetScript,
  script,
  setConnectorProvidersForTests,
} from '../../src/testing'

const db = setupTestDatabase()
const vendor = fakeVendor({ hosts: FAKE_HOSTS, routes: FAKE_ROUTES })
let connected: ConnectedAs

// ---- Fixtures -------------------------------------------------------------------------------------

let tenantId: string
let otherTenantId: string
let ownerId: string
let aliceId: string
let bobId: string

const suffix = crypto.randomUUID().slice(0, 8)
const aliceEmail = `alice-${suffix}@contoso.test`
const bobEmail = `bob-${suffix}@contoso.test`

async function member(email: string, role: 'owner' | 'member', tenant: string) {
  const user = await createTestUser(db, { email })
  await linkUserToTenant(db, user.id, tenant, role)
  return { id: user.id, cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant)) }
}

/** The key the kit's test kit seals with, so the plugin and the kit's client open each other's values. */
const KEY = 'testkit-integrations-key-0123456789-abcdefghijklmnopqrstuvwxyz'

/** A job context whose `integrations` hands out the REAL kit client for the organisation's connection. */
function jobCtx() {
  const env = createTestEnv({ OAUTH_ENCRYPTION_KEY: KEY })
  const base = makeJobCtx({ db, env })
  const ctx: typeof base = {
    ...base,
    integrations: {
      ...base.integrations,
      client: async target =>
        target.tenantId === tenantId
          ? connected.client({ ranAs: 'system:connectors', userId: null })
          : Promise.reject(new Error('not connected')),
      resolveConnection: async () => ({ ok: false, error: 'not_connected', hint: '' }),
    },
  }
  return { env, ctx }
}

/** An `enqueue` that records each job and answers the envelope the kit's producer stamps over it. */
function recordingEnqueue() {
  const hooked: JobInput[] = []
  const enqueue = async (input: JobInput): Promise<JobEnvelope> => {
    hooked.push(input)
    return { ...input, id: crypto.randomUUID(), enqueuedAt: new Date().toISOString() }
  }
  return { hooked, enqueue }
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
  const alice = await member(aliceEmail, 'member', tenantId)
  aliceId = alice.id
  const bob = await member(bobEmail, 'member', tenantId)
  bobId = bob.id
  await member(`outsider-${suffix}@example.test`, 'owner', otherTenantId)
  // Connected as the kit's own tests connect: the connection, its installation and a sealed token,
  // with no consent screen; the plugin then makes the organisation's cursors, as its tick does.
  connected = await connectAs(
    db,
    { id: tenantId },
    { id: ownerId },
    fakeIntegration,
    { access: 'token-from-the-kit' },
    { owner: 'org', vendor }
  )
  await ensureOrganisationCursors(db, tenantId, connected.connection.id, ['users', 'groups'])
})

afterAll(async () => {
  setConnectorProvidersForTests(null)
  // Removed, as the kit removes it: the installation, and by the composite foreign key everything
  // synced through its connection.
  const { integrationInstallations } = allTables(db)
  await db.delete(integrationInstallations).where(eq(integrationInstallations.tenantId, tenantId))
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

beforeEach(() => {
  resetScript(suffix, aliceEmail, bobEmail)
  vendor.reset()
})

// ---- The engine --------------------------------------------------------------------------------------
describe('sync engine', () => {
  it('pages the directory, stores the delta token, matches members and queues their calendars', async () => {
    const [users] = await cursorsOf(tenantId, 'users')
    if (!users) throw new Error('no users cursor')
    const { ctx, env } = jobCtx()
    const outcome = await runSync(ctx, { tenantId, cursorId: users.id })
    expect(outcome).toMatchObject({ kind: 'done', pages: 2, items: 3 })

    const [after] = await cursorsOf(tenantId, 'users')
    expect(after).toMatchObject({
      cursor: 'users-delta-1',
      inProgress: false,
      fullPass: false,
      generation: 1,
    })
    expect(after?.claimedUntil).toBeNull()

    const people = await db
      .select()
      .from(connectorsDirectoryUsers)
      .where(eq(connectorsDirectoryUsers.tenantId, tenantId))
    const byExt = Object.fromEntries(people.map(p => [p.externalId, p]))
    // Lower-cased on the way in, and matched to the member with that address.
    expect(byExt['u-alice']).toMatchObject({ email: aliceEmail, matchedUserId: aliceId })
    expect(byExt['u-bob']?.matchedUserId).toBe(bobId)
    expect(byExt['u-carol']?.matchedUserId).toBeNull()

    // Two mailboxes (Alice, Bob), not Carol — and their calendar cursors went straight on the queue.
    const calendars = await cursorsOf(tenantId, 'calendar')
    expect(calendars).toHaveLength(2)
    const queued = stubs(env).queue.messages.map(
      m => (m.body as { payload: { cursorId: string } }).payload.cursorId
    )
    expect(queued.sort()).toEqual(calendars.map(c => c.id).sort())
  })

  it('R1 a sync reads through the kit’s client: pinned, credentialed, and recorded as the system, never a person', async () => {
    const [groups] = await cursorsOf(tenantId, 'groups')
    if (!groups) throw new Error('no groups cursor')
    expect(await drain(tenantId, groups.id)).toMatchObject({ kind: 'done' })
    // Every call the source made went to the vendor's host, carried the kit's credential and ran as
    // this plugin's system actor: the organisation's connection, never a person's.
    expect(vendor.calls.length).toBeGreaterThan(0)
    expect(vendor.calls.every(c => c.ranAs === 'system:connectors')).toBe(true)
    expect(
      vendor.calls.every(c => c.headers.get('authorization') === 'Bearer token-from-the-kit')
    ).toBe(true)
    const members = await db
      .select()
      .from(connectorsGroupMembers)
      .where(eq(connectorsGroupMembers.tenantId, tenantId))
    expect(members.map(m => m.userExternalId).sort()).toEqual(['u-alice', 'u-bob'])
    const [group] = await db
      .select()
      .from(connectorsDirectoryGroups)
      .where(eq(connectorsDirectoryGroups.tenantId, tenantId))
    expect(group).toMatchObject({ externalId: 'g-eng', email: 'eng@contoso.test' })
  })

  it('syncs each mailbox into events owned by its member', async () => {
    for (const cursor of await cursorsOf(tenantId, 'calendar')) {
      expect(await drain(tenantId, cursor.id)).toMatchObject({ kind: 'done' })
    }
    const events = await db
      .select()
      .from(connectorsCalendarEvents)
      .where(eq(connectorsCalendarEvents.tenantId, tenantId))
    expect(events.map(e => [e.externalId, e.ownerUserId]).sort()).toEqual([
      ['e-a1', aliceId],
      ['e-b1', bobId],
    ])
  })

  it('applies a partial delta without erasing what it did not mention', async () => {
    script.users.set('users-delta-1', {
      items: [{ externalId: 'u-bob', jobTitle: 'Engineer' }],
      removed: [],
      next: null,
      final: 'users-delta-2',
    })
    const [users] = await cursorsOf(tenantId, 'users')
    if (!users) throw new Error('no users cursor')
    expect(await drain(tenantId, users.id)).toMatchObject({ kind: 'done', items: 1 })
    const [bob] = await db
      .select()
      .from(connectorsDirectoryUsers)
      .where(
        and(
          eq(connectorsDirectoryUsers.tenantId, tenantId),
          eq(connectorsDirectoryUsers.externalId, 'u-bob')
        )
      )
    expect(bob).toMatchObject({
      jobTitle: 'Engineer',
      displayName: 'Bob',
      email: bobEmail,
      matchedUserId: bobId,
    })
  })

  it('an expired cursor restarts a FULL pass, whose end sweeps what it did not see', async () => {
    const calendars = await cursorsOf(tenantId, 'calendar')
    const alice = calendars.find(c => c.subject === 'u-alice')
    if (!alice) throw new Error('no alice cursor')
    // The full pass now returns a DIFFERENT event: e-a1 was deleted while the token was dead.
    script.events.set('u-alice', cursor =>
      cursor === null
        ? { items: [event('e-a2', 'Alice planning')], removed: [], next: null, final: 'ev-a-2' }
        : empty('ev-a-2')
    )
    script.failNext = new CursorExpiredError()
    const { ctx } = jobCtx()
    expect(await runSync(ctx, { tenantId, cursorId: alice.id })).toEqual({ kind: 'reset' })
    expect(await drain(tenantId, alice.id)).toMatchObject({ kind: 'done' })
    const events = await db
      .select()
      .from(connectorsCalendarEvents)
      .where(
        and(
          eq(connectorsCalendarEvents.tenantId, tenantId),
          eq(connectorsCalendarEvents.ownerUserId, aliceId)
        )
      )
    expect(events.map(e => e.externalId)).toEqual(['e-a2'])
    const [after] = await db
      .select()
      .from(connectorsSyncCursors)
      .where(eq(connectorsSyncCursors.id, alice.id))
    expect(after?.generation).toBe(alice.generation + 1)
  })

  it('a throttled page releases the cursor and re-schedules it, without recording a failure', async () => {
    const [users] = await cursorsOf(tenantId, 'users')
    if (!users) throw new Error('no users cursor')
    script.failNext = new RetryLaterError(42)
    const { ctx, env } = jobCtx()
    expect(await runSync(ctx, { tenantId, cursorId: users.id })).toEqual({
      kind: 'throttled',
      retryAfterSeconds: 42,
    })
    const [after] = await cursorsOf(tenantId, 'users')
    expect(after).toMatchObject({ claimedUntil: null, lastError: null })
    expect(stubs(env).queue.messages).toHaveLength(1)
  })

  it('a long throttle from the kit’s client (rate_limited) re-schedules like Retry-After, not as a failure', async () => {
    const [users] = await cursorsOf(tenantId, 'users')
    if (!users) throw new Error('no users cursor')
    script.failNext = new IntegrationError('rate_limited', 'throttled', { retryAfterSeconds: 90 })
    const { ctx } = jobCtx()
    expect(await runSync(ctx, { tenantId, cursorId: users.id })).toEqual({
      kind: 'throttled',
      retryAfterSeconds: 90,
    })
    expect((await cursorsOf(tenantId, 'users'))[0]).toMatchObject({ lastError: null })
  })

  it('a connection that needs reconnecting is the kit’s to fix: the cursor records it and the queue is not retried', async () => {
    const [users] = await cursorsOf(tenantId, 'users')
    if (!users) throw new Error('no users cursor')
    script.failNext = new IntegrationError(
      'needs_reconnect',
      'The connection needs to be reconnected'
    )
    const { ctx } = jobCtx()
    expect(await runSync(ctx, { tenantId, cursorId: users.id })).toMatchObject({
      kind: 'auth_failed',
    })
    expect((await cursorsOf(tenantId, 'users'))[0]?.lastError).toContain('reconnected')
  })

  it('a second job for a claimed cursor leaves without touching it', async () => {
    const [users] = await cursorsOf(tenantId, 'users')
    if (!users) throw new Error('no users cursor')
    await db
      .update(connectorsSyncCursors)
      .set({ claimedUntil: new Date(Date.now() + 60_000) })
      .where(eq(connectorsSyncCursors.id, users.id))
    const { ctx } = jobCtx()
    expect(await runSync(ctx, { tenantId, cursorId: users.id })).toMatchObject({ kind: 'skipped' })
    await db
      .update(connectorsSyncCursors)
      .set({ claimedUntil: null })
      .where(eq(connectorsSyncCursors.id, users.id))
  })

  it('an unexpected failure is recorded on the cursor and rethrown for the queue to retry', async () => {
    const [users] = await cursorsOf(tenantId, 'users')
    if (!users) throw new Error('no users cursor')
    script.failNext = new Error('socket hang up with Bearer abc.def.ghi')
    const { ctx } = jobCtx()
    await expect(runSync(ctx, { tenantId, cursorId: users.id })).rejects.toThrow('socket hang up')
    const [after] = await cursorsOf(tenantId, 'users')
    expect(after?.lastError).toContain('Bearer [redacted]')
    expect(after?.claimedUntil).toBeNull()
  })
})
// ---- Visibility ---------------------------------------------------------------------------------------

describe('calendar visibility', () => {
  it('a member who leaves the organisation loses their mailbox and its events on the next reconcile', async () => {
    const { tenantUsers } = allTables(db)
    await db
      .delete(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, bobId)))
    await enqueueDueSyncs({ ...makeCronCtx({ db }), tenantId })
    const events = await db
      .select()
      .from(connectorsCalendarEvents)
      .where(
        and(
          eq(connectorsCalendarEvents.tenantId, tenantId),
          eq(connectorsCalendarEvents.ownerUserId, bobId)
        )
      )
    expect(events).toEqual([])
    expect(await cursorsOf(tenantId, 'calendar')).toHaveLength(1)
    await linkUserToTenant(db, bobId, tenantId, 'member')
  })
})

// ---- The cron ---------------------------------------------------------------------------------------

describe('the hourly cron', () => {
  it('runs hourly at most, on the expression the manifest declares', () => {
    // A sub-hourly tick reads Postgres often enough that a Neon compute never suspends.
    expect(CONNECTORS_CRON).toMatch(/^\d{1,2} \* \* \* \*$/)
    const manifest = JSON.parse(
      readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8')
    ) as { crons: string[] }
    expect(manifest.crons).toEqual([CONNECTORS_CRON])
  })

  it('a cursor the previous tick synced is due on this one; one synced moments ago is not', async () => {
    const now = new Date()
    const mineQueued = (env: ReturnType<typeof createTestEnv>) =>
      stubs(env).queue.messages.filter(
        m => (m.body as { payload: { tenantId: string } }).payload.tenantId === tenantId
      ).length
    const syncedAgo = (ms: number) =>
      db
        .update(connectorsSyncCursors)
        .set({
          lastSyncedAt: new Date(now.getTime() - ms),
          inProgress: false,
          claimedUntil: null,
        })
        .where(eq(connectorsSyncCursors.tenantId, tenantId))
    // The last tick's job finished a few minutes after it: under an hour ago by this tick.
    expect(SYNC_INTERVAL_MS).toBeLessThan(55 * 60_000)
    await syncedAgo(55 * 60_000)
    const hourLater = createTestEnv()
    await enqueueDueSyncs({ ...makeCronCtx({ db, env: hourLater }), tenantId }, now)
    expect(mineQueued(hourLater)).toBeGreaterThanOrEqual(3)

    await syncedAgo(10 * 60_000)
    const justSynced = createTestEnv()
    await enqueueDueSyncs({ ...makeCronCtx({ db, env: justSynced }), tenantId }, now)
    expect(mineQueued(justSynced)).toBe(0)
  })

  it('enqueues due cursors, and nothing for a tenant with the flag off', async () => {
    await db
      .update(connectorsSyncCursors)
      .set({ lastSyncedAt: new Date(0) })
      .where(eq(connectorsSyncCursors.tenantId, tenantId))
    const env = createTestEnv()
    const queued = await enqueueDueSyncs({ ...makeCronCtx({ db, env }), tenantId })
    expect(queued).toBeGreaterThanOrEqual(3)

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
    const env2 = createTestEnv()
    await enqueueDueSyncs({ ...makeCronCtx({ db, env: env2 }), tenantId })
    const mine = stubs(env2).queue.messages.filter(
      m => (m.body as { payload: { tenantId: string } }).payload.tenantId === tenantId
    )
    expect(mine).toEqual([])
    await db
      .delete(tenantFeatureOverrides)
      .where(
        and(
          eq(tenantFeatureOverrides.tenantId, tenantId),
          eq(tenantFeatureOverrides.flagKey, CONNECTORS_FLAG)
        )
      )
  })

  it('enqueues nothing for an organisation that turned connectors off', async () => {
    await db
      .update(connectorsSyncCursors)
      .set({ lastSyncedAt: new Date(0) })
      .where(eq(connectorsSyncCursors.tenantId, tenantId))
    await db.execute(
      sql`insert into domain_settings (tenant_id, domain, enabled) values (${tenantId}, 'connectors', false)`
    )
    try {
      const env = createTestEnv()
      const reports = await tick(env, [tenantId])
      expect(reports).toContainEqual(
        expect.objectContaining({ task: 'connectors.enqueueDueSyncs', status: 'ok' })
      )
      const mine = stubs(env).queue.messages.filter(
        m => (m.body as { payload: { tenantId: string } }).payload.tenantId === tenantId
      )
      expect(mine).toEqual([])
    } finally {
      await db.execute(
        sql`delete from domain_settings where tenant_id = ${tenantId} and domain = 'connectors'`
      )
    }
  })
})

/**
 * One tick of the cron through the host's dispatcher, for this plugin's task and the organisations
 * named only. A real tick also runs every other plugin's task on the same expression, and the
 * kit's per-organisation loop walks every organisation in the database — in the shared test
 * database, every tenant the whole suite has made, which took seconds. So the dispatcher is handed
 * this plugin's task alone, read from the host's merged registry (so the expression and the
 * registration still meet), and the task sees every organisation outside `tenantIds` as off, which
 * the loop skips without a query. Where the host turned connectors off stays off.
 */
async function tick(env: ReturnType<typeof createTestEnv>, tenantIds: readonly string[]) {
  const tasks = (SCHEDULED_TASKS[CONNECTORS_CRON] ?? []).filter(task =>
    task.name.startsWith('connectors.')
  )
  const others = new Set(
    (await db.select({ id: tenants.id }).from(tenants))
      .map(row => row.id)
      .filter(id => !tenantIds.includes(id))
  )
  const spies = tasks.map(task => {
    const run = task.run
    return vi
      .spyOn(task, 'run')
      .mockImplementation(ctx =>
        run({ ...ctx, tenantsOff: new Set([...(ctx.tenantsOff ?? []), ...others]) })
      )
  })
  const execution = createExecutionContext()
  try {
    const reports = await runCron(CONNECTORS_CRON, env, execution, {
      [CONNECTORS_CRON]: tasks,
    })
    await waitOnExecutionContext(execution)
    return reports
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
}

describe('the first sync of a new connection', () => {
  it('R1 onConnected queues one job, ids only; the job makes the cursors and queues each for this organisation', async () => {
    const { hooked, enqueue } = recordingEnqueue()
    // `onConnected`'s `enqueue` answers nothing, where an event's answers the envelope.
    await startFirstSync(
      {
        tenantId,
        enqueue: async input => {
          await enqueue(input)
        },
      },
      { id: connected.connection.id }
    )
    expect(hooked).toEqual([
      {
        type: 'connectors.sync',
        payload: { tenantId, connectionId: connected.connection.id },
      },
    ])
    const { env, ctx } = jobCtx()
    const before = stubs(env).queue.messages.length
    const queued = await startConnection(ctx, { tenantId, connectionId: connected.connection.id })
    const sent = stubs(env)
      .queue.messages.slice(before)
      .map(m => (m.body as { payload: { tenantId: string; cursorId: string } }).payload)
    expect(queued).toBe(sent.length)
    expect(sent.length).toBeGreaterThanOrEqual(2)
    expect(sent.every(p => p.tenantId === tenantId)).toBe(true)
    const cursors = await db
      .select({ id: connectorsSyncCursors.id })
      .from(connectorsSyncCursors)
      .where(eq(connectorsSyncCursors.integrationConnectionId, connected.connection.id))
    expect(sent.map(p => p.cursorId).sort()).toEqual(cursors.map(c => c.id).sort())
  })

  it('R1 another organisation’s job for that connection starts nothing', async () => {
    const { env, ctx } = jobCtx()
    const before = stubs(env).queue.messages.length
    expect(
      await startConnection(ctx, {
        tenantId: otherTenantId,
        connectionId: connected.connection.id,
      })
    ).toBe(0)
    expect(stubs(env).queue.messages).toHaveLength(before)
  })
})

describe('a provider’s change notice', () => {
  const usersCursor = async () => {
    const [users] = await cursorsOf(tenantId, 'users')
    if (!users) throw new Error('no users cursor')
    return users
  }

  it('R1 requestSync queues one job, ids only, and the payload keeps its resource through the contract', async () => {
    const { hooked, enqueue } = recordingEnqueue()
    const ctx = { tenantId, enqueue }
    await requestSync(ctx, { connectionId: connected.connection.id, resource: 'users' })
    await requestSync(ctx, {
      connectionId: connected.connection.id,
      resource: 'calendar',
      mailbox: 'u-alice',
    })
    expect(hooked).toEqual([
      {
        type: 'connectors.sync',
        payload: { tenantId, connectionId: connected.connection.id, resource: 'users' },
      },
      {
        type: 'connectors.sync',
        payload: {
          tenantId,
          connectionId: connected.connection.id,
          resource: 'calendar',
          mailbox: 'u-alice',
        },
      },
    ])
    // The first-sync payload is still the first-sync payload, and a notice is still a notice.
    expect(connectorsSyncPayloadSchema.parse(hooked[0]?.payload)).toEqual(hooked[0]?.payload)
    const first = { tenantId, connectionId: connected.connection.id }
    expect(connectorsSyncPayloadSchema.parse(first)).toEqual(first)
  })

  it('R1 a notice advances that collection’s cursor now: only the changes arrive, through the kit’s client', async () => {
    const before = await usersCursor()
    script.users.set(before.cursor, {
      items: [{ externalId: 'u-bob', jobTitle: 'Staff Engineer' }],
      removed: [],
      next: null,
      final: 'users-delta-notice',
    })
    const { ctx } = jobCtx()
    await syncCursor(
      {
        type: 'connectors.sync',
        payload: { tenantId, connectionId: connected.connection.id, resource: 'users' },
      } as never,
      ctx
    )
    const [bob] = await db
      .select()
      .from(connectorsDirectoryUsers)
      .where(
        and(
          eq(connectorsDirectoryUsers.tenantId, tenantId),
          eq(connectorsDirectoryUsers.externalId, 'u-bob')
        )
      )
    expect(bob?.jobTitle).toBe('Staff Engineer')
    expect((await usersCursor()).cursor).toBe('users-delta-notice')
    expect(vendor.calls.every(c => c.ranAs === 'system:connectors')).toBe(true)
  })

  it('R1 a notice for a mailbox syncs that mailbox; one for a mailbox that is not synced does nothing', async () => {
    const { ctx } = jobCtx()
    const alice = { tenantId, connectionId: connected.connection.id, resource: 'calendar' as const }
    expect(await syncChanged(ctx, { ...alice, mailbox: 'u-alice' })).toMatchObject({ kind: 'done' })
    // Carol has no mailbox cursor (no member matches her), and nobody at all has none either.
    expect(await syncChanged(ctx, { ...alice, mailbox: 'u-carol' })).toMatchObject({
      kind: 'skipped',
    })
    expect(await syncChanged(ctx, { ...alice, mailbox: 'u-nobody' })).toMatchObject({
      kind: 'skipped',
    })
  })

  it('R1 a notice never reaches another organisation’s connection', async () => {
    const { ctx } = jobCtx()
    const before = (await usersCursor()).lastSyncedAt
    expect(
      await syncChanged(ctx, {
        tenantId: otherTenantId,
        connectionId: connected.connection.id,
        resource: 'users',
      })
    ).toMatchObject({ kind: 'skipped' })
    expect((await usersCursor()).lastSyncedAt).toEqual(before)
  })

  it('R1 a notice for an organisation that turned connectors off, or a cursor mid-pass, is left to the hourly sync', async () => {
    const { ctx } = jobCtx()
    const notice = { tenantId, connectionId: connected.connection.id, resource: 'users' as const }
    const users = await usersCursor()
    await db
      .update(connectorsSyncCursors)
      .set({ claimedUntil: new Date(Date.now() + 60_000) })
      .where(eq(connectorsSyncCursors.id, users.id))
    expect(await syncChanged(ctx, notice)).toMatchObject({ kind: 'skipped' })
    await db
      .update(connectorsSyncCursors)
      .set({ claimedUntil: null })
      .where(eq(connectorsSyncCursors.id, users.id))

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
    try {
      const off = jobCtx().ctx
      expect(await syncChanged(off, notice)).toEqual({
        kind: 'skipped',
        reason: 'connectors is off for this organisation',
      })
    } finally {
      await db
        .delete(tenantFeatureOverrides)
        .where(
          and(
            eq(tenantFeatureOverrides.tenantId, tenantId),
            eq(tenantFeatureOverrides.flagKey, CONNECTORS_FLAG)
          )
        )
    }
  })
})

// ---- Isolation ----------------------------------------------------------------------------------------

describe('tenant isolation', () => {
  it('a job carrying another tenant’s id finds nothing', async () => {
    const [users] = await cursorsOf(tenantId, 'users')
    if (!users) throw new Error('no users cursor')
    const { ctx } = jobCtx()
    expect(await runSync(ctx, { tenantId: otherTenantId, cursorId: users.id })).toMatchObject({
      kind: 'skipped',
    })
  })
})
