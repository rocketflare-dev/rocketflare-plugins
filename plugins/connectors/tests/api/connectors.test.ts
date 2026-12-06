/**
 * Swaps the provider registry for a fixture (`setConnectorProvidersForTests`) and puts it back in
 * `afterAll`, so the file shares the host's `api` registry.
 *
 * The connectors plugin's ENGINE on real Postgres, against a FAKE vendor (`../../src/testing.ts`):
 * the sync engine (paging, cursors, claims, full passes and their sweeps, throttling, revoked
 * consent), member matching, the reconcile when a member leaves, the cron — and a job that names
 * another tenant. It drives no route: the installation is activated through the services the consent
 * callback calls. What the routes and the public consent callback answer is
 * `./routes/connectors.test.ts`.
 *
 * The provider registry is replaced with `fakeProvider` for this file, so the suite proves the
 * engine whether or not any real provider plugin is installed beside it.
 */

import { readFileSync } from 'node:fs'
import { allTables } from '@rocketflare/kit-sdk/db'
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
import { makeCronCtx, makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONNECTORS_FLAG } from '../../src/contracts/index'
import { CursorExpiredError, RetryLaterError } from '../../src/providers'
import {
  connectorsCalendarEvents,
  connectorsConnections,
  connectorsDirectoryGroups,
  connectorsDirectoryUsers,
  connectorsGroupMembers,
  connectorsInstallations,
  connectorsSyncCursors,
} from '../../src/schema'
import { activateInstallation, upsertPendingInstallation } from '../../src/services/installations'
import { CONNECTORS_CRON, enqueueDueSyncs, SYNC_INTERVAL_MS } from '../../src/services/scheduled'
import { runSync } from '../../src/services/sync'
import {
  empty,
  event,
  fakeProvider,
  resetScript,
  script,
  setConnectorProvidersForTests,
} from '../../src/testing'

const db = setupTestDatabase()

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

function jobCtx() {
  const env = createTestEnv()
  return { env, ctx: makeJobCtx({ db, env }) }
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
  // Connected as the consent callback connects it (`completeConsentAs`): a pending installation
  // the admin started, then activated with the organisation the provider proved.
  const { config } = jobCtx().ctx
  const pending = await upsertPendingInstallation(db, config, {
    tenantId,
    userId: ownerId,
    provider: 'fake',
    appMode: 'operator',
  })
  await activateInstallation(
    db,
    tenantId,
    pending.id,
    'fake',
    // Its own external organisation: one is bound to one workspace, and the routes' file binds
    // `EXTERNAL_TENANT`.
    { externalTenantId: crypto.randomUUID(), displayName: 'Contoso' },
    'app_only'
  )
})

afterAll(async () => {
  setConnectorProvidersForTests(null)
  // Disconnected, as the routes' file ends: the installation and everything synced through it.
  await db.delete(connectorsInstallations).where(eq(connectorsInstallations.tenantId, tenantId))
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

  it('caches the token across jobs rather than minting per run', async () => {
    const mints = script.mints
    const [groups] = await cursorsOf(tenantId, 'groups')
    if (!groups) throw new Error('no groups cursor')
    expect(await drain(tenantId, groups.id)).toMatchObject({ kind: 'done' })
    expect(script.mints).toBe(mints)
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
    const calendars = await db
      .select({ cursor: connectorsSyncCursors, subject: connectorsConnections.subject })
      .from(connectorsSyncCursors)
      .innerJoin(
        connectorsConnections,
        eq(connectorsConnections.id, connectorsSyncCursors.connectionId)
      )
      .where(
        and(
          eq(connectorsSyncCursors.tenantId, tenantId),
          eq(connectorsSyncCursors.resource, 'calendar')
        )
      )
    const alice = calendars.find(c => c.subject === 'u-alice')?.cursor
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
