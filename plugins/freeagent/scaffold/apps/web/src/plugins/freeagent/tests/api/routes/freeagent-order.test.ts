/**
 * What `/api/freeagent` answers on every failure path: each status, error envelope
 * (`{ error, statusCode, code, details? }`), and the ORDER of the checks: the role, then the
 * connection, then its state, then the body. The response keys and the two lists' order, filters and
 * paging are pinned too.
 */

import { integrationConnections } from '@rocketflare/kit-sdk/schema-symbols'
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
  type TestEnv,
} from '@rocketflare/kit-testkit/integration'
import { connectAs } from '@rocketflare/kit-testkit/integrations'
import {
  freeagentBankAccounts,
  freeagentBankTransactions,
  freeagentContacts,
  freeagentInvoices,
} from '@rocketflare/plugin-freeagent/public'
import {
  API,
  FREEAGENT_TEST_VARS,
  freeagentIntegration,
  ORIGIN,
} from '@rocketflare/plugin-freeagent/testing'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'

const db = setupTestDatabase()

const freeagentEnv = (): TestEnv => createTestEnv({ ...FREEAGENT_TEST_VARS } as Partial<TestEnv>)

let tenantId: string
let ownerId: string
let owner: Record<string, string>
let member: Record<string, string>

async function person(role: 'owner' | 'member', tenant: string) {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenant, role)
  return {
    id: user.id,
    cookie: { ...sessionCookieHeader(await createTestSession(db, user.id, tenant)), ...ORIGIN },
  }
}

/** The organisation's connection, in the state the kit left it. */
async function connect() {
  const { connection } = await connectAs(
    db as never,
    { id: tenantId },
    { id: ownerId },
    freeagentIntegration,
    { refresh: 'refresh-0' },
    { owner: 'org', environment: 'sandbox' }
  )
  return (state: 'healthy' | 'needs_reconnect' | 'disconnected') =>
    db
      .update(integrationConnections)
      .set({ state })
      .where(
        and(
          eq(integrationConnections.tenantId, tenantId),
          eq(integrationConnections.id, connection.id)
        )
      )
}

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  const o = await person('owner', tenantId)
  ownerId = o.id
  owner = o.cookie
  const m = await person('member', tenantId)
  member = m.cookie
})

const forbidden = (action: string) => ({
  error: `You do not have permission to ${action} FreeAgent`,
  statusCode: 403,
  code: 'forbidden',
})

describe('GET /status', () => {
  it('answers a member the whole shape, with nothing connected', async () => {
    const res = await request('/api/freeagent/status', { headers: member }, { env: freeagentEnv() })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      environment: 'sandbox',
      connected: false,
      status: null,
      connectionEnvironment: null,
      companyName: null,
      companyCurrency: null,
      connectedAt: null,
      lastSyncAt: null,
      lastSyncStartedAt: null,
      lastError: null,
      lastErrorAt: null,
      counts: { bankAccounts: 0, transactions: 0, unexplained: 0, invoices: 0, bills: 0 },
    })
  })
})

describe('POST /sync', () => {
  const sync = (cookie: Record<string, string>, body?: string, env = freeagentEnv()) =>
    request(
      '/api/freeagent/sync',
      {
        method: 'POST',
        headers: { ...cookie, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body }),
      },
      { env }
    )

  it('checks the role, then the connection, then its state, then the body', async () => {
    const denied = await sync(member, '{"full":"yes"}')
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('manage'))

    const notConnected = {
      error: 'FreeAgent is not connected',
      statusCode: 404,
      code: 'freeagent_not_connected',
    }
    const missing = await sync(owner, '{"full":"yes"}')
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual(notConnected)

    const mark = await connect()
    await mark('disconnected')
    const left = await sync(owner, '{"full":"yes"}')
    expect(left.status).toBe(404)
    expect(await left.json()).toEqual(notConnected)

    await mark('needs_reconnect')
    const stale = await sync(owner, '{"full":"yes"}')
    expect(stale.status).toBe(409)
    expect(await stale.json()).toEqual({
      error: 'Reconnect to FreeAgent before syncing',
      statusCode: 409,
      code: 'freeagent_needs_reconnect',
    })
    await mark('healthy')
    const status = async (env: TestEnv) =>
      json(await request('/api/freeagent/status', { headers: member }, { env }))
    expect(await status(freeagentEnv())).toMatchObject({ connected: true, status: 'connected' })
    // A deployment that turned the kit's integrations off can call nobody, and says so.
    const without = createTestEnv({
      ...FREEAGENT_TEST_VARS,
      FEATURES_DISABLED: 'integrations',
    } as Partial<TestEnv>)
    expect(await status(without)).toMatchObject({ connected: false, status: 'turned_off' })

    for (const body of ['{"full":"yes"}', 'not json', '[]']) {
      const bad = await sync(owner, body)
      expect(bad.status).toBe(400)
      const envelope = await json<Record<string, unknown>>(bad)
      expect(Object.keys(envelope).sort()).toEqual(['code', 'details', 'error', 'statusCode'])
      expect(envelope).toMatchObject({
        error: 'Invalid sync request',
        statusCode: 400,
        code: 'validation_error',
      })
      expect(Array.isArray(envelope.details)).toBe(true)
    }
  })

  it('202s the queued job, with the requester and full only when asked', async () => {
    const env = freeagentEnv()
    const res = await sync(owner, undefined, env)
    expect(res.status).toBe(202)
    const body = await json<{ jobId: string; type: string }>(res)
    expect(Object.keys(body)).toEqual(['jobId', 'type'])
    expect(body.type).toBe('freeagent.sync')
    expect((await sync(owner, '{"full":true}', env)).status).toBe(202)
    expect((await sync(owner, '{}', env)).status).toBe(202)
    const payloads = stubs(env).queue.messages.map(m => (m.body as { payload: unknown }).payload)
    expect(payloads).toEqual([
      { tenantId, requestedBy: ownerId },
      { tenantId, requestedBy: ownerId, full: true },
      { tenantId, requestedBy: ownerId },
    ])
  })
})

describe('the two lists', () => {
  const ACCOUNT = `${API}/v2/bank_accounts/order-1`
  const OTHER_ACCOUNT = `${API}/v2/bank_accounts/order-2`

  beforeAll(async () => {
    await db.insert(freeagentBankAccounts).values({ tenantId, url: ACCOUNT, name: 'Current' })
    const ids = [crypto.randomUUID(), crypto.randomUUID()].sort()
    await db.insert(freeagentBankTransactions).values([
      {
        tenantId,
        url: `${API}/tx/1`,
        bankAccountUrl: ACCOUNT,
        datedOn: '2026-01-01',
        amount: '1.00',
      },
      {
        id: ids[0],
        tenantId,
        url: `${API}/tx/2`,
        bankAccountUrl: ACCOUNT,
        datedOn: '2026-02-01',
        amount: '-2.50',
        unexplainedAmount: '-2.50',
        isUnexplained: true,
        description: 'Coffee',
      },
      {
        id: ids[1],
        tenantId,
        url: `${API}/tx/3`,
        bankAccountUrl: OTHER_ACCOUNT,
        datedOn: '2026-02-01',
        amount: '3.00',
      },
    ])
    await db
      .insert(freeagentContacts)
      .values({ tenantId, url: `${API}/contacts/1`, displayName: 'Customer A' })
    await db.insert(freeagentInvoices).values([
      {
        tenantId,
        url: `${API}/inv/1`,
        contactUrl: `${API}/contacts/1`,
        reference: 'INV-1',
        datedOn: '2026-01-10',
        dueOn: '2026-01-20',
        status: 'Open',
        currency: 'GBP',
        totalValue: '100.00',
        paidValue: '0.00',
        dueValue: '100.00',
      },
      {
        tenantId,
        url: `${API}/inv/2`,
        reference: 'INV-2',
        datedOn: '2026-03-01',
        dueOn: '2099-01-01',
        status: 'Open',
        currency: 'GBP',
        totalValue: '50.00',
        paidValue: '0.00',
        dueValue: '50.00',
      },
    ])
  })

  it('transactions: newest first then id, the account name joined, filters, the paged shape', async () => {
    const page = await json<{ items: Record<string, unknown>[]; pagination: unknown }>(
      await request('/api/freeagent/transactions?pageSize=2', { headers: member })
    )
    expect(Object.keys(page)).toEqual(['items', 'pagination'])
    expect(page.pagination).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2 })
    expect(page.items.map(i => i.url)).toEqual([`${API}/tx/3`, `${API}/tx/2`])
    expect(page.items[1]).toEqual({
      id: expect.any(String),
      url: `${API}/tx/2`,
      bankAccountUrl: ACCOUNT,
      bankAccountName: 'Current',
      datedOn: '2026-02-01',
      amount: '-2.50',
      unexplainedAmount: '-2.50',
      isUnexplained: true,
      description: 'Coffee',
    })
    expect(page.items[0]).toMatchObject({ bankAccountName: null })

    const unexplained = await json<{ items: { url: string }[] }>(
      await request('/api/freeagent/transactions?unexplained=true', { headers: member })
    )
    expect(unexplained.items.map(i => i.url)).toEqual([`${API}/tx/2`])
    const explained = await json<{ items: { url: string }[] }>(
      await request('/api/freeagent/transactions?unexplained=false', { headers: member })
    )
    expect(explained.items.map(i => i.url)).toEqual([`${API}/tx/3`, `${API}/tx/1`])
    const byAccount = await json<{ items: { url: string }[] }>(
      await request(
        `/api/freeagent/transactions?bankAccountUrl=${encodeURIComponent(OTHER_ACCOUNT)}`,
        { headers: member }
      )
    )
    expect(byAccount.items.map(i => i.url)).toEqual([`${API}/tx/3`])
    const beyond = await json<unknown>(
      await request('/api/freeagent/transactions?pageSize=2&page=5', { headers: member })
    )
    expect(beyond).toEqual({
      items: [],
      pagination: { page: 5, pageSize: 2, total: 3, totalPages: 2 },
    })
    for (const q of ['pageSize=0', 'unexplained=maybe', 'bankAccountUrl=nope']) {
      const bad = await request(`/api/freeagent/transactions?${q}`, { headers: member })
      expect(bad.status).toBe(400)
      expect(await bad.json()).toMatchObject({ statusCode: 400, code: 'validation_failed' })
    }
  })

  it('invoices: newest first, the contact joined, overdue computed and filtered', async () => {
    const all = await json<{ items: Record<string, unknown>[]; pagination: unknown }>(
      await request('/api/freeagent/invoices', { headers: member })
    )
    expect(all.pagination).toEqual({ page: 1, pageSize: 25, total: 2, totalPages: 1 })
    expect(all.items.map(i => i.reference)).toEqual(['INV-2', 'INV-1'])
    expect(all.items[1]).toEqual({
      id: expect.any(String),
      url: `${API}/inv/1`,
      reference: 'INV-1',
      contactName: 'Customer A',
      status: 'Open',
      datedOn: '2026-01-10',
      dueOn: '2026-01-20',
      currency: 'GBP',
      totalValue: '100.00',
      paidValue: '0.00',
      dueValue: '100.00',
      overdue: true,
    })
    expect(all.items[0]).toMatchObject({ contactName: null, overdue: false })
    const overdue = await json<{ items: { reference: string }[] }>(
      await request('/api/freeagent/invoices?overdue=true', { headers: member })
    )
    expect(overdue.items.map(i => i.reference)).toEqual(['INV-1'])
    const bad = await request('/api/freeagent/invoices?page=0', { headers: member })
    expect(bad.status).toBe(400)
  })
})
