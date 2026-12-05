/**
 * `/api/global-search`, pinned at the HTTP edge before its handlers moved into services: every
 * failure envelope byte for byte, the ORDER of the checks (a bad body is a 400 before the role is
 * asked; the role is asked before anything is read or saved), the exact answers of the settings
 * routes, which roles may manage them, the activity row a save writes, and the provider list each
 * role is offered. Written against the handlers as they were and unchanged after.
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

type Role = 'owner' | 'admin' | 'member' | 'support'

async function signedIn(role: Role) {
  const { user, tenant } = await createTestTenantWithUser(db, role)
  return {
    tenantId: tenant.id,
    headers: {
      ...sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
      'X-Requested-With': 'fetch',
    },
  }
}

const SETTINGS = '/api/global-search/settings'
const TEST = '/api/global-search/settings/test'

const FORBIDDEN = {
  error: 'You do not have permission to manage GlobalSearchConfig',
  statusCode: 403,
  code: 'forbidden',
}

const HTTPS_ONLY = {
  error: expect.stringMatching(/^Invalid json/),
  statusCode: 400,
  code: 'validation_failed',
  details: [
    {
      code: 'custom',
      path: ['rerankBaseUrl'],
      message: 'The re-ranker URL must be an https:// URL',
    },
  ],
}

const put = (headers: Record<string, string>, body: unknown) =>
  request(SETTINGS, { method: 'PUT', headers }, { json: body })
const test = (headers: Record<string, string>, body: unknown) =>
  request(TEST, { method: 'POST', headers }, { json: body })

describe('GET /api/global-search', () => {
  it('without q is the query envelope', async () => {
    const { headers } = await signedIn('member')
    const res = await request('/api/global-search', { headers })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: expect.stringMatching(/^Invalid query/),
      statusCode: 400,
      code: 'validation_failed',
      details: [expect.objectContaining({ path: ['q'] })],
    })
  })
})

describe('the order of the checks on the settings routes', () => {
  it('a bad body is a 400 before the role is asked, for every role', async () => {
    for (const role of ['member', 'support', 'admin', 'owner'] as const) {
      const { headers } = await signedIn(role)
      const a = await put(headers, { rerankBaseUrl: 'http://x' })
      expect(a.status, role).toBe(400)
      expect(await a.json(), role).toEqual(HTTPS_ONLY)
      const b = await test(headers, { rerankBaseUrl: 'nope' })
      expect(b.status, role).toBe(400)
      expect(await b.json(), role).toEqual(HTTPS_ONLY)
    }
  })

  it('a valid request from a member or support is 403 on all three, and saves nothing', async () => {
    for (const role of ['member', 'support'] as const) {
      const { headers, tenantId } = await signedIn(role)
      const read = await request(SETTINGS, { headers })
      expect(read.status, role).toBe(403)
      expect(await read.json(), role).toEqual(FORBIDDEN)
      for (const body of [{ rerankEnabled: true }, { rerankModel: 'm' }]) {
        const res = await put(headers, body)
        expect(res.status, role).toBe(403)
        expect(await res.json(), role).toEqual(FORBIDDEN)
      }
      const t = await test(headers, {})
      expect(t.status, role).toBe(403)
      expect(await t.json(), role).toEqual(FORBIDDEN)
      const rows = await db
        .select()
        .from(activityEvents)
        .where(eq(activityEvents.tenantId, tenantId))
      expect(rows, role).toEqual([])
    }
  })
})

describe('the settings answers, for an owner and an admin', () => {
  it('an empty organisation reads the defaults', async () => {
    for (const role of ['owner', 'admin'] as const) {
      const { headers } = await signedIn(role)
      const res = await request(SETTINGS, { headers })
      expect(res.status, role).toBe(200)
      expect(await res.json(), role).toEqual({
        rerankEnabled: false,
        rerankBaseUrl: null,
        rerankModel: null,
        hasCredential: false,
        updatedAt: null,
      })
    }
  })

  it('turning re-ranking on incomplete is the exact 400, and records nothing', async () => {
    const { headers, tenantId } = await signedIn('admin')
    const res = await put(headers, { rerankEnabled: true })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: 'Add the re-ranker URL, model and API key before turning re-ranking on',
      statusCode: 400,
      code: 'global_search_rerank_incomplete',
    })
    expect(
      await db.select().from(activityEvents).where(eq(activityEvents.tenantId, tenantId))
    ).toEqual([])
  })

  it('a save answers the settings and records one activity row, never the key', async () => {
    const { headers, tenantId } = await signedIn('owner')
    const res = await put(headers, { rerankModel: 'm' })
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual([
      'hasCredential',
      'rerankBaseUrl',
      'rerankEnabled',
      'rerankModel',
      'updatedAt',
    ])
    expect(body).toMatchObject({
      rerankEnabled: false,
      rerankBaseUrl: null,
      rerankModel: 'm',
      hasCredential: false,
    })
    const rows = await db.select().from(activityEvents).where(eq(activityEvents.tenantId, tenantId))
    expect(rows.map(r => [r.type, r.subjectType, r.metadata])).toEqual([
      [
        'global-search.settings.updated',
        'GlobalSearchConfig',
        { key: 'keep', model: 'm', rerankEnabled: false },
      ],
    ])
  })

  it('the test route answers the incomplete verdict, word for word', async () => {
    const { headers } = await signedIn('admin')
    const res = await test(headers, {})
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      ok: false,
      error: 'Add a URL, a model and an API key first',
      code: 'incomplete',
    })
  })
})

describe('GET /api/global-search/providers', () => {
  it('offers people to those who may manage members, and each provider in the same shape', async () => {
    const ids: Record<string, string[]> = {}
    for (const role of ['owner', 'admin', 'member', 'support'] as const) {
      const { headers } = await signedIn(role)
      const res = await request('/api/global-search/providers', { headers })
      expect(res.status, role).toBe(200)
      const body = (await res.json()) as {
        providers: { id: string; kinds: { order: number }[] }[]
      }
      expect(Object.keys(body), role).toEqual(['providers'])
      for (const p of body.providers) {
        expect(
          Object.keys(p).every(k => ['id', 'label', 'kinds', 'snippetLabels'].includes(k)),
          p.id
        ).toBe(true)
        const orders = p.kinds.map(k => k.order)
        expect(orders, p.id).toEqual([...orders].sort((a, b) => a - b))
      }
      ids[role] = body.providers.map(p => p.id).filter(id => id.startsWith('global-search:'))
    }
    const everyone = ['global-search:agents', 'global-search:chats', 'global-search:documents']
    expect(ids).toEqual({
      owner: ['global-search:people', ...everyone],
      admin: ['global-search:people', ...everyone],
      member: everyone,
      support: ['global-search:people', ...everyone],
    })
  })
})
