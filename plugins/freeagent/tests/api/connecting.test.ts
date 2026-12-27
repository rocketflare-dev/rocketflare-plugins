/**
 * FreeAgent through the kit's own Settings → Integrations routes, with a stand-in for FreeAgent: an
 * admin turns it on and signs in for the organisation, the first sync starts by itself, and what
 * disconnecting and removing do to the copy of the books. The kit proves the OAuth flow itself; this
 * proves what this declaration asks of it.
 */
import {
  json,
  request,
  setupTestDatabase,
  stubs,
  type TestEnv,
} from '@rocketflare/kit-testkit/integration'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FREEAGENT_SYNC_JOB } from '../../src/contracts/index'
import {
  freeagentBankTransactions,
  freeagentBooks,
  freeagentContacts,
  freeagentSyncState,
} from '../../src/schema'
import { freeagentClientFor, loadConnection } from '../../src/services/connection'
import { syncTenant } from '../../src/services/sync'
import {
  booksRoutes,
  company,
  connect,
  freeagentAnswers,
  freeagentEnv,
  person,
  reply,
  tenantWithOwner,
  tokenReply,
} from './freeagent-fixtures'

const db = setupTestDatabase()
afterEach(() => void vi.unstubAllGlobals())

type Cookie = Record<string, string>
const api = (env: TestEnv, cookie: Cookie, method: string, path: string, body?: object) =>
  request(`/api/integrations${path}`, { method, headers: cookie }, { env, json: body })

const turnOn = async (env: TestEnv, cookie: Cookie) =>
  expect(
    (await api(env, cookie, 'PUT', '/freeagent/installation', { enabled: true, policy: {} })).status
  ).toBe(200)

let browser = 0
/** Sign in to FreeAgent as a browser would: where it was sent, and where it ended. */
async function signIn(env: TestEnv, cookie: Cookie) {
  const started = await api(env, cookie, 'POST', '/freeagent/connections', {
    method: 'oauth2',
    owner: 'org',
  })
  expect(started.status).toBe(200)
  const url = new URL((await json<{ url: string }>(started)).url)
  const query = new URLSearchParams({ state: url.searchParams.get('state') ?? '', code: 'c' })
  const back = await request(
    `/api/integrations/callback?${query}`,
    { headers: { ...cookie, 'cf-connecting-ip': `10.40.0.${++browser}` } },
    { env }
  )
  return { url, to: back.headers.get('location') ?? '' }
}

const jobs = (env: TestEnv) =>
  stubs(env)
    .queue.messages.map(m => m.body as { type: string; payload: unknown })
    .filter(m => m.type === FREEAGENT_SYNC_JOB)

const rowsOf = async (tenantId: string) => ({
  transactions: await db.$count(
    freeagentBankTransactions,
    eq(freeagentBankTransactions.tenantId, tenantId)
  ),
  contacts: await db.$count(freeagentContacts, eq(freeagentContacts.tenantId, tenantId)),
  cursors: await db.$count(freeagentSyncState, eq(freeagentSyncState.tenantId, tenantId)),
  books: await db.$count(freeagentBooks, eq(freeagentBooks.tenantId, tenantId)),
})

describe('connecting', () => {
  it.each([
    ['sandbox', 'https://api.sandbox.freeagent.com'],
    ['production', 'https://api.freeagent.com'],
  ])('an admin signs in to %s, and the first sync starts by itself', async (name, host) => {
    const { tenantId, cookie } = await tenantWithOwner()
    const env = freeagentEnv({ FREEAGENT_ENVIRONMENT: name })
    await turnOn(env, cookie)
    const vendor = freeagentAnswers(
      { 'POST /v2/token_endpoint': () => tokenReply(1), 'GET /v2/company': () => reply(company) },
      host
    )
    const { url, to } = await signIn(env, cookie)
    expect(`${url.origin}${url.pathname}`).toBe(`${host}/v2/approve_app`)
    expect(new URL(url.searchParams.get('redirect_uri') ?? '').pathname).toBe(
      '/api/integrations/callback'
    )
    expect(url.searchParams.get('code_challenge')).toBeTruthy()
    expect(new URL(to, 'http://localhost').pathname).toBe('/settings/integrations')

    expect(vendor.calls.length).toBeGreaterThan(1)
    // FreeAgent answers 400 to a caller that does not say who it is.
    const named = vendor.calls.filter(c => c.url.pathname === '/v2/company')
    expect(named.every(c => c.headers.get('User-Agent'))).toBe(true)
    expect(await loadConnection(db, tenantId)).toMatchObject({
      status: 'connected',
      environment: name,
    })
    const shown = await (await api(env, cookie, 'GET', '')).text()
    expect(shown).toContain('GuideMode Ltd')
    expect(shown).not.toMatch(/access-1|refresh-1/)
    expect(jobs(env)).toEqual([expect.objectContaining({ payload: { tenantId } })])
  })

  it('is for the organisation, by whoever may manage its integrations', async () => {
    const { tenantId, cookie } = await tenantWithOwner()
    const env = freeagentEnv()
    await turnOn(env, cookie)
    const member = (await person(tenantId, 'member')).cookie
    const start = (who: Cookie, owner: string) =>
      api(env, who, 'POST', '/freeagent/connections', { method: 'oauth2', owner })
    expect((await start(member, 'org')).status).toBe(403)
    expect((await start(member, 'user')).status).toBeGreaterThanOrEqual(400)
    expect((await start(cookie, 'user')).status).toBeGreaterThanOrEqual(400)
    expect(await loadConnection(db, tenantId)).toBeUndefined()
  })
})

describe('leaving', () => {
  it('turned off in Settings, nothing calls FreeAgent, and turned on again it goes on', async () => {
    const { tenantId, userId, cookie } = await tenantWithOwner()
    const env = freeagentEnv()
    await connect(tenantId, userId)
    const vendor = freeagentAnswers(booksRoutes({ pass: 1 }))
    const ctx = makeJobCtx({ db, env })
    const off = { enabled: false, policy: {} }
    expect((await api(env, cookie, 'PUT', '/freeagent/installation', off)).status).toBe(200)
    expect((await loadConnection(db, tenantId))?.status).toBe('turned_off')
    await expect(freeagentClientFor(ctx, tenantId)).rejects.toMatchObject({ code: 'not_connected' })
    expect((await syncTenant(ctx, tenantId, { listeners: [] })).status).toBe('skipped')
    expect(vendor.calls).toEqual([])
    await turnOn(env, cookie)
    expect((await syncTenant(ctx, tenantId, { listeners: [] })).status).toBe('synced')
  })

  it('disconnecting keeps the copy of the books, connecting again goes on, removing deletes it', async () => {
    const a = await tenantWithOwner()
    const b = await tenantWithOwner()
    const env = freeagentEnv()
    freeagentAnswers({
      ...booksRoutes({ pass: 1 }),
      'POST /v2/token_endpoint': () => tokenReply(1),
    })
    const ctx = makeJobCtx({ db, env })
    for (const who of [a, b]) {
      await turnOn(env, who.cookie)
      await signIn(env, who.cookie)
      expect((await syncTenant(ctx, who.tenantId, { listeners: [] })).status).toBe('synced')
    }
    const full = await rowsOf(a.tenantId)
    expect(full).toMatchObject({ transactions: 2, books: 1 })
    const connection = await loadConnection(db, a.tenantId)

    // Another organisation's admin can do nothing to it.
    for (const [method, path] of [
      ['POST', `/connections/${connection?.id}/disconnect`],
      ['DELETE', `/connections/${connection?.id}`],
    ] as const) {
      expect((await api(env, b.cookie, method, path)).status).toBe(404)
    }

    const off = await api(env, a.cookie, 'POST', `/connections/${connection?.id}/disconnect`)
    expect(off.status).toBeLessThan(300)
    expect((await loadConnection(db, a.tenantId))?.status).toBe('disconnected')
    expect(await rowsOf(a.tenantId)).toEqual(full)
    expect(await syncTenant(ctx, a.tenantId, { listeners: [] })).toEqual({
      status: 'skipped',
      reason: 'not_connected',
    })

    await signIn(env, a.cookie)
    expect(await loadConnection(db, a.tenantId)).toMatchObject({ status: 'connected' })
    expect((await syncTenant(ctx, a.tenantId, { listeners: [] })).status).toBe('synced')

    const now = await loadConnection(db, a.tenantId)
    expect((await api(env, a.cookie, 'DELETE', `/connections/${now?.id}`)).status).toBe(204)
    expect(await rowsOf(a.tenantId)).toEqual({ transactions: 0, contacts: 0, cursors: 0, books: 0 })
    expect(await rowsOf(b.tenantId)).toEqual(full)
  })
})
