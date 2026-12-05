/**
 * The plugin's ENGINE end to end on real Postgres, with a FAKE FreeAgent behind an injected fetch:
 * token refresh and `invalid_grant` → needs reconnect, an incremental sync (upserts, cursors,
 * pagination, deletions reconciled), explain + attach updating the mirror, tools hidden until
 * connected, and the cron fan-out. Nothing here calls the plugin's own routes: those tests (the
 * OAuth callback, "sync now", tenant isolation through the mounts) are `./routes/freeagent.test.ts`.
 *
 * Nothing here reaches FreeAgent: services take `deps`.
 */
import { readFileSync } from 'node:fs'
import { tenants } from '@rocketflare/kit-sdk/schema-symbols'
import { openSecret } from '@rocketflare/kit-sdk/secrets'
import {
  createExecutionContext,
  runCron,
  SCHEDULED_TASKS,
  setupTestDatabase,
  stubs,
  type TestEnv,
  waitOnExecutionContext,
} from '@rocketflare/kit-testkit/integration'
import { makeCronCtx, makeJobCtx, makeToolCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq, sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FREEAGENT_SUBJECT } from '../../src/contracts/index'
import {
  freeagentBankTransactions,
  freeagentBills,
  freeagentCategories,
  freeagentConnections,
  freeagentContacts,
  freeagentExplanations,
  freeagentInvoices,
  freeagentSyncState,
} from '../../src/schema'
import * as publicApi from '../../src/server'
import { freeagentClientFor } from '../../src/services/connection'
import { freeagentHttp } from '../../src/services/env'
import { enqueueSyncs, FREEAGENT_CRON } from '../../src/services/scheduled'
import { syncTenant } from '../../src/services/sync'
import {
  attachToExplanation,
  explainTransaction,
  listUnexplainedTransactions,
} from '../../src/services/writes'
import { FREEAGENT_TOOL_NAMES, freeagentAgentTools } from '../../src/tools/freeagent-tools'
import {
  ACCOUNT,
  API,
  booksRoutes,
  CATEGORY,
  company,
  connect,
  EXP1,
  fakeFreeAgent,
  freeagentEnv,
  reply,
  TX1,
  TX2,
  tenantWithOwner,
  tokenReply,
} from './freeagent-fixtures'

const db = setupTestDatabase()

afterEach(() => {
  freeagentHttp.fetch = (input, init) => fetch(input, init)
})

/**
 * One tick of the cron through the host's dispatcher, for this plugin's task and the organisations
 * named only. A real tick also runs every other plugin's task on the same expression, and the
 * kit's per-organisation loop walks every organisation in the database — in the shared test
 * database, every tenant the whole suite has made, which took seconds. So the dispatcher is handed
 * this plugin's task alone, read from the host's merged registry (so the expression and the
 * registration still meet), and the task sees every organisation outside `tenantIds` as off, which
 * the loop skips without a query. Where the host turned freeagent off stays off.
 */
async function tick(env: TestEnv, tenantIds: readonly string[]) {
  const tasks = (SCHEDULED_TASKS[FREEAGENT_CRON] ?? []).filter(task =>
    task.name.startsWith('freeagent.')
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
    const reports = await runCron(FREEAGENT_CRON, env, execution, {
      [FREEAGENT_CRON]: tasks,
    })
    await waitOnExecutionContext(execution)
    return reports
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
}

// ---- Tokens ---------------------------------------------------------------------------------------

describe('token refresh', () => {
  it('refreshes once near expiry (single-flight), rotating the stored refresh token', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    const env = freeagentEnv()
    await connect(tenantId, userId, env, 60_000) // one minute left: inside the two-minute margin
    let refreshes = 0
    const fake = fakeFreeAgent({
      'POST /v2/token_endpoint': () => tokenReply(++refreshes),
      'GET /v2/company': ({ headers }) =>
        reply({ ...company, seenToken: headers.get('Authorization') }),
    })
    const ctx = makeJobCtx({ db, env })
    const client = await freeagentClientFor(ctx, tenantId, fake.deps)
    const answers = await Promise.all([
      client.get<{ seenToken: string }>('/v2/company'),
      client.get<{ seenToken: string }>('/v2/company'),
      client.get<{ seenToken: string }>('/v2/company'),
    ])
    expect(refreshes).toBe(1)
    expect(answers.map(a => a.seenToken)).toEqual([
      'Bearer access-1',
      'Bearer access-1',
      'Bearer access-1',
    ])
    const form = new URLSearchParams(
      fake.calls.find(c => c.url.pathname === '/v2/token_endpoint')?.body ?? ''
    )
    expect(form.get('grant_type')).toBe('refresh_token')
    expect(form.get('refresh_token')).toBe('refresh-0')
    const [row] = await db
      .select()
      .from(freeagentConnections)
      .where(eq(freeagentConnections.tenantId, tenantId))
    expect(await openSecret(ctx.config, row?.refreshTokenEnc ?? '')).toBe('refresh-1')
  })

  it('marks the connection needs_reconnect on invalid_grant, and the sync stops there', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    const env = freeagentEnv()
    await connect(tenantId, userId, env, 0) // expired
    const fake = fakeFreeAgent({
      'POST /v2/token_endpoint': () =>
        reply({ error: 'invalid_grant', error_description: 'revoked' }, { status: 400 }),
    })
    const ctx = makeJobCtx({ db, env })
    const outcome = await syncTenant(ctx, tenantId, { deps: fake.deps, listeners: [] })
    expect(outcome.status).toBe('needs_reconnect')
    const [row] = await db
      .select()
      .from(freeagentConnections)
      .where(eq(freeagentConnections.tenantId, tenantId))
    expect(row).toMatchObject({
      status: 'needs_reconnect',
      accessTokenEnc: null,
      syncClaimedUntil: null,
    })
    expect(row?.lastError).toMatch(/reconnect/i)
    await expect(freeagentClientFor(ctx, tenantId, fake.deps)).rejects.toMatchObject({
      code: 'needs_reconnect',
    })
    // The cron no longer queues it, and no tools are offered.
    expect(await freeagentAgentTools(makeToolCtx({ db, env, tenantId }), fake.deps)).toEqual([])
  })
})

// ---- Sync -----------------------------------------------------------------------------------------

describe('sync', () => {
  it('mirrors the books, pages, writes cursors, then syncs incrementally and reconciles deletions', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    const env = freeagentEnv()
    await connect(tenantId, userId, env)
    const state = { pass: 1 }
    const fake = fakeFreeAgent(booksRoutes(state))
    const ctx = makeJobCtx({ db, env })
    const heard: string[] = []
    const listener = {
      id: 'test',
      onSync: async (s: { tenantId: string }) => void heard.push(s.tenantId),
    }
    const broken = {
      id: 'broken',
      onSync: async () => {
        throw new Error('boom')
      },
    }

    const first = await syncTenant(ctx, tenantId, {
      deps: fake.deps,
      listeners: [broken, listener],
    })
    expect(first.status).toBe('synced')
    expect(heard).toEqual([tenantId]) // a throwing listener did not stop the next

    const txs = await db
      .select()
      .from(freeagentBankTransactions)
      .where(eq(freeagentBankTransactions.tenantId, tenantId))
    expect(txs.map(t => [t.url, t.amount, t.isUnexplained]).sort()).toEqual([
      [TX1, '-42.50', true],
      [TX2, '1200.00', false],
    ])
    const [exp] = await db
      .select()
      .from(freeagentExplanations)
      .where(eq(freeagentExplanations.tenantId, tenantId))
    expect(exp).toMatchObject({
      url: EXP1,
      bankTransactionUrl: TX2,
      categoryUrl: `${API}/v2/categories/001`,
      grossValue: '1200.00',
      salesTaxRate: '20.0000',
    })
    const contacts = await db
      .select()
      .from(freeagentContacts)
      .where(eq(freeagentContacts.tenantId, tenantId))
    expect(contacts.map(c => c.displayName).sort()).toEqual(['Acme Ltd', 'Rail Co']) // both pages
    expect(
      await db.select().from(freeagentCategories).where(eq(freeagentCategories.tenantId, tenantId))
    ).toHaveLength(2)
    expect(
      await db.select().from(freeagentBills).where(eq(freeagentBills.tenantId, tenantId))
    ).toHaveLength(1)
    expect(
      await db.select().from(freeagentInvoices).where(eq(freeagentInvoices.tenantId, tenantId))
    ).toHaveLength(1)

    // The first pass of transactions is bounded (from_date) and not incremental.
    const firstTxCall = fake.calls.find(c => c.url.pathname === '/v2/bank_transactions')
    expect(firstTxCall?.url.searchParams.get('bank_account')).toBe(ACCOUNT)
    expect(firstTxCall?.url.searchParams.get('from_date')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(firstTxCall?.url.searchParams.get('updated_since')).toBeNull()
    for (const call of fake.calls) expect(call.headers.get('X-Api-Version')).toBe('2026-09-01')

    const cursors = await db
      .select()
      .from(freeagentSyncState)
      .where(eq(freeagentSyncState.tenantId, tenantId))
    expect(cursors.map(c => c.resource).sort()).toEqual(
      [
        'bills',
        'contacts',
        'invoices',
        `bank_transaction_explanations:${ACCOUNT}`,
        `bank_transactions:${ACCOUNT}`,
      ].sort()
    )
    const [conn] = await db
      .select()
      .from(freeagentConnections)
      .where(eq(freeagentConnections.tenantId, tenantId))
    expect(conn?.lastSyncAt).toBeInstanceOf(Date)
    expect(conn?.syncClaimedUntil).toBeNull()

    // Second pass: incremental, and the explanation deleted upstream is removed here.
    state.pass = 2
    fake.calls.length = 0
    expect((await syncTenant(ctx, tenantId, { deps: fake.deps, listeners: [] })).status).toBe(
      'synced'
    )
    const secondTxCall = fake.calls.find(c => c.url.pathname === '/v2/bank_transactions')
    expect(secondTxCall?.url.searchParams.get('updated_since')).toBeTruthy()
    expect(secondTxCall?.url.searchParams.get('from_date')).toBeNull()
    const [tx2] = await db
      .select()
      .from(freeagentBankTransactions)
      .where(
        and(
          eq(freeagentBankTransactions.tenantId, tenantId),
          eq(freeagentBankTransactions.url, TX2)
        )
      )
    expect(tx2).toMatchObject({ isUnexplained: true, unexplainedAmount: '1200.00' })
    expect(
      await db
        .select()
        .from(freeagentExplanations)
        .where(eq(freeagentExplanations.tenantId, tenantId))
    ).toEqual([])
    expect(txs).toHaveLength(2)
    expect(
      await db
        .select()
        .from(freeagentBankTransactions)
        .where(eq(freeagentBankTransactions.tenantId, tenantId))
    ).toHaveLength(2)
  })

  it('skips a tenant another sync has claimed, and records a failure for the retry', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    const env = freeagentEnv()
    await connect(tenantId, userId, env)
    await db
      .update(freeagentConnections)
      .set({ syncClaimedUntil: new Date(Date.now() + 60_000) })
      .where(eq(freeagentConnections.tenantId, tenantId))
    const fake = fakeFreeAgent(booksRoutes({ pass: 1 }))
    const ctx = makeJobCtx({ db, env })
    expect(await syncTenant(ctx, tenantId, { deps: fake.deps, listeners: [] })).toEqual({
      status: 'skipped',
      reason: 'claimed',
    })
    expect(fake.calls).toHaveLength(0)

    await db
      .update(freeagentConnections)
      .set({ syncClaimedUntil: null })
      .where(eq(freeagentConnections.tenantId, tenantId))
    const limited = fakeFreeAgent({
      'GET /v2/company': () => reply({}, { status: 429, headers: { 'Retry-After': '3600' } }),
    })
    await expect(
      syncTenant(ctx, tenantId, { deps: limited.deps, listeners: [] })
    ).rejects.toMatchObject({ code: 'rate_limited' })
    const [row] = await db
      .select()
      .from(freeagentConnections)
      .where(eq(freeagentConnections.tenantId, tenantId))
    expect(row).toMatchObject({
      syncClaimedUntil: null,
      lastError: 'FreeAgent rate limit reached; try again later',
    })
  })

  it('the cron queues a sync for a connected organisation, through the host dispatcher', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    const env = freeagentEnv()
    await connect(tenantId, userId, env)
    const queued = await enqueueSyncs({ ...makeCronCtx({ db, env }), tenantId })
    expect(queued).toBe(1)
    const payloads = stubs(env).queue.messages.map(
      m => m.body as { type: string; payload: { tenantId: string } }
    )
    expect(
      payloads.filter(p => p.type === 'freeagent.sync').map(p => p.payload.tenantId)
    ).toContain(tenantId)

    // The manifest's cron (what reaches both tomls) is the expression the task is registered
    // under, and the host's dispatcher really runs it.
    const manifest = JSON.parse(
      readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8')
    ) as { crons: string[] }
    expect(manifest.crons).toEqual([FREEAGENT_CRON])
    // Hourly at most: a sub-hourly tick reads Postgres often enough that Neon never suspends.
    expect(FREEAGENT_CRON).toMatch(/^\d{1,2} \* \* \* \*$/)
    const ticked = freeagentEnv()
    const report = await tick(ticked, [tenantId])
    expect(
      stubs(ticked)
        .queue.messages.map(m => m.body as { type: string; payload: { tenantId: string } })
        .filter(p => p.type === 'freeagent.sync')
        .map(p => p.payload.tenantId)
    ).toEqual([tenantId])
    expect(report).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ task: 'freeagent.enqueueSyncs', status: 'ok' }),
      ])
    )
  })

  it('an organisation that turned freeagent off gets no sync, and its service API refuses', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    const env = freeagentEnv()
    await connect(tenantId, userId, env)
    await db.execute(
      sql`insert into domain_settings (tenant_id, domain, enabled) values (${tenantId}, 'freeagent', false)`
    )
    const report = await tick(env, [tenantId])
    expect(report).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ task: 'freeagent.enqueueSyncs', status: 'ok' }),
      ])
    )
    const queuedFor = stubs(env).queue.messages.map(
      m => (m.body as { payload: { tenantId: string } }).payload.tenantId
    )
    expect(queuedFor).not.toContain(tenantId)
    // What another plugin imports is behind the switch; this plugin's own services are not.
    const ctx = makeJobCtx({ db, env })
    await expect(publicApi.listUnexplainedTransactions(ctx, tenantId)).rejects.toMatchObject({
      statusCode: 404,
      code: 'domain_unavailable',
    })
    await expect(publicApi.freeagentClientFor(ctx, tenantId)).rejects.toMatchObject({
      code: 'domain_unavailable',
    })
    expect(await listUnexplainedTransactions(ctx, tenantId)).toEqual([])
  })
})

// ---- Writes ---------------------------------------------------------------------------------------

describe('explain and attach', () => {
  it('explains a transaction, attaches a receipt, and the mirror follows both', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    const env = freeagentEnv()
    await connect(tenantId, userId, env)
    const state = { pass: 1 }
    const books = fakeFreeAgent(booksRoutes(state))
    const ctx = makeJobCtx({ db, env })
    await syncTenant(ctx, tenantId, { deps: books.deps, listeners: [] })
    expect((await listUnexplainedTransactions(ctx, tenantId)).map(t => t.url)).toEqual([TX1])

    const NEW_EXP = `${API}/v2/bank_transaction_explanations/777`
    let attachments: Array<{ url: string }> = []
    const writes = fakeFreeAgent({
      'POST /v2/bank_transaction_explanations': ({ body }) => {
        const sent = JSON.parse(body ?? '{}').bank_transaction_explanation
        expect(sent).toEqual({
          bank_transaction: TX1,
          category: CATEGORY,
          gross_value: '-42.50',
          dated_on: '2026-10-01',
          description: 'Train to London',
          sales_tax_rate: '0',
        })
        return reply(
          {
            bank_transaction_explanation: {
              url: NEW_EXP,
              bank_transaction: TX1,
              bank_account: ACCOUNT,
              category: CATEGORY,
              gross_value: '-42.5',
              sales_tax_rate: '0.0',
              dated_on: '2026-10-01',
              description: 'Train to London',
              attachments: [],
            },
          },
          { status: 201 }
        )
      },
      'GET /v2/bank_transactions/101': () =>
        reply({
          bank_transaction: {
            url: TX1,
            bank_account: ACCOUNT,
            dated_on: '2026-10-01',
            amount: '-42.50',
            unexplained_amount: '0.0',
            bank_transaction_explanations: [{ url: NEW_EXP, gross_value: '-42.5' }],
          },
        }),
      'POST /v2/bank_transaction_explanations/777/attachments': ({ body }) => {
        const sent = JSON.parse(body ?? '{}')
        expect(sent.attachments).toHaveLength(1)
        expect(sent.attachments[0]).toMatchObject({
          file_name: 'receipt.pdf',
          content_type: 'application/x-pdf',
          description: 'Trainline receipt',
        })
        expect(atob(sent.attachments[0].data)).toBe('%PDF-1.4 receipt')
        attachments = [...attachments, { url: `${API}/v2/attachments/${attachments.length + 1}` }]
        return reply({ attachments }, { status: 201 })
      },
    })

    const explanation = await explainTransaction(
      ctx,
      tenantId,
      {
        bankTransactionUrl: TX1,
        categoryUrl: CATEGORY,
        grossValue: '-42.50',
        datedOn: '2026-10-01',
        description: 'Train to London',
        salesTaxRate: '0',
      },
      writes.deps
    )
    expect(explanation.url).toBe(NEW_EXP)
    const [tx1] = await db
      .select()
      .from(freeagentBankTransactions)
      .where(
        and(
          eq(freeagentBankTransactions.tenantId, tenantId),
          eq(freeagentBankTransactions.url, TX1)
        )
      )
    expect(tx1).toMatchObject({ isUnexplained: false, unexplainedAmount: '0.00' })
    expect(await listUnexplainedTransactions(ctx, tenantId)).toEqual([])

    const bytes = new TextEncoder().encode('%PDF-1.4 receipt')
    const result = await attachToExplanation(
      ctx,
      tenantId,
      NEW_EXP,
      {
        bytes,
        filename: 'receipt.pdf',
        contentType: 'application/pdf',
        description: 'Trainline receipt',
      },
      writes.deps
    )
    expect(result.attachmentCount).toBe(1)
    const [mirrored] = await db
      .select()
      .from(freeagentExplanations)
      .where(
        and(eq(freeagentExplanations.tenantId, tenantId), eq(freeagentExplanations.url, NEW_EXP))
      )
    expect(mirrored).toMatchObject({
      categoryUrl: CATEGORY,
      grossValue: '-42.50',
      attachmentCount: 1,
    })

    // Refused before any bytes leave: wrong type, too big, or a URL off the connection's host.
    await expect(
      attachToExplanation(
        ctx,
        tenantId,
        NEW_EXP,
        { bytes, filename: 'x.docx', contentType: 'application/msword' },
        writes.deps
      )
    ).rejects.toMatchObject({ code: 'validation' })
    await expect(
      attachToExplanation(
        ctx,
        tenantId,
        NEW_EXP,
        {
          bytes: new Uint8Array(5 * 1024 * 1024 + 1),
          filename: 'big.png',
          contentType: 'image/png',
        },
        writes.deps
      )
    ).rejects.toMatchObject({ code: 'validation' })
    await expect(
      explainTransaction(
        ctx,
        tenantId,
        {
          bankTransactionUrl: 'https://evil.example/v2/bank_transactions/1',
          categoryUrl: CATEGORY,
          grossValue: '-1',
          datedOn: '2026-10-01',
          description: 'x',
        },
        writes.deps
      )
    ).rejects.toMatchObject({ code: 'validation' })
    await expect(
      explainTransaction(
        ctx,
        tenantId,
        {
          bankTransactionUrl: TX1,
          categoryUrl: CATEGORY,
          grossValue: 'twelve',
          datedOn: '2026-10-01',
          description: 'x',
        },
        writes.deps
      )
    ).rejects.toMatchObject({ code: 'validation' })
  })
})

// ---- Tools ----------------------------------------------------------------------------------------

describe('agent tools', () => {
  it('offers nothing until connected; read tools to everyone, write tools to admins only', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    const env = freeagentEnv()
    expect(await freeagentAgentTools(makeToolCtx({ db, env, tenantId }))).toEqual([])
    await connect(tenantId, userId, env)
    // Configured AND connected: connected alone, on a deployment without the app, is not enough.
    expect(await freeagentAgentTools(makeToolCtx({ db, tenantId }))).toEqual([])

    const manages = (action: string, subject: string) =>
      action === 'manage' && subject === FREEAGENT_SUBJECT
    const admin = await freeagentAgentTools(
      makeToolCtx({ db, env, tenantId, bypass: true, can: manages as never })
    )
    expect(admin.map(t => t.name).sort()).toEqual(Object.values(FREEAGENT_TOOL_NAMES).sort())
    for (const t of admin) {
      const writes =
        t.name === FREEAGENT_TOOL_NAMES.explainTransaction ||
        t.name === FREEAGENT_TOOL_NAMES.createBill
      expect(Boolean(t.requiresApproval), t.name).toBe(writes)
    }
    const member = await freeagentAgentTools(
      makeToolCtx({ db, env, tenantId, bypass: false, userId })
    )
    expect(member.map(t => t.name)).not.toContain(FREEAGENT_TOOL_NAMES.explainTransaction)
    expect(member.map(t => t.name)).toContain(FREEAGENT_TOOL_NAMES.searchTransactions)

    // Admin-level row visibility on its own is not `manage FreeAgent`: a support reader holds read.
    const readOnly = await freeagentAgentTools(
      makeToolCtx({ db, env, tenantId, bypass: true, userId, can: () => false })
    )
    expect(readOnly.map(t => t.name)).not.toContain(FREEAGENT_TOOL_NAMES.explainTransaction)
    expect(readOnly.map(t => t.name)).not.toContain(FREEAGENT_TOOL_NAMES.createBill)
    expect(readOnly.map(t => t.name)).toContain(FREEAGENT_TOOL_NAMES.searchTransactions)

    await syncTenant(makeJobCtx({ db, env }), tenantId, {
      deps: fakeFreeAgent(booksRoutes({ pass: 1 })).deps,
      listeners: [],
    })
    const search = member.find(t => t.name === FREEAGENT_TOOL_NAMES.searchTransactions)
    const out = JSON.parse((await search?.handler?.({ unexplainedOnly: true })) ?? '{}')
    expect(out.transactions.map((t: { url: string }) => t.url)).toEqual([TX1])
    const invoices = member.find(t => t.name === FREEAGENT_TOOL_NAMES.listInvoices)
    const overdue = JSON.parse((await invoices?.handler?.({ overdueOnly: true })) ?? '{}')
    expect(overdue.invoices).toEqual([
      expect.objectContaining({ reference: 'INV-001', overdue: true, contact: 'Acme Ltd' }),
    ])
  })
})
