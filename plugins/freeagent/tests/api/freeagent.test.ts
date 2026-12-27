/**
 * The plugin's ENGINE end to end on real Postgres, over the kit's own client with a FAKE FreeAgent
 * behind it: a refresh and a refused one, an incremental sync (upserts, cursors, pagination, deletions
 * reconciled), another company, explain + attach updating the mirror, and the cron fan-out. The tools
 * and who may use them are `./tools.test.ts`; connecting and removing, `./connecting.test.ts`; the
 * plugin's routes, the scaffold's `./routes/`.
 */
import { readFileSync } from 'node:fs'
import {
  createExecutionContext,
  runCron,
  SCHEDULED_TASKS,
  setupTestDatabase,
  stubs,
  type TestEnv,
  waitOnExecutionContext,
} from '@rocketflare/kit-testkit/integration'
import { makeCronCtx, makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq, sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  freeagentBankTransactions,
  freeagentBills,
  freeagentBooks,
  freeagentCategories,
  freeagentContacts,
  freeagentExplanations,
  freeagentInvoices,
  freeagentSyncState,
} from '../../src/schema'
import * as publicApi from '../../src/server'
import { freeagentClientFor } from '../../src/services/connection'
import { enqueueSyncs, FREEAGENT_CRON } from '../../src/services/scheduled'
import { syncTenant } from '../../src/services/sync'
import {
  attachToExplanation,
  explainTransaction,
  listUnexplainedTransactions,
} from '../../src/services/writes'
import {
  ACCOUNT,
  API,
  booksRoutes,
  CATEGORY,
  company,
  connect,
  EXP1,
  freeagentAnswers,
  freeagentEnv,
  reply,
  TX1,
  TX2,
  tenantWithOwner,
  tokenReply,
} from './freeagent-fixtures'

const db = setupTestDatabase()

afterEach(() => void vi.unstubAllGlobals())

const booksOf = async (tenantId: string) =>
  (await db.select().from(freeagentBooks).where(eq(freeagentBooks.tenantId, tenantId)))[0]

/**
 * One tick of the cron through the host's dispatcher, for this plugin's task and the organisations
 * named only. A real tick also runs every other plugin's task on the same expression, and the
 * kit's per-organisation loop walks every organisation in the database — in the shared test
 * database, every tenant the whole suite has made, which took seconds. So the dispatcher is handed
 * this plugin's task alone, read from the host's merged registry (so the expression and the
 * registration still meet), and the task sees every organisation outside `tenantIds` as off, which
 * the loop skips without a query. Where the host turned freeagent off stays off.
 *
 * "Outside `tenantIds`" is answered, never listed: the loop reads the organisations itself, so one
 * that another test file made and connected after a list was read would have been synced too.
 */
class AllBut extends Set<string> {
  constructor(
    private readonly named: readonly string[],
    private readonly off: ReadonlySet<string> = new Set()
  ) {
    super()
  }
  override has(id: string) {
    return this.off.has(id) || !this.named.includes(id)
  }
}

async function tick(env: TestEnv, tenantIds: readonly string[]) {
  const tasks = (SCHEDULED_TASKS[FREEAGENT_CRON] ?? []).filter(task =>
    task.name.startsWith('freeagent.')
  )
  const spies = tasks.map(task => {
    const run = task.run
    return vi
      .spyOn(task, 'run')
      .mockImplementation(ctx => run({ ...ctx, tenantsOff: new AllBut(tenantIds, ctx.tenantsOff) }))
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

describe('the connection’s token', () => {
  it('is refreshed once for calls made together, and FreeAgent’s next refresh token is kept', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    await connect(tenantId, userId, 0) // expired
    let refreshes = 0
    const vendor = freeagentAnswers({
      'POST /v2/token_endpoint': () => tokenReply(++refreshes),
      'GET /v2/company': ({ headers }) =>
        reply({ ...company, seenToken: headers.get('Authorization') }),
    })
    const ctx = makeJobCtx({ db, env: freeagentEnv() })
    const client = await freeagentClientFor(ctx, tenantId)
    const answers = await Promise.all(
      [1, 2, 3].map(() => client.get<{ seenToken: string }>('/v2/company'))
    )
    expect(refreshes).toBe(1)
    expect(answers.map(a => a.seenToken)).toEqual(Array(3).fill('Bearer access-1'))
    const sent = new URLSearchParams(
      vendor.calls.find(c => c.url.pathname === '/v2/token_endpoint')?.body ?? ''
    )
    expect(sent.get('grant_type')).toBe('refresh_token')
    expect(sent.get('refresh_token')).toBe('refresh-0')
  })

  it('that FreeAgent refuses stops the sync, and says to reconnect', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    await connect(tenantId, userId, 0)
    freeagentAnswers({
      'POST /v2/token_endpoint': () => reply({ error: 'invalid_grant' }, { status: 400 }),
    })
    const env = freeagentEnv()
    const ctx = makeJobCtx({ db, env })
    expect((await syncTenant(ctx, tenantId, { listeners: [] })).status).toBe('needs_reconnect')
    expect(await booksOf(tenantId)).toMatchObject({ syncClaimedUntil: null, lastError: null })
    await expect(freeagentClientFor(ctx, tenantId)).rejects.toMatchObject({
      code: 'needs_reconnect',
    })
    expect(await enqueueSyncs({ ...makeCronCtx({ db, env }), tenantId })).toBe(0)
  })

  it('goes with a `fetch` a caller’s own test hands in, and nowhere but FreeAgent', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    await connect(tenantId, userId)
    const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => reply(company))
    const ctx = makeJobCtx({ db, env: freeagentEnv() })
    const client = await freeagentClientFor(ctx, tenantId, { fetch })
    await client.get('/v2/company')
    const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers)
    expect(headers.get('Authorization')).toBe('Bearer access-0')
    await expect(client.get('https://evil.example/v2/company')).rejects.toMatchObject({
      code: 'bad_response',
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

// ---- Sync -----------------------------------------------------------------------------------------

describe('sync', () => {
  it('mirrors the books, pages, writes cursors, then syncs incrementally and reconciles deletions', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    const env = freeagentEnv()
    await connect(tenantId, userId)
    const state = { pass: 1 }
    const vendor = freeagentAnswers(booksRoutes(state))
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
    const firstTxCall = vendor.calls.find(c => c.url.pathname === '/v2/bank_transactions')
    expect(firstTxCall?.url.searchParams.get('bank_account')).toBe(ACCOUNT)
    expect(firstTxCall?.url.searchParams.get('from_date')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(firstTxCall?.url.searchParams.get('updated_since')).toBeNull()
    for (const call of vendor.calls) expect(call.headers.get('X-Api-Version')).toBe('2026-09-01')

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
    expect(await booksOf(tenantId)).toMatchObject({
      lastSyncAt: expect.any(Date),
      syncClaimedUntil: null,
      companyName: 'GuideMode Ltd',
      companyId: '12345',
      environment: 'sandbox',
    })

    // Second pass: incremental, and the explanation deleted upstream is removed here.
    state.pass = 2
    vendor.reset()
    expect((await syncTenant(ctx, tenantId, { listeners: [] })).status).toBe('synced')
    const secondTxCall = vendor.calls.find(c => c.url.pathname === '/v2/bank_transactions')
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

  it('skips an organisation another sync has claimed, and records a failure for the retry', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    const { id: connectionId } = await connect(tenantId, userId)
    await db.insert(freeagentBooks).values({
      tenantId,
      connectionId,
      syncClaimedUntil: new Date(Date.now() + 60_000),
    })
    const vendor = freeagentAnswers({
      'GET /v2/company': () => reply({}, { status: 429, headers: { 'Retry-After': '3600' } }),
    })
    const ctx = makeJobCtx({ db, env: freeagentEnv() })
    expect(await syncTenant(ctx, tenantId, { listeners: [] })).toEqual({
      status: 'skipped',
      reason: 'claimed',
    })
    expect(vendor.calls).toHaveLength(0)

    await db
      .update(freeagentBooks)
      .set({ syncClaimedUntil: null })
      .where(eq(freeagentBooks.tenantId, tenantId))
    await expect(syncTenant(ctx, tenantId, { listeners: [] })).rejects.toMatchObject({
      code: 'rate_limited',
      retryAfterSeconds: 3600,
    })
    expect(await booksOf(tenantId)).toMatchObject({
      syncClaimedUntil: null,
      lastError: 'FreeAgent is rate limiting us',
    })
  })

  it('never mixes two companies: another login’s books replace the first one’s', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    await connect(tenantId, userId)
    const ctx = makeJobCtx({ db, env: freeagentEnv() })
    freeagentAnswers(booksRoutes({ pass: 1 }))
    await syncTenant(ctx, tenantId, { listeners: [] })

    const OTHER = `${API}/v2/contacts/99`
    const vendor = freeagentAnswers({
      ...booksRoutes({ pass: 2 }),
      'GET /v2/company': () =>
        reply({ company: { id: 67890, name: 'Other Ltd', currency: 'EUR' } }),
      'GET /v2/contacts': () => reply({ contacts: [{ url: OTHER, organisation_name: 'New' }] }),
    })
    await syncTenant(ctx, tenantId, { listeners: [] })
    const contacts = await db
      .select()
      .from(freeagentContacts)
      .where(eq(freeagentContacts.tenantId, tenantId))
    expect(contacts.map(c => c.url)).toEqual([OTHER])
    // Read from the start, not from the first company's cursor.
    const asked = vendor.calls.find(c => c.url.pathname === '/v2/contacts')
    expect(asked?.url.searchParams.get('updated_since')).toBeNull()
    expect(await booksOf(tenantId)).toMatchObject({ companyId: '67890', companyName: 'Other Ltd' })
  })

  it('the cron queues a sync for a connected organisation, through the host dispatcher', async () => {
    const { tenantId, userId } = await tenantWithOwner()
    const env = freeagentEnv()
    await connect(tenantId, userId)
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
    await connect(tenantId, userId)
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
    await connect(tenantId, userId)
    const state = { pass: 1 }
    freeagentAnswers(booksRoutes(state))
    const ctx = makeJobCtx({ db, env })
    await syncTenant(ctx, tenantId, { listeners: [] })
    expect((await listUnexplainedTransactions(ctx, tenantId)).map(t => t.url)).toEqual([TX1])

    const NEW_EXP = `${API}/v2/bank_transaction_explanations/777`
    let attachments: Array<{ url: string }> = []
    freeagentAnswers({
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

    const explanation = await explainTransaction(ctx, tenantId, {
      bankTransactionUrl: TX1,
      categoryUrl: CATEGORY,
      grossValue: '-42.50',
      datedOn: '2026-10-01',
      description: 'Train to London',
      salesTaxRate: '0',
    })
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
    const result = await attachToExplanation(ctx, tenantId, NEW_EXP, {
      bytes,
      filename: 'receipt.pdf',
      contentType: 'application/pdf',
      description: 'Trainline receipt',
    })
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
      attachToExplanation(ctx, tenantId, NEW_EXP, {
        bytes,
        filename: 'x.docx',
        contentType: 'application/msword',
      })
    ).rejects.toMatchObject({ code: 'validation' })
    await expect(
      attachToExplanation(ctx, tenantId, NEW_EXP, {
        bytes: new Uint8Array(5 * 1024 * 1024 + 1),
        filename: 'big.png',
        contentType: 'image/png',
      })
    ).rejects.toMatchObject({ code: 'validation' })
    await expect(
      explainTransaction(ctx, tenantId, {
        bankTransactionUrl: 'https://evil.example/v2/bank_transactions/1',
        categoryUrl: CATEGORY,
        grossValue: '-1',
        datedOn: '2026-10-01',
        description: 'x',
      })
    ).rejects.toMatchObject({ code: 'validation' })
    await expect(
      explainTransaction(ctx, tenantId, {
        bankTransactionUrl: TX1,
        categoryUrl: CATEGORY,
        grossValue: 'twelve',
        datedOn: '2026-10-01',
        description: 'x',
      })
    ).rejects.toMatchObject({ code: 'validation' })
  })
})
