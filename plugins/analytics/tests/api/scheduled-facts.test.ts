/**
 * The `"15 * * * *"` cron (D19, D31): this plugin's task, and the expression it is registered under.
 *
 * The cron EXPRESSION is the host's — it lives in `[triggers].crons` in both wrangler tomls, which
 * a plugin may not edit — and the TASK is this plugin's, contributed through
 * `ServerPlugin.scheduledTasks`. What has to be true is that the two met: a task registered under
 * an expression no toml declares never runs, and nothing else would notice.
 *
 * **Both halves are provable now.** `@testkit/integration` publishes the host's dispatcher (kit
 * 0.7.0), so this file asserts the whole handshake rather than the plugin's side of it:
 *
 *   1. the expression this plugin REGISTERS the task under is the one its `plugin.json` declares —
 *      which is the file `pnpm provision cloudflare <env>` copies into both tomls;
 *   2. dispatching THAT expression through the host runs this plugin's task, which is the half no
 *      amount of checking the plugin's own registry could ever see;
 *   3. the task itself rebuilds the fact table.
 *
 * Note that (2) asserts `status: 'ok'` rather than that nothing threw. The dispatcher try/catches
 * each task on its own — so one plugin's failure cannot stop the kit's nightly prune — and a task
 * that threw comes back as `'failed'` rather than as a rejected promise.
 */
import { readFileSync } from 'node:fs'
import { activityEvents } from '@rocketflare/kit-sdk/schema-symbols'
import {
  createExecutionContext,
  createTestEnv,
  createTestTenantWithUser,
  runCron,
  SCHEDULED_TASKS,
  setupTestDatabase,
  waitOnExecutionContext,
} from '@rocketflare/kit-testkit/integration'
import { makeCronCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { tenantActivityDailyFacts } from '../../src/schema/facts'
import { analyticsEngine as analyticsServer } from '../../src/server'
import { refreshFactTables } from '../../src/services/scheduled'
import { refreshFactTablesTask } from '../../src/tasks'

const db = setupTestDatabase()

const manifest = JSON.parse(
  readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8')
) as { crons: string[] }

describe('scheduled: fact-table refresh', () => {
  it('registers its task under exactly the cron expressions its manifest declares', () => {
    // The manifest is what reaches `[triggers].crons` in both tomls; the registry is what the
    // host's dispatcher looks the task up in. A drift between them is a task nothing ever runs.
    expect(Object.keys(analyticsServer.scheduledTasks)).toEqual(manifest.crons)
    expect(analyticsServer.scheduledTasks['15 * * * *']?.map(t => t.name)).toEqual([
      'analytics.refreshFactTables',
    ])
  })

  it('is actually dispatched by the host when that expression fires, and rebuilds', async () => {
    // Through the host's dispatcher, for this plugin's task and this test's organisation only. A
    // real tick runs every task registered under the expression, and the kit's per-organisation
    // loop walks every organisation in the database — in the shared test database, every tenant
    // the whole suite has made, seconds of rebuilds. So the registry handed over holds this task
    // alone, read from the host's merged one (the expression and the registration still meet), and
    // every other organisation is passed to it as off, which the loop skips without a query. "Every
    // other" is decided per id as the loop reaches it, never from a list read earlier: a list misses
    // the organisations other files create meanwhile, and rebuilding theirs races their own
    // assertions (`fact-table-refresh.test.ts` compares one organisation's rows before and after).
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    await db.insert(activityEvents).values({ tenantId: tenant.id, userId: user.id, type: 'cron.x' })
    const cron = manifest.crons[0] ?? ''
    const tasks = (SCHEDULED_TASKS[cron] ?? []).filter(task => task.name.startsWith('analytics.'))
    const others = new (class extends Set<string> {
      override has(id: string) {
        return id !== tenant.id
      }
    })()
    const run = refreshFactTablesTask.run
    const spy = vi
      .spyOn(refreshFactTablesTask, 'run')
      .mockImplementation(ctx => run({ ...ctx, tenantsOff: others }))
    try {
      const ctx = createExecutionContext()
      const reports = await runCron(cron, createTestEnv(), ctx, { [cron]: tasks })
      await waitOnExecutionContext(ctx)
      expect(reports).toEqual([
        expect.objectContaining({ task: 'analytics.refreshFactTables', status: 'ok' }),
      ])
      expect(spy).toHaveBeenCalledOnce()
    } finally {
      spy.mockRestore()
    }
    const rows = await db
      .select()
      .from(tenantActivityDailyFacts)
      .where(eq(tenantActivityDailyFacts.tenantId, tenant.id))
    expect(rows.map(r => r.eventCount)).toEqual([1])
  })

  it('rebuilds the fact table for seeded activity when the task runs', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    await db.insert(activityEvents).values([
      { tenantId: tenant.id, userId: user.id, type: 'cron.a' },
      { tenantId: tenant.id, userId: user.id, type: 'cron.b' },
    ])

    await refreshFactTables({ ...makeCronCtx({ db }), tenantId: tenant.id })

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
    expect(rows[0]?.eventCount).toBe(2)
    expect(rows[0]?.distinctEventTypes).toBe(2)
  })

  it('runs once per organisation, so the kit never runs it where analytics is turned off', () => {
    // `perTenantTask` (kit 0.48.0): the host's dispatcher calls it per organisation and leaves out
    // every one where an admin turned the plugin off. The kit's own suite proves the skipping.
    expect(refreshFactTablesTask.perTenant).toBe(true)
  })
})
