/**
 * `/api/web-knowledge`, pinned at the HTTP edge before its handlers moved into services: every
 * failure envelope byte for byte, the ORDER of the checks (a bad body is a 400 before the role is
 * asked; the role is asked before anything is read or saved), the exact answers, which roles may
 * read and which may manage, and the activity row a save writes. Written against the handlers as
 * they were and unchanged after.
 */

import { activityEvents } from '@rocketflare/kit-sdk/schema-symbols'
import {
  createTestSession,
  createTestTenantWithUser,
  request,
  sessionCookieHeader,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

const db = setupTestDatabase()

const SETTINGS = '/api/web-knowledge/settings'
const TEST = '/api/web-knowledge/settings/test'

async function signedIn(role: 'owner' | 'admin' | 'member' | 'support') {
  const { user, tenant } = await createTestTenantWithUser(db, role)
  return {
    tenantId: tenant.id,
    headers: {
      ...sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
      'X-Requested-With': 'fetch',
    },
  }
}

const put = (headers: Record<string, string>, body: unknown) =>
  request(SETTINGS, { method: 'PUT', headers }, { json: body })
const test = (headers: Record<string, string>, body: unknown) =>
  request(TEST, { method: 'POST', headers }, { json: body })
const activity = (tenantId: string) =>
  db.select().from(activityEvents).where(eq(activityEvents.tenantId, tenantId))

const FORBIDDEN = {
  error: 'You do not have permission to manage WebSearchConfig',
  statusCode: 403,
  code: 'forbidden',
}
const DEFAULTS = {
  enabled: false,
  provider: 'tavily',
  hasCredential: false,
  maxResults: 5,
  tools: { web_search: 'allow', fetch_page: 'allow' },
  updatedAt: null,
}

describe('who reads, who manages', () => {
  it('every role reads the defaults; only owner and admin manage', async () => {
    const seen: Record<string, [number, number, number]> = {}
    for (const role of ['owner', 'admin', 'member', 'support'] as const) {
      const { headers } = await signedIn(role)
      const read = await request(SETTINGS, { headers })
      expect(await read.clone().json(), role).toEqual(DEFAULTS)
      const write = await put(headers, { maxResults: 4 })
      const t = await test(headers, {})
      seen[role] = [read.status, write.status, t.status]
    }
    expect(seen).toEqual({
      owner: [200, 200, 200],
      admin: [200, 200, 200],
      member: [200, 403, 403],
      support: [200, 403, 403],
    })
  })
})

describe('the order of the checks', () => {
  it('a bad body is a 400 before the role is asked, for every role', async () => {
    for (const role of ['member', 'support', 'admin', 'owner'] as const) {
      const { headers } = await signedIn(role)
      const a = await put(headers, { maxResults: 999 })
      expect(a.status, role).toBe(400)
      expect(await a.json(), role).toEqual({
        error: expect.stringMatching(/^Invalid json/),
        statusCode: 400,
        code: 'validation_failed',
        details: [expect.objectContaining({ path: ['maxResults'], code: 'too_big' })],
      })
      const b = await test(headers, { provider: 'nope' })
      expect(b.status, role).toBe(400)
      expect(await b.json(), role).toEqual({
        error: expect.stringMatching(/^Invalid json/),
        statusCode: 400,
        code: 'validation_failed',
        details: [expect.objectContaining({ path: ['provider'], code: 'invalid_value' })],
      })
    }
  })

  it('a member or support writing is the exact 403 on both routes, and records nothing', async () => {
    for (const role of ['member', 'support'] as const) {
      const { headers, tenantId } = await signedIn(role)
      for (const body of [{ enabled: true }, { provider: 'brave', apiKey: 'k1' }]) {
        const res = await put(headers, body)
        expect(res.status, role).toBe(403)
        expect(await res.json(), role).toEqual(FORBIDDEN)
      }
      const t = await test(headers, { provider: 'exa' })
      expect(await t.json(), role).toEqual(FORBIDDEN)
      expect(await activity(tenantId), role).toEqual([])
      expect(await (await request(SETTINGS, { headers })).json(), role).toEqual(DEFAULTS)
    }
  })
})

describe('the answers, for an owner and an admin', () => {
  it('turning search on without a key is the exact 400, and records nothing', async () => {
    const { headers, tenantId } = await signedIn('admin')
    const res = await put(headers, { enabled: true })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: 'Add an API key for this provider before turning web search on',
      statusCode: 400,
      code: 'web_search_key_required',
    })
    expect(await activity(tenantId)).toEqual([])
  })

  it('each save answers the six keys and records one activity row, never the key', async () => {
    const { headers, tenantId } = await signedIn('owner')
    const first = (await (await put(headers, { maxResults: 4 })).json()) as Record<string, unknown>
    expect(Object.keys(first).sort()).toEqual([
      'enabled',
      'hasCredential',
      'maxResults',
      'provider',
      'tools',
      'updatedAt',
    ])
    expect(first).toMatchObject({ enabled: false, provider: 'tavily', maxResults: 4 })
    const second = await (await put(headers, { provider: 'brave', apiKey: 'k1' })).json()
    expect(second).toMatchObject({ enabled: true, provider: 'brave', hasCredential: true })
    const rows = await activity(tenantId)
    expect(
      rows
        .map(r => [r.type, r.subjectType, r.metadata])
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    ).toEqual([
      [
        'web-knowledge.settings.updated',
        'WebSearchConfig',
        {
          key: 'keep',
          enabled: false,
          provider: 'tavily',
          tools: { web_search: 'allow', fetch_page: 'allow' },
        },
      ],
      [
        'web-knowledge.settings.updated',
        'WebSearchConfig',
        {
          key: 'set',
          enabled: true,
          provider: 'brave',
          tools: { web_search: 'allow', fetch_page: 'allow' },
        },
      ],
    ])
  })

  it('the test route: no key is a verdict word for word; a key is only good for its provider', async () => {
    const { headers } = await signedIn('admin')
    expect(await (await test(headers, {})).json()).toEqual({
      ok: false,
      provider: 'tavily',
      error: 'No API key saved for this provider',
      code: 'no_key',
    })
    await put(headers, { provider: 'brave', apiKey: 'k1' })
    const other = await test(headers, { provider: 'exa' })
    expect(other.status).toBe(200)
    expect(await other.json()).toEqual({
      ok: false,
      provider: 'exa',
      error: 'No API key saved for this provider',
      code: 'no_key',
    })
  })
})
