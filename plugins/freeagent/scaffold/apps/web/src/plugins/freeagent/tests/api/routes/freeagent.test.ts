import { tenantUsers } from '@rocketflare/kit-sdk/schema-symbols'
import { openSecret, signState } from '@rocketflare/kit-sdk/secrets'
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
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import {
  CONNECT_STATE_PURPOSE,
  freeagentBankTransactions,
  freeagentConnections,
  freeagentHttp,
  syncTenant,
} from '@rocketflare/plugin-freeagent/public'
import {
  API,
  booksRoutes,
  company,
  connectWith,
  FREEAGENT_TEST_VARS,
  fakeFreeAgent,
  ORIGIN,
  reply,
  TX1,
  TX2,
  tokenReply,
} from '@rocketflare/plugin-freeagent/testing'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

const db = setupTestDatabase()

function freeagentEnv(): TestEnv {
  return createTestEnv({ ...FREEAGENT_TEST_VARS } as Partial<TestEnv>)
}

/** Connect a tenant directly (no browser): a fresh access token, so no refresh on first use. */
async function connect(tenantId: string, userId: string, env: TestEnv, expiresInMs?: number) {
  await connectWith(makeJobCtx({ db, env }), tenantId, userId, expiresInMs)
}

/**
 * An organisation and its owner, signed in. The same as the engine tests' fixture, kept here so the
 * tenant-isolation test below visibly creates both of its organisations in this file.
 */
async function tenantWithOwner() {
  const tenantId = (await createTestTenant(db)).id
  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenantId, 'owner')
  const cookie = {
    ...sessionCookieHeader(await createTestSession(db, owner.id, tenantId)),
    ...ORIGIN,
  }
  return { tenantId, userId: owner.id, cookie }
}

afterEach(() => {
  freeagentHttp.fetch = (input, init) => fetch(input, init)
})

// ---- OAuth ----------------------------------------------------------------------------------------

describe('connecting', () => {
  let tenantId: string
  let userId: string
  let cookie: Record<string, string>
  let memberCookie: Record<string, string>

  beforeAll(async () => {
    ;({ tenantId, userId, cookie } = await tenantWithOwner())
    const member = await createTestUser(db)
    await linkUserToTenant(db, member.id, tenantId, 'member')
    memberCookie = {
      ...sessionCookieHeader(await createTestSession(db, member.id, tenantId)),
      ...ORIGIN,
    }
  })

  it('answers FreeAgent’s approve URL to an admin, never to a member, and 503s unconfigured', async () => {
    const env = freeagentEnv()
    const res = await request(
      '/api/freeagent/connect',
      { method: 'POST', headers: cookie },
      { env }
    )
    expect(res.status).toBe(200)
    const { approveUrl } = await json<{ approveUrl: string }>(res)
    const url = new URL(approveUrl)
    expect(`${url.origin}${url.pathname}`).toBe(`${API}/v2/approve_app`)
    expect(url.searchParams.get('client_id')).toBe('test-client')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('redirect_uri')).toMatch(/\/api\/hooks\/freeagent\/callback$/)
    expect(url.searchParams.get('state')).toBeTruthy()

    const denied = await request(
      '/api/freeagent/connect',
      { method: 'POST', headers: memberCookie },
      { env }
    )
    expect(denied.status).toBe(403)
    const bare = await request('/api/freeagent/connect', { method: 'POST', headers: cookie })
    expect(bare.status).toBe(503)
  })

  it('401s a callback whose state is missing, forged or for another purpose', async () => {
    const env = freeagentEnv()
    const config = makeJobCtx({ db, env }).config
    const wrongPurpose = await signState(config, 'something.else', { tenantId, userId })
    for (const state of ['', 'garbage', 'a.b', wrongPurpose]) {
      const res = await request(
        `/api/hooks/freeagent/callback?code=abc&state=${encodeURIComponent(state)}`,
        {},
        { env }
      )
      expect(res.status).toBe(401)
    }
    const [row] = await db
      .select()
      .from(freeagentConnections)
      .where(eq(freeagentConnections.tenantId, tenantId))
    expect(row).toBeUndefined()
  })

  it('exchanges the code, stores the tokens SEALED, records the company and queues a sync', async () => {
    const env = freeagentEnv()
    const config = makeJobCtx({ db, env }).config
    const fake = fakeFreeAgent({
      'POST /v2/token_endpoint': () => tokenReply(1),
      'GET /v2/company': () => reply(company),
    })
    freeagentHttp.fetch = fake.deps.fetch
    const state = await signState(config, CONNECT_STATE_PURPOSE, { tenantId, userId })
    const res = await request(
      `/api/hooks/freeagent/callback?code=the-code&state=${encodeURIComponent(state)}`,
      {},
      { env }
    )
    expect(res.status).toBe(302)
    const location = new URL(res.headers.get('location') ?? '')
    expect(location.pathname).toBe('/settings')
    expect(location.searchParams.get('tab')).toBe('freeagent')
    expect(location.searchParams.get('connected')).toBe('freeagent')

    // The token request: Basic auth with the app, the code, the same redirect URI.
    const tokenCall = fake.calls.find(c => c.url.pathname === '/v2/token_endpoint')
    expect(tokenCall?.headers.get('Authorization')).toBe(`Basic ${btoa('test-client:test-secret')}`)
    const form = new URLSearchParams(tokenCall?.body ?? '')
    expect(form.get('grant_type')).toBe('authorization_code')
    expect(form.get('code')).toBe('the-code')
    expect(form.get('redirect_uri')).toMatch(/\/api\/hooks\/freeagent\/callback$/)

    const [row] = await db
      .select()
      .from(freeagentConnections)
      .where(eq(freeagentConnections.tenantId, tenantId))
    expect(row).toMatchObject({
      status: 'connected',
      environment: 'sandbox',
      companyName: 'GuideMode Ltd',
      companyCurrency: 'GBP',
      connectedByUserId: userId,
    })
    expect(row?.refreshTokenEnc).not.toContain('refresh-1')
    expect(row?.accessTokenEnc).not.toContain('access-1')
    expect(await openSecret(config, row?.refreshTokenEnc ?? '')).toBe('refresh-1')
    expect(await openSecret(config, row?.accessTokenEnc ?? '')).toBe('access-1')
    expect(stubs(env).queue.messages.map(m => (m.body as { type: string }).type)).toContain(
      'freeagent.sync'
    )

    // Status never carries a token.
    const status = await request('/api/freeagent/status', { headers: memberCookie }, { env })
    const body = await status.text()
    expect(JSON.parse(body)).toMatchObject({
      configured: true,
      connected: true,
      companyName: 'GuideMode Ltd',
    })
    expect(body).not.toContain('refresh-1')
    expect(body).not.toContain('access-1')
  })

  it('saves no connection for an admin who can no longer manage FreeAgent', async () => {
    const owner = await tenantWithOwner()
    const env = freeagentEnv()
    const config = makeJobCtx({ db, env }).config
    const state = await signState(config, CONNECT_STATE_PURPOSE, {
      tenantId: owner.tenantId,
      userId: owner.userId,
    })
    await db
      .update(tenantUsers)
      .set({ role: 'member' })
      .where(and(eq(tenantUsers.tenantId, owner.tenantId), eq(tenantUsers.userId, owner.userId)))
    const fake = fakeFreeAgent({
      'POST /v2/token_endpoint': () => tokenReply(1),
      'GET /v2/company': () => reply(company),
    })
    freeagentHttp.fetch = fake.deps.fetch
    const res = await request(
      `/api/hooks/freeagent/callback?code=the-code&state=${encodeURIComponent(state)}`,
      {},
      { env }
    )
    expect(res.status).toBe(302)
    expect(new URL(res.headers.get('location') ?? '').searchParams.get('connectError')).toBe(
      'approval_failed'
    )
    const rows = await db
      .select()
      .from(freeagentConnections)
      .where(eq(freeagentConnections.tenantId, owner.tenantId))
    expect(rows).toEqual([])
    expect(stubs(env).queue.messages).toEqual([])
  })

  it('sends a denied approval back to Settings with the reason', async () => {
    const env = freeagentEnv()
    const config = makeJobCtx({ db, env }).config
    const state = await signState(config, CONNECT_STATE_PURPOSE, { tenantId, userId })
    const res = await request(
      `/api/hooks/freeagent/callback?error=access_denied&state=${encodeURIComponent(state)}`,
      {},
      { env }
    )
    expect(res.status).toBe(302)
    expect(new URL(res.headers.get('location') ?? '').searchParams.get('connectError')).toBe(
      'access_denied'
    )
  })
})

// ---- Sync now ------------------------------------------------------------------------------------

describe('sync', () => {
  it('a full sync forgets the cursors and reads every resource from its first pass again', async () => {
    const { tenantId, userId, cookie } = await tenantWithOwner()
    const env = freeagentEnv()
    await connect(tenantId, userId, env)
    const fake = fakeFreeAgent(booksRoutes({ pass: 1 }))
    const ctx = makeJobCtx({ db, env })
    expect((await syncTenant(ctx, tenantId, { deps: fake.deps, listeners: [] })).status).toBe(
      'synced'
    )

    fake.calls.length = 0
    expect(
      (await syncTenant(ctx, tenantId, { deps: fake.deps, listeners: [], full: true })).status
    ).toBe('synced')
    const txCall = fake.calls.find(c => c.url.pathname === '/v2/bank_transactions')
    expect(txCall?.url.searchParams.get('updated_since')).toBeNull()
    expect(txCall?.url.searchParams.get('from_date')).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    // The route queues it only when asked; an empty body stays incremental, a bad one is a 400.
    const sync = (body?: string) =>
      request(
        '/api/freeagent/sync',
        {
          method: 'POST',
          headers: { ...cookie, 'Content-Type': 'application/json' },
          ...(body === undefined ? {} : { body }),
        },
        { env }
      )
    expect((await sync()).status).toBe(202)
    expect((await sync('{"full":true}')).status).toBe(202)
    expect((await sync('{"full":"yes"}')).status).toBe(400)
    expect((await sync('{"everything":true}')).status).toBe(400)
    const payloads = stubs(env)
      .queue.messages.map(m => m.body as { type: string; payload: { full?: boolean } })
      .filter(m => m.type === 'freeagent.sync')
      .map(m => m.payload.full ?? false)
    expect(payloads.slice(-2)).toEqual([false, true])
  })
})

// ---- Tenant isolation -----------------------------------------------------------------------------

describe('tenant isolation', () => {
  it('another organisation can neither read nor change anything through the mounts', async () => {
    const a = await tenantWithOwner()
    // The second organisation, built inline so the shape of the proof is visible here.
    const otherTenantId = (await createTestTenant(db)).id
    const outsider = await createTestUser(db)
    await linkUserToTenant(db, outsider.id, otherTenantId, 'owner')
    const b = {
      tenantId: otherTenantId,
      userId: outsider.id,
      cookie: {
        ...sessionCookieHeader(await createTestSession(db, outsider.id, otherTenantId)),
        ...ORIGIN,
      },
    }
    const env = freeagentEnv()
    await connect(a.tenantId, a.userId, env)
    await syncTenant(makeJobCtx({ db, env }), a.tenantId, {
      deps: fakeFreeAgent(booksRoutes({ pass: 1 })).deps,
      listeners: [],
    })

    // A sees its books.
    const mine = await json<{ items: { url: string }[] }>(
      await request('/api/freeagent/transactions', { headers: a.cookie }, { env })
    )
    expect(mine.items.map(t => t.url).sort()).toEqual([TX1, TX2])

    // B sees nothing of A's, and is not connected.
    const status = await json<{
      connected: boolean
      companyName: string | null
      counts: { transactions: number }
    }>(await request('/api/freeagent/status', { headers: b.cookie }, { env }))
    expect(status).toMatchObject({
      connected: false,
      companyName: null,
      counts: { transactions: 0 },
    })
    for (const path of [
      '/api/freeagent/transactions',
      '/api/freeagent/transactions?unexplained=true',
      '/api/freeagent/invoices',
    ]) {
      const list = await json<{ items: unknown[] }>(
        await request(path, { headers: b.cookie }, { env })
      )
      expect(list.items, path).toEqual([])
    }

    // B can neither disconnect nor sync A.
    expect(
      (await request('/api/freeagent/connection', { method: 'DELETE', headers: b.cookie }, { env }))
        .status
    ).toBe(404)
    expect(
      (await request('/api/freeagent/sync', { method: 'POST', headers: b.cookie }, { env })).status
    ).toBe(404)
    const [stillA] = await db
      .select()
      .from(freeagentConnections)
      .where(eq(freeagentConnections.tenantId, a.tenantId))
    expect(stillA?.status).toBe('connected')
    expect(
      await db
        .select()
        .from(freeagentBankTransactions)
        .where(eq(freeagentBankTransactions.tenantId, a.tenantId))
    ).toHaveLength(2)

    // A's state cannot be replayed into B's callback either: a state names its tenant.
    const config = makeJobCtx({ db, env }).config
    const forged = await signState(config, CONNECT_STATE_PURPOSE, {
      tenantId: 'not-a-uuid',
      userId: b.userId,
    })
    expect(
      (
        await request(
          `/api/hooks/freeagent/callback?code=x&state=${encodeURIComponent(forged)}`,
          {},
          { env }
        )
      ).status
    ).toBe(401)

    // A's own disconnect removes A's tokens and mirror — and only A's.
    expect(
      (await request('/api/freeagent/connection', { method: 'DELETE', headers: a.cookie }, { env }))
        .status
    ).toBe(204)
    expect(
      await db
        .select()
        .from(freeagentBankTransactions)
        .where(eq(freeagentBankTransactions.tenantId, a.tenantId))
    ).toEqual([])
  })
})
