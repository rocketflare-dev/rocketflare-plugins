/**
 * `/api/freeagent` over a connected organisation: a full sync, and that another organisation can
 * neither read nor change anything through these routes. Connecting is the kit's, and the plugin's
 * own tests drive it (`packages/plugin-freeagent/tests/api/connecting.test.ts`).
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
} from '@rocketflare/kit-testkit/integration'
import { connectAs, fakeVendor } from '@rocketflare/kit-testkit/integrations'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { freeagentBankTransactions, syncTenant } from '@rocketflare/plugin-freeagent/public'
import {
  API,
  booksRoutes,
  FREEAGENT_TEST_VARS,
  freeagentIntegration,
  ORIGIN,
  TX1,
  TX2,
} from '@rocketflare/plugin-freeagent/testing'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'

const db = setupTestDatabase()

function freeagentEnv(): TestEnv {
  return createTestEnv({ ...FREEAGENT_TEST_VARS } as Partial<TestEnv>)
}

/** Connect an organisation without a browser: a fresh access token, so no refresh on first use. */
const connect = (tenantId: string, userId: string) =>
  connectAs(
    db as never,
    { id: tenantId },
    { id: userId },
    freeagentIntegration,
    { access: 'access-0', refresh: 'refresh-0' },
    { owner: 'org', environment: 'sandbox' }
  )

/** FreeAgent's sandbox, answering with its canned books. */
function freeagentAnswers() {
  const vendor = fakeVendor({
    hosts: [new URL(API).hostname],
    routes: booksRoutes({ pass: 1 }),
  })
  vi.stubGlobal('fetch', vendor.fetch)
  return vendor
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

afterEach(() => void vi.unstubAllGlobals())

// ---- Sync now ------------------------------------------------------------------------------------

describe('sync', () => {
  it('a full sync forgets the cursors and reads every resource from its first pass again', async () => {
    const { tenantId, userId, cookie } = await tenantWithOwner()
    const env = freeagentEnv()
    await connect(tenantId, userId)
    const vendor = freeagentAnswers()
    const ctx = makeJobCtx({ db, env })
    expect((await syncTenant(ctx, tenantId, { listeners: [] })).status).toBe('synced')

    vendor.reset()
    expect((await syncTenant(ctx, tenantId, { listeners: [], full: true })).status).toBe('synced')
    const txCall = vendor.calls.find(c => c.url.pathname === '/v2/bank_transactions')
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
    await connect(a.tenantId, a.userId)
    freeagentAnswers()
    await syncTenant(makeJobCtx({ db, env }), a.tenantId, { listeners: [] })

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

    // B cannot sync A, and nothing of A's moved.
    expect(
      (await request('/api/freeagent/sync', { method: 'POST', headers: b.cookie }, { env })).status
    ).toBe(404)
    expect(stubs(env).queue.messages).toEqual([])
    expect(
      await db.$count(freeagentBankTransactions, eq(freeagentBankTransactions.tenantId, a.tenantId))
    ).toBe(2)
  })
})
