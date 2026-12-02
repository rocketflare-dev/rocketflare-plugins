/**
 * What `/api/freeagent` and its public OAuth callback answer on every failure path, pinned BEFORE
 * the routes were thinned into the plugin's services, so the move is provably byte-for-byte: each
 * status, error envelope (`{ error, statusCode, code, details? }`) and redirect, and the ORDER of the
 * checks — the role, then the connection, then its state, then the body. The response keys, the two
 * lists' order, filters and paging, and the activity a disconnect records are pinned too.
 */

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
} from '@testkit/integration'
import { makeJobCtx } from '@testkit/unit'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { tenantUsers } from '@/db/schema/kit'
import { signState } from '@/plugins/api'
import { allTables } from '@/plugins/api/peers'
import {
  freeagentBankAccounts,
  freeagentBankTransactions,
  freeagentConnections,
  freeagentContacts,
  freeagentInvoices,
} from '../../../db/schema'
import { freeagentHttp } from '../../../services/env'

const db = setupTestDatabase()
const ORIGIN = { Origin: 'http://localhost:3000' }
const CONNECT_PURPOSE = 'freeagent.connect'
const API = 'https://api.sandbox.freeagent.com'

function freeagentEnv(): TestEnv {
  return createTestEnv({
    FREEAGENT_CLIENT_ID: 'test-client',
    FREEAGENT_CLIENT_SECRET: 'test-secret',
    FREEAGENT_ENVIRONMENT: 'sandbox',
  } as Partial<TestEnv>)
}

afterEach(() => {
  freeagentHttp.fetch = (input, init) => fetch(input, init)
})

let tenantId: string
let ownerId: string
let memberId: string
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

async function connectRow(status = 'connected') {
  const [row] = await db
    .insert(freeagentConnections)
    .values({
      tenantId,
      environment: 'sandbox',
      status,
      refreshTokenEnc: 'sealed',
      companyName: 'Acme Ltd',
      connectedByUserId: ownerId,
    })
    .returning()
  if (!row) throw new Error('no row')
  return row
}

async function activities(type: string) {
  const { activityEvents } = allTables()
  return db
    .select()
    .from(activityEvents)
    .where(and(eq(activityEvents.tenantId, tenantId), eq(activityEvents.type, type)))
}

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  const o = await person('owner', tenantId)
  ownerId = o.id
  owner = o.cookie
  const m = await person('member', tenantId)
  memberId = m.id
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
      configured: true,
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

describe('POST /connect', () => {
  it('checks the role before the deployment, then 503s an unconfigured one', async () => {
    const denied = await request('/api/freeagent/connect', { method: 'POST', headers: member })
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('manage'))
    const bare = await request('/api/freeagent/connect', { method: 'POST', headers: owner })
    expect(bare.status).toBe(503)
    expect(await bare.json()).toEqual({
      error:
        'FreeAgent is not set up on this deployment (FREEAGENT_CLIENT_ID / FREEAGENT_CLIENT_SECRET)',
      statusCode: 503,
      code: 'freeagent_not_configured',
    })
  })

  it('answers exactly the approve URL', async () => {
    const res = await request(
      '/api/freeagent/connect',
      { method: 'POST', headers: owner },
      { env: freeagentEnv() }
    )
    expect(res.status).toBe(200)
    const body = await json<{ approveUrl: string }>(res)
    expect(Object.keys(body)).toEqual(['approveUrl'])
    const url = new URL(body.approveUrl)
    expect([...url.searchParams.keys()]).toEqual([
      'client_id',
      'response_type',
      'redirect_uri',
      'state',
    ])
    expect(url.searchParams.get('redirect_uri')).toBe(
      'http://localhost:3001/api/hooks/freeagent/callback'
    )
  })
})

describe('POST /sync and DELETE /connection', () => {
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

    const missing = await sync(owner, '{"full":"yes"}')
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({
      error: 'FreeAgent is not connected',
      statusCode: 404,
      code: 'freeagent_not_connected',
    })

    const row = await connectRow('needs_reconnect')
    const stale = await sync(owner, '{"full":"yes"}')
    expect(stale.status).toBe(409)
    expect(await stale.json()).toEqual({
      error: 'Reconnect to FreeAgent before syncing',
      statusCode: 409,
      code: 'freeagent_needs_reconnect',
    })
    await db
      .update(freeagentConnections)
      .set({ status: 'connected' })
      .where(and(eq(freeagentConnections.tenantId, tenantId), eq(freeagentConnections.id, row.id)))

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

  it('disconnect: the role first, 204 with an empty body, the activity, then 404', async () => {
    const denied = await request('/api/freeagent/connection', { method: 'DELETE', headers: member })
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('manage'))
    const [row] = await db
      .select()
      .from(freeagentConnections)
      .where(eq(freeagentConnections.tenantId, tenantId))
    const res = await request('/api/freeagent/connection', { method: 'DELETE', headers: owner })
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    const [activity] = await activities('freeagent.disconnected')
    expect(activity).toMatchObject({
      userId: ownerId,
      subjectType: 'FreeAgent',
      subjectId: row?.id,
      metadata: { companyName: 'Acme Ltd', environment: 'sandbox' },
    })
    const again = await request('/api/freeagent/connection', { method: 'DELETE', headers: owner })
    expect(again.status).toBe(404)
    expect(await again.json()).toEqual({
      error: 'FreeAgent is not connected',
      statusCode: 404,
      code: 'freeagent_not_connected',
    })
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

describe('the OAuth callback', () => {
  const back = (q: string) => `http://localhost:3001/settings?tab=freeagent&${q}`
  const callback = (q: string, env: TestEnv) =>
    request(`/api/hooks/freeagent/callback?${q}`, {}, { env })
  const stateFor = (env: TestEnv, userId = ownerId) =>
    signState(makeJobCtx({ db, env }).config, CONNECT_PURPOSE, { tenantId, userId })

  it('401s a bad state with the one envelope', async () => {
    const res = await callback('code=x&state=garbage', freeagentEnv())
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({
      error: 'Invalid or expired FreeAgent approval',
      statusCode: 401,
      code: 'unauthorized',
    })
  })

  it('reads who may finish first, then the denial, the code, the deployment', async () => {
    const env = freeagentEnv()
    const asMember = await stateFor(env, memberId)
    const r1 = await callback(`error=access_denied&state=${encodeURIComponent(asMember)}`, env)
    expect(r1.status).toBe(302)
    expect(r1.headers.get('location')).toBe(back('connectError=approval_failed'))

    const state = encodeURIComponent(await stateFor(env))
    expect(
      (await callback(`error=access_denied&state=${state}`, env)).headers.get('location')
    ).toBe(back('connectError=access_denied'))
    expect((await callback(`error=other&state=${state}`, env)).headers.get('location')).toBe(
      back('connectError=approval_failed')
    )
    expect((await callback(`state=${state}`, env)).headers.get('location')).toBe(
      back('connectError=missing_code')
    )
    const bare = createTestEnv()
    const bareState = encodeURIComponent(await stateFor(bare))
    expect((await callback(`code=c&state=${bareState}`, bare)).headers.get('location')).toBe(
      back('connectError=not_configured')
    )
  })

  it('maps a refused exchange to code_expired and any other failure to exchange_failed', async () => {
    const env = freeagentEnv()
    const state = encodeURIComponent(await stateFor(env))
    freeagentHttp.fetch = async () =>
      new Response(JSON.stringify({ error: 'invalid_grant' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    expect((await callback(`code=c&state=${state}`, env)).headers.get('location')).toBe(
      back('connectError=code_expired')
    )
    freeagentHttp.fetch = async () => new Response('boom', { status: 500 })
    expect((await callback(`code=c&state=${state}`, env)).headers.get('location')).toBe(
      back('connectError=exchange_failed')
    )
    expect(stubs(env).queue.messages).toEqual([])
    // The admin's role was read live: demoted, the same state now fails.
    await db
      .update(tenantUsers)
      .set({ role: 'member' })
      .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, ownerId)))
    try {
      expect((await callback(`code=c&state=${state}`, env)).headers.get('location')).toBe(
        back('connectError=approval_failed')
      )
    } finally {
      await db
        .update(tenantUsers)
        .set({ role: 'owner' })
        .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, ownerId)))
    }
  })
})
