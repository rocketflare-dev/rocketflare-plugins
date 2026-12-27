/**
 * The settings routes on real Postgres: auth, roles, the key never leaving the server, the update
 * rules and tenant isolation. The per-tenant tool gate and the update rules as a pure function are
 * the engine's, in `../web-knowledge.test.ts`.
 *
 * Outbound calls go through an injected `fetch`, so nothing here reaches a provider and no global
 * is stubbed.
 */
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  sessionCookieHeader,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { loadRow, webSearchSettings } from '@rocketflare/plugin-web-knowledge/public'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'

const db = setupTestDatabase()
const BASE = '/api/web-knowledge/settings'

let tenantId: string
let otherTenantId: string
let ownerCookie: Record<string, string>
let memberCookie: Record<string, string>
let otherCookie: Record<string, string>

async function put(headers: Record<string, string>, body: unknown) {
  return request(BASE, { method: 'PUT', headers }, { json: body })
}

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  otherTenantId = (await createTestTenant(db)).id

  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenantId, 'owner')
  ownerCookie = sessionCookieHeader(await createTestSession(db, owner.id, tenantId))

  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenantId, 'member')
  memberCookie = sessionCookieHeader(await createTestSession(db, member.id, tenantId))

  const outsider = await createTestUser(db)
  await linkUserToTenant(db, outsider.id, otherTenantId, 'owner')
  otherCookie = sessionCookieHeader(await createTestSession(db, outsider.id, otherTenantId))
})

describe('settings routes', () => {
  it('401 without a session', async () => {
    const res = await request(BASE)
    expect(res.status).toBe(401)
  })

  it('answers the defaults for an organisation that never saved anything', async () => {
    const res = await request(BASE, { headers: memberCookie })
    expect(res.status).toBe(200)
    expect(await json(res)).toMatchObject({
      enabled: false,
      provider: 'tavily',
      hasCredential: false,
      updatedAt: null,
    })
  })

  it('403 for a member writing, with the error envelope', async () => {
    const res = await put(memberCookie, { enabled: false })
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403, error: expect.any(String) })
  })

  it('saves a choice for one tool and leaves the other; a member or an unknown tool is refused', async () => {
    const saved = await put(ownerCookie, { tools: { web_search: 'ask' } })
    expect(await json(saved)).toMatchObject({ tools: { web_search: 'ask', fetch_page: 'allow' } })
    const next = await put(ownerCookie, { tools: { fetch_page: 'off' } })
    expect(await json(next)).toMatchObject({ tools: { web_search: 'ask', fetch_page: 'off' } })
    expect((await put(memberCookie, { tools: { web_search: 'allow' } })).status).toBe(403)
    expect((await put(ownerCookie, { tools: { other: 'allow' } })).status).toBe(400)
    const other = await request(BASE, { headers: otherCookie })
    expect(await json(other)).toMatchObject({ tools: { web_search: 'allow', fetch_page: 'allow' } })
  })

  it('refuses to turn search on without a key', async () => {
    const res = await put(ownerCookie, { enabled: true })
    expect(res.status).toBe(400)
    expect(await json(res)).toMatchObject({ code: 'web_search_key_required' })
  })

  it('seals the key, never echoes it, and a member can read the result', async () => {
    const res = await put(ownerCookie, {
      provider: 'brave',
      apiKey: 'brave-secret-123',
      enabled: true,
      maxResults: 3,
    })
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).not.toContain('brave-secret-123')
    expect(JSON.parse(text)).toMatchObject({
      enabled: true,
      provider: 'brave',
      hasCredential: true,
      maxResults: 3,
    })
    const row = await loadRow(db, tenantId)
    expect(row?.apiKeyEnc).toBeTruthy()
    expect(row?.apiKeyEnc).not.toContain('brave-secret-123')

    const read = await request(BASE, { headers: memberCookie })
    expect(await read.text()).not.toContain('brave-secret-123')
  })

  it('is invisible to another organisation, which cannot overwrite it either', async () => {
    const read = await request(BASE, { headers: otherCookie })
    expect(await json(read)).toMatchObject({ enabled: false, hasCredential: false })

    await put(otherCookie, { provider: 'exa', apiKey: 'exa-other', enabled: false })
    const mine = await loadRow(db, tenantId)
    expect(mine?.provider).toBe('brave')
    const [theirs] = await db
      .select()
      .from(webSearchSettings)
      .where(eq(webSearchSettings.tenantId, otherTenantId))
    expect(theirs?.provider).toBe('exa')
  })

  it('test with no key answers a verdict, not an error', async () => {
    const res = await request(
      `${BASE}/test`,
      { method: 'POST', headers: otherCookie },
      { json: { provider: 'serper' } }
    )
    expect(res.status).toBe(200)
    expect(await json(res)).toMatchObject({ ok: false, provider: 'serper', code: 'no_key' })
  })
})
