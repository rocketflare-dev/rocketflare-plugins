/**
 * Fact-table refresh + freshness (D19) against real Postgres: rows are built from seeded activity,
 * per-tenant DELETE+INSERT leaves other tenants alone, refresh is idempotent, the grain handles
 * NULL user ids, and freshness flags stale vs fresh.
 */

import { activityEvents } from '@rocketflare/kit-sdk/schema-symbols'
import {
  createTestTenantWithUser,
  createTestUser,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { tenantActivityDailyFacts } from '../../src/schema/facts'
import {
  checkFactTableFreshness,
  computeFreshness,
  factTableColumnNames,
  factTables,
  refreshAllFactTables,
  refreshFactTable,
} from '../../src/services/fact-tables'

const db = setupTestDatabase()
/** The host's units, whose cubes, templates and fact tables these are. */
const host = makeJobCtx({ db })
const TABLE = 'analytics_tenant_activity_daily_facts'
const DAY = 24 * 60 * 60 * 1000

async function factRows(tenantId: string) {
  return db
    .select()
    .from(tenantActivityDailyFacts)
    .where(eq(tenantActivityDailyFacts.tenantId, tenantId))
    .orderBy(tenantActivityDailyFacts.day, tenantActivityDailyFacts.userId)
}

describe('refreshFactTable', () => {
  it('builds one row per (day, user) from activity_events, NULL actor included', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const other = await createTestUser(db)
    const today = new Date(Date.UTC(2026, 0, 10, 12))
    const yesterday = new Date(today.getTime() - DAY)
    await db.insert(activityEvents).values([
      { tenantId: tenant.id, userId: user.id, type: 'a.one', createdAt: today },
      { tenantId: tenant.id, userId: user.id, type: 'a.two', createdAt: today },
      { tenantId: tenant.id, userId: user.id, type: 'a.two', createdAt: yesterday },
      { tenantId: tenant.id, userId: other.id, type: 'b.one', createdAt: today },
      { tenantId: tenant.id, userId: null, type: 'cron.ran', createdAt: today },
      { tenantId: tenant.id, userId: null, type: 'cron.ran', createdAt: today },
    ])

    const result = await refreshFactTable(host, TABLE, { tenantId: tenant.id })
    expect(result).toMatchObject({ table: TABLE, tenants: 1, rows: 4, errors: [] })

    const rows = await factRows(tenant.id)
    expect(rows).toHaveLength(4)
    const byKey = new Map(rows.map(r => [`${r.day.toISOString().slice(0, 10)}:${r.userId}`, r]))
    expect(byKey.get(`2026-01-10:${user.id}`)).toMatchObject({
      eventCount: 2,
      distinctEventTypes: 2,
    })
    expect(byKey.get(`2026-01-09:${user.id}`)).toMatchObject({ eventCount: 1 })
    expect(byKey.get(`2026-01-10:${other.id}`)).toMatchObject({ eventCount: 1 })
    expect(byKey.get('2026-01-10:null')).toMatchObject({ eventCount: 2, distinctEventTypes: 1 })
    for (const r of rows) {
      expect(r.firstEventAt.getTime()).toBeLessThanOrEqual(r.lastEventAt.getTime())
      expect(r.factRefreshedAt).toBeInstanceOf(Date)
    }
  })

  it('is idempotent and only replaces the refreshed tenant’s rows', async () => {
    const a = await createTestTenantWithUser(db, 'owner')
    const b = await createTestTenantWithUser(db, 'owner')
    await db.insert(activityEvents).values([
      { tenantId: a.tenant.id, userId: a.user.id, type: 'x' },
      { tenantId: b.tenant.id, userId: b.user.id, type: 'x' },
      { tenantId: b.tenant.id, userId: b.user.id, type: 'y' },
    ])
    await refreshFactTable(host, TABLE, { tenantId: a.tenant.id })
    await refreshFactTable(host, TABLE, { tenantId: b.tenant.id })
    const [bBefore] = await factRows(b.tenant.id)
    expect(bBefore?.eventCount).toBe(2)

    // More activity for A, then refresh A only: B's rows are byte-for-byte untouched.
    await db.insert(activityEvents).values({ tenantId: a.tenant.id, userId: a.user.id, type: 'z' })
    const second = await refreshFactTable(host, TABLE, { tenantId: a.tenant.id })
    expect(second.rows).toBe(1)
    const [aRow] = await factRows(a.tenant.id)
    expect(aRow?.eventCount).toBe(2)
    expect(await factRows(a.tenant.id)).toHaveLength(1)
    const [bAfter] = await factRows(b.tenant.id)
    expect(bAfter).toEqual(bBefore)
  })

  it('names the INSERT columns from the schema mirror, in declaration order', () => {
    const def = factTables(host).find(t => t.name === TABLE)
    if (!def) throw new Error('registry entry missing')
    expect(factTableColumnNames(def)).toEqual([
      'tenant_id',
      'day',
      'user_id',
      'event_count',
      'distinct_event_types',
      'first_event_at',
      'last_event_at',
      'fact_refreshed_at',
    ])
  })

  it('refreshAllFactTables walks every registry entry for the organisation it is given', async () => {
    // For one organisation, as the hourly task and the `analytics.refresh-facts` job call it. With
    // no `tenantId` it walks every organisation in the database — in the shared test database,
    // every tenant the whole suite has made, seconds of rebuilds that also race other files'
    // writes — so that walk (the demo seed's) is not what this test pays for.
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    await db.insert(activityEvents).values({ tenantId: tenant.id, userId: user.id, type: 'q' })
    const summary = await refreshAllFactTables(host, { tenantId: tenant.id })
    expect(summary.results.map(r => r.table)).toEqual(factTables(host).map(t => t.name))
    expect(summary.results.map(r => r.tenants)).toEqual(factTables(host).map(() => 1))
    expect(summary.failed).toBe(0)
    const rows = await db
      .select()
      .from(tenantActivityDailyFacts)
      .where(
        and(
          eq(tenantActivityDailyFacts.tenantId, tenant.id),
          eq(tenantActivityDailyFacts.userId, user.id)
        )
      )
    expect(rows).toHaveLength(1)
  })

  it('rejects an unknown table name', async () => {
    await expect(refreshFactTable(host, 'nope_facts')).rejects.toThrow(/Unknown fact table/)
  })
})

describe('freshness', () => {
  const def = { name: TABLE, refreshIntervalMinutes: 60 }
  const t0 = new Date('2026-03-01T12:00:00Z')
  const minutes = (n: number) => new Date(t0.getTime() + n * 60_000)

  it('fresh when the fact table is newer than the newest source row', () => {
    expect(computeFreshness(def, minutes(-5), minutes(-30), t0)).toEqual({
      table: TABLE,
      refreshedAt: minutes(-5),
      lagSeconds: 0,
      stale: false,
    })
  })

  it('fresh when new source rows have waited less than 2× the interval', () => {
    const s = computeFreshness(def, minutes(-90), minutes(-10), t0)
    expect(s.lagSeconds).toBe(80 * 60)
    expect(s.stale).toBe(false)
  })

  it('stale once the newest source row has waited more than 2× the interval', () => {
    const s = computeFreshness(def, minutes(-200), minutes(-10), t0)
    expect(s.lagSeconds).toBe(190 * 60)
    expect(s.stale).toBe(true)
  })

  it('never built: measured from the newest source row to now; empty source is fresh', () => {
    expect(computeFreshness(def, null, minutes(-30), t0)).toMatchObject({
      refreshedAt: null,
      lagSeconds: 30 * 60,
      stale: false,
    })
    expect(computeFreshness(def, null, minutes(-300), t0).stale).toBe(true)
    expect(computeFreshness(def, null, null, t0)).toMatchObject({ lagSeconds: 0, stale: false })
  })

  it('checkFactTableFreshness reports every registry entry from the live tables', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    await db.insert(activityEvents).values({ tenantId: tenant.id, userId: user.id, type: 'f' })
    await refreshFactTable(host, TABLE, { tenantId: tenant.id })
    const statuses = await checkFactTableFreshness(host, tenant.id)
    expect(statuses.map(s => s.table)).toEqual(factTables(host).map(t => t.name))
    const s = statuses[0]
    expect(s?.refreshedAt).toBeInstanceOf(Date)
    expect(typeof s?.lagSeconds).toBe('number')
    expect(typeof s?.stale).toBe('boolean')
  })

  it("checkFactTableFreshness sees only the caller's tenant", async () => {
    const a = await createTestTenantWithUser(db, 'owner')
    const b = await createTestTenantWithUser(db, 'owner')
    await db.insert(activityEvents).values({
      tenantId: a.tenant.id,
      userId: a.user.id,
      type: 'a',
      createdAt: new Date(Date.now() - DAY),
    })
    await refreshFactTable(host, TABLE, { tenantId: a.tenant.id })
    const [aRow] = await factRows(a.tenant.id)
    // B's newest source row is later than A's build, and B is rebuilt after A.
    await db.insert(activityEvents).values({
      tenantId: b.tenant.id,
      userId: b.user.id,
      type: 'b',
      createdAt: new Date(Date.now() + 60 * 60 * 1000),
    })
    await refreshFactTable(host, TABLE, { tenantId: b.tenant.id })

    const [status] = await checkFactTableFreshness(host, a.tenant.id)
    expect(status?.refreshedAt?.getTime()).toBe(aRow?.factRefreshedAt.getTime())
    expect(status).toMatchObject({ lagSeconds: 0, stale: false })
  })
})
